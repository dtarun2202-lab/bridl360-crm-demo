/**
 * Adds the property catalogue: the ten projects listed on the Bridl360 website
 * (bridl.vercel.app/projects). Each code is the website's project id in capitals,
 * so a project-page enquiry that sends `projectId: "veranda-kokapet"` is linked to VERANDA-KOKAPET.
 * Safe to run again: it refreshes these projects and leaves any others alone.
 * Accounts are not created here: use `npm run create-admin`, then add the team in the app.
 */
import { loadEnv } from '../src/config/env.js';
import { createDb } from '../src/db/db.js';
import { migrate } from '../src/db/migrate.js';
import type { PropertyType } from '../src/db/schema.js';

const env = loadEnv();
await migrate(env.DATABASE_URL, () => undefined);
const db = createDb(env.DATABASE_URL, 2);

const cr = (lakhs: number) => lakhs * 100_000;
const properties: { code: string; title: string; location: string; type: PropertyType; bhk: string | null; price: number; area_sqft: number; possession: string; status: 'available' | 'upcoming' }[] = [
  { code: 'VERANDA-KOKAPET', title: 'The Veranda Residences', location: 'Kokapet', type: 'apartment', bhk: '3 & 4 BHK', price: cr(280), area_sqft: 2150, possession: 'Dec 2028', status: 'upcoming' },
  { code: 'AURELIA-TELLAPUR', title: 'Aurelia Courtyard Villas', location: 'Tellapur', type: 'villa', bhk: '4 & 4+ BHK', price: cr(490), area_sqft: 3600, possession: 'Jun 2027', status: 'available' },
  { code: 'HORIZON-FINANCIAL-DISTRICT', title: 'One Horizon Financial Hub', location: 'Financial District', type: 'commercial', bhk: null, price: cr(390), area_sqft: 2500, possession: 'Immediate', status: 'available' },
  { code: 'TERRACES-JUBILEE-HILLS', title: 'The Terraces at Jubilee', location: 'Jubilee Hills', type: 'apartment', bhk: '4 BHK', price: cr(740), area_sqft: 3400, possession: 'Mar 2029', status: 'upcoming' },
  { code: 'CREST-GACHIBOWLI', title: 'Skyline Crest Gachibowli', location: 'Gachibowli', type: 'apartment', bhk: '2 & 3 BHK', price: cr(165), area_sqft: 1420, possession: 'Ready to move', status: 'available' },
  { code: 'SOVEREIGN-BANJARA-VILLAS', title: 'Sovereign Estate Villas', location: 'Banjara Hills', type: 'villa', bhk: '4+ BHK', price: cr(980), area_sqft: 5200, possession: 'Ready to move', status: 'available' },
  { code: 'ATRIUM-MADHAPUR', title: 'HITEC Business Atrium', location: 'Madhapur', type: 'commercial', bhk: null, price: cr(240), area_sqft: 1800, possession: 'Dec 2027', status: 'available' },
  { code: 'CANOPY-KONDAPUR', title: 'The Canopy Residences', location: 'Kondapur', type: 'apartment', bhk: '2 & 3 BHK', price: cr(145), area_sqft: 1350, possession: 'Sep 2027', status: 'available' },
  { code: 'PAVILION-NARSINGI', title: 'Neopolis Lakefront Villas', location: 'Narsingi', type: 'villa', bhk: '4 & 4+ BHK', price: cr(560), area_sqft: 3900, possession: 'Dec 2028', status: 'upcoming' },
  { code: 'NEXUS-GACHIBOWLI-COMM', title: 'Nexus Commerce Park', location: 'Gachibowli', type: 'commercial', bhk: null, price: cr(185), area_sqft: 1200, possession: 'Jun 2028', status: 'upcoming' },
];
await db
  .insertInto('properties')
  .values(properties)
  .onConflict((oc) =>
    oc.column('code').doUpdateSet((eb) => ({
      title: eb.ref('excluded.title'),
      location: eb.ref('excluded.location'),
      type: eb.ref('excluded.type'),
      bhk: eb.ref('excluded.bhk'),
      price: eb.ref('excluded.price'),
      area_sqft: eb.ref('excluded.area_sqft'),
      possession: eb.ref('excluded.possession'),
      status: eb.ref('excluded.status'),
    })),
  )
  .execute();
console.log(`Properties: ${properties.map((p) => p.code).join(', ')}`);
await db.destroy();
