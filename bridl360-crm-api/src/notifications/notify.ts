import type { Kysely, Transaction } from 'kysely';
import type { Database, NotificationKind } from '../db/schema.js';

export interface NewNotification {
  /** Who gets it. Null (an unassigned lead) means nobody. */
  userId: string | null | undefined;
  /** Who caused it. People are never alerted about their own actions. */
  actorId?: string | null;
  kind: NotificationKind;
  leadId?: number | null;
  appointmentId?: number | null;
  title: string;
  body?: string | null;
  /** Same key, same alert: writing it twice stores it once. */
  dedupeKey: string;
}

/**
 * Records in-app alerts. Safe to call inside the transaction that made the
 * change, and safe to repeat: duplicates by `dedupeKey` are dropped.
 */
export async function notify(db: Kysely<Database> | Transaction<Database>, items: NewNotification[]): Promise<number> {
  const rows = items
    .filter((n) => n.userId && n.userId !== n.actorId)
    .map((n) => ({
      user_id: n.userId as string,
      kind: n.kind,
      lead_id: n.leadId ?? null,
      appointment_id: n.appointmentId ?? null,
      title: n.title.slice(0, 200),
      body: n.body ? n.body.slice(0, 500) : null,
      dedupe_key: n.dedupeKey.slice(0, 200),
    }));
  if (!rows.length) return 0;
  const res = await db
    .insertInto('notifications')
    .values(rows)
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .executeTakeFirst();
  return Number(res.numInsertedOrUpdatedRows ?? 0);
}

/** "Site visit", "Callback"… for alert text. */
export const APPOINTMENT_LABEL = { callback: 'Callback', site_visit: 'Site visit', virtual_visit: 'Virtual visit' } as const;

/** "Tue 9 Dec, 4:30 PM" in India time, for alert text (the page shows times in the viewer's own zone). */
export function alertTime(d: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  }).format(d).replace(/\b(am|pm)\b/, (m) => m.toUpperCase());
}
