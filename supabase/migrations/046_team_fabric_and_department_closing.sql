-- 1. A team is cotton (with a colour) or polyester (with a picture). Cutting can add either.
-- 2. A team moves one department at a time. A department is closed once every piece that came in is written as
--    done, rejected or held; until then the team stays open there and the next department cannot touch it.

alter table production_batches add column fabric text check (fabric in ('cotton','polyester'));
update production_batches set fabric = case when start_stage = 'sublimation' then 'polyester' else 'cotton' end where batch_type = 'team';
alter table production_batches add constraint production_batches_fabric check ((batch_type = 'team') = (fabric is not null));
alter table production_batches add constraint production_batches_colour check (colour is null or fabric = 'cotton');

-- Urgent work is not held back: its pieces move on as they are done. Mirrored by isClosed in src/lib/production.ts.
create function production_stage_closed(p_batch_id bigint, p_stage text) returns boolean
language plpgsql stable security definer set search_path to 'public' as $$
declare b production_batches; previous text := case p_stage when 'stitching' then 'cutting' when 'clipping' then 'stitching' when 'quality' then 'clipping' end;
begin
  select * into b from production_batches where id = p_batch_id;
  if b.batch_type = 'urgent' or p_stage = 'sublimation' then return true; end if;
  if p_stage = 'cutting' then return b.completed_at is not null; end if;
  if not production_stage_closed(p_batch_id, previous) then return false; end if;
  return not exists (
    select 1 from production_entries where batch_id = p_batch_id group by category_id, size
    having (p_stage <> 'clipping' and bool_or(stage = previous and quantity > 0 and status <> 'verified'))
      or sum(case when stage = previous then quantity when stage = p_stage and not recovered then -(quantity + rejected + missing) else 0 end) > 0);
end $$;

drop function create_production_batch(text, text, text, text, text, date, jsonb, integer);
-- p_team_number is only for the owner, to set where the numbering starts.
create function create_production_batch(p_type text, p_start_stage text, p_colour text, p_picture_path text, p_notes text,
                                        p_cut_date date, p_items jsonb, p_team_number integer default null, p_fabric text default null)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare new_id bigint; team integer; cloth text;
begin
  if p_type = 'urgent' and p_start_stage <> 'sublimation' then raise exception 'Urgent work starts in sublimation.'; end if;
  if p_start_stage not in ('sublimation','cutting') or not production_can_enter(p_start_stage) then
    raise exception 'You cannot start work in this department.';
  end if;
  perform pg_advisory_xact_lock(hashtext('production_batch'));
  if p_type = 'urgent' then
    select id into new_id from production_batches where batch_type = 'urgent' and cut_date = p_cut_date for update;
  else
    -- Sublimation only prints polyester.
    cloth := case when p_start_stage = 'sublimation' then 'polyester' else coalesce(p_fabric, 'cotton') end;
    if production_role() = 'owner' then team := p_team_number; end if;
    team := coalesce(team, (select coalesce(max(team_number), 0) + 1 from production_batches));
    if exists (select 1 from production_batches where team_number = team) then raise exception 'Team % already exists.', team; end if;
  end if;
  if new_id is null then
    insert into production_batches (batch_type, team_number, start_stage, fabric, colour, picture_path, notes, cut_date, created_by, created_by_name)
      values (p_type, team, p_start_stage, cloth, case when cloth = 'cotton' then nullif(trim(p_colour), '') end,
              case when p_type = 'team' then p_picture_path end, nullif(trim(p_notes), ''), p_cut_date, auth.uid(), production_actor_name())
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
  if p_stage in ('sublimation','cutting') and b.completed_at is not null then raise exception 'This team is already closed in cutting.'; end if;
  -- Stitching and quality can only use pieces they received, which already needs the department before to be closed.
  if p_stage = 'clipping' and not production_stage_closed(p_batch_id, 'stitching') then raise exception 'Stitching has not closed this team yet.'; end if;
  perform production_insert_entries(p_batch_id, p_stage, p_entry_date, p_items);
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
    if exists (select 1 from production_entries where batch_id = p_batch_id group by category_id, size
               having sum(case stage when 'sublimation' then quantity when 'cutting' then -(quantity + missing) else 0 end) > 0) then
      raise exception 'Some printed pieces are not cut yet. Cut them or mark them as held first.';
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

-- The receiving department writes what it counted: the same number confirms the entry, any other sends it back.
create or replace function receive_production_entries(p_batch_id bigint, p_items jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare e production_entries; i record; same boolean;
begin
  perform 1 from production_batches where id = p_batch_id for update;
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
    update production_entries set status = case when same then 'verified' else 'disputed' end,
      dispute_note = case when same then null else 'Counted ' || i.counted end,
      verified_by_name = production_actor_name(), verified_at = now() where id = e.id;
  end loop;
  perform production_check_batch(p_batch_id);
end $$;

revoke execute on function production_stage_closed(bigint, text) from public, anon, authenticated;
revoke execute on function create_production_batch(text, text, text, text, text, date, jsonb, integer, text) from public, anon;
grant execute on function create_production_batch(text, text, text, text, text, date, jsonb, integer, text) to authenticated;
