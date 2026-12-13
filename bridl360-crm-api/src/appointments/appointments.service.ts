import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { AuditService } from '../common/audit.service.js';
import { isManager, type AuthUser } from '../common/request.js';
import { KYSELY, type DB } from '../db/db.js';
import type { AppointmentStatus, Database } from '../db/schema.js';
import { alertTime, APPOINTMENT_LABEL, notify, type NewNotification } from '../notifications/notify.js';
import type { CreateAppointmentBody, ListAppointmentsQuery, UpdateAppointmentBody } from './appointments.schemas.js';

type Trx = Transaction<Database>;

/** A booking may be a few minutes in the past (the form was open a while), not more. */
const GRACE_MS = 5 * 60_000;
const MAX_RANGE_MS = 62 * 86_400_000;
/** Lead statuses that move to "appointment" when a visit or callback is booked. */
const ADVANCES = new Set(['new', 'contacted', 'followup', 'postponed']);

@Injectable()
export class AppointmentsService {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Appointments with what the calendar shows next to them. Leads that were deleted are left out. */
  private base(db: DB | Trx = this.db) {
    return db
      .selectFrom('appointments as a')
      .innerJoin('leads as l', 'l.id', 'a.lead_id')
      .leftJoin('properties as p', 'p.id', 'l.property_id')
      .leftJoin('users as u', 'u.id', 'a.user_id')
      .selectAll('a')
      .select([
        'l.name as lead_name', 'l.phone as lead_phone', 'l.status as lead_status', 'l.assigned_to as lead_assigned_to',
        'l.property_id', 'p.title as property_title', 'u.name as user_name', 'u.active as user_active',
      ])
      .where('l.deleted_at', 'is', null);
  }

  async list(user: AuthUser, q: ListAppointmentsQuery) {
    if (q.to <= q.from) throw new BadRequestException('"to" must be after "from".');
    if (q.to.getTime() - q.from.getTime() > MAX_RANGE_MS) throw new BadRequestException('Ask for at most 62 days at a time.');
    let sel = this.base().where('a.scheduled_at', '>=', q.from).where('a.scheduled_at', '<', q.to);
    // Sales always see only their own, whatever they ask for.
    const who = !isManager(user) || q.userId === 'me' ? user.id : q.userId;
    if (who) sel = sel.where('a.user_id', '=', who);
    if (q.status) sel = sel.where('a.status', 'in', q.status);
    const items = await sel.orderBy('a.scheduled_at').orderBy('a.id').limit(2000).execute();
    return { items };
  }

  /** One appointment, as the person asking may see it (404 otherwise, so ids can't be probed). */
  async get(user: AuthUser, id: number, db: DB | Trx = this.db) {
    const a = await this.base(db).where('a.id', '=', id).executeTakeFirst();
    if (!a || (!isManager(user) && a.user_id !== user.id)) throw new NotFoundException('Appointment not found.');
    return a;
  }

  async create(user: AuthUser, b: CreateAppointmentBody) {
    const lead = await this.db
      .selectFrom('leads')
      .select(['id', 'name', 'status', 'assigned_to'])
      .where('id', '=', b.leadId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (!lead || (!isManager(user) && lead.assigned_to !== user.id)) throw new NotFoundException('Lead not found.');
    if (lead.status === 'won' || lead.status === 'lost') throw new BadRequestException('This lead is closed. Reopen it to book an appointment.');
    if (b.scheduledAt.getTime() < Date.now() - GRACE_MS) throw new BadRequestException('scheduledAt: pick a time in the future.');
    if (b.userId && !isManager(user) && b.userId !== user.id) throw new ForbiddenException('Only managers can book for someone else.');
    const target = b.userId ?? (isManager(user) ? (lead.assigned_to ?? user.id) : user.id);
    await this.checkSalesperson(target);

    const id = await this.db.transaction().execute(async (trx) => {
      const { id } = await trx
        .insertInto('appointments')
        .values({ lead_id: lead.id, user_id: target, type: b.type, scheduled_at: b.scheduledAt, note: b.note || null, created_by: user.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (ADVANCES.has(lead.status)) {
        await trx.updateTable('leads').set({ status: 'appointment', is_new: false, updated_at: new Date() }).where('id', '=', lead.id).execute();
      }
      await this.activity(trx, lead.id, user.id, 'appointment_booked', { appointmentId: id, type: b.type, at: b.scheduledAt, userId: target });
      await notify(trx, [{
        userId: target, actorId: user.id, kind: 'appointment_booked', leadId: lead.id, appointmentId: id,
        title: `${APPOINTMENT_LABEL[b.type]} with ${lead.name}, ${alertTime(b.scheduledAt)}`,
        body: `Booked for you by ${user.name}.`, dedupeKey: `booked:${id}:${target}:${b.scheduledAt.getTime()}`,
      }]);
      return id;
    });
    if (target !== user.id) {
      await this.audit.log({ actorId: user.id, action: 'appointment.book_for_other', entity: 'appointment', entityId: id, data: { userId: target } });
    }
    return this.get(user, id);
  }

  async update(user: AuthUser, id: number, b: UpdateAppointmentBody) {
    const a = await this.get(user, id);
    if (b.userId && !isManager(user) && b.userId !== user.id) throw new ForbiddenException('Only managers can give an appointment to someone else.');
    if (a.status === 'done' || a.status === 'cancelled') throw new BadRequestException(`This appointment is already ${a.status === 'done' ? 'done' : 'cancelled'}. Book a new one instead.`);

    const now = Date.now();
    const at = b.scheduledAt ?? a.scheduled_at;
    const moved = b.scheduledAt !== undefined && b.scheduledAt.getTime() !== a.scheduled_at.getTime();
    const reassigned = b.userId !== undefined && b.userId !== a.user_id;
    if (moved && at.getTime() < now - GRACE_MS) throw new BadRequestException('scheduledAt: pick a time in the future.');
    if (reassigned) await this.checkSalesperson(b.userId as string);
    // Moving a missed appointment books it again.
    let status: AppointmentStatus = b.status ?? a.status;
    if (moved && a.status === 'missed' && !b.status) status = 'scheduled';
    if (status === 'scheduled' && a.status === 'missed' && !moved) throw new BadRequestException('Pick a new time to book a missed appointment again.');
    const statusChanged = status !== a.status;
    const userId = b.userId ?? a.user_id;
    const type = b.type ?? a.type;

    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('appointments')
        .set({
          scheduled_at: at, user_id: userId, status, type, updated_at: new Date(),
          ...(b.note !== undefined && { note: b.note || null }),
          ...(moved && { reminder_sent_at: null }),
        })
        .where('id', '=', id)
        .execute();
      if (moved || reassigned || type !== a.type) {
        await this.activity(trx, a.lead_id, user.id, 'appointment_moved', { appointmentId: id, type, at, from: a.scheduled_at, userId, fromUserId: a.user_id });
      }
      if (statusChanged && status !== 'scheduled') {
        await this.activity(trx, a.lead_id, user.id, `appointment_${status}`, { appointmentId: id, type, at, userId });
      }

      const label = APPOINTMENT_LABEL[type];
      const when = alertTime(at);
      const alerts: NewNotification[] = [];
      if (status === 'cancelled' && statusChanged) {
        alerts.push({ userId: a.user_id, actorId: user.id, kind: 'appointment_cancelled', leadId: a.lead_id, appointmentId: id,
          title: `Cancelled: ${label.toLowerCase()} with ${a.lead_name}`, body: `It was ${alertTime(a.scheduled_at)}. Cancelled by ${user.name}.`, dedupeKey: `cancelled:${id}` });
      } else if (status === 'scheduled') {
        if (reassigned) {
          alerts.push({ userId, actorId: user.id, kind: 'appointment_booked', leadId: a.lead_id, appointmentId: id,
            title: `${label} with ${a.lead_name}, ${when}`, body: `Given to you by ${user.name}.`, dedupeKey: `booked:${id}:${userId}:${at.getTime()}` });
          alerts.push({ userId: a.user_id, actorId: user.id, kind: 'appointment_cancelled', leadId: a.lead_id, appointmentId: id,
            title: `${label} with ${a.lead_name} moved to ${userNameOrSomeone(await this.nameOf(trx, userId))}`, body: `By ${user.name}.`, dedupeKey: `handed:${id}:${a.user_id}:${Date.now()}` });
        } else if (moved) {
          alerts.push({ userId, actorId: user.id, kind: 'appointment_moved', leadId: a.lead_id, appointmentId: id,
            title: `Moved: ${label.toLowerCase()} with ${a.lead_name}, now ${when}`, body: `By ${user.name}.`, dedupeKey: `moved:${id}:${at.getTime()}` });
        }
      }
      await notify(trx, alerts);
    });
    if (isManager(user) && a.user_id !== user.id && (reassigned || statusChanged || moved)) {
      await this.audit.log({ actorId: user.id, action: 'appointment.change_for_other', entity: 'appointment', entityId: id, data: { status, moved, reassigned } });
    }
    return this.get(user, id);
  }

  /** The person doing the appointment must be able to sign in and see the CRM. */
  private async checkSalesperson(userId: string) {
    const u = await this.db.selectFrom('users').select(['active', 'password_set_at']).where('id', '=', userId).executeTakeFirst();
    if (!u) throw new BadRequestException('userId: no such team member.');
    if (!u.active) throw new BadRequestException('userId: this team member is deactivated.');
    if (!u.password_set_at) throw new BadRequestException("userId: this team member hasn't accepted their invitation yet.");
  }

  private async nameOf(db: DB | Trx, userId: string | null) {
    if (!userId) return null;
    return (await db.selectFrom('users').select('name').where('id', '=', userId).executeTakeFirst())?.name ?? null;
  }

  private activity(trx: Trx, leadId: number, actorId: string, type: string, data: Record<string, unknown>) {
    return trx.insertInto('activities').values({ lead_id: leadId, actor_id: actorId, type, data: JSON.stringify(data) }).execute();
  }
}

const userNameOrSomeone = (n: string | null) => n ?? 'someone else';
