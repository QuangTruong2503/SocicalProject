-- Bảng giá (bang-gia.csv) — docs/price-list.md.
-- Prerequisite: supabase_admin_profiles_policies.sql (public.is_active_user()).
-- Re-runnable. Active users read; only service_role (scripts/sync-price-list.mjs) writes.
begin;

-- ─── Sync log ────────────────────────────────────────────────────────────────
create table if not exists public.price_list_syncs (
  id uuid primary key default gen_random_uuid(),
  source_file text not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  total_rows integer not null default 0,
  inserted integer not null default 0,
  updated integer not null default 0,
  unchanged integer not null default 0,
  deactivated integer not null default 0,
  error_message text null,
  started_at timestamptz not null default now(),
  finished_at timestamptz null
);
create index if not exists price_list_syncs_completed_idx
  on public.price_list_syncs (finished_at desc) where status = 'completed';

-- ─── Items ───────────────────────────────────────────────────────────────────
create table if not exists public.price_list_items (
  id bigint generated always as identity primary key,
  brand text not null check (brand = btrim(brand) and brand <> ''),
  model text not null check (model = btrim(model) and model <> ''),
  sku text null check (sku is null or (sku = btrim(sku) and sku <> '')),
  item_key text generated always as (lower(brand) || '|' || lower(coalesce(sku, model))) stored,
  name text not null,
  unit text null,
  price_retail bigint null check (price_retail is null or price_retail >= 0),
  price_wholesale bigint null check (price_wholesale is null or price_wholesale >= 0),
  wholesale_min_qty integer null check (wholesale_min_qty is null or wholesale_min_qty > 0),
  price_label text null,
  vat_included boolean null,
  price_date date null,
  note text null,
  search_text text not null,
  is_active boolean not null default true,
  last_sync_id uuid null references public.price_list_syncs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists price_list_items_item_key_idx on public.price_list_items (item_key);
create index if not exists price_list_items_active_brand_model_idx
  on public.price_list_items (brand, model, id) where is_active;
create index if not exists price_list_items_last_sync_idx on public.price_list_items (last_sync_id);

-- Trigram index for "ilike %token%" search. Skipped with a notice where pg_trgm is unavailable.
do $$
declare
  v_schema text;
begin
  begin
    create extension if not exists pg_trgm with schema extensions;
  exception when others then
    begin
      create extension if not exists pg_trgm;
    exception when others then
      raise notice 'pg_trgm không khả dụng, bỏ qua index tìm kiếm: %', sqlerrm;
    end;
  end;

  select n.nspname into v_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_trgm';

  if v_schema is null then
    return;
  end if;

  execute format('create index if not exists price_list_items_search_text_trgm_idx on public.price_list_items using gin (search_text %I.gin_trgm_ops)', v_schema);
end;
$$;

-- ─── RLS: read-only for active users ─────────────────────────────────────────
alter table public.price_list_items enable row level security;
alter table public.price_list_syncs enable row level security;

drop policy if exists price_list_items_select on public.price_list_items;
create policy price_list_items_select on public.price_list_items
  for select to authenticated using (is_active and (select public.is_active_user()));

drop policy if exists price_list_syncs_select on public.price_list_syncs;
create policy price_list_syncs_select on public.price_list_syncs
  for select to authenticated using ((select public.is_active_user()));

revoke all on public.price_list_items from public, anon, authenticated;
revoke all on public.price_list_syncs from public, anon, authenticated;
grant select on public.price_list_items to authenticated;
grant select on public.price_list_syncs to authenticated;

-- ─── Sync RPCs (service_role only) ───────────────────────────────────────────
-- p_rows: [{ brand, model, sku, name, unit, price_retail, price_wholesale,
--            wholesale_min_qty, price_label, vat_included, price_date, note, search_text }]
create or replace function public.price_list_import_batch(p_sync_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer;
  v_inserted integer;
  v_updated integer;
  v_unchanged integer;
  v_bad integer;
  v_dup text;
begin
  if p_sync_id is null or not exists (
    select 1 from public.price_list_syncs where id = p_sync_id and status = 'running'
  ) then
    raise exception 'Phiên đồng bộ không tồn tại hoặc đã kết thúc.' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Dữ liệu lô phải là mảng JSON.' using errcode = '22023';
  end if;

  create temporary table if not exists price_list_batch (
    brand text, model text, sku text, item_key text, name text, unit text,
    price_retail bigint, price_wholesale bigint, wholesale_min_qty integer,
    price_label text, vat_included boolean, price_date date, note text, search_text text
  ) on commit drop;
  truncate pg_temp.price_list_batch;

  insert into pg_temp.price_list_batch
  select
    btrim(r.brand), btrim(r.model), nullif(btrim(r.sku), ''),
    lower(btrim(r.brand)) || '|' || lower(coalesce(nullif(btrim(r.sku), ''), btrim(r.model))),
    btrim(r.name), nullif(btrim(r.unit), ''),
    r.price_retail, r.price_wholesale, r.wholesale_min_qty,
    nullif(btrim(r.price_label), ''), r.vat_included, r.price_date,
    nullif(btrim(r.note), ''), btrim(r.search_text)
  from jsonb_to_recordset(p_rows) as r(
    brand text, model text, sku text, name text, unit text,
    price_retail bigint, price_wholesale bigint, wholesale_min_qty integer,
    price_label text, vat_included boolean, price_date date, note text, search_text text
  );

  get diagnostics v_total = row_count;

  select count(*) into v_bad from pg_temp.price_list_batch b
  where coalesce(b.brand, '') = '' or coalesce(b.model, '') = ''
    or coalesce(b.name, '') = '' or coalesce(b.search_text, '') = '';
  if v_bad > 0 then
    raise exception 'Có % dòng thiếu hãng, model, tên hoặc search_text.', v_bad using errcode = '22023';
  end if;

  select b.item_key into v_dup from pg_temp.price_list_batch b
  group by b.item_key having count(*) > 1 limit 1;
  if v_dup is not null then
    raise exception 'Khóa bị trùng trong lô: %', v_dup using errcode = '22023';
  end if;

  select
    count(*) filter (where t.id is null),
    count(*) filter (where t.id is not null and (
      t.brand, t.model, t.sku, t.name, t.unit, t.price_retail, t.price_wholesale, t.wholesale_min_qty,
      t.price_label, t.vat_included, t.price_date, t.note, t.search_text, t.is_active
    ) is distinct from (
      b.brand, b.model, b.sku, b.name, b.unit, b.price_retail, b.price_wholesale, b.wholesale_min_qty,
      b.price_label, b.vat_included, b.price_date, b.note, b.search_text, true
    ))
  into v_inserted, v_updated
  from pg_temp.price_list_batch b
  left join public.price_list_items t on t.item_key = b.item_key;
  v_unchanged := v_total - v_inserted - v_updated;

  insert into public.price_list_items as t (
    brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty,
    price_label, vat_included, price_date, note, search_text, is_active, last_sync_id
  )
  select
    b.brand, b.model, b.sku, b.name, b.unit, b.price_retail, b.price_wholesale, b.wholesale_min_qty,
    b.price_label, b.vat_included, b.price_date, b.note, b.search_text, true, p_sync_id
  from pg_temp.price_list_batch b
  on conflict (item_key) do update set
    brand = excluded.brand,
    model = excluded.model,
    sku = excluded.sku,
    name = excluded.name,
    unit = excluded.unit,
    price_retail = excluded.price_retail,
    price_wholesale = excluded.price_wholesale,
    wholesale_min_qty = excluded.wholesale_min_qty,
    price_label = excluded.price_label,
    vat_included = excluded.vat_included,
    price_date = excluded.price_date,
    note = excluded.note,
    search_text = excluded.search_text,
    is_active = true,
    last_sync_id = excluded.last_sync_id,
    updated_at = case when (
      t.brand, t.model, t.sku, t.name, t.unit, t.price_retail, t.price_wholesale, t.wholesale_min_qty,
      t.price_label, t.vat_included, t.price_date, t.note, t.search_text, t.is_active
    ) is distinct from (
      excluded.brand, excluded.model, excluded.sku, excluded.name, excluded.unit, excluded.price_retail,
      excluded.price_wholesale, excluded.wholesale_min_qty, excluded.price_label, excluded.vat_included,
      excluded.price_date, excluded.note, excluded.search_text, true
    ) then now() else t.updated_at end;

  truncate pg_temp.price_list_batch;

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'unchanged', v_unchanged);
end;
$$;

create or replace function public.price_list_finish_sync(
  p_sync_id uuid,
  p_total_rows integer,
  p_inserted integer,
  p_updated integer,
  p_unchanged integer,
  p_allow_large_deactivation boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active_before integer;
  v_to_deactivate integer;
  v_deactivated integer;
begin
  if p_sync_id is null or not exists (
    select 1 from public.price_list_syncs where id = p_sync_id and status = 'running'
  ) then
    raise exception 'Phiên đồng bộ không tồn tại hoặc đã kết thúc.' using errcode = '22023';
  end if;

  select count(*) into v_active_before from public.price_list_items where is_active;
  select count(*) into v_to_deactivate from public.price_list_items
  where is_active and last_sync_id is distinct from p_sync_id;

  -- Guard against a wrong or truncated file: more than 20% of the catalogue disappearing.
  if v_active_before > 0 and v_to_deactivate * 5 > v_active_before
     and not coalesce(p_allow_large_deactivation, false) then
    raise exception 'Sẽ ngưng % / % mã (> 20%%). Kiểm tra lại file hoặc chạy với --allow-large-deactivation.',
      v_to_deactivate, v_active_before using errcode = '22023';
  end if;

  update public.price_list_items
  set is_active = false, updated_at = now()
  where is_active and last_sync_id is distinct from p_sync_id;
  get diagnostics v_deactivated = row_count;

  update public.price_list_syncs
  set status = 'completed',
      total_rows = coalesce(p_total_rows, 0),
      inserted = coalesce(p_inserted, 0),
      updated = coalesce(p_updated, 0),
      unchanged = coalesce(p_unchanged, 0),
      deactivated = v_deactivated,
      error_message = null,
      finished_at = now()
  where id = p_sync_id;

  return jsonb_build_object(
    'sync_id', p_sync_id,
    'total_rows', coalesce(p_total_rows, 0),
    'inserted', coalesce(p_inserted, 0),
    'updated', coalesce(p_updated, 0),
    'unchanged', coalesce(p_unchanged, 0),
    'deactivated', v_deactivated,
    'active_before', v_active_before
  );
end;
$$;

revoke execute on function public.price_list_import_batch(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.price_list_finish_sync(uuid, integer, integer, integer, integer, boolean) from public, anon, authenticated;

-- ─── Brands for the /bang-gia filter (active users) ──────────────────────────
create or replace function public.price_list_brands()
returns table (brand text, item_count bigint, latest_price_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.is_active_user(), false) then
    raise exception 'Bạn cần đăng nhập bằng tài khoản đang hoạt động.' using errcode = '42501';
  end if;

  return query
  select i.brand, count(*)::bigint, max(i.price_date)
  from public.price_list_items i
  where i.is_active
  group by i.brand
  order by i.brand asc;
end;
$$;

revoke execute on function public.price_list_brands() from public, anon;
grant execute on function public.price_list_brands() to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update on public.price_list_syncs to service_role;
    grant select, insert, update on public.price_list_items to service_role;
    grant execute on function public.price_list_import_batch(uuid, jsonb) to service_role;
    grant execute on function public.price_list_finish_sync(uuid, integer, integer, integer, integer, boolean) to service_role;
    grant execute on function public.price_list_brands() to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
