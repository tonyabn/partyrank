-- Stage 3c: ranking instead of scores. The host pours the drinks one at a
-- time («Skjenk neste»); each player places every poured drink in their own
-- ranking, best first, with no shared places. At the reveal each ranking gives
-- n points for first place down to 1 for last, the sums make the group's list,
-- and the player whose ranking is closest to it wins. Every drink also needs a
-- guess before the list can be locked.

alter table app.games add column opened integer not null default 0;

alter table app.games add constraint games_opened_check check (opened between 0 and 15);

update app.config set value = to_jsonb(5) where key = 'schema_version';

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

create or replace function app.cmd_guess(p_uid uuid, p_args jsonb)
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
  if v_number is null or v_number > (o.o_game).opened or not exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and s.number = v_number)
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

-- Host: pour the next drink. Everyone can then place it and guess it.
create function app.cmd_open_next(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o record;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'host');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if (o.o_game).opened >= (select count(*) from app.slots as s where s.game_id = (o.o_game).id) then
    return app.reply_err('invalid_input');
  end if;
  update app.games as g set opened = g.opened + 1 where g.id = (o.o_game).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- The player's ranking, best first: poured drinks only, each at most once.
-- Drinks not in it are waiting to be placed.
create or replace function app.cmd_set_order(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o       record;
  v_order integer[];
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'member');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if (o.o_me).locked then
    return app.reply_err('wrong_phase');
  end if;
  if jsonb_typeof(p_args -> 'order') is distinct from 'array'
     or jsonb_array_length(p_args -> 'order') > 15
     or exists (select 1 from jsonb_array_elements(p_args -> 'order') as e
                 where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^[0-9]{1,2}$') then
    return app.reply_err('invalid_input');
  end if;
  select array_agg((e #>> '{}')::integer order by ord) into v_order
    from jsonb_array_elements(p_args -> 'order') with ordinality as x(e, ord);
  v_order := coalesce(v_order, '{}');
  if (select count(distinct n) from unnest(v_order) as n) <> cardinality(v_order)
     or exists (select 1 from unnest(v_order) as n
                 where n > (o.o_game).opened
                    or not exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and s.number = n)) then
    return app.reply_err('invalid_input');
  end if;
  update app.players as p set list_order = v_order where p.id = (o.o_me).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- «Lås inn lista mi»: only with every drink placed and guessed.
create or replace function app.cmd_lock_list(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o record;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'member');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if jsonb_typeof(p_args -> 'locked') is distinct from 'boolean' then
    return app.reply_err('invalid_input');
  end if;
  if (p_args ->> 'locked')::boolean and (
       cardinality((o.o_me).list_order) <> (select count(*) from app.slots as s where s.game_id = (o.o_game).id)
       or exists (select 1 from app.slots as s
                   where s.game_id = (o.o_game).id
                     and not exists (select 1 from app.guesses as q where q.player_id = (o.o_me).id and q.number = s.number))) then
    return app.reply_err('invalid_input');
  end if;
  update app.players as p set locked = (p_args ->> 'locked')::boolean where p.id = (o.o_me).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- The winner rule for rankings. Players with a complete ranking take part.
-- Place k of n gives n - k + 1 points; the sums give the group's list, and
-- drinks with equal sums share the average of the places they cover. A
-- player's bompoeng is the sum over all drinks of |own place - group place|.
-- Fewer bompoeng wins; when level, the smaller miss at the group's first
-- drink, then its second, and so on ('toppen'); still level is a shared place.
-- With fewer than three players there is the list but no ranking of players.
create function app.score_ranking(p_game uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_n      integer;
  v_e      integer;
  v_result jsonb;
begin
  select count(*) into v_n from app.slots as s where s.game_id = p_game;
  select count(*) into v_e from app.players as p
   where p.game_id = p_game and v_n > 0 and cardinality(p.list_order) = v_n;

  with comp as (
    select p.seat_no, p.list_order from app.players as p
     where p.game_id = p_game and v_e > 0 and cardinality(p.list_order) = v_n
  ), items as (
    select s.number,
           coalesce(sum(v_n - array_position(c.list_order, s.number) + 1), 0) as points
      from app.slots as s left join comp as c on true
     where s.game_id = p_game and v_e > 0
     group by s.number
  ), placed as (
    select i.number, i.points,
           1 + (select count(*) from items as j where j.points > i.points)
             + ((select count(*) from items as j where j.points = i.points) - 1) / 2.0 as gplace,
           row_number() over (order by i.points desc, i.number) as rk
      from items as i
  ), misses as (
    select c.seat_no,
           sum(abs(array_position(c.list_order, x.number) - x.gplace)) as bom,
           array_agg(abs(array_position(c.list_order, x.number) - x.gplace) order by x.rk) as miss
      from comp as c cross join placed as x
     group by c.seat_no
  ), ranked as (
    select m.seat_no, m.bom, rank() over (order by m.bom, m.miss) as place,
           rank() over (order by m.bom) as bom_place
      from misses as m
  )
  select jsonb_build_object(
           'n', v_n,
           'itemsInPlay', coalesce((select jsonb_agg(x.number order by x.number) from placed as x), '[]'::jsonb),
           'groupPlace', coalesce((select jsonb_agg(trim_scale(x.gplace) order by x.number) from placed as x), '[]'::jsonb),
           'points', coalesce((select jsonb_agg(x.points order by x.number) from placed as x), '[]'::jsonb),
           'readingOrder', coalesce((select jsonb_agg(x.number order by x.rk) from placed as x), '[]'::jsonb),
           'inCompetition', coalesce((select jsonb_agg(c.seat_no::text order by c.seat_no) from comp as c), '[]'::jsonb),
           'outside', coalesce((select jsonb_agg(p.seat_no::text order by p.seat_no) from app.players as p
                                 where p.game_id = p_game and not exists (select 1 from comp as c where c.seat_no = p.seat_no)), '[]'::jsonb),
           'bompoeng', coalesce((select jsonb_object_agg(r.seat_no::text, trim_scale(r.bom)) from ranked as r), '{}'::jsonb),
           'standings', case when v_e >= 3 then
                          (select jsonb_agg(jsonb_build_object('player', r.seat_no::text, 'place', r.place, 'bompoeng', trim_scale(r.bom))
                                            order by r.place, r.seat_no)
                             from ranked as r) end,
           'winners', case when v_e >= 3 then
                        (select jsonb_agg(r.seat_no::text order by r.seat_no) from ranked as r where r.place = 1)
                      else '[]'::jsonb end,
           'decidedBy', case
                          when v_e < 3 then 'ingen vinner'
                          when (select count(*) from ranked as r where r.place = 1) > 1 then 'delt'
                          when (select count(*) from ranked as r where r.bom_place = 1) > 1 then 'toppen'
                          else 'bom' end,
           'maxBompoeng', v_n * v_n / 2)
    into v_result;
  return v_result;
end;
$$;

-- Host: the reveal. The winner rule runs once, and its result is kept.
create or replace function app.cmd_reveal(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o record;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'host');
  if o.o_code = 'wrong_phase' and (o.o_game).phase = 'revealed' then
    return app.reply_state((o.o_game).id, p_uid);
  end if;
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  update app.games as g set phase = 'revealed', result = app.score_ranking((o.o_game).id) where g.id = (o.o_game).id;
  perform app.touch((o.o_game).id);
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
      when 'open_next'     then app.cmd_open_next(v_uid, p_args)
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
