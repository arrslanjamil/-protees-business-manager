-- Stitching reports pieces of a team that are short, with the reason. They stay with the team, which stays open in
-- stitching until cutting makes them again (or the owner lets the team go on without them).

create table production_shortages (
  id bigint generated always as identity primary key,
  batch_id bigint not null references production_batches(id) on delete cascade,
  category_id bigint not null references production_categories(id),
  size text,
  quantity integer not null check (quantity > 0),
  -- true: cutting sent fewer than it wrote. false: the pieces came, but could not be used.
  came_less boolean not null,
  reason text not null check (trim(reason) <> ''),
  -- Pieces the owner let the team go on without. Quality can still add them back later, like held pieces.
  waived integer not null default 0 check (waived between 0 and quantity),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index production_shortages_batch_idx on production_shortages (batch_id);
alter table production_shortages enable row level security;
create policy "production staff read" on production_shortages for select to authenticated using (production_role() is not null);
revoke all on production_shortages from anon, authenticated;
grant select on production_shortages to authenticated;

-- Pieces cutting made again to replace short ones.
alter table production_entries add column remake boolean not null default false;
alter table production_entries add constraint production_entries_remake check (not remake or stage = 'cutting');

-- Entries and shortages of a batch side by side; a shortage has the stage 'short'.
create function production_pieces(p_batch_id bigint)
returns table (category_id bigint, size text, stage text, quantity integer, rejected integer, missing integer, status text,
               recovered boolean, remake boolean, came_less boolean, waived integer)
language sql stable security definer set search_path to 'public' as $$
  select category_id, size, stage, quantity, rejected, missing, status, recovered, remake, false, 0 from production_entries where batch_id = p_batch_id
  union all
  select category_id, size, 'short', quantity, 0, 0, 'verified', false, false, came_less, waived from production_shortages where batch_id = p_batch_id
$$;

create or replace function production_stage_closed(p_batch_id bigint, p_stage text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare b production_batches; previous text := case p_stage when 'stitching' then 'cutting' when 'clipping' then 'stitching' when 'quality' then 'clipping' end;
begin
  select * into b from production_batches where id = p_batch_id;
  if b.batch_type = 'urgent' or p_stage = 'sublimation' then return true; end if;
  if p_stage = 'cutting' then return b.completed_at is not null; end if;
  if not production_stage_closed(p_batch_id, previous) then return false; end if;
  return not exists (
    select 1 from production_pieces(p_batch_id) p group by p.category_id, p.size
    having (p_stage <> 'clipping' and bool_or(p.stage = previous and p.quantity > 0 and p.status <> 'verified'))
      or sum(case when p.stage = previous then p.quantity
                  when p.stage = p_stage and not p.recovered then -(p.quantity + p.rejected + p.missing)
                  when p.stage = 'short' and p_stage = 'stitching' and not p.came_less then -p.quantity else 0 end) > 0
      or (p_stage = 'stitching' and sum(case when p.stage = 'short' then p.quantity - p.waived when p.remake then -p.quantity else 0 end) > 0));
end $$;

create or replace function production_check_batch(p_batch_id bigint) returns void
language plpgsql security definer set search_path to 'public' as $$
declare r record; printed_first boolean;
begin
  select start_stage = 'sublimation' into printed_first from production_batches where id = p_batch_id;
  for r in
    with t as (
      select p.category_id, p.size,
        coalesce(sum(p.quantity) filter (where p.stage = 'sublimation'), 0) as printed,
        coalesce(sum(p.quantity + p.missing) filter (where p.stage = 'cutting' and not p.remake), 0) as cut_used,
        coalesce(sum(p.quantity) filter (where p.stage = 'cutting' and p.status = 'verified'), 0) as cut_in,
        coalesce(sum(p.quantity) filter (where p.remake), 0) as remade,
        coalesce(sum(p.quantity - p.waived) filter (where p.stage = 'short'), 0) as short,
        coalesce(sum(p.quantity + p.missing) filter (where p.stage = 'stitching' or (p.stage = 'short' and not p.came_less)), 0) as stitch_used,
        coalesce(sum(p.quantity) filter (where p.stage = 'stitching'), 0) as stitched,
        coalesce(sum(p.quantity + p.missing) filter (where p.stage = 'clipping'), 0) as clip_used,
        coalesce(sum(p.quantity) filter (where p.stage = 'clipping' and p.status = 'verified'), 0) as clip_in,
        coalesce(sum(p.quantity + p.rejected + p.missing) filter (where p.stage = 'quality' and not p.recovered), 0) as checked,
        coalesce(sum(p.rejected + p.missing) filter (where p.stage in ('stitching','clipping','quality')), 0) + sum(p.waived) as held,
        coalesce(sum(p.quantity) filter (where p.recovered), 0) as added_back
      from production_pieces(p_batch_id) p group by p.category_id, p.size
    )
    select c.name || coalesce(' ' || t.size, '') as name, t.* from t join production_categories c on c.id = t.category_id
  loop
    if printed_first and r.cut_used > r.printed then
      raise exception '%: cutting has % pieces but sublimation gave only %.', r.name, r.cut_used, r.printed;
    elsif r.remade > r.short then
      raise exception '%: only % pieces are short.', r.name, r.short;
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

  insert into production_entries (batch_id, stage, category_id, size, quantity, rejected, missing, recovered, remake, entry_date, created_by, created_by_name)
    select p_batch_id, p_stage, (i->>'category_id')::bigint, i->>'size', coalesce((i->>'quantity')::int, 0),
           coalesce((i->>'rejected')::int, 0), coalesce((i->>'missing')::int, 0), coalesce((i->>'recovered')::boolean, false),
           coalesce((i->>'remake')::boolean, false), p_entry_date, auth.uid(), production_actor_name()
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

drop function add_production_entries(bigint, text, date, jsonb);
-- Stitching's items can carry `short`: pieces of a team that came but cannot be used, for p_reason.
create function add_production_entries(p_batch_id bigint, p_stage text, p_entry_date date, p_items jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare b production_batches; pieces jsonb := p_items; remakes integer;
begin
  if not production_can_enter(p_stage) then raise exception 'You cannot enter pieces for this department.'; end if;
  select * into b from production_batches where id = p_batch_id for update;
  if not found then raise exception 'This team no longer exists.'; end if;
  select count(*) into remakes from jsonb_array_elements(p_items) i where coalesce((i->>'remake')::boolean, false);
  if p_stage in ('sublimation','cutting') and b.completed_at is not null and remakes < jsonb_array_length(p_items) then
    raise exception 'This team is already closed in cutting.';
  end if;
  -- Stitching and quality can only use pieces they received, which already needs the department before to be closed.
  if p_stage = 'clipping' and not production_stage_closed(p_batch_id, 'stitching') then raise exception 'Stitching has not closed this team yet.'; end if;

  if exists (select 1 from jsonb_array_elements(p_items) i where coalesce((i->>'short')::int, 0) <> 0) then
    if p_stage <> 'stitching' or b.batch_type <> 'team' then raise exception 'Only stitching can report short pieces of a team.'; end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'Choose the reason.'; end if;
    insert into production_shortages (batch_id, category_id, size, quantity, came_less, reason, created_by_name)
      select p_batch_id, (i->>'category_id')::bigint, i->>'size', (i->>'short')::int, false, trim(p_reason), production_actor_name()
      from jsonb_array_elements(p_items) i where coalesce((i->>'short')::int, 0) <> 0;
    select jsonb_agg(i) into pieces from jsonb_array_elements(p_items) i
      where coalesce((i->>'quantity')::int, 0) + coalesce((i->>'missing')::int, 0) <> 0;
  end if;
  if pieces is null then perform production_check_batch(p_batch_id);
  else perform production_insert_entries(p_batch_id, p_stage, p_entry_date, pieces); end if;
end $$;

drop function receive_production_entries(bigint, jsonb);
-- The receiving department writes what it counted: the same number confirms the entry. When stitching counts fewer pieces of
-- a team and gives a reason, it takes what came and the rest is short. Any other number sends the entry back.
create function receive_production_entries(p_batch_id bigint, p_items jsonb, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b production_batches; e production_entries; i record; same boolean;
begin
  select * into b from production_batches where id = p_batch_id for update;
  if not found then raise exception 'This team no longer exists.'; end if;
  for i in select (x->>'id')::bigint as id, (x->>'counted')::int as counted from jsonb_array_elements(p_items) x loop
    select * into e from production_entries where id = i.id and batch_id = p_batch_id;
    if not found then raise exception 'This entry was changed. Refresh and count again.'; end if;
    if not production_can_verify(e.stage) then raise exception 'You cannot confirm this department''s pieces.'; end if;
    if not production_stage_closed(p_batch_id, e.stage) then raise exception '% has not closed this team yet.', initcap(e.stage); end if;
    if e.status = 'verified' then raise exception 'These pieces were already received.'; end if;
    if i.counted is null or i.counted < 0 then raise exception 'Write how many pieces you counted.'; end if;
    same := i.counted = e.quantity;
    if not same and e.bill_id is not null then raise exception 'These pieces are already in a bill. Tell the owner.'; end if;
    if b.batch_type = 'team' and e.stage = 'cutting' and i.counted between 1 and e.quantity - 1 and coalesce(trim(p_reason), '') <> '' then
      -- Remade pieces are already short; fewer of them simply leaves more to make.
      if not e.remake then
        insert into production_shortages (batch_id, category_id, size, quantity, came_less, reason, created_by_name)
          values (p_batch_id, e.category_id, e.size, e.quantity - i.counted, true, trim(p_reason), production_actor_name());
      end if;
      update production_entries set quantity = i.counted where id = e.id;
      same := true;
    end if;
    update production_entries set status = case when same then 'verified' else 'disputed' end,
      dispute_note = case when same then null else 'Counted ' || i.counted end,
      verified_by_name = production_actor_name(), verified_at = now() where id = e.id;
  end loop;
  perform production_check_batch(p_batch_id);
end $$;

-- 'found': stitching has the pieces after all. 'waive': the owner lets the team go on without them. No category means all of them.
create function settle_production_shortage(p_batch_id bigint, p_action text, p_category_id bigint default null, p_size text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare k record; s production_shortages; still integer; take integer; settled boolean := false;
begin
  if p_action = 'waive' then
    if production_role() is distinct from 'owner' then raise exception 'Only the owner can let a team go on without its short pieces.'; end if;
  elsif p_action <> 'found' or not production_can_enter('stitching') then
    raise exception 'Only stitching can say that short pieces were found.';
  end if;
  perform 1 from production_batches where id = p_batch_id for update;
  for k in select p.category_id, p.size, sum(case when p.stage = 'short' then p.quantity - p.waived when p.remake then -p.quantity else 0 end) as short
           from production_pieces(p_batch_id) p
           where p_category_id is null or (p.category_id = p_category_id and p.size is not distinct from p_size)
           group by p.category_id, p.size loop
    still := k.short;
    for s in select * from production_shortages where batch_id = p_batch_id and category_id = k.category_id and size is not distinct from k.size order by id desc loop
      take := least(still, s.quantity - s.waived);
      continue when take <= 0;
      settled := true;
      still := still - take;
      if p_action = 'waive' then
        update production_shortages set waived = waived + take where id = s.id;
      else
        if take = s.quantity then delete from production_shortages where id = s.id;
        else update production_shortages set quantity = quantity - take where id = s.id; end if;
        if s.came_less then
          insert into production_entries (batch_id, stage, category_id, size, quantity, status, entry_date, created_by, created_by_name, verified_by_name, verified_at)
            values (p_batch_id, 'cutting', s.category_id, s.size, take, 'verified', current_date, auth.uid(), production_actor_name(), production_actor_name(), now());
        end if;
      end if;
    end loop;
  end loop;
  if not settled then raise exception 'These pieces are not short any more. Refresh.'; end if;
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
  if not is_owner and e.status = 'pending' and e.stage = 'cutting' and not e.remake and b.completed_at is not null then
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

revoke execute on function production_pieces(bigint) from public, anon, authenticated;
revoke execute on function add_production_entries(bigint, text, date, jsonb, text), receive_production_entries(bigint, jsonb, text),
  settle_production_shortage(bigint, text, bigint, text) from public, anon;
grant execute on function add_production_entries(bigint, text, date, jsonb, text), receive_production_entries(bigint, jsonb, text),
  settle_production_shortage(bigint, text, bigint, text) to authenticated;
