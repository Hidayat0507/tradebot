begin;

alter table public.logs enable row level security;
drop policy if exists logs_owner on public.logs;
create policy logs_owner on public.logs for select to authenticated using (auth.uid() = user_id);
revoke insert, update, delete on public.logs from public, anon, authenticated;

-- Legacy rows remain readable. All new events have bounded content.
alter table public.logs add constraint logs_content_size
  check (octet_length(message) <= 160 and octet_length(details::text) <= 512) not valid;
create index if not exists logs_owner_recent_idx on public.logs (user_id, timestamp desc, id desc);

create function public.prune_bot_activity() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.logs where user_id = new.user_id and timestamp < clock_timestamp() - interval '90 days';
  delete from public.logs where id in (
    select id from public.logs where user_id = new.user_id order by timestamp desc, id desc offset 1000
  );
  return new;
exception when others then
  raise warning 'Could not prune bot activity';
  return new;
end;
$$;

create trigger prune_bot_activity after insert on public.logs
  for each row execute function public.prune_bot_activity();

-- Runs for API, browser and strategy writes. Only fixed event text and owner
-- IDs leave the bot row. An activity error cannot abort the bot mutation.
create function public.log_bot_lifecycle() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.logs (user_id, bot_id, timestamp, type, message)
      values (new.user_id, new.id, clock_timestamp(), 'success', 'Bot created');
  elsif (to_jsonb(new) - 'enabled' - 'updated_at') is distinct from (to_jsonb(old) - 'enabled' - 'updated_at') then
    insert into public.logs (user_id, bot_id, timestamp, type, message)
      values (new.user_id, new.id, clock_timestamp(), 'info', 'Bot updated');
  end if;

  if (tg_op = 'INSERT' and new.enabled) or (tg_op = 'UPDATE' and new.enabled is distinct from old.enabled) then
    insert into public.logs (user_id, bot_id, timestamp, type, message)
      values (new.user_id, new.id, clock_timestamp(), 'info', case when new.enabled then 'Bot started' else 'Bot stopped' end);
  end if;
  return new;
exception when others then
  raise warning 'Could not record bot activity';
  return new;
end;
$$;

create trigger log_bot_lifecycle after insert or update on public.bots
  for each row execute function public.log_bot_lifecycle();

revoke all on function public.prune_bot_activity() from public, anon, authenticated;
revoke all on function public.log_bot_lifecycle() from public, anon, authenticated;

commit;
