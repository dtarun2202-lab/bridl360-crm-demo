import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { Database } from './schema.js';

// int8 (bigint) and numeric come back as strings by default; our ids and rupee
// amounts fit safely in a JS number.
pg.types.setTypeParser(20, (v) => Number(v));

export type DB = Kysely<Database>;
export const KYSELY = Symbol('KYSELY');

export function createDb(connectionString: string, max = 20): DB {
  const pool = new pg.Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // A runaway query must not hold a connection forever.
    statement_timeout: 15_000,
    application_name: 'bridl360-crm-api',
  });
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
