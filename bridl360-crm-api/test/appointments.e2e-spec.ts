import { KEEP_NOTIFICATIONS_MS, pruneNotifications, runReminders } from '../src/notifications/reminders.js';
import { notify } from '../src/notifications/notify.js';
import { boot, login, type Ctx } from './helpers.js';

let ctx: Ctx;
const tok: Record<'admin' | 'kiran' | 'sravani', string> = { admin: '', kiran: '', sravani: '' };
beforeAll(async () => {
  ctx = await boot();
  for (const who of ['admin', 'kiran', 'sravani'] as const) tok[who] = (await login(ctx, who)).token;
});
afterAll(async () => {
  await ctx.app.close();
});

const MIN = 60_000;
let phoneSeq = 0;
type Who = keyof typeof tok;
const call = (who: Who, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  ctx.app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok[who]}` } });
/** A lead created by the admin, given to `to` (or shared out in turn when omitted). */
async function lead(to?: 'kiran' | 'sravani', name = 'Test Buyer') {
  const res = await call('admin', 'POST', '/v1/leads', { name, phone: `98765${String(++phoneSeq).padStart(5, '0')}`, assignedTo: to && ctx.users[to].id });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: number; assigned_to: string; name: string };
}
const inMin = (m: number) => new Date(Date.now() + m * MIN).toISOString();
const alertsOf = (who: Who) => ctx.db.selectFrom('notifications').selectAll().where('user_id', '=', ctx.users[who].id).orderBy('id').execute();
const alertsFor = async (who: Who, leadId: number) => (await alertsOf(who)).filter((n) => n.lead_id === leadId);
const clearAlerts = () => ctx.db.deleteFrom('notifications').execute();
const timelineTypes = async (leadId: number) =>
  (await ctx.db.selectFrom('activities').select('type').where('lead_id', '=', leadId).orderBy('id').execute()).map((a) => a.type);

describe('notifications API', () => {
  it('shows each person only their own alerts, newer than what they have, and marks them read', async () => {
    await clearAlerts();
    await notify(ctx.db, [
      { userId: ctx.users.kiran.id, kind: 'followup_due', title: 'one', dedupeKey: 't:1' },
      { userId: ctx.users.kiran.id, kind: 'followup_due', title: 'two', dedupeKey: 't:2' },
      { userId: ctx.users.sravani.id, kind: 'followup_due', title: 'hers', dedupeKey: 't:3' },
      { userId: ctx.users.kiran.id, kind: 'followup_due', title: 'one again', dedupeKey: 't:1' },
      { userId: ctx.users.kiran.id, actorId: ctx.users.kiran.id, kind: 'followup_due', title: 'own action', dedupeKey: 't:4' },
    ]);
    const all = (await call('kiran', 'GET', '/v1/notifications')).json();
    expect(all.items.map((n: { title: string }) => n.title)).toEqual(['two', 'one']);
    expect(all.unread).toBe(2);

    const newer = (await call('kiran', 'GET', `/v1/notifications?after=${all.items[1].id}`)).json();
    expect(newer.items.map((n: { title: string }) => n.title)).toEqual(['two']);

    const r = await call('kiran', 'POST', '/v1/notifications/read', { ids: [all.items[0].id, (await alertsOf('sravani'))[0].id] });
    expect(r.json()).toEqual({ unread: 1 });
    expect((await call('sravani', 'GET', '/v1/notifications')).json().unread).toBe(1); // not hers to mark
    expect((await call('kiran', 'POST', '/v1/notifications/read', { all: true })).json()).toEqual({ unread: 0 });
  });
});

describe('booking appointments', () => {
  it('lets a salesperson book on their own lead, moves the lead to Appointment, and does not alert them about it', async () => {
    await clearAlerts();
    const L = await lead('kiran');
    const res = await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'site_visit', scheduledAt: inMin(120), note: 'Coming with parents' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ lead_id: L.id, user_id: ctx.users.kiran.id, status: 'scheduled', lead_name: 'Test Buyer', user_name: 'Kiran', created_by: ctx.users.kiran.id });

    const detail = (await call('kiran', 'GET', `/v1/leads/${L.id}`)).json();
    expect(detail.status).toBe('appointment');
    expect(detail.appointments).toHaveLength(1);
    expect(await timelineTypes(L.id)).toContain('appointment_booked');
    expect((await alertsOf('kiran')).filter((n) => n.kind === 'appointment_booked')).toHaveLength(0);
  });

  it("keeps salespeople to their own leads and their own diary", async () => {
    const theirs = await lead('sravani');
    const mine = await lead('kiran');
    expect((await call('kiran', 'POST', '/v1/appointments', { leadId: theirs.id, type: 'callback', scheduledAt: inMin(60) })).statusCode).toBe(404);
    expect((await call('kiran', 'POST', '/v1/appointments', { leadId: mine.id, type: 'callback', scheduledAt: inMin(60), userId: ctx.users.sravani.id })).statusCode).toBe(403);
    const hers = (await call('sravani', 'POST', '/v1/appointments', { leadId: theirs.id, type: 'callback', scheduledAt: inMin(60) })).json();
    expect((await call('kiran', 'GET', `/v1/appointments/${hers.id}`)).statusCode).toBe(404);
    expect((await call('kiran', 'PATCH', `/v1/appointments/${hers.id}`, { status: 'cancelled' })).statusCode).toBe(404);
  });

  it('rejects past times, closed leads and people who cannot work the appointment', async () => {
    const L = await lead('kiran');
    expect((await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: inMin(-10) })).statusCode).toBe(400);
    expect((await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: inMin(-3) })).statusCode).toBe(201); // form open a while

    const gone = await ctx.db.insertInto('users').values({ name: 'Gone', email: 'gone@test.local', role: 'sales', password_hash: 'x', active: false, password_set_at: new Date() }).returning('id').executeTakeFirstOrThrow();
    const invited = await ctx.db.insertInto('users').values({ name: 'Invited', email: 'invited@test.local', role: 'sales', password_hash: 'x', password_set_at: null }).returning('id').executeTakeFirstOrThrow();
    const r1 = await call('admin', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: inMin(60), userId: gone.id });
    expect(r1.statusCode).toBe(400);
    expect(r1.json().message).toMatch(/deactivated/);
    expect((await call('admin', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: inMin(60), userId: invited.id })).statusCode).toBe(400);

    await call('admin', 'PATCH', `/v1/leads/${L.id}`, { status: 'lost', lostReason: 'Budget mismatch' });
    expect((await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: inMin(60) })).statusCode).toBe(400);
    await ctx.db.deleteFrom('users').where('id', 'in', [gone.id, invited.id]).execute();
  });

  it('alerts the salesperson when a manager books for them, and records it in the audit log', async () => {
    await clearAlerts();
    const L = await lead('sravani', 'Priya Nair');
    const res = await call('admin', 'POST', '/v1/appointments', { leadId: L.id, type: 'virtual_visit', scheduledAt: inMin(24 * 60) });
    expect(res.json().user_id).toBe(ctx.users.sravani.id); // defaults to the lead's salesperson
    const [a] = (await alertsOf('sravani')).filter((n) => n.kind === 'appointment_booked');
    expect(a).toMatchObject({ lead_id: L.id, appointment_id: res.json().id });
    expect(a.title).toMatch(/^Virtual visit with Priya Nair, /);
    expect(await alertsOf('admin')).toHaveLength(0);
    const audit = await ctx.db.selectFrom('audit_log').select('action').where('entity_id', '=', String(res.json().id)).execute();
    expect(audit.map((x) => x.action)).toContain('appointment.book_for_other');
  });

  it('moves, hands over and cancels, with history and alerts for whoever is affected', async () => {
    const L = await lead('kiran', 'Ravi Teja');
    const a = (await call('admin', 'POST', '/v1/appointments', { leadId: L.id, type: 'site_visit', scheduledAt: inMin(180) })).json();
    await clearAlerts();

    const moved = await call('admin', 'PATCH', `/v1/appointments/${a.id}`, { scheduledAt: inMin(240) });
    expect(moved.statusCode).toBe(200);
    expect((await alertsOf('kiran')).map((n) => n.kind)).toEqual(['appointment_moved']);

    await call('admin', 'PATCH', `/v1/appointments/${a.id}`, { userId: ctx.users.sravani.id });
    expect((await alertsOf('sravani')).map((n) => n.kind)).toEqual(['appointment_booked']);
    expect((await alertsOf('kiran')).map((n) => n.kind)).toEqual(['appointment_moved', 'appointment_cancelled']);

    const done = await call('sravani', 'PATCH', `/v1/appointments/${a.id}`, { status: 'cancelled' });
    expect(done.json().status).toBe('cancelled');
    expect((await alertsOf('sravani')).map((n) => n.kind)).toEqual(['appointment_booked']); // her own action
    expect((await call('admin', 'PATCH', `/v1/appointments/${a.id}`, { status: 'scheduled' })).statusCode).toBe(400);
    expect(await timelineTypes(L.id)).toEqual(expect.arrayContaining(['appointment_booked', 'appointment_moved', 'appointment_cancelled']));
  });

  it('books a missed appointment again by moving it', async () => {
    const L = await lead('kiran');
    const a = (await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: inMin(30) })).json();
    expect((await call('kiran', 'PATCH', `/v1/appointments/${a.id}`, { status: 'missed' })).json().status).toBe('missed');
    expect((await call('kiran', 'PATCH', `/v1/appointments/${a.id}`, { status: 'scheduled' })).statusCode).toBe(400);
    expect((await call('kiran', 'PATCH', `/v1/appointments/${a.id}`, { scheduledAt: inMin(90) })).json().status).toBe('scheduled');
  });

  it('lists the calendar by date range, everyone for managers and only their own for sales', async () => {
    const from = new Date(Date.now() - 60 * MIN).toISOString(), to = inMin(14 * 24 * 60);
    const mine = (await call('kiran', 'GET', `/v1/appointments?from=${from}&to=${to}`)).json().items;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((a: { user_id: string }) => a.user_id === ctx.users.kiran.id)).toBe(true);
    const asked = (await call('kiran', 'GET', `/v1/appointments?from=${from}&to=${to}&userId=${ctx.users.sravani.id}`)).json().items;
    expect(asked.every((a: { user_id: string }) => a.user_id === ctx.users.kiran.id)).toBe(true);

    const all = (await call('admin', 'GET', `/v1/appointments?from=${from}&to=${to}`)).json().items;
    expect(new Set(all.map((a: { user_id: string }) => a.user_id)).size).toBe(2);
    const sorted = all.map((a: { scheduled_at: string }) => a.scheduled_at);
    expect(sorted).toEqual([...sorted].sort());
    expect((await call('admin', 'GET', `/v1/appointments?from=${from}&to=${inMin(70 * 24 * 60)}`)).statusCode).toBe(400);
  });
});

describe('reminders', () => {
  it('reminds 15 minutes before, once, and again after the appointment moves', async () => {
    const L = await lead('kiran', 'Anil Kumar');
    const at = Date.now() + 3 * 60 * MIN;
    const a = (await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'site_visit', scheduledAt: new Date(at).toISOString() })).json();
    await clearAlerts();

    await runReminders(ctx.db, new Date(at - 16 * MIN));
    expect(await alertsFor('kiran', L.id)).toHaveLength(0);
    await runReminders(ctx.db, new Date(at - 15 * MIN));
    await runReminders(ctx.db, new Date(at - 14 * MIN));
    let soon = (await alertsFor('kiran', L.id)).filter((n) => n.kind === 'appointment_soon');
    expect(soon).toHaveLength(1);
    expect(soon[0].title).toBe('Site visit with Anil Kumar in 15 min');

    const later = at + 60 * MIN;
    await call('kiran', 'PATCH', `/v1/appointments/${a.id}`, { scheduledAt: new Date(later).toISOString() });
    await runReminders(ctx.db, new Date(later - 10 * MIN));
    soon = (await alertsFor('kiran', L.id)).filter((n) => n.kind === 'appointment_soon');
    expect(soon).toHaveLength(2);
  });

  it('asks how it went 30 minutes after an appointment still marked scheduled', async () => {
    const L = await lead('sravani');
    const at = Date.now() + 2 * MIN;
    await call('sravani', 'POST', '/v1/appointments', { leadId: L.id, type: 'callback', scheduledAt: new Date(at).toISOString() });
    await clearAlerts();
    await runReminders(ctx.db, new Date(at + 29 * MIN));
    expect((await alertsFor('sravani', L.id)).filter((n) => n.kind === 'appointment_overdue')).toHaveLength(0);
    await runReminders(ctx.db, new Date(at + 31 * MIN));
    await runReminders(ctx.db, new Date(at + 32 * MIN));
    expect((await alertsFor('sravani', L.id)).filter((n) => n.kind === 'appointment_overdue')).toHaveLength(1);
  });

  it('tells the salesperson when a follow-up falls due, but not for closed leads', async () => {
    const open = await lead('kiran', 'Follow Me');
    const closed = await lead('kiran', 'Closed One');
    const due = new Date(Date.now() + 5 * MIN);
    await call('kiran', 'PATCH', `/v1/leads/${open.id}`, { nextActionAt: due.toISOString() });
    await call('kiran', 'PATCH', `/v1/leads/${closed.id}`, { nextActionAt: due.toISOString() });
    await call('admin', 'PATCH', `/v1/leads/${closed.id}`, { status: 'won', dealValue: 9_000_000 });
    await clearAlerts();
    await runReminders(ctx.db, new Date(due.getTime() + MIN));
    await runReminders(ctx.db, new Date(due.getTime() + 2 * MIN));
    const f = (await alertsOf('kiran')).filter((n) => n.kind === 'followup_due');
    expect(f.map((n) => n.title)).toEqual(['Call Follow Me now']);
    expect(await alertsOf('sravani')).toHaveLength(0);
  });

  it('deletes alerts older than 90 days', async () => {
    await clearAlerts();
    await notify(ctx.db, [{ userId: ctx.users.kiran.id, kind: 'followup_due', title: 'old', dedupeKey: 'old:1' }, { userId: ctx.users.kiran.id, kind: 'followup_due', title: 'new', dedupeKey: 'new:1' }]);
    await ctx.db.updateTable('notifications').set({ created_at: new Date(Date.now() - KEEP_NOTIFICATIONS_MS - MIN) }).where('dedupe_key', '=', 'old:1').execute();
    expect(await pruneNotifications(ctx.db)).toBe(1);
    expect((await alertsOf('kiran')).map((n) => n.title)).toEqual(['new']);
  });
});

describe('lead changes', () => {
  it('alerts whoever a new lead is shared out to, but not a salesperson adding their own lead', async () => {
    await clearAlerts();
    const shared = await lead(undefined, 'Round Robin');
    const to = shared.assigned_to === ctx.users.kiran.id ? 'kiran' : 'sravani';
    const [a] = await alertsOf(to);
    expect(a).toMatchObject({ kind: 'lead_assigned', lead_id: shared.id, title: 'New lead: Round Robin' });
    expect(a.body).toMatch(/^From Manual entry/);

    await clearAlerts();
    const own = await call('kiran', 'POST', '/v1/leads', { name: 'Walk In', phone: '9123400001', source: 'walk_in' });
    expect(own.json().assigned_to).toBe(ctx.users.kiran.id);
    expect(await alertsOf('kiran')).toHaveLength(0);
  });

  it('moves upcoming appointments with a reassigned lead, and cancels them when the deal closes', async () => {
    const L = await lead('kiran', 'Moving Lead');
    const a = (await call('kiran', 'POST', '/v1/appointments', { leadId: L.id, type: 'site_visit', scheduledAt: inMin(300) })).json();
    await clearAlerts();

    await call('admin', 'PATCH', `/v1/leads/${L.id}`, { assignedTo: ctx.users.sravani.id });
    expect((await alertsOf('sravani')).map((n) => n.kind).sort()).toEqual(['appointment_booked', 'lead_assigned']);
    expect((await call('sravani', 'GET', `/v1/appointments/${a.id}`)).json().user_id).toBe(ctx.users.sravani.id);
    expect((await call('kiran', 'GET', `/v1/appointments/${a.id}`)).statusCode).toBe(404);

    await call('sravani', 'PATCH', `/v1/leads/${L.id}`, { status: 'won', dealValue: 12_000_000 });
    expect((await call('sravani', 'GET', `/v1/appointments/${a.id}`)).json().status).toBe('cancelled');
  });
});
