import 'reflect-metadata';
import { Inject, Injectable, Logger, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { CoreModule } from './common/core.module.js';
import { REDIS } from './common/tokens.js';
import { ENV, type Env } from './config/env.js';
import { KYSELY, type DB } from './db/db.js';
import { IngestModule } from './ingest/ingest.module.js';
import { IngestProcessor } from './ingest/ingest.processor.js';
import { INGEST_QUEUE, IngestService, type IngestJob } from './ingest/ingest.service.js';
import { pruneNotifications, runReminders } from './notifications/reminders.js';
import { RecordingStore } from './recordings/recording-store.js';
import { makeTranscriber } from './recordings/transcriber.js';
import { runTranscriptions } from './recordings/transcripts.js';

/**
 * Background process, scaled separately from the API: turns queued inbound
 * events into leads, re-queues anything stuck, and creates future monthly
 * partitions. Run as many copies as the lead volume needs.
 */
@Injectable()
class IngestWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('IngestWorker');
  private worker?: Worker<IngestJob>;
  private timers: NodeJS.Timeout[] = [];

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(KYSELY) private readonly db: DB,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(IngestProcessor) private readonly processor: IngestProcessor,
    @Inject(IngestService) private readonly ingest: IngestService,
  ) {}

  onApplicationBootstrap() {
    this.worker = new Worker<IngestJob>(
      INGEST_QUEUE,
      async (job) => this.processor.process(job.data.eventId, job.data.receivedAt),
      { connection: { url: this.env.REDIS_URL, maxRetriesPerRequest: null }, concurrency: 16 },
    );
    this.worker.on('failed', (job, err) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        this.logger.error(`event ${job.data.eventId} failed after ${job.attemptsMade} attempts: ${err.message}`);
        void this.processor.markFailed(job.data.eventId, job.data.receivedAt, err.message);
      }
    });
    this.worker.on('error', (err) => this.logger.error(err.message));

    this.every(60_000, 'sweep', async () => {
      const n = await this.ingest.sweep();
      if (n) this.logger.warn(`re-queued ${n} stuck events`);
    });
    // In-app alerts: appointment reminders, overdue appointments, follow-ups that fell due.
    this.every(60_000, 'reminders', async () => {
      await runReminders(this.db);
    });
    // Call recordings waiting for a transcript. Off when no speech-to-text service is set.
    const transcriber = makeTranscriber(this.env);
    if (transcriber) {
      const store = new RecordingStore(this.env.RECORDINGS_DIR);
      this.every(15_000, 'transcripts', async () => {
        const r = await runTranscriptions(this.db, store, transcriber);
        if (r.failed) this.logger.warn(`${r.failed} recording(s) could not be transcribed`);
      });
    }
    this.every(6 * 3_600_000, 'partitions', async () => {
      await pruneNotifications(this.db);
      await sql`select ensure_monthly_partitions(t, date_trunc('month', now())::date, 6)
                from unnest(array['inbound_events', 'activities', 'audit_log']) as t`.execute(this.db);
      await this.db.deleteFrom('signup_requests').where('expires_at', '<', new Date()).execute();
      await this.db.deleteFrom('inbound_dedupe').where('created_at', '<', new Date(Date.now() - 90 * 86_400_000)).execute();
    });
    this.logger.log('worker started');
  }

  /** Runs a maintenance task on one worker at a time (Redis lock), at start and then on an interval. */
  private every(ms: number, name: string, task: () => Promise<void>) {
    const run = async () => {
      const ok = await this.redis.set(`lock:maint:${name}`, process.pid.toString(), 'PX', Math.min(ms, 300_000), 'NX');
      if (!ok) return;
      try {
        await task();
      } catch (err) {
        this.logger.error(`${name}: ${(err as Error).message}`);
      }
    };
    void run();
    this.timers.push(setInterval(run, ms));
  }

  async onApplicationShutdown() {
    this.timers.forEach(clearInterval);
    await this.worker?.close(); // finishes in-flight jobs first
  }
}

@Module({ imports: [CoreModule, IngestModule], providers: [IngestWorker] })
class WorkerModule {}

const app = await NestFactory.createApplicationContext(WorkerModule, { logger: ['log', 'warn', 'error'] });
app.enableShutdownHooks();
