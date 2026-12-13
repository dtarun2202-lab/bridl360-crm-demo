/**
 * Creates an admin account, or makes an existing account an admin with a new password.
 * Interactive: the password is typed without being shown and is never stored in a file.
 *
 *   npm run create-admin
 */
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { z } from 'zod';
import { hashPassword, passwordProblem } from '../src/auth/password.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';
import { normalizePhone } from '../src/common/phone.js';

if (!stdin.isTTY) {
  console.error('Run this in a terminal: it asks for the password without showing it.');
  process.exit(1);
}

// Output goes through this, so typing can be hidden while the password is entered.
let hidden = false;
const out = new Writable({
  write(chunk, enc, cb) {
    if (!hidden) stdout.write(chunk, enc);
    cb();
  },
});
const rl = createInterface({ input: stdin, output: out, terminal: true });

async function ask(q: string, check: (v: string) => string | null): Promise<string> {
  for (;;) {
    const v = (await rl.question(q)).trim();
    const problem = check(v);
    if (!problem) return v;
    console.log(`  ${problem}`);
  }
}
async function askHidden(q: string): Promise<string> {
  stdout.write(q);
  hidden = true;
  try {
    return await rl.question('');
  } finally {
    hidden = false;
    stdout.write('\n');
  }
}

console.log('\nCreate a Bridl360 CRM admin account\n');
const name = await ask('Your name: ', (v) => (v.length >= 1 && v.length <= 120 ? null : 'Enter your name.'));
const email = (await ask('Email (you sign in with this): ', (v) => (z.email().safeParse(v).success ? null : 'Enter a valid email address.'))).toLowerCase();
const phoneIn = await ask('Mobile number (optional, press Enter to skip): ', (v) => (!v || normalizePhone(v) ? null : 'Not a valid phone number.'));
let password: string;
for (;;) {
  password = await askHidden('Password (at least 10 characters, with a letter and a digit): ');
  const problem = passwordProblem(password);
  if (problem) { console.log(`  ${problem}`); continue; }
  if ((await askHidden('Type it again: ')) !== password) { console.log('  The two passwords are different. Try again.'); continue; }
  break;
}
rl.close();

const env = loadEnv();
await migrate(env.DATABASE_URL, () => undefined);
const db = createDb(env.DATABASE_URL, 2);
const values = {
  name,
  phone: phoneIn ? normalizePhone(phoneIn) : null,
  role: 'admin' as const,
  active: true,
  receives_leads: false,
  password_hash: await hashPassword(password),
  password_set_at: new Date(),
  updated_at: new Date(),
};
const existing = await db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst();
if (existing) {
  await db.updateTable('users').set(values).where('id', '=', existing.id).execute();
  await db.updateTable('refresh_tokens').set({ revoked_at: new Date() }).where('user_id', '=', existing.id).where('revoked_at', 'is', null).execute();
  console.log(`\n${email} already had an account. It is now an admin with the new password, and its old sessions are signed out.`);
} else {
  await db.insertInto('users').values({ ...values, email }).execute();
  console.log(`\nAdmin account created for ${email}.`);
}
await db.insertInto('audit_log').values({ action: 'user.admin_cli', entity: 'user', data: JSON.stringify({ email, existing: !!existing }) }).execute().catch(() => undefined);
console.log(`Sign in at ${env.APP_URL}\n`);
await db.destroy();
