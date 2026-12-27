-- Cutting can send printed pieces that cannot be cut (front or back missing, bad print) back to sublimation, with the
-- reason. They stay under their own day or team, sublimation prints them again, and cutting gets them there.

alter table production_shortages add column stage text not null default 'stitching' check (stage in ('cutting','stitching'));
comment on column production_shortages.stage is 'The department that is short. Sublimation makes up for cutting, cutting for stitching.';
alter table production_entries drop constraint production_entries_remake;
alter table production_entries add constraint production_entries_remake check (not remake or stage in ('sublimation','cutting'));

-- Entries and shortages of a batch side by side; a shortage has the stage 'short_cutting' or 'short_stitching'.
create or replace function production_pieces(p_batch_id bigint)
returns table (category_id bigint, size text, stage text, quantity integer, rejected integer, missing integer, status text,
               recovered boolean, remake boolean, came_less boolean, waived integer)
language sql stable security definer set search_path to 'public' as $$
  select category_id, size, stage, quantity, rejected, missing, status, recovered, remake, false, 0 from production_entries where batch_id = p_batch_id
  union all
  select category_id, size, 'short_' || stage, quantity, 0, 0, 'verified', false, false, came_less, waived from production_shortages where batch_id = p_batch_id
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
                  when p.stage = 'short_stitching' and p_stage = 'stitching' and not p.came_less then -p.quantity else 0 end) > 0
      or (p_stage = 'stitching' and sum(case when p.stage = 'short_stitching' then p.quantity - p.waived when p.stage = 'cutting' and p.remake then -p.quantity else 0 end) > 0));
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
        coalesce(sum(p.quantity) filter (where p.stage = 'sublimation' and p.remake), 0) as reprinted,
        coalesce(sum(p.quantity - p.waived) filter (where p.stage = 'short_cutting'), 0) as to_print,
        coalesce(sum(p.quantity + p.missing) filter (where (p.stage = 'cutting' and not p.remake) or p.stage = 'short_cutting'), 0) as cut_used,
        coalesce(sum(p.quantity) filter (where p.stage = 'cutting' and p.status = 'verified'), 0) as cut_in,
        coalesce(sum(p.quantity) filter (where p.stage = 'cutting' and p.remake), 0) as remade,
        coalesce(sum(p.quantity - p.waived) filter (where p.stage = 'short_stitching'), 0) as short,
        coalesce(sum(p.quantity + p.missing) filter (where p.stage = 'stitching' or (p.stage = 'short_stitching' and not p.came_less)), 0) as stitch_used,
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
    elsif r.reprinted > r.to_print then
      raise exception '%: only % pieces have to be printed again.', r.name, r.to_print;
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

-- Items can carry `short`: pieces that came but cannot be used, for p_reason.
create or replace function add_production_entries(p_batch_id bigint, p_stage text, p_entry_date date, p_items jsonb, p_reason text default null)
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
    if not ((p_stage = 'stitching' and b.batch_type = 'team') or (p_stage = 'cutting' and b.start_stage = 'sublimation')) then
      raise exception 'Short pieces cannot be reported here.';
    end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'Choose the reason.'; end if;
    insert into production_shortages (batch_id, stage, category_id, size, quantity, came_less, reason, created_by_name)
      select p_batch_id, p_stage, (i->>'category_id')::bigint, i->>'size', (i->>'short')::int, false, trim(p_reason), production_actor_name()
      from jsonb_array_elements(p_items) i where coalesce((i->>'short')::int, 0) <> 0;
    select jsonb_agg(i) into pieces from jsonb_array_elements(p_items) i
      where coalesce((i->>'quantity')::int, 0) + coalesce((i->>'missing')::int, 0) <> 0;
  end if;
  if pieces is null then perform production_check_batch(p_batch_id);
  else perform production_insert_entries(p_batch_id, p_stage, p_entry_date, pieces); end if;
end $$;

create or replace function complete_production_team(p_batch_id bigint, p_complete boolean default true) returns void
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
    if exists (select 1 from production_pieces(p_batch_id) p group by p.category_id, p.size
               having sum(case when p.stage = 'sublimation' then p.quantity when p.stage in ('cutting','short_cutting') then -(p.quantity + p.missing) else 0 end) > 0) then
      raise exception 'Some printed pieces are not cut yet. Cut them or send them back to sublimation first.';
    end if;
    if exists (select 1 from production_pieces(p_batch_id) p group by p.category_id, p.size
               having sum(case when p.stage = 'short_cutting' then p.quantity - p.waived when p.stage = 'sublimation' and p.remake then -p.quantity else 0 end) > 0) then
      raise exception 'Some pieces are being printed again. Wait for them first.';
    end if;
    update production_batches set completed_at = now(), completed_by_name = production_actor_name() where id = p_batch_id and completed_at is null;
  else
    if production_role() <> 'owner' then raise exception 'Only the owner can open a closed team again.'; end if;
    if exists (select 1 from production_entries where batch_id = p_batch_id and stage = 'cutting' and status = 'verified') then
      raise exception 'Stitching has already received this team.';
    end if;
    update production_batches set completed_at = null, completed_by_name = null where id = p_batch_id;
  end if;
end $$;

drop function settle_production_shortage(bigint, text, bigint, text);
-- 'found': the department p_stage has the pieces after all. 'waive': the owner goes on without them. No category means all of them.
create function settle_production_shortage(p_batch_id bigint, p_action text, p_category_id bigint default null, p_size text default null,
                                           p_stage text default 'stitching') returns void
language plpgsql security definer set search_path to 'public' as $$
declare k record; s production_shortages; still integer; take integer; settled boolean := false;
begin
  if p_action = 'waive' then
    if production_role() is distinct from 'owner' then raise exception 'Only the owner can let a team go on without its short pieces.'; end if;
  elsif p_action <> 'found' or p_stage not in ('cutting','stitching') or not production_can_enter(p_stage) then
    raise exception 'Only the department that reported the pieces can say they were found.';
  end if;
  perform 1 from production_batches where id = p_batch_id for update;
  for k in select p.category_id, p.size, sum(case when p.stage = 'short_' || p_stage then p.quantity - p.waived
                                                       when p.remake and p.stage = case p_stage when 'cutting' then 'sublimation' else 'cutting' end then -p.quantity else 0 end) as short
           from production_pieces(p_batch_id) p
           where p_category_id is null or (p.category_id = p_category_id and p.size is not distinct from p_size)
           group by p.category_id, p.size loop
    still := k.short;
    for s in select * from production_shortages where batch_id = p_batch_id and stage = p_stage and category_id = k.category_id and size is not distinct from k.size order by id desc loop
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

revoke execute on function settle_production_shortage(bigint, text, bigint, text, text) from public, anon;
grant execute on function settle_production_shortage(bigint, text, bigint, text, text) to authenticated;
