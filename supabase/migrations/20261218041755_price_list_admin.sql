-- Quản trị bảng giá: admin thêm / sửa / ngưng bán, lịch sử thay đổi — docs/price-list.md.
-- Prerequisite: 20261218030305_price_list.sql, supabase_admin_profiles_policies.sql (public.is_admin()).
-- Re-runnable.
--
-- Rule "Nhập tay": a row an admin creates or changes gets is_manual = true. The CSV sync
-- (scripts/sync-price-list.mjs) then never overwrites or deactivates it, and reports the rows
-- whose price differs from the CSV. "Theo lại CSV" (admin_price_list_release) clears the flag.
begin;

-- ─── Columns ─────────────────────────────────────────────────────────────────
alter table public.price_list_items add column if not exists is_manual boolean not null default false;
alter table public.price_list_items add column if not exists manual_by uuid null;
alter table public.price_list_items add column if not exists manual_at timestamptz null;
create index if not exists price_list_items_manual_idx on public.price_list_items (id) where is_manual;

alter table public.price_list_syncs add column if not exists manual_skipped integer not null default 0;

-- ─── Change history ──────────────────────────────────────────────────────────
create table if not exists public.price_list_changes (
  id bigint generated always as identity primary key,
  item_id bigint not null references public.price_list_items(id) on delete cascade,
  action text not null check (action in (
    'create', 'update', 'deactivate', 'activate', 'release', 'sync_update', 'sync_deactivate'
  )),
  actor_id uuid null,
  actor_name text not null,
  -- { "<column>": [old, new], ... } — only the columns that changed.
  changes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists price_list_changes_item_idx on public.price_list_changes (item_id, id desc);

-- ─── RLS ─────────────────────────────────────────────────────────────────────
-- Admins also see inactive rows (policies are OR-ed with price_list_items_select).
drop policy if exists price_list_items_admin_select on public.price_list_items;
create policy price_list_items_admin_select on public.price_list_items
  for select to authenticated using ((select public.is_admin()));

alter table public.price_list_changes enable row level security;
drop policy if exists price_list_changes_admin_select on public.price_list_changes;
create policy price_list_changes_admin_select on public.price_list_changes
  for select to authenticated using ((select public.is_admin()));

revoke all on public.price_list_changes from public, anon, authenticated;
grant select on public.price_list_changes to authenticated;

-- ─── Internal helpers (not callable by clients) ─────────────────────────────
create or replace function public.price_list_diff(p_old jsonb, p_new jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(
    coalesce(p_old -> k, 'null'::jsonb), coalesce(p_new -> k, 'null'::jsonb)
  )), '{}'::jsonb)
  from unnest(array[
    'brand', 'model', 'sku', 'name', 'unit', 'price_retail', 'price_wholesale', 'wholesale_min_qty',
    'price_label', 'vat_included', 'price_date', 'note', 'is_active'
  ]) as k
  where coalesce(p_old -> k, 'null'::jsonb) is distinct from coalesce(p_new -> k, 'null'::jsonb);
$$;

create or replace function public.price_list_item_json(p_item public.price_list_items)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select to_jsonb(p_item) - 'search_text' - 'item_key';
$$;

-- Raises 42501 unless the caller is an active admin; returns the name shown in the history.
create or replace function public.price_list_require_admin()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Chỉ quản trị viên mới được sửa bảng giá.' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.username), ''))
  into v_name
  from public.profiles p
  where p.id = auth.uid();
  return coalesce(v_name, 'Quản trị viên');
end;
$$;

-- Locks the row and checks the optimistic-lock token (its updated_at, as last read).
create or replace function public.price_list_lock_item(p_id bigint, p_expected_updated_at timestamptz)
returns public.price_list_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.price_list_items;
begin
  select * into v_row from public.price_list_items where id = p_id for update;
  if not found then
    raise exception 'Không tìm thấy mã này trong bảng giá.' using errcode = 'P0002';
  end if;
  if p_expected_updated_at is null or v_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'Dòng đã bị thay đổi, hãy tải lại.' using errcode = '40001';
  end if;
  return v_row;
end;
$$;

revoke execute on function public.price_list_diff(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.price_list_item_json(public.price_list_items) from public, anon, authenticated;
revoke execute on function public.price_list_require_admin() from public, anon, authenticated;
revoke execute on function public.price_list_lock_item(bigint, timestamptz) from public, anon, authenticated;

-- ─── Admin RPCs ──────────────────────────────────────────────────────────────
-- p_id null = create. p_item: { brand, model, sku, name, unit, price_retail, price_wholesale,
-- wholesale_min_qty, price_label, vat_included, price_date, note, search_text }.
create or replace function public.admin_price_list_save(p_id bigint, p_expected_updated_at timestamptz, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text := public.price_list_require_admin();
  v_old public.price_list_items;
  v_row public.price_list_items;
  v_brand text; v_model text; v_sku text; v_name text; v_unit text;
  v_retail bigint; v_wholesale bigint; v_min_qty integer; v_label text; v_vat boolean;
  v_date date; v_note text; v_search text;
  v_key text;
  v_other public.price_list_items;
  v_changes jsonb;
begin
  if p_item is null or jsonb_typeof(p_item) <> 'object' then
    raise exception 'Dữ liệu mã hàng không hợp lệ.' using errcode = '22023';
  end if;

  begin
    select btrim(x.brand), btrim(x.model), nullif(btrim(x.sku), ''), btrim(x.name), nullif(btrim(x.unit), ''),
           x.price_retail, x.price_wholesale, x.wholesale_min_qty, nullif(btrim(x.price_label), ''),
           x.vat_included, x.price_date, nullif(btrim(x.note), ''), btrim(x.search_text)
    into v_brand, v_model, v_sku, v_name, v_unit, v_retail, v_wholesale, v_min_qty, v_label, v_vat,
         v_date, v_note, v_search
    from jsonb_to_record(p_item) as x(
      brand text, model text, sku text, name text, unit text, price_retail bigint, price_wholesale bigint,
      wholesale_min_qty integer, price_label text, vat_included boolean, price_date date, note text,
      search_text text
    );
  exception when others then
    raise exception 'Dữ liệu mã hàng không hợp lệ: %', sqlerrm using errcode = '22023';
  end;

  if coalesce(v_brand, '') = '' or coalesce(v_model, '') = '' or coalesce(v_name, '') = ''
     or coalesce(v_search, '') = '' then
    raise exception 'Cần nhập hãng, model và tên sản phẩm.' using errcode = '22023';
  end if;
  if coalesce(v_retail, 0) < 0 or coalesce(v_wholesale, 0) < 0 then
    raise exception 'Giá không được âm.' using errcode = '22023';
  end if;
  if v_min_qty is not null and v_min_qty <= 0 then
    raise exception 'Số lượng tối thiểu để lấy giá sỉ phải lớn hơn 0.' using errcode = '22023';
  end if;

  v_key := lower(v_brand) || '|' || lower(coalesce(v_sku, v_model));
  select * into v_other from public.price_list_items
  where item_key = v_key and id is distinct from p_id;
  if found then
    raise exception 'Đã có mã % % trong bảng giá%.', v_other.brand, coalesce(v_other.sku, v_other.model),
      case when v_other.is_active then '' else ' (đang ngưng bán)' end
      using errcode = '23505';
  end if;

  if p_id is null then
    insert into public.price_list_items (
      brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label,
      vat_included, price_date, note, search_text, is_active, is_manual, manual_by, manual_at
    ) values (
      v_brand, v_model, v_sku, v_name, v_unit, v_retail, v_wholesale, v_min_qty, v_label,
      v_vat, v_date, v_note, v_search, true, true, auth.uid(), now()
    )
    returning * into v_row;

    insert into public.price_list_changes (item_id, action, actor_id, actor_name, changes)
    values (v_row.id, 'create', auth.uid(), v_actor_name,
      public.price_list_diff('{}'::jsonb, public.price_list_item_json(v_row)));
    return public.price_list_item_json(v_row);
  end if;

  v_old := public.price_list_lock_item(p_id, p_expected_updated_at);

  update public.price_list_items set
    brand = v_brand, model = v_model, sku = v_sku, name = v_name, unit = v_unit,
    price_retail = v_retail, price_wholesale = v_wholesale, wholesale_min_qty = v_min_qty,
    price_label = v_label, vat_included = v_vat, price_date = v_date, note = v_note,
    search_text = v_search
  where id = p_id
  returning * into v_row;

  v_changes := public.price_list_diff(public.price_list_item_json(v_old), public.price_list_item_json(v_row));
  if v_changes = '{}'::jsonb then
    -- Nothing visible changed: the row stays linked to the CSV.
    return public.price_list_item_json(v_row);
  end if;

  update public.price_list_items
  set is_manual = true, manual_by = auth.uid(), manual_at = now(), updated_at = now()
  where id = p_id
  returning * into v_row;

  insert into public.price_list_changes (item_id, action, actor_id, actor_name, changes)
  values (p_id, 'update', auth.uid(), v_actor_name, v_changes);
  return public.price_list_item_json(v_row);
end;
$$;

-- Manual (de)activation also sets is_manual, so the next sync does not undo it.
create or replace function public.admin_price_list_set_active(p_id bigint, p_expected_updated_at timestamptz, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text := public.price_list_require_admin();
  v_old public.price_list_items;
  v_row public.price_list_items;
begin
  if p_active is null then
    raise exception 'Thiếu trạng thái.' using errcode = '22023';
  end if;
  v_old := public.price_list_lock_item(p_id, p_expected_updated_at);
  if v_old.is_active = p_active then
    return public.price_list_item_json(v_old);
  end if;

  update public.price_list_items
  set is_active = p_active, is_manual = true, manual_by = auth.uid(), manual_at = now(), updated_at = now()
  where id = p_id
  returning * into v_row;

  insert into public.price_list_changes (item_id, action, actor_id, actor_name, changes)
  values (p_id, case when p_active then 'activate' else 'deactivate' end, auth.uid(), v_actor_name,
    jsonb_build_object('is_active', jsonb_build_array(v_old.is_active, p_active)));
  return public.price_list_item_json(v_row);
end;
$$;

-- "Theo lại CSV": the next sync updates, re-activates or deactivates this row from the CSV again.
create or replace function public.admin_price_list_release(p_id bigint, p_expected_updated_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text := public.price_list_require_admin();
  v_old public.price_list_items;
  v_row public.price_list_items;
begin
  v_old := public.price_list_lock_item(p_id, p_expected_updated_at);
  if not v_old.is_manual then
    return public.price_list_item_json(v_old);
  end if;

  update public.price_list_items
  set is_manual = false, manual_by = null, manual_at = null, updated_at = now()
  where id = p_id
  returning * into v_row;

  insert into public.price_list_changes (item_id, action, actor_id, actor_name, changes)
  values (p_id, 'release', auth.uid(), v_actor_name, '{}'::jsonb);
  return public.price_list_item_json(v_row);
end;
$$;

create or replace function public.admin_price_list_brands()
returns table (brand text, active_count bigint, inactive_count bigint, manual_count bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.price_list_require_admin();
  return query
  select i.brand,
         count(*) filter (where i.is_active)::bigint,
         count(*) filter (where not i.is_active)::bigint,
         count(*) filter (where i.is_manual)::bigint
  from public.price_list_items i
  group by i.brand
  order by i.brand asc;
end;
$$;

revoke execute on function public.admin_price_list_save(bigint, timestamptz, jsonb) from public, anon;
revoke execute on function public.admin_price_list_set_active(bigint, timestamptz, boolean) from public, anon;
revoke execute on function public.admin_price_list_release(bigint, timestamptz) from public, anon;
revoke execute on function public.admin_price_list_brands() from public, anon;
grant execute on function public.admin_price_list_save(bigint, timestamptz, jsonb) to authenticated;
grant execute on function public.admin_price_list_set_active(bigint, timestamptz, boolean) to authenticated;
grant execute on function public.admin_price_list_release(bigint, timestamptz) to authenticated;
grant execute on function public.admin_price_list_brands() to authenticated;

-- ─── Sync RPCs: skip manual rows, record history ─────────────────────────────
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
  v_manual_skipped integer;
  v_manual_diffs jsonb;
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

  -- Rows an admin edited on the web ("Nhập tay") keep their values: report and drop them.
  select
    count(*),
    coalesce(jsonb_agg(jsonb_build_object(
      'brand', t.brand, 'model', t.model, 'sku', t.sku,
      'web_price', t.price_retail, 'csv_price', b.price_retail,
      'web_label', t.price_label, 'csv_label', b.price_label,
      'web_name', t.name, 'csv_name', b.name, 'web_active', t.is_active
    ) order by t.brand, t.model) filter (where (t.price_retail, t.price_label, t.name)
      is distinct from (b.price_retail, b.price_label, b.name)), '[]'::jsonb)
  into v_manual_skipped, v_manual_diffs
  from pg_temp.price_list_batch b
  join public.price_list_items t on t.item_key = b.item_key and t.is_manual;

  if jsonb_array_length(v_manual_diffs) > 50 then
    v_manual_diffs := (select jsonb_agg(e) from (
      select e from jsonb_array_elements(v_manual_diffs) with ordinality as a(e, n) where n <= 50
    ) s);
  end if;

  delete from pg_temp.price_list_batch b
  using public.price_list_items t
  where t.item_key = b.item_key and t.is_manual;

  select count(*) into v_total from pg_temp.price_list_batch;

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

  -- History for existing rows the CSV changes (new rows are not logged).
  insert into public.price_list_changes (item_id, action, actor_name, changes)
  select t.id, 'sync_update', 'Đồng bộ CSV', d.changes
  from pg_temp.price_list_batch b
  join public.price_list_items t on t.item_key = b.item_key
  cross join lateral (
    select public.price_list_diff(to_jsonb(t), to_jsonb(b) || '{"is_active": true}'::jsonb) as changes
  ) d
  where d.changes <> '{}'::jsonb;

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
    ) then now() else t.updated_at end
  where not t.is_manual;

  truncate pg_temp.price_list_batch;

  return jsonb_build_object(
    'inserted', v_inserted, 'updated', v_updated, 'unchanged', v_unchanged,
    'manual_skipped', v_manual_skipped, 'manual_diffs', v_manual_diffs
  );
end;
$$;

drop function if exists public.price_list_finish_sync(uuid, integer, integer, integer, integer, boolean);

create or replace function public.price_list_finish_sync(
  p_sync_id uuid,
  p_total_rows integer,
  p_inserted integer,
  p_updated integer,
  p_unchanged integer,
  p_allow_large_deactivation boolean default false,
  p_manual_skipped integer default 0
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

  -- Manual rows are neither counted nor deactivated.
  select count(*) into v_active_before from public.price_list_items where is_active and not is_manual;
  select count(*) into v_to_deactivate from public.price_list_items
  where is_active and not is_manual and last_sync_id is distinct from p_sync_id;

  -- Guard against a wrong or truncated file: more than 20% of the catalogue disappearing.
  if v_active_before > 0 and v_to_deactivate * 5 > v_active_before
     and not coalesce(p_allow_large_deactivation, false) then
    raise exception 'Sẽ ngưng % / % mã (> 20%%). Kiểm tra lại file hoặc chạy với --allow-large-deactivation.',
      v_to_deactivate, v_active_before using errcode = '22023';
  end if;

  with deactivated as (
    update public.price_list_items
    set is_active = false, updated_at = now()
    where is_active and not is_manual and last_sync_id is distinct from p_sync_id
    returning id
  ), logged as (
    insert into public.price_list_changes (item_id, action, actor_name, changes)
    select id, 'sync_deactivate', 'Đồng bộ CSV', '{"is_active": [true, false]}'::jsonb from deactivated
    returning 1
  )
  select count(*) into v_deactivated from logged;

  update public.price_list_syncs
  set status = 'completed',
      total_rows = coalesce(p_total_rows, 0),
      inserted = coalesce(p_inserted, 0),
      updated = coalesce(p_updated, 0),
      unchanged = coalesce(p_unchanged, 0),
      deactivated = v_deactivated,
      manual_skipped = coalesce(p_manual_skipped, 0),
      error_message = null,
      finished_at = now()
  where id = p_sync_id;

  return jsonb_build_object(
    'sync_id', p_sync_id,
    'total_rows', coalesce(p_total_rows, 0),
    'inserted', coalesce(p_inserted, 0),
    'updated', coalesce(p_updated, 0),
    'unchanged', coalesce(p_unchanged, 0),
    'manual_skipped', coalesce(p_manual_skipped, 0),
    'deactivated', v_deactivated,
    'active_before', v_active_before
  );
end;
$$;

revoke execute on function public.price_list_import_batch(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.price_list_finish_sync(uuid, integer, integer, integer, integer, boolean, integer) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on public.price_list_changes to service_role;
    grant execute on function public.price_list_import_batch(uuid, jsonb) to service_role;
    grant execute on function public.price_list_finish_sync(uuid, integer, integer, integer, integer, boolean, integer) to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
