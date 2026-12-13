-- Call recordings uploaded from the salesperson's phone, and their transcripts.
-- One recording per call. The audio file lives in RECORDINGS_DIR; only its key is stored here.

create table call_recordings (
  call_id               bigint primary key references call_logs(id) on delete cascade,
  lead_id               bigint not null references leads(id) on delete cascade,
  storage_key           text not null unique check (length(storage_key) <= 200),
  mime                  text not null check (length(mime) <= 100),
  size_bytes            integer not null check (size_bytes > 0),
  file_name             text check (length(file_name) <= 200),
  duration_sec          integer check (duration_sec between 0 and 86400),
  uploaded_by           uuid references users(id) on delete set null,
  uploaded_at           timestamptz not null default now(),
  -- off: no speech-to-text service configured · pending → working → done | failed
  transcript_status     text not null default 'pending'
                        check (transcript_status in ('off', 'pending', 'working', 'done', 'failed')),
  transcript_text       text,
  transcript_segments   jsonb,               -- [{start, end, text}], seconds from the start
  transcript_language   text check (length(transcript_language) <= 20),
  transcript_error      text check (length(transcript_error) <= 500),
  transcript_attempts   smallint not null default 0,
  transcript_claimed_at timestamptz,
  transcribed_at        timestamptz
);
create index call_recordings_lead on call_recordings (lead_id);
create index call_recordings_queue on call_recordings (uploaded_at) where transcript_status in ('pending', 'working');
