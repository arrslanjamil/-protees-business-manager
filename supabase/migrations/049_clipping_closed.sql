-- The clipping department is closed for now: pieces go from stitching straight to quality. Its rate stays and is still
-- paid with stitching's. To reopen it, make production_clipping_open() return true and set CLIPPING_OPEN in the app.

create or replace function production_clipping_open() returns boolean language sql immutable as $$ select false $$;
revoke execute on function production_clipping_open() from public, anon;

CREATE OR REPLACE FUNCTION public.production_can_enter(p_stage text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(case production_role()
    when 'owner' then true
    when 'sublimation_head' then p_stage = 'sublimation'
    when 'cutting_head' then p_stage = 'cutting'
    when 'stitching_head' then p_stage = 'stitching' or (p_stage = 'clipping' and production_clipping_open())
    when 'quality_head' then p_stage = 'quality'
    else false end, false);
$function$
;

CREATE OR REPLACE FUNCTION public.production_can_verify(p_stage text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(case production_role()
    when 'owner' then true
    when 'stitching_head' then p_stage = 'cutting'
    when 'quality_head' then p_stage = case when production_clipping_open() then 'clipping' else 'stitching' end
    when 'store_manager' then p_stage = 'quality'
    else false end, false);
$function$
;

CREATE OR REPLACE FUNCTION public.production_check_batch(p_batch_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        coalesce(sum(p.quantity) filter (where p.stage = 'stitching' and p.status = 'verified'), 0) as stitch_in,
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
    elsif r.checked > (case when production_clipping_open() then r.clip_in else r.stitch_in end) then
      raise exception '%: quality has % pieces but only % were received from %.', r.name, r.checked,
        case when production_clipping_open() then r.clip_in else r.stitch_in end, case when production_clipping_open() then 'clipping' else 'stitching' end;
    elsif r.added_back > r.held then
      raise exception '%: only % pieces were held.', r.name, r.held;
    end if;
  end loop;
end $function$
;

CREATE OR REPLACE FUNCTION public.production_stage_closed(p_batch_id bigint, p_stage text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b production_batches; previous text := case p_stage when 'stitching' then 'cutting' when 'clipping' then 'stitching' when 'quality' then case when production_clipping_open() then 'clipping' else 'stitching' end end;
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
end $function$
;
