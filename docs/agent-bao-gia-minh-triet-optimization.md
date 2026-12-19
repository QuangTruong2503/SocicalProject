# Đặc tả tối ưu toàn diện Báo giá Minh Triết (`/bao-gia-minh-triet`)

> Tài liệu đặc tả kỹ thuật chi tiết dành cho AI Agent triển khai đợt tối ưu toàn diện module **Báo giá Minh Triết** (`/bao-gia-minh-triet`, `/bao-gia-minh-triet/tao-moi`, `/bao-gia-minh-triet/:id/chinh-sua`). Mọi đường dẫn tệp, số dòng, tên hàm, tên bảng/RPC, cấu trúc file Excel mẫu và hành vi UI/UX trong tài liệu này đã được đối chiếu trực tiếp với mã nguồn repository và kết quả kiểm tra bằng Playwright.

---

## Bối cảnh, Mục tiêu & Phạm vi

### Mục tiêu chính
1. **Khắc phục triệt để lỗi logic & tính nhất quán dữ liệu**:
   - Đồng bộ `Tạm tính`, `Chiết khấu`, `Phí vận chuyển` (khi `> 0`) và dòng `Bằng chữ` giữa màn hình soạn thảo, bản xem trước/in (`PrintInvoice`), file **PDF** và file **Excel**.
   - Sửa lỗi nhập Excel biến số có dấu ngăn cách (`2,500,000` / `2.500.000`) thành `0`.
   - Sửa lỗi dính dữ liệu khách hàng cũ khi chọn khách hàng mới.
   - Đồng bộ tọa độ dấu mộc đã kéo (`stampPosition.x`, `stampPosition.y`, `scale`) sang file PDF.
   - Cung cấp thanh gợi ý **quy đổi đơn giá 1-click** khi đổi chế độ VAT (không tự ý sửa giá người dùng gõ tay).
2. **Nâng cấp UI/UX & năng suất lập báo giá**:
   - Vá vỡ layout khối Chiết khấu / Phí vận chuyển trên desktop và mobile `390px`.
   - Cân đối bố cục card thông tin khách hàng, đơn báo giá và người lập báo giá.
   - Bổ sung phím tắt (`Ctrl+S` / `Cmd+S`, `Enter` dòng cuối tự thêm dòng), nút nhân bản dòng, dropdown `Excel ▾`, dán nhanh nhiều dòng từ Excel/Google Sheets, chép tóm tắt gửi Zalo, và Card layout cho bảng sản phẩm trên mobile (`≤ 768px`).
   - Dọn dead code cũ trong module báo giá Minh Triết.
3. **Nâng cấp màn Danh sách (`/bao-gia-minh-triet`) & SQL Supabase**:
   - Đồng bộ filter/sort/page lên URL query params (`useSearchParams`).
   - Click `StatTile` để lọc nhanh theo trạng thái / tháng này.
   - Xuất PDF và chép tóm tắt Zalo trực tiếp từ danh sách.
   - Mở rộng RPC SQL để tìm kiếm theo **tên/mã/mô tả/thương hiệu sản phẩm** trong `quotation_items`, chuẩn hóa SĐT, sort theo `customer_name`, và gợi ý **khách hàng gần đây** khi focus ô trống — đảm bảo tương thích ngược nếu DB chưa chạy SQL mới.

### Ngoài phạm vi (KHÔNG sửa)
- **Không sửa** luồng báo giá KNM (`src/pages/QuotationKnm/*`, `src/components/quotationKnm/*`, `src/utils/knmQuotation*.js`).
- **Không sửa** trang `/bang-gia` hoặc schema/RPC của `price_list_items` (chỉ thêm trường phụ runtime `source_gross_price` trong `applyPriceItemToMinhTrietRow` ở `src/utils/priceListSuggestions.js`).
- **Không phá vỡ** chữ ký tham số hoặc kiểu trả về hiện có của `public.save_quotation_v2`, `public.list_quotations`, `public.search_quotation_customers`, và `public.admin_list_quotations`.
- **Không in** trường `quotation.note` lên Print / PDF / Excel (giữ là ghi chú nội bộ, đổi nhãn rõ trên UI).

---

## Hiện trạng đã xác minh (Playwright + Mã nguồn)

### Kết quả khảo sát bằng Playwright
- **Trang live** `https://zeplao.netlify.app/bao-gia-minh-triet`:
  - Trạng thái `200`, được bảo vệ bởi `ProtectedRoute` (màn yêu cầu đăng nhập).
  - Không có `pageerror`, không có request lỗi, không tràn ngang ở Desktop (`1440×900`) và Mobile (`390×844`).
- **Bản render cục bộ** `http://127.0.0.1:5180/bao-gia-minh-triet/tao-moi` (`npm run preview:price-list`):
  - Desktop `1440×900`: `scrollWidth=1440`, `scrollHeight=2144`, `headerHeight≈125px`, `tableWrap` không tràn ngang (`1348 === 1348`).
  - Mobile `390×844`: `scrollWidth=390`, `scrollHeight=2983`, `tableHasHScroll=true`; khối Chiết khấu / Phí vận chuyển bị đẩy tràn khỏi mép trái màn hình.
  - Popover `ProductPriceCombobox` hoạt động tốt (portal, highlight, đơn giá + nhãn VAT), `Preview` mở modal trắng chuẩn A4 nhưng thiếu Chiết khấu/Phí ship/Bằng chữ và để trống số báo giá.

### Bảng vấn đề chi tiết (đối chiếu đúng tệp & dòng)

| # | Nhóm | Vấn đề đã xác minh | Tệp & vị trí |
|---|---|---|---|
| 1 | Logic / Xuất file | Không render `Tạm tính`, `Chiết khấu`, `Phí vận chuyển` và `Bằng chữ` → cộng các dòng SP bị lệch với tổng tiền | `src/components/quotation/PrintInvoice.jsx` (L140–L155), `src/utils/quotationPdf.js` (L267–L290), `src/utils/quotationExcel.js` (L80–L83, L134–L145) |
| 2 | UI / Responsive | `.adjustments input` và `.adjustments select` thiếu selector trong bộ style input chung (hiển thị viền mặc định). `.totalsRow` không có `gap`/`flex-wrap` → dính sát hộp tổng trên desktop, văng khỏi mép trái trên mobile `390px` | `src/pages/Quotation/Quotation.module.css` (L79–L82, L202, L457–L460) |
| 3 | Logic / Import | `XLSX.read(buffer, { type: 'array', cellDates: false, raw: false })` + ép `Number(row[5])` khiến giá format `"2,500,000"` hoặc `"2.500.000"` biến thành `0` | `src/utils/quotationImport.js` (L35–L48) |
| 4 | Logic / Dữ liệu | Khi `onSelect(customer)` trên `CustomerCombobox`, code fallback về dữ liệu cũ (`customer.phone \|\| current.phone`...) → chọn khách B sau khách A bị dính MST/SĐT/Email/Địa chỉ của khách A nếu khách B để trống | `src/pages/Quotation/Quotation.jsx` (L713–L722) |
| 5 | Logic / PDF | Kéo dấu mộc trong Xem trước lưu `stampPosition.x` và `stampPosition.y`, nhưng `exportQuotationToPdf` bỏ qua `x, y` và luôn vẽ chính giữa khối chữ ký | `src/utils/quotationPdf.js` (L332–L337) |
| 6 | Logic / UX | `setVatMode` đổi `Gồm VAT` ↔ `Chia VAT` ↔ `VAT từng sản phẩm` nhưng không có gợi ý quy đổi đơn giá cho các dòng đã chọn từ bảng giá | `src/pages/Quotation/Quotation.jsx` (L403–L412) |
| 7 | UI / Header | Dấu `·` thứ hai luôn được render ở dòng meta header ngay cả khi `!dirty && isNew` (không có nhãn sau nó) | `src/pages/Quotation/Quotation.jsx` (L603–L611) |
| 8 | UI / Copy | Ô `Ghi chú` không nêu rõ là ghi chú nội bộ hay sẽ in ra báo giá | `src/pages/Quotation/Quotation.jsx` (L739) |
| 9 | UI / Layout | Cột phải `Đơn báo giá` ít trường tạo khoảng trống lớn; card `Người lập báo giá` dùng `.formGrid` (4 cột) cho 3 trường; thanh công cụ sản phẩm bày 5 nút khiến tiêu đề trên mobile bị bóp thành cột hẹp; bảng sản phẩm `min-width: 1150px` buộc cuộn ngang trên mobile | `src/pages/Quotation/Quotation.jsx` (L691–L741, L745–L757, L869–L876), `src/pages/Quotation/Quotation.module.css` (L72, L147, L304–L305) |
| 10 | Danh sách / UX | Bộ lọc/sort/phân trang không lưu trên URL (`useSearchParams`); `StatTile` không click lọc nhanh được; nút xuất PDF điều hướng sang `?pdf=1`; chưa có nút chép tóm tắt Zalo; chưa sort theo `customer_name` | `src/pages/Quotation/QuotationList.jsx` (L53–L119, L209–L215, L254, L310) |
| 11 | SQL / Tìm kiếm | `list_quotations` chưa tìm được theo sản phẩm trong `quotation_items` và chưa chuẩn hóa SĐT bỏ dấu chấm/gạch/khoảng trắng; `search_quotation_customers` từ chối chuỗi `< 2` ký tự nên không hiện khách gần đây khi focus | `supabase_quotation_v2.sql` (L405–L406, L487–L498) |
| 12 | Dead code | `src/components/quotation/ProductRow.jsx` (bản `react-hook-form` đời cũ) chỉ dùng `calculateRow` từ `src/hooks/useQuotation.js`; cả hai không có bất kỳ consumer nào khác trong `src/` | `src/components/quotation/ProductRow.jsx`, `src/hooks/useQuotation.js` |

### Cấu trúc file Excel mẫu đã xác minh (`public/templates/bao-gia-minh-triet.xlsx`)
- **Sheet XML**: `xl/worksheets/sheet1.xml`
- **Các dòng từ dòng 16 trở đi**:
  - `16`: Header bảng sản phẩm (`B16:H16`)
  - `17`: Dòng sản phẩm mẫu (`B17:H17`) — được nhân bản `itemCount` lần (`delta = Math.max(0, itemCount - 1)`)
  - `18`: Dòng tổng cộng (`B18:I18`, có merge `B18:G18`)
  - `19–24`: Các dòng điều khoản (`B19` có kèm `D19`, `J19`; `B20`–`B24`)
  - `25`: Lời chào (`B25`)
  - `27`: Khu vực chữ ký (`D27`)
- **Merges hiện có**: `["B18:G18", "B13:H13", "C7:F7", "C8:F8", "C9:F9", "C10:F10", "C11:F11"]`
- **Hình ảnh chữ ký/mộc**: anchor `name="Picture 2"` trong `xl/drawings/drawing1.xml`

---

## Phần 1 — Migration & SQL Supabase

Cập nhật trực tiếp **hai tệp SQL** (giữ nguyên tính idempotent để chạy lại an toàn):
- **[MODIFY]** `supabase_quotation_v2.sql`
- **[NEW]** `supabase/migrations/20261219000000_quotation_v2_search_enhancements.sql` (chứa đúng hai `create or replace function` dưới đây để tiện chạy migration riêng)

> **Lưu ý bảo mật & tương thích ngược:**
> - Giữ nguyên chữ ký tham số và kiểu trả về của `public.list_quotations(...)` và `public.search_quotation_customers(text)`.
> - Duy trì `security definer`, `set search_path = public`, kiểm tra `public.is_active_user()`, `revoke execute ... from public, anon;` và `grant execute ... to authenticated;`.
> - Trong `supabase_quotation_v2.sql`, không chỉnh sửa `save_quotation_v2`, `set_quotation_status`, `delete_quotation_draft`, `quotation_stats`, hoặc `admin_list_quotations`.

### 1.1. Nâng cấp `public.list_quotations`
- Mở rộng `v_sort` chấp nhận thêm `'customer_name'`.
- Chuẩn hóa chữ số tìm kiếm SĐT: `v_digits text := nullif(regexp_replace(coalesce(p_search, ''), '[^0-9]+', '', 'g'), '');`
  - Chỉ so khớp `v_digits` khi `length(v_digits) >= 3` để tránh chuỗi số ngắn (như `"1"`, `"08"`) khớp tràn lan.
- Mở rộng điều kiện `WHERE`:
  - Khớp thông tin header báo giá (`quotation_no`, `customer_name`, `contact_name`, `phone`, `tax_code`, `prepared_by_name`).
  - **HOẶC** khớp SĐT đã bỏ dấu phân cách (`regexp_replace(coalesce(q.phone, ''), '[^0-9]+', '', 'g')`).
  - **HOẶC** khớp sản phẩm bên trong báo giá:
    ```sql
    exists (
      select 1
      from public.quotation_items qi
      where qi.quotation_id = q.id
        and position(v_search in lower(concat_ws(' ',
          qi.product_code, qi.product_name, qi.description, qi.brand))) > 0
    )
    ```

SQL tham chiếu:
```sql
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
  v_digits text := nullif(regexp_replace(coalesce(p_search, ''), '[^0-9]+', '', 'g'), '');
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
      or (v_digits is not null and length(v_digits) >= 3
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
```

### 1.2. Nâng cấp `public.search_quotation_customers`
- Khi `p_search` rỗng hoặc `null`: trả về tối đa **8 khách hàng gần đây nhất** (`order by c.updated_at desc limit 8`).
- Khi `length(v_search) >= 1`: tìm kiếm theo `name, contact_name, phone, tax_code` (và chuẩn hóa chữ số SĐT khi `length(v_digits) >= 3`), ưu tiên tên bắt đầu bằng `v_search`.

SQL tham chiếu:
```sql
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
  v_digits text := nullif(regexp_replace(coalesce(p_search, ''), '[^0-9]+', '', 'g'), '');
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
      or (v_digits is not null and length(v_digits) >= 3
        and position(v_digits in regexp_replace(coalesce(c.phone, ''), '[^0-9]+', '', 'g')) > 0)
    )
  order by (lower(c.name) like v_search || '%') desc, c.updated_at desc
  limit 8;
end;
$$;

revoke execute on function public.search_quotation_customers(text) from public, anon;
grant execute on function public.search_quotation_customers(text) to authenticated;
```

---

## Phần 2 — Core Utilities, VAT thông minh, Import/Paste & Bản xuất

### 2.1. **[MODIFY]** `src/utils/quotation.js`
Bổ sung các hàm thuần (không phụ thuộc React/DOM để dễ viết unit test):

1. **`parseFlexibleNumber(value, fallback = 0)`**
   - Nếu `typeof value === 'number'`: trả về `Number.isFinite(value) ? value : fallback`.
   - Làm sạch ký hiệu tiền tệ/khoảng trắng (`đ`, `vnđ`, `vnd`, `₫`, `\s`).
   - Quy tắc nhận diện dấu ngăn cách hàng nghìn vs thập phân:
     - Có cả `.` và `,`: dấu nào đứng **sau cùng** là dấu thập phân; dấu còn lại là ngăn cách hàng nghìn (`2.500.000,5` → `2500000.5`; `2,500,000.5` → `2500000.5`).
     - Chỉ có `.`: nếu khớp `/^\d{1,3}(\.\d{3})+$/` → bỏ toàn bộ `.` (VN nghìn); ngược lại giữ `.` làm thập phân (`1.5` → `1.5`, `2.500.000` → `2500000`).
     - Chỉ có `,`: nếu khớp `/^\d{1,3}(,\d{3})+$/` → bỏ toàn bộ `,` (US nghìn); ngược lại đổi `,` thành `.` (VN thập phân `1,5` → `1.5`).
   - Không hợp lệ / rỗng → trả về `fallback`.

2. **`buildSummaryRows(quotation, summary)`** *(Single Source of Truth cho Print / PDF / Excel)*
   - Trả về:
     ```js
     {
       preTotalRows: [
         // { key: 'subtotal' | 'discount' | 'shipping' | 'pre_vat' | 'vat_X', label: string, value: number }
       ],
       totalRow: {
         label: summary.vatExcluded ? 'TỔNG TIỀN ĐÃ GỒM VAT' : 'TỔNG CỘNG ĐÃ GỒM VAT',
         value: summary.total,
       },
       wordsText: `Bằng chữ: ${summary.words}`,
     }
     ```
   - Quy tắc dựng `preTotalRows`:
     - Khi `summary.discount > 0 || summary.shipping > 0`:
       - Thêm `{ key: 'subtotal', label: 'TẠM TÍNH', value: summary.subtotal }`.
       - Nếu `summary.discount > 0`: thêm `{ key: 'discount', label: quotation.discount_type === 'percent' ? \`CHIẾT KHẤU (${Number(quotation.discount_value) || 0}%)\` : 'CHIẾT KHẤU', value: -summary.discount }`.
       - Nếu `summary.shipping > 0`: thêm `{ key: 'shipping', label: 'PHÍ VẬN CHUYỂN', value: summary.shipping }`.
     - Khi `summary.vatExcluded`:
       - Thêm `{ key: 'pre_vat', label: 'TỔNG TIỀN', value: summary.preVat }`.
       - Với từng dòng trong `summary.vatLines`: thêm `{ key: \`vat_${line.rate}\`, label: \`VAT ${line.rate}%\`, value: line.amount }`.
   - Khi `discount === 0 && shipping === 0 && !vatExcluded`: `preTotalRows` rỗng (`[]`), chỉ có dòng `totalRow` + `wordsText` — giữ gọn gàng đúng như mẫu cũ.

3. **`convertItemsForVatMode(items, fromVatMode, toVatMode)`**
   - Helper lấy thuế suất áp dụng cho 1 dòng ở mode cho trước:
     - `included`: `0`
     - `common` (`'5' | '8' | '10'`): `Number(vatMode)`
     - `per_item`: `itemVatRate(item)`
   - Với mỗi dòng có `unit_price > 0` (hoặc có `source_gross_price > 0`):
     - `oldRate` = thuế suất theo `fromVatMode`; `newRate` = thuế suất theo `toVatMode`.
     - `gross = item.source_gross_price > 0 ? Number(item.source_gross_price) : Math.round(Number(item.unit_price) * (1 + oldRate / 100))`.
     - Nếu `newRate === oldRate`: giữ nguyên dòng.
     - Nếu chuyển sang `included` (`newRate === 0`): `unit_price = Math.round(gross)`.
     - Nếu chuyển sang chưa VAT (`newRate > 0`): `unit_price = Math.round(gross / (1 + newRate / 100))`.
     - Lưu giữ `source_gross_price: Math.round(gross)` để nếu người dùng bấm đổi tiếp `8% → 10% → Gồm VAT` vẫn quay về chính xác giá gốc, không lệch do làm tròn kép.
   - Trả về `{ items: nextItems, changedCount }`.

4. **`formatQuotationZaloText(quotation, summary)`**
   - Tạo đoạn text chuẩn Unicode, dễ đọc trên điện thoại khi dán vào Zalo:
     ```text
     BÁO GIÁ — CÔNG TY CP THẾ GIỚI TBCN MINH TRIẾT
     Số BG: BG-20261219-0001 | Ngày: 19/12/2026
     Khách hàng: <customer_name>

     1. <product_name> (<brand>) — <qty> <unit> × <unit_price> = <line_total> đ [| VAT x%]
     ...

     Tạm tính: ... đ          (khi có chiết khấu/ship)
     Chiết khấu: -... đ       (khi > 0)
     Phí vận chuyển: ... đ    (khi > 0)
     VAT x%: ... đ            (hoặc "VAT: Đã bao gồm")
     TỔNG CỘNG: <total> đ
     Bằng chữ: <words>
     Hiệu lực: <terms.validity>
     ```
   - Không kèm `quotation.note` (vì là ghi chú nội bộ).

5. **`duplicateItem(item)`**
   - Tạo bản sao với `key` UUID mới; xóa `id` (nếu có từ DB) để lưu thành dòng mới; giữ nguyên `product_id`, `product_code`, `product_name`, `description`, `brand`, `quantity`, `unit`, `unit_price`, `vat_rate`, `source_gross_price`.

### 2.2. **[MODIFY]** `src/utils/priceListSuggestions.js`
- Trong `applyPriceItemToMinhTrietRow` (quanh L467–L476):
  - Bổ sung trường runtime `source_gross_price: priceItem?.vat_included === true && rawPrice != null ? rawPrice : null`.
  - Xác nhận: `quotationPayload` và `editableSnapshot` trong `src/utils/quotation.js` chỉ whitelist các cột cần thiết nên **không** gửi `source_gross_price` lên Supabase và **không** làm sai lệch kiểm tra `dirty`.

### 2.3. **[MODIFY]** `src/utils/quotationImport.js`
1. **Sửa `parseProductImportFile(file)`**:
   - Đổi `XLSX.read(buffer, { type: 'array', cellDates: false, raw: true })`.
   - Đọc `quantity = Math.max(0.001, parseFlexibleNumber(row[3], 1))` (nếu cột trống thì `1`, nếu số `<= 0` thì fallback `1`).
   - Đọc `unit_price = Math.max(0, Math.round(parseFlexibleNumber(row[5], 0)))`.
   - Giữ an toàn tương thích với file xuất từ `exportProductsToExcel` (có thêm cột G `Thành tiền` — bỏ qua cột G).
   - Tự bỏ qua dòng tiêu đề ở dòng 0 nếu cột `Tên sản phẩm` khớp từ khóa (`ten san pham`, `tên sản phẩm`, `product`, `stt`).
2. **Thêm `parsePastedProducts(text)`**:
   - Chuẩn hóa xuống dòng (`\r\n`/`\r` → `\n`), tách dòng không rỗng.
   - Ưu tiên tách bằng `\t` (copy từ Excel / Google Sheets).
   - Tự nhận diện dòng header và bỏ qua (nếu dòng đầu có chữ `tên sản phẩm`, `số lượng`, `đơn giá`, `qty`, `price` hoặc cả cột SL lẫn Đơn giá không parse được thành số).
   - Ánh xạ thông minh theo số cột mỗi dòng:
     - `>= 6` cột: `[product_name, description, brand, quantity, unit, unit_price]`
     - `5` cột: `[product_name, brand, quantity, unit, unit_price]`
     - `4` cột: `[product_name, quantity, unit, unit_price]`
     - `3` cột: `[product_name, quantity, unit_price]`
     - `2` cột: `[product_name, unit_price]` (`quantity = 1`)
     - `1` cột: `[product_name]` (`quantity = 1`, `unit_price = 0`)
   - Chuẩn hóa số bằng `parseFlexibleNumber`, gán `unit = 'Cái'` nếu trống, lọc bỏ dòng không có `product_name`.
   - Trả về mảng item cùng format với `parseProductImportFile`.

### 2.4. **[MODIFY]** `src/components/quotation/PrintInvoice.jsx`
- Import `buildSummaryRows` từ `../../utils/quotation.js`.
- Tính `const summaryRows = buildSummaryRows(quotation, summary);`.
- Trong `<tfoot>`:
  - Render toàn bộ `summaryRows.preTotalRows` (dùng `invoiceSubtotalLabel` và `invoiceSubtotalValue`; giá trị âm hiển thị dạng `-${formatCurrency(Math.abs(row.value))}`).
  - Render `summaryRows.totalRow` (`invoiceTotalLabel` và `invoiceTotalValue`).
  - Render thêm 1 hàng `<tr className={styles.invoiceWordsRow}><td colSpan={labelSpan + 1}>{summaryRows.wordsText}</td></tr>`.
- Khi `!quotation.quotation_no`, hiển thị `'BẢN NHÁP (chưa cấp số)'` ở cả `invoiceMetaPanel` và card `THÔNG TIN BÁO GIÁ`.
- Trong card `THÔNG TIN BÁO GIÁ`, thêm dòng `Email` khi `quotation.prepared_by_email` có giá trị.
- Xác nhận không render `quotation.note`.

### 2.5. **[MODIFY]** `src/utils/quotationPdf.js`
- Import `buildSummaryRows` từ `./quotation.js`.
- Hiển thị `'BẢN NHÁP'` ở `metaRows` và `quoteRows` khi `!quotation.quotation_no`.
- Thêm `['Email', quotation.prepared_by_email]` vào `quoteRows` nếu có.
- Thay thế đoạn render `vatRows` cũ (L267–L290) bằng `summaryRows.preTotalRows` + `summaryRows.totalRow` + dòng in nghiêng/nhỏ `summaryRows.wordsText` ngay phía dưới (kiểm tra `ensureSpace` trước khi vẽ).
- **Đồng bộ tọa độ dấu mộc (`stampPosition`)**:
  - `PrintInvoice.jsx` lưu `x, y` theo phần trăm của `.invoiceSignatureRow` với mặc định `DEFAULT_STAMP_POSITION = { x: 78, y: 60, scale: 1 }`.
  - Ánh xạ sang PDF (đơn vị `mm`):
    ```js
    const sigRowWidth = CONTENT_WIDTH; // 182mm
    const sigBlockHeight = 42; // mm
    const defaultCenterX = rightColCenter;
    const defaultCenterY = signatureTop + 20;
    const offsetX = ((Number(stampPosition?.x ?? 78) - 78) / 100) * sigRowWidth;
    const offsetY = ((Number(stampPosition?.y ?? 60) - 60) / 100) * sigBlockHeight;
    const centerX = Math.min(PAGE_WIDTH - MARGIN - stampWidth / 2, Math.max(MARGIN + stampWidth / 2, defaultCenterX + offsetX));
    const centerY = Math.min(PAGE_HEIGHT - 18 - stampHeight / 2, Math.max(MARGIN + stampHeight / 2, defaultCenterY + offsetY));
    pdf.addImage(stampData, centerX - stampWidth / 2, centerY - stampHeight / 2, stampWidth, stampHeight, undefined, 'FAST');
    ```
  - Đảm bảo không bao giờ vẽ dấu mộc tràn ra ngoài lề trang A4 hoặc đè mất footer.

### 2.6. **[MODIFY]** `src/utils/quotationExcel.js`
- Import `buildSummaryRows` từ `./quotation.js`.
- Trong `buildSheetXml(source, quotation, summary)`:
  - `const summaryRows = buildSummaryRows(quotation, summary);`
  - `const preRows = summaryRows.preTotalRows;`
  - `const extra = preRows.length;`
  - `const wordsOffset = 1;` (luôn chèn 1 dòng `Bằng chữ` ngay sau dòng Tổng cộng)
  - `const totalShift = delta + extra + wordsOffset;`
  - Khi `oldRow === 18`:
    - Chèn từng dòng trong `preRows` ở `rowNumber = 18 + delta + index`, điền nhãn vào cột `B`, giá trị số vào cột `H` (nếu `row.value < 0`, giữ số âm chuẩn Excel để công thức/tổng vẫn đúng).
    - Dòng tổng cộng đặt ở `totalRow = 18 + delta + extra`, ghi nhãn `summaryRows.totalRow.label` vào `B${totalRow}` và `summary.total` vào `H${totalRow}`.
    - Chèn ngay dòng `Bằng chữ` ở `wordsRow = totalRow + 1`: clone style nhẹ từ dòng tổng (không tô nền đậm), xóa `<f>...</f>` và ghi `summaryRows.wordsText` vào `B${wordsRow}` (wrap text, chiều cao ~20pt).
  - Khi `oldRow > 18`: dịch bằng `totalShift` (không dùng `delta + extra` nữa).
  - Bọc an toàn `quotation.quotation_date`: nếu không phải định dạng `YYYY-MM-DD` hợp lệ thì để chuỗi rỗng thay vì ghi `NaN` vào cell `H9`.
  - Cập nhật `<dimension ref="A1:J${27 + totalShift}"/>`.
  - Cập nhật `<mergeCells>`:
    - Dịch các merge có `r1 >= 18` bằng `totalShift`.
    - Thêm `extra` merge `B{18+delta+i}:G{18+delta+i}` cho các dòng `preRows`.
    - Thêm 1 merge `B{wordsRow}:H{wordsRow}` cho dòng `Bằng chữ`.
    - Cập nhật `count` chính xác = `Number(count) + extra + 1`.
  - Trong `buildQuotationWorkbook`: dùng `totalShift = Math.max(0, quotation.items.length - 1) + preTotalExtra + 1` khi dịch `Picture 2` trong `xl/drawings/drawing1.xml` và cập nhật `lastRow = 27 + totalShift` trong `xl/workbook.xml`.

---

## Phần 3 — Màn Tạo / Sửa báo giá & Dọn dead code

### 3.1. **[MODIFY]** `src/components/quotation/CustomerCombobox.jsx`
- Chuyển danh sách gợi ý sang `createPortal(..., document.body)` định vị theo `anchorRef.current.getBoundingClientRect()` (cập nhật vị trí khi `scroll`/`resize`, tự lật lên trên nếu thiếu chỗ bên dưới — tham khảo pattern của `ProductPriceCombobox.jsx`).
- Khi focus vào ô trống (chưa gõ ký tự): gọi `searchCustomers('')` để hiển thị **khách hàng gần đây** với tiêu đề nhỏ `Khách hàng gần đây`.
- Hiển thị trạng thái `Đang tìm…` khi đang gọi RPC và nút xóa nhanh (`×`) khi ô có giá trị (và không `disabled`).
- Giữ đầy đủ `role="combobox"`, `aria-expanded`, `aria-activedescendant`, phím `ArrowUp/Down`, `Enter`, `Escape`, và `onMouseDown={(e) => e.preventDefault()}` để không mất click.

### 3.2. **[MODIFY]** `src/pages/Quotation/Quotation.jsx`
- **Sửa dính dữ liệu khách cũ** (tại `CustomerCombobox.onSelect`):
  ```jsx
  onSelect={(customer) => setData((current) => ({
    ...current,
    customer_id: customer.id,
    customer_name: customer.name,
    contact_name: customer.contact_name || '',
    phone: customer.phone || '',
    email: customer.email || '',
    address: customer.address || '',
    tax_code: customer.tax_code || '',
  }))}
  ```
- **Sửa dấu `·` thừa trên Header**: chỉ render `<span aria-hidden="true">·</span>` bên cạnh điều kiện có trạng thái (`dirty || (!isNew && data.updated_at)`).
- **Nhãn Ghi chú nội bộ rõ ràng**: đổi `Ghi chú` thành `Ghi chú nội bộ` + `<span className={styles.hint}>Chỉ hiển thị trên hệ thống, không in lên báo giá gửi khách.</span>`.
- **Cân đối bố cục card đầu & card Người lập**:
  - Giữ card 1 hai cột cân đối; đổi card `Người lập báo giá` từ `.formGrid` (4 cột) sang `.threeColGrid` (3 cột trên desktop).
- **Thanh gợi ý quy đổi VAT 1-click**:
  - Thêm state `vatPrompt` (`null` hoặc `{ fromMode, toMode, affectedCount }`).
  - Trong `setVatMode(kind)` và `onChange` của select `VAT chung`:
    - Nếu bảng có ít nhất 1 dòng có `unit_price > 0` (hoặc `source_gross_price > 0`), và thuế suất thực tế thay đổi (ví dụ `included` → `8`, `8` → `10`, `8` → `included`, hoặc sang/từ `per_item`), đặt `setVatPrompt({ fromMode: currentMode, toMode: nextMode, affectedCount })`.
    - Hiển thị banner nhỏ ngay dưới `.vatToggle`:
      - Nội dung: *"Bạn vừa đổi chế độ VAT. Quy đổi đơn giá của {affectedCount} sản phẩm hiện có?"*
      - Nút `[Quy đổi đơn giá]` → gọi `convertItemsForVatMode(data.items, vatPrompt.fromMode, vatPrompt.toMode)`, cập nhật `data.items`, xóa `vatPrompt`, hiện toast thông báo số dòng đã quy đổi.
      - Nút `[Giữ nguyên]` → đóng `vatPrompt`.
  - Khi người dùng **tự sửa tay** ô `unit_price` (`MoneyInput`), đặt `source_gross_price: null` trên dòng đó.
- **Gom nhóm nút Excel & thêm Dán từ bảng tính**:
  - Thay 3 nút rời (`Tải file mẫu`, `Nhập từ Excel`, `Xuất sản phẩm ra Excel`) bằng 1 dropdown **`Excel ▾`** (ref riêng, đóng khi click ngoài hoặc nhấn `Escape`).
  - Thêm nút **`Dán từ bảng tính`** mở `Dialog` gồm:
    - `<textarea>` hướng dẫn dán trực tiếp từ Excel / Google Sheets (hỗ trợ 2–6 cột).
    - Bảng xem trước các dòng được parse bởi `parsePastedProducts` (hiển thị số dòng hợp lệ, tên SP, SL, ĐVT, đơn giá).
    - Nút `[Thêm X sản phẩm]` chèn nối tiếp vào danh sách (tự bỏ dòng trống mặc định đầu tiên nếu có).
  - Thêm `onPaste` trên `ProductPriceCombobox` (hoặc wrapper dòng): nếu `clipboardData.getData('text/plain')` chứa `\t` hoặc nhiều dòng (`\n`), chặn paste mặc định, mở ngay hộp thoại `Dán từ bảng tính` đã điền sẵn dữ liệu vừa dán.
- **Thao tác nhanh trên dòng sản phẩm & Phím tắt**:
  - Thêm nút **Nhân bản dòng** (`FaCopy`) bên cạnh nút Xóa dòng trong cột cuối (`rowIconActions`).
  - `Enter` ở ô `Đơn giá` của dòng cuối: tự thêm dòng mới và focus vào ô Tên sản phẩm của dòng vừa tạo (dùng `requestAnimationFrame` hoặc `setTimeout(..., 0)` + `data-item-name-index`).
  - Lắng nghe `keydown` cấp `window`: `Ctrl+S` / `Cmd+S` → `event.preventDefault()`; nếu `ready && !readOnly && !busy && (isNew || dirty)` gọi `handleSave()`.
- **Chép tóm tắt gửi Zalo**:
  - Thêm helper `handleCopyZaloText()` gọi `formatQuotationZaloText(data, summary)` → `navigator.clipboard.writeText(...)` (có toast thành công/lỗi).
  - Đặt nút **`Chép tóm tắt Zalo`** trong menu `Xuất ▾` và trên `.previewToolbar` trong modal `Xem trước`.
- **Chuẩn bị Mobile Card layout**:
  - Gắn `data-label` tương ứng cho mọi `<td>` trong bảng sản phẩm (`Tên sản phẩm`, `Thương hiệu`, `Số lượng`, `ĐVT`, `Đơn giá`, `Thành tiền`, `VAT`).

### 3.3. **[MODIFY]** `src/pages/Quotation/Quotation.module.css`
- **Vá khối `.adjustments` & `.totalsRow`**:
  - Thêm `.adjustments input, .adjustments select` vào nhóm style input chuẩn (bo góc `6px`, viền `var(--color-border)`, `min-height: 42px`, `background: var(--color-surface)`, `color: var(--color-text)`, focus ring xanh `#16803d`).
  - Cập nhật `.totalsRow`:
    ```css
    .totalsRow {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
      margin-top: 18px;
    }
    ```
  - Đảm bảo `.adjustments` có `flex: 1 1 260px; max-width: 340px; min-width: 0; width: 100%;`.
  - Trên `≤ 768px`: `.totalsRow { flex-direction: column; align-items: stretch; }`, `.adjustments { max-width: none; }`, `.totalsCard { max-width: none; min-width: 0; }`.
- **Lưới 3 cột**: thêm `.threeColGrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }` (2 cột ở `≤ 1100px`, 1 cột ở `≤ 560px`).
- **Dropdown `Excel ▾`**: tái sử dụng `.exportMenu` / `.exportMenuList` hoặc thêm `.menuDropdown` gọn gàng.
- **Banner gợi ý VAT**: `.vatPromptBanner` gọn nhẹ ngay dưới `.vatToggle`.
- **Responsive Card layout cho bảng sản phẩm (`≤ 768px`)**:
  - Ẩn `<thead>`, bỏ `min-width: 1150px` trên `.itemsTable` khi ở `≤ 768px`.
  - Mỗi `<tr>` hiển thị như một thẻ (border, radius `10px`, padding `12px`, `display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px`).
  - Ô drag handle ẩn trên mobile; ô STT + nút Nhân bản/Xóa gọn ở đầu/cuối thẻ; ô Tên & Mô tả sản phẩm `grid-column: 1 / -1`; các ô `Thương hiệu`, `SL`, `ĐVT`, `Đơn giá`, `VAT`, `Thành tiền` xếp 2 cột gọn gàng, hiển thị label từ `td::before { content: attr(data-label); }`.
  - `.sectionTitle` chuyển `flex-direction: column; align-items: stretch;` trên `≤ 768px` để tiêu đề không bị bóp hẹp.
- **Dark mode**: rà soát và thêm `[data-theme="dark"]` cho `.vatPromptBanner`, `.invoiceWordsRow` (bản in luôn giữ nền trắng chữ đen), nút Nhân bản, `StatTile` active, và thẻ Card mobile.

### 3.4. **[DELETE]** Dead code đã xác minh
Sau khi chạy `Select-String` xác nhận lần cuối không có consumer nào khác:
- `src/components/quotation/ProductRow.jsx`
- `src/hooks/useQuotation.js`

---

## Phần 4 — Màn Danh sách (`/bao-gia-minh-triet`) & Service

### 4.1. **[MODIFY]** `src/services/quotationService.js`
- Cập nhật `searchCustomers(search = '')`:
  ```js
  export async function searchCustomers(search = '') {
    try {
      const normalized = String(search || '').trim();
      return (await call(supabase.rpc('search_quotation_customers', { p_search: normalized }), 'Không thể tìm khách hàng.')) ?? [];
    } catch (error) {
      // Tương thích ngược nếu DB chưa chạy SQL mới: chuỗi rỗng chỉ trả về mảng rỗng.
      if (!String(search || '').trim()) return [];
      throw error;
    }
  }
  ```

### 4.2. **[MODIFY]** `src/pages/Quotation/QuotationList.jsx`
- **Đồng bộ URL qua `useSearchParams`**:
  - Các param: `q`, `status`, `from`, `to`, `mine` (`'1'`), `sort` (`created_at` mặc định không ghi lên URL), `dir` (`asc`/`desc`), `page` (1-based trên URL cho dễ đọc, mặc định `1` không ghi).
  - Khởi tạo state từ `searchParams`; dùng `setSearchParams(next, { replace: true })` khi đổi filter/sort/page.
  - Khi người dùng mở một báo giá rồi bấm **Đóng** hoặc Back của trình duyệt, toàn bộ bộ lọc và trang hiện tại được khôi phục nguyên vẹn.
- **`StatTile` lọc nhanh (interactive button)**:
  - Render `<button type="button" className={...} aria-pressed={active} onClick={onClick}>`.
  - Ánh xạ:
    - `Tổng báo giá` → xóa lọc `status`, `from`, `to`.
    - `Đã gửi khách` → toggle `status = 'sent'`.
    - `Khách đã xác nhận` → toggle `status = 'confirmed'`.
    - `Tháng này` → toggle `from = đầu tháng hiện tại (YYYY-MM-01)`, `to = hôm nay`.
    - Gợi ý ở tile `Tổng báo giá` (`X bản nháp`) có thể click nhanh hoặc dùng nút nhỏ riêng lọc `status = 'draft'`.
- **Xuất PDF trực tiếp trên danh sách**:
  - Thay `navigate(\`${editHref}?pdf=1\`)` bằng:
    ```js
    const exportPdf = (row) => withRow(row, 'pdf', async () => {
      const [record, stamp, stampPosition] = await Promise.all([
        getQuotation(row.id),
        loadStampAsset(),
        loadStampPosition(),
      ]);
      const quotation = normalizeQuotation(record);
      await exportQuotationToPdf(quotation, calculateQuotation(quotation), stamp, stampPosition);
      toast.success(`Đã tạo PDF ${row.quotation_no}.`);
    });
    ```
- **Chép tóm tắt Zalo trực tiếp trên từng dòng**:
  - Thêm nút `FaCommentDots` (`title="Chép tóm tắt Zalo"`): tải `getQuotation(row.id)`, chuẩn hóa, gọi `formatQuotationZaloText`, sao chép vào clipboard và hiện toast.
- **Sort theo Khách hàng & cập nhật placeholder tìm kiếm**:
  - Đổi `<th>Khách hàng</th>` thành `<SortHeader label="Khách hàng" sortKey="customer_name" sort={sort} onSort={handleSort}/>`.
  - Đổi placeholder ô search thành: `'Số báo giá, khách hàng, SĐT, MST, tên/mã SP, người lập…'`.
- **Mobile responsive**: giữ `.tableWrap` cuộn ngang gọn gàng trên màn hình hẹp nhưng đảm bảo các filter xếp hợp lý (`flex-wrap`, input full-width trên `≤ 560px`).

---

## Phần 5 — Chiến lược kiểm thử & Xác minh

### 5.1. **[NEW]** `src/utils/quotation.test.js`
Dùng `node:test` + `node:assert/strict` (giống chuẩn toàn repo):
- `parseFlexibleNumber`: `'2.500.000'`, `'2,500,000'`, `'2.500.000 đ'`, `'1,5'`, `'1.5'`, `'2,500,000.75'`, `'abc'`, `null`.
- `calculateQuotation` & `buildSummaryRows`:
  - `included` không chiết khấu/ship → `preTotalRows` rỗng.
  - `included` có chiết khấu `%` và phí ship → đủ 3 dòng `subtotal`, `discount`, `shipping` + `totalRow` + `wordsText`.
  - `common` (`8%`) và `per_item` (`5%`, `8%`, `10%`) → đúng thứ tự `subtotal`, `discount`, `shipping`, `pre_vat`, `vat_*`, `totalRow`, `wordsText`.
- `convertItemsForVatMode`:
  - Có `source_gross_price = 1080000` chuyển `included → 8% → 10% → included` phải quay về chính xác `1080000`.
  - Dòng gõ tay không có `source_gross_price`: quy đổi đúng từ giá hiện tại.
- `parsePastedProducts`: test 6 cột, 5 cột, 4 cột, 3 cột, 2 cột, bỏ qua dòng tiêu đề, số kiểu VN/US.
- `formatQuotationZaloText`: có/không chiết khấu, phí ship, chế độ `included` và `per_item`, không chứa `note`.
- `buildQuotationWorkbook` với file thật `public/templates/bao-gia-minh-triet.xlsx`:
  - Kiểm tra workbook có dòng `TẠM TÍNH`, `CHIẾT KHẤU`, `PHÍ VẬN CHUYỂN`, `VAT`, `TỔNG`, `Bằng chữ`, số lượng `<mergeCells>` khớp `count`, và `<xdr:row>` của `Picture 2` được dịch đúng `totalShift`.

### 5.2. **[NEW]** `tests/quotationDatabase.test.mjs`
Dùng `@electric-sql/pglite` (giống `tests/adminQuotationsDatabase.test.mjs`):
- Chạy `supabase_quotation_management.sql` + `supabase_quotation_v2.sql` (chạy 2 lần để kiểm tra idempotent).
- Kiểm chứng:
  - `list_quotations` tìm thấy báo giá theo **tên sản phẩm**, **mã sản phẩm**, **thương hiệu** trong `quotation_items`.
  - `list_quotations` tìm thấy báo giá theo **SĐT đã bỏ dấu phân cách** (`'0901234567'` khớp `'0901.234.567'`).
  - `list_quotations` sort theo `customer_name` (cả `asc` lẫn `desc`).
  - `search_quotation_customers('')` trả về khách hàng gần đây nhất.
  - `search_quotation_customers('0901')` / 1 ký tự lọc chính xác.
  - Người dùng ẩn danh bị từ chối với mã lỗi `42501`.

### 5.3. **[MODIFY]** `package.json`
Thêm script:
```json
"test:quotation": "node --test src/utils/quotation.test.js tests/quotationDatabase.test.mjs"
```

### 5.4. Bộ lệnh kiểm chứng bắt buộc
```powershell
npm run test:quotation
node scripts/test-quotation.mjs
npm run test:admin-quotations
npm run test:price-suggestions
npm run lint
npm run build
```

### 5.5. Kịch bản QA bằng Playwright (Desktop `1440×900`, Mobile `390×844`, Dark Mode)
1. **Desktop tạo báo giá**: không tràn ngang, header gọn không còn dấu `·` thừa, card `Người lập báo giá` 3 cột cân đối, khối Chiết khấu / Phí vận chuyển hiển thị viền/padding chuẩn và có khoảng cách rõ với hộp Tổng cộng.
2. **Đổi VAT 1-click**: chọn 1 SP từ bảng giá → đổi `Gồm VAT` sang `Chia VAT 8%` → kiểm tra thanh banner gợi ý xuất hiện → bấm `Quy đổi đơn giá` → đơn giá tách chuẩn, tổng tiền khớp.
3. **Năng suất nhập liệu**: bấm nhân bản dòng, mở dropdown `Excel ▾`, mở dialog `Dán từ bảng tính` với TSV mẫu có dấu phẩy/chấm (`2.500.000`, `1,250,000`), kiểm tra bảng preview và nút thêm.
4. **Xem trước & Zalo**: nhập chiết khấu + phí vận chuyển → mở `Xem trước` → kiểm tra có đủ Tạm tính, Chiết khấu, Phí ship, Tổng cộng, `Bằng chữ`, nhãn `BẢN NHÁP (chưa cấp số)`, không in `Ghi chú nội bộ`, và nút `Chép tóm tắt Zalo`.
5. **Mobile `390×844`**: không có `overflowX`, khối Chiết khấu / Phí ship nằm gọn trong màn hình, bảng sản phẩm hiển thị dạng Card rõ ràng (không cần cuộn ngang 1150px).
6. **Dark Mode**: bật `data-theme="dark"` và kiểm tra độ tương phản trên toàn bộ thành phần mới.

---

## Phần 6 — Thứ tự triển khai khuyến nghị & Checklist

### Thứ tự thực hiện (5 bước)
1. **Bước 1 — SQL & Database test**: cập nhật `supabase_quotation_v2.sql`, tạo migration `20261219000000_quotation_v2_search_enhancements.sql`, viết & chạy `tests/quotationDatabase.test.mjs` + `npm run test:admin-quotations`.
2. **Bước 2 — Core Utils & Exports**: cập nhật `quotation.js`, `priceListSuggestions.js`, `quotationImport.js`, `PrintInvoice.jsx`, `quotationPdf.js`, `quotationExcel.js`; viết & chạy `src/utils/quotation.test.js` + `node scripts/test-quotation.mjs`.
3. **Bước 3 — Màn Tạo/Sửa & Dọn dead code**: cập nhật `CustomerCombobox.jsx`, `Quotation.jsx`, `Quotation.module.css`; xóa `ProductRow.jsx` và `useQuotation.js` sau khi xác minh không còn import.
4. **Bước 4 — Màn Danh sách & Service**: cập nhật `quotationService.js` và `QuotationList.jsx`.
5. **Bước 5 — Tổng kiểm chứng**: chạy `npm run lint`, `npm run build`, toàn bộ test suites, và kịch bản Playwright Desktop/Mobile/Dark Mode.

### Checklist triển khai Production (thủ công)
- [ ] Chạy `supabase/migrations/20261219000000_quotation_v2_search_enhancements.sql` (hoặc toàn bộ `supabase_quotation_v2.sql`) trên Supabase SQL Editor.
- [ ] Thử tìm kiếm một báo giá cũ trên `/bao-gia-minh-triet` bằng **mã/tên sản phẩm** (vd `GBH 2-26`) và bằng **SĐT viết liền không dấu chấm**.
- [ ] Thử mở 1 báo giá có cả **Chiết khấu** và **Phí vận chuyển** → xuất **Excel** (mở bằng Microsoft Excel kiểm tra merge cell, dòng `Bằng chữ`, vùng in A4 và vị trí ảnh chữ ký) và xuất **PDF** (đối chiếu vị trí dấu mộc đã kéo trong Xem trước).
- [ ] Thử copy tóm tắt Zalo và dán vào Zalo để xác nhận định dạng gọn gàng trên điện thoại.

---

## Điều kiện dừng & Xem xét lại (Re-plan if)
- File mẫu `public/templates/bao-gia-minh-triet.xlsx` bị lỗi định dạng hoặc tràn trang in A4 trên Microsoft Excel sau khi chèn thêm dòng `Bằng chữ` và các dòng tổng phụ.
- Thay đổi SQL xung đột với test hiện có trong `tests/adminQuotationsDatabase.test.mjs` hoặc phát sinh yêu cầu thay đổi chữ ký RPC.
- `src/hooks/useQuotation.js` hoặc `src/components/quotation/ProductRow.jsx` hóa ra còn được tham chiếu bởi script hoặc tài liệu ngoài `src/`.
- Có yêu cầu mở rộng phạm vi sang `/bao-gia-knm`.
