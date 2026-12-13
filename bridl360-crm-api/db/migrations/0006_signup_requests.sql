-- Salespeople who asked to join from the sign-in page. Each becomes a user once they enter
-- the code an admin received; until then they can't sign in. The code is kept readable so
-- admins can see it in the CRM: it lasts 24 hours and allows 5 tries.
create table signup_requests (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(name) between 1 and 120),
  email          citext not null unique,
  phone          text not null,
  password_hash  text not null,
  code           text not null check (code ~ '^[0-9]{6}$'),
  attempts       int not null default 0,
  expires_at     timestamptz not null,
  created_at     timestamptz not null default now()
);

alter table notifications drop constraint notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (kind in (
  'appointment_soon', 'appointment_overdue', 'appointment_booked', 'appointment_moved',
  'appointment_cancelled', 'lead_assigned', 'followup_due', 'signup_request'));
