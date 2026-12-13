import { createHmac } from 'node:crypto';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { Redis } from 'ioredis';
import { hashPassword } from '../src/auth/password.js';
import { REDIS } from '../src/common/tokens.js';
import { KYSELY, type DB } from '../src/db/db.js';
import { IngestProcessor } from '../src/ingest/ingest.processor.js';
import { IngestService } from '../src/ingest/ingest.service.js';
import { createApp } from '../src/main.js';

export interface Ctx {
  app: NestNodeApplication;
  db: DB;
  processor: IngestProcessor;
  users: Record<'admin' | 'kiran' | 'sravani', { id: string; email: string; password: string }>;
}

export const SITE_KEY = 'test-site-key-0123456789';
export const META_SECRET = 'meta-test-secret';

export async function boot(): Promise<Ctx> {
  const app = await createApp();
  await app.init();
  const db = app.get<DB>(KYSELY);
  await (app.get(REDIS) as Redis).flushdb();
  // The queue is not under test here: events are processed directly and synchronously.
  const ingest = app.get(IngestService);
  ingest.enqueue = async () => undefined as never;

  await db.deleteFrom('leads').execute();
  await db.deleteFrom('inbound_events').execute();
  await db.deleteFrom('inbound_dedupe').execute();
  await db.deleteFrom('refresh_tokens').execute();
  await db.deleteFrom('integrations').execute();
  await db.deleteFrom('users').execute();

  const password = 'Correct-horse-42';
  const hash = await hashPassword(password);
  const mk = async (name: string, email: string, role: 'admin' | 'sales', receives = true) =>
    (await db.insertInto('users').values({ name, email, role, password_hash: hash, receives_leads: receives, password_set_at: new Date() }).returning('id').executeTakeFirstOrThrow()).id;
  const users = {
    admin: { id: await mk('Admin', 'admin@test.local', 'admin', false), email: 'admin@test.local', password },
    kiran: { id: await mk('Kiran', 'kiran@test.local', 'sales'), email: 'kiran@test.local', password },
    sravani: { id: await mk('Sravani', 'sravani@test.local', 'sales'), email: 'sravani@test.local', password },
  };
  return { app, db, processor: app.get(IngestProcessor), users };
}

export async function login(ctx: Ctx, who: keyof Ctx['users']) {
  const res = await ctx.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: ctx.users[who].email, password: ctx.users[who].password } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  return { token: res.json().accessToken as string, cookie: String(res.headers['set-cookie']) };
}

/** Processes every event still waiting, as the worker would. */
export async function drain(ctx: Ctx) {
  const pending = await ctx.db.selectFrom('inbound_events').select(['id', 'received_at']).where('status', '=', 'received').orderBy('id').execute();
  for (const e of pending) await ctx.processor.process(e.id, e.received_at);
}

export function metaSign(body: string) {
  return `sha256=${createHmac('sha256', META_SECRET).update(body).digest('hex')}`;
}
