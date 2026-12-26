-- Unit production: cutting -> stitching -> clipping -> quality -> warehouse, piece counts per category,
-- each department's count confirmed by the next one, and a weekly bill (Friday cutoff, Saturday payment).
-- Department staff only read these tables; every write goes through the functions below.

alter table profiles add column if not exists username text;
create unique index if not exists profiles_username_key on profiles (username) where username is not null;

create or replace function resolve_login_email(p_username text) returns text
language sql stable security definer set search_path to 'public' as $$
  select email from (
    select email, 1 as pri from app_users where username = lower(trim(p_username))
    union all
    select u.email::text, 2 from profiles p join auth.users u on u.id = p.id
      where p.username = lower(trim(p_username)) and p.role is not null
  ) x order by pri limit 1;
$$;

create or replace function production_role() returns text
language sql stable security definer set search_path to 'public' as $$
  select case when is_app_user() then 'owner' else factory_role() end;
$$;

create table production_categories (
  id bigint generated always as identity primary key,
  name text not null unique,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
insert into production_categories (name, sort_order) values
  ('Men''s Hoodie', 1), ('Girls'' Hoodie', 2), ('Boys'' Hoodie', 3), ('Sweat Shirt', 4), ('T-Shirt', 5), ('Frock', 6);

create table production_rates (
  category_id bigint not null references production_categories(id) on delete cascade,
  stage text not null check (stage in ('cutting','stitching','clipping','quality')),
  rate numeric(10,2) not null check (rate >= 0),
  updated_at timestamptz not null default now(),
  primary key (category_id, stage)
);

create table production_batches (
  id bigint generated always as identity primary key,
  batch_type text not null check (batch_type in ('urgent','team')),
  team_number integer check (team_number > 0),
  picture_path text,
  notes text,
  cut_date date not null,
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  check ((batch_type = 'team') = (team_number is not null))
);
create unique index production_batches_team_number_key on production_batches (team_number) where team_number is not null;

create table production_bills (
  id bigint generated always as identity primary key,
  cutoff_date date not null,
  pay_date date not null,
  total_pieces integer not null,
  total_amount numeric(12,2) not null,
  unit_payment_id bigint references unit_payments(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);

create table production_entries (
  id bigint generated always as identity primary key,
  batch_id bigint not null references production_batches(id) on delete cascade,
  stage text not null check (stage in ('cutting','stitching','clipping','quality')),
  category_id bigint not null references production_categories(id),
  quantity integer not null check (quantity >= 0),
  rejected integer not null default 0 check (rejected >= 0),
  entry_date date not null,
  status text not null default 'pending' check (status in ('pending','verified','disputed')),
  dispute_note text,
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  verified_by_name text,
  verified_at timestamptz,
  bill_id bigint references production_bills(id) on delete set null,
  check (quantity + rejected > 0),
  check (stage = 'quality' or rejected = 0)
);
create index production_entries_batch_idx on production_entries (batch_id);
create index production_entries_unbilled_idx on production_entries (entry_date) where bill_id is null;

-- The rate is frozen per entry, kept apart from production_entries so department logins cannot read it.
create table production_entry_rates (
  entry_id bigint primary key references production_entries(id) on delete cascade,
  rate numeric(10,2) not null
);

alter table production_categories enable row level security;
alter table production_rates enable row level security;
alter table production_batches enable row level security;
alter table production_bills enable row level security;
alter table production_entries enable row level security;
alter table production_entry_rates enable row level security;

create policy "production staff read" on production_categories for select to authenticated using (production_role() is not null);
create policy "owners write" on production_categories for all to authenticated using (is_app_user()) with check (is_app_user());
create policy "owners only" on production_rates for all to authenticated using (is_app_user()) with check (is_app_user());
create policy "production staff read" on production_batches for select to authenticated using (production_role() is not null);
create policy "production staff read" on production_entries for select to authenticated using (production_role() is not null);
create policy "owners read" on production_entry_rates for select to authenticated using (is_app_user());
create policy "owners read" on production_bills for select to authenticated using (is_app_user());

create or replace function production_actor_name() returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(current_app_username(), (select name from profiles where id = auth.uid()));
$$;

create or replace function production_freeze_rate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into production_entry_rates (entry_id, rate)
    select new.id, r.rate from production_rates r where r.category_id = new.category_id and r.stage = new.stage
    on conflict (entry_id) do nothing;
  return new;
end $$;
create trigger production_entries_freeze_rate after insert on production_entries
  for each row execute function production_freeze_rate();

-- Work entered before a rate existed takes the first rate that is set; later changes only affect new work.
create or replace function production_fill_missing_rates() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  insert into production_entry_rates (entry_id, rate)
    select e.id, new.rate from production_entries e
    where e.category_id = new.category_id and e.stage = new.stage and e.bill_id is null
    on conflict (entry_id) do nothing;
  return new;
end $$;
create trigger production_rates_fill_missing after insert or update on production_rates
  for each row execute function production_fill_missing_rates();

create or replace function production_can_enter(p_stage text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(case production_role()
    when 'owner' then true
    when 'cutting_head' then p_stage = 'cutting'
    when 'stitching_head' then p_stage in ('stitching','clipping')
    when 'quality_head' then p_stage = 'quality'
    else false end, false);
$$;

create or replace function production_can_verify(p_stage text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(case production_role()
    when 'owner' then true
    when 'stitching_head' then p_stage = 'cutting'
    when 'quality_head' then p_stage in ('stitching','clipping')
    when 'store_manager' then p_stage = 'quality'
    else false end, false);
$$;

-- No department may send out more than it received. Received = confirmed pieces from the previous
-- department; stitching -> clipping is one login, so clipping may use stitched pieces right away.
create or replace function production_check_batch(p_batch_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  for r in
    with t as (
      select category_id,
        coalesce(sum(quantity) filter (where stage = 'cutting' and status = 'verified'), 0) as cut_in,
        coalesce(sum(quantity) filter (where stage = 'stitching'), 0) as stitched,
        coalesce(sum(quantity) filter (where stage = 'clipping'), 0) as clipped,
        coalesce(sum(quantity) filter (where stage = 'clipping' and status = 'verified'), 0) as clip_in,
        coalesce(sum(quantity + rejected) filter (where stage = 'quality'), 0) as checked
      from production_entries where batch_id = p_batch_id group by category_id
    )
    select c.name, t.* from t join production_categories c on c.id = t.category_id
  loop
    if r.stitched > r.cut_in then
      raise exception '%: stitching has % pieces but only % were received from cutting.', r.name, r.stitched, r.cut_in;
    elsif r.clipped > r.stitched then
      raise exception '%: clipping has % pieces but only % were stitched.', r.name, r.clipped, r.stitched;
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
  insert into production_entries (batch_id, stage, category_id, quantity, rejected, entry_date, created_by, created_by_name)
    select p_batch_id, p_stage, (i->>'category_id')::bigint, coalesce((i->>'quantity')::int, 0),
           coalesce((i->>'rejected')::int, 0), p_entry_date, auth.uid(), production_actor_name()
    from jsonb_array_elements(p_items) i;
  perform production_check_batch(p_batch_id);
end $$;

create or replace function create_production_batch(p_type text, p_team_number integer, p_picture_path text, p_notes text, p_cut_date date, p_items jsonb)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint;
begin
  if not production_can_enter('cutting') then raise exception 'Only cutting can add a new batch.'; end if;
  if p_type = 'team' and p_team_number is null then raise exception 'Enter the team number.'; end if;
  if p_type = 'team' and exists (select 1 from production_batches where team_number = p_team_number) then
    raise exception 'Team % already exists. Use another number.', p_team_number;
  end if;
  insert into production_batches (batch_type, team_number, picture_path, notes, cut_date, created_by, created_by_name)
    values (p_type, case when p_type = 'team' then p_team_number end, p_picture_path, nullif(trim(p_notes), ''), p_cut_date, auth.uid(), production_actor_name())
    returning id into new_id;
  perform production_insert_entries(new_id, 'cutting', p_cut_date, p_items);
  return new_id;
end $$;

create or replace function add_production_entries(p_batch_id bigint, p_stage text, p_entry_date date, p_items jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not production_can_enter(p_stage) then raise exception 'You cannot enter pieces for this department.'; end if;
  perform 1 from production_batches where id = p_batch_id for update;
  if not found then raise exception 'This batch no longer exists.'; end if;
  perform production_insert_entries(p_batch_id, p_stage, p_entry_date, p_items);
end $$;

create or replace function verify_production_entry(p_entry_id bigint, p_ok boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare e production_entries;
begin
  perform 1 from production_batches where id = (select batch_id from production_entries where id = p_entry_id) for update;
  select * into e from production_entries where id = p_entry_id;
  if not found then raise exception 'This entry no longer exists.'; end if;
  if not production_can_verify(e.stage) then raise exception 'You cannot confirm this department''s pieces.'; end if;
  if e.bill_id is not null then raise exception 'This entry is already in a bill.'; end if;
  if e.status = 'verified' and production_role() <> 'owner' then raise exception 'This entry is already confirmed.'; end if;
  if not p_ok and nullif(trim(p_note), '') is null then raise exception 'Write what is wrong with the count.'; end if;
  update production_entries set
    status = case when p_ok then 'verified' else 'disputed' end,
    dispute_note = case when p_ok then null else trim(p_note) end,
    verified_by_name = production_actor_name(), verified_at = now()
    where id = p_entry_id;
  perform production_check_batch(e.batch_id);
end $$;

-- p_quantity and p_rejected both 0 deletes the entry (and the batch, once nothing is left in it).
create or replace function change_production_entry(p_entry_id bigint, p_quantity integer, p_rejected integer default 0)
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
  if coalesce(p_quantity, 0) = 0 and coalesce(p_rejected, 0) = 0 then
    delete from production_entries where id = p_entry_id;
    delete from production_batches b where b.id = e.batch_id and not exists (select 1 from production_entries where batch_id = b.id);
  else
    update production_entries set quantity = coalesce(p_quantity, 0), rejected = coalesce(p_rejected, 0),
      status = case when e.status = 'verified' then 'verified' else 'pending' end, dispute_note = null
      where id = p_entry_id;
  end if;
  perform production_check_batch(e.batch_id);
end $$;

create or replace function create_production_bill(p_cutoff date) returns bigint
language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint; pcs integer; amt numeric; missing text;
begin
  if not is_app_user() then raise exception 'Only the owner can make a bill.'; end if;
  if extract(isodow from p_cutoff) <> 5 then raise exception 'The bill must end on a Friday.'; end if;
  perform pg_advisory_xact_lock(hashtext('production_bill'));
  perform 1 from production_entries where bill_id is null and status = 'verified' and entry_date <= p_cutoff for update;
  select string_agg(distinct c.name || ' (' || e.stage || ')', ', ') into missing
    from production_entries e join production_categories c on c.id = e.category_id
    left join production_entry_rates r on r.entry_id = e.id
    where e.bill_id is null and e.status = 'verified' and e.entry_date <= p_cutoff and r.entry_id is null;
  if missing is not null then raise exception 'Set the rate first for: %', missing; end if;
  select coalesce(sum(e.quantity), 0), coalesce(sum(e.quantity * r.rate), 0) into pcs, amt
    from production_entries e join production_entry_rates r on r.entry_id = e.id
    where e.bill_id is null and e.status = 'verified' and e.entry_date <= p_cutoff;
  if pcs = 0 then raise exception 'There are no confirmed pieces to bill up to this Friday.'; end if;
  insert into production_bills (cutoff_date, pay_date, total_pieces, total_amount, created_by_name)
    values (p_cutoff, p_cutoff + 1, pcs, amt, production_actor_name()) returning id into new_id;
  update production_entries set bill_id = new_id where bill_id is null and status = 'verified' and entry_date <= p_cutoff;
  return new_id;
end $$;

create or replace function delete_production_bill(p_bill_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_app_user() then raise exception 'Only the owner can remove a bill.'; end if;
  if exists (select 1 from production_bills where id = p_bill_id and unit_payment_id is not null) then
    raise exception 'This bill is already paid. Delete the payment first.';
  end if;
  delete from production_bills where id = p_bill_id;
end $$;

create or replace function mark_production_bill_paid(p_bill_id bigint, p_unit_payment_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_app_user() then raise exception 'Only the owner can pay a bill.'; end if;
  update production_bills set unit_payment_id = p_unit_payment_id where id = p_bill_id and unit_payment_id is null;
  if not found then raise exception 'This bill is already paid or no longer exists.'; end if;
end $$;

revoke execute on function production_check_batch(bigint), production_insert_entries(bigint, text, date, jsonb),
  production_freeze_rate(), production_fill_missing_rates() from public, anon, authenticated;
revoke execute on function create_production_batch(text, integer, text, text, date, jsonb), add_production_entries(bigint, text, date, jsonb),
  verify_production_entry(bigint, boolean, text), change_production_entry(bigint, integer, integer), create_production_bill(date),
  delete_production_bill(bigint), mark_production_bill_paid(bigint, bigint) from public, anon;
grant execute on function create_production_batch(text, integer, text, text, date, jsonb), add_production_entries(bigint, text, date, jsonb),
  verify_production_entry(bigint, boolean, text), change_production_entry(bigint, integer, integer), create_production_bill(date),
  delete_production_bill(bigint), mark_production_bill_paid(bigint, bigint) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('production-pictures', 'production-pictures', false, 5242880, array['image/jpeg','image/png','image/webp']) on conflict (id) do nothing;
create policy "production staff view pictures" on storage.objects for select to authenticated
  using (bucket_id = 'production-pictures' and production_role() is not null);
create policy "cutting adds pictures" on storage.objects for insert to authenticated
  with check (bucket_id = 'production-pictures' and production_can_enter('cutting'));
