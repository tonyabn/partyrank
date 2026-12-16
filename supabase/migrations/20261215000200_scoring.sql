-- The winner rule.
--
-- Every player scores the same items (whole numbers, higher is better) and may
-- skip a few. app.score turns the scores into the group's combined list, each
-- player's distance from it, and the winner. It draws nothing at random and
-- never rounds: places can end in .5, so it keeps them doubled, and it compares
-- means by cross-multiplying and correlations by their sign and square.
--
-- 1. Items in play: not withdrawn, and scored by at least one player. n is
--    their number. No items in play or no players: no list and no winner.
-- 2. Own list: a player's scored items, higher score first, equal scores by
--    the player's tie key (lower first; then the lower item number, which is
--    reached only if two keys are equal). With m items scored and k skipped,
--    the first floor(m/2) scored items get places 1, 2, ..., the k skipped
--    items share the next k places, and the rest of the scored items follow.
-- 3. A player who skipped more than floor(n/5) items is outside: no place,
--    and none of their scores is used after step 1 (they still count when
--    deciding which items are in play). Nobody left: no list, no winner.
-- 4. The group's list, over the players left in the competition: lower mean
--    own place first; items none of them scored come last. Level items: higher
--    mean score first. Still level: inside each such group every item duels
--    every other (it wins if more of the players who scored both put it ahead),
--    and more wins minus losses goes first; this is done once, not repeated.
--    Items still level share the average of the places they cover.
-- 5. Bompoeng: the sum over all items of |own place - group place|.
-- 6. Ranking: fewer bompoeng; then 'toppen', the smaller miss at the group's
--    first place, then its second, and so on (a shared place is one stop,
--    and the miss there is the sum of the player's misses on its items);
--    then 'karakterer', the higher correlation between the player's scores
--    and the other players' mean scores, over the items the player and at
--    least one other player in the competition scored. Level on all three:
--    shared place.
-- 7. With three or more players in the competition, everyone on place 1 wins
--    and the result names what decided it (bom, toppen, karakterer, or delt
--    for a shared win). With fewer: the list and the bompoeng, no winner.

-- Input:  {"items": [item number, ...], "withdrawn": [item number, ...],
--          "players": [{"name": text, "scores": [...], "tieKeys": [...]}, ...]}
-- scores and tieKeys hold one entry per item, aligned with items. A score is
-- null (not scored) or a whole number from 1 to 10. A tie key is any number,
-- compared exactly, lower first; it may be null where the score is null. Keys
-- are numbers because JSON text has no order of its own (jsonb orders strings
-- by the database's collation): keys stored as another type, such as uuid, are
-- passed as numbers in the same order, for example their rank among the
-- player's keys. Names are opaque keys.
-- Output: n, itemsInPlay (input order), inCompetition and outside (input
-- order), ownPlaces and bompoeng (per player in the competition), votes,
-- placeSum, scoreSum and groupPlace (aligned with itemsInPlay), readingOrder,
-- maxBompoeng, standings (by place, then input order), winners and decidedBy.
-- Input of any other shape raises invalid_parameter_value; nothing is returned.
-- The work grows with the square of the number of players and of items. The
-- rule sets no upper size; a cap belongs where a game is created.
create function app.score(p_game jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- The input, by input position.
  v_items          jsonb;
  v_withdrawn      jsonb;
  v_players        jsonb;
  v_player         jsonb;
  v_value          jsonb;
  v_field          text;
  v_number         numeric;
  v_found          int;
  v_len            int;        -- number of items in the input
  v_np             int;        -- number of players
  v_item_no        int[];      -- item number at each input position
  v_is_withdrawn   boolean[];  -- withdrawn, at each input position
  v_is_scored      boolean[];  -- scored by some player, at each input position
  v_name           text[];     -- player names, in input order
  v_score_in       int[];      -- [player][input position]: score, or null
  v_key_in         numeric[];  -- [player][input position]: tie key

  -- Items in play, i = 1 .. v_n in input order.
  v_n              int;
  v_pos            int[];      -- input position of item i
  v_no             int[];      -- item number of item i

  -- Own lists.
  v_x              int[];      -- [player][item]: score, or null
  v_key            numeric[];  -- [player][item]: tie key
  v_own2           int[];      -- [player][item]: own place, doubled
  v_order          int[];      -- one player's scored items, best first
  v_m              int;        -- items the player scored
  v_k              int;        -- items the player skipped
  v_t              int;        -- floor(m / 2)
  v_inside         boolean[];  -- [player]: in the competition
  v_e              int;        -- players in the competition

  -- The group's list.
  v_votes          int[];      -- [item]: c, players in the competition who scored it
  v_place_sum      bigint[];   -- [item]: R, the sum of their own places
  v_score_sum      bigint[];   -- [item]: S, the sum of their scores
  v_rel            int[];      -- [a][b]: after 4.1 and 4.2, -1 a ahead, 1 b ahead, 0 level
  v_diff           bigint;
  v_duel           int;
  v_duel_points    int[];      -- [item]
  v_ahead          int;
  v_level          int;
  v_gp2            int[];      -- [item]: group place, doubled
  v_reading        int[];

  -- Standings.
  v_bom            bigint[];   -- [player]: bompoeng
  v_sum            bigint;
  v_stops          int[];      -- the distinct group places, doubled, best first
  v_stop           int;
  v_miss2          int[];      -- [player][stop]: miss at that stop, doubled
  v_q              int;
  v_d              numeric;
  v_xi             numeric;
  v_yi             numeric;
  v_sx             numeric;
  v_sy             numeric;
  v_sxx            numeric;
  v_syy            numeric;
  v_sxy            numeric;
  v_var_x          numeric;
  v_var_y          numeric;
  v_corr           numeric;
  v_corr_num       numeric[];  -- [player]: sign(N) * N^2
  v_corr_den       numeric[];  -- [player]: V
  v_vs             int[];      -- [a][b]: first test that separates a and b, negative when a is ahead
  v_place          int[];      -- [player]
  v_winner         int;
  v_next           int;

  -- The result, piece by piece. Until a list exists it is the "no list" result.
  r_in_competition text[];
  r_outside        text[];
  r_own_places     jsonb;
  r_votes          jsonb;
  r_place_sum      jsonb;
  r_score_sum      jsonb;
  r_group_place    jsonb;
  r_reading_order  jsonb;
  r_bompoeng       jsonb;
  r_standings      jsonb;
  r_winners        text[];
  r_decided_by     text;
begin
  ---------------------------------------------------------------------------
  -- Check the shape of the input before computing anything.
  ---------------------------------------------------------------------------
  if jsonb_typeof(p_game) is distinct from 'object' then
    raise exception 'game must be a JSON object' using errcode = 'invalid_parameter_value';
  end if;
  if not (p_game ?& array['items', 'withdrawn', 'players'])
     or exists (
       select from jsonb_object_keys(p_game) as g(key)
       where g.key not in ('items', 'withdrawn', 'players')
     ) then
    raise exception 'game must have exactly the keys items, withdrawn and players'
      using errcode = 'invalid_parameter_value';
  end if;

  -- Items: distinct whole numbers from 1 to 2147483647.
  v_items := p_game -> 'items';
  if jsonb_typeof(v_items) <> 'array' then
    raise exception 'items must be an array' using errcode = 'invalid_parameter_value';
  end if;
  v_len := jsonb_array_length(v_items);
  v_item_no := array_fill(null::int, array[v_len]);
  for v_col in 1 .. v_len loop
    v_value := v_items -> (v_col - 1);
    if jsonb_typeof(v_value) <> 'number' then
      raise exception 'items[%] must be a whole number from 1 to 2147483647', v_col - 1
        using errcode = 'invalid_parameter_value';
    end if;
    v_number := v_value::numeric;
    if v_number <> trunc(v_number) or v_number < 1 or v_number > 2147483647 then
      raise exception 'items[%] must be a whole number from 1 to 2147483647', v_col - 1
        using errcode = 'invalid_parameter_value';
    end if;
    v_item_no[v_col] := v_number::int;
  end loop;
  if (select count(distinct u.no) from unnest(v_item_no) as u(no)) <> v_len then
    raise exception 'items must not repeat an item number' using errcode = 'invalid_parameter_value';
  end if;

  -- Withdrawn: numbers of items, each at most once.
  v_withdrawn := p_game -> 'withdrawn';
  if jsonb_typeof(v_withdrawn) <> 'array' then
    raise exception 'withdrawn must be an array' using errcode = 'invalid_parameter_value';
  end if;
  v_is_withdrawn := array_fill(false, array[v_len]);
  for v_j in 1 .. jsonb_array_length(v_withdrawn) loop
    v_value := v_withdrawn -> (v_j - 1);
    v_found := null;
    if jsonb_typeof(v_value) = 'number' then
      select u.col into v_found
      from unnest(v_item_no) with ordinality as u(no, col)
      where u.no = v_value::numeric;
    end if;
    if v_found is null then
      raise exception 'withdrawn[%] must be the number of an item', v_j - 1
        using errcode = 'invalid_parameter_value';
    end if;
    if v_is_withdrawn[v_found] then
      raise exception 'withdrawn must not repeat an item number' using errcode = 'invalid_parameter_value';
    end if;
    v_is_withdrawn[v_found] := true;
  end loop;

  -- Players: objects with a name, and scores and tie keys aligned with items.
  v_players := p_game -> 'players';
  if jsonb_typeof(v_players) <> 'array' then
    raise exception 'players must be an array' using errcode = 'invalid_parameter_value';
  end if;
  v_np := jsonb_array_length(v_players);
  v_name := array_fill(null::text, array[v_np]);
  v_score_in := array_fill(null::int, array[v_np, v_len]);
  v_key_in := array_fill(null::numeric, array[v_np, v_len]);
  v_is_scored := array_fill(false, array[v_len]);
  for v_p in 1 .. v_np loop
    v_player := v_players -> (v_p - 1);
    if jsonb_typeof(v_player) <> 'object' then
      raise exception 'players[%] must be a JSON object', v_p - 1
        using errcode = 'invalid_parameter_value';
    end if;
    if not (v_player ?& array['name', 'scores', 'tieKeys'])
       or exists (
         select from jsonb_object_keys(v_player) as g(key)
         where g.key not in ('name', 'scores', 'tieKeys')
       ) then
      raise exception 'players[%] must have exactly the keys name, scores and tieKeys', v_p - 1
        using errcode = 'invalid_parameter_value';
    end if;
    if jsonb_typeof(v_player -> 'name') <> 'string' then
      raise exception 'players[%].name must be a string', v_p - 1
        using errcode = 'invalid_parameter_value';
    end if;
    v_name[v_p] := v_player ->> 'name';
    foreach v_field in array array['scores', 'tieKeys'] loop
      if jsonb_typeof(v_player -> v_field) <> 'array' then
        raise exception 'players[%].% must be an array', v_p - 1, v_field
          using errcode = 'invalid_parameter_value';
      end if;
      if jsonb_array_length(v_player -> v_field) <> v_len then
        raise exception 'players[%].% must have one entry per item', v_p - 1, v_field
          using errcode = 'invalid_parameter_value';
      end if;
    end loop;
    for v_col in 1 .. v_len loop
      v_value := v_player -> 'scores' -> (v_col - 1);
      if jsonb_typeof(v_value) = 'number' then
        v_number := v_value::numeric;
        if v_number <> trunc(v_number) or v_number < 1 or v_number > 10 then
          raise exception 'players[%].scores[%] must be null or a whole number from 1 to 10', v_p - 1, v_col - 1
            using errcode = 'invalid_parameter_value';
        end if;
        v_score_in[v_p][v_col] := v_number::int;
        v_is_scored[v_col] := true;
      elsif jsonb_typeof(v_value) <> 'null' then
        raise exception 'players[%].scores[%] must be null or a whole number from 1 to 10', v_p - 1, v_col - 1
          using errcode = 'invalid_parameter_value';
      end if;
      v_value := v_player -> 'tieKeys' -> (v_col - 1);
      if jsonb_typeof(v_value) = 'number' then
        v_key_in[v_p][v_col] := v_value::numeric;
      elsif jsonb_typeof(v_value) <> 'null' or v_score_in[v_p][v_col] is not null then
        -- A key may be null only for an item the player did not score.
        raise exception 'players[%].tieKeys[%] must be a number, or null where the score is null', v_p - 1, v_col - 1
          using errcode = 'invalid_parameter_value';
      end if;
    end loop;
  end loop;
  -- Names are compared as they are, byte for byte.
  if (select count(distinct u.name collate "C") from unnest(v_name) as u(name)) <> v_np then
    raise exception 'players must not repeat a name' using errcode = 'invalid_parameter_value';
  end if;

  ---------------------------------------------------------------------------
  -- Step 1. Items in play: not withdrawn, and scored by at least one player
  -- (players who turn out to be outside in step 3 count here).
  ---------------------------------------------------------------------------
  v_pos := '{}';
  v_no := '{}';
  for v_col in 1 .. v_len loop
    if v_is_scored[v_col] and not v_is_withdrawn[v_col] then
      v_pos := v_pos || v_col;
      v_no := v_no || v_item_no[v_col];
    end if;
  end loop;
  v_n := cardinality(v_pos);

  r_in_competition := '{}';
  r_outside := v_name;
  r_own_places := '{}';
  r_votes := to_jsonb(array_fill(0, array[v_n]));
  r_place_sum := to_jsonb(array_fill(null::int, array[v_n]));
  r_score_sum := r_place_sum;
  r_group_place := null;
  r_reading_order := null;
  r_bompoeng := '{}';
  r_standings := null;
  r_winners := '{}';
  r_decided_by := 'ingen vinner';

  <<list>>
  begin
    -- No items in play or no players: no list, and every player is outside.
    exit list when v_n = 0 or v_np = 0;

    -------------------------------------------------------------------------
    -- Step 2. Every player's own list, with places doubled.
    -------------------------------------------------------------------------
    v_x := array_fill(null::int, array[v_np, v_n]);
    v_key := array_fill(null::numeric, array[v_np, v_n]);
    v_own2 := array_fill(null::int, array[v_np, v_n]);
    v_inside := array_fill(false, array[v_np]);
    for v_p in 1 .. v_np loop
      for v_i in 1 .. v_n loop
        v_x[v_p][v_i] := v_score_in[v_p][v_pos[v_i]];
        v_key[v_p][v_i] := v_key_in[v_p][v_pos[v_i]];
      end loop;

      -- The scored items, best first: higher score, then lower tie key, then
      -- lower item number (reached only if two keys are equal).
      select coalesce(array_agg(u.i order by u.score desc, u.tie_key, u.item_no), '{}')
      into v_order
      from unnest(v_x[v_p:v_p][1:v_n], v_key[v_p:v_p][1:v_n], v_no)
           with ordinality as u(score, tie_key, item_no, i)
      where u.score is not null;

      v_m := cardinality(v_order);
      v_k := v_n - v_m;
      v_t := v_m / 2;
      -- The j-th scored item gets place j if j <= t, otherwise j + k.
      for v_j in 1 .. v_m loop
        v_own2[v_p][v_order[v_j]] := 2 * (case when v_j <= v_t then v_j else v_j + v_k end);
      end loop;
      -- Every skipped item gets place t + (k + 1) / 2.
      for v_i in 1 .. v_n loop
        if v_x[v_p][v_i] is null then
          v_own2[v_p][v_i] := 2 * v_t + v_k + 1;
        end if;
      end loop;
      if (select sum(u.own2) from unnest(v_own2[v_p:v_p][1:v_n]) as u(own2)) <> v_n * (v_n + 1) then
        raise exception 'own places do not add up to n(n+1)/2' using errcode = 'internal_error';
      end if;

      -----------------------------------------------------------------------
      -- Step 3. In the competition if at most floor(n / 5) items are skipped.
      -----------------------------------------------------------------------
      v_inside[v_p] := v_k <= v_n / 5;
    end loop;

    r_in_competition := array(
      select v_name[g.p] from generate_series(1, v_np) as g(p) where v_inside[g.p] order by g.p
    );
    r_outside := array(
      select v_name[g.p] from generate_series(1, v_np) as g(p) where not v_inside[g.p] order by g.p
    );
    v_e := cardinality(r_in_competition);
    -- Nobody in the competition: no list.
    exit list when v_e = 0;

    -------------------------------------------------------------------------
    -- Step 4. The group's list, from the players in the competition only.
    -------------------------------------------------------------------------
    v_votes := array_fill(0, array[v_n]);
    v_place_sum := array_fill(0::bigint, array[v_n]);
    v_score_sum := array_fill(0::bigint, array[v_n]);
    for v_p in 1 .. v_np loop
      continue when not v_inside[v_p];
      for v_i in 1 .. v_n loop
        if v_x[v_p][v_i] is not null then
          v_votes[v_i] := v_votes[v_i] + 1;
          -- The own place of a scored item is a whole number.
          v_place_sum[v_i] := v_place_sum[v_i] + v_own2[v_p][v_i] / 2;
          v_score_sum[v_i] := v_score_sum[v_i] + v_x[v_p][v_i];
        end if;
      end loop;
    end loop;

    -- 4.1 and 4.2 for every pair of items, comparing means by cross-multiplying.
    v_rel := array_fill(0, array[v_n, v_n]);
    for v_a in 1 .. v_n loop
      for v_b in 1 .. v_n loop
        continue when v_a = v_b;
        if v_votes[v_a] = 0 or v_votes[v_b] = 0 then
          -- 4.1: items no player in the competition scored come after all
          -- others and are level with each other.
          v_diff := (v_votes[v_a] = 0)::int - (v_votes[v_b] = 0)::int;
        else
          -- 4.1: lower mean placement first: a is ahead if R_a * c_b < R_b * c_a.
          v_diff := v_place_sum[v_a] * v_votes[v_b] - v_place_sum[v_b] * v_votes[v_a];
          if v_diff = 0 then
            -- 4.2: higher mean score first: a is ahead if S_a * c_b > S_b * c_a.
            v_diff := v_score_sum[v_b] * v_votes[v_a] - v_score_sum[v_a] * v_votes[v_b];
          end if;
        end if;
        v_rel[v_a][v_b] := case when v_diff < 0 then -1 when v_diff > 0 then 1 else 0 end;
      end loop;
    end loop;

    -- 4.3: head-to-head inside each group of items still level. The duel
    -- between a and b counts the players in the competition who scored both:
    -- +1 for each who has a ahead, -1 for each who has b ahead. Duel points
    -- are duels won minus duels lost. Done once; sub-groups are not revisited.
    v_duel_points := array_fill(0, array[v_n]);
    for v_a in 1 .. v_n loop
      for v_b in v_a + 1 .. v_n loop
        continue when v_rel[v_a][v_b] <> 0;
        v_duel := 0;
        for v_p in 1 .. v_np loop
          if v_inside[v_p] and v_x[v_p][v_a] is not null and v_x[v_p][v_b] is not null then
            v_duel := v_duel + case when v_own2[v_p][v_a] < v_own2[v_p][v_b] then 1 else -1 end;
          end if;
        end loop;
        if v_duel > 0 then
          v_duel_points[v_a] := v_duel_points[v_a] + 1;
          v_duel_points[v_b] := v_duel_points[v_b] - 1;
        elsif v_duel < 0 then
          v_duel_points[v_a] := v_duel_points[v_a] - 1;
          v_duel_points[v_b] := v_duel_points[v_b] + 1;
        end if;
      end loop;
    end loop;

    -- 4.4: an item with p items ahead of it and g items level (itself
    -- included) gets group place p + (g + 1) / 2, doubled 2p + g + 1.
    v_gp2 := array_fill(0, array[v_n]);
    for v_a in 1 .. v_n loop
      v_ahead := 0;
      v_level := 1;
      for v_b in 1 .. v_n loop
        continue when v_a = v_b;
        if v_rel[v_b][v_a] < 0
           or (v_rel[v_b][v_a] = 0 and v_duel_points[v_b] > v_duel_points[v_a]) then
          v_ahead := v_ahead + 1;
        elsif v_rel[v_b][v_a] = 0 and v_duel_points[v_b] = v_duel_points[v_a] then
          v_level := v_level + 1;
        end if;
      end loop;
      v_gp2[v_a] := 2 * v_ahead + v_level + 1;
    end loop;
    if (select sum(u.gp2) from unnest(v_gp2) as u(gp2)) <> v_n * (v_n + 1) then
      raise exception 'group places do not add up to n(n+1)/2' using errcode = 'internal_error';
    end if;

    -- 4.5: the reading order, for display: by group place, items sharing a
    -- place by item number.
    v_reading := array(
      select v_no[g.i] from generate_series(1, v_n) as g(i) order by v_gp2[g.i], v_no[g.i]
    );

    -------------------------------------------------------------------------
    -- Step 5. Bompoeng: the sum over all items of |own place - group place|.
    -------------------------------------------------------------------------
    v_bom := array_fill(null::bigint, array[v_np]);
    for v_p in 1 .. v_np loop
      continue when not v_inside[v_p];
      v_sum := 0;
      for v_i in 1 .. v_n loop
        v_sum := v_sum + abs(v_own2[v_p][v_i] - v_gp2[v_i]);
      end loop;
      -- The total is always whole and at most floor(n * n / 2).
      if v_sum % 2 <> 0 or v_sum / 2 > v_n * v_n / 2 then
        raise exception 'bompoeng out of range' using errcode = 'internal_error';
      end if;
      v_bom[v_p] := v_sum / 2;
    end loop;

    r_own_places := (
      select jsonb_object_agg(
               v_name[g.p],
               (select jsonb_agg(trim_scale(v_own2[g.p][h.i] * 0.5) order by h.i)
                from generate_series(1, v_n) as h(i)))
      from generate_series(1, v_np) as g(p)
      where v_inside[g.p]
    );
    r_votes := to_jsonb(v_votes);
    r_place_sum := (
      select jsonb_agg(case when v_votes[g.i] > 0 then v_place_sum[g.i] end order by g.i)
      from generate_series(1, v_n) as g(i)
    );
    r_score_sum := (
      select jsonb_agg(case when v_votes[g.i] > 0 then v_score_sum[g.i] end order by g.i)
      from generate_series(1, v_n) as g(i)
    );
    r_group_place := (
      select jsonb_agg(trim_scale(v_gp2[g.i] * 0.5) order by g.i)
      from generate_series(1, v_n) as g(i)
    );
    r_reading_order := to_jsonb(v_reading);
    r_bompoeng := (
      select jsonb_object_agg(v_name[g.p], v_bom[g.p])
      from generate_series(1, v_np) as g(p)
      where v_inside[g.p]
    );

    -- Fewer than three players in the competition: no standings, no winner.
    exit list when v_e < 3;

    -------------------------------------------------------------------------
    -- Step 6. Standings among the players in the competition.
    -------------------------------------------------------------------------
    -- 6.2 'Toppen': a stop is a distinct group place, best first. A player's
    -- miss at a stop is the sum of |own place - group place| over the items
    -- at that place, doubled.
    v_stops := array(select distinct u.gp2 from unnest(v_gp2) as u(gp2) order by u.gp2);
    v_miss2 := array_fill(0, array[v_np, cardinality(v_stops)]);
    for v_p in 1 .. v_np loop
      continue when not v_inside[v_p];
      for v_i in 1 .. v_n loop
        v_stop := array_position(v_stops, v_gp2[v_i]);
        v_miss2[v_p][v_stop] := v_miss2[v_p][v_stop] + abs(v_own2[v_p][v_i] - v_gp2[v_i]);
      end loop;
    end loop;

    -- 6.3 'Karakterer': Pearson r between the player's scores x and the mean
    -- score y of the other players in the competition, over the q items the
    -- player scored that someone else in the competition also scored. Exact:
    -- D is the least common multiple of the (c - 1) over those items, so
    -- Y = y * D = (S - x) * D / (c - 1) is whole, and r = N / sqrt(V) with
    --   N = q * sum(xY) - sum(x) * sum(Y),
    --   V = (q * sum(x^2) - sum(x)^2) * (q * sum(Y^2) - sum(Y)^2).
    -- r = 0 (q < 2, all x equal, or all Y equal) is exactly V = 0; then N = 0
    -- and V = 1. Players are compared on sign(N) * N^2 / V, which orders them
    -- as r does, by cross-multiplying.
    v_corr_num := array_fill(0::numeric, array[v_np]);
    v_corr_den := array_fill(1::numeric, array[v_np]);
    for v_p in 1 .. v_np loop
      continue when not v_inside[v_p];
      v_q := 0;
      v_d := 1;
      for v_i in 1 .. v_n loop
        if v_x[v_p][v_i] is not null and v_votes[v_i] >= 2 then
          v_q := v_q + 1;
          v_d := lcm(v_d, (v_votes[v_i] - 1)::numeric);
        end if;
      end loop;
      v_sx := 0;
      v_sy := 0;
      v_sxx := 0;
      v_syy := 0;
      v_sxy := 0;
      for v_i in 1 .. v_n loop
        if v_x[v_p][v_i] is not null and v_votes[v_i] >= 2 then
          v_xi := v_x[v_p][v_i];
          v_yi := div((v_score_sum[v_i] - v_xi) * v_d, (v_votes[v_i] - 1)::numeric);
          v_sx := v_sx + v_xi;
          v_sy := v_sy + v_yi;
          v_sxx := v_sxx + v_xi * v_xi;
          v_syy := v_syy + v_yi * v_yi;
          v_sxy := v_sxy + v_xi * v_yi;
        end if;
      end loop;
      v_var_x := v_q * v_sxx - v_sx * v_sx;
      v_var_y := v_q * v_syy - v_sy * v_sy;
      if v_var_x <> 0 and v_var_y <> 0 then
        v_corr := v_q * v_sxy - v_sx * v_sy;
        v_corr_num[v_p] := v_corr * abs(v_corr);
        v_corr_den[v_p] := v_var_x * v_var_y;
      end if;
    end loop;

    -- 6.1 to 6.4 for every pair of players: v_vs[a][b] is 1 (bom), 2 (toppen)
    -- or 3 (karakterer) for the first test that separates them, negative when
    -- a is ahead, and 0 when no test does.
    v_vs := array_fill(0, array[v_np, v_np]);
    for v_a in 1 .. v_np loop
      continue when not v_inside[v_a];
      for v_b in 1 .. v_np loop
        continue when not v_inside[v_b] or v_a = v_b;
        if v_bom[v_a] <> v_bom[v_b] then
          -- 6.1: fewer bompoeng.
          v_vs[v_a][v_b] := case when v_bom[v_a] < v_bom[v_b] then -1 else 1 end;
        else
          -- 6.2: the first stop where the misses differ decides; the smaller
          -- miss is ahead. It reads single elements, because a slice of
          -- v_miss2 would copy the whole array for every pair of players.
          v_stop := 1;
          while v_stop <= cardinality(v_stops) and v_miss2[v_a][v_stop] = v_miss2[v_b][v_stop] loop
            v_stop := v_stop + 1;
          end loop;
          if v_stop <= cardinality(v_stops) then
            v_vs[v_a][v_b] := case when v_miss2[v_a][v_stop] < v_miss2[v_b][v_stop] then -2 else 2 end;
          elsif v_corr_num[v_a] * v_corr_den[v_b] <> v_corr_num[v_b] * v_corr_den[v_a] then
            -- 6.3: higher r.
            v_vs[v_a][v_b] :=
              case when v_corr_num[v_a] * v_corr_den[v_b] > v_corr_num[v_b] * v_corr_den[v_a] then -3 else 3 end;
          end if;
        end if;
      end loop;
    end loop;

    -- A player's place is 1 + the number of players ahead of them; players
    -- that no test separates share a place (6.4).
    v_place := array_fill(null::int, array[v_np]);
    for v_a in 1 .. v_np loop
      continue when not v_inside[v_a];
      v_place[v_a] := 1;
      for v_b in 1 .. v_np loop
        if v_inside[v_b] and v_vs[v_a][v_b] > 0 then
          v_place[v_a] := v_place[v_a] + 1;
        end if;
      end loop;
    end loop;

    r_standings := (
      select jsonb_agg(
               jsonb_build_object('player', v_name[g.p], 'place', v_place[g.p], 'bompoeng', v_bom[g.p])
               order by v_place[g.p], g.p)
      from generate_series(1, v_np) as g(p)
      where v_inside[g.p]
    );

    -------------------------------------------------------------------------
    -- Step 7. Winner: everyone on place 1. A shared win stands. Otherwise the
    -- first test that puts the winner ahead of a player on the next place
    -- decided it; every player on that place gives the same answer.
    -------------------------------------------------------------------------
    r_winners := array(
      select v_name[g.p] from generate_series(1, v_np) as g(p)
      where v_inside[g.p] and v_place[g.p] = 1
      order by g.p
    );
    if cardinality(r_winners) > 1 then
      r_decided_by := 'delt';
    else
      select g.p into v_winner
      from generate_series(1, v_np) as g(p)
      where v_inside[g.p] and v_place[g.p] = 1;
      select g.p into v_next
      from generate_series(1, v_np) as g(p)
      where v_inside[g.p] and v_place[g.p] > 1
      order by v_place[g.p], g.p
      limit 1;
      r_decided_by := case abs(v_vs[v_winner][v_next])
                        when 1 then 'bom'
                        when 2 then 'toppen'
                        when 3 then 'karakterer'
                      end;
      if r_decided_by is null then
        raise exception 'no test separates the winner from the next place' using errcode = 'internal_error';
      end if;
    end if;
  end list;

  return jsonb_build_object(
    'n', v_n,
    'itemsInPlay', to_jsonb(v_no),
    'inCompetition', to_jsonb(r_in_competition),
    'outside', to_jsonb(r_outside),
    'ownPlaces', coalesce(r_own_places, '{}'),
    'votes', r_votes,
    'placeSum', r_place_sum,
    'scoreSum', r_score_sum,
    'groupPlace', r_group_place,
    'readingOrder', r_reading_order,
    'bompoeng', coalesce(r_bompoeng, '{}'),
    'maxBompoeng', v_n * v_n / 2,
    'standings', r_standings,
    'winners', to_jsonb(r_winners),
    'decidedBy', r_decided_by
  );
end;
$$;

-- No client role may call it. The game logic calls it from inside the database.
revoke all on function app.score(jsonb) from public, anon, authenticated, service_role;
