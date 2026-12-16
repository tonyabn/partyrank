-- Stage 3: blind mode. The host enters the beers and picks two different
-- players: the innpakker, who wraps the bottles and labels them with letters
-- the server draws, and the stokker, who renumbers the wrapped bottles with
-- serving numbers the server draws. Each knows only half of the mapping, and
-- only while their own step is open. Everyone rates the numbers 1-5, orders
-- equal scores, and the host reveals; app.score then picks the winner.
--
-- Phases: lobby -> wrapping -> shuffling -> tasting -> revealed. Joining is
-- open until tasting starts.

-- Tables -----------------------------------------------------------------------

alter table app.games drop constraint games_phase_check;

update app.games set phase = 'tasting' where phase = 'rating';

alter table app.games
  add constraint games_phase_check
    check (phase in ('lobby', 'wrapping', 'shuffling', 'tasting', 'revealed')),
  add column wrapper_seat    integer,
  add column shuffler_seat   integer,
  add column shuffle_started boolean not null default false,
  add column result          jsonb,
  add constraint games_roles_check check (wrapper_seat is distinct from shuffler_seat or wrapper_seat is null);

alter table app.players
  add column list_order integer[] not null default '{}',
  add column locked     boolean   not null default false;

create table app.items (
  id         uuid        primary key default gen_random_uuid(),
  game_id    uuid        not null references app.games (id) on delete cascade,
  name       text        not null,
  letter     text,
  wrapped    boolean     not null default false,
  created_at timestamptz not null default now(),
  constraint items_name_check    check (char_length(name) between 1 and 60),
  constraint items_letter_check  check (letter ~ '^[A-HJ-NPR]$'),
  constraint items_wrapped_check check (not wrapped or letter is not null),
  constraint items_letter_unique unique (game_id, letter)
);

create index items_game_idx on app.items (game_id);

create table app.slots (
  game_id uuid    not null references app.games (id) on delete cascade,
  number  integer not null,
  item_id uuid    not null references app.items (id) on delete cascade,
  done    boolean not null default false,
  constraint slots_pkey         primary key (game_id, number),
  constraint slots_item_unique  unique (item_id),
  constraint slots_number_check check (number between 1 and 15)
);

create table app.ratings (
  player_id uuid    not null references app.players (id) on delete cascade,
  number    integer not null,
  score     integer not null,
  constraint ratings_pkey         primary key (player_id, number),
  constraint ratings_number_check check (number between 1 and 15),
  constraint ratings_score_check  check (score between 1 and 5)
);

alter table app.items   enable row level security;
alter table app.slots   enable row level security;
alter table app.ratings enable row level security;

create policy deny_all on app.items   for all using (false) with check (false);
create policy deny_all on app.slots   for all using (false) with check (false);
create policy deny_all on app.ratings for all using (false) with check (false);

revoke all on table app.items, app.slots, app.ratings from public, anon, authenticated, service_role;

update app.config set value = to_jsonb(3) where key = 'schema_version';

-- Draws ------------------------------------------------------------------------

-- Letters in the order the innpakker hands them out: no I, O or Q.
create function app.letter_at(p_index integer)
returns text language sql immutable set search_path = '' as $$
  select substr('ABCDEFGHJKLMNPR', p_index, 1)
$$;

-- Gives the innpakker the next bottle: a random beer not yet drawn gets the
-- next letter. Does nothing while a drawn bottle waits for «Gjort».
create function app.wrap_draw(p_game uuid)
returns void language plpgsql volatile set search_path = '' as $$
begin
  if exists (select 1 from app.items as i where i.game_id = p_game and i.letter is not null and not i.wrapped) then
    return;
  end if;
  update app.items as i
     set letter = app.letter_at((select count(*)::integer + 1 from app.items as w where w.game_id = p_game and w.wrapped))
   where i.id = (select d.id from app.items as d
                  where d.game_id = p_game and d.letter is null
                  order by random() limit 1);
end;
$$;

-- Gives the stokker the next serving number: the next number goes on a random
-- wrapped bottle that has none yet. Does nothing while one waits for «Gjort».
create function app.shuffle_draw(p_game uuid)
returns void language plpgsql volatile set search_path = '' as $$
begin
  if exists (select 1 from app.slots as s where s.game_id = p_game and not s.done) then
    return;
  end if;
  insert into app.slots (game_id, number, item_id)
  select p_game,
         (select count(*)::integer + 1 from app.slots as s where s.game_id = p_game),
         i.id
    from app.items as i
   where i.game_id = p_game and i.wrapped
     and not exists (select 1 from app.slots as s where s.item_id = i.id)
   order by random()
   limit 1;
end;
$$;

-- What a member may see, built key by key ------------------------------------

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
      'locked', v_me.locked));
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
      'result', g.result));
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

-- Lobby changes ----------------------------------------------------------------

-- Joining stays open until tasting starts.
create or replace function app.cmd_join_game(p_uid uuid, p_args jsonb)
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
  if v_phase not in ('lobby', 'wrapping', 'shuffling') then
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

-- Removing a player who holds a role also clears the role.
create or replace function app.cmd_remove_player(p_uid uuid, p_args jsonb)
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
  update app.games as g
     set wrapper_seat  = case when g.wrapper_seat  = v_seat then null else g.wrapper_seat end,
         shuffler_seat = case when g.shuffler_seat = v_seat then null else g.shuffler_seat end
   where g.id = v_game;
  perform app.touch(v_game);
  return app.reply_ok(jsonb_build_object('state', app.state_for(v_game, p_uid)));
end;
$$;

-- Shared opening for game commands: the game row (locked), and the caller's
-- player row. Returns a refusal code, or null when the caller may go on.
create function app.open_game(p_game uuid, p_uid uuid, p_phase text, p_need text,
                              out o_game app.games, out o_me app.players, out o_code text)
language plpgsql volatile set search_path = '' as $$
begin
  if p_game is null then
    o_code := 'not_found';
    return;
  end if;
  select * into o_game from app.games as g where g.id = p_game for update;
  select * into o_me from app.players as p where p.game_id = p_game and p.user_id = p_uid;
  if o_game.id is null or o_me.id is null then
    o_code := 'not_found';
  elsif p_need = 'host' and not o_me.is_host then
    o_code := 'forbidden';
  elsif p_need = 'wrapper' and o_me.seat_no is distinct from o_game.wrapper_seat then
    o_code := 'forbidden';
  elsif p_need = 'shuffler' and o_me.seat_no is distinct from o_game.shuffler_seat then
    o_code := 'forbidden';
  elsif o_game.phase <> p_phase then
    o_code := 'wrong_phase';
  end if;
end;
$$;

create function app.reply_state(p_game uuid, p_uid uuid)
returns jsonb language sql volatile set search_path = '' as $$
  select app.reply_ok(jsonb_build_object('state', app.state_for(p_game, p_uid)))
$$;

-- Host: the beer list, replaced whole. Names only.
create function app.cmd_set_beers(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o        record;
  v_names  jsonb := p_args -> 'names';
  v_clean  text[] := '{}';
  v_name   text;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'lobby', 'host');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if jsonb_typeof(v_names) is distinct from 'array' or jsonb_array_length(v_names) > 15 then
    return app.reply_err('invalid_input');
  end if;
  for v_name in select app.clean_text(case when jsonb_typeof(e) = 'string' then e #>> '{}' end, 60)
                  from jsonb_array_elements(v_names) as e loop
    if v_name is null then
      return app.reply_err('invalid_input');
    end if;
    v_clean := v_clean || v_name;
  end loop;
  delete from app.items as i where i.game_id = (o.o_game).id;
  insert into app.items (game_id, name) select (o.o_game).id, n from unnest(v_clean) as n;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- Host: who wraps and who shuffles. Two different players, or nobody yet.
create function app.cmd_set_roles(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o          record;
  v_wrapper  integer := app.arg_int(p_args, 'wrapper');
  v_shuffler integer := app.arg_int(p_args, 'shuffler');
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'lobby', 'host');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if (p_args ? 'wrapper' and p_args -> 'wrapper' <> 'null'::jsonb and v_wrapper is null)
     or (p_args ? 'shuffler' and p_args -> 'shuffler' <> 'null'::jsonb and v_shuffler is null)
     or v_wrapper = v_shuffler
     or (v_wrapper is not null and not exists (select 1 from app.players as p where p.game_id = (o.o_game).id and p.seat_no = v_wrapper))
     or (v_shuffler is not null and not exists (select 1 from app.players as p where p.game_id = (o.o_game).id and p.seat_no = v_shuffler)) then
    return app.reply_err('invalid_input');
  end if;
  update app.games as g set wrapper_seat = v_wrapper, shuffler_seat = v_shuffler where g.id = (o.o_game).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- Host: start. Needs both roles and 3-15 beers; the innpakker gets the first card.
create or replace function app.cmd_start_game(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o       record;
  v_beers integer;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'lobby', 'host');
  if o.o_code = 'wrong_phase' then
    -- Starting again is harmless.
    return app.reply_state((o.o_game).id, p_uid);
  end if;
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  select count(*) into v_beers from app.items as i where i.game_id = (o.o_game).id;
  if (o.o_game).wrapper_seat is null or (o.o_game).shuffler_seat is null or v_beers not between 3 and 15 then
    return app.reply_err('invalid_input');
  end if;
  update app.games as g set phase = 'wrapping', started_at = now() where g.id = (o.o_game).id;
  perform app.wrap_draw((o.o_game).id);
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- Innpakker -------------------------------------------------------------------

-- «Gjort» (step 'done'), «Fant ikke denne flaska» (step 'missing'), or a
-- bottle that was not on the list (step 'add' with a name).
create function app.cmd_wrap(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o         record;
  v_step    text := app.arg_text(p_args, 'step');
  v_current uuid;
  v_name    text;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'wrapping', 'wrapper');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  select i.id into v_current from app.items as i
   where i.game_id = (o.o_game).id and i.letter is not null and not i.wrapped;
  if v_step = 'done' and v_current is not null then
    update app.items as i set wrapped = true where i.id = v_current;
  elsif v_step = 'missing' and v_current is not null then
    delete from app.items as i where i.id = v_current;
  elsif v_step = 'add' then
    v_name := app.clean_text(app.arg_text(p_args, 'name'), 60);
    if v_name is null or (select count(*) from app.items as i where i.game_id = (o.o_game).id) >= 15 then
      return app.reply_err('invalid_input');
    end if;
    insert into app.items (game_id, name) values ((o.o_game).id, v_name);
  else
    return app.reply_err('invalid_input');
  end if;
  perform app.wrap_draw((o.o_game).id);
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- «Lås fasiten»: every beer wrapped (or removed), at least three left.
create function app.cmd_wrap_lock(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o record;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'wrapping', 'wrapper');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if exists (select 1 from app.items as i where i.game_id = (o.o_game).id and not i.wrapped)
     or (select count(*) from app.items as i where i.game_id = (o.o_game).id) < 3 then
    return app.reply_err('invalid_input');
  end if;
  update app.games as g set phase = 'shuffling' where g.id = (o.o_game).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- Stokker ---------------------------------------------------------------------

-- «Stemmer» on the count check (step 'start'), then «Gjort» (step 'done').
create function app.cmd_shuffle(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o      record;
  v_step text := app.arg_text(p_args, 'step');
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'shuffling', 'shuffler');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if v_step = 'start' and not (o.o_game).shuffle_started then
    update app.games as g set shuffle_started = true where g.id = (o.o_game).id;
  elsif v_step = 'done' and (o.o_game).shuffle_started
        and exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and not s.done) then
    update app.slots as s set done = true where s.game_id = (o.o_game).id and not s.done;
  elsif v_step = 'start' then
    return app.reply_state((o.o_game).id, p_uid);
  else
    return app.reply_err('invalid_input');
  end if;
  perform app.shuffle_draw((o.o_game).id);
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- «Lås»: every wrapped bottle has its number. Tasting starts.
create function app.cmd_shuffle_lock(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o record;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'shuffling', 'shuffler');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if not (o.o_game).shuffle_started
     or exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and not s.done)
     or (select count(*) from app.slots as s where s.game_id = (o.o_game).id)
        <> (select count(*) from app.items as i where i.game_id = (o.o_game).id and i.wrapped) then
    return app.reply_err('invalid_input');
  end if;
  update app.games as g set phase = 'tasting' where g.id = (o.o_game).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- Tasting ---------------------------------------------------------------------

-- A score 1-5 for one number, or null to clear it.
create function app.cmd_rate(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o        record;
  v_number integer := app.arg_int(p_args, 'number');
  v_score  integer := app.arg_int(p_args, 'score');
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'member');
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  if (o.o_me).locked then
    return app.reply_err('wrong_phase');
  end if;
  if v_number is null or not exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and s.number = v_number)
     or not (p_args ? 'score')
     or (p_args -> 'score' <> 'null'::jsonb and (v_score is null or v_score not between 1 and 5)) then
    return app.reply_err('invalid_input');
  end if;
  if v_score is null then
    delete from app.ratings as r where r.player_id = (o.o_me).id and r.number = v_number;
  else
    insert into app.ratings as r (player_id, number, score) values ((o.o_me).id, v_number, v_score)
    on conflict (player_id, number) do update set score = excluded.score;
  end if;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- The player's own list, best first. Only the order between equal scores
-- matters; it becomes the tie keys at the reveal.
create function app.cmd_set_order(p_uid uuid, p_args jsonb)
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
                 where not exists (select 1 from app.slots as s where s.game_id = (o.o_game).id and s.number = n)) then
    return app.reply_err('invalid_input');
  end if;
  update app.players as p set list_order = v_order where p.id = (o.o_me).id;
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- «Lås inn lista mi» (locked true) or «Lås opp» (locked false).
create function app.cmd_lock_list(p_uid uuid, p_args jsonb)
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
  update app.players as p set locked = (p_args ->> 'locked')::boolean where p.id = (o.o_me).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;

-- Host: the reveal. The winner rule runs once, and its result is kept.
create function app.cmd_reveal(p_uid uuid, p_args jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  o        record;
  v_game   uuid;
  v_input  jsonb;
begin
  o := app.open_game(app.arg_uuid(p_args, 'game'), p_uid, 'tasting', 'host');
  if o.o_code = 'wrong_phase' and (o.o_game).phase = 'revealed' then
    return app.reply_state((o.o_game).id, p_uid);
  end if;
  if o.o_code is not null then
    return app.reply_err(o.o_code);
  end if;
  v_game := (o.o_game).id;
  select jsonb_build_object(
           'items', (select jsonb_agg(s.number order by s.number) from app.slots as s where s.game_id = v_game),
           'withdrawn', '[]'::jsonb,
           'players', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'name', p.seat_no::text,
                      'scores', (select jsonb_agg(r.score order by s.number)
                                   from app.slots as s
                                   left join app.ratings as r on r.player_id = p.id and r.number = s.number
                                  where s.game_id = v_game),
                      'tieKeys', (select jsonb_agg(case when r.score is null then null
                                                        else coalesce(array_position(p.list_order, s.number), 100 + s.number) end
                                                   order by s.number)
                                    from app.slots as s
                                    left join app.ratings as r on r.player_id = p.id and r.number = s.number
                                   where s.game_id = v_game)
                    ) order by p.seat_no)
               from app.players as p where p.game_id = v_game), '[]'::jsonb))
    into v_input;
  update app.games as g set phase = 'revealed', result = app.score(v_input) where g.id = v_game;
  perform app.touch(v_game);
  return app.reply_state(v_game, p_uid);
end;
$$;

-- The dispatcher -------------------------------------------------------------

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
