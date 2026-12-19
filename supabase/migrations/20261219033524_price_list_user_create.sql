-- Thêm nhanh mã mới vào bảng giá từ báo giá Minh Triết, báo giá KNM và /bang-gia — docs/price-list.md.
-- Prerequisite: 20261218030305_price_list.sql, 20261218041755_price_list_admin.sql.
-- Re-runnable.
--
-- Least privilege: an active user may only CREATE a key that does not exist yet (active or not).
-- No direct INSERT grant, admin_price_list_save stays admin-only, and existing rows are never
-- edited, deactivated, re-activated or released here. New rows are "Nhập tay" (is_manual) and
-- logged in price_list_changes like an admin create.
begin;

-- p_item: { brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty,
-- price_label, vat_included, price_date, note, search_text } — same shape as admin_price_list_save.
create or replace function public.price_list_user_create(p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text;
  v_row public.price_list_items;
  v_brand text; v_model text; v_sku text; v_name text; v_unit text;
  v_retail bigint; v_wholesale bigint; v_min_qty integer; v_label text; v_vat boolean;
  v_date date; v_note text; v_search text;
  v_key text;
  v_other public.price_list_items;
begin
  if not coalesce(public.is_active_user(), false) then
    raise exception 'Bạn cần đăng nhập bằng tài khoản đang hoạt động.' using errcode = '42501';
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.username), ''))
  into v_actor_name
  from public.profiles p
  where p.id = auth.uid();
  v_actor_name := coalesce(v_actor_name, 'Nhân viên');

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
  -- Same limits as MAX_TEXT in src/utils/priceListAdmin.js.
  if char_length(v_brand) > 60 or char_length(v_model) > 120 or char_length(v_name) > 300
     or (v_sku is not null and char_length(v_sku) > 60)
     or (v_unit is not null and char_length(v_unit) > 30)
     or (v_label is not null and char_length(v_label) > 60)
     or (v_note is not null and char_length(v_note) > 500) then
    raise exception 'Nội dung quá dài (hãng 60, model 120, mã hàng 60, tên 300, ĐVT 30, nhãn giá 60, ghi chú 500 ký tự).'
      using errcode = '22023';
  end if;
  if coalesce(v_retail, 0) < 0 or coalesce(v_wholesale, 0) < 0 then
    raise exception 'Giá không được âm.' using errcode = '22023';
  end if;
  if v_min_qty is not null and v_min_qty <= 0 then
    raise exception 'Số lượng tối thiểu để lấy giá sỉ phải lớn hơn 0.' using errcode = '22023';
  end if;

  -- Any existing row with this key blocks the create, including inactive ones.
  v_key := lower(v_brand) || '|' || lower(coalesce(v_sku, v_model));
  select * into v_other from public.price_list_items where item_key = v_key;
  if found then
    raise exception 'Đã có mã % % trong bảng giá%.',
      v_other.brand,
      coalesce(v_other.sku, v_other.model),
      case when v_other.is_active then '' else ' (đang ngưng bán)' end
      using errcode = '23505';
  end if;

  begin
    insert into public.price_list_items (
      brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label,
      vat_included, price_date, note, search_text, is_active, is_manual, manual_by, manual_at
    ) values (
      v_brand, v_model, v_sku, v_name, v_unit, v_retail, v_wholesale, v_min_qty, v_label,
      v_vat, v_date, v_note, v_search, true, true, auth.uid(), now()
    )
    returning * into v_row;
  exception when unique_violation then
    -- Someone created the same key between the check above and this insert.
    raise exception 'Đã có mã % % trong bảng giá.', v_brand, coalesce(v_sku, v_model) using errcode = '23505';
  end;

  insert into public.price_list_changes (item_id, action, actor_id, actor_name, changes)
  values (v_row.id, 'create', auth.uid(), v_actor_name,
    public.price_list_diff('{}'::jsonb, public.price_list_item_json(v_row)));

  return public.price_list_item_json(v_row);
end;
$$;

revoke execute on function public.price_list_user_create(jsonb) from public, anon;
grant execute on function public.price_list_user_create(jsonb) to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.price_list_user_create(jsonb) to service_role;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
