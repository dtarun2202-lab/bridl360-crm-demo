import pg from 'pg';
import { migrate } from '../src/db/migrate.js';

const TEST_DB = 'bridl360_test';
const ADMIN_URL = 'postgres://bridl360:devpassword@127.0.0.1:5432/bridl360';
const TEST_URL = `postgres://bridl360:devpassword@127.0.0.1:5432/${TEST_DB}`;

/** Fresh test database for every run: drop, recreate, migrate. */
export default async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${TEST_DB} with (force)`);
  await admin.query(`create database ${TEST_DB}`);
  await admin.end();
  await migrate(TEST_URL, () => undefined);
}
