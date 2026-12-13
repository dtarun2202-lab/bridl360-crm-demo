import { Inject, Injectable, Logger } from '@nestjs/common';
import { KYSELY, type DB } from '../db/db.js';

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  entity?: string;
  entityId?: string | number;
  ip?: string | null;
  userAgent?: string | null;
  data?: Record<string, unknown>;
}

/** Append-only security log. Never stores passwords, tokens or message bodies. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');
  constructor(@Inject(KYSELY) private readonly db: DB) {}

  async log(e: AuditEntry, db: DB = this.db): Promise<void> {
    try {
      await db
        .insertInto('audit_log')
        .values({
          actor_id: e.actorId ?? null,
          action: e.action,
          entity: e.entity ?? null,
          entity_id: e.entityId == null ? null : String(e.entityId),
          ip: e.ip ?? null,
          user_agent: e.userAgent ?? null,
          data: JSON.stringify(e.data ?? {}),
        })
        .execute();
    } catch (err) {
      // Auditing must not take the request down, but a failure has to be visible.
      this.logger.error(`audit write failed for ${e.action}: ${(err as Error).message}`);
    }
  }
}
