# Bridl360 CRM: project knowledge base

What was decided, built and learned while building the Bridl360 CRM, collected from the working sessions (30 Nov – 10 Dec 2026). Read this first if you are new to the project.

---

## 1. The project in one paragraph

Bridl360 is a real-estate company. Its SRS (a 3-page scope and cost agreement) asks for two modules at ₹15,000 each: **(A)** an animated property website and **(B)** a sales and calling CRM. This repository contains **module B**. It has a clickable front end (`bridl360-crm-demo/`) and a real backend (`bridl360-crm-api/`). The CRM collects leads from every channel and merges each person into one lead. It assigns leads to salespeople, logs calls and outcomes, and books site visits and callbacks on a calendar. It alerts the team while the CRM is open.

## 2. Timeline of the work

| # | Request | Outcome |
|---|---|---|
| 1 | Review the SRS | Found the scope gaps, missing contract terms and legal points (see §3) |
| 2 | "Give me the road map to build the CRM" | Wrote a phased roadmap, data model, lead statuses and calling paths |
| 3 | "Build a small demo, UI only, no backend" (with reference keyframes) | Built a clickable offline demo with sample data in the browser |
| 4 | "Calls need a recording of the call feature" | Added recording for both paths: microphone capture (Path 1 stand-in) and uploading the phone's own recording (Path 2), with playback, speed control and transcripts |
| 5 | Connect GitHub; "let's start with backend now" | Committed the demo, then started the backend |
| 6 | "We may receive leads from WhatsApp, Instagram and third-party apps" | Built an ingest pipeline with one connector per channel (see §5) |
| 7 | "Reset all the data, complete the backend part of login" | Added forgot/reset password, change password, team invites, `create-admin` and `db:reset` |
| 8 | "Open the CRM" / "reset the lead data" | Lead data was already empty |
| 9 | "Add ML analytics in the options for the leads" | **On hold.** Waiting for the answer to: who would use it, and what would they do differently? |
| 10 | "Let's start the live CRM" | The owner created their own admin account with `npm run create-admin` |
| 11 | Error "source or assignee does not exist" | Fixed (see §9) |
| 12 | "Features in calendar, appointment, notifications" → "send the notifications when the CRM is open and make it mobile responsive" → option **A** (poll every 30 s) → "Approved, build it" | Built and tested the appointments API, calendar, in-app alerts and phone/tablet layouts |

## 3. SRS review: what matters

**Scope gaps to settle with the client:**
- Who adds or edits properties after launch. Admin screens now cover this.
- User roles and lead assignment. Now admin / manager / sales, with round-robin assignment.
- Lead statuses didn't match the workflow ("No answer", "Postponed" were missing).
- Path 2 calling (the salesperson's own phone) only works on phones, so the CRM **must** work on mobile.
- WhatsApp/SMS appear in the cost table but not in the feature list.
- "ML analytics" has no detail. A new CRM has little past data, so launch with rule-based scores and add a trained model once there is enough history.
- No duplicate or spam protection, and no reporting or export.

**Missing contract terms:** timeline, payment schedule, acceptance criteria, warranty and support, change-request process, ownership of code and data, and non-functional requirements.

**Indian legal points:**
- **DPDP Act 2023:** forms need a consent checkbox and a privacy policy. The website intake now *requires* a consent flag.
- **TRAI DLT** registration for SMS, and DND rules for commercial calls.
- A consent announcement before recorded calls.

**Calling paths:**
- **Path 1, cloud telephony** (Exotel, Twilio or Plivo): calls are logged and recorded automatically.
- **Path 2, the salesperson's phone:** free, but outcomes are logged by hand. Build this first.

## 4. Repository layout

```
BRIDL360 SRS analysis/
├── bridl360-crm-api/      NestJS backend (API process + worker process)
│   ├── db/migrations/     0001_init · 0002_email_prefix_index · 0003_password_resets · 0004_appointments_notifications
│   ├── scripts/           seed · seed-bulk · bench · create-admin · reset-db
│   ├── src/               auth · users · leads · properties · ingest · queue · appointments · notifications · common · config · db · health
│   └── test/              Vitest e2e specs (61 tests)
├── bridl360-crm-demo/     Plain-JS front end (live mode + ?demo offline mode)
│   ├── js/                live.js · live-appts.js · live-notify.js · api.js (live) + app/pages/modals/store/data/recording/util (demo)
│   ├── sw.js, manifest.webmanifest, icons/   service worker and installable-app files
│   └── dev-server.mjs     serves the app on :5180 and forwards /v1 to the API
└── docs/
    ├── knowledge-base.md  (this file)
    └── superpowers/specs|plans/2026-12-07-appointments-notifications*.md
```

Git: branch `feat/backend-api`. Two commits so far: the demo and the first backend. **Everything since (login work, appointments, notifications, mobile) is not committed yet.**

## 5. Backend architecture (`bridl360-crm-api`)

**Stack:** Node 26, TypeScript (ESM), NestJS 12, PostgreSQL 17, Redis 7.4 + BullMQ, Kysely (typed SQL), Zod 4, Vitest.

> The roadmap first proposed Next.js + Prisma. Once leads had to arrive from many channels, we chose a separate API and worker (NestJS + queue) instead, so intake can scale and never lose a message.

**Lead intake:**
```
Website forms / WhatsApp / Instagram / Meta lead ads / portals / Zapier
   → API checks the sender → raw message saved in inbound_events (Postgres)
   → queued in Redis → worker: normalise → match the person → create or update the lead
```
- **Nothing is lost:** each message is saved before the sender gets a reply. A sweeper re-queues anything stuck, and failed messages can be replayed from the admin screens.
- **One person, one lead:** phones are stored in E.164 and emails in lowercase. People are matched through the `lead_identities` table. Advisory locks stop duplicates when messages arrive at the same time.
- **Safe retries:** form IDs, `Idempotency-Key` headers and the channel's message IDs are deduplicated.
- **New channel = one connector** in `src/ingest/connectors/`.
- **Volume:** keyset paging, partial and trigram indexes, and monthly partitions for `inbound_events`, `activities` and `audit_log`. Tested with 1,000,000 leads: typical list query 3–5 ms.

**Security:**
- **Passwords:** argon2id; accounts lock after 10 failed attempts in 15 minutes.
- **Sessions:** 15-minute JWT access tokens. Refresh tokens are stored hashed in an httpOnly SameSite=Strict cookie and rotate on every use; reusing an old one ends the whole login.
- **Reset and invite links:** single-use, stored hashed. Reset links last 1 hour, invites 7 days.
- **Roles:** sales users only see their own leads, and other leads return 404.
- **Channel checks:** Meta HMAC signature, hashed API keys for portals, and a site key + honeypot + consent flag for website forms.
- **General:** Redis rate limits, helmet, CORS allowlist, 1 MB body limit, audit log.

**Code conventions:**
- Explicit `@Inject(...)` in every constructor.
- Rate limits with `@RateLimit({limit, windowSec, by:'user'})`.
- `AuditService.log({actorId, action, entity, entityId, data})` for changes made on someone else's behalf.
- `isManager(u)` comes from `src/common/request.ts`.

## 6. Appointments and notifications (built 7 Dec 2026)

Design: `docs/superpowers/specs/2026-12-07-appointments-notifications-design.md`. Plan: `docs/superpowers/plans/2026-12-07-appointments-notifications.md`.

### Appointments API (`/v1/appointments`)
| Route | Notes |
|---|---|
| `GET /?from&to&userId&status` | At most 62 days per request. Sales users always get only their own. Managers can pass `userId=me` or a user id. |
| `GET /:id` | 404 if you may not see it |
| `POST /` `{leadId, type, scheduledAt, userId?, note?}` | Limit 120 per 15 min |
| `PATCH /:id` `{scheduledAt?, userId?, status?, type?, note?}` | Limit 240 per 15 min |

**Types:** site visit, virtual visit, callback. **Statuses:** scheduled, done, missed, cancelled.

**Booking rules:**
- No bookings on won or lost leads.
- Times can't be in the past (5-minute grace).
- Only managers book for other people. The default person is the lead's assignee.
- The person must be active and must have set their password.
- Booking moves the lead to the "appointment" stage (from new, contacted, followup or postponed).

**Changes:**
- Done and cancelled are final.
- Moving a missed appointment books it again.
- Moving resets the reminder.

**Lead hooks:**
- Reassigning a lead moves its future appointments to the new person.
- Won or lost cancels the lead's scheduled appointments.

### Notifications
- **Table:** `notifications`. Each row has a unique `dedupe_key`, so writing the same alert twice is harmless. Rows are deleted after 90 days.
- **Kinds:** lead assigned, appointment booked, moved, cancelled, soon (15 min before), overdue (30 min after), and follow-up due.
- **No self-alerts:** you never get an alert about your own action.
- **Where alerts come from:**
  - request handlers: bookings, moves, cancels, reassignments
  - the intake pipeline: new lead assigned
  - the worker's `runReminders`, which runs every 60 s: soon, overdue, follow-ups due
- **API:**
  - `GET /v1/notifications?after=id` returns `{items, unread}`.
  - `POST /v1/notifications/read` with `{ids}` or `{all:true}` marks them read.

### Front end
**Calendar page:**
- Month, week and list views. Phones get the list view with a date strip; week view is hidden on phones.
- Managers can filter by salesperson.
- Clicking an appointment opens actions: Call, Open lead, Move, Cancel, Missed, Done.

**Booking dialog:**
- Pick a lead, a type, a date and time, and (managers only) a salesperson.
- A non-blocking warning appears if the person has something within ±30 minutes.

**"How did it go?" after Done:**
- Still interested: sets a follow-up.
- Won: asks for the deal value, pre-filled from the property price.
- Lost: asks for a reason.
- Postponed: sets a check-back date.

**Elsewhere:** a dashboard card for today's appointments, an Appointments section and timeline entries on each lead, and a Book button in the lead's call bar.

**Alerts while the CRM is open:**
- **Polling:** every 30 s. Only one tab per user polls (a lease in localStorage, shared over `BroadcastChannel`).
- **Visible tab:** a pop-up plus a two-tone sound.
- **Background tab:** a system notification through `sw.js`. Clicking it opens the lead.
- **Bell:** groups alerts into Today and Earlier, with "Mark all read".
- **Settings:** a sound on/off switch and the notification permission status.
- **Closed CRM:** nothing is sent. Alerts wait in the bell.
- **iPhone:** system notifications only work after **Add to Home Screen**. The manifest and icons are there for this.

**Mobile (≤680 px):**
- 16 px inputs, so iOS doesn't zoom.
- Touch targets of 40 px or more.
- Full-screen dialogs.
- A sticky call bar on the lead page.
- Filter chips you swipe sideways.
- Single-column grids and full-width toasts.

**Tablet (≤960 px):** two-column call bar.

## 7. Running it locally

```bash
export PATH=$HOME/.local/node/bin:$PATH      # Node lives here on this Mac
cd bridl360-crm-api
docker compose up -d                          # Postgres + Redis on 127.0.0.1
npm run dev                                   # API on :4000
npm run dev:worker                            # second terminal: intake + reminders
cd ../bridl360-crm-demo && node dev-server.mjs   # app on http://localhost:5180
```
- Offline demo: `http://localhost:5180/?demo`, or open `index.html`.
- Email: `MAIL_PROVIDER=log` (the default) writes reset and invite links to the API log. Set `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM` and `APP_URL` to send real emails.
- psql: `docker compose exec -T postgres psql -U bridl360 -d bridl360` (the tests use `bridl360_test`).

| Command | Purpose |
|---|---|
| `npm test` | 61 tests against the throwaway `bridl360_test` DB |
| `npm run migrate` | Apply new migrations |
| `npm run create-admin` | Create an admin, or reset an admin's password |
| `npm run seed` | Six sample properties |
| `npm run db:reset -- --yes` | Dev only: wipe all data (keeps `lead_sources`) and clear Redis |
| `npm run seed:bulk [-- N]` / `npm run bench` | Load test with up to 1M leads |

**Valid email for sign-in:** a full address like `name@domain.com`.

## 8. Verification done (7–10 Dec)
Tested in the browser against the test database:
- Month calendar and agenda.
- Booking with the clash warning, and moving an appointment.
- With two tabs open, exactly one pop-up appeared and both bells updated.
- The 15-minute reminder fired from the worker, and clicking it opened the lead with the appointment window.
- Today's dashboard card and the lead's Appointments section.
- Done → "How did it go?" → the lead moved to Follow-up.
- The Settings notifications card.
- Every page at 375 px (phone) and 768 px (tablet): nothing runs past the screen edge.

**Not tested:** system notifications in a real browser. The app's built-in browser blocks them, so allow notifications once in Chrome to see them.

## 9. Bugs found and fixed (lessons)

| Symptom | Cause | Fix / lesson |
|---|---|---|
| "source or assignee does not exist" when adding a lead | `db:reset` also wiped the `lead_sources` lookup table | Restored the 14 rows. `reset-db.ts` now keeps `schema_migrations` and `lead_sources`. **Never truncate lookup tables.** |
| All four result sections showed at once in "How did it go?" (the demo's call-outcome dialog too) | `.fcol { display:flex }` overrode the `hidden` attribute | Added a global `[hidden] { display:none !important; }` |
| Leads page scrolled sideways on phones (594 px wide) | `.tools` kept `flex-wrap: wrap` in its column layout, so the chips set the width | Phone rule now sets `flex-wrap: nowrap` |
| Sound switch couldn't be toggled | It used `data-act`, whose handler calls `preventDefault` | Checkboxes use `data-ch` |
| `Notification?.` crashed on browsers without notifications | It reads an undeclared global | Use `'Notification' in window` |
| Two people signed in on one browser could see each other's alerts | The polling lease and channel were shared | Lease, claim key and channel names include the user id |
| A reminder test counted other leads' alerts | Too broad a query | Scope assertions per lead (`alertsFor(who, leadId)`) |
| Deal value wasn't pre-filled | The appointments API didn't return `property_id` | Added it to the API response |

## 10. Rules and preferences for this project
- Commit or push **only when asked**. Commits use GitHub's noreply email and end with the Claude co-author line.
- Never commit `.env`, credential files, or `.claude/launch.json` (it only applies to this computer).
- Never write passwords in chat, docs or logs. Test passwords stay in temporary scratch files and are deleted after testing.
- Test logins are only ever typed into localhost.
- New features go through brainstorm → design doc → plan → build → browser check.

## 11. Open items
1. **ML analytics:** on hold. Waiting for who uses it and what decision it should change. The proposed approach is rule-based scores now and a trained model once there's history.
2. **Commit** the work since `fc9c8c2` on `feat/backend-api`, then open a PR to `main`.
3. Update `bridl360-crm-demo/README.md`. It still says the calendar is demo-only; it is now live.
4. Test system notifications in Chrome, and on an iPhone after Add to Home Screen.
4b. **Call recordings + transcripts: built 13 Dec 2026** (phone recorder + upload).
   - **Flow:** the salesperson taps Call → the phone's recorder records the call → they attach the file in the call form, or later on the call in the Calls tab.
   - **API:** `PUT/GET/DELETE /v1/calls/:id/recording`, `GET …/audio`, `POST …/transcribe`.
   - **Storage:** table `call_recordings` (migration 0005). Files are kept in `RECORDINGS_DIR`, which must be backed up with the database.
   - **Transcripts:** made by the worker. **They're off until `TRANSCRIBE_PROVIDER=openai` and `OPENAI_API_KEY` are set.** The OpenAI service is built in; Sarvam (better for Telugu and Hindi) can be added through the `Transcriber` interface once the call language is decided.
   - **After-call pop-up:** tapping Call remembers the lead. When the salesperson returns to the CRM after the call (or reopens it), a pop-up asks for the result and the recording file. MP4 files are accepted, sent as audio/mp4. "Later" closes it; the call can still be logged on the lead page.
   - **Not done:** deleting recordings after 12 months; iPhone uploads (iPhones save call recordings in the Notes app).
4c. **Website connection and new look: 13 Dec 2026.**
   - **Website:** https://bridl.vercel.app (React on Vercel). It has three lead forms, and none of them sent data anywhere:
     - Contact page "Request a 1-on-1 Consultation"
     - Project page "Get Floor Plans & Direct Builder Price"
     - Chat "Request Callback"
   - **CRM intake:** `POST /v1/ingest/website` now takes every field those forms collect: country code, budget band, BHK, property type, project id.
   - **Website kit:** the code and instructions for the website are in `website-integration/`. Not yet added to the website.
   - **Website changes still needed:**
     - a consent checkbox on the project and chat forms
     - a hidden `company_website` field
     - `vercel.json` rewrites, because `/contact` gives a 404
     - the website's address added to `CORS_ORIGINS`
   - **Projects:** `npm run seed` loads the ten website projects, with codes set to the website's project id in capitals.
   - **New look:** the CRM restyled to match the website. Navy `#103492`, Plus Jakarta Sans and Inter, pill buttons, a light sidebar, and the website's logo and app icons.

4d. **Add/edit properties + phone check: 13 Dec 2026.**
   - **Properties page:** admins and managers get "Add property" and "Edit" buttons. The API endpoints (`POST /v1/properties`, `PATCH /v1/properties/:id`) already existed and now have a test.
   - **Price input:** typed as "2.8 Cr", "95 L" or plain rupees.
   - **Code:** filled in from the name. For a website project, use its web id so website enquiries link to it.
   - **Status:** Sold out is shown on the card and in the drop-downs.
   - **Across the CRM:** after a save, the property list is reloaded, so drop-downs and filters show the change at once. Other people's screens refresh the list within a minute.
   - **Phone check:** checked every page and dialog at 360, 375 and 768 px wide. Nothing ran off the screen.

4e. **Online: 13 Dec 2026.** The CRM screens run on Vercel and the API runs on Render. See `docs/deploy.md`.
   - `render.yaml` creates the API, Postgres and Redis.
   - The API and worker run in one process (`npm run start:all`).
   - Vercel forwards `/v1`, `/health` and `/config.js` to the API, so the browser sees one address.
   - `TRUST_PROXY=2` makes the API read the visitor's real address from behind Vercel and Render.

4f. **Sales sign-up with an admin's code: 13 Dec 2026.** See `docs/superpowers/specs/2026-12-13-sales-signup-design.md`.
   - On the sign-in page, "Request access" lets a salesperson sign up. Every admin gets a 6-digit code by email, in the bell, and under "Waiting to join" on the Sales Team page.
   - The salesperson enters the code and joins as Sales. The code lasts 24 hours and allows 5 tries. Admins can reject a request.
   - The master account is just an admin account. Real emails need `MAIL_PROVIDER=resend`.

5. Still to build from the roadmap: reports and export, cloud telephony (Path 1), WhatsApp/SMS reminders (needs DLT), and the property website (module A).
