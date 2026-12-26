-- Lets the owner correct a mistyped rate: re-freezes the current rates onto work that is not in a bill yet.
create or replace function apply_production_rates_to_unbilled() returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_app_user() then raise exception 'Only the owner can change rates.'; end if;
  insert into production_entry_rates (entry_id, rate)
    select e.id, r.rate from production_entries e
    join production_rates r on r.category_id = e.category_id and r.stage = e.stage
    where e.bill_id is null
    on conflict (entry_id) do update set rate = excluded.rate;
end $$;
revoke execute on function apply_production_rates_to_unbilled() from public, anon;
grant execute on function apply_production_rates_to_unbilled() to authenticated;
