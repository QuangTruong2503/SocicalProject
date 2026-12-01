# Watermark tự động (`/watermark/auto`)

Đóng logo, đặt tên ảnh bằng AI và lưu vào `<nơi lưu>/Result/<Tên sản phẩm>`. Không tạo ảnh mới trong `Named` của thư mục nguồn. Đặc tả gốc: [agent-watermark-auto.md](agent-watermark-auto.md); cách lưu hiện hành được cập nhật ngày 14/11/2026.

## Cách dùng

1. Mở từ `/watermark` (liên kết “Watermark tự động theo thư mục sản phẩm”) hoặc vào thẳng `/watermark/auto`. **Chỉ admin và tài khoản gói Pro/Enterprise đang hoạt động** được vào (`ProPlanRoute`, `hasProAccess`); tài khoản khác không thấy liên kết và gặp màn hình “Cần gói Pro”. Vẫn cần quyền Đặt tên AI (model theo gói).
2. Để thêm **nhiều thư mục cùng lúc**, giữ Ctrl/Shift chọn các thư mục trong File Explorer rồi kéo thả vào vùng **Kéo thả nhiều thư mục sản phẩm vào đây**. Có thể dùng **Thêm thư mục sản phẩm** (hộp thoại trình duyệt chỉ hỗ trợ một thư mục mỗi lần) hoặc **Chọn thư mục cha** (mỗi thư mục con trực tiếp là một sản phẩm). Tên thư mục là tên sản phẩm gửi cho AI. Các thư mục trùng được bỏ qua. Trang không có modal hỏi quyền khi vào hoặc thêm thư mục. Khi từ hai thư mục sản phẩm hợp lệ chưa có quyền ghi, bấm **Cấp quyền toàn bộ** thay cho nút riêng từng thư mục; nếu chỉ còn một thư mục thì dùng **Cấp quyền** ở thư mục đó. Thư mục đã có quyền, thư mục trống hoặc có lỗi đầu vào không được yêu cầu lại.
3. Chọn logo (bắt buộc), chỉnh logo như trang Watermark, chọn **Kích thước ảnh xuất** (800 × 600 px hoặc Kích thước gốc) và model. Prompt nằm trong **Nâng cao**, dùng chung với trang Watermark. **Chọn thư mục cha** tự đặt nơi chứa `Result` là thư mục cha đầu tiên được chọn. Nếu kéo thả hoặc chọn riêng sản phẩm, bấm **Chọn nơi lưu Result**, chọn thư mục sẽ chứa `Result`. Có nút **Đổi nơi lưu Result** và **Cấp quyền lưu Result** khi cần; không gọi AI trước khi nơi lưu có quyền ghi. Đổi nơi lưu kết thúc lượt đang tạm dừng; dùng **Bắt đầu xử lý** để chạy lượt mới tại nơi mới.
4. **Bắt đầu xử lý**. Có **Dừng**, **Tiếp tục phần còn lại**, **Thử lại ảnh lỗi**; kết thúc có báo cáo sao chép / CSV / JSON (chỉ tạo trên máy).

Ví dụ chọn thư mục cha `SanPham`: `SanPham/Máy khoan Bosch GSB 13 RE/IMG_001.jpg` → `SanPham/Result/Máy khoan Bosch GSB 13 RE/may-khoan-bosch-gsb-13-re-goc-nhin-mat-truoc.jpg`.

### Đổi tên sản phẩm bằng Excel và nhận diện thư mục đã xử lý

Khi chọn thư mục cha (hoặc nơi lưu `Result`), công cụ tự đối chiếu từng thư mục sản phẩm với các thư mục con bên trong `Result/`:
- **Đã xử lý**: đã có thư mục trùng tên trong `Result` với số ảnh ≥ số ảnh nguồn → tự bỏ tick chọn để tránh chạy lại tốn AI.
- **Thiếu ảnh**: đã có trong `Result` nhưng ít ảnh hơn thư mục nguồn (chạy dở hoặc mới thêm ảnh) → gắn nhãn cảnh báo và giữ tick chọn.
- **Mới**: chưa có trong `Result` → gắn nhãn `Mới` và tự tick chọn.

Danh sách có bộ lọc nhanh (**Tất cả / Chưa xử lý / Đã xử lý**) và nút **Chỉ chọn chưa xử lý**. Mặc định, **Đặt tên folder bằng AI** và **Xuất Excel tên folder** chỉ áp dụng cho các thư mục **Đang chọn** (có nút chuyển sang **Tất cả** khi cần).

Bấm **Xuất Excel tên folder** để tải danh sách gồm **ID folder**, **Đường dẫn nguồn**, **Tên folder hiện tại**, **Tên folder mới**. Sửa cột **Tên folder mới**, giữ nguyên **ID folder**, rồi bấm **Nhập Excel tên folder** trong cùng phiên trang đang mở. Có thể sắp xếp dòng/cột hoặc xóa những dòng không cần đổi; những sản phẩm không có trong Excel giữ nguyên tên.

Khi áp dụng tên mới (từ hộp thoại AI hoặc nhập Excel), công cụ **đổi tên ngay cả thư mục gốc bên ngoài `Result`** (với các thư mục được thêm qua **Chọn thư mục cha** và có quyền ghi) đồng thời cập nhật tên sản phẩm gửi AI và `Result/<Tên folder mới>`, giúp lần quét sau tự nhận diện chính xác thư mục nào đã xử lý và thư mục nào mới. Với các thư mục thêm lẻ hoặc kéo thả (trình duyệt không cấp quyền thư mục cha), tên mới chỉ áp dụng cho `Result` kèm thông báo gợi ý dùng **Chọn thư mục cha**.

Toàn bộ danh sách phải hợp lệ trước khi áp dụng: báo lỗi và **không đổi tên** nếu thiếu/trùng/lạ ID, tên trống, quá dài, có ký tự cấm/tên dành riêng của Windows, dùng công thức, **trùng tên giữa các dòng đổi tên**, hoặc **trùng với thư mục/file khác đang có sẵn bên ngoài `Result`**. Không nhập/xuất hoặc đổi tên khi đang chạy, dừng, quét hoặc cấp quyền. Khi có tên thay đổi, lượt cũ và tên AI đã nhớ được đặt lại; bấm **Bắt đầu xử lý** để chạy theo tên mới. Các file đã lưu trên máy được giữ lại.

Bấm **Đặt tên folder bằng AI** để tra cứu web cho toàn bộ danh sách. Prompt tiếng Việt có thể chỉnh, tự lưu trong trình duyệt và có nút khôi phục mặc định. Kiểm tra tên, số ký tự, nguồn và ghi chú trong bảng. Nếu tên cũ có nhãn “thực tế”, “mới” hoặc AI phát hiện hậu tố model lạ, chọn cách xử lý ở dòng tương ứng. Tên không tra được dùng tên cũ. Sửa thủ công nếu tên đó vượt 40 ký tự hoặc không hợp lệ. **Xuất Excel với tên AI** điền tên đã duyệt vào cột D. **Áp dụng tên folder** cập nhật tên dùng khi tạo `Result` trong phiên hiện tại.

Giao diện gửi tối đa 2 folder mỗi lô và chạy tối đa 2 lô song song. Tên xuất hiện và được lưu vào bản nháp ngay khi từng lô trả kết quả. Nếu máy chủ giới hạn số yêu cầu đồng thời, app chờ lô đang chạy rồi thử lại tuần tự.

Đóng hộp thoại hoặc bấm Esc trong lúc tra cứu sẽ thu gọn và tiếp tục lượt đang chạy. **Tạm dừng gửi lô mới** cho các lô đang chạy hoàn tất. **Tra cứu phần còn lại** tiếp tục từ các folder chưa có kết quả. Bản nháp gần nhất tự lưu theo tài khoản trên trình duyệt, có thể mở lại sau khi tải trang và chọn lại đúng các thư mục. Nếu mất phản hồi, **Kiểm tra yêu cầu đã gửi** dùng lại mã yêu cầu của từng lô để nhận kết quả còn lưu trên máy chủ. **Tra cứu lại tất cả** cần xác nhận trước khi gửi yêu cầu tính phí mới.

Tính năng dùng Edge Function `suggest-image-names` với quyền model và hạn mức AI hiện có, tính mỗi folder là một mục trong hạn mức. Để đưa lên môi trường đang chạy, cập nhật frontend và triển khai lại Edge Function. Chức năng tra cứu web của OpenAI có phí công cụ riêng, ngoài chi phí token trong sổ usage hiện tại.

## Quản lý thông minh theo cửa hàng (Team Store Profiles)

Trang `/tools/watermark/auto` hỗ trợ **Hồ sơ cửa hàng dùng chung cho nhóm** lưu trên Supabase (`public.watermark_stores`, logo lưu tại bucket `watermark-store-logos` và cache cục bộ bằng IndexedDB):

- **Phân quyền kiểu Team:** Chỉ **Admin** đang hoạt động được thêm, chỉnh sửa, xóa cửa hàng và tải lên logo (kiểm tra bằng RLS trên bảng và Storage bucket). Tài khoản **Pro/Enterprise** và Admin thấy danh sách cửa hàng đang hoạt động để chọn chạy. Khi chưa có cửa hàng nào (hoặc khi bật nút **Dùng chế độ thủ công**), trang chạy theo chế độ 1 logo thủ công như trước.
- **Tổ chức thư mục chống trùng:** Ảnh kết quả mặc định lưu tại `<nơi lưu>/Result/<Mã thư mục cửa hàng>/<Tên sản phẩm>/*.jpg` (tên thư mục sản phẩm giống nhau giữa các cửa hàng A, C, D; chỉ khác mã cửa hàng và tên file ảnh bên trong). Từng cửa hàng cũng có thể chọn **Thư mục riêng** trên máy (lưu handle trong IndexedDB). Thư mục `Result/<Tên sản phẩm>` kiểu cũ được giữ nguyên, không bị ghi đè.
- **Tái sử dụng AI & Chống trùng tên file:**
  - Sổ chỉ mục `Result/.zeplao-index.json` lưu vân tay ảnh nguồn (`tên + dung lượng + thời gian sửa`), mô tả AI đã tạo và lịch sử xuất theo từng cửa hàng.
  - Chế độ **Tái sử dụng AI + tiền tố/hậu tố riêng** (mặc định): khi chạy cửa hàng C sau cửa hàng A (kể cả trong cùng 1 lượt chạy nhiều cửa hàng hay sang ngày hôm sau), công cụ tái sử dụng mô tả AI đã có (**0 lượt gọi AI phát sinh**) và tự ghép tiền tố/hậu tố riêng của cửa hàng C (`chc-...` hoặc `...-cha`) để không trùng tên file. Cảnh báo tự động nếu 2 cửa hàng đang chọn có cùng tiền tố/hậu tố.
  - Chế độ **Gọi AI đặt tên mới riêng (SEO độc lập)**: dùng prompt riêng của cửa hàng (nếu có) và tự đính kèm danh sách tên đã dùng ở các cửa hàng khác để AI chọn cách diễn đạt/từ khóa khác.
- **Ma trận tiến độ & Chạy nối tiếp nhiều cửa hàng:**
  - Mỗi sản phẩm hiển thị chip trạng thái riêng theo từng cửa hàng (`Mới`, `Thiếu X/Y`, `✓ Mới lưu`, `✓ Đã duyệt`).
  - Có thể tick chọn **nhiều cửa hàng cùng lúc** (VD: Cửa hàng C và D), bấm **Chỉ chọn phần còn thiếu** và giữ bật **Bỏ qua ảnh đã có sẵn trong cửa hàng** để chỉ xuất ảnh mới/thiếu mà không lặp lại.
- **Kiểm tra sản phẩm mới lưu (Bước 4):**
  - Đọc trực tiếp ảnh đã đóng logo từ ổ đĩa (lazy-load), lọc theo **Vừa lưu lượt này / Chưa duyệt / Lưu hôm nay / Cần kiểm tra / Tất cả** và lọc theo từng cửa hàng.
  - Nhóm theo sản phẩm với tab chuyển nhanh giữa các cửa hàng (`A | C | D`) để đối chiếu logo và tên file, hỗ trợ **Đổi tên file trực tiếp** (cập nhật cả file trên máy và `.zeplao-index.json`), **Xuất / Nhập Excel đổi tên hàng loạt ảnh đã lưu** (hỗ trợ đổi chéo tên A ↔ B không xung đột), **Chạy lại** từng ảnh, **Đánh dấu đã duyệt** và xuất báo cáo đa cửa hàng (Copy / CSV / JSON).
- **Quy trình gửi Agent đặt tên + Nhập Excel (Không dùng API AI):**
  - Ở Bước 2 có thể chuyển **Nguồn đặt tên ảnh** sang **Gửi Agent + Nhập Excel (Không dùng API)** — không cần gọi hay tiêu tốn hạn mức API AI.
  - **Xuất gói gửi Agent (.zip)** tạo sẵn 1 file nén gọn gồm `PROMPT_CHO_AGENT.md` (nhúng sẵn quy tắc đặt tên và danh sách tên đã dùng ở cửa hàng khác), `danh-sach-dat-ten.xlsx`, `manifest.json` và thư mục `anh-xem-truoc/` (ảnh thu nhỏ ≤ 512 px không dính logo). Hoặc dùng **Chỉ xuất Excel (.xlsx)** / **Sao chép Prompt gửi Agent**.
  - Khi chọn nhiều cửa hàng, hỗ trợ cả **1 cột tên chung** (tự gắn tiền tố/hậu tố từng cửa hàng) lẫn **Tách cột riêng theo từng cửa hàng** (`Tên mới [<Mã cửa hàng>]`) để Agent đặt tên SEO khác nhau cho từng gian hàng trong cùng 1 file Excel.
  - **Nhập kết quả linh hoạt:** nhận file `.xlsx`/`.xls`/`.csv` hoặc **Dán bảng trực tiếp từ chat Agent** (Markdown table, TSV, `ID: tên`), khớp bền vững qua nhiều phiên nhờ cột `Vân tay nguồn`, xem trước tên xuất theo từng cửa hàng và bấm **Bắt đầu xử lý** để đóng logo hoàn toàn trên máy.

### Áp dụng database

Chạy toàn bộ [`supabase/migrations/20261130160000_watermark_stores.sql`](../supabase/migrations/20261130160000_watermark_stores.sql) trong Supabase SQL Editor trước khi dùng quản lý cửa hàng trên môi trường chạy thật. Migration có transaction và chạy lại được. Nếu chưa chạy migration, trang hiển thị thông báo rõ và vẫn chạy bình thường ở chế độ thủ công.

## Quy tắc

- Chỉ đọc ảnh JPG/PNG/WebP nằm trực tiếp trong thư mục sản phẩm; kiểm tra chữ ký file khi quét và giải mã khi xử lý. Thư mục con, ảnh ở gốc thư mục cha và mọi thư mục `Named`/`Result` (không phân biệt hoa/thường) bị bỏ qua để tránh xử lý lại kết quả.
- Ảnh nguồn và các file `Named` cũ được giữ nguyên. Chỉ tạo `Result/<Tên thư mục sản phẩm>` khi lưu ảnh đầu tiên, dùng lại các thư mục đã có kể cả khác hoa/thường. Nếu file chiếm tên `Result` hoặc tên thư mục sản phẩm trong đó, tạm dừng với thông báo rõ. Hai thư mục nguồn cùng tên có nơi lưu riêng (`Tên`, `Tên (2)`…); tên thư mục sản phẩm có sẵn trong danh sách được ưu tiên trước hậu tố. Báo cáo CSV/JSON và chi tiết sản phẩm chỉ đúng đường dẫn kết quả.
- Tên file: `slug-ten-san-pham-mo-ta.jpg`. Trùng (kể cả với file đã có, khác hoa/thường) → `-2`, `-3`… theo thứ tự ảnh nguồn; kiểm tra lại ngay trước khi tạo file, không bao giờ ghi lên file có sẵn. Ảnh AI không nhận diện rõ → `slug-ten-san-pham-001.jpg`, gắn **Cần kiểm tra**, vẫn lưu.
- 800 × 600: chèn logo trên ảnh gốc rồi letterbox nền trắng (logo không nằm trên lề trắng). Kích thước gốc: không thu nhỏ (bỏ giới hạn 4096 px chỉ cho chế độ này, cả worker lẫn fallback), đúng hướng EXIF; ảnh vượt khả năng canvas của máy báo lỗi và gợi ý dùng 800 × 600. Ảnh xuất luôn là JPEG, nền trắng cho ảnh trong suốt.
- Hàng đợi: tối đa **2 sản phẩm chạy song song**, mỗi sản phẩm xử lý tuần tự các lô ≤ 6 ảnh/request. Mỗi request chỉ chứa ảnh của một sản phẩm; tổng cộng tối đa 2 request AI đang chạy. Khi một sản phẩm xong hoặc bị chặn riêng, luồng trống nhận sản phẩm tiếp theo. Tên file và hậu tố vẫn theo thứ tự nguồn trong từng thư mục. Giao diện hiển thị riêng các sản phẩm đang chạy. Không có giới hạn 60 ảnh/lượt như hộp thoại thủ công, và người dùng của trang (admin, Pro trở lên) được server miễn cửa sổ tần suất 40 request / 150 ảnh mỗi 10 phút. Giới hạn đồng thời, quota ngày/tháng (khi admin bật) và công tắc dừng AI vẫn áp dụng; trang tạm dừng nếu server trả `rate_limited` hoặc `too_many_concurrent`.
- AI nhận bản thu nhỏ ≤ 512 px **của ảnh gốc chưa có logo**. Kết quả ghép theo ID, không theo thứ tự.

## Lỗi, dừng, thử lại

| Tình huống | Hành vi |
| --- | --- |
| Ảnh hỏng / không giải mã được | Lỗi riêng ảnh đó, không gửi AI |
| AI thiếu/trùng/lạ ID | Chỉ ảnh không có tên hợp lệ bị lỗi |
| Hết phiên, mất quyền model, quota, AI tạm dừng, mạng/timeout (sau lần gửi lại có sẵn của service), rate limit | Tạm dừng hàng đợi, ảnh chưa xử lý ở trạng thái chờ (không tính lỗi). Rate limit có `retryAfterSeconds` → nút Tiếp tục khóa tới khi hết thời gian chờ |
| Lỗi AI khác | Lỗi các ảnh của lô; 3 lô lỗi liên tiếp → tạm dừng |
| Mất quyền ghi / thư mục bị xóa, ổ đĩa ngắt | Chặn riêng sản phẩm đó (nút **Cấp quyền** / **Quét lại**), sản phẩm khác tiếp tục |
| Mất quyền hoặc không truy cập được nơi lưu Result | Tạm dừng toàn bộ, cấp lại quyền lưu hoặc kết nối lại ổ đĩa rồi tiếp tục; giữ tên AI đã có |
| Ổ đĩa đầy | Tạm dừng cả lượt |
| Ảnh nguồn đổi sau khi quét | Lỗi “nguồn đã thay đổi”, bỏ tên AI cũ, cần **Quét lại** |
| Dừng | Không xếp ảnh mới, hủy mọi request đang chạy; chờ tất cả luồng và file đang ghi hoàn tất trước khi cho tiếp tục; phản hồi đến muộn bị bỏ |
| Thử lại lỗi ghi | Dùng lại tên AI và tên file đã giữ chỗ, render lại từ ảnh gốc (không đóng logo hai lần), không gọi AI lại |

Tiếp tục/thử lại dùng cấu hình chụp lúc bấm Bắt đầu. **Bắt đầu lượt mới** xử lý lại mọi ảnh đã chọn với cấu hình hiện tại; bản mới có hậu tố. Tiếp tục chỉ trong phiên đang mở: tải lại trang phải chọn lại thư mục.

Khi một luồng gặp lỗi phải tạm dừng toàn cục, không xếp lô mới ở bất kỳ luồng nào. Request của luồng khác đã gửi được chờ hoàn tất; tên AI trả thành công được giữ lại trong phiên để dùng khi tiếp tục, chưa lưu thêm ảnh. Nếu nhiều request cùng trả lỗi, giữ nguyên nguyên nhân tạm dừng đầu tiên và áp dụng thời gian chờ dài nhất. Thống kê lượt chạy chỉ được chốt sau khi mọi luồng đã kết thúc.

## Giới hạn nền tảng

- Cần Chrome/Edge desktop có File System Access API, chạy qua HTTPS hoặc localhost. Trình duyệt khác thấy thông báo và không chạy được; **không có** phương án ZIP thay thế ở bản này.
- **Cấp quyền toàn bộ** khởi tạo yêu cầu cho các thư mục còn thiếu trong một lần bấm trên trang. Thông báo xác nhận của trình duyệt vẫn có thể xuất hiện riêng cho từng thư mục; đây là [giới hạn của File System Access API](https://github.com/WICG/file-system-access/issues/349). Từ chối hoặc lỗi một yêu cầu không chặn việc cập nhật quyền của thư mục khác; các thư mục chưa có quyền vẫn chặn xử lý đến khi được cấp hoặc bỏ chọn.
- File System Access không khóa thư mục với ứng dụng khác: không chỉnh `Result` bằng ứng dụng khác khi đang chạy. Trình duyệt không cho truy cập thư mục cha từ handle sản phẩm được kéo thả/chọn riêng, nên cần chọn nơi chứa `Result` một lần.
- Hủy request trên trình duyệt không bảo đảm hủy chi phí của request đã tới server.

## Thống kê

`sourcePage: 'watermark/auto'` cho mọi sự kiện (xem [usage-logging.md](usage-logging.md)). Mỗi lần Bắt đầu / Tiếp tục / Thử lại: `image.create` (ảnh render lần đầu; ghi lại file không tính lại), `image.download` với `downloadMethod: 'direct'`, `imageSize`, `delivery: 'file_written'` (chỉ sau `close()` thành công), và `ai.naming.apply` cho ảnh đã lưu bằng tên AI. Bộ đếm `watermark_image_counts` cũng dùng `source_page = 'watermark/auto'`. Không gửi tên file, tên sản phẩm, đường dẫn hay prompt.

## Mã nguồn và kiểm thử

- Trang `src/pages/WatermarkAuto.jsx`; giao diện `src/components/watermark/auto/`; hàng đợi `src/hooks/useWatermarkAutoProcessor.js` (`createAutoRunner`, không phụ thuộc React); thư mục `src/utils/productFolderAccess.js`; đặt tên/báo cáo `src/utils/watermarkAutoNaming.js`; CSS `src/styles/WatermarkAuto.css`.
- `npm run test:watermark-auto`: quét/ghi thư mục trên handle giả lập, hàng đợi với AI giả lập (đảo thứ tự, thiếu ID, dừng, rate limit, mất quyền, đầy đĩa…), renderer kích thước gốc/letterbox ở worker và fallback, UI trang thật trong jsdom.
- Đã kiểm tra trên Chrome headless thật: ghi file thật qua handle OPFS (thay hộp thoại chọn thư mục), worker và fallback, EXIF, 6000 × 4000, ảnh trong suốt, 390 px sáng/tối. Endpoint AI được giả lập; **chưa** thử với hộp thoại chọn thư mục trên ổ đĩa thật và chưa gọi AI thật.
