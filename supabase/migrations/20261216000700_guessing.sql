-- Stage 3b: the guessing contest. While tasting, every player may guess which
-- beer each serving number is, from the full list of beers in play. A player
-- can hold each beer on one number only: guessing it on a new number moves it
-- there. Guesses are private until the reveal, which counts the right ones.

create table app.guesses (
  player_id uuid    not null references app.players (id) on delete cascade,
  number    integer not null,
  item_id   uuid    not null references app.items (id) on delete cascade,
  constraint guesses_pkey         primary key (player_id, number),
  constraint guesses_item_unique  unique (player_id, item_id),
  constraint guesses_number_check check (number between 1 and 15)
);

alter table app.guesses enable row level security;

create policy deny_all on app.guesses for all using (false) with check (false);

revoke all on table app.guesses from public, anon, authenticated, service_role;

update app.config set value = to_jsonb(4) where key = 'schema_version';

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

  return jsonb_build_object(
    'game', jsonb_build_object(
      'id',    g.id,
      'code',  case when g.phase in ('lobby', 'wrapping', 'shuffling') then g.code end,
      'title', g.title,
      'mode',  g.mode,
      'phase', g.phase,
      'rev',   g.rev,
      'beers', case when g.phase in ('lobby', 'wrapping') then v_items else v_wrapped end
    ),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
               'seat',     p.seat_no,
               'nickname', p.nickname,
               'host',     p.is_host,
               'role',     case when p.seat_no = g.wrapper_seat then 'wrapper'
                                when p.seat_no = g.shuffler_seat then 'shuffler' end,
               'rated',    (select count(*) from app.ratings as r where r.player_id = p.id),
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

-- A guess for one number: a beer in play, or null to clear it. A beer the
-- player has already put on another number moves here.
create function app.cmd_guess(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o        record;
  v_number integer := app.arg_int(p_args, 'number');
  v_item   uuid    := app.arg_uuid(p_args, 'item');
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'member');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if (o.o_me).locked then
    return app.reply_err('wrong_phase');
  end if;
  if v_number is null or not exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and s.number = v_number)
     or not (p_args ? 'item')
     or (p_args -> 'item' <> 'null'::jsonb
         and (v_item is null or not exists (select 1 from app.items as i
                                             where i.id = v_item and i.game_id = (o.o_game).id and i.wrapped))) then
    return app.reply_err('invalid_input');
  end if;
  if v_item is null then
    delete from app.guesses as q where q.player_id = (o.o_me).id and q.number = v_number;
  else
    delete from app.guesses as q where q.player_id = (o.o_me).id and q.item_id = v_item and q.number <> v_number;
    insert into app.guesses as q (player_id, number, item_id) values ((o.o_me).id, v_number, v_item)
    on conflict (player_id, number) do update set item_id = excluded.item_id;
  end if;
  return app.reply_state((o.o_game).id, p_uid);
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
