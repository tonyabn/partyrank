-- Stage 2, part 1: the lobby's tables. Closed like app.config: row level
-- security with a deny-all policy, and no privilege for any client role.

create table app.games (
  id               uuid        primary key default gen_random_uuid(),
  code             text        unique,
  title            text        not null,
  mode             text        not null default 'blind',
  phase            text        not null default 'lobby',
  last_seat        integer     not null default 0,
  rev              bigint      not null default 1,
  created_by       uuid        not null,
  created_at       timestamptz not null default now(),
  started_at       timestamptz,
  last_activity_at timestamptz not null default now(),
  constraint games_code_check  check (code ~ '^[0-9]{8}$'),
  constraint games_title_check check (char_length(title) between 1 and 60),
  constraint games_mode_check  check (mode in ('blind', 'open')),
  constraint games_phase_check check (phase in ('lobby', 'rating')),
  constraint games_seat_check  check (last_seat >= 0),
  constraint games_rev_check   check (rev >= 1)
);
create index games_created_by_idx on app.games (created_by, created_at);
create index games_created_at_idx on app.games (created_at);

create table app.players (
  id           uuid        primary key default gen_random_uuid(),
  game_id      uuid        not null references app.games (id) on delete cascade,
  user_id      uuid        not null,
  seat_no      integer     not null,
  nickname     text        not null,
  nickname_key text        not null,
  is_host      boolean     not null default false,
  joined_at    timestamptz not null default now(),
  constraint players_seat_check     check (seat_no >= 1),
  constraint players_nickname_check check (char_length(nickname) between 1 and 20),
  constraint players_seat_unique    unique (game_id, seat_no),
  constraint players_user_unique    unique (game_id, user_id),
  constraint players_name_unique    unique (game_id, nickname_key)
);
create unique index players_one_host_idx on app.players (game_id) where is_host;

create table app.quota (
  bucket       text        not null,
  window_start timestamptz not null,
  hits         integer     not null,
  constraint quota_pkey       primary key (bucket, window_start),
  constraint quota_hits_check check (hits >= 1)
);

alter table app.games   enable row level security;
alter table app.players enable row level security;
alter table app.quota   enable row level security;
create policy deny_all on app.games   for all using (false) with check (false);
create policy deny_all on app.players for all using (false) with check (false);
create policy deny_all on app.quota   for all using (false) with check (false);
revoke all on table app.games, app.players, app.quota from public, anon, authenticated, service_role;

update app.config set value = to_jsonb(2) where key = 'schema_version';
