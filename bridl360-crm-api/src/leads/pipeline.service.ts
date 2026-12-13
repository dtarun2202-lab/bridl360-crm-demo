import { Inject, Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { KYSELY, type DB } from '../db/db.js';
import type { Database, IdentityKind, PropertyType } from '../db/schema.js';
import { normalizeEmail, normalizePhone } from '../common/phone.js';
import { notify } from '../notifications/notify.js';

/** A lead as it arrives from any channel, before matching. */
export interface IncomingLead {
  source: string;
  integrationId?: string | null;
  inboundEventId?: number | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  /** Channel ids that also identify the person (WhatsApp number, Instagram user id, portal id). */
  identities?: { kind: IdentityKind; value: string }[];
  propertyId?: string | null;
  propertyCode?: string | null;
  propertyType?: PropertyType | null;
  location?: string | null;
  budget?: number | null;
  message?: string | null;
  consent?: boolean;
  occurredAt?: Date;
  meta?: Record<string, unknown>;
  /** Manual entry only: who the lead goes to. Otherwise round-robin. */
  assignTo?: string | null;
  actorId?: string | null;
}

export interface UpsertResult {
  leadId: number;
  created: boolean;
  assignedTo: string | null;
}

/** The lead has nothing we can recognise the person by, so it cannot be stored. */
export class NoIdentityError extends Error {
  constructor() {
    super('No phone number, email or channel id to identify the person.');
  }
}

type Trx = Transaction<Database>;

const PLACEHOLDER_NAME = /^(WhatsApp contact|Instagram user|Facebook user|Unknown) /;

@Injectable()
export class PipelineService {
  constructor(@Inject(KYSELY) private readonly db: DB) {}

  /**
   * Finds the person across every channel they have used (phone, email, WhatsApp,
   * Instagram...) and either creates a new lead or adds this enquiry to the
   * existing one. Safe under concurrency: the same person arriving from two
   * channels at the same moment still ends up as one lead.
   */
  async upsert(input: IncomingLead, trx?: Trx): Promise<UpsertResult> {
    if (!trx) return this.db.transaction().execute((t) => this.upsert(input, t));

    const phone = normalizePhone(input.phone);
    const email = normalizeEmail(input.email);
    const ids = new Map<string, { kind: IdentityKind; value: string }>();
    const add = (kind: IdentityKind, value: string | null | undefined) => {
      const v = value?.trim();
      if (v && v.length <= 200) ids.set(`${kind}:${v}`, { kind, value: v });
    };
    add('phone', phone);
    add('email', email);
    for (const i of input.identities ?? []) add(i.kind, i.value);
    if (!ids.size) throw new NoIdentityError();

    // Serialise work on the same person. Sorted to avoid deadlocks between two keys.
    for (const key of [...ids.keys()].sort()) {
      await sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(trx);
    }

    const list = [...ids.values()];
    const matches = await trx
      .selectFrom('lead_identities')
      .select('lead_id')
      .distinct()
      .where((eb) => eb.or(list.map((i) => eb.and([eb('kind', '=', i.kind), eb('value', '=', i.value)]))))
      .orderBy('lead_id')
      .execute();

    const propertyId = await this.resolveProperty(trx, input);
    const now = input.occurredAt ?? new Date();
    let leadId: number;
    let created = false;
    let assignedTo: string | null;

    if (!matches.length) {
      assignedTo = input.assignTo ?? (await this.nextAssignee(trx));
      const row = await trx
        .insertInto('leads')
        .values({
          name: input.name?.trim().slice(0, 160) || placeholderName(input.source, phone ?? list[0].value),
          phone,
          email,
          property_id: propertyId,
          property_type: input.propertyType ?? null,
          location: input.location?.trim().slice(0, 120) || null,
          budget: input.budget ?? null,
          first_source: input.source,
          last_source: input.source,
          assigned_to: assignedTo,
          consent_at: input.consent ? now : null,
          created_at: now,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      leadId = row.id;
      created = true;
      await this.activity(trx, leadId, input.actorId, 'lead_created', { source: input.source, assignedTo });
      if (assignedTo) {
        const src = await trx.selectFrom('lead_sources').select('name').where('key', '=', input.source).executeTakeFirst();
        await notify(trx, [{
          userId: assignedTo, actorId: input.actorId, kind: 'lead_assigned', leadId,
          title: `New lead: ${input.name?.trim() || placeholderName(input.source, phone ?? list[0].value)}`,
          body: `From ${src?.name ?? input.source}${phone ? ` · ${phone}` : ''}`,
          dedupeKey: `assigned:${leadId}:${assignedTo}:new`,
        }]);
      }
    } else {
      leadId = matches[0].lead_id;
      const lead = await trx
        .selectFrom('leads')
        .select(['name', 'phone', 'email', 'property_id', 'property_type', 'location', 'budget', 'consent_at', 'status', 'assigned_to'])
        .where('id', '=', leadId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      assignedTo = lead.assigned_to;
      const reopen = lead.status === 'lost';
      await trx
        .updateTable('leads')
        .set({
          last_source: input.source,
          touch_count: sql`touch_count + 1`,
          is_new: true,
          updated_at: new Date(),
          // Fill gaps only; never overwrite what the sales team has already recorded.
          ...(!lead.phone && phone && { phone }),
          ...(!lead.email && email && { email }),
          ...(!lead.property_id && propertyId && { property_id: propertyId }),
          ...(!lead.property_type && input.propertyType && { property_type: input.propertyType }),
          ...(!lead.location && input.location && { location: input.location.trim().slice(0, 120) }),
          ...(lead.budget == null && input.budget != null && { budget: input.budget }),
          ...(!lead.consent_at && input.consent && { consent_at: now }),
          ...(PLACEHOLDER_NAME.test(lead.name) && input.name?.trim() && { name: input.name.trim().slice(0, 160) }),
          ...(reopen && { status: 'new' as const, closed_at: null, lost_reason: null }),
        })
        .where('id', '=', leadId)
        .execute();
      await this.activity(trx, leadId, input.actorId, 'enquiry_received', { source: input.source, reopened: reopen || undefined });
      if (matches.length > 1) {
        // Two existing leads share details of this person. Flag it; merging is a human decision.
        await this.activity(trx, leadId, null, 'possible_duplicate', { otherLeadIds: matches.slice(1).map((m) => m.lead_id) });
      }
    }

    await trx
      .insertInto('lead_identities')
      .values(list.map((i) => ({ kind: i.kind, value: i.value, lead_id: leadId })))
      .onConflict((oc) => oc.columns(['kind', 'value']).doNothing())
      .execute();

    await trx
      .insertInto('lead_touches')
      .values({
        lead_id: leadId,
        source_key: input.source,
        integration_id: input.integrationId ?? null,
        inbound_event_id: input.inboundEventId ?? null,
        property_id: propertyId,
        message: input.message?.slice(0, 4000) ?? null,
        meta: JSON.stringify(input.meta ?? {}),
        created_at: now,
      })
      .execute();

    return { leadId, created, assignedTo };
  }

  private async resolveProperty(trx: Trx, input: IncomingLead): Promise<string | null> {
    if (input.propertyId) {
      const p = await trx.selectFrom('properties').select('id').where('id', '=', input.propertyId).executeTakeFirst();
      if (p) return p.id;
    }
    if (input.propertyCode) {
      const p = await trx.selectFrom('properties').select('id').where('code', '=', input.propertyCode.trim().toUpperCase()).executeTakeFirst();
      if (p) return p.id;
    }
    return null;
  }

  /** Round-robin over active team members who take leads and have finished setting up their account. */
  private async nextAssignee(trx: Trx): Promise<string | null> {
    const team = await trx
      .selectFrom('users')
      .select('id')
      .where('active', '=', true)
      .where('receives_leads', '=', true)
      .where('password_set_at', 'is not', null)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    if (!team.length) return null;
    const { n } = await sql<{ n: number }>`select nextval('assignment_seq')::int as n`.execute(trx).then((r) => r.rows[0]);
    return team[(n - 1) % team.length].id;
  }

  private activity(trx: Trx, leadId: number, actorId: string | null | undefined, type: string, data: Record<string, unknown>) {
    return trx.insertInto('activities').values({ lead_id: leadId, actor_id: actorId ?? null, type, data: JSON.stringify(data) }).execute();
  }
}

function placeholderName(source: string, someId: string) {
  const tail = someId.slice(-4);
  if (source === 'whatsapp') return `WhatsApp contact ${tail}`;
  if (source === 'instagram') return `Instagram user ${tail}`;
  if (source === 'facebook') return `Facebook user ${tail}`;
  return `Unknown ${tail}`;
}
