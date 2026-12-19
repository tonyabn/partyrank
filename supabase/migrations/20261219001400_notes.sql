-- Stage 3h: private tasting notes. Each player may keep a short note (up to
-- 300 characters, line breaks allowed) for each poured drink, while tasting
-- and after the reveal. A note is shown only to the player who wrote it, never
-- to the host or anyone else, not even after the reveal. Writing a note does
-- not poke the other players, so nobody can tell when someone writes.

create table app.notes (
  player_id uuid    not null references app.players (id) on delete cascade,
  number    integer not null,
  body      text    not null,
  constraint notes_pkey         primary key (player_id, number),
  constraint notes_number_check check (number between 1 and 15),
  constraint notes_body_check   check (char_length(body) between 1 and 300)
);

alter table app.notes enable row level security;

create policy deny_all on app.notes for all using (false) with check (false);

revoke all on table app.notes from public, anon, authenticated, service_role;

update app.config set value = to_jsonb(10) where key = 'schema_version';

-- Note text: line breaks kept (at most one empty line in a row), other
-- spacing collapsed, no control or direction-override characters. Returns ''
-- for an empty note and null for one that is not allowed.
create function app.clean_note(p_text text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text;
begin
  if p_text is null or octet_length(p_text) > 1600 then
    return null;
  end if;
  v := normalize(p_text, NFKC);
  v := replace(replace(v, E'\r\n', E'\n'), E'\r', E'\n');
  v := regexp_replace(v, E'[\t\v\f ]+', ' ', 'g');
  v := regexp_replace(v, E' *\n *', E'\n', 'g');
  v := regexp_replace(v, E'\n{3,}', E'\n\n', 'g');
  v := btrim(v, E' \n');
  if char_length(v) > 300
     or regexp_replace(v, E'\n', '', 'g') ~ '[[:cntrl:]]'
     or v ~ E'[\u200E\u200F\u202A-\u202E\u2066-\u2069]' then
    return null;
  end if;
  return v;
end;
$$;

-- A player's note for one drink; an empty text removes it.
create function app.cmd_note(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o        record;
  v_number integer := app.arg_int(p_args, 'number');
  v_text   text    := app.clean_note(app.arg_text(p_args, 'text'));
  v_max    integer;
begin
  -- No phase here: notes are allowed while tasting and after the reveal.
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, null, null);
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if (o.o_game).phase not in ('tasting', 'revealed') then
    return app.reply_err('wrong_phase');
  end if;
  v_max := case when (o.o_game).phase = 'tasting' then (o.o_game).opened
                else (select count(*) from app.slots as s where s.game_id = (o.o_game).id) end;
  if v_number is null or v_number < 1 or v_number > v_max or v_text is null then
    return app.reply_err('invalid_input');
  end if;
  if v_text = '' then
    delete from app.notes as n where n.player_id = (o.o_me).id and n.number = v_number;
  else
    insert into app.notes as n (player_id, number, body) values ((o.o_me).id, v_number, v_text)
    on conflict (player_id, number) do update set body = excluded.body;
  end if;
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

create or replace function app.state_for(p_game uuid, p_uid uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  g          app.games;
  v_me       app.players;
  v_role     text;
  v_items    integer;
  v_wrapped  integer;
  v_slots    integer;
  v_done     integer;
  v_extra    jsonb := '{}'::jsonb;
begin
  select * into g from app.games as x where x.id = p_game;
  if not found then
    return null;
  end if;
  select * into v_me from app.players as p where p.game_id = p_game and p.user_id = p_uid;
  v_role := case
    when v_me.seat_no is null then null
    when v_me.seat_no = g.wrapper_seat then 'wrapper'
    when v_me.seat_no = g.shuffler_seat then 'shuffler'
  end;
  select count(*), count(*) filter (where i.wrapped) into v_items, v_wrapped
    from app.items as i where i.game_id = p_game;
  select count(*), count(*) filter (where s.done) into v_slots, v_done
    from app.slots as s where s.game_id = p_game;

  -- The host sees the names (never letters or numbers) until the reveal.
  if v_me.is_host and g.phase <> 'revealed' then
    v_extra := v_extra || jsonb_build_object('beers', coalesce((
      select jsonb_agg(i.name order by lower(i.name), i.name)
        from app.items as i where i.game_id = p_game), '[]'::jsonb));
  end if;

  -- Everyone sees how far the hidden steps have come, as counts only.
  if g.phase = 'wrapping' then
    v_extra := v_extra || jsonb_build_object('progress', jsonb_build_object('done', v_wrapped, 'total', v_items));
  elsif g.phase = 'shuffling' then
    v_extra := v_extra || jsonb_build_object('progress', jsonb_build_object('done', v_done, 'total', v_wrapped));
  end if;

  -- The innpakker's cards: beer -> letter, only while wrapping.
  if v_role = 'wrapper' and g.phase = 'wrapping' then
    v_extra := v_extra || jsonb_build_object('wrap', jsonb_build_object(
      'current', (select jsonb_build_object('letter', i.letter, 'name', i.name)
                    from app.items as i
                   where i.game_id = p_game and i.letter is not null and not i.wrapped),
      'left', (select count(*) from app.items as i where i.game_id = p_game and i.letter is null),
      'wrapped', coalesce((select jsonb_agg(jsonb_build_object('letter', i.letter, 'name', i.name) order by i.letter)
                             from app.items as i where i.game_id = p_game and i.wrapped), '[]'::jsonb)));
  end if;

  -- The stokker's cards: letter -> number, only while shuffling.
  if v_role = 'shuffler' and g.phase = 'shuffling' then
    v_extra := v_extra || jsonb_build_object('shuffle', jsonb_build_object(
      'started', g.shuffle_started,
      'letters', coalesce((select jsonb_agg(i.letter order by i.letter)
                             from app.items as i where i.game_id = p_game and i.wrapped), '[]'::jsonb),
      'current', (select jsonb_build_object('number', s.number, 'letter', i.letter)
                    from app.slots as s join app.items as i on i.id = s.item_id
                   where s.game_id = p_game and not s.done),
      'pairs', coalesce((select jsonb_agg(jsonb_build_object('number', s.number, 'letter', i.letter) order by s.number)
                           from app.slots as s join app.items as i on i.id = s.item_id
                          where s.game_id = p_game and s.done), '[]'::jsonb)));
  end if;

  -- A player's own scores and order while tasting.
  if g.phase = 'tasting' and v_me.id is not null then
    v_extra := v_extra || jsonb_build_object('mine', jsonb_build_object(
      'scores', coalesce((select jsonb_agg(jsonb_build_object('number', r.number, 'score', r.score) order by r.number)
                            from app.ratings as r where r.player_id = v_me.id), '[]'::jsonb),
      'order', to_jsonb(v_me.list_order),
      'locked', v_me.locked,
      'guesses', coalesce((select jsonb_agg(jsonb_build_object('number', q.number, 'item', q.item_id) order by q.number)
                             from app.guesses as q where q.player_id = v_me.id), '[]'::jsonb)));
    -- Every beer in play, by name only, for the guessing contest. The ids
    -- are random and nothing else ties them to a serving number.
    v_extra := v_extra || jsonb_build_object('options', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name) order by lower(i.name), i.name)
        from app.items as i where i.game_id = p_game and i.wrapped), '[]'::jsonb));
  end if;

  -- After the reveal everything is open.
  if g.phase = 'revealed' then
    v_extra := v_extra || jsonb_build_object('reveal', jsonb_build_object(
      'beers', coalesce((select jsonb_agg(jsonb_build_object('number', s.number, 'name', i.name, 'letter', i.letter) order by s.number)
                           from app.slots as s join app.items as i on i.id = s.item_id
                          where s.game_id = p_game), '[]'::jsonb),
      'scores', coalesce((select jsonb_agg(jsonb_build_object(
                                   'seat', p.seat_no,
                                   'scores', (select coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'score', r.score) order by r.number), '[]'::jsonb)
                                                from app.ratings as r where r.player_id = p.id)) order by p.seat_no)
                            from app.players as p where p.game_id = p_game), '[]'::jsonb),
      'result', g.result,
      'orders', coalesce((select jsonb_agg(jsonb_build_object('seat', p.seat_no, 'order', to_jsonb(p.list_order)) order by p.seat_no)
                            from app.players as p where p.game_id = p_game), '[]'::jsonb),
      'guesses', coalesce((select jsonb_agg(jsonb_build_object(
                   'seat', p.seat_no,
                   'correct', (select count(*) from app.guesses as q
                                 join app.slots as s on s.game_id = p_game and s.number = q.number and s.item_id = q.item_id
                                where q.player_id = p.id),
                   'guesses', (select coalesce(jsonb_agg(jsonb_build_object(
                                        'number', q.number, 'name', i.name, 'correct', s.item_id = q.item_id) order by q.number), '[]'::jsonb)
                                 from app.guesses as q
                                 join app.items as i on i.id = q.item_id
                                 left join app.slots as s on s.game_id = p_game and s.number = q.number
                                where q.player_id = p.id)) order by p.seat_no)
                   from app.players as p where p.game_id = p_game), '[]'::jsonb)));
  end if;

  -- A player's own tasting notes: only ever to that player, while tasting and after.
  if v_me.id is not null and g.phase in ('tasting', 'revealed') then
    v_extra := v_extra || jsonb_build_object('notes', coalesce((
      select jsonb_agg(jsonb_build_object('number', n.number, 'text', n.body) order by n.number)
        from app.notes as n where n.player_id = v_me.id), '[]'::jsonb));
  end if;

  return jsonb_build_object(
    'game', jsonb_build_object(
      'id',    g.id,
      'code',  case when g.phase in ('lobby', 'wrapping', 'shuffling') then g.code end,
      'title', g.title,
      'mode',  g.mode,
      'phase', g.phase,
      'rev',   g.rev,
      'opened', g.opened,
      'beers', case when g.phase in ('lobby', 'wrapping') then v_items else v_wrapped end
    ),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
               'seat',     p.seat_no,
               'nickname', p.nickname,
               'host',     p.is_host,
               'role',     case when p.seat_no = g.wrapper_seat then 'wrapper'
                                when p.seat_no = g.shuffler_seat then 'shuffler' end,
               -- How many drinks the player has placed in their ranking (a count only).
               'rated',    cardinality(p.list_order),
               'locked',   p.locked
             ) order by p.seat_no)
      from app.players as p
      where p.game_id = g.id
    ), '[]'::jsonb),
    'me', case when v_me.id is null then null
               else jsonb_build_object('seat', v_me.seat_no, 'host', v_me.is_host, 'role', v_role) end
  ) || v_extra;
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
      when 'note'          then app.cmd_note(v_uid, p_args)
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
