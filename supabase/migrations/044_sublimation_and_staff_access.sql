-- 1. Sublimation comes first for urgent work: it opens the urgent batch, cutting then enters what was really cut.
--    Team batches still start at cutting. Sublimation has no rate, so it is never part of the weekly bill.
-- 2. Each entry can record pieces that went missing, so a short count doesn't stay "waiting" forever.
-- 3. Department logins can reach production and nothing else.

alter table profiles drop constraint profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin','sublimation_head','cutting_head','stitching_head','quality_head','store_manager'));

alter table production_entries drop constraint production_entries_stage_check;
alter table production_entries add constraint production_entries_stage_check
  check (stage in ('sublimation','cutting','stitching','clipping','quality'));
alter table production_entries add column missing integer not null default 0 check (missing >= 0);
alter table production_entries drop constraint production_entries_check;
alter table production_entries add constraint production_entries_not_empty check (quantity + rejected + missing > 0);

create or replace function production_can_enter(p_stage text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(case production_role()
    when 'owner' then true
    when 'sublimation_head' then p_stage = 'sublimation'
    when 'cutting_head' then p_stage = 'cutting'
    when 'stitching_head' then p_stage in ('stitching','clipping')
    when 'quality_head' then p_stage = 'quality'
    else false end, false);
$$;

create or replace function production_check_batch(p_batch_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record; urgent boolean;
begin
  select batch_type = 'urgent' into urgent from production_batches where id = p_batch_id;
  for r in
    with t as (
      select category_id,
        coalesce(sum(quantity) filter (where stage = 'sublimation'), 0) as printed,
        coalesce(sum(quantity + missing) filter (where stage = 'cutting'), 0) as cut_used,
        coalesce(sum(quantity) filter (where stage = 'cutting' and status = 'verified'), 0) as cut_in,
        coalesce(sum(quantity + missing) filter (where stage = 'stitching'), 0) as stitch_used,
        coalesce(sum(quantity) filter (where stage = 'stitching'), 0) as stitched,
        coalesce(sum(quantity + missing) filter (where stage = 'clipping'), 0) as clip_used,
        coalesce(sum(quantity) filter (where stage = 'clipping' and status = 'verified'), 0) as clip_in,
        coalesce(sum(quantity + rejected + missing) filter (where stage = 'quality'), 0) as checked
      from production_entries where batch_id = p_batch_id group by category_id
    )
    select c.name, t.* from t join production_categories c on c.id = t.category_id
  loop
    if urgent and r.cut_used > r.printed then
      raise exception '%: cutting has % pieces but sublimation gave only %.', r.name, r.cut_used, r.printed;
    elsif r.stitch_used > r.cut_in then
      raise exception '%: stitching has % pieces but only % were received from cutting.', r.name, r.stitch_used, r.cut_in;
    elsif r.clip_used > r.stitched then
      raise exception '%: clipping has % pieces but only % were stitched.', r.name, r.clip_used, r.stitched;
    elsif r.checked > r.clip_in then
      raise exception '%: quality has % pieces but only % were received from clipping.', r.name, r.checked, r.clip_in;
    end if;
  end loop;
end $$;

create or replace function production_insert_entries(p_batch_id bigint, p_stage text, p_entry_date date, p_items jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if p_entry_date is null or p_entry_date > current_date + 1 then
    raise exception 'The date cannot be in the future.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Enter the pieces for at least one category.';
  end if;
  insert into production_entries (batch_id, stage, category_id, quantity, rejected, missing, entry_date, created_by, created_by_name)
    select p_batch_id, p_stage, (i->>'category_id')::bigint, coalesce((i->>'quantity')::int, 0),
           coalesce((i->>'rejected')::int, 0), coalesce((i->>'missing')::int, 0), p_entry_date, auth.uid(), production_actor_name()
    from jsonb_array_elements(p_items) i;
  -- Cutting's own count is its confirmation of what sublimation sent.
  if p_stage = 'cutting' then
    update production_entries set status = 'verified', dispute_note = null, verified_by_name = production_actor_name(), verified_at = now()
      where batch_id = p_batch_id and stage = 'sublimation' and status <> 'verified'
        and category_id in (select (i->>'category_id')::bigint from jsonb_array_elements(p_items) i);
  end if;
  perform production_check_batch(p_batch_id);
end $$;

create or replace function create_production_batch(p_type text, p_team_number integer, p_picture_path text, p_notes text, p_cut_date date, p_items jsonb)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint; first_stage text := case when p_type = 'urgent' then 'sublimation' else 'cutting' end;
begin
  if not production_can_enter(first_stage) then
    raise exception '%', case when p_type = 'urgent' then 'Urgent work starts in sublimation.' else 'Only cutting can add a team.' end;
  end if;
  if p_type = 'team' and p_team_number is null then raise exception 'Enter the team number.'; end if;
  if p_type = 'team' and exists (select 1 from production_batches where team_number = p_team_number) then
    raise exception 'Team % already exists. Use another number.', p_team_number;
  end if;
  insert into production_batches (batch_type, team_number, picture_path, notes, cut_date, created_by, created_by_name)
    values (p_type, case when p_type = 'team' then p_team_number end, p_picture_path, nullif(trim(p_notes), ''), p_cut_date, auth.uid(), production_actor_name())
    returning id into new_id;
  perform production_insert_entries(new_id, first_stage, p_cut_date, p_items);
  return new_id;
end $$;

drop function change_production_entry(bigint, integer, integer);
-- All three counts 0 deletes the entry (and the batch, once nothing is left in it).
create function change_production_entry(p_entry_id bigint, p_quantity integer, p_rejected integer default 0, p_missing integer default 0)
returns void language plpgsql security definer set search_path to 'public' as $$
declare e production_entries;
begin
  perform 1 from production_batches where id = (select batch_id from production_entries where id = p_entry_id) for update;
  select * into e from production_entries where id = p_entry_id;
  if not found then raise exception 'This entry no longer exists.'; end if;
  if not production_can_enter(e.stage) then raise exception 'You cannot change this department''s pieces.'; end if;
  if e.bill_id is not null then raise exception 'This entry is already in a bill.'; end if;
  if e.status = 'verified' and production_role() <> 'owner' then
    raise exception 'This entry is already confirmed. Ask the owner to change it.';
  end if;
  if coalesce(p_quantity, 0) = 0 and coalesce(p_rejected, 0) = 0 and coalesce(p_missing, 0) = 0 then
    delete from production_entries where id = p_entry_id;
    delete from production_batches b where b.id = e.batch_id and not exists (select 1 from production_entries where batch_id = b.id);
  else
    update production_entries set quantity = coalesce(p_quantity, 0), rejected = coalesce(p_rejected, 0), missing = coalesce(p_missing, 0),
      status = case when e.status = 'verified' then 'verified' else 'pending' end, dispute_note = null
      where id = p_entry_id;
  end if;
  perform production_check_batch(e.batch_id);
end $$;
revoke execute on function change_production_entry(bigint, integer, integer, integer) from public, anon;
grant execute on function change_production_entry(bigint, integer, integer, integer) to authenticated;

create or replace function create_production_bill(p_cutoff date) returns bigint
language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint; pcs integer; amt numeric; missing_rates text;
begin
  if not is_app_user() then raise exception 'Only the owner can make a bill.'; end if;
  if extract(isodow from p_cutoff) <> 5 then raise exception 'The bill must end on a Friday.'; end if;
  perform pg_advisory_xact_lock(hashtext('production_bill'));
  perform 1 from production_entries where bill_id is null and status = 'verified' and stage <> 'sublimation' and entry_date <= p_cutoff for update;
  select string_agg(distinct c.name || ' (' || e.stage || ')', ', ') into missing_rates
    from production_entries e join production_categories c on c.id = e.category_id
    left join production_entry_rates r on r.entry_id = e.id
    where e.bill_id is null and e.status = 'verified' and e.stage <> 'sublimation' and e.entry_date <= p_cutoff and r.entry_id is null;
  if missing_rates is not null then raise exception 'Set the rate first for: %', missing_rates; end if;
  select coalesce(sum(e.quantity), 0), coalesce(sum(e.quantity * r.rate), 0) into pcs, amt
    from production_entries e join production_entry_rates r on r.entry_id = e.id
    where e.bill_id is null and e.status = 'verified' and e.stage <> 'sublimation' and e.entry_date <= p_cutoff;
  if pcs = 0 then raise exception 'There are no confirmed pieces to bill up to this Friday.'; end if;
  insert into production_bills (cutoff_date, pay_date, total_pieces, total_amount, created_by_name)
    values (p_cutoff, p_cutoff + 1, pcs, amt, production_actor_name()) returning id into new_id;
  update production_entries set bill_id = new_id
    where bill_id is null and status = 'verified' and stage <> 'sublimation' and entry_date <= p_cutoff;
  return new_id;
end $$;

drop policy "cutting adds pictures" on storage.objects;
create policy "production staff add pictures" on storage.objects for insert to authenticated
  with check (bucket_id = 'production-pictures' and (production_can_enter('cutting') or production_can_enter('sublimation')));

-- Restrictive policies are added on top of the existing ones, and only for signed-in users, so the
-- attendance machine (which does not sign in) keeps syncing while department logins are shut out.
create function is_department_staff() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select not is_app_user() and coalesce(factory_role(), 'none') <> 'admin';
$$;
do $$ declare t text; begin
  foreach t in array array['attendance','unmapped_attendance','zkteco_devices','zkteco_user_mapping','zkteco_sync_log','zkteco_request_logs',
                           'products','product_sizes','product_colors','product_operations','product_operation_rates','colors'] loop
    execute format('create policy "not for department staff" on %I as restrictive for all to authenticated using (not is_department_staff()) with check (not is_department_staff())', t);
  end loop;
end $$;
alter view product_operation_current_rates set (security_invoker = true);
