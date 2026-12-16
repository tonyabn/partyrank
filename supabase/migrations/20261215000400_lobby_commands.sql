-- Stage 2, part 2: the lobby's commands. Every function here runs inside
-- app.cmd (security definer). None is granted to a client role.

-- Replies -------------------------------------------------------------------

create function app.reply_ok(p_result jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('ok', true, 'result', p_result)
$$;

create function app.reply_err(p_code text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('ok', false, 'code', p_code)
$$;

-- Arguments: a value of the wrong JSON type reads as missing ---------------

create function app.arg_text(p_args jsonb, p_key text)
returns text language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_args -> p_key) = 'string' then p_args ->> p_key end
$$;

create function app.arg_uuid(p_args jsonb, p_key text)
returns uuid language sql immutable set search_path = '' as $$
  select case
    when app.arg_text(p_args, p_key) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then (p_args ->> p_key)::uuid
  end
$$;

create function app.arg_int(p_args jsonb, p_key text)
returns integer language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(p_args -> p_key) = 'number' and (p_args ->> p_key) ~ '^[0-9]{1,6}$'
    then (p_args ->> p_key)::integer
  end
$$;

-- Text that players type ----------------------------------------------------

-- Returns the cleaned text, or null when it is not acceptable.
create function app.clean_text(p_text text, p_max integer)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text;
begin
  if p_text is null or octet_length(p_text) > 400 then
    return null;
  end if;
  v := normalize(p_text, NFKC);
  v := btrim(regexp_replace(v, '[\t\n\v\f\r ]+', ' ', 'g'));
  if char_length(v) < 1 or char_length(v) > p_max then
    return null;
  end if;
  if v !~ '^(?:[A-Za-z0-9À-ÖØ-öø-ſ .,:;!?''"()&/#+_@*%–—‘’“”«»-]|[☀-➿\U0001F1E6-\U0001F1FF\U0001F300-\U0001FAFF]️?(?:‍[☀-➿\U0001F300-\U0001FAFF]️?)*)+$' then
    return null;
  end if;
  if v !~ '[A-Za-z0-9À-ÖØ-öø-ſ]' then
    return null;
  end if;
  return v;
end;
$$;

-- The key two nicknames must not share within a game: case-folded for
-- A-Z, Latin-1 and Latin Extended-A, the same on every server locale.
create function app.name_key(p_name text)
returns text language sql immutable set search_path = '' as $$
  select lower(
    translate(
      replace(replace(p_name, chr(65039), ''), chr(8205), ''),
      'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞĀĂĄĆĈĊČĎĐĒĔĖĘĚĜĞĠĢĤĦĨĪĬĮĲĴĶĹĻĽĿŁŃŅŇŊŌŎŐŒŔŖŘŚŜŞŠŢŤŦŨŪŬŮŰŲŴŶŸŹŻŽ',
      'àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþāăąćĉċčďđēĕėęěĝğġģĥħĩīĭįĳĵķĺļľŀłńņňŋōŏőœŕŗřśŝşšţťŧũūŭůűųŵŷÿźżž'
    ) collate pg_catalog."C"
  )
$$;

-- Join codes: eight digits from 48 bits of a random UUID ------------------

create function app.new_code()
returns text language sql volatile set search_path = '' as $$
  select lpad(
    ((('x' || encode(substring(uuid_send(gen_random_uuid()) from 1 for 6), 'hex'))::bit(48)::bigint)
      % 100000000)::text,
    8, '0')
$$;

-- Quotas: fixed windows, counted in app.quota -------------------------------

create function app.take_quota(p_bucket text, p_window interval)
returns integer language sql volatile set search_path = '' as $$
  insert into app.quota as q (bucket, window_start, hits)
  values (p_bucket, date_bin(p_window, now(), timestamptz '2000-01-01 00:00:00+00'), 1)
  on conflict (bucket, window_start) do update set hits = q.hits + 1
  returning q.hits
$$;

create function app.quota_hits(p_bucket text, p_window interval)
returns integer language sql stable set search_path = '' as $$
  select coalesce((
    select q.hits
    from app.quota as q
    where q.bucket = p_bucket
      and q.window_start = date_bin(p_window, now(), timestamptz '2000-01-01 00:00:00+00')
  ), 0)
$$;

-- Live updates: bump the game's revision and poke its members --------------

create function app.touch(p_game uuid)
returns void language plpgsql volatile set search_path = '' as $$
declare
  v_rev bigint;
begin
  update app.games as g
     set rev = g.rev + 1,
         last_activity_at = now()
   where g.id = p_game
  returning g.rev into v_rev;
  begin
    perform realtime.send(jsonb_build_object('rev', v_rev), 'poke', 'game:' || p_game::text, true);
  exception
    when others then
      raise log 'app.touch: realtime.send failed (%)', sqlstate;
  end;
end;
$$;

-- What a member may see, built key by key ----------------------------------

create function app.state_for(p_game uuid, p_uid uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'game', jsonb_build_object(
      'id',    g.id,
      'code',  case when g.phase = 'lobby' then g.code end,
      'title', g.title,
      'mode',  g.mode,
      'phase', g.phase,
      'rev',   g.rev
    ),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
               'seat',     p.seat_no,
               'nickname', p.nickname,
               'host',     p.is_host
             ) order by p.seat_no)
      from app.players as p
      where p.game_id = g.id
    ), '[]'::jsonb),
    'me', (
      select jsonb_build_object('seat', m.seat_no, 'host', m.is_host)
      from app.players as m
      where m.game_id = g.id and m.user_id = p_uid
    )
  )
  from app.games as g
  where g.id = p_game
$$;

-- Commands ------------------------------------------------------------------

create function app.cmd_create_game(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_title text := app.clean_text(app.arg_text(p_args, 'title'), 60);
  v_nick  text := app.clean_text(app.arg_text(p_args, 'nickname'), 20);
  v_mode  text := coalesce(app.arg_text(p_args, 'mode'), 'blind');
  v_game  uuid;
begin
  if v_title is null or v_nick is null or v_mode <> 'blind' then
    return app.reply_err('invalid_input');
  end if;
  if (select count(*) from app.games as g
       where g.created_by = p_uid and g.created_at > now() - interval '1 day') >= 20
     or (select count(*) from app.games as g
          where g.created_at > now() - interval '1 day') >= 200 then
    return app.reply_err('rate_limited');
  end if;
  for i in 1..5 loop
    insert into app.games (code, title, mode, created_by, last_seat)
    values (app.new_code(), v_title, v_mode, p_uid, 1)
    on conflict (code) do nothing
    returning id into v_game;
    exit when v_game is not null;
  end loop;
  if v_game is null then
    return app.reply_err('internal');
  end if;
  insert into app.players (game_id, user_id, seat_no, nickname, nickname_key, is_host)
  values (v_game, p_uid, 1, v_nick, app.name_key(v_nick), true);
  return app.reply_ok(jsonb_build_object('game_id', v_game, 'state', app.state_for(v_game, p_uid)));
end;
$$;

create function app.cmd_join_game(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_code  text := regexp_replace(normalize(coalesce(app.arg_text(p_args, 'code'), ''), NFKC), '[\t\n\v\f\r -]', '', 'g');
  v_nick  text;
  v_game  uuid;
  v_phase text;
  v_seat  integer;
begin
  if v_code !~ '^[0-9]{8}$' then
    return app.reply_err('invalid_input');
  end if;
  select g.id, g.phase into v_game, v_phase
    from app.games as g
   where g.code = v_code
     for update;
  if v_game is null then
    return app.reply_err('not_found');
  end if;
  if exists (select 1 from app.players as p where p.game_id = v_game and p.user_id = p_uid) then
    return app.reply_ok(jsonb_build_object('game_id', v_game, 'state', app.state_for(v_game, p_uid)));
  end if;
  if v_phase <> 'lobby' then
    return app.reply_err('wrong_phase');
  end if;
  v_nick := app.clean_text(app.arg_text(p_args, 'nickname'), 20);
  if v_nick is null then
    return app.reply_err('invalid_input');
  end if;
  if (select count(*) from app.players as p where p.game_id = v_game) >= 30 then
    return app.reply_err('game_full');
  end if;
  if exists (select 1 from app.players as p
              where p.game_id = v_game and p.nickname_key = app.name_key(v_nick)) then
    return app.reply_err('name_taken');
  end if;
  update app.games as g set last_seat = g.last_seat + 1
   where g.id = v_game
  returning g.last_seat into v_seat;
  insert into app.players (game_id, user_id, seat_no, nickname, nickname_key)
  values (v_game, p_uid, v_seat, v_nick, app.name_key(v_nick));
  perform app.touch(v_game);
  return app.reply_ok(jsonb_build_object('game_id', v_game, 'state', app.state_for(v_game, p_uid)));
end;
$$;

create function app.cmd_get_state(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_game uuid := app.arg_uuid(p_args, 'game');
begin
  if v_game is null
     or not exists (select 1 from app.players as p where p.game_id = v_game and p.user_id = p_uid) then
    return app.reply_err('not_found');
  end if;
  return app.reply_ok(jsonb_build_object('state', app.state_for(v_game, p_uid)));
end;
$$;

create function app.cmd_remove_player(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_game        uuid    := app.arg_uuid(p_args, 'game');
  v_seat        integer := app.arg_int(p_args, 'seat');
  v_phase       text;
  v_is_host     boolean;
  v_target_host boolean;
begin
  if v_game is null then
    return app.reply_err('not_found');
  end if;
  select g.phase into v_phase from app.games as g where g.id = v_game for update;
  select p.is_host into v_is_host from app.players as p where p.game_id = v_game and p.user_id = p_uid;
  if v_phase is null or v_is_host is null then
    return app.reply_err('not_found');
  end if;
  if not v_is_host then
    return app.reply_err('forbidden');
  end if;
  if v_seat is null or v_seat < 1 then
    return app.reply_err('invalid_input');
  end if;
  if v_phase <> 'lobby' then
    return app.reply_err('wrong_phase');
  end if;
  select p.is_host into v_target_host from app.players as p where p.game_id = v_game and p.seat_no = v_seat;
  if v_target_host is null then
    return app.reply_ok(jsonb_build_object('state', app.state_for(v_game, p_uid)));
  end if;
  if v_target_host then
    return app.reply_err('forbidden');
  end if;
  delete from app.players as p where p.game_id = v_game and p.seat_no = v_seat;
  perform app.touch(v_game);
  return app.reply_ok(jsonb_build_object('state', app.state_for(v_game, p_uid)));
end;
$$;

create function app.cmd_start_game(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_game    uuid := app.arg_uuid(p_args, 'game');
  v_phase   text;
  v_is_host boolean;
begin
  if v_game is null then
    return app.reply_err('not_found');
  end if;
  select g.phase into v_phase from app.games as g where g.id = v_game for update;
  select p.is_host into v_is_host from app.players as p where p.game_id = v_game and p.user_id = p_uid;
  if v_phase is null or v_is_host is null then
    return app.reply_err('not_found');
  end if;
  if not v_is_host then
    return app.reply_err('forbidden');
  end if;
  if v_phase = 'rating' then
    return app.reply_ok(jsonb_build_object('state', app.state_for(v_game, p_uid)));
  end if;
  if v_phase <> 'lobby' then
    return app.reply_err('wrong_phase');
  end if;
  update app.games as g set phase = 'rating', started_at = now() where g.id = v_game;
  perform app.touch(v_game);
  return app.reply_ok(jsonb_build_object('state', app.state_for(v_game, p_uid)));
end;
$$;

-- The dispatcher ------------------------------------------------------------

-- create or replace keeps the grants from the foundation migration.
create or replace function app.cmd(p_name text, p_args jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid   uuid;
  v_reply jsonb;
  v_codes constant text[] := array['not_found', 'forbidden', 'wrong_phase', 'invalid_input',
                                   'name_taken', 'game_full', 'rate_limited', 'internal'];
begin
  v_uid := auth.uid();
  if v_uid is null or p_name is null then
    return app.reply_err('not_found');
  end if;

  -- Every command must be able to commit. Refuse a read-only transaction (a
  -- GET request) and a request that asks the Data API to roll back.
  if current_setting('transaction_read_only') = 'on'
     or coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'prefer', '')
        ~* 'tx\s*=\s*rollback' then
    return app.reply_err('not_found');
  end if;

  if p_args is null or jsonb_typeof(p_args) <> 'object' or octet_length(p_args::text) > 2000 then
    return app.reply_err('invalid_input');
  end if;

  -- Quotas that must hold even when the command is refused. They are written
  -- here, outside the handler's subtransaction, so a refusal cannot undo them.
  if p_name = 'join_game' then
    if app.take_quota('join:' || v_uid::text, interval '10 minutes') > 20
       or (app.quota_hits('join_fail', interval '10 minutes') >= 300
           and app.quota_hits('join_fail:' || v_uid::text, interval '10 minutes') > 0) then
      return app.reply_err('rate_limited');
    end if;
  end if;

  begin
    v_reply := case p_name
      when 'ping'          then app.reply_ok(jsonb_build_object(
                                  'schema_version',
                                  (select c.value from app.config as c where c.key = 'schema_version')))
      when 'create_game'   then app.cmd_create_game(v_uid, p_args)
      when 'join_game'     then app.cmd_join_game(v_uid, p_args)
      when 'get_state'     then app.cmd_get_state(v_uid, p_args)
      when 'remove_player' then app.cmd_remove_player(v_uid, p_args)
      when 'start_game'    then app.cmd_start_game(v_uid, p_args)
      else app.reply_err('not_found')
    end;
    if (v_reply ->> 'ok') is distinct from 'true' then
      -- A refusal undoes everything the handler wrote.
      raise exception using errcode = 'RS001';
    end if;
  exception
    when sqlstate 'RS001' then
      null;
    when others then
      -- Only a known command name can get here, so it is safe to log.
      raise log 'app.cmd: % failed (%)', p_name, sqlstate;
      v_reply := app.reply_err('internal');
  end;

  if v_reply is null
     or ((v_reply ->> 'ok') is distinct from 'true' and not ((v_reply ->> 'code') = any (v_codes))) then
    v_reply := app.reply_err('internal');
  end if;

  if p_name = 'join_game' and v_reply ->> 'code' = 'not_found' then
    perform app.take_quota('join_fail', interval '10 minutes');
    perform app.take_quota('join_fail:' || v_uid::text, interval '10 minutes');
  end if;

  return v_reply;
exception
  when others then
    return app.reply_err('internal');
end;
$$;
