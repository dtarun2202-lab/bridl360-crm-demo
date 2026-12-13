/**
 * Load-test data: adds N synthetic leads (default 1,000,000) spread over two
 * years, with realistic status, source, assignee, property and budget mixes,
 * plus their phone/email identities. Rows are generated inside Postgres, so
 * nothing large passes through Node.
 *
 *   npm run seed:bulk            # 1,000,000 leads
 *   npm run seed:bulk -- 200000  # any other amount
 *
 * Dev/test databases only. Run `npm run seed` first (users and properties).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { hashPassword } from '../src/auth/password.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/db.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('seed:bulk refuses to run against production.');

const total = Number(process.argv[2] ?? 1_000_000);
const BATCH = 100_000;
const REPS = 20; // a realistic sales team, so per-rep queries are selective

// One connection, no statement timeout: batch inserts maintain many indexes.
const db = createDb(env.DATABASE_URL, 1);
await sql`set statement_timeout = 0`.execute(db);

const props = await db.selectFrom('properties').select(['id', 'type', 'location']).orderBy('code').execute();
if (!props.length) throw new Error('No properties found. Run `npm run seed` first.');

// Extra sales reps for the load test. Unusable random passwords; kept out of the live round-robin.
const unusable = await hashPassword(randomBytes(24).toString('base64url'));
const existingSales = await db.selectFrom('users').select('id').where('role', '=', 'sales').execute();
for (let i = existingSales.length + 1; i <= REPS; i++) {
  await db
    .insertInto('users')
    .values({ name: `Load-test Rep ${i}`, email: `loadtest-rep-${i}@bridl360.local`, role: 'sales', password_hash: unusable, receives_leads: false })
    .onConflict((oc) => oc.column('email').doNothing())
    .execute();
}
const reps = (await db.selectFrom('users').select('id').where('role', '=', 'sales').orderBy('email').execute()).map((r) => r.id);

const first = ['Rahul', 'Priya', 'Arjun', 'Sneha', 'Vikram', 'Anjali', 'Karthik', 'Divya', 'Suresh', 'Lakshmi', 'Ravi', 'Meena', 'Aditya', 'Pooja', 'Naveen', 'Swathi', 'Harsha', 'Keerthi', 'Mahesh', 'Bhavana', 'Sai', 'Deepika', 'Venkat', 'Ramya', 'Ajay', 'Sowmya', 'Kiran', 'Nikhil', 'Tejaswini', 'Manoj'];
const last = ['Reddy', 'Rao', 'Sharma', 'Naidu', 'Kumar', 'Varma', 'Gupta', 'Iyer', 'Chowdary', 'Patel', 'Goud', 'Shetty', 'Menon', 'Nair', 'Joshi', 'Agarwal', 'Pillai', 'Das', 'Singh', 'Mehta'];

const { start } = (await sql<{ start: number }>`select coalesce(max(id), 0)::int as start from leads`.execute(db)).rows[0];
console.log(`Adding ${total.toLocaleString()} leads across ${reps.length} reps and ${props.length} properties...`);
const t0 = Date.now();

for (let done = 0; done < total; done += BATCH) {
  const from = start + done + 1;
  const to = start + Math.min(done + BATCH, total);
  const tb = Date.now();
  await sql`
    insert into leads (name, phone, email, status, property_id, property_type, location, budget,
                       first_source, last_source, touch_count, assigned_to, score, next_action_at,
                       first_contacted_at, last_contacted_at, consent_at, is_new, created_at, updated_at)
    select fn || ' ' || ln,
           '+917' || lpad(g::text, 9, '0'),
           case when r_email < 0.5 then lower(fn) || '.' || lower(ln) || g || '@example.com' end,
           st::lead_status,
           (${props.map((p) => p.id)}::uuid[])[pi],
           (${props.map((p) => p.type)}::property_type[])[pi],
           (${props.map((p) => p.location)}::text[])[pi],
           (30 + floor(random() * 470))::bigint * 100000,
           src, src, 1 + floor(random() * 3)::int,
           case when r_assign < 0.03 then null else (${reps}::uuid[])[1 + floor(random() * ${reps.length})::int] end,
           floor(random() * 101)::smallint,
           case when st in ('contacted', 'followup', 'appointment', 'postponed') and random() < 0.7
                then now() + (random() * 28 - 14) * interval '1 day' end,
           case when st <> 'new' then c + random() * interval '2 days' end,
           case when st <> 'new' then least(now(), c + random() * interval '30 days') end,
           c,
           st = 'new',
           c,
           least(now(), c + random() * interval '60 days')
    from (
      select g,
             now() - random() * interval '730 days' as c,
             (${first}::text[])[1 + floor(random() * ${first.length})::int] as fn,
             (${last}::text[])[1 + floor(random() * ${last.length})::int] as ln,
             1 + floor(random() * ${props.length})::int as pi,
             random() as r_email,
             random() as r_assign,
             case when r < 0.25 then 'new' when r < 0.45 then 'contacted' when r < 0.65 then 'followup'
                  when r < 0.73 then 'appointment' when r < 0.77 then 'won' when r < 0.95 then 'lost' else 'postponed' end as st,
             case when s < 0.25 then 'website' when s < 0.40 then 'whatsapp' when s < 0.55 then 'meta_lead_ads'
                  when s < 0.63 then 'instagram' when s < 0.73 then '99acres' when s < 0.81 then 'magicbricks'
                  when s < 0.87 then 'housing' when s < 0.93 then 'google_ads' when s < 0.96 then 'walk_in' else 'manual' end as src
      from (select g, random() as r, random() as s from generate_series(${from}::bigint, ${to}::bigint) g) base
    ) x`.execute(db);
  console.log(`  ${(to - start).toLocaleString().padStart(11)} leads  (${((Date.now() - tb) / 1000).toFixed(1)}s)`);
}

console.log('Recording identities...');
await sql`
  insert into lead_identities (kind, value, lead_id)
  select 'phone', phone, id from leads where id > ${start} and phone is not null
  on conflict do nothing`.execute(db);
await sql`
  insert into lead_identities (kind, value, lead_id)
  select 'email', email::text, id from leads where id > ${start} and email is not null
  on conflict do nothing`.execute(db);

console.log('Updating planner statistics...');
await sql`analyze leads`.execute(db);
await sql`analyze lead_identities`.execute(db);

const { n } = (await sql<{ n: number }>`select count(*)::int as n from leads`.execute(db)).rows[0];
console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(0)}s. leads table now holds ${n.toLocaleString()} rows.`);
await db.destroy();
