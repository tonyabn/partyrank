-- Stage 3f: the host can hand a role to another player when the innpakker or
-- the stokker has to leave before finishing. The innpakker can be replaced
-- while wrapping; the stokker while wrapping or shuffling. Whoever has wrapped
-- knows which beer has which letter, so they may never become the stokker:
-- every earlier innpakker is remembered for that.

alter table app.games add column former_wrappers integer[] not null default '{}';

update app.config set value = to_jsonb(8) where key = 'schema_version';

create function app.cmd_hand_role(p_uid uuid, p_args jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  o      record;
  v_role text := app.arg_text(p_args, 'role');
  v_seat integer := app.arg_int(p_args, 'seat');
  g      app.games;
begin
  -- No phase here: which phases allow a handover depends on the role.
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, null, 'host');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  g := o.o_game;
  if v_role is null or v_role not in ('wrapper', 'shuffler') or v_seat is null
     or not exists (select 1 from app.players as p where p.game_id = g.id and p.seat_no = v_seat) then
    return app.reply_err('invalid_input');
  end if;

  if v_role = 'wrapper' then
    if g.phase <> 'wrapping' then
      return app.reply_err('wrong_phase');
    end if;
    if v_seat = g.wrapper_seat then
      return app.reply_state(g.id, p_uid);
    end if;
    if v_seat = g.shuffler_seat then
      return app.reply_err('invalid_input');
    end if;
    update app.games as x
       set wrapper_seat = v_seat,
           former_wrappers = x.former_wrappers || g.wrapper_seat
     where x.id = g.id;
  else
    if g.phase not in ('wrapping', 'shuffling') then
      return app.reply_err('wrong_phase');
    end if;
    if v_seat = g.shuffler_seat then
      return app.reply_state(g.id, p_uid);
    end if;
    if v_seat = g.wrapper_seat or v_seat = any (g.former_wrappers) then
      return app.reply_err('invalid_input');
    end if;
    update app.games as x set shuffler_seat = v_seat where x.id = g.id;
  end if;

  perform app.touch(g.id);
  return app.reply_state(g.id, p_uid);
end;
$$;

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
  v_anonymous boolean;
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

  -- Playing needs a permanent account: an anonymous one may not create or join a game.
  v_anonymous := coalesce(
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous')::boolean, false);
  if v_anonymous and p_name in ('create_game', 'join_game') then
    return app.reply_err('forbidden');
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
  if p_name = 'email_status' then
    if app.take_quota('email:' || v_uid::text, interval '10 minutes') > 20 then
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
      when 'set_beers'     then app.cmd_set_beers(v_uid, p_args)
      when 'set_roles'     then app.cmd_set_roles(v_uid, p_args)
      when 'start_game'    then app.cmd_start_game(v_uid, p_args)
      when 'wrap'          then app.cmd_wrap(v_uid, p_args)
      when 'wrap_lock'     then app.cmd_wrap_lock(v_uid, p_args)
      when 'shuffle'       then app.cmd_shuffle(v_uid, p_args)
      when 'shuffle_lock'  then app.cmd_shuffle_lock(v_uid, p_args)
      when 'rate'          then app.cmd_rate(v_uid, p_args)
      when 'set_order'     then app.cmd_set_order(v_uid, p_args)
      when 'lock_list'     then app.cmd_lock_list(v_uid, p_args)
      when 'reveal'        then app.cmd_reveal(v_uid, p_args)
      when 'guess'         then app.cmd_guess(v_uid, p_args)
      when 'open_next'     then app.cmd_open_next(v_uid, p_args)
      when 'my_games'      then app.cmd_my_games(v_uid, p_args)
      when 'email_status'  then app.cmd_email_status(v_uid, p_args)
      when 'hand_role'     then app.cmd_hand_role(v_uid, p_args)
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
