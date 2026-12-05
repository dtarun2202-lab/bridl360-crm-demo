/**
 * Times the lead list over HTTP against a running API (npm run dev / start),
 * for the filter combinations the CRM screens use. Run after seed:bulk.
 *
 *   npm run bench                       # http://127.0.0.1:$PORT
 *   BENCH_URL=http://host:4000 npm run bench
 *
 * Signs its own short-lived tokens with JWT_SECRET, so no password is needed.
 * Dev only: it needs the signing secret.
 */
import { performance } from 'node:perf_hooks';
import { SignJWT } from 'jose';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/db.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('bench refuses to run against production.');
const BASE = process.env.BENCH_URL ?? `http://127.0.0.1:${env.PORT}`;
const RUNS = 15;
const WARMUP = 2;

const db = createDb(env.DATABASE_URL, 1);
const admin = await db.selectFrom('users').select(['id', 'name', 'role']).where('role', '=', 'admin').orderBy('created_at').executeTakeFirstOrThrow();
const rep = await db.selectFrom('users').select(['id', 'name', 'role']).where('role', '=', 'sales').orderBy('email').executeTakeFirstOrThrow();
const prop = await db.selectFrom('properties').select('id').orderBy('code').executeTakeFirstOrThrow();
const sample = await db.selectFrom('leads').select(['phone', 'name', 'email']).where('deleted_at', 'is', null).where('email', 'is not', null).orderBy('id', 'desc').offset(5000).limit(1).executeTakeFirstOrThrow();
const { n } = await db.selectFrom('leads').select((eb) => eb.fn.countAll<number>().as('n')).where('deleted_at', 'is', null).executeTakeFirstOrThrow();
await db.destroy();

const key = new TextEncoder().encode(env.JWT_SECRET);
const token = (u: { id: string; name: string; role: string }) =>
  new SignJWT({ role: u.role, name: u.name }).setProtectedHeader({ alg: 'HS256' }).setSubject(u.id)
    .setIssuer('bridl360-crm').setAudience('bridl360-crm-api').setIssuedAt().setExpirationTime('15m').sign(key);
const tokens = { admin: await token(admin), rep: await token(rep) };

async function get(who: keyof typeof tokens, path: string) {
  const t = performance.now();
  const res = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${tokens[who]}` } });
  const body = (await res.json()) as { items?: unknown[]; nextCursor?: string | null; total?: number };
  if (res.status === 429) {
    // The API's per-user limit (600/min) applies to the bench too: wait it out, don't time it.
    const wait = Number(res.headers.get('retry-after') ?? 60);
    console.log(`  (rate limited, waiting ${wait}s)`);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return get(who, path);
  }
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(body)}`);
  return { ms: performance.now() - t, body };
}

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)];
const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();
const digits = sample.phone!.slice(-6);

const cases: [string, keyof typeof tokens, string][] = [
  ['All leads, newest first', 'admin', '/v1/leads?limit=50'],
  ['Status = new', 'admin', '/v1/leads?status=new&limit=50'],
  ['Status = followup,appointment', 'admin', '/v1/leads?status=followup,appointment&limit=50'],
  ['Source = instagram', 'admin', '/v1/leads?source=instagram&limit=50'],
  ['One property', 'admin', `/v1/leads?propertyId=${prop.id}&limit=50`],
  ['Created in the last 30 days', 'admin', `/v1/leads?createdFrom=${monthAgo}&limit=50`],
  ['Budget 80L-1.2Cr, status new', 'admin', '/v1/leads?budgetMin=8000000&budgetMax=12000000&status=new&limit=50'],
  ['Score >= 80, sorted by score', 'admin', '/v1/leads?scoreMin=80&sort=score&limit=50'],
  ['Unassigned', 'admin', '/v1/leads?assignedTo=unassigned&limit=50'],
  ['Location = Kokapet', 'admin', '/v1/leads?location=Kokapet&limit=50'],
  ['Phone search (6 digits)', 'admin', `/v1/leads?q=${digits}&limit=50`],
  ['Name search', 'admin', `/v1/leads?q=${encodeURIComponent(sample.name.split(' ')[0])}&limit=50`],
  ['Email prefix search', 'admin', `/v1/leads?q=${encodeURIComponent(`${String(sample.email).split('@')[0]}@`)}&limit=50`],
  ['Sales rep: my leads', 'rep', '/v1/leads?limit=50'],
  ['Sales rep: my follow-ups due this week', 'rep', `/v1/leads?status=followup&dueBefore=${inAWeek}&sort=next_action&limit=50`],
  ['Sales rep: my new leads', 'rep', '/v1/leads?isNew=true&limit=50'],
  ['Max page size (200)', 'admin', '/v1/leads?limit=200'],
  // Worst cases: few or no matches, where "newest first + LIMIT" can turn into a full scan.
  ['Name search, no match', 'admin', '/v1/leads?q=Zebedee&limit=50'],
  ['Rare combo: won + walk_in + Kokapet', 'admin', '/v1/leads?status=won&source=walk_in&location=Kokapet&limit=50'],
  ['Phone search, no match', 'admin', '/v1/leads?q=5550001&limit=50'],
];

console.log(`\nBenchmarking ${BASE} against ${Number(n).toLocaleString()} leads (${RUNS} runs each, ${WARMUP} warm-up)\n`);
console.log(`${'Query'.padEnd(42)} ${'rows'.padStart(5)} ${'p50 ms'.padStart(8)} ${'p95 ms'.padStart(8)} ${'max ms'.padStart(8)}`);
console.log('-'.repeat(75));

const results: { name: string; p95: number }[] = [];
for (const [name, who, path] of cases) {
  for (let i = 0; i < WARMUP; i++) await get(who, path);
  const times: number[] = [];
  let rows = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = await get(who, path);
    times.push(r.ms);
    rows = r.body.items?.length ?? 0;
  }
  results.push({ name, p95: pct(times, 95) });
  console.log(`${name.padEnd(42)} ${String(rows).padStart(5)} ${pct(times, 50).toFixed(1).padStart(8)} ${pct(times, 95).toFixed(1).padStart(8)} ${Math.max(...times).toFixed(1).padStart(8)}`);
}

// Deep paging: keyset cursors should make page 100 as fast as page 1.
let cursor: string | null | undefined = null;
const pageTimes: number[] = [];
for (let page = 1; page <= 100; page++) {
  const r = await get('admin', `/v1/leads?limit=50${cursor ? `&cursor=${cursor}` : ''}`);
  pageTimes.push(r.ms);
  cursor = r.body.nextCursor;
  if (!cursor) break;
}
console.log('-'.repeat(75));
console.log(`Paging: page 1 ${pageTimes[0].toFixed(1)} ms, page ${pageTimes.length} ${pageTimes.at(-1)!.toFixed(1)} ms (${pageTimes.length * 50} rows walked)`);

// Concurrency: 50 users loading their list at once.
const t = performance.now();
const burst = await Promise.all(Array.from({ length: 50 }, (_, i) => get(i % 2 ? 'admin' : 'rep', `/v1/leads?limit=50&status=${['new', 'followup', 'contacted'][i % 3]}`)));
const wall = performance.now() - t;
console.log(`Burst: 50 concurrent list requests in ${wall.toFixed(0)} ms (p95 ${pct(burst.map((b) => b.ms), 95).toFixed(1)} ms)`);

const slow = results.filter((r) => r.p95 > 200);
console.log(slow.length ? `\nOver 200 ms p95: ${slow.map((s) => s.name).join(', ')}` : '\nEvery query is under 200 ms at p95.');
