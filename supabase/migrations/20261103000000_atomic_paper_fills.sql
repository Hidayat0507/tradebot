begin;

create index if not exists trades_paper_inventory_idx on public.trades
  (bot_id, upper(btrim(symbol)), created_at, id)
  where external_id like 'paper-%' and status = 'filled';

-- FIFO per bot and symbol. Correct for legacy oversells by adding back each
-- unmatched deficit; a sell on a flat position cannot consume a later buy.
create function public.paper_inventory(
  p_bot_id uuid, p_user_id uuid, p_symbols text[], p_size numeric, p_price numeric
) returns table (open_size numeric, pnl numeric, last_price numeric)
language sql stable set search_path = ''
as $$
  with ledger as (
    select t.side, t.size, t.price, t.created_at, t.id,
      sum(case when t.side = 'buy' then t.size else -t.size end) over fill_order as net,
      sum(case when t.side = 'buy' then t.size else 0 end) over fill_order as bought
    from public.trades t
    where t.bot_id = p_bot_id and t.user_id = p_user_id
      and upper(btrim(t.symbol)) = any(p_symbols)
      and t.external_id like 'paper-%' and t.status = 'filled'
      and t.side in ('buy', 'sell') and t.size > 0 and t.price > 0
    window fill_order as (order by t.created_at, t.id rows unbounded preceding)
  ), position as (
    select coalesce(max(bought), 0) as bought,
      coalesce(sum(case when side = 'buy' then size else -size end), 0)
        - least(coalesce(min(net), 0), 0) as held,
      (select price from ledger order by created_at desc, id desc limit 1) as last_price
    from ledger
  )
  select p.held,
    coalesce(sum(
      (p_price - lot.price) * greatest(0,
        least(lot.bought, p.bought - p.held + p_size)
        - greatest(lot.bought - lot.size, p.bought - p.held))
    ), 0),
    p.last_price
  from position p
  left join ledger lot on lot.side = 'buy' and lot.bought > p.bought - p.held
  group by p.held, p.last_price;
$$;

-- Both sides take the same bot lock. The inventory read and write occur in a
-- single transaction, including across multiple webhook/scheduler workers.
create function public.record_paper_fill(
  p_bot_id uuid, p_user_id uuid, p_external_id text, p_symbol text,
  p_side text, p_size numeric, p_price numeric, p_symbols text[]
) returns setof public.trades
language plpgsql set search_path = ''
as $$
declare
  fill_size numeric := p_size;
  fill_pnl numeric;
  fill_side public.trades.side%type := p_side;
  fill_time timestamptz;
begin
  if p_side not in ('buy', 'sell') or p_size <= 0 or p_price <= 0
    or p_external_id not like 'paper-%' then
    raise exception 'Invalid paper fill';
  end if;

  perform 1 from public.bots where id = p_bot_id and user_id = p_user_id for update;
  if not found then
    raise exception 'Bot not found';
  end if;

  if p_side = 'sell' then
    select least(p_size, inventory.open_size), inventory.pnl into fill_size, fill_pnl
    from public.paper_inventory(p_bot_id, p_user_id, p_symbols, p_size, p_price) inventory;
    if fill_size <= 0 then
      return;
    end if;
  end if;

  fill_time := clock_timestamp();
  return query insert into public.trades
    (bot_id, user_id, external_id, symbol, side, status, size, price, pnl, created_at, updated_at)
  values
    (p_bot_id, p_user_id, p_external_id, p_symbol, fill_side, 'filled', fill_size, p_price,
      fill_pnl, fill_time, fill_time)
  returning *;
end;
$$;

revoke all on function public.paper_inventory(uuid, uuid, text[], numeric, numeric)
  from public, anon, authenticated;
revoke all on function public.record_paper_fill(uuid, uuid, text, text, text, numeric, numeric, text[])
  from public, anon, authenticated;
grant execute on function public.paper_inventory(uuid, uuid, text[], numeric, numeric) to service_role;
grant execute on function public.record_paper_fill(uuid, uuid, text, text, text, numeric, numeric, text[])
  to service_role;

commit;
