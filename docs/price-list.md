# Bảng giá (`/bang-gia`)

Trang tra cứu giá cho mọi tài khoản đang hoạt động. Dữ liệu lấy từ `bang-gia.csv` (Zalo_NoiBo) và được đẩy lên Supabase bằng script. Người dùng thường chỉ xem; quản trị viên thêm, sửa và ngưng bán ở `/admin/bang-gia` (xem mục 5).

| Thành phần | File |
|---|---|
| Migration (2 bảng, RLS, RPC) | `supabase/migrations/20261218030305_price_list.sql` |
| Migration quản trị (Nhập tay, lịch sử, RPC admin) | `supabase/migrations/20261218041755_price_list_admin.sql` |
| Đọc và chuẩn hóa CSV, hàm tìm kiếm | `src/utils/priceListCsv.js` |
| Script đồng bộ | `scripts/sync-price-list.mjs` (`npm run sync:price-list`) |
| Service và trang | `src/services/priceListService.js`, `src/pages/PriceList/` |
| Quản trị | `src/services/priceListAdminService.js`, `src/utils/priceListAdmin.js`, `src/pages/Admin/AdminPriceListPage.jsx`, `src/pages/PriceList/PriceItemDialog.jsx`, `PriceHistoryDrawer.jsx` |
| Test | `npm run test:price-list` |

## Trên trang

- Tìm theo model, tên hoặc mã hàng, gõ không dấu cũng được. Lọc theo hãng bằng các chip.
- **Nút "Chép ▾"** ở mỗi dòng mở menu 4 mục: *Giá gồm VAT*, *Giá chưa VAT*, *Dòng gồm VAT*, *Dòng chưa VAT*. Mỗi mục hiện sẵn giá trị sẽ chép.
- **"Giá chưa VAT tính theo: VAT 8% / VAT 10%"** chọn thuế suất. Trình duyệt nhớ lựa chọn (localStorage `priceList.vatRate.v1`), mặc định 8%.
- Cách tính giá chưa VAT: lấy giá gồm VAT chia (1 + thuế suất), **làm tròn tới nghìn đồng**. Ví dụ 976.000 ra 904.000 với VAT 8%, ra 887.000 với VAT 10%. Logic nằm ở `src/utils/priceListCopy.js`.
- Dòng không có giá ("Liên hệ") chỉ chép được *Dòng gồm VAT*.
- Quản trị viên thấy thêm nút **Sửa** ở mỗi dòng và nút **Quản trị bảng giá** ở đầu trang.

## 1. Đưa migration lên Supabase (làm một lần)

```powershell
npx supabase db push
```

Nếu không dùng CLI, mở SQL Editor và chạy nội dung file migration. File này chạy lại nhiều lần vẫn an toàn.

Migration tạo các thành phần sau:
- `price_list_items`: mỗi mã một dòng. Khóa là `hãng + (mã hàng nếu có, nếu không thì model)`, viết thường.
- `price_list_syncs`: nhật ký mỗi lần đồng bộ. Trang web lấy "Cập nhật lần cuối" từ đây.
- RPC `price_list_import_batch` và `price_list_finish_sync`: **chỉ service_role** được gọi.
- RPC `price_list_brands`: tài khoản đang hoạt động được gọi.

## 2. Đặt secret key (chỉ trên máy chạy script)

1. Mở Supabase Dashboard, vào **Project Settings → API Keys** và chép **Secret key** (`sb_secret_…`). Key `service_role` cũ cũng dùng được.
2. Tạo hoặc mở file `.env.local` ở gốc dự án rồi thêm dòng sau:

   ```
   SUPABASE_SECRET_KEY=sb_secret_...
   ```

   `SUPABASE_URL` có thể bỏ trống. Khi đó script dùng `VITE_SUPABASE_URL` trong `.env`.

> **Bảo mật:** `.env.local` đã nằm trong `.gitignore` (mẫu `*.local`). Không đặt key này vào biến có tiền tố `VITE_`, vì mọi biến `VITE_` đều bị đóng vào bundle JS công khai. Không gửi key qua chat. Script không in key ra màn hình.

## 3. Đồng bộ

### Cách nhanh: nhấp đúp `Cap_Nhat_Bang_Gia.bat`

File `C:\Users\admin\Documents\Zalo_NoiBo\Cap_Nhat_Bang_Gia.bat` nằm cạnh `bang-gia.csv`. Mỗi khi có giá mới, sửa `bang-gia.csv` rồi nhấp đúp file này. File .bat sẽ:

1. Kiểm tra CSV và in thống kê theo hãng. Có lỗi thì dừng, không ghi gì lên DB.
2. Kiểm tra `.env.local` đã có `SUPABASE_SECRET_KEY` chưa. Chỉ kiểm tra có hay không, không in key ra.
3. Hỏi **"Đẩy bảng giá này lên Supabase? [Y/N]"**. Chọn Y thì đồng bộ và in tổng kết.
4. Nếu bị chặn bởi ngưỡng bảo vệ 20% (script thoát với mã 3), hỏi thêm một lần nữa. Chỉ khi chọn Y mới chạy lại với `--allow-large-deactivation`.

Nếu chuyển dự án sang thư mục khác, sửa dòng `set "PROJECT=..."` trong file .bat.

### Chạy bằng lệnh

Bước 1 là chạy thử. Lệnh này chỉ đọc và kiểm tra file, không ghi gì lên DB:

```powershell
npm run sync:price-list -- --dry-run
```

Lệnh in ra:
- Số dòng theo từng hãng.
- Số dòng không có giá, số dòng ghi "Liên hệ", số dòng có giá sỉ hoặc có mã hàng.
- Số dòng thiếu ngày cập nhật, thiếu ĐVT, và các ĐVT đặc biệt.

Nếu CSV có lỗi hoặc có khóa trùng, lệnh liệt kê số dòng bị lỗi rồi dừng.

Bước 2 là đồng bộ thật:

```powershell
npm run sync:price-list
```

Muốn dùng file khác thì thêm tham số `--file`:

```powershell
npm run sync:price-list -- --file "D:\bang-gia-moi.csv"
```

Khi đồng bộ, script làm lần lượt:
1. Kiểm tra toàn bộ CSV.
2. Tạo một phiên trong `price_list_syncs`.
3. Đẩy từng lô 1.000 dòng lên, theo kiểu upsert.
4. Đóng phiên.

Kết quả của từng mã:
- Mã mới được thêm vào.
- Mã có thay đổi được cập nhật và làm mới `updated_at`.
- Mã không đổi giữ nguyên `updated_at`.
- Mã không còn trong file được **ngưng bán** (`is_active = false`), **không bị xóa**. Trang web sẽ ẩn mã đó. Nếu mã xuất hiện lại ở lần sau thì tự bán lại.

Nếu một lô bị lỗi, phiên chuyển sang `failed` kèm thông báo lỗi. Script không ngưng bán mã nào và thoát với mã lỗi. Các lô đã đẩy trước đó vẫn nằm trên DB, chạy lại lệnh là đủ.

### Ngưỡng bảo vệ 20%

Nếu một lần đồng bộ sẽ ngưng hơn 20% số mã đang bán, ví dụ khi chọn nhầm file chỉ có một hãng, script báo lỗi và **không ngưng mã nào**. Khi bạn cố ý cắt giảm nhiều mã, chạy lại với cờ cho phép:

```powershell
npm run sync:price-list -- --allow-large-deactivation
```

## 4. Quy tắc chuẩn hóa CSV

Các cột bắt buộc: `model,hang,ten_ngan,dvt,gia_le,gia_si,sl_si,vat,cap_nhat,ghi_chu`. File lưu dạng UTF-8, có hay không có BOM đều được.

| Cột | Cách xử lý |
|---|---|
| `ghi_chu` | Phần `Mã hàng: XXXX` được tách thành `sku`. Đây là cách phân biệt các biến thể Bosch có cùng model. |
| `gia_le` | Số thì lưu vào `price_retail`. Chữ (ví dụ "Liên hệ") lưu vào `price_label`. Ô trống lưu null, trang web hiển thị "Liên hệ". |
| `gia_si`, `sl_si` | Phải là số nguyên. Ô trống lưu null. |
| `dvt` | Chuyển chữ thường. Ô trống lưu null. |
| `vat` | `da_gom` thành true, ô trống thành null. Giá trị khác cũng lưu null kèm cảnh báo. |
| `cap_nhat` | Định dạng `YYYY-MM-DD`. Ô trống lưu null, sai định dạng thì báo lỗi. |

Khi tìm kiếm, cột `search_text` gồm hãng, model, tên và mã hàng, đã viết thường và bỏ dấu. Trang web cũng bỏ dấu từ khóa rồi tách thành tối đa 6 từ. Mỗi từ phải khớp với `search_text`, và các ký tự `%`, `_`, `\` được escape.

## 5. Quản trị bảng giá (`/admin/bang-gia`)

Chỉ tài khoản `role = 'admin'` đang hoạt động mới dùng được. Mọi thay đổi đi qua RPC `admin_price_list_*` (kiểm tra `public.is_admin()`), không ai ghi thẳng vào bảng.

- **Thêm mã**, **Sửa** (giá lẻ, giá sỉ, tên, ĐVT, ngày giá, VAT, ghi chú, hãng/model/mã hàng), **Ngưng bán / Mở bán**, **Lịch sử**.
- Lọc theo hãng và trạng thái: Tất cả / Đang bán / Ngưng bán / Nhập tay. Admin thấy cả mã đã ngưng bán.
- **Sửa đồng thời:** dialog đọc lại dòng mới nhất khi mở. Nếu người khác lưu trước, máy chủ từ chối (mã lỗi `40001`) và dialog cho tải lại.
- **Lịch sử** (`price_list_changes`): ai sửa, lúc nào, giá trị cũ → mới. Đồng bộ CSV cũng ghi lịch sử khi đổi giá hoặc ngưng bán một mã đã có (người sửa: "Đồng bộ CSV"). Mã CSV thêm mới không ghi lịch sử lúc tạo.

### Quy tắc "Nhập tay"

Dòng admin thêm, sửa, ngưng bán hoặc mở bán được đánh dấu **Nhập tay** (`is_manual`). Với các dòng này, đồng bộ CSV:
- **không ghi đè** giá và thông tin, **không ngưng bán**, **không mở bán lại**;
- không tính chúng vào ngưỡng 20%;
- in ra số dòng bị bỏ qua và tối đa 20 dòng có giá/tên khác CSV, ví dụ `Bosch GSB 600 [06011A03K0]: web 1.020.000 · CSV 976.000`.

Muốn CSV quản lý lại một dòng, bấm **Theo lại CSV**: lần đồng bộ sau sẽ cập nhật dòng đó theo file. Nếu mã không có trong file thì nó bị ngưng bán.

> Đổi hãng, mã hàng (hoặc model khi không có mã hàng) là đổi khóa mà CSV dùng để khớp dòng. Lần đồng bộ sau có thể thêm lại dòng cũ từ CSV; dialog cảnh báo khi bạn đổi khóa.

**Thứ tự triển khai:** chạy migration `20261218041755_price_list_admin.sql` trước, rồi mới dùng script sync mới. Script mới truyền thêm `p_manual_skipped` nên cần hàm `price_list_finish_sync` mới. Script cũ vẫn chạy được với DB mới.

## 6. Đề xuất giá từ nhóm bán hàng (`/admin/bang-gia?tab=de-xuat`)

Cuối ngày, hệ thống tổng hợp giá đã bán trong nhóm lên đơn (Zalo_NoiBo), so với bảng giá và đưa ra đề xuất. Quản trị viên duyệt hoặc bỏ qua ở tab **Đề xuất giá**.

| Thành phần | File |
|---|---|
| Migration (3 bảng, RPC import và duyệt) | `supabase/migrations/20261218140000_price_list_proposals.sql` |
| Quy tắc (VAT, khớp mã, ngưỡng) | `src/utils/priceProposals.js` |
| Script tổng hợp | `scripts/price-proposals.mjs` (`npm run price:proposals`) |
| Service và tab | `src/services/priceProposalsService.js`, `src/pages/PriceList/PriceProposalsPanel.jsx` |
| Móc vào lượt quét cuối ngày | `Documents\Zalo_NoiBo\scripts\hourly.py` (hàm `price_proposals`) |
| Test | `npm run test:price-list` (JS, PGlite, UI); `python -B -X utf8 tests/test_hourly.py` trong Zalo_NoiBo |

### Luồng

1. Lượt quét theo giờ của Zalo_NoiBo chốt dữ liệu vào `reports/noibo-YYYY-MM-DD.json`.
2. Lượt chốt đầu tiên **từ 17:00** gọi `node scripts/price-proposals.mjs --date <hôm nay> --json`, mỗi ngày một lần. Lỗi được ghi vào `Zalo_NoiBo\state\price-proposals.json` và không làm hỏng lượt chốt. Đổi giờ bằng biến môi trường `PRICE_PROPOSALS_AFTER` (vd. `18:00`), đổi đường dẫn dự án bằng `SOCICAL_PROJECT_DIR`.
3. Script đọc báo cáo của **30 ngày** gần nhất, tải bảng giá từ Supabase, rồi gọi RPC `price_proposals_import` (chỉ `service_role`, dùng `SUPABASE_SECRET_KEY` như mục 2).
4. Admin mở tab **Đề xuất giá**. Bấm **Duyệt** mở dialog sửa mã đã điền sẵn giá đề xuất và ngày giá hôm nay. Có thể sửa lại trước khi lưu. Lưu đi qua `admin_price_list_save`, nên có lịch sử và dòng được đánh dấu **Nhập tay**. Bấm **Bỏ qua** để giữ giá, có thể ghi lý do.

### Chạy tay

```powershell
npm run price:proposals -- --dry-run
```

Lệnh này chỉ in thống kê và 20 đề xuất đầu, không ghi gì. Không có khóa Supabase thì nó so với `Zalo_NoiBo\bang-gia.csv`. Bỏ `--dry-run` để gửi thật. Các tham số: `--date YYYY-MM-DD`, `--days 30`, `--reports <thư mục>`, `--json` (in một dòng JSON kết quả). Chạy lại nhiều lần trong ngày vẫn an toàn.

### Quy đổi giá về "gồm VAT"

Bảng giá lưu giá gồm VAT, nên mỗi dòng đã bán được quy đổi theo thứ tự:

1. **Đơn ghi rõ** (`item_price_basis`, vd. "Chưa VAT", `pre_vat`, "Đã VAT 8%"). Giá chưa VAT được nhân (1 + VAT).
2. **Suy từ tổng tiền**: nếu `total_amount` bằng tổng các dòng (có hoặc không cộng cước) thì giá là gồm VAT. Nếu bằng tổng × (1 + VAT) thì giá là chưa VAT. Nếu tổng tiền không quyết định được, xét ghi chú đơn ("chưa VAT", "đã VAT"). Thuế suất lấy từ ghi chú ("VAT 5%") hoặc `vat_rate`, mặc định 8%.
3. **Chưa chắc**: còn lại coi là gồm VAT. Đề xuất chỉ dựa trên các dòng loại này được gắn nhãn **VAT chưa chắc**. Phần "Đơn đã bán" hiện thêm giá theo cách hiểu còn lại.

Đơn ghi "Đã VAT và vận chuyển" không được dùng làm căn cứ, vì giá có lẫn cước.

### Khớp mã

Mã trên đơn được viết thường, bỏ dấu và chỉ giữ chữ, số (`KPT-52K` → `kpt52k`). Script so với **mã hàng** trước, rồi tới **model**, kể cả mã đang ngưng bán. Nếu nhiều hãng trùng model, script chọn hãng có tên trong dòng hàng, sau đó ưu tiên mã đang bán. Còn nhiều hơn một mã thì không đề xuất. Mã rỗng hoặc mã ẩn (`[số định danh ẩn]`) bị bỏ qua.

### Khi nào có đề xuất

Bán dưới giá lẻ là bình thường vì chiết khấu tùy khách. Script chỉ đề xuất trong các trường hợp sau, xét trong 30 ngày:

| Lý do | Điều kiện | Giá đề xuất |
|---|---|---|
| Bán cao hơn bảng giá | Có đơn bán cao hơn giá bảng quá 0,5% | Trung vị các đơn đó |
| Lệch giá lặp lại | Từ 2 đơn khác nhau trở lên bán thấp hơn giá bảng từ 5% | Trung vị các đơn đó |
| Bảng giá chưa có giá | Mã ghi "Liên hệ" hoặc trống giá nhưng đã bán | Trung vị mọi đơn |
| Mã chưa có trong bảng giá | Không khớp mã nào | Trung vị mọi đơn. Hãng được đoán từ tên, phải kiểm tra lại khi duyệt |

Giá đề xuất làm tròn tới nghìn đồng. Nếu bằng giá bảng thì không đề xuất. Lệch từ 40% trở lên được gắn **Kiểm tra mã**, vì thường là bộ kit, thùng hoặc khớp nhầm mã. Ngưỡng nằm ở đầu `src/utils/priceProposals.js`.

### Trạng thái đề xuất

- **Chờ duyệt**: mỗi mã có tối đa một đề xuất chờ. Lần tổng hợp sau cập nhật đề xuất này tại chỗ.
- **Đã duyệt / Bỏ qua**: đề xuất chỉ mở lại khi có **đơn bán mới** sau lúc xử lý.
- **Tự đóng**: lần tổng hợp sau không còn đủ điều kiện, ví dụ CSV đã sửa giá hoặc đơn đã ra khỏi 30 ngày. Lần chạy không đọc được dòng nào thì không đóng gì.

**Thứ tự triển khai:** chạy migration `20261218140000_price_list_proposals.sql` (sau 2 migration ở trên), rồi chạy `npm run price:proposals` một lần để kiểm tra. Từ đó, lượt quét 17:00 của Zalo_NoiBo tự chạy script này.
