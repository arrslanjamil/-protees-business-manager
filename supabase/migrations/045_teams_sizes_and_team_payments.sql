-- 1. Sublimation can start a team (polyester) as well as urgent work; cutting adds the cotton teams. Teams are
--    counted per size, get their number by themselves, and stay open until cutting marks them complete.
-- 2. Stitching and clipping are paid for the pieces quality passes. Quality authorises that payment per team,
--    and only authorised pieces reach the weekly bill. Departments can look at the payment, never change it.
-- 3. Pieces that were held back (rejected or missing after cutting) can later be added back, by quality only.

do $$ begin
  if exists (select 1 from production_batches) then raise exception 'Production already has data; this migration expects empty tables.'; end if;
end $$;

alter table production_categories add column sizes text[] not null default '{}';
update production_categories set name = 'Men''s Sweat Shirt', sort_order = 4 where name = 'Sweat Shirt';
update production_categories set name = 'Men''s T-Shirt', sort_order = 6 where name = 'T-Shirt';
update production_categories set sort_order = 8 where name = 'Frock';
insert into production_categories (name, sort_order) values
  ('Kids'' Sweat Shirt', 5), ('Kids'' T-Shirt', 7), ('Men''s Trouser', 9), ('Kids'' Trouser', 10);
-- Sizes as sold on protees.pk (men) and littlepeanuts.pk (kids).
update production_categories set sizes = case when name like 'Men''s%'
  then array['S','M','L','XL','XXL']
  else array['2Y','3Y','4Y','5-6Y','7-8Y','9-10Y','11-12Y','13-14Y','15-16Y'] end;

alter table production_batches
  add column start_stage text not null default 'sublimation' check (start_stage in ('sublimation','cutting')),
  add column colour text,
  add column completed_at timestamptz,
  add column completed_by_name text;
alter table production_batches add constraint production_batches_urgent_start check (batch_type = 'team' or start_stage = 'sublimation');
-- One urgent batch per day: whatever sublimation prints that day is cut together.
create unique index production_batches_urgent_day_key on production_batches (cut_date) where batch_type = 'urgent';

alter table production_entries
  add column size text,
  add column recovered boolean not null default false,
  add column authorised_at timestamptz,
  add column authorised_by_name text;
alter table production_entries add constraint production_entries_recovered check (not recovered or (stage = 'quality' and rejected = 0 and missing = 0));
alter table production_entries add constraint production_entries_authorised check (authorised_at is null or stage = 'quality');

-- A piece passed by quality earns the stitching, clipping and quality rates, so an entry can hold several rates.
alter table production_entry_rates add column stage text not null check (stage in ('cutting','stitching','clipping','quality'));
alter table production_entry_rates drop constraint production_entry_rates_pkey;
alter table production_entry_rates add primary key (entry_id, stage);

create function production_paid_at(p_rate_stage text) returns text
language sql immutable as $$ select case when p_rate_stage = 'cutting' then 'cutting' else 'quality' end $$;

create or replace function production_freeze_rate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into production_entry_rates (entry_id, stage, rate)
    select new.id, r.stage, r.rate from production_rates r
    where r.category_id = new.category_id and production_paid_at(r.stage) = new.stage
    on conflict do nothing;
  return new;
end $$;

create or replace function production_fill_missing_rates() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into production_entry_rates (entry_id, stage, rate)
    select e.id, new.stage, new.rate from production_entries e
    where e.category_id = new.category_id and e.stage = production_paid_at(new.stage) and e.bill_id is null
    on conflict do nothing;
  return new;
end $$;

create or replace function apply_production_rates_to_unbilled() returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_app_user() then raise exception 'Only the owner can change rates.'; end if;
  insert into production_entry_rates (entry_id, stage, rate)
    select e.id, r.stage, r.rate from production_entries e
    join production_rates r on r.category_id = e.category_id and production_paid_at(r.stage) = e.stage
    where e.bill_id is null
    on conflict (entry_id, stage) do update set rate = excluded.rate;
end $$;

-- Stitching and clipping share a login, so quality counts once, after clipping.
create or replace function production_can_verify(p_stage text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(case production_role()
    when 'owner' then true
    when 'stitching_head' then p_stage = 'cutting'
    when 'quality_head' then p_stage = 'clipping'
    when 'store_manager' then p_stage = 'quality'
    else false end, false);
$$;

create or replace function production_check_batch(p_batch_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record; printed_first boolean;
begin
  select start_stage = 'sublimation' into printed_first from production_batches where id = p_batch_id;
  for r in
    with t as (
      select category_id, size,
        coalesce(sum(quantity) filter (where stage = 'sublimation'), 0) as printed,
        coalesce(sum(quantity + missing) filter (where stage = 'cutting'), 0) as cut_used,
        coalesce(sum(quantity) filter (where stage = 'cutting' and status = 'verified'), 0) as cut_in,
        coalesce(sum(quantity + missing) filter (where stage = 'stitching'), 0) as stitch_used,
        coalesce(sum(quantity) filter (where stage = 'stitching'), 0) as stitched,
        coalesce(sum(quantity + missing) filter (where stage = 'clipping'), 0) as clip_used,
        coalesce(sum(quantity) filter (where stage = 'clipping' and status = 'verified'), 0) as clip_in,
        coalesce(sum(quantity + rejected + missing) filter (where stage = 'quality' and not recovered), 0) as checked,
        coalesce(sum(rejected + missing) filter (where stage in ('stitching','clipping','quality')), 0) as held,
        coalesce(sum(quantity) filter (where recovered), 0) as added_back
      from production_entries where batch_id = p_batch_id group by category_id, size
    )
    select c.name || coalesce(' ' || t.size, '') as name, t.* from t join production_categories c on c.id = t.category_id
  loop
    if printed_first and r.cut_used > r.printed then
      raise exception '%: cutting has % pieces but sublimation gave only %.', r.name, r.cut_used, r.printed;
    elsif r.stitch_used > r.cut_in then
      raise exception '%: stitching has % pieces but only % were received from cutting.', r.name, r.stitch_used, r.cut_in;
    elsif r.clip_used > r.stitched then
      raise exception '%: clipping has % pieces but only % were stitched.', r.name, r.clip_used, r.stitched;
    elsif r.checked > r.clip_in then
      raise exception '%: quality has % pieces but only % were received from clipping.', r.name, r.checked, r.clip_in;
    elsif r.added_back > r.held then
      raise exception '%: only % pieces were held.', r.name, r.held;
    end if;
  end loop;
end $$;

create or replace function production_insert_entries(p_batch_id bigint, p_stage text, p_entry_date date, p_items jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b production_batches; previous text; bad text;
begin
  if p_entry_date is null or p_entry_date > current_date + 1 then
    raise exception 'The date cannot be in the future.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Enter the pieces.';
  end if;
  select * into b from production_batches where id = p_batch_id;
  select c.name into bad from jsonb_array_elements(p_items) i join production_categories c on c.id = (i->>'category_id')::bigint
    where case when b.batch_type = 'urgent' then i->>'size' is not null
               else cardinality(c.sizes) > 0 and not coalesce(i->>'size' = any (c.sizes), false) end
    limit 1;
  if bad is not null then raise exception '%: choose a size from the list.', bad; end if;

  insert into production_entries (batch_id, stage, category_id, size, quantity, rejected, missing, recovered, entry_date, created_by, created_by_name)
    select p_batch_id, p_stage, (i->>'category_id')::bigint, i->>'size', coalesce((i->>'quantity')::int, 0),
           coalesce((i->>'rejected')::int, 0), coalesce((i->>'missing')::int, 0), coalesce((i->>'recovered')::boolean, false),
           p_entry_date, auth.uid(), production_actor_name()
    from jsonb_array_elements(p_items) i;

  -- Cutting's own count confirms sublimation, and clipping's confirms stitching.
  previous := case p_stage when 'cutting' then 'sublimation' when 'clipping' then 'stitching' end;
  if previous is not null then
    update production_entries e set status = 'verified', dispute_note = null, verified_by_name = production_actor_name(), verified_at = now()
      where e.batch_id = p_batch_id and e.stage = previous and e.status <> 'verified'
        and exists (select 1 from jsonb_array_elements(p_items) i
                    where (i->>'category_id')::bigint = e.category_id and i->>'size' is not distinct from e.size);
  end if;
  perform production_check_batch(p_batch_id);
end $$;

drop function create_production_batch(text, integer, text, text, date, jsonb);
-- p_team_number is only for the owner, to set where the numbering starts.
create function create_production_batch(p_type text, p_start_stage text, p_colour text, p_picture_path text, p_notes text,
                                        p_cut_date date, p_items jsonb, p_team_number integer default null)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint; team integer;
begin
  if p_type = 'urgent' and p_start_stage <> 'sublimation' then raise exception 'Urgent work starts in sublimation.'; end if;
  if p_start_stage not in ('sublimation','cutting') or not production_can_enter(p_start_stage) then
    raise exception 'You cannot start work in this department.';
  end if;
  perform pg_advisory_xact_lock(hashtext('production_batch'));
  if p_type = 'urgent' then
    select id into new_id from production_batches where batch_type = 'urgent' and cut_date = p_cut_date for update;
  else
    if production_role() = 'owner' then team := p_team_number; end if;
    team := coalesce(team, (select coalesce(max(team_number), 0) + 1 from production_batches));
    if exists (select 1 from production_batches where team_number = team) then raise exception 'Team % already exists.', team; end if;
  end if;
  if new_id is null then
    insert into production_batches (batch_type, team_number, start_stage, colour, picture_path, notes, cut_date, created_by, created_by_name)
      values (p_type, team, p_start_stage, nullif(trim(p_colour), ''), case when p_type = 'team' then p_picture_path end,
              nullif(trim(p_notes), ''), p_cut_date, auth.uid(), production_actor_name())
      returning id into new_id;
  end if;
  perform production_insert_entries(new_id, p_start_stage, p_cut_date, p_items);
  return new_id;
end $$;

create or replace function add_production_entries(p_batch_id bigint, p_stage text, p_entry_date date, p_items jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
declare b production_batches;
begin
  if not production_can_enter(p_stage) then raise exception 'You cannot enter pieces for this department.'; end if;
  select * into b from production_batches where id = p_batch_id for update;
  if not found then raise exception 'This team no longer exists.'; end if;
  if p_stage in ('sublimation','cutting') and b.completed_at is not null then raise exception 'This team is already complete.'; end if;
  perform production_insert_entries(p_batch_id, p_stage, p_entry_date, p_items);
end $$;

create function complete_production_team(p_batch_id bigint, p_complete boolean default true) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b production_batches;
begin
  if not production_can_enter('cutting') then raise exception 'Only cutting can complete a team.'; end if;
  select * into b from production_batches where id = p_batch_id for update;
  if not found or b.batch_type <> 'team' then raise exception 'This team no longer exists.'; end if;
  if p_complete then
    if not exists (select 1 from production_entries where batch_id = p_batch_id and stage = 'cutting' and quantity > 0) then
      raise exception 'Write the cut pieces first.';
    end if;
    update production_batches set completed_at = now(), completed_by_name = production_actor_name() where id = p_batch_id and completed_at is null;
  else
    if production_role() <> 'owner' then raise exception 'Only the owner can open a complete team again.'; end if;
    if exists (select 1 from production_entries where batch_id = p_batch_id and stage = 'cutting' and status = 'verified') then
      raise exception 'Stitching has already received this team.';
    end if;
    update production_batches set completed_at = null, completed_by_name = null where id = p_batch_id;
  end if;
end $$;

create function set_production_picture(p_batch_id bigint, p_picture_path text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not (production_can_enter('cutting') or production_can_enter('sublimation')) then raise exception 'Only cutting or sublimation can add the picture.'; end if;
  update production_batches set picture_path = p_picture_path where id = p_batch_id and batch_type = 'team';
  if not found then raise exception 'This team no longer exists.'; end if;
end $$;

drop function verify_production_entry(bigint, boolean, text);
-- The receiving department writes what it counted: the same number confirms the entry, any other sends it back.
create function receive_production_entries(p_batch_id bigint, p_items jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b production_batches; e production_entries; i record; same boolean;
begin
  select * into b from production_batches where id = p_batch_id for update;
  if not found then raise exception 'This team no longer exists.'; end if;
  for i in select (x->>'id')::bigint as id, (x->>'counted')::int as counted from jsonb_array_elements(p_items) x loop
    select * into e from production_entries where id = i.id and batch_id = p_batch_id;
    if not found then raise exception 'This entry was changed. Refresh and count again.'; end if;
    if not production_can_verify(e.stage) then raise exception 'You cannot confirm this department''s pieces.'; end if;
    if e.stage = 'cutting' and b.batch_type = 'team' and b.completed_at is null then raise exception 'Cutting has not completed this team yet.'; end if;
    if e.status = 'verified' then raise exception 'These pieces were already received.'; end if;
    if i.counted is null or i.counted < 0 then raise exception 'Write how many pieces you counted.'; end if;
    same := i.counted = e.quantity;
    if not same and e.bill_id is not null then raise exception 'These pieces are already in a bill. Tell the owner.'; end if;
    update production_entries set status = case when same then 'verified' else 'disputed' end,
      dispute_note = case when same then null else 'Counted ' || i.counted end,
      verified_by_name = production_actor_name(), verified_at = now() where id = e.id;
  end loop;
  perform production_check_batch(p_batch_id);
end $$;

-- All three counts 0 deletes the entry (and the batch, once nothing is left in it).
create or replace function change_production_entry(p_entry_id bigint, p_quantity integer, p_rejected integer default 0, p_missing integer default 0)
returns void language plpgsql security definer set search_path to 'public' as $$
declare e production_entries; b production_batches; is_owner boolean := production_role() = 'owner';
begin
  select * into b from production_batches where id = (select batch_id from production_entries where id = p_entry_id) for update;
  select * into e from production_entries where id = p_entry_id;
  if not found then raise exception 'This entry no longer exists.'; end if;
  if not production_can_enter(e.stage) then raise exception 'You cannot change this department''s pieces.'; end if;
  if e.bill_id is not null then raise exception 'This entry is already in a bill.'; end if;
  if not is_owner and e.status = 'verified' then raise exception 'This entry is already confirmed. Ask the owner to change it.'; end if;
  if not is_owner and e.status = 'pending' and e.authorised_at is not null then
    raise exception 'The payment is already authorised. Ask the owner to change it.';
  end if;
  if not is_owner and e.status = 'pending' and e.stage = 'cutting' and b.completed_at is not null then
    raise exception 'This team is already complete. Ask the owner to change it.';
  end if;
  if coalesce(p_quantity, 0) = 0 and coalesce(p_rejected, 0) = 0 and coalesce(p_missing, 0) = 0 then
    delete from production_entries where id = p_entry_id;
    delete from production_batches x where x.id = e.batch_id and not exists (select 1 from production_entries where batch_id = x.id);
  else
    update production_entries set quantity = coalesce(p_quantity, 0), rejected = coalesce(p_rejected, 0), missing = coalesce(p_missing, 0),
      status = case when e.status = 'verified' then 'verified' else 'pending' end, dispute_note = null,
      authorised_at = case when is_owner then e.authorised_at end, authorised_by_name = case when is_owner then e.authorised_by_name end
      where id = p_entry_id;
  end if;
  perform production_check_batch(e.batch_id);
end $$;

-- What stitching (with clipping) earns per team. Before quality has counted it is only an estimate.
create function production_payments()
returns table (batch_id bigint, stitched integer, estimate numeric, waiting_pieces integer, waiting_amount numeric,
               authorised_pieces integer, authorised_amount numeric, paid_amount numeric, rates_missing boolean, authorised_by_name text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if coalesce(production_role(), '') not in ('owner','stitching_head','quality_head') then raise exception 'You cannot see payments.'; end if;
  return query
  with passed as (
    select e.batch_id as bid, e.quantity, e.authorised_at, e.authorised_by_name as by_name, bl.unit_payment_id,
      (select sum(r.rate) from production_entry_rates r where r.entry_id = e.id and r.stage in ('stitching','clipping')) as rate,
      (select count(*) from production_entry_rates r where r.entry_id = e.id and r.stage in ('stitching','clipping')) < 2 as no_rate
    from production_entries e left join production_bills bl on bl.id = e.bill_id
    where e.stage = 'quality' and e.quantity > 0 and e.status <> 'disputed'
  ), p as (
    select bid,
      sum(quantity) filter (where authorised_at is null) as wp, sum(quantity * rate) filter (where authorised_at is null) as wa,
      sum(quantity) filter (where authorised_at is not null) as ap, sum(quantity * rate) filter (where authorised_at is not null) as aa,
      sum(quantity * rate) filter (where unit_payment_id is not null) as pa,
      bool_or(no_rate) as nr, max(by_name) as bn
    from passed group by bid
  ), s as (
    select e.batch_id as bid, sum(e.quantity) as pcs,
      sum(e.quantity * (select sum(r.rate) from production_rates r where r.category_id = e.category_id and r.stage in ('stitching','clipping'))) as amt,
      bool_or((select count(*) from production_rates r where r.category_id = e.category_id and r.stage in ('stitching','clipping')) < 2) as nr
    from production_entries e where e.stage = 'stitching' and e.quantity > 0 group by e.batch_id
  )
  select s.bid, s.pcs::int, coalesce(s.amt, 0), coalesce(p.wp, 0)::int, coalesce(p.wa, 0), coalesce(p.ap, 0)::int, coalesce(p.aa, 0),
         coalesce(p.pa, 0), coalesce(p.nr, s.nr), p.bn
  from s left join p on p.bid = s.bid order by s.bid desc;
end $$;

-- p_pieces is what the person saw on screen, so a count that changed meanwhile is never authorised unseen.
create function authorise_production_payment(p_batch_id bigint, p_pieces integer) returns void
language plpgsql security definer set search_path to 'public' as $$
declare pcs integer; no_rate text;
begin
  if coalesce(production_role(), '') not in ('owner','quality_head') then raise exception 'Only quality can authorise a payment.'; end if;
  perform 1 from production_batches where id = p_batch_id for update;
  select coalesce(sum(quantity), 0) into pcs from production_entries
    where batch_id = p_batch_id and stage = 'quality' and quantity > 0 and authorised_at is null and status <> 'disputed';
  if pcs = 0 then raise exception 'There is nothing to authorise.'; end if;
  if pcs <> p_pieces then raise exception 'The pieces have changed. Refresh and check again.'; end if;
  select string_agg(distinct c.name, ', ') into no_rate from production_entries e join production_categories c on c.id = e.category_id
    where e.batch_id = p_batch_id and e.stage = 'quality' and e.quantity > 0 and e.authorised_at is null
      and (select count(*) from production_entry_rates r where r.entry_id = e.id) < 3;
  if no_rate is not null then raise exception 'The owner has not set the rate yet: %', no_rate; end if;
  update production_entries set authorised_at = now(), authorised_by_name = production_actor_name()
    where batch_id = p_batch_id and stage = 'quality' and quantity > 0 and authorised_at is null and status <> 'disputed';
end $$;

create function production_payable(p_cutoff date) returns setof production_entries
language sql stable security definer set search_path to 'public' as $$
  select * from production_entries e where e.bill_id is null and e.entry_date <= p_cutoff and e.quantity > 0
    and ((e.stage = 'cutting' and e.status = 'verified') or (e.stage = 'quality' and e.authorised_at is not null and e.status <> 'disputed'));
$$;

create or replace function create_production_bill(p_cutoff date) returns bigint
language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint; ids bigint[]; pcs integer; amt numeric; missing_rates text;
begin
  if not is_app_user() then raise exception 'Only the owner can make a bill.'; end if;
  if extract(isodow from p_cutoff) <> 5 then raise exception 'The bill must end on a Friday.'; end if;
  perform pg_advisory_xact_lock(hashtext('production_bill'));
  perform 1 from production_entries where bill_id is null for update;
  select array_agg(id) into ids from production_payable(p_cutoff);
  if ids is null then raise exception 'There are no authorised pieces to bill up to this Friday.'; end if;
  select string_agg(distinct c.name || ' (' || s.stage || ')', ', ') into missing_rates
    from production_entries e join production_categories c on c.id = e.category_id
    join unnest(array['cutting','stitching','clipping','quality']) s(stage) on production_paid_at(s.stage) = e.stage
    left join production_entry_rates r on r.entry_id = e.id and r.stage = s.stage
    where e.id = any (ids) and r.entry_id is null;
  if missing_rates is not null then raise exception 'Set the rate first for: %', missing_rates; end if;
  select sum(e.quantity), sum(e.quantity * r.rate) into pcs, amt
    from production_entries e join production_entry_rates r on r.entry_id = e.id where e.id = any (ids);
  insert into production_bills (cutoff_date, pay_date, total_pieces, total_amount, created_by_name)
    values (p_cutoff, p_cutoff + 1, pcs, amt, production_actor_name()) returning id into new_id;
  update production_entries set bill_id = new_id where id = any (ids);
  return new_id;
end $$;

revoke execute on function production_payable(date) from public, anon, authenticated;
revoke execute on function create_production_batch(text, text, text, text, text, date, jsonb, integer), complete_production_team(bigint, boolean),
  set_production_picture(bigint, text), receive_production_entries(bigint, jsonb), production_payments(),
  authorise_production_payment(bigint, integer) from public, anon;
grant execute on function create_production_batch(text, text, text, text, text, date, jsonb, integer), complete_production_team(bigint, boolean),
  set_production_picture(bigint, text), receive_production_entries(bigint, jsonb), production_payments(),
  authorise_production_payment(bigint, integer) to authenticated;
