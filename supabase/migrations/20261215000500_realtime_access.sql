-- Stage 2, part 3: who may receive a game's live updates.
--
-- Realtime lets a client join the private channel 'game:<id>' only if this
-- policy lets it read realtime.messages for that topic. No insert policy
-- exists, so no client can send on a channel; only the database does.

create function app.can_listen(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_topic is null
     or p_topic !~ '^game:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return exists (
    select 1
    from app.players as p
    where p.game_id = substr(p_topic, 6)::uuid
      and p.user_id = auth.uid()
  );
exception
  when others then
    return false;
end;
$$;

revoke all on function app.can_listen(text) from public, anon, authenticated, service_role;
grant execute on function app.can_listen(text) to authenticated;

create policy rankingspill_members_receive on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and app.can_listen((select realtime.topic()))
  );
