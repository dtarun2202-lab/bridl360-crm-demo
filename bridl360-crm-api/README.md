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
- Forgotten passwords are reset through one-time links that expire after 1 hour
  (7 days for invitations). Only a hash of each link is stored, and the token
  sits after the `#` so it never reaches server logs. "Forgot password" gives
  the same answer whether or not the email has an account. Setting or
  changing a password signs out every other device.
- New team members get an invitation and choose their own password; admins
  never see it. Invited people get no leads until they have signed in.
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
npm run create-admin          # your admin account: asks for name, email, password (hidden)
npm run seed                  # optional: the six sample properties
npm run dev                   # API on http://127.0.0.1:4000
npm run dev:worker            # in a second terminal: processes incoming leads
```

Then sign in, and add the team from **Sales Team → Add member**. Each person
gets a link to choose their own password. API keys for portals are created
under **Lead Channels**.

**Email.** With `MAIL_PROVIDER=log` (the default) password emails are written
to the API log, and the admin screens show the link so it can be shared by
hand. To send real emails, create a [Resend](https://resend.com) account,
verify your domain, and set `MAIL_PROVIDER=resend`, `RESEND_API_KEY`,
`MAIL_FROM` and `APP_URL` in `.env`.

| Command | What it does |
|---|---|
| `npm test` | Unit and end-to-end tests. Uses a throwaway `bridl360_test` database. |
| `npm run migrate` | Applies new files in `db/migrations/`. |
| `npm run create-admin` | Creates an admin, or makes an existing account admin with a new password. |
| `npm run db:reset -- --yes` | Development only: deletes all data (leads, users, keys) and clears Redis. |
| `npm run seed:bulk [-- N]` | Adds N synthetic leads (default 1,000,000) for load testing. |
| `npm run bench` | Times the lead filters against the running API. |

## Bridl360 website

The website (bridl.vercel.app) sends its three forms to `POST /v1/ingest/website`; see [`../website-integration/README.md`](../website-integration/README.md) for the ready-made connector and the changes the website needs. `npm run seed` loads the website's ten projects into the property list, with each code set to the website's project id in capitals (`veranda-kokapet` becomes `VERANDA-KOKAPET`), so project-page enquiries are linked to the right project. In production, add the website's address to `CORS_ORIGINS`.

## Salespeople asking to join

- **Request:** on the sign-in page, "Request access" sends name, email, mobile and a password to `POST /v1/auth/signup`. Nothing can sign in yet.
- **The code:** every active admin gets a 6-digit code by email, in their bell, and under "Waiting to join" on the Sales Team page (`GET /v1/users/signup-requests`).
- **Joining:** the salesperson enters the code (`POST /v1/auth/signup/verify`). That creates a **Sales** account and signs them in.
- **Limits:** a code lasts 24 hours and allows 5 tries. Admins can reject a request with `DELETE /v1/users/signup-requests/:id`.
- **Delivery:** for codes to reach admins' inboxes, set `MAIL_PROVIDER=resend` (see below). Until then they are in the API log, the bell and the Sales Team page.
  - Without your own domain, Resend only delivers to the email you signed up to Resend with, so sign up with the master admin's address.

## Call recordings and transcripts

Phones don't let a web page record a call, so the salesperson's phone records it (for example the Google Phone app's call recording) and they attach the file in the CRM after hanging up.

- Files (m4a, mp3, amr, 3gp, aac, ogg, opus, wav, webm, flac; up to `RECORDING_MAX_MB`, default 30) are streamed to `RECORDINGS_DIR` under random names and only served through the API after an access check. **Back this folder up with the database.**
- Transcripts are made by the worker (every 15 s, two at a time, three tries). Set `TRANSCRIBE_PROVIDER=openai` and `OPENAI_API_KEY` to turn them on; with the default `none`, recordings are kept without transcripts and can be transcribed later with "Try again". OpenAI takes files up to 25 MB. Set `TRANSCRIBE_LANGUAGE` (te, hi, en …) if all calls are in one language.
- Another speech-to-text service (for example one built for Telugu and Hindi) can be added by implementing `Transcriber` in `src/recordings/transcriber.ts`.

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
| `POST /auth/forgot` | public | Email a reset link (same answer for unknown emails) |
| `POST /auth/reset/check` · `POST /auth/reset` | public, link token | Check a link; set the password and sign in |
| `POST /auth/password` | any | Change your own password |
| `GET /auth/me` | any | Current user |
| `GET /users` · `POST /users` · `PATCH /users/:id` | admin to change | Team management; `POST` without a password sends an invitation |
| `POST /users/:id/password-link` | admin | Send a reset link, or re-send an invitation |
| `GET /properties` · `POST` · `PATCH /:id` | admin/manager to change | Property catalogue |
| `GET /leads` | any | Filtered, cursor-paged list (see below) |
| `GET /leads/stats` | any | Counts per status |
| `GET /leads/:id` · `PATCH /leads/:id` · `DELETE /leads/:id` | delete: admin/manager | One lead |
| `GET /leads/:id/timeline` | any | Everything that happened to the lead |
| `POST /leads/:id/notes` · `POST /leads/:id/calls` | any | Log a note or a call outcome |
| `PUT /calls/:id/recording` | the caller, or a manager | Attach the phone's recording to a call: raw audio body (`Content-Type: audio/…`), optional `X-File-Name` and `X-Duration-Sec`; replaces an earlier one |
| `GET /calls/:id/recording` · `GET /calls/:id/recording/audio` | who can see the lead | Recording details and transcript · the audio file |
| `DELETE /calls/:id/recording` · `POST /calls/:id/recording/transcribe` | uploader or manager · any | Delete it · try the transcript again |
| `POST /ingest/website` | public, site key | The website's consultation, project-enquiry, chat-callback and site-visit forms. Fields and the website-side code: [`../website-integration/`](../website-integration/README.md) |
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
