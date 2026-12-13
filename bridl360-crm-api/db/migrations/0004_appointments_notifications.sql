-- In-app notifications, and what appointments need for booking and reminders.

alter table appointments add column created_by uuid references users(id) on delete set null;
-- The reminder task scans upcoming and overdue appointments by time, across everyone.
create index appointments_open_time on appointments (scheduled_at) where status = 'scheduled';

create table notifications (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references users(id) on delete cascade,
  kind            text not null check (kind in (
                    'appointment_soon', 'appointment_overdue', 'appointment_booked', 'appointment_moved',
                    'appointment_cancelled', 'lead_assigned', 'followup_due')),
  lead_id         bigint references leads(id) on delete cascade,
  appointment_id  bigint references appointments(id) on delete cascade,
  title           text not null check (length(title) between 1 and 200),
  body            text check (length(body) <= 500),
  -- Makes every write idempotent: a worker that runs twice, or two workers, still send one alert.
  dedupe_key      text not null unique check (length(dedupe_key) <= 200),
  created_at      timestamptz not null default now(),
  read_at         timestamptz
);
create index notifications_user on notifications (user_id, id desc);
create index notifications_unread on notifications (user_id) where read_at is null;
create index notifications_created on notifications (created_at);
