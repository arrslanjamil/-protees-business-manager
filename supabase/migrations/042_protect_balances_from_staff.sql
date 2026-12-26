-- These views ran with their owner's rights, so anyone (even signed out) could read every advance balance.
-- With security_invoker they follow the tables' own rules: only the business owners' logins see rows.
alter view advance_balance_by_name set (security_invoker = true);
alter view employee_advance_balance set (security_invoker = true);

drop policy if exists grand_advances_select on grand_advances;
create policy grand_advances_select on grand_advances for select to authenticated using (is_app_user());
drop policy if exists grand_advances_update on grand_advances;
create policy grand_advances_update on grand_advances for update to authenticated using (is_app_user()) with check (is_app_user());
drop policy if exists grand_advance_recoveries_select on grand_advance_recoveries;
create policy grand_advance_recoveries_select on grand_advance_recoveries for select to authenticated using (is_app_user());
drop policy if exists grand_advance_recoveries_update on grand_advance_recoveries;
create policy grand_advance_recoveries_update on grand_advance_recoveries for update to authenticated using (is_app_user()) with check (is_app_user());

do $$ declare p record; begin
  for p in select policyname, tablename from pg_policies where schemaname = 'public' and cmd = 'INSERT'
    and with_check = 'true' and tablename in ('grand_advances','grand_advance_recoveries') loop
    execute format('drop policy %I on %I', p.policyname, p.tablename);
    execute format('create policy %I on %I for insert to authenticated with check (is_app_user())', p.policyname, p.tablename);
  end loop;
end $$;
