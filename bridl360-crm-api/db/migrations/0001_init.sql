-- Bridl360 CRM: initial schema.
-- Design notes:
--  * leads are read far more than written and filtered many ways, so every list
--    filter has an index that also matches the sort order (keyset pagination).
--  * every channel (website, WhatsApp, Instagram, portals, webhooks) lands in
--    inbound_events first, unchanged, before it is turned into a lead.
--  * the fastest-growing tables (inbound_events, activities, audit_log) are
--    partitioned by month so old data can be archived or dropped cheaply.

create extension if not exists pg_trgm;
create extension if not exists citext;

create type user_role          as enum ('admin', 'manager', 'sales');
create type lead_status        as enum ('new', 'contacted', 'followup', 'appointment', 'won', 'lost', 'postponed');
create type call_outcome       as enum ('not_picked', 'interested', 'call_later', 'not_interested', 'busy', 'wrong_number');
create type property_type      as enum ('apartment', 'villa', 'plot', 'commercial', 'independent_house');
create type property_status    as enum ('available', 'upcoming', 'sold_out');
create type appointment_type   as enum ('callback', 'site_visit', 'virtual_visit');
create type appointment_status as enum ('scheduled', 'done', 'missed', 'cancelled');
create type inbound_status     as enum ('received', 'processed', 'duplicate', 'ignored', 'failed');
create type identity_kind      as enum ('phone', 'email', 'whatsapp', 'instagram', 'facebook', 'external');
create type call_provider      as enum ('device', 'cloud');

-- ---------------------------------------------------------------- people

create table users (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(name) between 1 and 120),
  email           citext not null unique,
  phone           text,
  password_hash   text not null,
  role            user_role not null default 'sales',
  active          boolean not null default true,
  receives_leads  boolean not null default true,   -- part of the round-robin
  last_login_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table refresh_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users(id) on delete cascade,
  family_id    uuid not null,              -- all rotations of one login
  token_hash   bytea not null unique,      -- sha256 of the opaque token; the token itself is never stored
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  replaced_by  uuid,
  ip           inet,
  user_agent   text,
  created_at   timestamptz not null default now()
);
create index refresh_tokens_family on refresh_tokens (family_id);
create index refresh_tokens_user on refresh_tokens (user_id) where revoked_at is null;

-- ---------------------------------------------------------------- catalogue

create table properties (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,               -- short reference used by forms and portals
  title       text not null,
  location    text not null,
  city        text not null default 'Hyderabad',
  type        property_type not null,
  bhk         text,
  price       bigint not null check (price >= 0), -- rupees
  area_sqft   integer check (area_sqft > 0),
  possession  text,
  status      property_status not null default 'available',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index properties_location on properties (location);

-- Every channel a lead can arrive from. New channels are rows, not code changes to the schema.
create table lead_sources (
  key         text primary key check (key ~ '^[a-z0-9_]{2,40}$'),
  name        text not null,
  channel     text not null,   -- web | messaging | social | portal | ads | manual | api
  created_at  timestamptz not null default now()
);
insert into lead_sources (key, name, channel) values
  ('website',        'Website enquiry',      'web'),
  ('site_visit_form','Site-visit form',      'web'),
  ('whatsapp',       'WhatsApp',             'messaging'),
  ('instagram',      'Instagram',            'social'),
  ('facebook',       'Facebook',             'social'),
  ('meta_lead_ads',  'Facebook/Instagram lead ads', 'ads'),
  ('google_ads',     'Google Ads lead form', 'ads'),
  ('99acres',        '99acres',              'portal'),
  ('magicbricks',    'MagicBricks',          'portal'),
  ('housing',        'Housing.com',          'portal'),
  ('webhook',        'Other app (webhook)',  'api'),
  ('csv_import',     'CSV import',           'manual'),
  ('manual',         'Manual entry',         'manual'),
  ('walk_in',        'Walk-in',              'manual');

-- Credentials for machine-to-machine sources (portals, Zapier, other apps).
create table integrations (
  id              uuid primary key default gen_random_uuid(),
  source_key      text not null references lead_sources(key),
  name            text not null,
  api_key_hash    bytea not null unique,   -- sha256 of the key; shown once at creation
  api_key_prefix  text not null,           -- first characters, to recognise a key in the UI
  active          boolean not null default true,
  last_event_at   timestamptz,
  created_by      uuid references users(id),
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------- leads

create table leads (
  id                  bigint generated always as identity primary key,
  name                text not null check (length(name) between 1 and 160),
  phone               text,                 -- E.164, primary number for display and dialling
  email               citext,
  status              lead_status not null default 'new',
  last_outcome        call_outcome,
  property_id         uuid references properties(id),
  property_type       property_type,
  location            text,
  budget              bigint check (budget >= 0),
  first_source        text not null references lead_sources(key),
  last_source         text not null references lead_sources(key),
  touch_count         integer not null default 1,
  assigned_to         uuid references users(id),
  score               smallint not null default 0 check (score between 0 and 100),
  next_action_at      timestamptz,
  first_contacted_at  timestamptz,
  last_contacted_at   timestamptz,
  consent_at          timestamptz,          -- DPDP Act: when the person agreed to be contacted
  deal_value          bigint check (deal_value >= 0),
  lost_reason         text,
  closed_at           timestamptz,
  is_new              boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz
);

-- One index per common filter, each ending in the sort columns so a page is an index range scan.
create index leads_created        on leads (created_at desc, id desc)                    where deleted_at is null;
create index leads_updated        on leads (updated_at desc, id desc)                    where deleted_at is null;
create index leads_status         on leads (status, created_at desc, id desc)            where deleted_at is null;
create index leads_assignee       on leads (assigned_to, created_at desc, id desc)       where deleted_at is null;
create index leads_assignee_status on leads (assigned_to, status, created_at desc, id desc) where deleted_at is null;
create index leads_property       on leads (property_id, created_at desc, id desc)       where deleted_at is null;
create index leads_source         on leads (first_source, created_at desc, id desc)      where deleted_at is null;
create index leads_score          on leads (score desc, id desc)                         where deleted_at is null;
create index leads_next_action    on leads (next_action_at, id)                          where deleted_at is null and next_action_at is not null;
create index leads_budget         on leads (budget)                                      where deleted_at is null;
-- Fuzzy search on name and any part of the phone number.
create index leads_name_trgm      on leads using gin (name gin_trgm_ops)                 where deleted_at is null;
create index leads_phone_trgm     on leads using gin (phone gin_trgm_ops)                where deleted_at is null;
create index leads_email          on leads (email)                                       where deleted_at is null;

-- Every way we can recognise the same person across channels.
-- A WhatsApp message and a website form with the same number resolve to one lead.
create table lead_identities (
  kind        identity_kind not null,
  value       text not null,
  lead_id     bigint not null references leads(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (kind, value)
);
create index lead_identities_lead on lead_identities (lead_id);

-- Each enquiry or message that reached a lead, for attribution ("which channels does this lead use").
create table lead_touches (
  id               bigint generated always as identity primary key,
  lead_id          bigint not null references leads(id) on delete cascade,
  source_key       text not null references lead_sources(key),
  integration_id   uuid references integrations(id),
  inbound_event_id bigint,
  property_id      uuid references properties(id),
  message          text,
  meta             jsonb not null default '{}',
  created_at       timestamptz not null default now()
);
create index lead_touches_lead on lead_touches (lead_id, created_at desc);
create index lead_touches_source on lead_touches (source_key, created_at desc);

create table call_logs (
  id                bigint generated always as identity primary key,
  lead_id           bigint not null references leads(id) on delete cascade,
  user_id           uuid references users(id),
  outcome           call_outcome not null,
  notes             text check (length(notes) <= 2000),
  duration_sec      integer check (duration_sec >= 0),
  provider          call_provider not null default 'device',
  provider_call_id  text,
  recording_key     text,                 -- object-storage key, never a public URL
  created_at        timestamptz not null default now()
);
create index call_logs_lead on call_logs (lead_id, created_at desc);
create index call_logs_user on call_logs (user_id, created_at desc);
create index call_logs_created on call_logs (created_at);

create table appointments (
  id                bigint generated always as identity primary key,
  lead_id           bigint not null references leads(id) on delete cascade,
  user_id           uuid references users(id),
  type              appointment_type not null,
  scheduled_at      timestamptz not null,
  status            appointment_status not null default 'scheduled',
  note              text check (length(note) <= 1000),
  reminder_sent_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index appointments_lead on appointments (lead_id, scheduled_at);
create index appointments_user_open on appointments (user_id, scheduled_at) where status = 'scheduled';

create table notes (
  id          bigint generated always as identity primary key,
  lead_id     bigint not null references leads(id) on delete cascade,
  user_id     uuid references users(id),
  body        text not null check (length(body) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index notes_lead on notes (lead_id, created_at desc);

-- ---------------------------------------------------------------- high-volume, partitioned by month

-- Raw messages from every channel, stored unchanged before processing.
create table inbound_events (
  id              bigint generated always as identity,
  source_key      text not null,
  integration_id  uuid,
  external_id     text,
  status          inbound_status not null default 'received',
  payload         jsonb not null,
  meta            jsonb not null default '{}',   -- ip, user agent, signature check result
  attempts        smallint not null default 0,
  error           text,
  lead_id         bigint,
  received_at     timestamptz not null default now(),
  processed_at    timestamptz,
  primary key (id, received_at)
) partition by range (received_at);
create index inbound_events_pending on inbound_events (received_at) where status = 'received';
create index inbound_events_source on inbound_events (source_key, received_at desc);

-- Replay protection across partitions: one row per (source, idempotency key).
create table inbound_dedupe (
  source_key  text not null,
  idem_key    text not null,
  event_id    bigint not null,
  created_at  timestamptz not null default now(),
  primary key (source_key, idem_key)
);
create index inbound_dedupe_created on inbound_dedupe (created_at);

-- Lead timeline: every change, who made it, and what changed.
create table activities (
  id          bigint generated always as identity,
  lead_id     bigint not null,
  actor_id    uuid,
  type        text not null,
  data        jsonb not null default '{}',
  created_at  timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);
create index activities_lead on activities (lead_id, created_at desc);

-- Security log: sign-ins, permission changes, deletions, exports.
create table audit_log (
  id          bigint generated always as identity,
  actor_id    uuid,
  action      text not null,
  entity      text,
  entity_id   text,
  ip          inet,
  user_agent  text,
  data        jsonb not null default '{}',
  created_at  timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);
create index audit_log_actor on audit_log (actor_id, created_at desc);
create index audit_log_action on audit_log (action, created_at desc);

-- Creates the monthly partitions for [from_month, from_month + months). Safe to call repeatedly.
create or replace function ensure_monthly_partitions(parent text, from_month date, months int)
returns void language plpgsql as $$
declare
  m date;
  part text;
begin
  for i in 0 .. months - 1 loop
    m := (date_trunc('month', from_month) + make_interval(months => i))::date;
    part := format('%s_%s', parent, to_char(m, 'YYYYMM'));
    if to_regclass(part) is null then
      execute format('create table %I partition of %I for values from (%L) to (%L)',
                     part, parent, m, (m + interval '1 month')::date);
    end if;
  end loop;
end $$;

-- 24 months back (imports and history) and 6 months ahead; a daily job keeps extending it.
select ensure_monthly_partitions(t, (date_trunc('month', now()) - interval '24 months')::date, 31)
from unnest(array['inbound_events', 'activities', 'audit_log']) as t;

-- ---------------------------------------------------------------- assignment

-- Round-robin pointer. A sequence never blocks, so a burst of new leads processed in
-- parallel never waits on a shared row lock; nextval() modulo the team size picks the person.
create sequence assignment_seq;
