import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { sql } from 'kysely';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';

export const INGEST_QUEUE = 'ingest';

export interface IngestJob {
  eventId: number;
  receivedAt: string;
}

export interface AcceptInput {
  source: string;
  integrationId?: string | null;
  payload: unknown;
  /** Same key in the same scope = same message; stored once. */
  idempotencyKey?: string | null;
  /** Where the key is unique. Defaults to the source. */
  idempotencyScope?: string;
  externalId?: string | null;
  meta?: Record<string, unknown>;
}

export type AcceptResult = { duplicate: false; eventId: number } | { duplicate: true; eventId: number | null };

/**
 * Front door for every channel. Writes the raw message to Postgres first (so a
 * crash or a Redis outage loses nothing), then queues it for processing.
 * Responding never waits for the lead to be created.
 */
@Injectable()
export class IngestService implements OnApplicationShutdown {
  private readonly logger = new Logger('Ingest');
  readonly queue: Queue<IngestJob>;

  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(ENV) env: Env,
  ) {
    this.queue = new Queue<IngestJob>(INGEST_QUEUE, {
      connection: { url: env.REDIS_URL, maxRetriesPerRequest: null },
      defaultJobOptions: {
        attempts: 6,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 10_000 },
        removeOnFail: { age: 7 * 86_400 },
      },
    });
  }

  async accept(input: AcceptInput): Promise<AcceptResult> {
    const scope = input.idempotencyScope ?? input.source;
    const result = await this.db.transaction().execute(async (trx): Promise<AcceptResult & { receivedAt?: Date }> => {
      if (input.idempotencyKey) {
        const fresh = await trx
          .insertInto('inbound_dedupe')
          .values({ source_key: scope, idem_key: input.idempotencyKey.slice(0, 200), event_id: 0 })
          .onConflict((oc) => oc.columns(['source_key', 'idem_key']).doNothing())
          .returning('source_key')
          .executeTakeFirst();
        if (!fresh) {
          const prev = await trx
            .selectFrom('inbound_dedupe')
            .select('event_id')
            .where('source_key', '=', scope)
            .where('idem_key', '=', input.idempotencyKey.slice(0, 200))
            .executeTakeFirst();
          return { duplicate: true, eventId: prev?.event_id || null };
        }
      }
      const ev = await trx
        .insertInto('inbound_events')
        .values({
          source_key: input.source,
          integration_id: input.integrationId ?? null,
          external_id: input.externalId?.slice(0, 200) ?? null,
          payload: JSON.stringify(input.payload),
          meta: JSON.stringify(input.meta ?? {}),
        })
        .returning(['id', 'received_at'])
        .executeTakeFirstOrThrow();
      if (input.idempotencyKey) {
        await trx
          .updateTable('inbound_dedupe')
          .set({ event_id: ev.id })
          .where('source_key', '=', scope)
          .where('idem_key', '=', input.idempotencyKey.slice(0, 200))
          .execute();
      }
      return { duplicate: false, eventId: ev.id, receivedAt: ev.received_at };
    });

    if (!result.duplicate && result.receivedAt) {
      await this.enqueue(result.eventId, result.receivedAt).catch((err: Error) => {
        // Not lost: it stays 'received' in Postgres and the sweeper queues it again.
        this.logger.warn(`queueing event ${result.eventId} failed, sweeper will retry: ${err.message}`);
      });
    }
    return result.duplicate ? result : { duplicate: false, eventId: result.eventId };
  }

  enqueue(eventId: number, receivedAt: Date) {
    // The job id makes queueing idempotent: the sweeper can re-queue without doubling work.
    return this.queue.add('event', { eventId, receivedAt: receivedAt.toISOString() }, { jobId: `ev-${eventId}` });
  }

  /** Re-queues events stuck in 'received' (e.g. Redis was down when they arrived). */
  async sweep(olderThanSec = 60, limit = 1_000): Promise<number> {
    const stuck = await this.db
      .selectFrom('inbound_events')
      .select(['id', 'received_at'])
      .where('status', '=', 'received')
      .where('received_at', '<', sql<Date>`now() - make_interval(secs => ${olderThanSec})`)
      .where('received_at', '>', sql<Date>`now() - interval '30 days'`)
      .orderBy('received_at')
      .limit(limit)
      .execute();
    for (const e of stuck) {
      // A completed job with the same id is removed after an hour, so drop any old copy first.
      const old = await this.queue.getJob(`ev-${e.id}`);
      if (old && (await old.isCompleted())) await old.remove();
      await this.enqueue(e.id, e.received_at);
    }
    return stuck.length;
  }

  async onApplicationShutdown() {
    await this.queue.close();
  }
}
