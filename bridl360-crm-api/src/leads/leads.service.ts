import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { KYSELY, type DB } from '../db/db.js';
import type { LeadStatus } from '../db/schema.js';
import { AuditService } from '../common/audit.service.js';
import { escapeLike, normalizeEmail, normalizePhone } from '../common/phone.js';
import { isManager, type AuthUser } from '../common/request.js';
import { REDIS } from '../common/tokens.js';
import type { CallBody, CreateLeadBody, ListLeadsQuery, UpdateLeadBody } from './leads.schemas.js';
import { alertTime, APPOINTMENT_LABEL, notify, type NewNotification } from '../notifications/notify.js';
import { PipelineService } from './pipeline.service.js';

const SORTS = {
  newest: { col: 'l.created_at', dir: 'desc', type: 'date' },
  oldest: { col: 'l.created_at', dir: 'asc', type: 'date' },
  updated: { col: 'l.updated_at', dir: 'desc', type: 'date' },
  score: { col: 'l.score', dir: 'desc', type: 'number' },
  next_action: { col: 'l.next_action_at', dir: 'asc', type: 'date' },
} as const;

const LIST_COLUMNS = [
  'l.id', 'l.name', 'l.phone', 'l.email', 'l.status', 'l.last_outcome', 'l.property_id', 'l.property_type',
  'l.location', 'l.budget', 'l.first_source', 'l.last_source', 'l.touch_count', 'l.assigned_to', 'l.score',
  'l.next_action_at', 'l.last_contacted_at', 'l.is_new', 'l.created_at', 'l.updated_at',
] as const;

type Cursor = [string | number, number];

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

function decodeCursor(raw: string, type: 'date' | 'number'): Cursor {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString()) as unknown;
    if (Array.isArray(c) && c.length === 2 && Number.isSafeInteger(c[1])) {
      if (type === 'number' && typeof c[0] === 'number') return c as Cursor;
      if (type === 'date' && typeof c[0] === 'string' && !Number.isNaN(Date.parse(c[0]))) return c as Cursor;
    }
  } catch {
    /* fall through */
  }
  throw new BadRequestException('cursor: invalid or from a different sort order');
}


@Injectable()
export class LeadsService {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * Filtered, keyset-paginated list. Each page is an index range scan that starts
   * where the previous page ended, so page 1,000 is as fast as page 1.
   * Sales users only ever see leads assigned to them.
   */
  async list(user: AuthUser, f: ListLeadsQuery) {
    const sort = SORTS[f.sort];
    let q = this.db
      .selectFrom('leads as l')
      .leftJoin('properties as p', 'p.id', 'l.property_id')
      .leftJoin('users as u', 'u.id', 'l.assigned_to')
      .select([...LIST_COLUMNS, 'p.title as property_title', 'u.name as assignee_name'])
      .where('l.deleted_at', 'is', null);

    if (!isManager(user)) q = q.where('l.assigned_to', '=', user.id);
    else if (f.assignedTo === 'me') q = q.where('l.assigned_to', '=', user.id);
    else if (f.assignedTo === 'unassigned') q = q.where('l.assigned_to', 'is', null);
    else if (f.assignedTo) q = q.where('l.assigned_to', '=', f.assignedTo);

    if (f.status) q = q.where('l.status', 'in', f.status);
    if (f.propertyId) q = q.where('l.property_id', '=', f.propertyId);
    if (f.propertyType) q = q.where('l.property_type', '=', f.propertyType);
    if (f.source) q = q.where('l.first_source', 'in', f.source);
    if (f.location) q = q.where('l.location', 'ilike', escapeLike(f.location));
    if (f.createdFrom) q = q.where('l.created_at', '>=', f.createdFrom);
    if (f.createdTo) q = q.where('l.created_at', '<', f.createdTo);
    if (f.budgetMin !== undefined) q = q.where('l.budget', '>=', f.budgetMin);
    if (f.budgetMax !== undefined) q = q.where('l.budget', '<=', f.budgetMax);
    if (f.scoreMin !== undefined) q = q.where('l.score', '>=', f.scoreMin);
    if (f.dueBefore) q = q.where('l.next_action_at', '<=', f.dueBefore);
    if (f.isNew !== undefined) q = q.where('l.is_new', '=', f.isNew);
    if (f.sort === 'next_action') q = q.where('l.next_action_at', 'is not', null);

    if (f.q) {
      const digits = f.q.replace(/\D/g, '');
      if (digits.length >= 4 && digits.length >= f.q.replace(/[\s+()-]/g, '').length) {
        q = q.where('l.phone', 'like', `%${digits}%`);
      } else if (f.q.includes('@')) {
        q = q.where(sql<boolean>`lower(l.email::text) like ${`${escapeLike(f.q.toLowerCase())}%`}`).where('l.email', 'is not', null);
      } else {
        q = q.where('l.name', 'ilike', `%${escapeLike(f.q)}%`);
      }
    }

    if (f.cursor) {
      const [v, id] = decodeCursor(f.cursor, sort.type);
      const op = sql.raw(sort.dir === 'desc' ? '<' : '>');
      const val = sort.type === 'date' ? sql`${v}::timestamptz` : sql`${v}`;
      q = q.where(sql<boolean>`(${sql.ref(sort.col)}, l.id) ${op} (${val}, ${id})`);
    }

    const rows = await q
      .orderBy(sql.ref(sort.col), sort.dir)
      .orderBy('l.id', sort.dir)
      .limit(f.limit + 1)
      .execute();

    const hasMore = rows.length > f.limit;
    const items = hasMore ? rows.slice(0, f.limit) : rows;
    const last = items.at(-1);
    let nextCursor: string | null = null;
    if (hasMore && last) {
      const v = { 'l.created_at': last.created_at, 'l.updated_at': last.updated_at, 'l.score': last.score, 'l.next_action_at': last.next_action_at }[sort.col];
      nextCursor = encodeCursor([v instanceof Date ? v.toISOString() : (v as number), last.id]);
    }
    return { items, nextCursor };
  }

  /** Lead counts per status for the dashboard and filter chips. Cached briefly. */
  async stats(user: AuthUser) {
    const key = `stats:leads:${isManager(user) ? 'all' : user.id}`;
    const cached = await this.redis.get(key);
    if (cached) return JSON.parse(cached) as unknown;
    let q = this.db
      .selectFrom('leads')
      .select(['status', (eb) => eb.fn.countAll<number>().as('count')])
      .where('deleted_at', 'is', null)
      .groupBy('status');
    if (!isManager(user)) q = q.where('assigned_to', '=', user.id);
    const rows = await q.execute();
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, Number(r.count)]));
    const result = { total: rows.reduce((s, r) => s + Number(r.count), 0), byStatus };
    await this.redis.set(key, JSON.stringify(result), 'EX', 30);
    return result;
  }

  async get(user: AuthUser, id: number) {
    const lead = await this.db
      .selectFrom('leads as l')
      .leftJoin('properties as p', 'p.id', 'l.property_id')
      .leftJoin('users as u', 'u.id', 'l.assigned_to')
      .selectAll('l')
      .select(['p.title as property_title', 'p.price as property_price', 'p.location as property_location', 'u.name as assignee_name'])
      .where('l.id', '=', id)
      .where('l.deleted_at', 'is', null)
      .executeTakeFirst();
    // A lead you may not see is reported as not found, so ids can't be probed.
    if (!lead || (!isManager(user) && lead.assigned_to !== user.id)) throw new NotFoundException('Lead not found.');
    const [identities, sources, appointments] = await Promise.all([
      this.db.selectFrom('lead_identities').select(['kind', 'value']).where('lead_id', '=', id).execute(),
      this.db
        .selectFrom('lead_touches')
        .select(['source_key', (eb) => eb.fn.countAll<number>().as('count'), (eb) => eb.fn.max('created_at').as('last_at')])
        .where('lead_id', '=', id)
        .groupBy('source_key')
        .execute(),
      this.db
        .selectFrom('appointments as a')
        .leftJoin('users as u', 'u.id', 'a.user_id')
        .select(['a.id', 'a.type', 'a.scheduled_at', 'a.status', 'a.note', 'a.user_id', 'u.name as user_name'])
        .where('a.lead_id', '=', id)
        .orderBy('a.scheduled_at', 'desc')
        .limit(20)
        .execute(),
    ]);
    const { deleted_at: _d, ...rest } = lead;
    return { ...rest, identities, sources, appointments };
  }

  async create(user: AuthUser, b: CreateLeadBody) {
    if (b.phone && !normalizePhone(b.phone)) throw new BadRequestException('phone: not a valid phone number');
    if (b.assignedTo && !isManager(user)) throw new ForbiddenException('Only managers can assign leads to others.');
    const res = await this.pipeline.upsert({
      source: b.source,
      name: b.name,
      phone: b.phone,
      email: b.email,
      propertyId: b.propertyId,
      propertyType: b.propertyType,
      location: b.location,
      budget: b.budget,
      message: b.note,
      // Manual entries go to whoever creates them unless a manager picks someone.
      assignTo: b.assignedTo ?? (isManager(user) ? undefined : user.id),
      actorId: user.id,
    }).catch((err: { code?: string }) => {
      if (err.code === '23503') throw new BadRequestException('source or assignee does not exist.');
      throw err;
    });
    if (!res.created && !isManager(user) && res.assignedTo !== user.id) {
      // The person is already a lead of a colleague: say so without revealing the lead.
      throw new ConflictException('This person is already a lead assigned to someone else.');
    }
    return { ...(await this.get(user, res.leadId)), duplicateOfExisting: !res.created };
  }

  async update(user: AuthUser, id: number, b: UpdateLeadBody) {
    const before = await this.get(user, id);
    if (b.assignedTo !== undefined && !isManager(user)) throw new ForbiddenException('Only managers can reassign leads.');
    const phone = b.phone !== undefined ? normalizePhone(b.phone) : undefined;
    if (b.phone !== undefined && !phone) throw new BadRequestException('phone: not a valid phone number');
    const email = b.email === undefined ? undefined : b.email === null ? null : normalizeEmail(b.email);

    const closing = b.status === 'won' || b.status === 'lost';
    const set = {
      ...(b.name !== undefined && { name: b.name }),
      ...(phone !== undefined && { phone }),
      ...(email !== undefined && { email }),
      ...(b.status !== undefined && { status: b.status as LeadStatus }),
      ...(b.assignedTo !== undefined && { assigned_to: b.assignedTo }),
      ...(b.propertyId !== undefined && { property_id: b.propertyId }),
      ...(b.propertyType !== undefined && { property_type: b.propertyType }),
      ...(b.location !== undefined && { location: b.location }),
      ...(b.budget !== undefined && { budget: b.budget }),
      ...(b.nextActionAt !== undefined && { next_action_at: b.nextActionAt }),
      ...(b.dealValue !== undefined && { deal_value: b.dealValue }),
      ...(b.lostReason !== undefined && { lost_reason: b.lostReason }),
      ...(closing && { closed_at: new Date(), next_action_at: null }),
      ...(b.status && !closing && { closed_at: null }),
      is_new: false,
      updated_at: new Date(),
    };

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [k, v] of Object.entries(set)) {
      if (k === 'updated_at' || k === 'is_new') continue;
      const old = (before as Record<string, unknown>)[k];
      const same = old instanceof Date && v instanceof Date ? old.getTime() === v.getTime() : old === v;
      if (!same) changes[k] = { from: old ?? null, to: v ?? null };
    }

    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('leads').set(set).where('id', '=', id).execute();
      if (phone && phone !== before.phone) await this.addIdentity(trx as unknown as DB, id, 'phone', phone);
      if (email && email !== before.email) await this.addIdentity(trx as unknown as DB, id, 'email', email);
      if (Object.keys(changes).length) {
        await trx.insertInto('activities').values({ lead_id: id, actor_id: user.id, type: 'lead_updated', data: JSON.stringify(changes) }).execute();
      }
      const to = changes.assigned_to?.to as string | null | undefined;
      if (to) {
        // Upcoming appointments follow the lead to its new salesperson.
        const moved = await trx
          .updateTable('appointments')
          .set({ user_id: to, updated_at: new Date() })
          .where('lead_id', '=', id)
          .where('status', '=', 'scheduled')
          .where('scheduled_at', '>', new Date())
          .returning(['id', 'type', 'scheduled_at'])
          .execute();
        const name = set.name ?? before.name;
        const alerts: NewNotification[] = [{
          userId: to, actorId: user.id, kind: 'lead_assigned', leadId: id,
          title: `New lead: ${name}`, body: `Assigned to you by ${user.name}.`, dedupeKey: `assigned:${id}:${to}:${Date.now()}`,
        }];
        for (const a of moved) {
          alerts.push({ userId: to, actorId: user.id, kind: 'appointment_booked', leadId: id, appointmentId: a.id,
            title: `${APPOINTMENT_LABEL[a.type]} with ${name}, ${alertTime(a.scheduled_at)}`, body: 'Came with the lead.',
            dedupeKey: `booked:${a.id}:${to}:${a.scheduled_at.getTime()}` });
        }
        await notify(trx, alerts);
      }
      if (closing && before.status !== b.status) {
        // A won or lost lead needs no more visits.
        const cancelled = await trx
          .updateTable('appointments')
          .set({ status: 'cancelled', updated_at: new Date() })
          .where('lead_id', '=', id)
          .where('status', '=', 'scheduled')
          .returning(['id', 'type', 'scheduled_at', 'user_id'])
          .execute();
        for (const a of cancelled) {
          await trx.insertInto('activities').values({ lead_id: id, actor_id: user.id, type: 'appointment_cancelled',
            data: JSON.stringify({ appointmentId: a.id, type: a.type, at: a.scheduled_at, userId: a.user_id, reason: `lead ${b.status}` }) }).execute();
        }
      }
    });
    if (changes.assigned_to) {
      await this.audit.log({ actorId: user.id, action: 'lead.reassign', entity: 'lead', entityId: id, data: changes.assigned_to });
    }
    return this.get(user, id);
  }

  private async addIdentity(db: DB, leadId: number, kind: 'phone' | 'email', value: string) {
    const owner = await db.selectFrom('lead_identities').select('lead_id').where('kind', '=', kind).where('value', '=', value).executeTakeFirst();
    if (owner && owner.lead_id !== leadId) throw new ConflictException(`This ${kind} already belongs to lead #${owner.lead_id}.`);
    if (!owner) await db.insertInto('lead_identities').values({ kind, value, lead_id: leadId }).execute();
  }

  /** Soft delete. Identities are released so the person can come back as a fresh lead. */
  async remove(user: AuthUser, id: number) {
    await this.get(user, id);
    await this.db.transaction().execute(async (trx) => {
      await trx.updateTable('leads').set({ deleted_at: new Date() }).where('id', '=', id).execute();
      await trx.deleteFrom('lead_identities').where('lead_id', '=', id).execute();
    });
    await this.audit.log({ actorId: user.id, action: 'lead.delete', entity: 'lead', entityId: id });
  }

  async addNote(user: AuthUser, id: number, body: string) {
    await this.get(user, id);
    return this.db.insertInto('notes').values({ lead_id: id, user_id: user.id, body }).returningAll().executeTakeFirstOrThrow();
  }

  async logCall(user: AuthUser, id: number, b: CallBody) {
    const lead = await this.get(user, id);
    return this.db.transaction().execute(async (trx) => {
      const call = await trx
        .insertInto('call_logs')
        .values({ lead_id: id, user_id: user.id, outcome: b.outcome, notes: b.notes ?? null, duration_sec: b.durationSec ?? null, provider: b.provider })
        .returningAll()
        .executeTakeFirstOrThrow();
      const now = new Date();
      await trx
        .updateTable('leads')
        .set({
          last_outcome: b.outcome,
          last_contacted_at: now,
          first_contacted_at: lead.first_contacted_at ?? now,
          is_new: false,
          updated_at: now,
          ...(lead.status === 'new' && { status: 'contacted' as const }),
        })
        .where('id', '=', id)
        .execute();
      return call;
    });
  }

  /** Everything that happened to a lead, newest first. */
  async timeline(user: AuthUser, id: number) {
    await this.get(user, id);
    const [activities, notes, calls, touches] = await Promise.all([
      this.db.selectFrom('activities').select(['id', 'type', 'data', 'actor_id', 'created_at']).where('lead_id', '=', id).orderBy('created_at', 'desc').limit(200).execute(),
      this.db.selectFrom('notes').select(['id', 'body', 'user_id', 'created_at']).where('lead_id', '=', id).orderBy('created_at', 'desc').limit(200).execute(),
      this.db
        .selectFrom('call_logs as c')
        .leftJoin('call_recordings as r', 'r.call_id', 'c.id')
        .select(['c.id', 'c.outcome', 'c.notes', 'c.duration_sec', 'c.provider', 'c.user_id', 'c.created_at'])
        .select([
          'r.call_id as rec_id', 'r.mime as rec_mime', 'r.size_bytes as rec_size', 'r.file_name as rec_name', 'r.duration_sec as rec_duration',
          'r.uploaded_by as rec_by', 'r.uploaded_at as rec_at', 'r.transcript_status as rec_tx_status', 'r.transcript_text as rec_tx_text',
          'r.transcript_segments as rec_tx_segments', 'r.transcript_language as rec_tx_language', 'r.transcript_error as rec_tx_error',
        ])
        .where('c.lead_id', '=', id)
        .orderBy('c.created_at', 'desc')
        .limit(200)
        .execute(),
      this.db.selectFrom('lead_touches').select(['id', 'source_key', 'message', 'property_id', 'created_at']).where('lead_id', '=', id).orderBy('created_at', 'desc').limit(200).execute(),
    ]);
    return [
      ...activities.map((a) => ({ kind: 'activity' as const, ...a })),
      ...notes.map((n) => ({ kind: 'note' as const, ...n })),
      ...calls.map(({ rec_id, rec_mime, rec_size, rec_name, rec_duration, rec_by, rec_at, rec_tx_status, rec_tx_text, rec_tx_segments, rec_tx_language, rec_tx_error, ...c }) => ({
        kind: 'call' as const,
        ...c,
        recording: rec_id === null ? null : {
          mime: rec_mime, size_bytes: rec_size, file_name: rec_name, duration_sec: rec_duration, uploaded_by: rec_by, uploaded_at: rec_at,
          transcript_status: rec_tx_status, transcript_text: rec_tx_text, transcript_segments: rec_tx_segments,
          transcript_language: rec_tx_language, transcript_error: rec_tx_error,
        },
      })),
      ...touches.map((t) => ({ kind: 'enquiry' as const, ...t })),
    ]
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, 300);
  }
}
