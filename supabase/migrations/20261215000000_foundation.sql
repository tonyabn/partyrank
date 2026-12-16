-- Foundation: two schemas, everything closed by default.
--
--   app  All tables and all game logic. The Data API does not expose this
--        schema, and no client role holds a privilege on any table in it.
--   api  The only schema the Data API exposes. It holds thin wrapper
--        functions and nothing else.
--
-- A client reaches the game through the functions in api alone, so everything
-- a client can learn is what those functions choose to return.

create schema app;
create schema api;

-- Schema access. Clients get USAGE on app only so that the api wrappers, which
-- run with the caller's rights, can call into it. USAGE gives no access to any
-- table. Anonymous clients get nothing at all.
revoke all on schema app from public, anon, authenticated, service_role;
revoke all on schema api from public, anon, authenticated, service_role;
grant usage on schema api to authenticated;
grant usage on schema app to authenticated;

-- Postgres lets everyone execute a new function unless told otherwise. Turn
-- that off for every function this role creates from now on, in any schema.
alter default privileges revoke execute on functions from public;

-- The public schema stays empty. Should something ever be created there by
-- mistake, it must not be handed to client roles automatically.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;

-- Settings the database itself needs. Not readable by any client.
create table app.config (
  key   text primary key,
  value jsonb not null
);
alter table app.config enable row level security;
create policy deny_all on app.config for all using (false) with check (false);
revoke all on table app.config from public, anon, authenticated, service_role;

insert into app.config (key, value) values ('schema_version', to_jsonb(1));

-- The single entry point for everything a client may do. Later migrations add
-- commands to it. It answers from a fixed set of codes and never lets a raw
-- database error reach the client.
create function app.cmd(p_name text, p_args jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  if p_name = 'ping' then
    return jsonb_build_object(
      'ok', true,
      'result', jsonb_build_object(
        'schema_version',
        (select c.value from app.config as c where c.key = 'schema_version')
      )
    );
  end if;

  return jsonb_build_object('ok', false, 'code', 'not_found');
exception
  when others then
    return jsonb_build_object('ok', false, 'code', 'internal');
end;
$$;

revoke all on function app.cmd(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function app.cmd(text, jsonb) to authenticated;

-- What the Data API actually exposes: a one-line wrapper with the caller's rights.
create function api.cmd(p_name text, p_args jsonb default '{}'::jsonb)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select app.cmd(p_name, p_args)
$$;

revoke all on function api.cmd(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function api.cmd(text, jsonb) to authenticated;
