-- Báo giá Minh Triết — tìm kiếm nâng cao cho danh sách và gợi ý khách hàng.
-- Prerequisite: supabase_quotation_management.sql, supabase_quotation_v2.sql (đã chạy trước đó).
-- Re-runnable. Giữ nguyên chữ ký tham số và kiểu trả về của hai hàm; nội dung trùng với
-- supabase_quotation_v2.sql (chạy một trong hai là đủ).
--
-- list_quotations: tìm theo sản phẩm trong quotation_items (mã, tên, mô tả, thương hiệu),
--   SĐT bỏ dấu phân cách, sort theo customer_name.
-- search_quotation_customers: chuỗi rỗng trả về 8 khách hàng gần đây; tìm từ 1 ký tự.
begin;

-- p_sort: 'created_at' | 'quotation_date' | 'total' | 'quotation_no' | 'customer_name'.
-- p_search matches the quotation header, any product line (code, name, description,
-- brand) and — when the search looks like a phone number — the phone with its
-- separators removed ('0901234567' finds '0901.234.567').
create or replace function public.list_quotations(
  p_search text default null,
  p_status text default null,
  p_from date default null,
  p_to date default null,
  p_mine boolean default false,
  p_sort text default 'created_at',
  p_desc boolean default true,
  p_limit integer default 50,
  p_offset integer default 0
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
  v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  -- Digits-only phone match, only for phone-like input of 3+ digits so that a product
  -- search such as 'GBH 2-26' does not also match every phone containing '226'.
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

revoke execute on function public.list_quotations(text, text, date, date, boolean, text, boolean, integer, integer) from public, anon;
grant execute on function public.list_quotations(text, text, date, date, boolean, text, boolean, integer, integer) to authenticated;

-- ─── Customer autocomplete ───────────────────────────────────────────────────
-- Empty search: the 8 most recently updated customers ("Khách hàng gần đây").
-- Otherwise: name, contact, phone (also without separators) or tax code; names
-- starting with the search come first.

create or replace function public.search_quotation_customers(p_search text)
returns table (id uuid, name text, contact_name text, phone text, email text, address text, tax_code text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_search text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_digits text := case
    when btrim(coalesce(p_search, '')) ~ '^[0-9 .()+-]+$'
      then nullif(regexp_replace(p_search, '[^0-9]+', '', 'g'), '')
  end;
begin
  if not public.is_active_user() then
    raise exception 'Tài khoản của bạn không có quyền xem khách hàng.' using errcode = '42501';
  end if;

  if v_search is null then
    return query
    select c.id, c.name, c.contact_name, c.phone, c.email, c.address, c.tax_code
    from public.quotation_customers c
    where c.deleted_at is null
    order by c.updated_at desc
    limit 8;
    return;
  end if;

  return query
  select c.id, c.name, c.contact_name, c.phone, c.email, c.address, c.tax_code
  from public.quotation_customers c
  where c.deleted_at is null
    and (
      position(v_search in lower(concat_ws(' ', c.name, c.contact_name, c.phone, c.tax_code))) > 0
      or (length(v_digits) >= 3
        and position(v_digits in regexp_replace(coalesce(c.phone, ''), '[^0-9]+', '', 'g')) > 0)
    )
  order by (left(lower(c.name), length(v_search)) = v_search) desc, c.updated_at desc
  limit 8;
end;
$$;

revoke execute on function public.search_quotation_customers(text) from public, anon;
grant execute on function public.search_quotation_customers(text) to authenticated;

commit;
