/**
 * Development only: deletes ALL data (leads, users, API keys, messages, history)
 * and clears Redis (queues, rate limits, caches). The table structure stays.
 *
 *   npm run db:reset -- --yes
 *
 * Afterwards: `npm run create-admin` for your account, and optionally
 * `npm run seed` for the sample property catalogue.
 */
import { Redis } from 'ioredis';
import { sql } from 'kysely';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';

const env = loadEnv();
if (env.NODE_ENV === 'production') {
  console.error('Refusing to run: NODE_ENV is production.');
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  console.error(`This deletes every lead, user, API key and message in ${new URL(env.DATABASE_URL).pathname.slice(1)}.\nRun again with --yes to go ahead:  npm run db:reset -- --yes`);
  process.exit(1);
}

// Reference data that the migrations insert. Leads point at it, so it stays.
const KEEP = ['schema_migrations', 'lead_sources'];

await migrate(env.DATABASE_URL, () => undefined);
const db = createDb(env.DATABASE_URL, 2);
const { rows } = await sql<{ name: string }>`
  select quote_ident(c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition and c.relname <> all(${KEEP})`.execute(db);
await sql.raw(`truncate table ${rows.map((r) => r.name).join(', ')} restart identity`).execute(db);
await db.destroy();

const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1 });
await redis.flushdb();
await redis.quit();

console.log(`Cleared ${rows.length} tables and Redis. Next: npm run create-admin`);
