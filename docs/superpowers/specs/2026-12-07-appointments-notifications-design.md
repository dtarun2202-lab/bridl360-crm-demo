# Appointments, calendar and in-app notifications (live CRM)

Date: 2026-12-07 · Status: draft for approval

## Why

The live CRM can capture and assign leads, but the sales team cannot book a
site visit or callback in it, and nothing tells them when one is coming up or
when a new lead lands on them. The offline demo shows these features on sample
data; this brings them to the live CRM with real data. The team also uses the
CRM on their phones (on site, on the road), so the whole live CRM has to work
well on a phone screen.

## Goals

1. Book, move, complete, mark missed and cancel appointments (callback, site
   visit, virtual visit) for a lead, with a salesperson attached.
2. A calendar of appointments: month and week on a laptop, a day-by-day list
   on a phone; filter by salesperson for managers.
3. In-app notifications while the CRM is open: a pop-up in the page, a
   system notification with sound when the CRM tab is in the background, and a
   bell with an unread list that is the same on every device.
4. The whole live CRM is usable on a 375 px wide phone screen, not only the new
   pages.

## Non-goals

- Messages to buyers (WhatsApp, SMS, email confirmations). Needs approved
  templates and consent; separate project.
- Alerts when the CRM is closed (web push to a locked phone), email or SMS
  alerts to staff.
- Google/Outlook calendar sync, recurring appointments, buyer self-booking.

## Anti-goals (would count as failure even if it works)

- Duplicate alerts: the same reminder twice, or once per open tab.
- A reminder that never fires because the tab was in the background when its
  time came. (A tab that the phone has fully suspended is the known limit; the
  alert is waiting in the bell when it is opened.)
- People seeing appointments or alerts about leads they are not allowed to see.
- Slowing the lead list down at 1M leads.

## Approaches considered

- **A. The CRM checks the server every 30 seconds** *(chosen)*.
  Notifications are rows the server writes; the page asks for anything newer
  than the last one it has. Reminders are on time because the server writes
  them from known appointment times; "new lead" alerts can lag up to 30 s.
  Works behind any proxy and with several API servers.
- B. A live server-push connection (server-sent events). Instant, but more
  moving parts (fan-out across API servers via Redis, proxies that cut idle
  connections), and phones drop the connection when the screen locks.
- Web push to closed browsers: out of scope (alerts only while the CRM is open).

## Who sees what

- Sales: their own appointments and alerts only; can book only for leads
  assigned to them, and only for themselves.
- Manager/admin: all appointments; can book for any open lead and pick any
  active salesperson; the calendar has a "Salesperson: Everyone / name" filter.
- Alerts go to the person the appointment or lead belongs to, never to the
  person who caused the change (no alert for booking your own visit).

## Notifications

| Kind | When | To |
|---|---|---|
| `appointment_soon` | 15 min before a scheduled appointment | its salesperson |
| `appointment_overdue` | 30 min after its time, still "scheduled" | its salesperson |
| `appointment_booked` / `appointment_moved` / `appointment_cancelled` | someone else books, moves or cancels it, or reassigns it to you | the (new) salesperson |
| `lead_assigned` | a lead is assigned to you by round-robin, by a manager, or on reassignment | the assignee |
| `followup_due` | a lead's `next_action_at` passes | the assignee |

Each alert links to its lead. The server writes them; the page only shows them.

### Storage

New table `notifications`: `id` bigint identity, `user_id` (cascade delete),
`kind`, `lead_id` (nullable, cascade), `appointment_id` (nullable, cascade),
`title`, `body`, `dedupe_key` unique, `created_at`, `read_at`.
Indexes: `(user_id, id desc)` and `(user_id) where read_at is null`.

`dedupe_key` makes every alert write idempotent (`insert … on conflict do
nothing`), e.g. `soon:<appt id>:<scheduled_at epoch>` — moving an appointment
gives a fresh key, so the new time gets its own reminder, and a worker running
twice never sends two.

The worker deletes notifications older than 90 days (read or not) daily.

### Who writes them

- In request handlers, in the same transaction as the change: booked, moved,
  cancelled, reassigned, lead assigned (manual create, manager assign,
  reassign).
- In the pipeline (worker), in the lead upsert transaction: lead assigned by
  round-robin.
- A new worker task every 60 s: `appointment_soon` (scheduled_at within the
  next 15 min), `appointment_overdue`, and `followup_due` (next_action_at
  between now − 24 h and now, open status, assigned). Uses existing indexes
  (`appointments_user_open`, `leads_next_action`). Sets
  `appointments.reminder_sent_at` for the 15-min reminder.

### API

- `GET /v1/notifications?after=<id>` → `{ items (newest first, ≤50), unread }`.
  Without `after`: the latest 30. Own notifications only.
- `POST /v1/notifications/read` `{ ids: [...] }` or `{ all: true }`.

### In the page

- Polls every 30 s while signed in, plus immediately when the tab becomes
  visible again. Only one tab polls and alerts: tabs coordinate through a
  `BroadcastChannel` + `localStorage` lock, so two open tabs do not double-ding.
- New alert, tab visible: pop-up (toast) with the lead's name and an "Open"
  button, short sound.
- New alert, tab hidden: system notification (through a small service worker,
  required on Android) with sound; clicking it focuses the CRM on that lead.
- Bell: unread count, list grouped Today / Earlier, "Mark all read"; opening an
  alert marks it read.
- Settings: "Desktop and phone notifications: Turn on" (asks the browser's
  permission — never asked on page load), "Sound: on/off" (kept per device).
- Only new alerts (created after the page loaded) pop up or ring; older unread
  ones only show in the bell.
- iPhone: system notifications need the CRM added to the home screen (iOS
  16.4+). Add a web app manifest and icons so "Add to Home Screen" works, and
  say so next to the Settings switch.

## Appointments

### Rules

- Types: callback, site visit, virtual visit. Statuses: scheduled, done,
  missed, cancelled (existing enums and table).
- A new booking must be in the future (5 min grace) and on an open lead
  (not won or lost); the salesperson must be active and have a password set.
- Booking sets the lead's status to `appointment` when it was new, contacted,
  follow-up or postponed.
- Moving: change time and/or salesperson while scheduled. Done/missed/cancelled
  are final except "missed → scheduled" by moving it (rebook).
- Marking **done** opens the existing "how did it go" flow: Won / Lost /
  Postponed / still interested (leave as is).
- Clash warning: if the salesperson already has an appointment within 30 min
  of the chosen time, the form says so; it does not block.
- When a lead is reassigned, its future scheduled appointments move to the new
  salesperson (who gets `appointment_booked` alerts for them).
- When a lead is marked won or lost, its scheduled appointments are cancelled
  (timeline entry, no alert). Deleted leads' appointments disappear from the
  calendar (queries skip deleted leads).
- A deactivated salesperson's scheduled appointments stay and are flagged on the
  calendar for managers to move.
- Times are stored in UTC and shown in the browser's time zone.
- Every change adds a lead timeline entry (`appointment_booked`, `_moved`,
  `_done`, `_missed`, `_cancelled`) with who did it.

### API

- `GET /v1/appointments?from&to&userId&status` — range ≤ 62 days; `userId`
  = `me` | uuid | omitted (everyone, managers only; sales are always "me").
  Returns lead name, phone, property, salesperson name.
- `POST /v1/appointments` `{ leadId, type, scheduledAt, userId?, note? }`.
- `PATCH /v1/appointments/:id` `{ scheduledAt?, userId?, status?, note? }`.
- Lead detail (`GET /v1/leads/:id`) gains `appointments` (latest 20).
- Rate-limited like other writes; audit-logged when a manager acts on someone
  else's appointment.

## Screens

- **Calendar** (new nav item): laptop — month grid with coloured chips per type,
  week view with time slots; phone — day-by-day agenda list with a date strip,
  month available from a toggle. Today button, salesperson filter (managers),
  "Book appointment". Tapping an appointment: lead, time, note, and actions
  (Call, Open lead, Move, Done, Missed, Cancel).
- **Lead detail**: "Book appointment" button, upcoming and past appointments.
- **Dashboard**: "Today's appointments" card.
- **Bell** and **Settings** as above.

## Mobile responsive (whole live CRM)

Target widths 375 px (phone) and 768 px (tablet), checked page by page:
sign-in and password pages, dashboard, leads (table becomes cards; filters move
into a "Filters" sheet), lead detail, follow-ups, calendar, properties, sales
team, lead channels, settings, and every dialog (full-screen on phones).
Touch targets at least 44 px, no sideways scrolling, inputs at 16 px so iPhone
does not zoom, sticky bottom action bar on lead detail (Call, Book, Note).

## Testing

- API end-to-end tests: booking rules and permissions (sales vs manager, other
  people's leads return 404), moving and status changes, lead status update,
  timeline entries, notification writing for every kind, dedupe (worker task
  run twice → one alert), "no alert to yourself", notifications list/read
  scoped to the user.
- Worker reminder task tested with fixed times.
- Browser: book → reminder pop-up and bell on a second account, background-tab
  system notification, phone and tablet sizes on every page.

## Left to the builder

Exact visual design of the calendar (following the demo's look), wording of
alerts, the sound itself (a short generated tone, no audio file), component
structure, and migration numbering (`0004_…`).

## Calls made by Claude (not discussed)

- The alert list and timings in the table above (15 min reminder, 30 min
  overdue, follow-up due).
- Sales can book only for themselves; managers for anyone.
- Booking moves the lead to "Appointment" status.
- Clash is a warning, not a block.
- 90-day retention for notifications.
- One tab per browser rings, not every tab.
- Reassigning a lead moves its upcoming appointments with it; winning or losing
  a lead cancels them.
