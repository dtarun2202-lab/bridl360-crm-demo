-- One-time links for "forgot password", admin-sent resets and invitations.
-- Only a hash of each token is stored; a link works once and expires.
create table password_resets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  token_hash  bytea not null unique,
  purpose     text not null check (purpose in ('reset', 'invite')),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index password_resets_open on password_resets (user_id) where used_at is null;

-- When the person last chose their own password. Null = invited, not set up yet.
alter table users add column password_set_at timestamptz;
update users set password_set_at = created_at;
