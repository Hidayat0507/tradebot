begin;

-- Browser and anon-key clients have read-only access to the trade ledger.
revoke all on public.trades from public, anon, authenticated;
do $$
declare trade_column text;
begin
  for trade_column in
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'trades'
  loop
    execute format('revoke all (%I) on public.trades from public, anon, authenticated', trade_column);
  end loop;
end;
$$;

grant select on public.trades to authenticated;
drop policy if exists trades_owner on public.trades;
create policy trades_owner on public.trades for select to authenticated
  using (auth.uid() = user_id);

commit;
