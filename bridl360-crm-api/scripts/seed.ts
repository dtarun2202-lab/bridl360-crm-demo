/**
 * Starting data for a fresh install: an admin, two sales users, the six sample
 * properties and an API key for testing the webhook. Safe to run twice.
 * Passwords are generated and printed once; nothing secret is stored in this file.
 */
import { createHash, randomBytes } from 'node:crypto';
import { hashPassword } from '../src/auth/password.js';
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';

const env = loadEnv();
await migrate(env.DATABASE_URL, () => undefined);
const db = createDb(env.DATABASE_URL, 2);

const pw = () => `${randomBytes(9).toString('base64url')}7a`;
const people = [
  { name: 'S.L.N Prahaladh', email: process.env.SEED_ADMIN_EMAIL ?? 'admin@bridl360.local', role: 'admin' as const },
  { name: 'Kiran Varma', email: 'kiran@bridl360.local', role: 'sales' as const },
  { name: 'Sravani Kota', email: 'sravani@bridl360.local', role: 'sales' as const },
];

console.log('\nUsers (passwords are shown only now, change them after signing in):');
for (const p of people) {
  const password = pw();
  const row = await db
    .insertInto('users')
    .values({ ...p, password_hash: await hashPassword(password) })
    .onConflict((oc) => oc.column('email').doNothing())
    .returning('id')
    .executeTakeFirst();
  console.log(row ? `  ${p.role.padEnd(6)} ${p.email}  password: ${password}` : `  ${p.email} already exists, unchanged`);
}

const properties = [
  { code: 'KOKAPET-RES', title: 'Kokapet Residency', location: 'Kokapet', type: 'apartment', bhk: '3 BHK', price: 10_000_000, area_sqft: 1850, possession: 'Ready to move' },
  { code: 'SKYLINE', title: 'Skyline Towers', location: 'Gachibowli', type: 'apartment', bhk: '2 & 3 BHK', price: 8_500_000, area_sqft: 1450, possession: 'Dec 2027' },
  { code: 'URBAN-HTS', title: 'Urban Heights', location: 'Kondapur', type: 'apartment', bhk: '2 BHK', price: 7_200_000, area_sqft: 1200, possession: 'Ready to move' },
  { code: 'ELITE-RES', title: 'Elite Residency', location: 'Narsingi', type: 'villa', bhk: '4 BHK', price: 24_000_000, area_sqft: 3600, possession: 'Ready to move' },
  { code: 'PALM-MDW', title: 'Palm Meadows', location: 'Tellapur', type: 'plot', bhk: null, price: 6_500_000, area_sqft: 2400, possession: 'Ready for registration' },
  { code: 'TECH-PARK', title: 'Tech Park Square', location: 'Financial District', type: 'commercial', bhk: null, price: 16_000_000, area_sqft: 2200, possession: 'Jun 2027' },
] as const;
await db.insertInto('properties').values(properties.map((p) => ({ ...p }))).onConflict((oc) => oc.column('code').doNothing()).execute();
console.log(`\nProperties: ${properties.map((p) => p.code).join(', ')}`);

const existing = await db.selectFrom('integrations').select('id').where('name', '=', 'Test webhook').executeTakeFirst();
if (!existing) {
  const key = `b360_${randomBytes(24).toString('base64url')}`;
  await db
    .insertInto('integrations')
    .values({ source_key: 'webhook', name: 'Test webhook', api_key_hash: createHash('sha256').update(key).digest(), api_key_prefix: key.slice(0, 10) })
    .execute();
  console.log(`\nWebhook API key (X-Api-Key), shown once: ${key}`);
}
console.log(`Website form key (X-Site-Key): see WEBSITE_FORM_KEY in .env\n`);
await db.destroy();
