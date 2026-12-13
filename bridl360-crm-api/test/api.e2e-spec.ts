import { randomUUID } from 'node:crypto';
import { boot, drain, login, metaSign, SITE_KEY, type Ctx } from './helpers.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await boot();
});
afterAll(async () => {
  await ctx.app.close();
});

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
// Each form gets its own client address so the per-IP limit (tested on its own below) stays out of the way.
let ip = 0;
const website = (body: Record<string, unknown>, key = SITE_KEY, remoteAddress = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`) =>
  ctx.app.inject({ method: 'POST', url: '/v1/ingest/website', remoteAddress, headers: { 'x-site-key': key }, payload: { consent: true, ...body } });
const meta = (body: unknown, signature?: string) => {
  const raw = JSON.stringify(body);
  return ctx.app.inject({
    method: 'POST',
    url: '/v1/ingest/meta',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? metaSign(raw) },
    payload: raw,
  });
};
const waMessage = (from: string, id: string, text: string, name?: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: from, profile: { name } }], messages: [{ id, from, timestamp: '1764900000', type: 'text', text: { body: text } }] } }] }],
});

describe('auth', () => {
  it('rejects requests without a token', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/leads' })).statusCode).toBe(401);
  });

  it('rejects a wrong password with the same message as an unknown email', async () => {
    const a = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'admin@test.local', password: 'wrong-password-1' } });
    const b = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'nobody@test.local', password: 'wrong-password-1' } });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().message).toBe(b.json().message);
  });

  it('rotates refresh tokens and revokes the login when an old one is reused', async () => {
    const { cookie } = await login(ctx, 'kiran');
    const first = await ctx.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { cookie } });
    expect(first.statusCode).toBe(200);
    const newCookie = String(first.headers['set-cookie']);
    // Replaying the first token (as a thief would) kills the whole session...
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { cookie } })).statusCode).toBe(401);
    // ...including the token the real user was given.
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { cookie: newCookie } })).statusCode).toBe(401);
  });

  it('sets the refresh cookie httpOnly and SameSite=Strict', async () => {
    const { cookie } = await login(ctx, 'kiran');
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it('keeps sales users out of admin routes', async () => {
    const { token } = await login(ctx, 'kiran');
    const res = await ctx.app.inject({ method: 'POST', url: '/v1/users', headers: auth(token), payload: { name: 'X', email: 'x@test.local', role: 'admin', password: 'Password1234' } });
    expect(res.statusCode).toBe(403);
  });
});

describe('lead intake', () => {
  it('needs the site key, consent and a valid body', async () => {
    expect((await website({ name: 'A', phone: '9876500001' }, 'wrong-key-wrong-key')).statusCode).toBe(401);
    expect((await website({ name: 'A', phone: '9876500001', consent: false })).statusCode).toBe(400);
    expect((await website({ phone: '9876500001' })).statusCode).toBe(400);
  });

  it('limits one address to 10 forms a minute', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await website({ name: 'Flood', phone: '9876500009' }, SITE_KEY, '203.0.113.7')).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 202)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('accepts bots silently but stores nothing', async () => {
    const before = await ctx.db.selectFrom('inbound_events').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    const res = await website({ name: 'Bot', phone: '9876500002', company_website: 'http://spam' });
    expect(res.statusCode).toBe(202);
    const after = await ctx.db.selectFrom('inbound_events').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    expect(Number(after.n)).toBe(Number(before.n));
  });

  it('records a resubmitted form once', async () => {
    const submissionId = randomUUID();
    const a = await website({ name: 'Retry', phone: '9876500003', submissionId });
    const b = await website({ name: 'Retry', phone: '9876500003', submissionId, formType: 'site_visit' });
    expect(a.json().reference).toBeTypeOf('number');
    expect(b.json().reference).toBe(a.json().reference);
  });

  it('matches the same person across website, WhatsApp and a portal into one lead', async () => {
    await website({ name: 'Priya Reddy', phone: '+91 98765 11111', email: 'priya@example.com' });
    expect((await meta(waMessage('919876511111', 'wamid.A1', 'Is it ready to move?', 'Priya'))).statusCode).toBe(200);

    const { token } = await login(ctx, 'admin');
    const key = await ctx.app.inject({ method: 'POST', url: '/v1/integrations', headers: auth(token), payload: { sourceKey: '99acres', name: '99acres feed' } });
    expect(key.statusCode).toBe(201);
    const hook = await ctx.app.inject({
      method: 'POST',
      url: '/v1/ingest/webhook',
      headers: { 'x-api-key': key.json().apiKey },
      payload: { externalId: '99-555', name: 'Priya R', email: 'PRIYA@example.com', budget: 9000000 },
    });
    expect(hook.statusCode).toBe(202);
    await drain(ctx);

    const leads = await ctx.db.selectFrom('leads').selectAll().where('phone', '=', '+919876511111').execute();
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ name: 'Priya Reddy', first_source: 'website', last_source: '99acres', touch_count: 3, budget: 9000000 });
    const ids = await ctx.db.selectFrom('lead_identities').select(['kind', 'value']).where('lead_id', '=', leads[0].id).orderBy('kind').execute();
    expect(ids.map((i) => i.kind)).toEqual(['phone', 'email', 'whatsapp', 'external']);
  });

  it('takes the three forms on the Bridl360 website', async () => {
    await ctx.db
      .insertInto('properties')
      .values({ code: 'VERANDA-KOKAPET', title: 'The Veranda Residences', location: 'Kokapet', type: 'apartment', price: 28_000_000 })
      .onConflict((oc) => oc.column('code').doNothing())
      .execute();
    // Contact page, step 1 + step 2.
    const consult = await website({
      formType: 'consultation', name: 'Anil Kumar', email: 'anil@example.com', countryCode: '+971', phone: '50 123 4567',
      location: 'Kokapet', budgetRange: '1.3-3', bhk: '3 BHK', propertyType: 'Villas', page: '/contact',
    });
    expect(consult.statusCode).toBe(202);
    // "Get Floor Plans & Direct Builder Price" on a project page.
    const project = await website({
      formType: 'project_enquiry', name: 'Sravani', email: 'sravani@example.com', phone: '+91 98765 22222',
      projectId: 'veranda-kokapet', projectName: 'The Veranda Residences', location: 'Kokapet', page: '/projects/veranda-kokapet',
    });
    expect(project.statusCode).toBe(202);
    // Chat assistant "Request Callback".
    const callback = await website({ formType: 'callback', name: 'Ravi', phone: '9876522333', message: 'Asked: 3 bhk in kokapet under 3 cr' });
    expect(callback.statusCode).toBe(202);
    expect((await website({ name: 'X', phone: '9876522444', budgetRange: '2-4' })).statusCode).toBe(400);
    await drain(ctx);

    const a = await ctx.db.selectFrom('leads').selectAll().where('phone', '=', '+971501234567').executeTakeFirstOrThrow();
    expect(a).toMatchObject({ name: 'Anil Kumar', property_type: 'villa', budget: 30_000_000, location: 'Kokapet', first_source: 'website' });
    const touch = await ctx.db.selectFrom('lead_touches').select(['message', 'meta']).where('lead_id', '=', a.id).executeTakeFirstOrThrow();
    expect(touch.message).toBe('1-on-1 consultation request: 3 BHK · Villas · ₹1.3 Cr – ₹3 Cr · Kokapet');
    expect(touch.meta).toMatchObject({ form: 'consultation', bhk: '3 BHK', budgetRange: '1.3-3' });

    const b = await ctx.db
      .selectFrom('leads')
      .innerJoin('properties', 'properties.id', 'leads.property_id')
      .select(['leads.id', 'properties.code'])
      .where('leads.phone', '=', '+919876522222')
      .executeTakeFirstOrThrow();
    expect(b.code).toBe('VERANDA-KOKAPET');

    const c = await ctx.db.selectFrom('leads').select('id').where('phone', '=', '+919876522333').executeTakeFirstOrThrow();
    const ct = await ctx.db.selectFrom('lead_touches').select('message').where('lead_id', '=', c.id).executeTakeFirstOrThrow();
    expect(ct.message).toBe('Callback request (chat)\nAsked: 3 bhk in kokapet under 3 cr');
  });

  it('rejects Meta webhooks with a bad signature', async () => {
    expect((await meta(waMessage('919876522222', 'wamid.B1', 'hi'), 'sha256=deadbeef')).statusCode).toBe(401);
  });

  it('creates a lead from an Instagram message with no phone number', async () => {
    await meta({ object: 'instagram', entry: [{ messaging: [{ sender: { id: '1784140000009999' }, timestamp: 1764900000000, message: { mid: 'm_1', text: 'Price?' } }] }] });
    await drain(ctx);
    const id = await ctx.db.selectFrom('lead_identities').select('lead_id').where('kind', '=', 'instagram').where('value', '=', '1784140000009999').executeTakeFirst();
    expect(id).toBeDefined();
  });

  it('keeps an unusable payload as failed instead of losing it', async () => {
    await meta({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '12345' } }] }] });
    await drain(ctx);
    const ev = await ctx.db.selectFrom('inbound_events').select(['status', 'error']).where('source_key', '=', 'meta_lead_ads').executeTakeFirstOrThrow();
    expect(ev.status).toBe('failed');
    expect(ev.error).toMatch(/META_PAGE_TOKEN/);
  });

  it('never creates two leads when the same person arrives twice at once', async () => {
    for (let i = 0; i < 5; i++) await website({ name: `Race ${i}`, phone: '9876533333' });
    const pending = await ctx.db.selectFrom('inbound_events').select(['id', 'received_at']).where('status', '=', 'received').execute();
    await Promise.all(pending.map((e) => ctx.processor.process(e.id, e.received_at)));
    const leads = await ctx.db.selectFrom('leads').select(['id', 'touch_count']).where('phone', '=', '+919876533333').execute();
    expect(leads).toHaveLength(1);
    expect(leads[0].touch_count).toBe(5);
  });

  it('spreads new leads across the team', async () => {
    for (let i = 0; i < 6; i++) await website({ name: `RR ${i}`, phone: `98765440${i}0` });
    await drain(ctx);
    const rows = await ctx.db.selectFrom('leads').select('assigned_to').where('name', 'like', 'RR %').execute();
    const counts = rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.assigned_to!]: (m[r.assigned_to!] ?? 0) + 1 }), {});
    expect(Object.keys(counts).sort()).toEqual([ctx.users.kiran.id, ctx.users.sravani.id].sort());
    expect(Object.values(counts)).toEqual([3, 3]);
  });
});

describe('properties', () => {
  it('lets admins and managers add and edit a project, which website enquiries and leads then use', async () => {
    const { token } = await login(ctx, 'admin');
    const body = { code: 'lake-view-kollur', title: 'Lake View Residences', location: 'Kollur', type: 'apartment', bhk: '2 & 3 BHK', price: 9_500_000, areaSqft: 1250, possession: 'Mar 2028', status: 'upcoming' };
    const res = await ctx.app.inject({ method: 'POST', url: '/v1/properties', headers: auth(token), payload: body });
    expect(res.statusCode).toBe(201);
    const p = res.json();
    expect(p).toMatchObject({ code: 'LAKE-VIEW-KOLLUR', title: 'Lake View Residences', city: 'Hyderabad', area_sqft: 1250, status: 'upcoming' });

    expect((await ctx.app.inject({ method: 'POST', url: '/v1/properties', headers: auth(token), payload: body })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/properties', headers: auth(token), payload: { ...body, code: 'X', price: -1 } })).statusCode).toBe(400);
    const sales = await login(ctx, 'kiran');
    expect((await ctx.app.inject({ method: 'POST', url: '/v1/properties', headers: auth(sales.token), payload: { ...body, code: 'OTHER-ONE' } })).statusCode).toBe(403);

    const edit = await ctx.app.inject({ method: 'PATCH', url: `/v1/properties/${p.id}`, headers: auth(token), payload: { price: 9_900_000, status: 'available' } });
    expect(edit.json()).toMatchObject({ price: 9_900_000, status: 'available', title: 'Lake View Residences' });
    const list = await ctx.app.inject({ method: 'GET', url: '/v1/properties', headers: auth(sales.token) });
    expect(list.json().map((x: { code: string }) => x.code)).toContain('LAKE-VIEW-KOLLUR');

    // A project-page enquiry for it is linked to the new property.
    await website({ formType: 'project_enquiry', name: 'Kollur Buyer', phone: '9876577001', projectId: 'lake-view-kollur' });
    await drain(ctx);
    const lead = await ctx.db.selectFrom('leads').select('property_id').where('phone', '=', '+919876577001').executeTakeFirstOrThrow();
    expect(lead.property_id).toBe(p.id);
  });
});

describe('lead list', () => {
  it('pages through every lead exactly once', async () => {
    const { token } = await login(ctx, 'admin');
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const res = await ctx.app.inject({ method: 'GET', url: `/v1/leads?limit=3${cursor ? `&cursor=${cursor}` : ''}`, headers: auth(token) });
      expect(res.statusCode).toBe(200);
      const page = res.json() as { items: { id: number }[]; nextCursor: string | null };
      seen.push(...page.items.map((l) => l.id));
      cursor = page.nextCursor;
    } while (cursor);
    const total = await ctx.db.selectFrom('leads').select((eb) => eb.fn.countAll<number>().as('n')).where('deleted_at', 'is', null).executeTakeFirstOrThrow();
    expect(seen.length).toBe(Number(total.n));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('shows sales users only their own leads, and hides others as not found', async () => {
    const { token } = await login(ctx, 'kiran');
    const res = await ctx.app.inject({ method: 'GET', url: '/v1/leads?limit=200', headers: auth(token) });
    const items = res.json().items as { id: number; assigned_to: string }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((l) => l.assigned_to === ctx.users.kiran.id)).toBe(true);
    const other = await ctx.db.selectFrom('leads').select('id').where('assigned_to', '=', ctx.users.sravani.id).executeTakeFirstOrThrow();
    expect((await ctx.app.inject({ method: 'GET', url: `/v1/leads/${other.id}`, headers: auth(token) })).statusCode).toBe(404);
  });

  it('filters by status, source and phone search', async () => {
    const { token } = await login(ctx, 'admin');
    const get = async (qs: string) => (await ctx.app.inject({ method: 'GET', url: `/v1/leads?${qs}`, headers: auth(token) })).json().items as { phone: string; first_source: string }[];
    expect((await get('q=11111')).map((l) => l.phone)).toEqual(['+919876511111']);
    expect((await get('q=PRIYA%40exam')).map((l) => l.phone)).toEqual(['+919876511111']);
    expect((await get('source=instagram')).every((l) => l.first_source === 'instagram')).toBe(true);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/leads?status=bogus', headers: auth(token) })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: 'GET', url: '/v1/leads?cursor=garbage', headers: auth(token) })).statusCode).toBe(400);
  });

  it('logs a call and moves a new lead to contacted', async () => {
    const { token } = await login(ctx, 'kiran');
    const lead = await ctx.db.selectFrom('leads').select('id').where('assigned_to', '=', ctx.users.kiran.id).where('status', '=', 'new').executeTakeFirstOrThrow();
    const res = await ctx.app.inject({ method: 'POST', url: `/v1/leads/${lead.id}/calls`, headers: auth(token), payload: { outcome: 'interested', durationSec: 95 } });
    expect(res.statusCode).toBe(201);
    const after = await ctx.db.selectFrom('leads').select(['status', 'last_outcome', 'is_new']).where('id', '=', lead.id).executeTakeFirstOrThrow();
    expect(after).toEqual({ status: 'contacted', last_outcome: 'interested', is_new: false });
  });
});
