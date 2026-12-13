import type { DB } from '../db/db.js';
import { alertTime, APPOINTMENT_LABEL, notify } from './notify.js';

const MIN = 60_000;
export const REMIND_BEFORE_MS = 15 * MIN;
export const OVERDUE_AFTER_MS = 30 * MIN;
/** Older than this, a missed reminder or follow-up is history, not news. */
const LOOK_BACK_MS = 24 * 60 * MIN;
export const KEEP_NOTIFICATIONS_MS = 90 * 24 * 60 * MIN;

/**
 * Writes time-based alerts. Run every minute by the worker (one worker at a
 * time, but safe to run more often or twice: each alert has a unique key).
 * - 15 minutes before a scheduled appointment
 * - 30 minutes after one that is still marked scheduled
 * - when a lead's next follow-up time has passed
 */
export async function runReminders(db: DB, now = new Date()) {
  const t = now.getTime();

  const soon = await db
    .selectFrom('appointments as a')
    .innerJoin('leads as l', 'l.id', 'a.lead_id')
    .select(['a.id', 'a.user_id', 'a.type', 'a.scheduled_at', 'a.lead_id', 'l.name', 'l.phone'])
    .where('a.status', '=', 'scheduled')
    .where('a.scheduled_at', '>', now)
    .where('a.scheduled_at', '<=', new Date(t + REMIND_BEFORE_MS))
    .where('a.user_id', 'is not', null)
    .where('l.deleted_at', 'is', null)
    .limit(5000)
    .execute();
  const nSoon = await notify(db, soon.map((a) => ({
    userId: a.user_id, kind: 'appointment_soon' as const, leadId: a.lead_id, appointmentId: a.id,
    title: `${APPOINTMENT_LABEL[a.type]} with ${a.name} in ${Math.max(1, Math.round((a.scheduled_at.getTime() - t) / MIN))} min`,
    body: `${alertTime(a.scheduled_at)}${a.phone ? ` · ${a.phone}` : ''}`,
    dedupeKey: `soon:${a.id}:${a.scheduled_at.getTime()}`,
  })));
  if (soon.length) {
    await db.updateTable('appointments').set({ reminder_sent_at: now }).where('id', 'in', soon.map((a) => a.id)).where('reminder_sent_at', 'is', null).execute();
  }

  const overdue = await db
    .selectFrom('appointments as a')
    .innerJoin('leads as l', 'l.id', 'a.lead_id')
    .select(['a.id', 'a.user_id', 'a.type', 'a.scheduled_at', 'a.lead_id', 'l.name'])
    .where('a.status', '=', 'scheduled')
    .where('a.scheduled_at', '<=', new Date(t - OVERDUE_AFTER_MS))
    .where('a.scheduled_at', '>', new Date(t - LOOK_BACK_MS))
    .where('a.user_id', 'is not', null)
    .where('l.deleted_at', 'is', null)
    .limit(5000)
    .execute();
  const nOverdue = await notify(db, overdue.map((a) => ({
    userId: a.user_id, kind: 'appointment_overdue' as const, leadId: a.lead_id, appointmentId: a.id,
    title: `How did the ${APPOINTMENT_LABEL[a.type].toLowerCase()} with ${a.name} go?`,
    body: `It was ${alertTime(a.scheduled_at)}. Mark it done or missed.`,
    dedupeKey: `overdue:${a.id}:${a.scheduled_at.getTime()}`,
  })));

  // Uses the leads_next_action index: only follow-ups that fell due in the last day.
  const due = await db
    .selectFrom('leads')
    .select(['id', 'name', 'phone', 'assigned_to', 'next_action_at'])
    .where('deleted_at', 'is', null)
    .where('next_action_at', 'is not', null)
    .where('next_action_at', '<=', now)
    .where('next_action_at', '>', new Date(t - LOOK_BACK_MS))
    .where('status', 'not in', ['won', 'lost'])
    .where('assigned_to', 'is not', null)
    .limit(5000)
    .execute();
  const nFollow = await notify(db, due.map((l) => ({
    userId: l.assigned_to, kind: 'followup_due' as const, leadId: l.id,
    title: `Call ${l.name} now`,
    body: `Follow-up due ${alertTime(l.next_action_at as Date)}${l.phone ? ` · ${l.phone}` : ''}`,
    dedupeKey: `followup:${l.id}:${(l.next_action_at as Date).getTime()}`,
  })));

  return { soon: nSoon, overdue: nOverdue, followups: nFollow };
}

/** Deletes alerts older than 90 days, read or not. */
export async function pruneNotifications(db: DB, now = new Date()) {
  const r = await db.deleteFrom('notifications').where('created_at', '<', new Date(now.getTime() - KEEP_NOTIFICATIONS_MS)).executeTakeFirst();
  return Number(r.numDeletedRows ?? 0);
}
