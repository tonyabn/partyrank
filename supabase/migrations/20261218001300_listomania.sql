-- Stage 3g: the winner is the player whose ranking is most like the group's,
-- measured as a percentage (the owner's "listomania" rule). A miss near the
-- top or the bottom of the list costs more than one in the middle: places sit
-- on a curve, 0 3 5 6 7 8 9 10 11 12 14 17 for twelve drinks, and a miss costs
-- 1 - (1 - (distance / 17) ^ 1.5) ^ 3, between 0 and 1. The likeness is 100
-- times one minus the average cost. With another number of drinks the same
-- curve is stretched to fit, so twelve drinks give exactly the original rule.
-- Drinks that share a group place count as a hit anywhere in the places they
-- share. Highest likeness wins; level (to one decimal) goes to the smaller
-- miss at the top of the group's list, as before. The bompoeng stay in the
-- result so that games revealed earlier still read the same.

update app.config set value = to_jsonb(9) where key = 'schema_version';

-- Where place k of n sits on the curve, from 0 to 17.
create function app.likeness_coord(p_k numeric, p_n integer)
returns double precision language plpgsql immutable set search_path = '' as $$
declare
  v_curve constant double precision[] := array[0, 3, 5, 6, 7, 8, 9, 10, 11, 12, 14, 17];
  v_at    double precision;
  v_low   integer;
begin
  if p_n <= 1 then
    return 0;
  end if;
  v_at := (p_k - 1)::double precision * 11 / (p_n - 1);
  v_low := least(floor(v_at)::integer, 10);
  return v_curve[v_low + 1] + (v_at - v_low) * (v_curve[v_low + 2] - v_curve[v_low + 1]);
end;
$$;

-- The cost, 0 to 1, of putting a drink at p_place when the group has it
-- somewhere in p_low .. p_high (one place unless drinks share it).
create function app.likeness_cost(p_place integer, p_low integer, p_high integer, p_n integer)
returns double precision language plpgsql immutable set search_path = '' as $$
declare
  v_distance double precision;
begin
  if p_place between p_low and p_high then
    return 0;
  end if;
  v_distance := least(abs(app.likeness_coord(p_place, p_n) - app.likeness_coord(p_low, p_n)),
                      abs(app.likeness_coord(p_place, p_n) - app.likeness_coord(p_high, p_n)));
  return 1 - power(1 - power(v_distance / 17, 1.5), 3);
end;
$$;

create or replace function app.score_ranking(p_game uuid)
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
           1 + (select count(*) from items as j where j.points > i.points) as glow,
           (select count(*) from items as j where j.points >= i.points) as ghigh,
           row_number() over (order by i.points desc, i.number) as rk
      from items as i
  ), misses as (
    select c.seat_no,
           sum(abs(array_position(c.list_order, x.number) - x.gplace)) as bom,
           round((100 * (1 - avg(app.likeness_cost(array_position(c.list_order, x.number),
                                                     x.glow::integer, x.ghigh::integer, v_n))))::numeric, 1) as likhet,
           array_agg(abs(array_position(c.list_order, x.number) - x.gplace) order by x.rk) as miss
      from comp as c cross join placed as x
     group by c.seat_no
  ), ranked as (
    select m.seat_no, m.bom, m.likhet, rank() over (order by m.likhet desc, m.miss) as place,
           rank() over (order by m.likhet desc) as main_place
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
           'likhet', coalesce((select jsonb_object_agg(r.seat_no::text, r.likhet) from ranked as r), '{}'::jsonb),
           'standings', case when v_e >= 3 then
                          (select jsonb_agg(jsonb_build_object('player', r.seat_no::text, 'place', r.place,
                                                               'bompoeng', trim_scale(r.bom), 'likhet', r.likhet)
                                            order by r.place, r.seat_no)
                             from ranked as r) end,
           'winners', case when v_e >= 3 then
                        (select jsonb_agg(r.seat_no::text order by r.seat_no) from ranked as r where r.place = 1)
                      else '[]'::jsonb end,
           'decidedBy', case
                          when v_e < 3 then 'ingen vinner'
                          when (select count(*) from ranked as r where r.place = 1) > 1 then 'delt'
                          when (select count(*) from ranked as r where r.main_place = 1) > 1 then 'toppen'
                          else 'likhet' end,
           'maxBompoeng', v_n * v_n / 2)
    into v_result;
  return v_result;
end;
$$;
