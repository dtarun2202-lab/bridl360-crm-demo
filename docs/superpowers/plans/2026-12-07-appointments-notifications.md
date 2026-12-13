# Appointments, Calendar and In-app Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Appointments (book/move/finish) with a calendar, server-written in-app notifications polled every 30 s, and a phone-friendly live CRM.

**Architecture:** API (NestJS + Kysely) gets an `appointments` module and a `notifications` module; alerts are rows written by request handlers, the lead pipeline and a 60 s worker task, deduplicated by a unique key. The front end (plain JS) gets two new files that plug into `live.js` through a small `window.LIVE` hook object, a service worker for system notifications and a web manifest.

**Tech Stack:** Node 26, NestJS 12, Kysely, Zod 4, Postgres 17, Vitest; vanilla JS/CSS front end.

**Spec:** `docs/superpowers/specs/2026-12-07-appointments-notifications-design.md`

## Global Constraints

- Alert timings: reminder 15 min before; overdue 30 min after; follow-up due when `next_action_at` passes (look back 24 h).
- Poll interval 30 s; worker reminder task every 60 s; notifications deleted after 90 days.
- New booking ≥ now − 5 min; calendar range ≤ 62 days; clash window ±30 min (warning only).
- Sales: own leads, own appointments, cannot pick another salesperson. Leads/appointments they may not see → 404.
- No alert to the person who caused the change.
- Phone layout target 375 px, tablet 768 px; touch targets ≥ 44 px; inputs ≥ 16 px font on phones.

## Review Focus

1. Two tabs open in one browser → exactly one pop-up and one sound per alert (tab lock test in browser check, Task 6).
2. Moving an appointment after its 15-min reminder was sent → a new reminder for the new time (test `reminder again after move`, Task 3).
3. Worker task run twice / two workers → one alert (test `reminders are idempotent`, Task 3).
4. Lead reassigned with future appointments → appointments and alerts follow the new salesperson; old one no longer sees them (test `reassign moves appointments`, Task 4).
5. Deactivated salesperson as booking target → 400 (test in Task 2).

---

### Task 1: Notifications storage and API

**Files:**
- Create: `bridl360-crm-api/db/migrations/0004_appointments_notifications.sql`
- Modify: `bridl360-crm-api/src/db/schema.ts` (NotificationsTable, `NOTIFICATION_KINDS`)
- Create: `bridl360-crm-api/src/notifications/notify.ts`, `bridl360-crm-api/src/notifications/notifications.controller.ts`
- Modify: `bridl360-crm-api/src/app.module.ts`, `bridl360-crm-api/src/common/request.ts` (export `isManager`)
- Test: `bridl360-crm-api/test/appointments.e2e-spec.ts`

**Interfaces — Produces:**
- `NOTIFICATION_KINDS = ['appointment_soon','appointment_overdue','appointment_booked','appointment_moved','appointment_cancelled','lead_assigned','followup_due']`
- `notify(db: DB | Transaction<Database>, items: NewNotification[]): Promise<void>` — `insert … on conflict (dedupe_key) do nothing`; skips items whose `userId` is null or equals `actorId`.
- `NewNotification = { userId: string|null; actorId?: string|null; kind; leadId?: number|null; appointmentId?: number|null; title: string; body?: string; dedupeKey: string }`
- `GET /v1/notifications?after=<id>` → `{ items, unread }`; `POST /v1/notifications/read` `{ ids?: number[] ; all?: true }` → `{ unread }`.
- `isManager(u: AuthUser): boolean` exported from `src/common/request.ts`.

Migration also adds `appointments.created_by uuid references users(id) on delete set null` and index `appointments_open_time on appointments (scheduled_at) where status = 'scheduled'`.

- [ ] Test `notifications are private and can be marked read` (insert two via `notify`, list as each user, mark one read, unread count drops, `after` returns only newer).
- [ ] Implement, run `npm test -- appointments`, pass.

### Task 2: Appointments API

**Files:** Create `src/appointments/appointments.schemas.ts`, `src/appointments/appointments.service.ts`, `src/appointments/appointments.controller.ts` (module inside, like `leads.controller.ts`); modify `src/app.module.ts`, `src/leads/leads.service.ts` (`get` adds `appointments`).

**Interfaces — Produces:**
- `POST /v1/appointments` `{ leadId:number, type:'callback'|'site_visit'|'virtual_visit', scheduledAt: ISO, userId?: uuid, note?: ≤1000 }` → appointment row with `lead_name, lead_phone, property_title, user_name`.
- `PATCH /v1/appointments/:id` `{ scheduledAt?, userId?, status?: 'scheduled'|'done'|'missed'|'cancelled', note? }`.
- `GET /v1/appointments?from&to&userId=me|uuid&status` → `{ items }` sorted by time; range ≤ 62 days.
- Timeline activity types: `appointment_booked | appointment_moved | appointment_done | appointment_missed | appointment_cancelled`, data `{ appointmentId, type, at, from?, userId }`.

- [ ] Tests: `sales books for own lead, lead moves to appointment status`; `sales cannot book for others' lead (404) or for another salesperson (403)`; `past time rejected`; `closed lead rejected`; `deactivated salesperson rejected`; `manager books for a rep → rep gets appointment_booked, manager gets nothing`; `move and status changes write timeline + alerts`; `calendar list scoped by role and range`.
- [ ] Implement; run; pass.

### Task 3: Reminder worker task

**Files:** Create `src/notifications/reminders.ts`; modify `src/worker.ts`.

**Interfaces — Produces:** `runReminders(db: DB, now = new Date()): Promise<{ soon: number; overdue: number; followups: number }>`, `pruneNotifications(db: DB, now = new Date()): Promise<number>`.
Dedupe keys: `soon:<id>:<epoch>`, `overdue:<id>:<epoch>`, `followup:<leadId>:<epoch>`.

- [ ] Tests: `reminder 15 min before, not 16`; `reminders are idempotent`; `reminder again after move`; `overdue after 30 min`; `follow-up due alert to assignee only, not for won/lost/deleted`; `prune removes > 90 days`.
- [ ] Implement; wire `every(60_000,'reminders')` and prune in the 6-hourly task; pass.

### Task 4: Lead hooks

**Files:** Modify `src/leads/pipeline.service.ts` (lead_assigned on create, in the upsert transaction), `src/leads/leads.service.ts` (`update`: reassign → alert + move future scheduled appointments + alerts; won/lost → cancel scheduled appointments with timeline entries).

- [ ] Tests: `round-robin lead alerts the assignee`; `manual lead by sales for self → no alert`; `reassign moves appointments`; `won cancels scheduled appointments`.
- [ ] Implement; full `npm test` passes; `npx tsc --noEmit` clean.

### Task 5: Calendar and appointment screens

**Files:** Modify `bridl360-crm-demo/js/live.js` (expose `window.LIVE`, start on `DOMContentLoaded`, nav item, dashboard card, lead detail section, timeline labels), create `bridl360-crm-demo/js/live-appts.js`, modify `index.html`, `css/app.css`.

**Interfaces — Consumes:** `LIVE = { LV, A, FORMS, IN, CH, PAGES_LIVE, NAV, render, go, fail, ph, opts, empty, badge, callLink, userName, isMgr, ms, fmtPh, closePop, openPop }`.
**Produces:** `LIVE.appts.bookDialog(lead?, appt?)`, `LIVE.appts.leadSection(lead)`, `LIVE.appts.todayCard()`, page `calendar`.

- [ ] Calendar: month/week on ≥ 681 px, agenda (date strip + list) on phones; salesperson filter for managers; detail dialog with Call / Open lead / Move / Done / Missed / Cancel; Done opens won/lost/postponed choice.
- [ ] Booking dialog with clash warning (from `GET /v1/appointments` for that person ±30 min).
- [ ] Browser check on desktop.

### Task 6: Notifications in the page

**Files:** Create `bridl360-crm-demo/js/live-notify.js`, `bridl360-crm-demo/sw.js`, `bridl360-crm-demo/manifest.webmanifest`, `bridl360-crm-demo/icons/icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (generated by `bridl360-crm-demo/scripts/make-icons.mjs`); modify `live.js` (bell, settings), `index.html`, `dev-server.mjs` (types for `.webmanifest`, service-worker header).

- [ ] Poll every 30 s + on `visibilitychange`; leader tab via `localStorage` lease (`b360-notify-leader`, 45 s) + `BroadcastChannel('b360-notify')` to share new items and read state.
- [ ] Visible → toast with Open + tone (WebAudio, 2 short beeps); hidden → `registration.showNotification` with `tag` = dedupe id; click focuses and opens the lead.
- [ ] Bell: unread badge, Today/Earlier, mark all read; Settings: notifications on (permission), sound on/off (`localStorage b360-sound`), iPhone hint.
- [ ] Browser check: two accounts, two tabs.

### Task 7: Phone layout pass

**Files:** `bridl360-crm-demo/css/app.css` (+ small markup tweaks in `live.js`).

- [ ] Every live page and dialog at 375 × 812 and 768 × 1024: no sideways scroll, dialogs full-screen on phones, 16 px inputs, 44 px targets, lead detail sticky action bar (Call · Book · Note), filters in a sheet.
- [ ] Screenshot each page at both sizes; fix what's off.
