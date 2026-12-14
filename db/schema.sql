-- Slemani Streets accounts schema (SQLite / Cloudflare D1). Idempotent: safe to run on every deploy (npm run db:migrate).
-- JSON columns hold JSON text; timestamps are ISO 8601 UTC strings.

create table if not exists users (
  id text primary key default (lower(hex(randomblob(16)))),
  google_sub text unique not null,
  email text,
  name text,
  picture text,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_login_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create table if not exists characters (
  user_id text primary key references users (id) on delete cascade,
  data text not null,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

create table if not exists progress (
  user_id text primary key references users (id) on delete cascade,
  cash integer not null default 0,
  xp integer not null default 0,
  completed text not null default '[]',
  play_seconds integer not null default 0,
  extras text,
  checkpoint text,
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
