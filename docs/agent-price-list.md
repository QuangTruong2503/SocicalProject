# Đẩy bảng giá (`bang-gia.csv`) lên Supabase + trang tra cứu `/bang-gia`

> Tài liệu đặc tả kỹ thuật dành cho AI Agent triển khai tính năng đồng bộ bảng giá lên Supabase và trang tra cứu `/bang-gia`. Mọi đường dẫn tệp, tên hàm/bảng mẫu và đặc điểm dữ liệu thực tế trong tài liệu này đã được đối chiếu trực tiếp với repository và file CSV nguồn.

## Bối cảnh & Yêu cầu tổng thể

- **File nguồn**: `C:\Users\admin\Documents\Zalo_NoiBo\bang-gia.csv` (21.429 dòng dữ liệu, 14 hãng: Makita, Makita MT, Tanaka, King Tony, Asaki, Meite, Bosch, Kawasaki, TOTAL, Stanley, DeWalt, IRWIN, BLACK+DECKER, SATA).
- **Mục tiêu**:
  - Đẩy toàn bộ bảng giá lên Supabase của SocicalProject.
  - Xây dựng trang tra cứu `/bang-gia` trên web cho **mọi tài khoản đang hoạt động** (`public.is_active_user()`), chỉ được xem, không được sửa/xóa.
  - Có **script đồng bộ chạy lại được** mỗi khi file CSV thay đổi (`npm run sync:price-list`).

### Đặc điểm dữ liệu thực tế đã xác minh trên `bang-gia.csv`

- **Định dạng file**: UTF-8 có BOM (`\uFEFF`), có 0 dòng lệch cột.
- **Cột CSV**: `model,hang,ten_ngan,dvt,gia_le,gia_si,sl_si,vat,cap_nhat,ghi_chu`.
- **Khóa định danh & xử lý trùng model Bosch**:
  - Có 21 dòng trùng cặp `(hang, model)` của Bosch (gồm 18 nhóm/cặp, ví dụ `GSB 600` có 3 dòng khác nhau).
  - Các dòng này phân biệt bằng mã hàng trong cột `ghi_chu` dạng `Mã hàng: 06011A03K0` (384 dòng Bosch có `Mã hàng:`, 0 dòng hãng khác có).
  - Regex tách SKU: `/Mã hàng:\s*([A-Z0-9-]+)/`.
  - Khóa định danh chuẩn: `(lower(brand), lower(coalesce(sku, model)))` → cho **0 khóa trùng** trên toàn bộ 21.429 dòng.
- **Giá lẻ (`gia_le`) & nhãn giá (`price_label`)**:
  - 23 dòng trống `gia_le` (DeWalt/Stanley) → `price_retail = null`, `price_label = null` (UI fallback hiển thị `"Liên hệ"`).
  - 5 dòng `gia_le = "Liên hệ"` (IRWIN) → `price_retail = null`, `price_label = 'Liên hệ'`.
  - Các dòng còn lại đều là số nguyên hợp lệ.
- **Đơn vị tính (`dvt`)**:
  - Viết lẫn lộn hoa/thường (`cái`/`Cái`, `bộ`/`Bộ`, `Cây`/`cây`, `Cuộn`/`cuộn`), 11.959 dòng (~56%) để trống.
  - Có 5 dòng Asaki ghi `6/60`, `12/72` và 1 dòng TOTAL ghi `PCS` — script vẫn chuẩn hóa sang chữ thường (`lowercase`), ô trống thành `null`, không báo lỗi.
- **VAT & ngày cập nhật**:
  - `vat`: `da_gom` → `true` (21.401 dòng), ô trống → `null` (28 dòng, trùng khớp 23 + 5 dòng không có giá).
  - `cap_nhat`: 15.702 dòng đúng chuẩn `YYYY-MM-DD`, 5.727 dòng trống → `null`.
- **Giá sỉ (`gia_si`, `sl_si`)**: 40 dòng (Tanaka) có `gia_si` và `sl_si`.
- **Ký tự đặc biệt trong tìm kiếm**: 47 dòng có ký tự `%` trong `model`/`ten_ngan` (ví dụ `HSS-CO 5%`, `COBALT 5%`). Query `ilike` ở frontend phải escape `%`, `_`, `\`.

---

## 1. Migration Supabase (`price_list`)

Tạo file migration bằng lệnh chuẩn của Supabase CLI:

```bash
npx supabase migration new price_list
```

Viết theo mẫu các migration hiện có trong repo:
- `supabase/migrations/20261024084036_product_link_companies.sql` (cấu trúc lặp lại an toàn `begin; ... commit;`, RLS, `revoke` rồi `grant`, `notify pgrst, 'reload schema';`)
- `supabase/migrations/20261018090000_usage_ledger.sql` (cấp quyền `service_role` cho RPC đặc quyền)
- `supabase/migrations/20261021090000_avatar_frames_animated.sql` (kiểm tra `pg_roles` trước khi `grant` cho `service_role` để chạy được trên PGlite)
- `supabase/migrations/20261130160000_watermark_stores.sql` (policy `select` theo `is_active` + `is_active_user()`)
- `supabase_product_links_admin.sql` (cài `pg_trgm` an toàn)

### 1.1. Schema nội bộ (tùy chọn cho hàm hỗ trợ)
- Nếu dùng schema riêng `price_list_private` cho các hàm nội bộ `security definer`, phải `revoke all on schema price_list_private from public, anon, authenticated;` và `revoke execute on all functions in schema price_list_private from public, anon, authenticated;`.
- Mọi hàm `security definer` bắt buộc khai báo `set search_path = ''` và `revoke execute ... from public, anon, authenticated`.

### 1.2. Bảng `public.price_list_syncs`
Nhật ký mỗi lần đồng bộ (trang web dùng bảng này để hiển thị `"Cập nhật lần cuối"`):
- `id uuid primary key default gen_random_uuid()`
- `source_file text not null`
- `status text not null default 'running' check (status in ('running', 'completed', 'failed'))`
- `total_rows integer not null default 0`
- `inserted integer not null default 0`
- `updated integer not null default 0`
- `unchanged integer not null default 0`
- `deactivated integer not null default 0`
- `error_message text null`
- `started_at timestamptz not null default now()`
- `finished_at timestamptz null`

### 1.3. Bảng `public.price_list_items`
- `id bigint generated always as identity primary key`
- `brand text not null`
- `model text not null`
- `sku text null`
- `item_key text generated always as (lower(brand) || '|' || lower(coalesce(sku, model))) stored`
- `name text not null`
- `unit text null`
- `price_retail bigint null`
- `price_wholesale bigint null`
- `wholesale_min_qty integer null`
- `price_label text null`
- `vat_included boolean null`
- `price_date date null`
- `note text null`
- `search_text text not null` (chữ thường, đã bỏ dấu: ghép `brand + model + name + sku`)
- `is_active boolean not null default true`
- `last_sync_id uuid references public.price_list_syncs(id) on delete set null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`

### 1.4. Index & Extension `pg_trgm`
- Unique index trên `item_key` (`price_list_items_item_key_idx`) để `ON CONFLICT (item_key)` gọn, rõ ràng.
- Index phục vụ lọc hãng và phân trang ổn định:
  `create index if not exists price_list_items_active_brand_model_idx on public.price_list_items (brand, model, id) where is_active;`
- Index trigram GIN trên `search_text`: dùng đúng khối `do $$ ... exception when others` theo mẫu `supabase_product_links_admin.sql` (cài `create extension if not exists pg_trgm with schema extensions`, fallback `create extension if not exists pg_trgm`, tra `pg_extension.extnamespace`, rồi `execute format('create index if not exists price_list_items_search_text_trgm_idx on public.price_list_items using gin (search_text %I.gin_trgm_ops)', v_schema)`). Cách này giúp file migration chạy nguyên bản trên cả Supabase thật lẫn PGlite mà không phải chỉnh tay SQL khi chạy test.

### 1.5. RLS & Quyền bảng (áp dụng cho cả 2 bảng)
- `alter table public.price_list_items enable row level security;`
- `alter table public.price_list_syncs enable row level security;`
- `revoke all on public.price_list_items from public, anon, authenticated;`
- `grant select on public.price_list_items to authenticated;`
- `revoke all on public.price_list_syncs from public, anon, authenticated;`
- `grant select on public.price_list_syncs to authenticated;`
- Policy `select` trên `public.price_list_items` (cho `authenticated`):
  `using (is_active and (select public.is_active_user()))`
- Policy `select` trên `public.price_list_syncs` (cho `authenticated`):
  `using ((select public.is_active_user()))`
- Không cấp bất kỳ quyền `insert` / `update` / `delete` nào cho `anon` hay `authenticated`.

### 1.6. RPC đồng bộ (`service_role` only)
- Đều dùng `security definer`, `set search_path = ''`, `revoke execute ... from public, anon, authenticated`.
- `grant execute ... to service_role` đặt trong khối `if exists (select 1 from pg_roles where rolname = 'service_role') then ... end if;` để tương thích PGlite.
- **`public.price_list_import_batch(p_sync_id uuid, p_rows jsonb)`**:
  - Upsert theo `item_key`.
  - Luôn cập nhật `last_sync_id = p_sync_id` cho mọi dòng có mặt trong batch.
  - Chỉ cập nhật `updated_at = now()` và đếm vào `updated` khi có ít nhất một cột nghiệp vụ (`brand, model, sku, name, unit, price_retail, price_wholesale, wholesale_min_qty, price_label, vat_included, price_date, note, search_text, is_active`) thực sự thay đổi (`is distinct from`), bao gồm trường hợp mã từng ngưng bán (`is_active = false`) được mở bán lại (`true`).
  - Các dòng không đổi giá trị nghiệp vụ chỉ cập nhật `last_sync_id` và đếm vào `unchanged` (không làm mới `updated_at`).
  - Trả về `jsonb`: `{ "inserted": <int>, "updated": <int>, "unchanged": <int> }`.
- **`public.price_list_finish_sync(p_sync_id uuid, p_total_rows integer, p_inserted integer, p_updated integer, p_unchanged integer, p_allow_large_deactivation boolean default false)`**:
  - Đếm số dòng đang bán hiện tại (`v_active_before`) và số dòng chuẩn bị chuyển sang ngưng bán (`where is_active and last_sync_id is distinct from p_sync_id`). Lưu ý phải dùng `is distinct from` thay vì `<>` để không bỏ sót dòng có `last_sync_id is null`.
  - **Cơ chế bảo vệ**: nếu `v_active_before > 0`, số dòng chuẩn bị deactivate `> 20%` tổng số dòng active và `p_allow_large_deactivation = false` thì `raise exception` (không deactivate hàng loạt do nhầm file).
  - Ngược lại, cập nhật `is_active = false, updated_at = now()` cho các dòng `is_active and last_sync_id is distinct from p_sync_id` (ngưng bán mềm, **không xóa dòng**), rồi cập nhật `public.price_list_syncs` với `status = 'completed'`, `total_rows`, `inserted`, `updated`, `unchanged`, `deactivated`, `finished_at = now()`.
  - Trả về `jsonb` tổng kết sync.

### 1.7. RPC cho trang web (`authenticated`)
- **`public.price_list_brands()`**:
  - `security definer`, `set search_path = ''`, `revoke execute ... from public, anon`, `grant execute ... to authenticated`.
  - Kiểm tra `if not coalesce(public.is_active_user(), false) then raise exception ... using errcode = '42501'; end if;` (hoặc trả về rỗng khi không active — nhất quán với `tests/priceListDatabase.test.mjs`).
  - Trả về danh sách `(brand text, item_count bigint, latest_price_date date)` gom nhóm từ `public.price_list_items where is_active = true`, `order by brand asc`.

---

## 2. Script đồng bộ `scripts/sync-price-list.mjs` + `npm run sync:price-list`

### 2.1. Module thuần `src/utils/priceListCsv.js`
Kiểm tra lại `src/utils/csv.js`: tệp này hiện chỉ có hàm xuất CSV (`downloadCsv`, `neutralizeCsvFormula`), chưa có hàm parse. Do `eslint.config.js` lint toàn bộ `**/*.{js,jsx}` theo `globals.browser`, cần viết module thuần JS `src/utils/priceListCsv.js` (không import `fs`, `path`, `process` hay API Node):
- **Parse CSV**: hỗ trợ UTF-8 BOM (`\uFEFF`), trường bọc ngoặc kép `"..."`, dấu phẩy/xuống dòng nằm trong ngoặc kép, escape `""`, cả `CRLF` và `LF`. Kiểm tra đủ header chuẩn.
- **Chuẩn hóa từng dòng**:
  - Tách `sku` từ `ghi_chu` bằng `/Mã hàng:\s*([A-Z0-9-]+)/`.
  - Chuyển `gia_le`, `gia_si`, `sl_si` sang số nguyên (`Number.parseInt` / kiểm tra `/^\d+$/`). Nếu `gia_le` có nội dung không phải số (như `"Liên hệ"`) thì lưu `price_retail = null`, `price_label = rawGiaLe`; nếu `gia_le` rỗng thì `price_retail = null`, `price_label = null`.
  - `dvt` → trim + chữ thường (`toLowerCase()`), ô trống → `null`.
  - `vat` → `'da_gom'` thành `true`, ô trống thành `null` (nếu có giá trị lạ khác thì báo cảnh báo hoặc lỗi rõ ràng).
  - `cap_nhat` → kiểm tra định dạng `YYYY-MM-DD`, hợp lệ thì giữ ISO date, trống thì `null`.
  - Tạo `search_text`: bỏ dấu tiếng Việt (chuẩn hóa NFD, bỏ dấu kết hợp `[\u0300-\u036f]`, thay `[đĐ]` → `d`), chuyển chữ thường, gom khoảng trắng từ `[brand, model, name, sku].filter(Boolean).join(' ')`.
  - Xuất helper dùng chung cho frontend:
    - `stripVietnameseAccents(text)`: bỏ dấu + lowercase.
    - `escapeIlikePattern(text)`: escape `\`, `%`, `_` để tránh biến thành wildcard SQL khi tìm các mã có `%` (như `HSS-CO 5%`).
    - `normalizeSearchTokens(query, maxTokens = 6)`: chuẩn hóa truy vấn của người dùng thành mảng token đã bỏ dấu và escape ký tự wildcard.
- **Kiểm tra khóa trùng**: tính khóa `lower(brand) + '|' + lower(sku || model)` cho từng dòng trong CSV; nếu phát hiện trùng thì trả về lỗi chi tiết (số dòng, hãng, model, sku) để script dừng ngay trước khi chạm DB.

### 2.2. Script `scripts/sync-price-list.mjs` & `package.json`
- Thêm vào `package.json`: `"sync:price-list": "node scripts/sync-price-list.mjs"`.
- **Hành vi mặc định**: `npm run sync:price-list` **chạy thật luôn** (đẩy dữ liệu lên Supabase).
- **Các cờ CLI hỗ trợ**:
  - `--file <path>`: đường dẫn CSV khác (mặc định `C:\Users\admin\Documents\Zalo_NoiBo\bang-gia.csv`).
  - `--dry-run`: chỉ đọc & validate CSV, kiểm tra khóa trùng, in thống kê theo 14 hãng, số dòng không giá / `"Liên hệ"` / có giá sỉ / thiếu ngày cập nhật / ĐVT đặc biệt — **không ghi gì lên DB**.
  - `--allow-large-deactivation`: cho phép chạy qua ngưỡng bảo vệ 20% deactivate khi cố ý cắt giảm lớn danh mục.
- **Biến môi trường**:
  - Node.js không tự nạp `.env.local` như Vite → script cần tự đọc `.env.local` (nếu biến chưa có sẵn trong `process.env`) để lấy `SUPABASE_URL` (fallback `VITE_SUPABASE_URL`) và `SUPABASE_SECRET_KEY`.
  - Key `SUPABASE_SECRET_KEY` do **người dùng tự dán** vào `.env.local` (đã nằm trong `.gitignore` qua `*.local`). Tuyệt đối không đặt secret key vào biến `VITE_*` và không đọc hay in giá trị key ra log.
  - Tạo Supabase client với `{ auth: { persistSession: false, autoRefreshToken: false } }`.
- **Quy trình chạy thật**:
  1. Parse & validate toàn bộ CSV trước khi ghi DB (nếu rỗng hoặc có khóa trùng → thoát lỗi).
  2. Tạo 1 dòng `price_list_syncs` với `status = 'running'` và `source_file`.
  3. Chia từng lô 1.000 dòng, gọi `supabase.rpc('price_list_import_batch', { p_sync_id, p_rows })`, cộng dồn `inserted`, `updated`, `unchanged`.
  4. Nếu bất kỳ lô nào lỗi → cập nhật dòng `price_list_syncs` sang `status = 'failed'` kèm `error_message`, **không gọi** `price_list_finish_sync`, và thoát với exit code khác 0.
  5. Khi mọi lô thành công → gọi `supabase.rpc('price_list_finish_sync', { ... })`.
  6. In tổng kết rõ ràng (`total_rows`, `inserted`, `updated`, `unchanged`, `deactivated`, thời gian chạy).

---

## 3. Trang tra cứu `/bang-gia`

### 3.1. Service `src/services/priceListService.js`
Viết theo mẫu `src/services/productLinkService.js` và `src/services/serviceHelpers.js` (`createServiceResult`, `normalizeServiceError`):
- `searchPriceList({ q = '', brand = '', page = 1, pageSize = 50 } = {})`:
  - Query `price_list_items` với `.select(..., { count: 'exact' })`, `.eq('is_active', true)`.
  - Nếu có `brand`: `.eq('brand', brand)`.
  - Nếu có `q`: dùng `normalizeSearchTokens(q, 6)` từ `src/utils/priceListCsv.js`, với mỗi token chain `.ilike('search_text', `%${token}%`)` để tìm được cả nhiều từ tách rời không dấu (ví dụ `"khoan 600"` khớp `"Khoan động lực GSB 600"`, `"bosch gsb 600"` khớp đúng hãng + model).
  - Bắt buộc sắp xếp ổn định trước khi `.range(from, to)`:
    `.order('brand', { ascending: true }).order('model', { ascending: true }).order('id', { ascending: true })`.
- `getPriceBrands()`: gọi `supabase.rpc('price_list_brands')`.
- `getLastSync()`: query `price_list_syncs` với `.select('id, total_rows, inserted, updated, deactivated, finished_at').eq('status', 'completed').order('finished_at', { ascending: false }).limit(1).maybeSingle()`.

### 3.2. Giao diện `src/pages/PriceList/PriceList.jsx` + `src/pages/PriceList/PriceList.module.css`
- **Thiết kế & token**: dùng hệ thống token Genesis trong `src/styles/App.css`, chỉ dùng 1 màu nhấn indigo (`--color-primary` / `--color-primary-soft` / `--color-primary-border`), hỗ trợ cả theme sáng và tối (`[data-theme='dark']`).
- **Bộ lọc & tiêu đề**:
  - Hiển thị thông tin `"Cập nhật lần cuối"` từ `getLastSync()` và tổng số mã kết quả.
  - Ô tìm kiếm với debounce 300ms (hỗ trợ tìm không dấu, nhiều từ khóa, nút xóa nhanh từ khóa).
  - Chip lọc theo hãng kèm số mã (`Tất cả` + danh sách hãng từ `getPriceBrands()`).
- **Bảng dữ liệu & thao tác nhanh**:
  - Các cột: **Hãng / Model (+ badge SKU nếu có) / Tên sản phẩm / ĐVT / Giá lẻ / Giá sỉ (từ SL) / Ngày giá / Ghi chú / Thao tác**.
  - Khi `price_retail == null`: hiển thị `price_label || 'Liên hệ'`.
  - Chỉ hiển thị nhãn `"Đã gồm VAT"` khi `vat_included === true` (không hiển thị cho 28 dòng `vat_included === null`).
  - Nút **Chép giá** (chép số tiền đã định dạng hoặc giá số) và nút **Chép dòng** (`model [sku nếu có] – tên – giá`, có toast/phản hồi đã chép).
  - Phân trang (50 dòng/trang), có đủ trạng thái đang tải (loading), không có dữ liệu (empty), và lỗi kèm nút thử lại.
- **Responsive mobile (390px)**: ở màn hình hẹp (vd `<= 640px`), bảng chuyển sang bố cục dạng thẻ (card), không để tràn ngang (`overflow-x`).

### 3.3. Định tuyến, lối vào & icon
- `src/App.jsx`:
  - Thêm lazy import `PriceList` và route `/bang-gia` bọc trong `ProtectedRoute` (giống `/link-anh-san-pham`, mở cho mọi tài khoản đang hoạt động).
  - Thêm thẻ **Bảng giá** (`/bang-gia`) vào mảng `tools` thuộc mục **"Công cụ chính"** trong `HomePage`.
- `src/pages/Dashboard/OverviewSection.jsx`:
  - Thêm lối vào `/bang-gia` vào danh sách **"Mở nhanh"** (hiển thị cho mọi tài khoản đang hoạt động).
- `src/utils/brandAssets.js`:
  - **Dùng lại icon sẵn có** trong `public/brand/zeplao/icons/tools/` (không tạo cặp file SVG mới): thêm `['/bang-gia', 'quote-minh-triet']` vào `BRAND_TOOL_ROUTES` để `ZepLaoRouteIcon` tự nạp `quote-minh-triet-light.svg` / `quote-minh-triet-dark.svg` (tránh lỗi 404 ảnh do thiếu file SVG).

### 3.4. Tài liệu vận hành `docs/price-list.md`
Ghi rõ hướng dẫn cho người vận hành:
- Cách đẩy migration (`npx supabase db push`).
- Cách đặt `SUPABASE_SECRET_KEY` vào `.env.local` (lưu ý bảo mật, không dùng `VITE_`).
- Lệnh chạy thử `npm run sync:price-list -- --dry-run` (hoặc truyền `--file <path>`).
- Lệnh đồng bộ thật `npm run sync:price-list` và ý nghĩa cờ `--allow-large-deactivation` khi ngưỡng bảo vệ 20% kích hoạt.

---

## 4. Kiểm thử & Nghiệm thu

- `tests/priceListCsv.test.mjs`:
  - Tách mã SKU Bosch từ `ghi_chu`, xử lý giá `"Liên hệ"` và ô trống, xử lý ngoặc kép có dấu phẩy và dấu ngoặc kép escape `""`, UTF-8 BOM, bỏ dấu tiếng Việt (kể cả `đ/Đ`), chuẩn hóa ĐVT (gồm cả `6/60`, `PCS`), `vat`, ngày tháng, phát hiện khóa trùng trong CSV, và tách/escape token tìm kiếm (`%`, `_`, `\`).
- `tests/priceListDatabase.test.mjs` (PGlite, theo mẫu `tests/productLinkCompaniesDatabase.test.mjs`):
  - Chạy trực tiếp file migration vừa tạo (tương thích nguyên bản nhờ khối `pg_trgm` an toàn và kiểm tra `pg_roles` cho `service_role`).
  - `anon` không đọc được cả `price_list_items` lẫn `price_list_syncs` và không gọi được RPC.
  - User `active` đọc được các dòng `is_active = true`, đọc được `price_list_syncs` và gọi được `price_list_brands()`; user `suspended` không đọc được và không gọi được RPC.
  - `authenticated` không insert/update/delete được trên cả 2 bảng và không gọi được `price_list_import_batch` / `price_list_finish_sync`.
  - `service_role` import upsert đúng: lần đầu tính `inserted`; chạy lại cùng dữ liệu tính `unchanged` đúng và không đổi `updated_at`; đổi giá tính `updated`; sync lần 2 thiếu 1 mã → mã đó chuyển `is_active = false` (không bị xóa), chạy lại không nhân đôi dòng; kiểm tra guard > 20% deactivate chặn khi không có cờ và cho phép khi `p_allow_large_deactivation = true`.
- `tests/priceListUI.test.mjs` (jsdom + loader theo mẫu các test UI trong repo):
  - Render danh sách sản phẩm, hiển thị hãng & SKU, lọc theo chip hãng, tìm kiếm không dấu nhiều từ, hiển thị `"Liên hệ"` và `"Đã gồm VAT"`, thao tác chép giá và chép dòng.
- Cập nhật `package.json`: thêm script `"test:price-list"` chạy đủ 3 bộ test trên.
- Chạy kiểm tra:
  - `npm run test:price-list`
  - `npm run lint`
  - `npm run build`
  - `npm run sync:price-list -- --dry-run` trên file thật `C:\Users\admin\Documents\Zalo_NoiBo\bang-gia.csv` → xác nhận đúng 21.429 dòng, 14 hãng và 0 khóa trùng.
- E2E trình duyệt:
  - Chạy `npm run dev`, đăng nhập và mở `/bang-gia`.
  - Tìm `"GSB 600"` → thấy 3 dòng Bosch kèm mã hàng (`06011A03K0`, `06011A03K2`, `06011A03K1`).
  - Tìm `"may khoan"` và `"khoan 600"` (không dấu, nhiều từ) → có kết quả khớp.
  - Kiểm tra responsive ở màn hình 390px → chuyển sang dạng thẻ, không tràn ngang.

---

## 5. Các bước chạm vào DB thật (hỏi xác nhận người dùng trước từng bước)

1. Chạy `npx supabase db push` để áp migration lên project đã link.
2. Nhờ người dùng tự dán `SUPABASE_SECRET_KEY` vào `.env.local`.
3. Chạy `npm run sync:price-list` để đẩy 21.429 dòng lên Supabase, sau đó kiểm tra lại số lượng bản ghi và kết quả tìm kiếm trực tiếp trên trang `/bang-gia`.
