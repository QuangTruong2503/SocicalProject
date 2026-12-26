-- Báo giá Minh Tâm support (company_code = 'minh_tam', prefix 'BGMT-YYYYMMDD-XXXX').
-- Safe to re-run. Apply AFTER supabase_quotation_management.sql and supabase_quotation_v2.sql.
-- Compatible with or without 20261015044005_admin_quotations_management.sql.
-- Existing Minh Triết quotations automatically remain company_code = 'minh_triet'.
begin;

-- ─── 1. quotations.company_code & quotation_no check ─────────────────────────

alter table public.quotations
  add column if not exists company_code text not null default 'minh_triet';

alter table public.quotations
  drop constraint if exists quotations_company_code_check;
alter table public.quotations
  add constraint quotations_company_code_check
  check (company_code in ('minh_triet', 'minh_tam'));

alter table public.quotations
  drop constraint if exists quotations_quotation_no_check;
alter table public.quotations
  drop constraint if exists quotations_quotation_no_company_check;
alter table public.quotations
  add constraint quotations_quotation_no_company_check
  check (
    (company_code = 'minh_triet' and quotation_no ~ '^BG-[0-9]{8}-[0-9]{4,}$')
    or (company_code = 'minh_tam' and quotation_no ~ '^BGMT-[0-9]{8}-[0-9]{4,}$')
  );

create index if not exists quotations_company_date_idx
  on public.quotations (company_code, quotation_date desc, created_at desc)
  where deleted_at is null;

-- ─── 2. Per-company daily counter for Minh Tâm ───────────────────────────────

create table if not exists public.quotation_company_counters (
  company_code text not null check (company_code in ('minh_triet', 'minh_tam')),
  counter_date date not null,
  last_value integer not null default 0 check (last_value > 0),
  primary key (company_code, counter_date)
);

alter table public.quotation_company_counters enable row level security;
drop policy if exists quotation_company_counters_staff_all on public.quotation_company_counters;
create policy quotation_company_counters_staff_all on public.quotation_company_counters
  for all to authenticated using (public.is_active_user()) with check (public.is_active_user());
grant select, insert, update on public.quotation_company_counters to authenticated;

create or replace function public.next_quotation_number_for_company(
  p_date date default current_date,
  p_company_code text default 'minh_triet'
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  next_value integer;
begin
  if p_company_code = 'minh_tam' then
    insert into public.quotation_company_counters(company_code, counter_date, last_value)
    values ('minh_tam', p_date, 1)
    on conflict (company_code, counter_date) do update
      set last_value = public.quotation_company_counters.last_value + 1
    returning last_value into next_value;

    return 'BGMT-' || to_char(p_date, 'YYYYMMDD') || '-' || lpad(next_value::text, 4, '0');
  end if;

  return public.next_quotation_number(p_date);
end;
$$;

revoke execute on function public.next_quotation_number_for_company(date, text) from public, anon, authenticated;

-- ─── 3. save_quotation & save_quotation_v2 ───────────────────────────────────

create or replace function public.save_quotation(p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  q_id uuid;
  row_item jsonb;
  calc_subtotal numeric(18,2) := 0;
  calc_discount numeric(18,2);
  calc_vat numeric(18,2) := 0;
  calc_total numeric(18,2);
  company_value text := case when p_payload->>'company_code' = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
  discount_type_value text := coalesce(p_payload->>'discount_type', 'amount');
  discount_value_value numeric := greatest(coalesce((p_payload->>'discount_value')::numeric, 0), 0);
  shipping_value numeric := greatest(coalesce((p_payload->>'shipping_fee')::numeric, 0), 0);
  vat_value text := case when p_payload->>'vat_mode' in ('5', '8', '10', 'per_item')
    then p_payload->>'vat_mode' else 'included' end;
  item_rate numeric;
  base_5 numeric := 0;
  base_8 numeric := 0;
  base_10 numeric := 0;
  keep_ratio numeric;
begin
  if (select auth.uid()) is null then raise exception 'Cần đăng nhập' using errcode = '42501'; end if;
  if nullif(trim(p_payload->>'customer_name'), '') is null then raise exception 'Thiếu tên khách hàng'; end if;
  if jsonb_array_length(coalesce(p_payload->'items', '[]'::jsonb)) = 0
     and coalesce(p_payload->>'status', 'draft') <> 'draft' then
    raise exception 'Báo giá chính thức phải có sản phẩm';
  end if;

  for row_item in select value from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb))
  loop
    if nullif(trim(row_item->>'product_name'), '') is null then raise exception 'Thiếu tên sản phẩm'; end if;
    if (row_item->>'quantity')::numeric <= 0 then raise exception 'Số lượng phải lớn hơn 0'; end if;
    if (row_item->>'unit_price')::numeric < 0 then raise exception 'Đơn giá không được âm'; end if;
    calc_subtotal := calc_subtotal + round((row_item->>'quantity')::numeric * (row_item->>'unit_price')::numeric, 2);
    item_rate := case when row_item->>'vat_rate' in ('5', '8', '10') then (row_item->>'vat_rate')::numeric else 8 end;
    if item_rate = 5 then base_5 := base_5 + round((row_item->>'quantity')::numeric * (row_item->>'unit_price')::numeric, 2);
    elsif item_rate = 10 then base_10 := base_10 + round((row_item->>'quantity')::numeric * (row_item->>'unit_price')::numeric, 2);
    else base_8 := base_8 + round((row_item->>'quantity')::numeric * (row_item->>'unit_price')::numeric, 2);
    end if;
  end loop;

  calc_discount := least(calc_subtotal,
    case when discount_type_value = 'percent'
      then round(calc_subtotal * least(discount_value_value, 100) / 100, 2)
      else discount_value_value end);
  calc_total := greatest(calc_subtotal - calc_discount + shipping_value, 0);
  if vat_value = 'per_item' then
    keep_ratio := case when calc_subtotal > 0 then (calc_subtotal - calc_discount) / calc_subtotal else 0 end;
    calc_vat := round(round(base_10 * keep_ratio, 0) * 10 / 100, 0)
      + round(round(base_8 * keep_ratio, 0) * 8 / 100, 0)
      + round(round(base_5 * keep_ratio, 0) * 5 / 100, 0);
    calc_total := calc_total + calc_vat;
  elsif vat_value <> 'included' then
    calc_vat := round(calc_total * vat_value::numeric / 100, 0);
    calc_total := calc_total + calc_vat;
  end if;

  q_id := nullif(p_payload->>'id', '')::uuid;
  if q_id is null then
    insert into public.quotations (
      company_code, quotation_no, quotation_date, customer_id, customer_name, contact_name, phone, email,
      address, tax_code, note, discount_type, discount_value, shipping_fee, vat_mode,
      subtotal, discount_amount, vat_amount, total, terms, prepared_by, prepared_by_name,
      prepared_by_phone, prepared_by_email, status
    ) values (
      company_value, p_payload->>'quotation_no', (p_payload->>'quotation_date')::date,
      nullif(p_payload->>'customer_id','')::uuid, trim(p_payload->>'customer_name'),
      nullif(trim(p_payload->>'contact_name'),''), nullif(trim(p_payload->>'phone'),''),
      nullif(trim(p_payload->>'email'),''), nullif(trim(p_payload->>'address'),''),
      nullif(trim(p_payload->>'tax_code'),''), nullif(trim(p_payload->>'note'),''),
      discount_type_value, discount_value_value, shipping_value, vat_value,
      calc_subtotal, calc_discount, calc_vat, calc_total, coalesce(p_payload->'terms','{}'::jsonb),
      (select auth.uid()), nullif(trim(p_payload->>'prepared_by_name'),''),
      nullif(trim(p_payload->>'prepared_by_phone'),''), nullif(trim(p_payload->>'prepared_by_email'),''),
      coalesce((p_payload->>'status')::public.quotation_status, 'draft')
    ) returning id into q_id;
  else
    update public.quotations set
      quotation_no=p_payload->>'quotation_no', quotation_date=(p_payload->>'quotation_date')::date,
      customer_id=nullif(p_payload->>'customer_id','')::uuid, customer_name=trim(p_payload->>'customer_name'),
      contact_name=nullif(trim(p_payload->>'contact_name'),''), phone=nullif(trim(p_payload->>'phone'),''),
      email=nullif(trim(p_payload->>'email'),''), address=nullif(trim(p_payload->>'address'),''),
      tax_code=nullif(trim(p_payload->>'tax_code'),''), note=nullif(trim(p_payload->>'note'),''),
      discount_type=discount_type_value, discount_value=discount_value_value,
      shipping_fee=shipping_value, vat_mode=vat_value, subtotal=calc_subtotal,
      discount_amount=calc_discount, vat_amount=calc_vat, total=calc_total,
      terms=coalesce(p_payload->'terms','{}'::jsonb),
      prepared_by_name=nullif(trim(p_payload->>'prepared_by_name'),''),
      prepared_by_phone=nullif(trim(p_payload->>'prepared_by_phone'),''),
      prepared_by_email=nullif(trim(p_payload->>'prepared_by_email'),''),
      status=(p_payload->>'status')::public.quotation_status,
      updated_at=now()
    where id=q_id;
    delete from public.quotation_items where quotation_id=q_id;
  end if;

  for row_item in select value from jsonb_array_elements(coalesce(p_payload->'items', '[]'::jsonb))
  loop
    insert into public.quotation_items (
      quotation_id, position, product_id, product_code, product_name, description, brand, quantity, unit, unit_price, vat_rate
    ) values (
      q_id, (row_item->>'position')::integer, nullif(row_item->>'product_id','')::uuid,
      nullif(trim(row_item->>'product_code'),''), trim(row_item->>'product_name'),
      nullif(trim(row_item->>'description'),''),
      nullif(trim(row_item->>'brand'),''), (row_item->>'quantity')::numeric,
      coalesce(nullif(trim(row_item->>'unit'),''),'Cái'), (row_item->>'unit_price')::numeric,
      case when row_item->>'vat_rate' in ('5', '8', '10') then (row_item->>'vat_rate')::numeric else 8 end
    );
  end loop;
  return q_id;
end;
$$;

revoke execute on function public.save_quotation(jsonb) from public, anon, authenticated;

create or replace function public.save_quotation_v2(p_payload jsonb, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := nullif(p_payload->>'id', '')::uuid;
  v_old public.quotations;
  v_new public.quotations;
  v_old_items integer := 0;
  v_new_items integer;
  v_payload jsonb := p_payload;
  v_date date;
  v_company text;
  v_customer uuid;
  v_last_editor text;
  v_changes jsonb;
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'Tài khoản của bạn không có quyền lưu báo giá.' using errcode = '42501';
  end if;

  if v_id is not null then
    select * into v_old from public.quotations where id = v_id and deleted_at is null for update;
    if not found then
      raise exception 'Không tìm thấy báo giá (có thể đã bị xóa).' using errcode = 'P0002';
    end if;
    if not public.can_edit_quotation(v_old.prepared_by) then
      raise exception 'Bạn chỉ sửa được báo giá do mình lập.' using errcode = '42501';
    end if;
    if p_expected_updated_at is not null and v_old.updated_at is distinct from p_expected_updated_at then
      select actor_name into v_last_editor from public.quotation_audit_log
      where quotation_id = v_id order by created_at desc limit 1;
      raise exception 'Báo giá đã được % cập nhật lúc %.',
        coalesce(v_last_editor, 'người khác'), to_char(v_old.updated_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI DD/MM/YYYY')
        using errcode = '40001';
    end if;
    select count(*) into v_old_items from public.quotation_items where quotation_id = v_id;
    -- The number and company never change after creation.
    v_payload := v_payload || jsonb_build_object(
      'quotation_no', v_old.quotation_no,
      'company_code', v_old.company_code
    );
  else
    v_date := coalesce(nullif(p_payload->>'quotation_date', '')::date, current_date);
    v_company := case when p_payload->>'company_code' = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
    v_payload := v_payload || jsonb_build_object(
      'id', '',
      'company_code', v_company,
      'quotation_date', v_date,
      'quotation_no', public.next_quotation_number_for_company(v_date, v_company)
    );
  end if;

  -- Remember the customer in the shared quotation_customers directory.
  if nullif(v_payload->>'customer_id', '') is null and nullif(btrim(v_payload->>'customer_name'), '') is not null then
    select c.id into v_customer
    from public.quotation_customers c
    where c.deleted_at is null
      and (
        (nullif(btrim(v_payload->>'tax_code'), '') is not null and c.tax_code = btrim(v_payload->>'tax_code'))
        or (lower(btrim(c.name)) = lower(btrim(v_payload->>'customer_name'))
            and coalesce(c.phone, '') = coalesce(nullif(btrim(v_payload->>'phone'), ''), ''))
      )
    order by c.updated_at desc
    limit 1;

    if v_customer is null then
      insert into public.quotation_customers (name, contact_name, phone, email, address, tax_code, created_by)
      values (
        left(btrim(v_payload->>'customer_name'), 200),
        nullif(btrim(v_payload->>'contact_name'), ''),
        nullif(btrim(v_payload->>'phone'), ''),
        nullif(btrim(v_payload->>'email'), ''),
        nullif(btrim(v_payload->>'address'), ''),
        nullif(btrim(v_payload->>'tax_code'), ''),
        v_uid
      )
      returning id into v_customer;
    end if;

    v_payload := v_payload || jsonb_build_object('customer_id', v_customer);
  end if;

  begin
    v_id := public.save_quotation(v_payload);
  exception when unique_violation then
    raise exception 'Số báo giá % đã tồn tại. Hãy lưu lại để được cấp số mới.', v_payload->>'quotation_no'
      using errcode = '23505';
  end;

  update public.quotations set updated_by = v_uid where id = v_id
  returning * into v_new;
  select count(*) into v_new_items from public.quotation_items where quotation_id = v_id;

  if v_old.id is null then
    insert into public.quotation_audit_log (quotation_id, actor_id, actor_name, action, changes)
    values (v_id, v_uid, public.quotation_actor_name(), 'create',
      jsonb_build_object('quotation_no', v_new.quotation_no, 'status', v_new.status::text, 'total', v_new.total, 'item_count', v_new_items));
  else
    v_changes := public.quotation_audit_diff(
      public.quotation_audit_snapshot(v_old, v_old_items),
      public.quotation_audit_snapshot(v_new, v_new_items)
    );
    if v_changes <> '{}'::jsonb then
      insert into public.quotation_audit_log (quotation_id, actor_id, actor_name, action, changes)
      values (v_id, v_uid, public.quotation_actor_name(), 'update', v_changes);
    end if;
  end if;

  return jsonb_build_object(
    'id', v_new.id,
    'company_code', v_new.company_code,
    'quotation_no', v_new.quotation_no,
    'quotation_date', v_new.quotation_date,
    'status', v_new.status::text,
    'updated_at', v_new.updated_at,
    'customer_id', v_new.customer_id
  );
end;
$$;

revoke execute on function public.save_quotation_v2(jsonb, timestamptz) from public, anon;
grant execute on function public.save_quotation_v2(jsonb, timestamptz) to authenticated;

-- ─── 4. Replace list_quotations & quotation_stats (avoid PostgREST overload) ─

drop function if exists public.list_quotations(text, text, date, date, boolean, text, boolean, integer, integer);
drop function if exists public.quotation_stats(boolean);

create or replace function public.list_quotations(
  p_search text default null,
  p_status text default null,
  p_from date default null,
  p_to date default null,
  p_mine boolean default false,
  p_sort text default 'created_at',
  p_desc boolean default true,
  p_limit integer default 50,
  p_offset integer default 0,
  p_company_code text default 'minh_triet'
)
returns table (
  id uuid,
  quotation_no text,
  quotation_date date,
  customer_name text,
  contact_name text,
  phone text,
  total numeric,
  status text,
  prepared_by uuid,
  prepared_by_name text,
  created_at timestamptz,
  updated_at timestamptz,
  can_edit boolean,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_company text := case when p_company_code = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
  v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_digits text := case
    when btrim(coalesce(p_search, '')) ~ '^[0-9 .()+-]+$'
      then nullif(regexp_replace(p_search, '[^0-9]+', '', 'g'), '')
  end;
  v_sort text := case
    when p_sort in ('created_at', 'quotation_date', 'total', 'quotation_no', 'customer_name') then p_sort
    else 'created_at'
  end;
  v_desc boolean := coalesce(p_desc, true);
  v_admin boolean := public.is_admin();
begin
  if not public.is_active_user() then
    raise exception 'Tài khoản của bạn không có quyền xem báo giá.' using errcode = '42501';
  end if;

  return query
  select
    q.id, q.quotation_no, q.quotation_date, q.customer_name, q.contact_name, q.phone, q.total,
    q.status::text, q.prepared_by, q.prepared_by_name, q.created_at, q.updated_at,
    (q.prepared_by = auth.uid() or v_admin),
    count(*) over ()::bigint
  from public.quotations q
  where q.deleted_at is null
    and q.company_code = v_company
    and (
      v_search is null
      or position(v_search in lower(concat_ws(' ',
        q.quotation_no, q.customer_name, q.contact_name, q.phone, q.tax_code, q.prepared_by_name))) > 0
      or (length(v_digits) >= 3
        and position(v_digits in regexp_replace(coalesce(q.phone, ''), '[^0-9]+', '', 'g')) > 0)
      or exists (
        select 1
        from public.quotation_items qi
        where qi.quotation_id = q.id
          and position(v_search in lower(concat_ws(' ',
            qi.product_code, qi.product_name, qi.description, qi.brand))) > 0
      )
    )
    and (p_status is null or p_status = '' or q.status::text = p_status)
    and (p_from is null or q.quotation_date >= p_from)
    and (p_to is null or q.quotation_date <= p_to)
    and (not coalesce(p_mine, false) or q.prepared_by = auth.uid())
  order by
    case when v_sort = 'created_at' and v_desc then q.created_at end desc,
    case when v_sort = 'created_at' and not v_desc then q.created_at end asc,
    case when v_sort = 'quotation_date' and v_desc then q.quotation_date end desc,
    case when v_sort = 'quotation_date' and not v_desc then q.quotation_date end asc,
    case when v_sort = 'total' and v_desc then q.total end desc,
    case when v_sort = 'total' and not v_desc then q.total end asc,
    case when v_sort = 'quotation_no' and v_desc then q.quotation_no end desc,
    case when v_sort = 'quotation_no' and not v_desc then q.quotation_no end asc,
    case when v_sort = 'customer_name' and v_desc then lower(q.customer_name) end desc,
    case when v_sort = 'customer_name' and not v_desc then lower(q.customer_name) end asc,
    q.created_at desc,
    q.id
  limit least(greatest(coalesce(p_limit, 50), 1), 5000)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke execute on function public.list_quotations(text, text, date, date, boolean, text, boolean, integer, integer, text) from public, anon;
grant execute on function public.list_quotations(text, text, date, date, boolean, text, boolean, integer, integer, text) to authenticated;

create or replace function public.quotation_stats(
  p_mine boolean default false,
  p_company_code text default 'minh_triet'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_company text := case when p_company_code = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
  v_result jsonb;
  v_month_start date := date_trunc('month', (now() at time zone 'Asia/Ho_Chi_Minh'))::date;
begin
  if not public.is_active_user() then
    raise exception 'Tài khoản của bạn không có quyền xem báo giá.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total', count(*),
    'draft', count(*) filter (where q.status = 'draft'),
    'created', count(*) filter (where q.status = 'created'),
    'sent', count(*) filter (where q.status = 'sent'),
    'confirmed', count(*) filter (where q.status = 'confirmed'),
    'cancelled', count(*) filter (where q.status = 'cancelled'),
    'month_count', count(*) filter (where q.quotation_date >= v_month_start and q.status <> 'cancelled'),
    'month_value', coalesce(sum(q.total) filter (where q.quotation_date >= v_month_start and q.status <> 'cancelled'), 0),
    'month_confirmed_value', coalesce(sum(q.total) filter (where q.quotation_date >= v_month_start and q.status = 'confirmed'), 0)
  )
  into v_result
  from public.quotations q
  where q.deleted_at is null
    and q.company_code = v_company
    and (not coalesce(p_mine, false) or q.prepared_by = auth.uid());

  return v_result;
end;
$$;

revoke execute on function public.quotation_stats(boolean, text) from public, anon;
grant execute on function public.quotation_stats(boolean, text) to authenticated;

-- ─── 5. Admin RPCs: add p_kind = 'minh_tam' if admin schema is installed ────

do $admin$
begin
  if to_regprocedure('quotation_admin_private.require_admin()') is not null then
    execute $fn$
      create or replace function quotation_admin_private.list_quotations(
        p_kind text, p_search text, p_status text, p_from date, p_to date,
        p_creator uuid, p_deleted boolean, p_sort text, p_desc boolean,
        p_limit integer, p_offset integer
      )
      returns jsonb language plpgsql stable security definer set search_path = '' as $body$
      declare
        v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
        v_digits text := case when coalesce(p_search, '') ~ '^[0-9 +().-]+$'
          then nullif(regexp_replace(p_search, '\D', '', 'g'), '') end;
        v_sort text := case when p_sort in ('created_at','quotation_date','quotation_no','customer_name','total','deleted_at') then p_sort else 'created_at' end;
        v_desc boolean := coalesce(p_desc, true);
        v_month date := date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date;
        v_is_standard boolean := p_kind in ('standard', 'minh_tam');
        v_company text := case when p_kind = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
        v_result jsonb;
      begin
        perform quotation_admin_private.require_admin();
        if p_kind is null or p_kind not in ('standard','minh_tam','knm') or (p_from is not null and p_to is not null and p_from > p_to)
          or (p_status is not null and p_status <> '' and (not v_is_standard or p_status not in ('draft','created','sent','confirmed','cancelled'))) then
          raise exception 'Bộ lọc không hợp lệ.' using errcode = '22023';
        end if;
        if length(v_digits) < 3 then v_digits := null; end if;
        with source as (
          select p_kind::text as kind, q.id, q.quotation_no, q.quotation_date, q.customer_name,
            q.contact_name, q.phone, q.email, q.tax_code, q.total, q.status::text,
            q.prepared_by as creator_id, q.prepared_by_name as creator_name,
            q.created_at, q.updated_at, q.deleted_at
          from public.quotations q where v_is_standard and q.company_code = v_company
          union all
          select 'knm'::text, k.id, k.quotation_no, k.quotation_date, k.customer_name,
            k.customer_contact, k.customer_phone, k.customer_email, k.customer_tax_code,
            k.total, null::text, k.created_by, k.created_by_name, k.created_at, k.updated_at, k.deleted_at
          from public.knm_quotations k where p_kind = 'knm'
        ), filtered as (
          select * from source q
          where ((coalesce(p_deleted, false) and q.deleted_at is not null) or (not coalesce(p_deleted, false) and q.deleted_at is null))
            and (v_search is null or position(v_search in lower(concat_ws(' ', q.quotation_no, q.customer_name, q.contact_name, q.phone, q.email, q.tax_code, q.creator_name))) > 0
              or (v_digits is not null and (position(v_digits in regexp_replace(coalesce(q.phone,''), '\D','','g')) > 0
                or position(v_digits in regexp_replace(coalesce(q.tax_code,''), '\D','','g')) > 0)))
            and (nullif(p_status,'') is null or q.status = p_status)
            and (p_from is null or q.quotation_date >= p_from)
            and (p_to is null or q.quotation_date <= p_to)
            and (p_creator is null or q.creator_id = p_creator)
        ), ordered as (
          select q.*, row_number() over (order by
            case when v_sort = 'created_at' and v_desc then q.created_at end desc,
            case when v_sort = 'created_at' and not v_desc then q.created_at end asc,
            case when v_sort = 'quotation_date' and v_desc then q.quotation_date end desc,
            case when v_sort = 'quotation_date' and not v_desc then q.quotation_date end asc,
            case when v_sort = 'quotation_no' and v_desc then q.quotation_no end desc,
            case when v_sort = 'quotation_no' and not v_desc then q.quotation_no end asc,
            case when v_sort = 'customer_name' and v_desc then lower(q.customer_name) end desc,
            case when v_sort = 'customer_name' and not v_desc then lower(q.customer_name) end asc,
            case when v_sort = 'total' and v_desc then q.total end desc,
            case when v_sort = 'total' and not v_desc then q.total end asc,
            case when v_sort = 'deleted_at' and v_desc then q.deleted_at end desc,
            case when v_sort = 'deleted_at' and not v_desc then q.deleted_at end asc,
            q.created_at desc, q.id
          ) as ordinal from filtered q
        ), page as (
          select * from ordered order by ordinal
          limit least(greatest(coalesce(p_limit, 50),1),5000) offset greatest(coalesce(p_offset,0),0)
        ), creators as (
          select distinct on (creator_id) creator_id as id, coalesce(nullif(btrim(creator_name),''),'Nhân viên chưa có tên') as name
          from source where creator_id is not null order by creator_id, updated_at desc
        )
        select jsonb_build_object(
          'rows', (select coalesce(jsonb_agg(to_jsonb(p) - 'ordinal' order by p.ordinal), '[]'::jsonb) from page p),
          'total_count', (select count(*) from filtered),
          'summary', (select jsonb_build_object(
            'total', count(*), 'value', coalesce(sum(total) filter (where status is distinct from 'cancelled'),0),
            'draft', count(*) filter (where status = 'draft'), 'confirmed', count(*) filter (where status = 'confirmed'),
            'month', count(*) filter (where quotation_date >= v_month and quotation_date < (v_month + interval '1 month')::date),
            'recent', count(*) filter (where updated_at >= now() - interval '7 days')
          ) from filtered),
          'creators', (select coalesce(jsonb_agg(to_jsonb(c) order by lower(c.name), c.id), '[]'::jsonb) from creators c)
        ) into v_result;
        return v_result;
      end;
      $body$;
    $fn$;

    execute $fn$
      create or replace function quotation_admin_private.get_quotation(p_kind text, p_id uuid)
      returns jsonb language plpgsql stable security definer set search_path = '' as $body$
      declare
        v_record jsonb;
        v_history jsonb;
        v_company text := case when p_kind = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
      begin
        perform quotation_admin_private.require_admin();
        if p_kind in ('standard', 'minh_tam') then
          select to_jsonb(q) || jsonb_build_object('quotation_items', (
            select coalesce(jsonb_agg(to_jsonb(i) order by i.position), '[]'::jsonb)
            from public.quotation_items i where i.quotation_id = q.id
          )) into v_record from public.quotations q where q.id = p_id and q.company_code = v_company;
          select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc,h.id desc),'[]'::jsonb) into v_history
          from (select id, actor_name, action, changes, created_at from public.quotation_audit_log
            where quotation_id = p_id order by created_at desc,id desc limit 50) h;
        elsif p_kind = 'knm' then
          select to_jsonb(k) into v_record from public.knm_quotations k where k.id = p_id;
          select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc,h.id desc),'[]'::jsonb) into v_history
          from (select id, actor_name, action, changes, created_at from public.knm_quotation_audit_log
            where quotation_id = p_id order by created_at desc,id desc limit 50) h;
        else raise exception 'Loại báo giá không hợp lệ.' using errcode = '22023';
        end if;
        if v_record is null then raise exception 'Không tìm thấy báo giá.' using errcode = 'P0002'; end if;
        return jsonb_build_object('record', v_record, 'history', v_history);
      end;
      $body$;
    $fn$;

    execute $fn$
      create or replace function quotation_admin_private.change_quotation(
        p_kind text, p_id uuid, p_action text, p_expected_updated_at timestamptz, p_status text
      )
      returns jsonb language plpgsql security definer set search_path = '' as $body$
      declare
        v_standard public.quotations;
        v_knm public.knm_quotations;
        v_updated timestamptz;
        v_deleted timestamptz;
        v_status text;
        v_is_standard boolean := p_kind in ('standard', 'minh_tam');
        v_company text := case when p_kind = 'minh_tam' then 'minh_tam' else 'minh_triet' end;
      begin
        perform quotation_admin_private.require_admin();
        if p_kind is null or p_kind not in ('standard','minh_tam','knm') or p_action is null or p_action not in ('delete','status','restore') then
          raise exception 'Thao tác không hợp lệ.' using errcode = '22023';
        end if;
        if v_is_standard then
          select * into v_standard from public.quotations where id = p_id and company_code = v_company for update;
          if not found then raise exception 'Không tìm thấy báo giá.' using errcode = 'P0002'; end if;
          v_updated := v_standard.updated_at; v_deleted := v_standard.deleted_at; v_status := v_standard.status::text;
        else
          select * into v_knm from public.knm_quotations where id = p_id for update;
          if not found then raise exception 'Không tìm thấy báo giá.' using errcode = 'P0002'; end if;
          v_updated := v_knm.updated_at; v_deleted := v_knm.deleted_at;
        end if;
        if p_expected_updated_at is null or v_updated is distinct from p_expected_updated_at then
          raise exception 'Báo giá đã thay đổi. Hãy làm mới danh sách trước khi thao tác.' using errcode = '40001';
        end if;
        if (p_action = 'restore' and v_deleted is null) or (p_action <> 'restore' and v_deleted is not null) then
          raise exception 'Báo giá đã được xóa hoặc khôi phục ở phiên khác.' using errcode = '40001';
        end if;
        if p_action = 'restore' then
          if v_is_standard then
            update public.quotations set deleted_at = null, updated_at = clock_timestamp(), updated_by = auth.uid() where id = p_id;
            insert into public.quotation_audit_log (quotation_id,actor_id,actor_name,action,changes)
            values (p_id,auth.uid(),public.quotation_actor_name(),'restore',jsonb_build_object('deleted_at',jsonb_build_object('from',v_deleted,'to',null)));
          else
            update public.knm_quotations set deleted_at = null, updated_at = clock_timestamp(), updated_by = auth.uid(), updated_by_name = public.knm_actor_name() where id = p_id;
            insert into public.knm_quotation_audit_log (quotation_id,actor_id,actor_name,action,changes)
            values (p_id,auth.uid(),public.knm_actor_name(),'restore',jsonb_build_object('deleted_at',jsonb_build_object('from',v_deleted,'to',null)));
          end if;
        elsif p_action = 'delete' then
          if v_is_standard then perform public.delete_quotation_draft(p_id);
          else perform public.delete_knm_quotation(p_id); end if;
        else
          if not v_is_standard or p_status is null or p_status not in ('draft','created','sent','confirmed','cancelled') then
            raise exception 'Trạng thái không hợp lệ.' using errcode = '22023';
          end if;
          if p_status <> v_status then perform public.set_quotation_status(p_id,p_status); end if;
        end if;
        return jsonb_build_object('id', p_id, 'kind', p_kind, 'action', p_action);
      end;
      $body$;
    $fn$;
  end if;
end
$admin$;

notify pgrst, 'reload schema';
commit;
