-- Stand-ins for the parts of the Supabase platform that the migrations rely on.
-- The database tests apply this file first, then the real migrations, to a
-- Postgres that runs in-process. It imitates Supabase only as far as our own
-- SQL depends on it: the client roles, auth.uid() and realtime.send().

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

-- The role the Data API connects as. Our SQL never acts as it; a migration only
-- stores the Data API's configuration on it.
create role authenticator noinherit nologin;

-- auth.uid(): the signed-in user's id, read from the request's token claims.
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub',
    ''
  )::uuid
$$;

-- auth.users: the accounts. Only the columns our SQL reads.
create table auth.users (
  id           uuid primary key,
  email        text,
  is_anonymous boolean not null default false,
  deleted_at   timestamptz
);

-- realtime.send(): on Supabase this broadcasts to subscribed clients. Here it
-- records the message, so tests can assert exactly what would have been sent.
create schema realtime;

create table realtime.sent (
  id      bigint generated always as identity primary key,
  payload jsonb not null,
  event   text not null,
  topic   text not null,
  private boolean not null
);

create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into realtime.sent (payload, event, topic, private) values ($1, $2, $3, $4)
$$;

-- Supabase keeps extensions in their own schema.
create schema extensions;

-- Realtime Authorization: Supabase decides whether a client may join a private
-- channel by selecting from realtime.messages as that client, with the topic in
-- the setting realtime.topic. The table and realtime.topic() exist here so the
-- migrations can attach their policy and tests can run the same check.
create table realtime.messages (
  id          bigint generated always as identity primary key,
  topic       text not null,
  extension   text not null,
  payload     jsonb,
  event       text,
  private     boolean not null default true,
  inserted_at timestamptz not null default now()
);
alter table realtime.messages enable row level security;
grant usage on schema realtime to authenticated;
grant select, insert on realtime.messages to authenticated;

create function realtime.topic()
returns text
language sql
stable
as $$
  select nullif(current_setting('realtime.topic', true), '')
$$;
grant execute on function realtime.topic() to authenticated;
