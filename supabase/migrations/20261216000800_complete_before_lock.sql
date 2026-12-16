-- Rating and guessing are not optional: a player can lock the list only once
-- every serving number has both a score and a guess.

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
  if (p_args ->> 'locked')::boolean and exists (
       select 1 from app.slots as s
        where s.game_id = (o.o_game).id
          and (not exists (select 1 from app.ratings as r where r.player_id = (o.o_me).id and r.number = s.number)
               or not exists (select 1 from app.guesses as q where q.player_id = (o.o_me).id and q.number = s.number))) then
    return app.reply_err('invalid_input');
  end if;
  update app.players as p set locked = (p_args ->> 'locked')::boolean where p.id = (o.o_me).id;
  perform app.touch((o.o_game).id);
  return app.reply_state((o.o_game).id, p_uid);
end;
$$;
