# Bridl360 CRM API

Backend for the Bridl360 real-estate CRM. It collects leads from every channel,
turns them into one record per person, assigns them to the sales team, and lets
the team filter and work through very large lead lists quickly.

## Architecture

```
 Website forms ─┐
 WhatsApp ──────┤                ┌────────────┐     ┌───────────┐     ┌──────────────┐
 Instagram DMs ─┼─► API (NestJS) ─► Postgres   │ ──► │ Redis     │ ──► │ Worker       │
 Meta lead ads ─┤   checks the   │ inbound_   │     │ queue     │     │ normalise →  │
 99acres, etc. ─┘   sender, saves│ events     │     │ (BullMQ)  │     │ match person │
                    raw message  └────────────┘     └───────────┘     │ → lead       │
 CRM screens ──────► /v1/leads … ◄──────────── Postgres (leads, identities, activity) ◄┘
```

- **Nothing is lost.** Every incoming message is written to Postgres before the
  sender gets a reply. Only then is it queued. If Redis or the worker is down, a
  sweeper re-queues the waiting messages later. Failed messages stay stored with
  the reason and can be reprocessed from the admin API.
- **One person, one lead.** Phone numbers are converted to E.164 and emails to
  lowercase. They are matched through a `lead_identities` table that also holds
  WhatsApp, Instagram, Facebook and portal IDs. A person who fills the website
  form, then sends a WhatsApp message, then appears on 99acres becomes one lead
  with three touches. Concurrent arrivals are serialised with advisory locks, so
  a race never creates duplicates.
- **Retries are safe.** Form submission IDs, `Idempotency-Key` headers and the
  channel's own message IDs are deduplicated, so a resent message is stored once.
- **Adding a channel** means writing one connector, a function that turns the
  channel's payload into a standard lead shape. See `src/ingest/connectors/`.
  The rest of the pipeline is shared.
- **Built for volume.** Lists use keyset (cursor) pagination with partial
  indexes for each filter, and trigram indexes for phone and name search. The
  high-volume tables (`inbound_events`, `activities`, `audit_log`) are
  partitioned by month. The API and the worker are separate processes and
  scale independently.

**Stack:** Node.js 26, TypeScript, NestJS 12, PostgreSQL 17, Redis 7.4 (BullMQ),
Kysely (typed SQL), Zod validation and Vitest.

## Security

- Passwords are hashed with argon2id. Accounts lock after 10 failed attempts in
  15 minutes. An unknown email takes the same time to reject as a wrong password.
- Access tokens are 15-minute JWTs. Refresh tokens are opaque, stored only as
  hashes, and kept in an httpOnly, SameSite=Strict cookie. They rotate on every
  use. Reusing an old one revokes the whole login.
- Access is role-based (admin, manager, sales). Sales users see only their own
  leads. Requests for other leads return 404, so lead IDs can't be probed.
- Every channel is authenticated:
  - Meta webhooks: HMAC signature (`X-Hub-Signature-256`).
  - Portals and third-party apps: an API key per integration, stored hashed and
    shown once.
  - Website forms: a site key, a honeypot field and a required consent flag
    (DPDP Act).
- Rate limits are enforced per user and per IP, through Redis.
- Other protections: helmet headers, a CORS allowlist, a 1 MB body limit,
  validation on every input, an audit log for sensitive changes, and
  parameterised SQL only.

## Run it locally

Requires Node 22+ and Docker.

```bash
docker compose up -d          # Postgres + Redis on 127.0.0.1
cp .env.example .env          # then set JWT_SECRET and WEBSITE_FORM_KEY
npm install
npm run seed                  # migrate + admin, 2 sales users, 6 properties, a test API key
npm run dev                   # API on http://127.0.0.1:4000
npm run dev:worker            # in a second terminal: processes incoming leads
```

`npm run seed` prints the generated passwords and the test API key once. Keep
them in `.dev-credentials.txt`, which git ignores.

| Command | What it does |
|---|---|
| `npm test` | Unit and end-to-end tests. Uses a throwaway `bridl360_test` database. |
| `npm run migrate` | Applies new files in `db/migrations/`. |
| `npm run seed:bulk [-- N]` | Adds N synthetic leads (default 1,000,000) for load testing. |
| `npm run bench` | Times the lead filters against the running API. |

## Performance

Measured with `npm run seed:bulk` (1,000,000 leads, 20 reps) and `npm run bench`.
The setup was one API process, with Postgres and Redis in Docker on a laptop
(Apple Silicon, 8 GB). Times are full HTTP round trips, including auth and
JSON.

| Query (50 rows per page) | p50 | p95 |
|---|---|---|
| All leads, newest first | 3.5 ms | 4.6 ms |
| Status, source, property, date range or unassigned filter | 2.7–3.3 ms | 3–14 ms |
| Budget range + status · score ≥ 80 sorted by score | 2.6–3.0 ms | 5–6 ms |
| Phone digits · name · email prefix search | 2.8–4.4 ms | 5–15 ms |
| Search with no match · rare combination (won + walk-in + location) | 3.4–10.9 ms | 4–17 ms |
| Sales rep: own leads · follow-ups due this week | 2.4–4.8 ms | 4.5–7 ms |
| Page 100 via cursor (vs page 1) | 2.6 ms (3.1 ms) | |
| 50 concurrent list requests | 120 ms total | |

- Loading 1M leads takes about 2 minutes.
- Status counts (`/leads/stats`) take about 235 ms uncached and are cached for
  30 seconds.

## API

All routes are under `/v1` and need `Authorization: Bearer <token>`, except
where marked public.

| Method & path | Who | Purpose |
|---|---|---|
| `POST /auth/login` · `/auth/refresh` · `/auth/logout` | public | Sign in, renew, sign out |
| `GET /auth/me` | any | Current user |
| `GET /users` · `POST /users` · `PATCH /users/:id` | admin to change | Team management |
| `GET /properties` · `POST` · `PATCH /:id` | admin/manager to change | Property catalogue |
| `GET /leads` | any | Filtered, cursor-paged list (see below) |
| `GET /leads/stats` | any | Counts per status |
| `GET /leads/:id` · `PATCH /leads/:id` · `DELETE /leads/:id` | delete: admin/manager | One lead |
| `GET /leads/:id/timeline` | any | Everything that happened to the lead |
| `POST /leads/:id/notes` · `POST /leads/:id/calls` | any | Log a note or a call outcome |
| `POST /ingest/website` | public, site key | Website enquiry and site-visit forms |
| `POST /ingest/webhook` | public, API key | Portals, ad platforms, Zapier, CSV tools; one lead or `{leads: [...]}` (≤500) |
| `GET` · `POST /ingest/meta` | public, Meta signature | WhatsApp, Instagram and lead-ad webhooks |
| `GET /integrations` · `POST` · `PATCH /:id` | admin | API keys for each source |
| `GET /integrations/events` · `POST /integrations/events/reprocess` | admin | Inspect and replay incoming messages |
| `GET /health` | public | Database and Redis check |

**Lead filters** (`GET /v1/leads`):
- `status` (comma-separated), `assignedTo` (uuid, `me` or `unassigned`),
  `propertyId`, `propertyType`, `source`, `location`
- `createdFrom` and `createdTo`, `budgetMin` and `budgetMax`, `scoreMin`,
  `dueBefore`, `isNew`
- `q`: searches by phone digits, email prefix or name
- `sort`: `newest`, `oldest`, `updated`, `score` or `next_action`
- `limit` (≤200) and `cursor`. Pass back `nextCursor` to get the next page.

## Connectors

| Source | How it arrives | Matched on |
|---|---|---|
| Website / site-visit form | `POST /ingest/website` | phone, email |
| WhatsApp Cloud API | Meta webhook | WhatsApp ID (= phone) |
| Instagram DMs | Meta webhook | Instagram user ID |
| Facebook / Instagram lead ads | Meta webhook, then answers fetched from the Graph API (needs `META_PAGE_TOKEN`) | phone, email, lead ID |
| 99acres, MagicBricks, Housing, Google Ads, other apps | `POST /ingest/webhook` with that source's API key | phone, email, external ID |
