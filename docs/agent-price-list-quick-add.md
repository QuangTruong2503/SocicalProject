# Thêm nhanh sản phẩm mới thẳng vào bảng giá (`price_list_items`)

> Tài liệu đặc tả kỹ thuật dành cho AI Agent triển khai tính năng **thêm thẳng sản phẩm mới vào bảng giá** khi người dùng nhấn **Thêm** (không đi qua tab Đề xuất giá). Mọi đường dẫn tệp, tên bảng/RPC, ràng buộc và lưu ý bảo mật trong tài liệu này đã được đối chiếu trực tiếp với mã nguồn repository.

## Bối cảnh & Yêu cầu tổng thể

- **Mục tiêu**:
  - Khi một tài khoản đang hoạt động (`public.is_active_user()`) nhập một sản phẩm chưa có trong bảng giá (từ **combobox báo giá Minh Triết**, **combobox báo giá KNM**, hoặc trang tra cứu **`/bang-gia`**) và nhấn **Thêm**, sản phẩm được **ghi thẳng vào `public.price_list_items`** (Bảng giá) để dùng được ngay cho báo giá hiện tại và các lần tra cứu sau.
  - Mọi mã thêm mới qua luồng này đều được đánh dấu **`is_manual = true`** (đồng bộ CSV không ghi đè và không ngưng bán) và được ghi đầy đủ vào **`public.price_list_changes`** (`action = 'create'`, kèm `actor_id`, `actor_name`, `changes`) để quản trị viên theo dõi lịch sử.
- **Ngoài phạm vi (KHÔNG sửa)**:
  - **Không sửa** `supabase/migrations/20261218140000_price_list_proposals.sql`.
  - **Không sửa** `src/pages/PriceList/PriceProposalsPanel.jsx`, `src/services/priceProposalsService.js`, `src/utils/priceProposals.js`, hoặc `scripts/price-proposals.mjs`.
  - Tab **Đề xuất giá** (`/admin/bang-gia?tab=de-xuat`) giữ nguyên, chỉ phục vụ đối chiếu đơn bán từ Zalo_NoiBo.

### Hiện trạng repository đã xác minh

- **Bảng `public.price_list_items`** (`supabase/migrations/20261218030305_price_list.sql` + `supabase/migrations/20261218041755_price_list_admin.sql`):
  - Cột bắt buộc: `brand` (không rỗng, đã trim, tối đa 60 ký tự), `model` (không rỗng, đã trim, tối đa 120 ký tự), `name` (không rỗng, đã trim, tối đa 300 ký tự), `search_text` (không rỗng, chữ thường đã bỏ dấu).
  - Cột khóa tự sinh: `item_key = lower(brand) || '|' || lower(coalesce(sku, model))` có unique index `price_list_items_item_key_idx`.
  - Quy tắc **"Nhập tay"**: dòng có `is_manual = true` được script đồng bộ CSV (`scripts/sync-price-list.mjs`) bỏ qua — không ghi đè giá/thông tin, không ngưng bán, không mở bán lại.
  - Lịch sử thay đổi: `public.price_list_changes` dùng 2 helper nội bộ sẵn có là `public.price_list_diff(jsonb, jsonb)` và `public.price_list_item_json(public.price_list_items)`.
  - RLS & quyền hiện tại: `authenticated` chỉ có quyền `SELECT` các dòng `is_active = true` (với `public.is_active_user()`); mọi quyền `INSERT` / `UPDATE` / `DELETE` trực tiếp đều bị thu hồi; RPC `admin_price_list_save` bắt buộc `public.is_admin()`.
- **Combobox báo giá & hai trang báo giá**:
  - `src/components/quotation/ProductPriceCombobox.jsx` được dùng chung bởi cả:
    - Báo giá **Minh Triết**: `src/pages/Quotation/Quotation.jsx` (dòng 762–772, handler `handleSelectPriceItem` dòng 421–455).
    - Báo giá **KNM**: `src/components/quotationKnm/ProductRow.jsx` (dòng 123–134, handler `handleSelectPriceItem` dòng 74–94) ← `src/components/quotationKnm/ProductEditor.jsx` ← `src/pages/QuotationKnm/QuotationKnm.jsx`.
  - Khối trạng thái khi không tìm thấy kết quả hiện ở `ProductPriceCombobox.jsx` dòng 383: `Không có trong bảng giá — bạn vẫn có thể nhập tự do.`
  - `src/services/priceListService.js` có `suggestionCache` TTL 60 giây và đã export sẵn `clearPriceSuggestionCache()`.
- **Dialog thêm/sửa dùng lại được**:
  - `src/pages/PriceList/PriceItemDialog.jsx` đã nhận sẵn các prop: `itemId`, `initialBrand`, `prefill`, `saveItem`, `intro`, `submitLabel`, `onClose`, `onSaved`, và validate bằng `validatePriceItem` trong `src/utils/priceListAdmin.js` (`MAX_TEXT = { brand: 60, model: 120, sku: 60, name: 300, unit: 30, priceLabel: 60, note: 500 }`).
  - **Lỗi tiềm ẩn cần sửa trước khi tái sử dụng cho nhân viên thường**: dòng 36 của `PriceItemDialog.jsx` đang gọi cứng `getAdminPriceBrands()` (gọi RPC `admin_price_list_brands`), sẽ lỗi `42501` với user không phải admin. Cần thêm prop `loadBrands` (mặc định `getAdminPriceBrands`, truyền `getPriceBrands` cho luồng thêm nhanh).
- **Trang tra cứu `/bang-gia`** (`src/pages/PriceList/PriceList.jsx`):
  - Hiện chỉ admin mới thấy nút `Sửa` và link `Quản trị bảng giá` (được khóa bởi test `'/bang-gia shows Sửa and the admin link to admins only'` trong `tests/adminPriceListUI.test.mjs`).

---

## 1. Migration Supabase (`price_list_user_create`)

Tạo file migration bằng lệnh chuẩn của Supabase CLI:

```bash
npx supabase migration new price_list_user_create
```

Viết theo đúng mẫu idempotent (`begin; ... commit;`) của `supabase/migrations/20261218041755_price_list_admin.sql`.

- **Điều kiện tiên quyết**: `20261218030305_price_list.sql` và `20261218041755_price_list_admin.sql`.
- **Nguyên tắc quyền tối thiểu (least privilege)**:
  - **Không** cấp quyền `INSERT` trực tiếp trên `public.price_list_items` cho `authenticated`.
  - **Không** mở `admin_price_list_save` cho user thường.
  - User đang hoạt động chỉ được **tạo mã mới chưa từng tồn tại** thông qua RPC riêng; **không bao giờ** sửa, ghi đè, ngưng bán, mở bán lại hay "Theo lại CSV" trên mã đã có.

### 1.1. Đặc tả RPC `public.price_list_user_create(p_item jsonb)`

- Chữ ký: `public.price_list_user_create(p_item jsonb) returns jsonb`.
- Thuộc tính: `language plpgsql security definer set search_path = ''`.
- **Kiểm tra quyền & lấy tên người thao tác**:
  ```sql
  if not coalesce(public.is_active_user(), false) then
    raise exception 'Bạn cần đăng nhập bằng tài khoản đang hoạt động.' using errcode = '42501';
  end if;

  select coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.username), ''))
  into v_actor_name
  from public.profiles p
  where p.id = auth.uid();
  v_actor_name := coalesce(v_actor_name, 'Nhân viên');
  ```
- **Parse & validate `p_item`**:
  - Bắt buộc `p_item` là JSON object (`jsonb_typeof(p_item) = 'object'`).
  - Parse bằng `jsonb_to_record(p_item)` giống `admin_price_list_save` cho các trường: `brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label, vat_included, price_date, note, search_text` (bắt lỗi parse và raise `22023`).
  - Bắt buộc không rỗng sau `btrim`: `brand`, `model`, `name`, `search_text` (raise `22023`).
  - Kiểm tra giới hạn độ dài khớp `MAX_TEXT` trong `src/utils/priceListAdmin.js` (raise `22023`):
    - `char_length(v_brand) <= 60`
    - `char_length(v_model) <= 120`
    - `v_sku is null or char_length(v_sku) <= 60`
    - `char_length(v_name) <= 300`
    - `v_unit is null or char_length(v_unit) <= 30`
    - `v_label is null or char_length(v_label) <= 60`
    - `v_note is null or char_length(v_note) <= 500`
  - Ràng buộc giá & số lượng:
    - `coalesce(v_retail, 0) < 0 or coalesce(v_wholesale, 0) < 0` → raise `22023`.
    - `v_min_qty is not null and v_min_qty <= 0` → raise `22023`.
- **Chống trùng khóa trên toàn bảng (cả dòng đang bán lẫn ngưng bán)**:
  ```sql
  v_key := lower(v_brand) || '|' || lower(coalesce(v_sku, v_model));
  select * into v_other from public.price_list_items where item_key = v_key;
  if found then
    raise exception 'Đã có mã % % trong bảng giá%.',
      v_other.brand,
      coalesce(v_other.sku, v_other.model),
      case when v_other.is_active then '' else ' (đang ngưng bán)' end
      using errcode = '23505';
  end if;
  ```
- **Ghi mới & ghi lịch sử**:
  - `insert into public.price_list_items (brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label, vat_included, price_date, note, search_text, is_active, is_manual, manual_by, manual_at) values (..., true, true, auth.uid(), now()) returning * into v_row;`
  - `insert into public.price_list_changes (item_id, action, actor_id, actor_name, changes) values (v_row.id, 'create', auth.uid(), v_actor_name, public.price_list_diff('{}'::jsonb, public.price_list_item_json(v_row)));`
  - Trả về `public.price_list_item_json(v_row)` (cùng cấu trúc với `admin_price_list_save`).
- **Phân quyền & reload schema**:
  ```sql
  revoke execute on function public.price_list_user_create(jsonb) from public, anon;
  grant execute on function public.price_list_user_create(jsonb) to authenticated;

  do $$
  begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      grant execute on function public.price_list_user_create(jsonb) to service_role;
    end if;
  end $$;

  notify pgrst, 'reload schema';
  ```
  (Khối kiểm tra `pg_roles` đảm bảo migration chạy nguyên bản trên cả Supabase lẫn PGlite.)

---

## 2. Tầng Service & Helper thuần

### 2.1. `src/services/priceListService.js`
- Thêm hàm `createUserPriceItem(item)`:
  - Gọi `supabase.rpc('price_list_user_create', { p_item: item })`.
  - Xử lý mã lỗi đồng nhất với `src/services/priceListAdminService.js` (trả về `{ data, error, code }`):
    - `23505` / `22023`: giữ nguyên thông báo tiếng Việt từ máy chủ (`error.message`).
    - `42501`: `'Tài khoản của bạn không có quyền thêm mã vào bảng giá.'`.
    - `PGRST202` / `42883`: `'Chức năng thêm nhanh vào bảng giá chưa được cài trên máy chủ (thiếu migration price_list_user_create).'`.
    - Lỗi khác: dùng `normalizeServiceError(error, 'Không thêm được mã vào bảng giá.')`.
  - **Quan trọng**: khi thêm thành công, gọi ngay `clearPriceSuggestionCache()` để combobox lập tức tìm thấy mã vừa thêm mà không phải chờ hết TTL 60 giây.

### 2.2. `src/utils/priceListSuggestions.js`
Bổ sung 2 hàm thuần (pure functions):
- `guessModelFromProductText(text)`:
  - Nếu chuỗi chỉ là 1 token mã ngắn (vd. `GSB600`, `DCF892N-B1`, `9553B`, `KPT-52K`, `06011A03K0`), trả về token đó.
  - Nếu chuỗi là tên có kèm mã (vd. `Máy khoan động lực Bosch GSB 600`, `Khoan bê tông GBH 2-26 DRE`, `Máy cắt cỏ FR 3001`), tách ra mã model hợp lý nhất.
  - Bỏ qua các thông số kỹ thuật / đơn vị đo (`600W`, `18V`, `220V`, `5.0Ah`, `10mm`, `125mm`, `20m`, `5kg`, `100%`, `50Hz`, `10bar`...) và các từ tiếng Việt phổ biến.
  - Nếu không chắc chắn có mã model rõ ràng, trả về `''` để người dùng chủ động nhập/xác nhận `Model *` trong dialog.
- `buildQuickAddPrefill({ query = '', brand = '', unit = '', grossPrice = null } = {})`:
  - Lấy dòng 1 đã trim của `query` làm `name` (và làm input cho `guessModelFromProductText`).
  - `brand`: giữ `String(brand ?? '').trim()`.
  - `model`: kết quả `guessModelFromProductText(firstLine)`.
  - `unit`: `String(unit ?? '').trim().toLowerCase() || 'cái'`.
  - `priceRetail`: nếu `Number(grossPrice) > 0` thì `Math.round(Number(grossPrice))`, ngược lại `0`.
  - `vatIncluded`: `true`.
  - `contactOnly`: `false`.
  - `priceDate`: ngày hôm nay định dạng `YYYY-MM-DD` (theo giờ local, giống `emptyPriceItem` trong `src/utils/priceListAdmin.js`).

---

## 3. Giao diện & các điểm kích hoạt

### 3.1. `src/pages/PriceList/PriceItemDialog.jsx`
- Thêm prop tùy chọn `loadBrands = getAdminPriceBrands`.
- Trong `useEffect` nạp gợi ý hãng `<datalist>` (dòng 34–40), gọi `loadBrands()` thay vì gọi cứng `getAdminPriceBrands()`.
  - Cả `getAdminPriceBrands()` và `getPriceBrands()` đều trả về mảng object có trường `.brand`, nên tương thích hoàn toàn.
- Giữ nguyên 100% hành vi và mặc định của mọi chỗ dùng hiện có (`/admin/bang-gia`, `/bang-gia`, `PriceProposalsPanel`).

### 3.2. `src/components/quotation/ProductPriceCombobox.jsx` & `ProductPriceCombobox.module.css`
- Thêm prop tùy chọn `onRequestAddNew` (kiểu `(query: string) => void`).
- Khi `onRequestAddNew` được truyền:
  - Dùng `onMouseDown={(event) => event.preventDefault()}` trên nút để sự kiện `blur` của input không đóng popover trước khi `click` chạy.
  - Khi bấm: đóng popover (`setOpen(false)`) và gọi `onRequestAddNew(trimmedActive)`.
- **Trạng thái không có kết quả** (`rankedItems.length === 0 && !loading && !error`):
  - Giữ thông báo không tìm thấy; nếu có `onRequestAddNew`, hiển thị thêm nút rõ ràng:
    `+ Thêm "<từ khóa rút gọn>" vào bảng giá` (rút gọn hiển thị nếu dài > 40 ký tự, nhưng vẫn truyền nguyên `trimmedActive` vào callback).
- **Trạng thái có kết quả** (`rankedItems.length > 0 && !error`):
  - Nếu có `onRequestAddNew`, hiển thị nút nhỏ gọn `+ Thêm mã mới` trong `.popoverFooter`.
  - Trong `ProductPriceCombobox.module.css`: ở `@media (max-width: 640px)`, **không** ẩn cả `.popoverFooter` nếu có nút thêm mới — chỉ ẩn phần gợi ý phím tắt (`↑↓ Chọn · Enter Điền · Esc Đóng`) để người dùng mobile vẫn bấm được `+ Thêm mã mới`.
- Khi **không** truyền `onRequestAddNew`, giữ nguyên hành vi và markup cũ để tương thích với các test hiện tại.

### 3.3. Báo giá Minh Triết (`src/pages/Quotation/Quotation.jsx`)
- Import `PriceItemDialog`, `createUserPriceItem`, `getPriceBrands`, `buildQuickAddPrefill`.
- Thêm state `quickAdd` (`null` hoặc `{ index, prefill }`).
- Tính `grossPrice` từ dòng hiện tại:
  - Nếu `vatModeKind(data) === 'included'` → `Number(row.unit_price) || 0`.
  - Nếu `common` → `Math.round((Number(row.unit_price) || 0) * (1 + (Number(data.vat_mode) || 0) / 100))`.
  - Nếu `per_item` → `Math.round((Number(row.unit_price) || 0) * (1 + itemVatRate(row) / 100))`.
- Truyền `onRequestAddNew={readOnly ? undefined : (q) => openQuickAdd(index, q)}` vào `ProductPriceCombobox`.
- Khi `quickAdd` khác `null`, render:
  ```jsx
  <PriceItemDialog
    itemId={null}
    prefill={quickAdd.prefill}
    loadBrands={getPriceBrands}
    saveItem={(_itemId, _token, item) => createUserPriceItem(item)}
    submitLabel="Thêm vào bảng giá"
    onClose={() => setQuickAdd(null)}
    onSaved={(created) => {
      handleSelectPriceItem(quickAdd.index, created, 'retail');
      setQuickAdd(null);
    }}
  />
  ```
- Kết quả: mã mới được thêm thẳng vào `price_list_items`, cache gợi ý được xóa, và dòng báo giá hiện tại tự động điền tên, hãng, ĐVT, đơn giá (tự tách VAT nếu báo giá đang ở chế độ chưa gồm VAT).

### 3.4. Báo giá KNM (`src/pages/QuotationKnm/QuotationKnm.jsx`, `ProductEditor.jsx`, `ProductRow.jsx`)
- Truyền prop tùy chọn `onRequestAddNew` từ `QuotationKnm` → `ProductEditor` → `ProductRow` → `ProductPriceCombobox` (khi `!readOnly`).
- Trong `QuotationKnm.jsx`:
  - Lưu state `quickAdd` (`null` hoặc `{ itemId, prefill }`) — dùng `itemId` ổn định thay vì index để tránh lệch dòng nếu danh sách đổi thứ tự.
  - Tính `grossPrice` từ dòng KNM hiện tại bằng `knmGrossUnitPrice(item, quotation)` (nếu `> 0`), `unit` bằng `resolveKnmUnit(item)`, `query` là dòng 1 của `item.description` hoặc text vừa gõ trong combobox.
  - Render `PriceItemDialog` với `loadBrands={getPriceBrands}`, `saveItem={(_id, _token, item) => createUserPriceItem(item)}`, `submitLabel="Thêm vào bảng giá"`.
  - Khi `onSaved(created)`: tìm lại đúng dòng theo `itemId`, gọi `applyPriceItemToKnmRow(row, created, { quotation, priceTier: 'retail' })` để điền tên dòng 1, hãng, ĐVT và đơn giá (**giữ nguyên dòng 2+ mô tả chi tiết**), cập nhật state `quotation`, và hiện toast nếu có tách VAT.

### 3.5. Trang tra cứu Bảng giá (`src/pages/PriceList/PriceList.jsx`)
- Xác định quyền thêm nhanh: `const canAdd = Boolean(profile) && profile.status !== 'suspended';` (mọi tài khoản đang hoạt động, bao gồm cả admin và nhân viên).
- Giữ nguyên `isAdmin`: **chỉ admin** mới thấy nút `Sửa` ở từng dòng và link `Quản trị bảng giá` (đảm bảo không phá vỡ test `tests/adminPriceListUI.test.mjs`).
- Với `canAdd`:
  - Thêm nút `+ Thêm mã` ở khu vực action của header (bên cạnh link `Quản trị bảng giá` nếu là admin).
  - Trong trạng thái không tìm thấy (`!loading && result.items.length === 0 && (search || brand)`), thêm nút `+ Thêm "<search>" vào bảng giá` (nếu `search` trống thì ghi `+ Thêm mã mới vào bảng giá`).
- Mở `PriceItemDialog` với:
  - `itemId={null}`
  - `prefill={buildQuickAddPrefill({ query: search, brand })}`
  - `loadBrands={getPriceBrands}`
  - `saveItem={(_id, _token, item) => createUserPriceItem(item)}`
  - `submitLabel="Thêm vào bảng giá"`
  - `onSaved={() => { setAdding(null); setReloadToken((token) => token + 1); }}`

---

## 4. Tài liệu, Kiểm thử & Nghiệm thu

### 4.1. Cập nhật tài liệu
- `docs/price-list.md`: ghi rõ tài khoản đang hoạt động có thể **thêm mã mới** trực tiếp từ báo giá Minh Triết, báo giá KNM hoặc `/bang-gia` (qua RPC `price_list_user_create`, tự đánh dấu **Nhập tay** và ghi lịch sử `price_list_changes`), nhưng không sửa/ngưng bán/mở bán lại mã đã có; liệt kê migration mới.

### 4.2. Kiểm thử tự động
- `tests/fixtures/priceListDb.mjs`: thêm migration mới vào mảng `MIGRATIONS` (chạy 2 lần để kiểm chứng idempotent).
- `tests/priceListUserCreateDatabase.test.mjs` (thêm vào script `test:price-list` trong `package.json`):
  - `ACTIVE` user gọi `price_list_user_create` thành công → dòng có `is_active = true`, `is_manual = true`, `manual_by = ACTIVE`, có bản ghi `price_list_changes` với `action = 'create'` và `actor_name = 'Nhân viên'`.
  - Trùng khóa với dòng **đang bán** hoặc **ngưng bán** đều bị từ chối với lỗi `23505` và không thay đổi dòng cũ.
  - `anon` và `SUSPENDED` bị từ chối với lỗi `42501`.
  - `ACTIVE` user vẫn **không** gọi được `admin_price_list_save`, `admin_price_list_set_active`, `admin_price_list_release`, và không thể `INSERT` / `UPDATE` / `DELETE` trực tiếp `price_list_items`.
  - Validate từ chối `22023` khi thiếu `brand`/`model`/`name`/`search_text`, giá âm, `wholesale_min_qty <= 0`, hoặc vượt giới hạn độ dài `MAX_TEXT`.
- `tests/priceListSuggestions.test.mjs`: thêm unit test cho `guessModelFromProductText` và `buildQuickAddPrefill` (bao gồm bỏ qua thông số như `600W`, `18V`, `10mm`, `5kg`).
- `tests/productPriceComboboxUI.test.mjs`:
  - Khi truyền `onRequestAddNew`: nút `+ Thêm "<query>" vào bảng giá` hiện ở trạng thái 0 kết quả; nút `+ Thêm mã mới` hiện ở footer khi có kết quả; click đóng popover và gọi callback với đúng `trimmedActive`.
  - Khi không truyền `onRequestAddNew`: không hiện nút thêm mới.
- `tests/priceListUI.test.mjs`:
  - User thường đang hoạt động (`role: 'user', status: 'active'`) thấy nút `Thêm mã`, mở dialog, **gọi `price_list_brands` (không gọi `admin_price_list_brands`)**, validate, gửi `price_list_user_create`, và tải lại danh sách sau khi lưu.
  - Vẫn không thấy nút `Sửa` hoặc link `Quản trị bảng giá`.
- Chạy đầy đủ các lệnh kiểm tra:
  ```powershell
  npm run test:price-list
  npm run test:price-suggestions
  npm run lint
  npm run build
  ```

### 4.3. Kiểm thử trình duyệt (E2E)
1. **Tài khoản nhân viên (`role = 'user'`, `status = 'active'`)**:
   - `/bao-gia-minh-triet/tao-moi`: gõ mã chưa có → bấm `+ Thêm "..." vào bảng giá` → xác nhận dialog điền sẵn, không lỗi `42501` khi nạp gợi ý hãng → lưu → dòng báo giá tự điền đúng (kiểm tra cả chế độ `Chia VAT`).
   - `/bao-gia-knm`: gõ tên kèm dòng 2 mô tả → bấm `+ Thêm "..." vào bảng giá` ở dòng 1 → lưu → xác nhận giữ nguyên dòng 2 mô tả.
   - `/bang-gia`: thử tìm mã vừa thêm thấy ngay; không thấy nút `Sửa` / `Quản trị bảng giá`; thử bấm `Thêm mã` tạo trùng sẽ nhận lỗi `23505` rõ ràng.
2. **Tài khoản quản trị (`role = 'admin'`)**:
   - Mở `/admin/bang-gia` → lọc **Nhập tay** → thấy mã nhân viên vừa tạo và mở **Lịch sử** thấy đúng người thêm (`action = 'create'`).
3. **Giao diện**: kiểm tra cả theme sáng/tối và màn hình mobile `390px` (nút `+ Thêm mã mới` vẫn bấm được trong popover và dialog không tràn ngang).

---

## 5. Các bước chạm vào DB thật (hỏi xác nhận người dùng trước khi chạy)

1. Chạy `npx supabase db push` để áp migration `price_list_user_create` lên project Supabase đã link (hoặc chạy nội dung SQL trong SQL Editor).
2. Kiểm tra lại trên môi trường thật bằng một tài khoản nhân viên đang hoạt động: thêm 1 mã test, xác nhận xuất hiện ngay trong `price_list_items` với `is_manual = true` và có dòng lịch sử trong `price_list_changes`, sau đó admin ngưng bán hoặc xóa mã test nếu cần.
