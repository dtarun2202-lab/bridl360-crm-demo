import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { ZodError } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { NoIdentityError, PipelineService } from '../leads/pipeline.service.js';
import { InstagramConnector, MetaGraphClient, MetaLeadAdsConnector, WhatsAppConnector } from './connectors/meta.connectors.js';
import { PermanentError, type Connector } from './connectors/types.js';
import { WebhookConnector } from './connectors/webhook.connector.js';
import { WebsiteConnector } from './connectors/website.connector.js';

export type ProcessOutcome = 'processed' | 'ignored' | 'failed' | 'skipped';

/**
 * Postgres keeps microseconds, JS dates keep milliseconds, so an event is found by
 * id within the millisecond it was received (that also lets Postgres skip every
 * other monthly partition).
 */
function receivedWindow(receivedAt: string | Date) {
  const from = new Date(receivedAt);
  return { from, to: new Date(from.getTime() + 1) };
}

@Injectable()
export class IngestProcessor {
  private readonly connectors = new Map<string, Connector>();
  private readonly logger = new Logger('IngestProcessor');

  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(ENV) env: Env,
  ) {
    const graph = new MetaGraphClient(env.META_PAGE_TOKEN, env.META_GRAPH_VERSION);
    for (const c of [new WebsiteConnector(), new WebhookConnector(), new WhatsAppConnector(), new InstagramConnector(), new MetaLeadAdsConnector(graph)]) {
      for (const s of c.sources) this.connectors.set(s, c);
    }
  }

  /** Lets tests and new channels plug in a connector. */
  register(connector: Connector) {
    for (const s of connector.sources) this.connectors.set(s, connector);
  }

  /**
   * Turns one stored inbound event into a lead. The event row is locked and its
   * status is checked inside the same transaction that writes the lead, so a
   * retried or duplicated job can never create the lead twice.
   * Throws for temporary problems (the queue retries); records permanent ones.
   */
  async process(eventId: number, receivedAt: string | Date): Promise<ProcessOutcome> {
    try {
      return await this.db.transaction().execute(async (trx) => {
        const ev = await trx
          .selectFrom('inbound_events')
          .select(['id', 'source_key', 'integration_id', 'payload', 'status'])
          .where('id', '=', eventId)
          .where('received_at', '>=', receivedWindow(receivedAt).from)
          .where('received_at', '<', receivedWindow(receivedAt).to)
          .forUpdate()
          .executeTakeFirst();
        if (!ev) {
          this.logger.warn(`event ${eventId} (${String(receivedAt)}) not found`);
          return 'skipped';
        }
        if (ev.status !== 'received') return 'skipped';

        const connector = this.connectors.get(ev.source_key);
        if (!connector) throw new PermanentError(`no connector for source "${ev.source_key}"`);
        const out = await connector.normalize(ev.payload, ev.source_key);

        if (out.kind === 'ignore') {
          await this.finish(trx as unknown as DB, eventId, receivedAt, 'ignored', out.reason, null);
          return 'ignored';
        }
        const res = await this.pipeline.upsert(
          { ...out.lead, source: out.lead.source ?? ev.source_key, integrationId: ev.integration_id, inboundEventId: ev.id },
          trx,
        );
        await this.finish(trx as unknown as DB, eventId, receivedAt, 'processed', null, res.leadId);
        if (ev.integration_id) {
          await trx.updateTable('integrations').set({ last_event_at: new Date() }).where('id', '=', ev.integration_id).execute();
        }
        return 'processed';
      });
    } catch (err) {
      if (err instanceof PermanentError || err instanceof ZodError || err instanceof NoIdentityError) {
        const reason = err instanceof ZodError ? `invalid payload: ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` : err.message;
        await this.finish(this.db, eventId, receivedAt, err instanceof NoIdentityError ? 'ignored' : 'failed', reason, null);
        return err instanceof NoIdentityError ? 'ignored' : 'failed';
      }
      await this.db
        .updateTable('inbound_events')
        .set({ attempts: sql`attempts + 1`, error: String((err as Error).message).slice(0, 1000) })
        .where('id', '=', eventId)
        .where('received_at', '>=', receivedWindow(receivedAt).from)
        .where('received_at', '<', receivedWindow(receivedAt).to)
        .execute();
      throw err;
    }
  }

  /** Called by the queue after the last retry of a temporary error. */
  async markFailed(eventId: number, receivedAt: string, reason: string) {
    await this.finish(this.db, eventId, receivedAt, 'failed', reason, null);
  }

  private finish(db: DB, id: number, receivedAt: string | Date, status: 'processed' | 'ignored' | 'failed', error: string | null, leadId: number | null) {
    return db
      .updateTable('inbound_events')
      .set({ status, error: error?.slice(0, 1000) ?? null, lead_id: leadId, processed_at: new Date(), attempts: sql`attempts + 1` })
      .where('id', '=', id)
      .where('received_at', '>=', receivedWindow(receivedAt).from)
      .where('received_at', '<', receivedWindow(receivedAt).to)
      .execute();
  }
}
