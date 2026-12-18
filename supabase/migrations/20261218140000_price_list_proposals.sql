-- Đề xuất giá từ nhóm bán hàng (Zalo_NoiBo) — docs/price-list.md mục 6.
-- Prerequisite: 20261218030305_price_list.sql, 20261218041755_price_list_admin.sql.
-- Re-runnable.
--
-- scripts/price-proposals.mjs reads the daily NoiBo reports, turns each sold line into an
-- observation (price converted to "gồm VAT"), compares it with price_list_items and sends the
-- proposals it finds to price_proposals_import (service_role). Admins approve or reject them on
-- /admin/bang-gia; approving goes through admin_price_list_save, so history and "Nhập tay" apply.
begin;

-- ─── Tables ──────────────────────────────────────────────────────────────────
create table if not exists public.price_proposal_runs (
  id bigint generated always as identity primary key,
  run_date date not null,
  window_start date not null,
  report_files integer not null default 0,
  observations integer not null default 0,
  matched integer not null default 0,
  unmatched integer not null default 0,
  ambiguous integer not null default 0,
  no_code integer not null default 0,
  candidates integer not null default 0,
  opened integer not null default 0,
  refreshed integer not null default 0,
  reopened integer not null default 0,
  kept_decided integer not null default 0,
  superseded integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists price_proposal_runs_created_idx on public.price_proposal_runs (id desc);

create table if not exists public.price_sales_observations (
  id bigint generated always as identity primary key,
  -- "<order id>#<line index>": re-running a day never duplicates a line.
  source_key text not null,
  sale_date date not null,
  order_id text not null,
  customer text null,
  sales_entity text null,
  code_raw text null,
  code_norm text null,
  name_raw text not null default '',
  qty numeric null,
  unit_price bigint not null check (unit_price > 0),
  price_basis text not null check (price_basis in ('net', 'gross')),
  basis_source text not null check (basis_source in ('explicit', 'derived', 'inferred')),
  vat_rate numeric not null default 8 check (vat_rate >= 0 and vat_rate <= 100),
  gross_price bigint not null check (gross_price > 0),
  includes_shipping boolean not null default false,
  matched_item_id bigint null references public.price_list_items(id) on delete set null,
  match_status text not null check (match_status in ('matched', 'ambiguous', 'unmatched')),
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists price_sales_observations_source_key_idx on public.price_sales_observations (source_key);
create index if not exists price_sales_observations_item_idx on public.price_sales_observations (matched_item_id, sale_date desc);
create index if not exists price_sales_observations_code_idx on public.price_sales_observations (code_norm, sale_date desc);

create table if not exists public.price_list_proposals (
  id bigint generated always as identity primary key,
  -- "item:<id>" for an update, "code:<normalized code>" for a new item.
  proposal_key text not null,
  kind text not null check (kind in ('update', 'create')),
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'superseded')),
  item_id bigint null references public.price_list_items(id) on delete set null,
  code_norm text null,
  brand text null,
  model text not null,
  sku text null,
  name text not null,
  unit text null,
  current_price bigint null,
  proposed_price bigint not null check (proposed_price > 0),
  min_gross bigint null,
  median_gross bigint null,
  max_gross bigint null,
  order_count integer not null default 0,
  obs_count integer not null default 0,
  last_sale_date date null,
  window_start date null,
  vat_uncertain boolean not null default false,
  reason_code text not null check (reason_code in ('sold_above', 'repeated_gap', 'no_price', 'new_code')),
  reason_text text not null default '',
  evidence_keys text[] not null default '{}',
  decided_by uuid null,
  decided_by_name text null,
  decided_at timestamptz null,
  decision_note text null,
  applied_item_id bigint null,
  last_run_id bigint null references public.price_proposal_runs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists price_list_proposals_open_key_idx
  on public.price_list_proposals (proposal_key) where status = 'open';
create index if not exists price_list_proposals_status_idx on public.price_list_proposals (status, id desc);
create index if not exists price_list_proposals_key_idx on public.price_list_proposals (proposal_key, decided_at desc);

-- ─── RLS: admins read, nobody writes directly ────────────────────────────────
alter table public.price_proposal_runs enable row level security;
alter table public.price_sales_observations enable row level security;
alter table public.price_list_proposals enable row level security;

drop policy if exists price_proposal_runs_admin_select on public.price_proposal_runs;
create policy price_proposal_runs_admin_select on public.price_proposal_runs
  for select to authenticated using ((select public.is_admin()));
drop policy if exists price_sales_observations_admin_select on public.price_sales_observations;
create policy price_sales_observations_admin_select on public.price_sales_observations
  for select to authenticated using ((select public.is_admin()));
drop policy if exists price_list_proposals_admin_select on public.price_list_proposals;
create policy price_list_proposals_admin_select on public.price_list_proposals
  for select to authenticated using ((select public.is_admin()));

revoke all on public.price_proposal_runs from public, anon, authenticated;
revoke all on public.price_sales_observations from public, anon, authenticated;
revoke all on public.price_list_proposals from public, anon, authenticated;
grant select on public.price_proposal_runs to authenticated;
grant select on public.price_sales_observations to authenticated;
grant select on public.price_list_proposals to authenticated;

-- ─── Import (service_role only) ──────────────────────────────────────────────
-- p_run: { run_date, window_start, report_files, observations, matched, unmatched, ambiguous, no_code }
-- p_observations: [{ source_key, sale_date, order_id, customer, sales_entity, code_raw, code_norm, name_raw,
--   qty, unit_price, price_basis, basis_source, vat_rate, gross_price, includes_shipping, matched_item_id, match_status }]
-- p_candidates: [{ proposal_key, kind, item_id, code_norm, brand, model, sku, name, unit, current_price,
--   proposed_price, min_gross, median_gross, max_gross, order_count, obs_count, last_sale_date, window_start,
--   vat_uncertain, reason_code, reason_text, evidence_keys }]
create or replace function public.price_proposals_import(p_run jsonb, p_observations jsonb, p_candidates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run_id bigint;
  v_obs integer;
  v_candidates integer;
  v_opened integer := 0;
  v_refreshed integer := 0;
  v_reopened integer := 0;
  v_kept integer := 0;
  v_superseded integer := 0;
  v_dup text;
  c record;
  v_open_id bigint;
  v_last public.price_list_proposals;
begin
  if p_run is null or jsonb_typeof(p_run) <> 'object' or (p_run ->> 'run_date') is null
     or (p_run ->> 'window_start') is null then
    raise exception 'Thiếu thông tin lần tổng hợp (run_date, window_start).' using errcode = '22023';
  end if;
  if p_observations is null or jsonb_typeof(p_observations) <> 'array'
     or p_candidates is null or jsonb_typeof(p_candidates) <> 'array' then
    raise exception 'Quan sát và đề xuất phải là mảng JSON.' using errcode = '22023';
  end if;

  insert into public.price_proposal_runs (
    run_date, window_start, report_files, observations, matched, unmatched, ambiguous, no_code
  ) values (
    (p_run ->> 'run_date')::date, (p_run ->> 'window_start')::date,
    coalesce((p_run ->> 'report_files')::integer, 0), coalesce((p_run ->> 'observations')::integer, 0),
    coalesce((p_run ->> 'matched')::integer, 0), coalesce((p_run ->> 'unmatched')::integer, 0),
    coalesce((p_run ->> 'ambiguous')::integer, 0), coalesce((p_run ->> 'no_code')::integer, 0)
  ) returning id into v_run_id;

  -- Observations: insert new lines, refresh changed ones (first_seen_at is kept).
  select o.source_key into v_dup
  from jsonb_to_recordset(p_observations) as o(source_key text)
  group by o.source_key having count(*) > 1 limit 1;
  if v_dup is not null then
    raise exception 'Quan sát bị trùng khóa: %', v_dup using errcode = '22023';
  end if;

  insert into public.price_sales_observations as t (
    source_key, sale_date, order_id, customer, sales_entity, code_raw, code_norm, name_raw, qty, unit_price,
    price_basis, basis_source, vat_rate, gross_price, includes_shipping, matched_item_id, match_status
  )
  select
    btrim(o.source_key), o.sale_date, btrim(o.order_id), nullif(btrim(o.customer), ''),
    nullif(btrim(o.sales_entity), ''), nullif(btrim(o.code_raw), ''), nullif(btrim(o.code_norm), ''),
    coalesce(btrim(o.name_raw), ''), o.qty, o.unit_price, o.price_basis, o.basis_source,
    coalesce(o.vat_rate, 8), o.gross_price, coalesce(o.includes_shipping, false),
    (select i.id from public.price_list_items i where i.id = o.matched_item_id), o.match_status
  from jsonb_to_recordset(p_observations) as o(
    source_key text, sale_date date, order_id text, customer text, sales_entity text, code_raw text,
    code_norm text, name_raw text, qty numeric, unit_price bigint, price_basis text, basis_source text,
    vat_rate numeric, gross_price bigint, includes_shipping boolean, matched_item_id bigint, match_status text
  )
  on conflict (source_key) do update set
    sale_date = excluded.sale_date, order_id = excluded.order_id, customer = excluded.customer,
    sales_entity = excluded.sales_entity, code_raw = excluded.code_raw, code_norm = excluded.code_norm,
    name_raw = excluded.name_raw, qty = excluded.qty, unit_price = excluded.unit_price,
    price_basis = excluded.price_basis, basis_source = excluded.basis_source, vat_rate = excluded.vat_rate,
    gross_price = excluded.gross_price, includes_shipping = excluded.includes_shipping,
    matched_item_id = excluded.matched_item_id, match_status = excluded.match_status,
    updated_at = case when (
      t.sale_date, t.order_id, t.customer, t.sales_entity, t.code_raw, t.code_norm, t.name_raw, t.qty,
      t.unit_price, t.price_basis, t.basis_source, t.vat_rate, t.gross_price, t.includes_shipping,
      t.matched_item_id, t.match_status
    ) is distinct from (
      excluded.sale_date, excluded.order_id, excluded.customer, excluded.sales_entity, excluded.code_raw,
      excluded.code_norm, excluded.name_raw, excluded.qty, excluded.unit_price, excluded.price_basis,
      excluded.basis_source, excluded.vat_rate, excluded.gross_price, excluded.includes_shipping,
      excluded.matched_item_id, excluded.match_status
    ) then now() else t.updated_at end;
  get diagnostics v_obs = row_count;

  -- Candidates.
  create temporary table if not exists price_proposal_batch (
    proposal_key text, kind text, item_id bigint, code_norm text, brand text, model text, sku text, name text,
    unit text, current_price bigint, proposed_price bigint, min_gross bigint, median_gross bigint,
    max_gross bigint, order_count integer, obs_count integer, last_sale_date date, window_start date,
    vat_uncertain boolean, reason_code text, reason_text text, evidence_keys text[]
  ) on commit drop;
  truncate pg_temp.price_proposal_batch;

  insert into pg_temp.price_proposal_batch
  select
    btrim(c2.proposal_key), c2.kind, (select i.id from public.price_list_items i where i.id = c2.item_id),
    nullif(btrim(c2.code_norm), ''), nullif(btrim(c2.brand), ''), btrim(c2.model), nullif(btrim(c2.sku), ''),
    btrim(c2.name), nullif(btrim(c2.unit), ''), c2.current_price, c2.proposed_price, c2.min_gross,
    c2.median_gross, c2.max_gross, coalesce(c2.order_count, 0), coalesce(c2.obs_count, 0), c2.last_sale_date,
    c2.window_start, coalesce(c2.vat_uncertain, false), c2.reason_code, coalesce(c2.reason_text, ''),
    coalesce((select array_agg(e) from jsonb_array_elements_text(coalesce(c2.evidence_keys, '[]'::jsonb)) e), '{}')
  from jsonb_to_recordset(p_candidates) as c2(
    proposal_key text, kind text, item_id bigint, code_norm text, brand text, model text, sku text, name text,
    unit text, current_price bigint, proposed_price bigint, min_gross bigint, median_gross bigint,
    max_gross bigint, order_count integer, obs_count integer, last_sale_date date, window_start date,
    vat_uncertain boolean, reason_code text, reason_text text, evidence_keys jsonb
  );
  get diagnostics v_candidates = row_count;

  if exists (
    select 1 from pg_temp.price_proposal_batch b
    where coalesce(b.proposal_key, '') = '' or coalesce(b.model, '') = '' or coalesce(b.name, '') = ''
      or b.kind is null or b.kind not in ('update', 'create') or coalesce(b.proposed_price, 0) <= 0
      or (b.kind = 'update' and b.item_id is null)
  ) then
    raise exception 'Có đề xuất thiếu khóa, model, tên, giá hoặc mã bảng giá.' using errcode = '22023';
  end if;
  select b.proposal_key into v_dup from pg_temp.price_proposal_batch b
  group by b.proposal_key having count(*) > 1 limit 1;
  if v_dup is not null then
    raise exception 'Đề xuất bị trùng khóa: %', v_dup using errcode = '22023';
  end if;

  for c in select * from pg_temp.price_proposal_batch b order by b.proposal_key loop
    select p.id into v_open_id from public.price_list_proposals p
    where p.proposal_key = c.proposal_key and p.status = 'open' for update;

    if v_open_id is not null then
      update public.price_list_proposals set
        kind = c.kind, item_id = c.item_id, code_norm = c.code_norm, brand = c.brand, model = c.model,
        sku = c.sku, name = c.name, unit = c.unit, current_price = c.current_price,
        proposed_price = c.proposed_price, min_gross = c.min_gross, median_gross = c.median_gross,
        max_gross = c.max_gross, order_count = c.order_count, obs_count = c.obs_count,
        last_sale_date = c.last_sale_date, window_start = c.window_start, vat_uncertain = c.vat_uncertain,
        reason_code = c.reason_code, reason_text = c.reason_text, evidence_keys = c.evidence_keys,
        last_run_id = v_run_id, updated_at = now()
      where id = v_open_id;
      v_refreshed := v_refreshed + 1;
      continue;
    end if;

    select * into v_last from public.price_list_proposals p
    where p.proposal_key = c.proposal_key and p.status in ('approved', 'rejected')
    order by p.decided_at desc nulls last, p.id desc limit 1;

    -- A decided proposal comes back only when a sale arrives after the decision.
    if v_last.id is not null and not exists (
      select 1 from public.price_sales_observations o
      where o.source_key = any(c.evidence_keys) and o.first_seen_at > coalesce(v_last.decided_at, v_last.updated_at)
    ) then
      v_kept := v_kept + 1;
      continue;
    end if;

    insert into public.price_list_proposals (
      proposal_key, kind, item_id, code_norm, brand, model, sku, name, unit, current_price, proposed_price,
      min_gross, median_gross, max_gross, order_count, obs_count, last_sale_date, window_start, vat_uncertain,
      reason_code, reason_text, evidence_keys, last_run_id
    ) values (
      c.proposal_key, c.kind, c.item_id, c.code_norm, c.brand, c.model, c.sku, c.name, c.unit, c.current_price,
      c.proposed_price, c.min_gross, c.median_gross, c.max_gross, c.order_count, c.obs_count, c.last_sale_date,
      c.window_start, c.vat_uncertain, c.reason_code, c.reason_text, c.evidence_keys, v_run_id
    );
    if v_last.id is not null then v_reopened := v_reopened + 1; else v_opened := v_opened + 1; end if;
  end loop;

  -- Open proposals the new data no longer supports (e.g. the CSV sync already fixed the price).
  -- Skipped when nothing was read, so an empty run cannot wipe the list.
  if jsonb_array_length(p_observations) > 0 then
    update public.price_list_proposals p set
      status = 'superseded', decided_at = now(), updated_at = now(),
      decision_note = 'Không còn đủ điều kiện ở lần tổng hợp ' || to_char((p_run ->> 'run_date')::date, 'DD/MM/YYYY') || '.'
    where p.status = 'open'
      and not exists (select 1 from pg_temp.price_proposal_batch b where b.proposal_key = p.proposal_key);
    get diagnostics v_superseded = row_count;
  end if;

  truncate pg_temp.price_proposal_batch;

  update public.price_proposal_runs set
    candidates = v_candidates, opened = v_opened, refreshed = v_refreshed, reopened = v_reopened,
    kept_decided = v_kept, superseded = v_superseded
  where id = v_run_id;

  return jsonb_build_object(
    'run_id', v_run_id, 'observations', v_obs, 'candidates', v_candidates, 'opened', v_opened,
    'refreshed', v_refreshed, 'reopened', v_reopened, 'kept_decided', v_kept, 'superseded', v_superseded,
    'open_total', (select count(*) from public.price_list_proposals where status = 'open')
  );
end;
$$;

revoke execute on function public.price_proposals_import(jsonb, jsonb, jsonb) from public, anon, authenticated;

-- ─── Admin RPCs ──────────────────────────────────────────────────────────────
create or replace function public.price_list_lock_proposal(p_id bigint)
returns public.price_list_proposals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.price_list_proposals;
begin
  select * into v_row from public.price_list_proposals where id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy đề xuất này.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'Đề xuất này đã được xử lý.' using errcode = '55000';
  end if;
  return v_row;
end;
$$;
revoke execute on function public.price_list_lock_proposal(bigint) from public, anon, authenticated;

-- Applies the (admin-edited) item through admin_price_list_save and closes the proposal, atomically.
-- p_expected_updated_at: the item's token for an update; null for a new item.
create or replace function public.admin_price_proposal_approve(p_id bigint, p_expected_updated_at timestamptz, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text := public.price_list_require_admin();
  v_proposal public.price_list_proposals;
  v_item jsonb;
begin
  v_proposal := public.price_list_lock_proposal(p_id);
  if v_proposal.kind = 'update' and v_proposal.item_id is null then
    raise exception 'Mã trong bảng giá của đề xuất này không còn.' using errcode = 'P0002';
  end if;

  v_item := public.admin_price_list_save(
    case when v_proposal.kind = 'update' then v_proposal.item_id end,
    case when v_proposal.kind = 'update' then p_expected_updated_at end,
    p_item
  );

  update public.price_list_proposals set
    status = 'approved', decided_by = auth.uid(), decided_by_name = v_actor_name, decided_at = now(),
    applied_item_id = (v_item ->> 'id')::bigint, updated_at = now()
  where id = p_id
  returning * into v_proposal;

  return jsonb_build_object('proposal', to_jsonb(v_proposal), 'item', v_item);
end;
$$;

create or replace function public.admin_price_proposal_reject(p_id bigint, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text := public.price_list_require_admin();
  v_proposal public.price_list_proposals;
begin
  v_proposal := public.price_list_lock_proposal(p_id);
  update public.price_list_proposals set
    status = 'rejected', decided_by = auth.uid(), decided_by_name = v_actor_name, decided_at = now(),
    decision_note = nullif(btrim(coalesce(p_note, '')), ''), updated_at = now()
  where id = p_id
  returning * into v_proposal;
  return to_jsonb(v_proposal);
end;
$$;

-- Every sale in the proposal's window for the same item (update) or code (create); "evidence" marks the
-- lines that triggered it.
create or replace function public.admin_price_proposal_observations(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_proposal public.price_list_proposals;
begin
  perform public.price_list_require_admin();
  select * into v_proposal from public.price_list_proposals where id = p_id;
  if not found then
    raise exception 'Không tìm thấy đề xuất này.' using errcode = 'P0002';
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(o) || jsonb_build_object('evidence', o.source_key = any(v_proposal.evidence_keys))
      order by o.sale_date desc, o.id desc)
    from public.price_sales_observations o
    where (o.source_key = any(v_proposal.evidence_keys)
        or (v_proposal.kind = 'update' and o.matched_item_id = v_proposal.item_id)
        or (v_proposal.kind = 'create' and o.match_status = 'unmatched' and o.code_norm = v_proposal.code_norm))
      and (v_proposal.window_start is null or o.sale_date >= v_proposal.window_start
        or o.source_key = any(v_proposal.evidence_keys))
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.admin_price_proposal_approve(bigint, timestamptz, jsonb) from public, anon;
revoke execute on function public.admin_price_proposal_reject(bigint, text) from public, anon;
revoke execute on function public.admin_price_proposal_observations(bigint) from public, anon;
grant execute on function public.admin_price_proposal_approve(bigint, timestamptz, jsonb) to authenticated;
grant execute on function public.admin_price_proposal_reject(bigint, text) to authenticated;
grant execute on function public.admin_price_proposal_observations(bigint) to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on public.price_proposal_runs, public.price_sales_observations, public.price_list_proposals to service_role;
    grant execute on function public.price_proposals_import(jsonb, jsonb, jsonb) to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
