# Trang "Múa" — Sân khấu Mô phỏng Đa AI Agent (`/tools/mua`)

> Tài liệu đặc tả kỹ thuật dành cho AI Agent triển khai tính năng trang **"Múa"** — sân khấu mô phỏng đa AI Agent làm việc trực quan ngay trên trình duyệt với 1–20 con trỏ chuột và 4 theme thao tác. Mọi đường dẫn tệp, biến CSS, cấu trúc route và ràng buộc kiểm thử trong tài liệu này đã được đối chiếu trực tiếp với mã nguồn repository `SocicalProject` (`ZepLao Tools Suite`).

## Bối cảnh & Yêu cầu tổng thể

- **Mục tiêu**:
  - **Trải nghiệm cốt lõi**: Sân khấu mô phỏng đa AI Agent làm việc — nhiều con trỏ chuột có màu riêng, nhãn tên vai trò Agent, bong bóng hành động ngắn, hiệu ứng sóng click và vệt di chuyển mượt **60fps**, trực tiếp thao tác (click, gõ chữ, kéo thả, duyệt, đổi màu, nhảy số) trên 4 màn hình ứng dụng giả lập.
  - **4 Theme thao tác bắt buộc**:
    1. `dev` — **Dev Studio / AI Coder**: trình soạn code, tô sáng diff, terminal chạy build/test/deploy, tick PR checks.
    2. `design` — **Design Canvas (Figma-style)**: artboard lưới chấm, hình khối kéo/di chuyển mượt, bảng màu swatch, layer, ghim bình luận (`Comment Pin`).
    3. `kanban` — **Kanban & Ops Dashboard**: 3 thẻ KPI + biểu đồ cột mini nhảy số live, bảng 3 cột (`Cần làm` → `Đang xử lý` → `Hoàn thành`) với 9 thẻ task kỹ thuật.
    4. `office` — **Office / Báo giá & Bảng tính**: bảng tính báo giá kiểu Excel với thanh công thức `fx`, ô dữ liệu, tick duyệt dòng, tự động tính lại thành tiền + VAT 10% + tổng cộng theo định dạng `vi-VN`.
  - **Số lượng con trỏ**: **1 đến 20** (mặc định **5**), chọn nhanh qua presets `1 / 3 / 5 / 10 / 20` và thanh trượt `1..20`.
  - **Điều khiển & tương tác**:
    - **Play / Pause** (phím `Space`), chỉnh **Tốc độ** (`0.5x / 1x / 2x / 3x`, mặc định `1x`), **Reset** sân khấu, công tắc bật/tắt **Nhãn & Bong bóng** và **Vệt di chuyển**.
    - **Tương tác Ping ("Ra lệnh")**: người dùng click vào bất kỳ vị trí nào trên sân khấu sẽ phát sóng Ping và lập tức điều động 1–2 Agent gần nhất lao tới xử lý đúng điểm click (hoặc phần tử mục tiêu gần nhất dưới điểm click).
    - **Chế độ Toàn màn hình / Zen Mode**: phím `F` để bật/tắt, `Esc` để thoát; bung sân khấu phủ toàn màn hình (`position: fixed; inset: 0; z-index: 1200`), đồng bộ Fullscreen API an toàn kèm fallback, có thanh điều khiển mini gọn ở cạnh dưới.
    - **Live Action Feed**: bảng nhật ký hoạt động real-time (tối đa **40 mục** gần nhất), có thể ẩn/hiện và xóa nhanh.
    - **Auto-Showcase**: công tắc tự xoay vòng lần lượt qua cả 4 theme mỗi **35 giây** (kèm thanh tiến trình đếm ngược, tự tạm dừng khi người dùng bấm Pause).
  - **Đường dẫn, quyền truy cập & khởi tạo**:
    - Route công khai **`/tools/mua`** (KHÔNG bọc `ProtectedRoute`), kèm redirect **`/mua` → `/tools/mua`** bằng `<ToolRedirect to="/tools/mua" />`.
    - Đặt thẻ công cụ trong danh mục **`/tools`** (`src/pages/Tools/toolCatalog.js` và `src/pages/Tools/ToolsPage.jsx`).
    - Luôn khởi tạo mặc định mỗi lần vào trang (**5 con trỏ**, theme **Dev Studio**, tốc độ **1x**, **KHÔNG đọc/ghi `localStorage`**).
    - **Không** làm âm thanh ASMR / Web Audio API.
- **Ngoài phạm vi (KHÔNG sửa)**:
  - **Không** gắn link lên `src/components/Header.jsx` và **không** gắn lên `HomePage` trong `src/App.jsx` (chỉ đặt trong danh mục `/tools`).
  - **Không** dùng Supabase, migration DB, backend API hay `localStorage`.
  - **Không** thay đổi hành vi của các công cụ hiện có (`Clear Video`, `Watermark`, `Chuyển đổi file`).

### Hiện trạng repository đã xác minh

- **Stack & Design System**:
  - React `19.2.4`, Vite `8.0.1`, `react-router-dom` `7.13.1`, `react-helmet-async` `3.0.0`, `react-icons` `5.7.0` (đang dùng bộ `react-icons/fi`), CSS Modules kết hợp biến toàn cục Genesis Design System (`src/styles/App.css`, `genesis-DESIGN.md`).
  - Hỗ trợ Light Mode và Dark Mode qua `[data-theme='dark']` với các biến màu chuẩn: `--color-bg`, `--color-bg-alt`, `--color-surface`, `--color-text`, `--color-text-secondary`, `--color-border`, `--color-primary`, `--color-primary-hover`, `--color-primary-text`, `--color-primary-soft`, `--color-primary-border`, `--color-on-primary`, `--color-chip`, `--color-chip-text`, `--color-success`, `--color-warning`, `--color-error`, `--font-display`, `--font-body`, `--font-mono`.
- **Routing (`src/App.jsx`)**:
  - Các trang tool được nạp bằng `lazy(() => import(...))`.
  - Các tool công khai (`/tools`, `/tools/clear-video`, `/tools/chuyen-doi-file`) khai báo trực tiếp trong `<Routes>`, không bọc `ProtectedRoute`.
  - Các đường dẫn cũ/rút gọn dùng `<ToolRedirect to="/tools/..." />` (ví dụ `/watermark` → `/tools/watermark`, `/chuyen-doi-file` → `/tools/chuyen-doi-file`).
- **Danh mục công cụ (`src/pages/Tools/toolCatalog.js` & `src/pages/Tools/ToolsPage.jsx`)**:
  - `TOOL_CATALOG` hiện có **3 mục**: `clear-video`, `watermark`, `chuyen-doi-file`.
  - Hàm `filterTools(tools, query, category)` chuẩn hóa dấu tiếng Việt và `đ` → `d`, lọc theo `category` và chuỗi `${tool.name} ${tool.description} ${tool.keywords}`.
  - `ToolsPage.jsx` ánh xạ `tool.icon` qua `TOOL_ICONS = { image: FiImage, video: FiVideo, file: FiFileText }`.
- **Test suite hiện có bị ảnh hưởng (bắt buộc cập nhật đồng bộ)**:
  - `tests/toolsUI.test.mjs` dòng 70 đang khóa cứng:
    ```js
    assert.equal(document.querySelectorAll('a[aria-label^="Mở "]').length, 3);
    ```
    Phải cập nhật lên **`4`** và bổ sung kiểm tra `a[href="/tools/mua"]` cùng tìm kiếm từ khóa `'mua'`.
  - `tests/clearVideo.test.mjs` dòng 110–118 kiểm tra `filterTools` theo các từ khóa (`clear VIDEO`, `ĐỌN`, `dong dau`, `thu muc`, `chuyen doi`, `pdf`). Khi đặt `keywords` cho mục `mua`, **không** dùng các từ khóa trùng lặp (đặc biệt tránh `pdf`, `video`, `thu muc`, `dong dau`, `don`).
  - `tests/toolRoutesTransform.mjs` đang stub các trang lazy (`Watermark`, `WatermarkAuto`, `FileConvertPage`, `AuthPage`) để test điều hướng trong `tests/toolRoutesUI.test.mjs` — cần thêm stub `/src/pages/Mua/MuaPage.jsx` và bổ sung test cho `/mua` và `/tools/mua`.

---

## 1. Kiến trúc hiệu năng 60fps & Động cơ mô phỏng (`src/utils/muaEngine.js`)

### 1.1. Mô hình tách 2 lớp

```mermaid
flowchart LR
  subgraph Motion["Lớp rAF Motion Loop (Zero React re-render mỗi frame)"]
    RAF["requestAnimationFrame"] --> DT["Clamp deltaTime <= 64ms"]
    DT --> Bezier["easeInOutCubic + cubicBezierPoint"]
    Bezier --> DOM["Cập nhật transform: translate3d(x, y, 0) qua ref"]
    Bezier --> Canvas["Vẽ trail mờ dần trên <canvas> (DPR-aware)"]
  end

  subgraph Discrete["Lớp React State (chỉ cập nhật theo sự kiện rời rạc)"]
    Arrive["Agent chạm mục tiêu / User Ping"] --> Action["muaEngine.applyAgentAction()"]
    Action --> Theme["Cập nhật UI Theme (Code/Canvas/Kanban/Sheet)"]
    Action --> Feed["Ghi Live Action Feed (tối đa 40 mục)"]
    Action --> Ripple["Bắn Click Ripple / Ping Ripple"]
  end

  DOM -->|"Đọc rect từ [data-mua-target]"| Arrive
```

- **Lớp chuyển động `requestAnimationFrame`**:
  - Không lưu tọa độ `x, y` của con trỏ trong React state.
  - Cập nhật trực tiếp `element.style.transform = \`translate3d(\${x}px, \${y}px, 0)\`` thông qua map ref của từng con trỏ.
  - Vẽ vệt di chuyển (trail) mờ dần theo màu từng Agent trên một thẻ `<canvas>` phủ bên dưới lớp con trỏ (tự đồng bộ kích thước theo `ResizeObserver` và `window.devicePixelRatio`). Khi tắt `showTrails`, xóa sạch `<canvas>` và bỏ qua vòng vẽ vệt.
  - Clamp `deltaTime` (ví dụ `Math.min(rawDt, 64)`) khi người dùng chuyển tab rồi quay lại để con trỏ không nhảy cóc đột ngột.
  - Tôn trọng `prefers-reduced-motion: reduce`: giảm bớt hiệu ứng rung/sóng phụ hoặc thu ngắn độ dài vệt khi người dùng bật chế độ giảm chuyển động.
- **Lớp cập nhật sự kiện rời rạc**:
  - Chỉ gọi `setState` khi Agent chạm mục tiêu, đổi vai trò/số lượng, bắn sóng click/ping, hoặc ghi dòng mới vào `Live Action Feed`.
- **Định vị mục tiêu bằng DOM thật (`data-mua-target`)**:
  - Mọi phần tử tương tác trong 4 giao diện giả lập đều gắn thuộc tính `data-mua-target="<id>"`.
  - Khi Agent cần chọn mục tiêu mới, engine quét `[data-mua-target]` trong container sân khấu và đo tọa độ tâm (kèm offset ngẫu nhiên nhẹ trong biên phần tử) qua `getBoundingClientRect()` trừ tọa độ container. Nhờ đó con trỏ luôn đáp chính xác ở mọi viewport (Desktop, Tablet, hay Zen Fullscreen).
  - Quản lý `reservedCounts` (số Agent đang nhắm tới từng `targetId`) để ưu tiên phân bổ con trỏ đều khắp sân khấu, tránh dồn cục (ngoại trừ khi người dùng chủ động **Ping**).

### 1.2. Đặc tả exports của `src/utils/muaEngine.js`

#### Hằng số cấu hình
- `MUA_MIN_CURSORS = 1`
- `MUA_MAX_CURSORS = 20`
- `MUA_DEFAULT_CURSORS = 5`
- `MUA_CURSOR_PRESETS = [1, 3, 5, 10, 20]`
- `MUA_SPEED_OPTIONS = [0.5, 1, 2, 3]`
- `MUA_DEFAULT_SPEED = 1`
- `MUA_AUTO_SHOWCASE_MS = 35000`
- `MUA_MAX_FEED_ITEMS = 40`
- `MUA_CURSOR_COLORS`: mảng đúng **20 màu hex** tương phản cao (hiển thị rõ trên cả nền sáng và nền tối), dùng để cấp màu duy nhất cho từng con trỏ từ 1 đến 20.
- `MUA_THEMES`: mảng 4 object metadata theo thứ tự: `dev`, `design`, `kanban`, `office`. Mỗi phần tử gồm:
  - `id`: `'dev' | 'design' | 'kanban' | 'office'`
  - `name`: tên đầy đủ (vd. `'Dev Studio'`, `'Design Canvas'`, `'Kanban & Ops'`, `'Báo giá & Bảng tính'`)
  - `shortName`: nhãn gọn cho thanh điều khiển / Zen bar
  - `subtitle`: mô tả 1 dòng ngắn
  - `accent`: màu nhấn đại diện của theme
  - `badge`: nhãn nhỏ (vd. `'AI Coder'`, `'Figma-style'`, `'Ops Flow'`, `'Spreadsheet'`)
  - `cursorRoles`: mảng vai trò Agent tiếng Việt đặc trưng cho từng theme (đủ phong phú cho đến 20 Agent, vd. `dev`: `['Architect', 'Coder', 'Reviewer', 'QA Bot', 'DevOps', ...]`).

#### Hàm thuần (pure functions, dễ unit-test)
1. `clampCursorCount(value)`
   - Ép kiểu số, làm tròn, trả về số nguyên trong `[MUA_MIN_CURSORS, MUA_MAX_CURSORS]` (`1..20`). Giá trị `NaN`/không hợp lệ trả về `MUA_DEFAULT_CURSORS`.
2. `createInitialThemeState(themeId)`
   - Trả về state khởi tạo phong phú, dữ liệu tiếng Việt chuẩn cho từng theme:
     - `dev`: `{ activeFileIndex, files, codeLines, diffLines, activeLineByAgent, prChecks, terminalLogs, testRuns, deployCount }`
     - `design`: `{ activeToolIndex, selectedSwatchIndex, shapes, layers, comments, activeShapeByAgent, exportCount }`
     - `kanban`: `{ cards, kpi, chartBars, syncCount, activeCardByAgent }` (9 thẻ chia đều hoặc hợp lý qua 3 cột `'todo' | 'doing' | 'done'`, mã `OPS-101..OPS-109`).
     - `office`: `{ rows, activeCell, activeCellByAgent, recalcCount, exportCount }` (8 dòng sản phẩm/thiết bị gồm `id`, `code`, `name`, `unit`, `qty`, `unitPrice`, `approved`).
   - Có helper thuần `computeOfficeTotals(rows)` trả về `{ subtotal, vat, grandTotal, approvedCount }` (VAT = 10% làm tròn số nguyên).
3. `createAgents(count, themeId, existingAgents = [])`
   - Đảm bảo số lượng `clampCursorCount(count)`.
   - Khi **tăng/giảm** số lượng, **giữ nguyên** trạng thái của các Agent hiện có (`id`, `color`, vị trí, mục tiêu nếu hợp lệ), chỉ thêm mới hoặc cắt bớt ở cuối.
   - Khi **đổi `themeId`**, cập nhật lại `role` theo `cursorRoles` của theme mới nhưng vẫn giữ màu sắc và danh tính con trỏ mượt mà.
4. `easeInOutCubic(t)`
   - Clamp `t` vào `[0, 1]`; trả về `0` khi `t = 0`, `1` khi `t = 1`, `0.5` khi `t = 0.5`.
5. `cubicBezierPoint(p0, p1, p2, p3, t)`
   - Tính điểm `{ x, y }` trên đường cong Bézier bậc 3 tại tham số `t` trong `[0, 1]`.
6. `pickNextTarget(agent, targetIds, reservedCounts = {}, rng = Math.random)`
   - Bỏ qua target hiện tại nếu có nhiều hơn 1 lựa chọn.
   - Ưu tiên các target có `reservedCounts[id]` thấp nhất để phân bổ đều; chọn ngẫu nhiên trong nhóm ít bận nhất bằng `rng`.
   - Trả về `null` nếu `targetIds` rỗng.
7. `applyAgentAction(themeId, state, agent, targetId, rng = Math.random)`
   - Không mutate state cũ (trả object mới).
   - Xử lý đầy đủ các loại `targetId` của cả 4 theme và trả về:
     ```js
     {
       nextState,
       statusText, // chuỗi ngắn cho bong bóng trạng thái trên con trỏ
       logText,    // mô tả đầy đủ 1 dòng cho Live Action Feed
       effect,     // tùy chọn: { type: 'pulse' | 'success' | 'ping', tone }
     }
     ```
   - Với `themeId === 'office'`, mọi chỉnh sửa `qty` / `unitPrice` giữ giá trị dương hợp lý và cho phép tính lại `subtotal`, `vat` (10%), `grandTotal` tức thì.
8. `dispatchPingAgents(agents, pingPos, targetId, maxCount = 2)`
   - Tính khoảng cách Euclid từ từng Agent tới `pingPos = { x, y }`.
   - Chọn tối đa `maxCount` (mặc định `2`, nhưng không vượt quá `agents.length`) Agent ở gần nhất, gán đích mới là `pingPos` / `targetId`, đánh dấu cờ `isPinged: true` để UI/motion ưu tiên tăng tốc lao tới điểm Ping.
   - Trả về `{ dispatchedIds, nextTargetById }` (không mutate mảng gốc).

---

## 2. Đặc tả 4 Theme Thao Tác (`src/pages/Mua/themes/`)

Mỗi component theme nhận props thống nhất:
`{ state, agentsById, onTargetHint }` (hoặc props tối giản tương đương để dễ render/test), và đảm bảo mọi vùng tương tác có `data-mua-target`.

### 2.1. `DevStudioStage.jsx` (`dev` — Dev Studio / AI Coder)
- Giao diện IDE chuẩn studio: thanh tiêu đề cửa sổ, badge nhánh `feat/agent-swarm`, sidebar cây thư mục **5 file** (`swarmEngine.ts`, `AgentCursor.tsx`, `useTelemetry.ts`, `deploy.yml`, `swarm.spec.ts`).
- Code Editor hiển thị số dòng, syntax highlight đơn giản (bằng token class CSS, không kéo thư viện highlight nặng), đánh dấu diff (`+` / `~`) và viền/nền sáng màu theo Agent đang sửa từng dòng.
- Khung **PR Checks** (3 mục tick trạng thái đạt/đang kiểm tra).
- **Terminal** ở dưới hiển thị log build/test/deploy thời gian thực (giới hạn số dòng hợp lý để không tràn chiều cao).
- Các nút hành động: `Chạy Test`, `Format`, `Deploy`, `Xóa log`.
- **Danh sách `data-mua-target` bắt buộc**:
  - `dev-file-0` .. `dev-file-4`
  - `dev-code-0` .. `dev-code-7`
  - `dev-btn-run`, `dev-btn-format`, `dev-btn-deploy`
  - `dev-pr-0` .. `dev-pr-2`
  - `dev-term-clear`

### 2.2. `DesignCanvasStage.jsx` (`design` — Design Canvas, Figma-style)
- Thanh công cụ phía trên: 4 công cụ chọn (`Select`, `Frame`, `Text`, `Comment`) và 2 nút (`Căn lề`, `Xuất PNG`).
- Sidebar **Layers** bên trái liệt kê 6 khối tương ứng trên artboard.
- **Artboard** nền lưới chấm ở giữa chứa **6 khối UI** đặt theo tọa độ `%`, có CSS transition mượt khi Agent kéo/dịch chuyển hoặc đổi kích thước/màu.
- Khi Agent chọn 1 khối: hiển thị khung bounding-box màu của Agent kèm tag tên nhỏ ở góc.
- Bảng **Inspector** bên phải có **6 swatch màu** để Agent đổi màu khối đang chọn.
- Ghim bình luận (`Comment Pin`) tự xuất hiện và luân phiên cập nhật nội dung ngắn trên artboard.
- **Danh sách `data-mua-target` bắt buộc**:
  - `design-shape-0` .. `design-shape-5`
  - `design-swatch-0` .. `design-swatch-5`
  - `design-tool-0` .. `design-tool-3`
  - `design-layer-0` .. `design-layer-5`
  - `design-btn-align`, `design-btn-export`

### 2.3. `KanbanOpsStage.jsx` (`kanban` — Kanban & Ops Dashboard)
- Thanh **KPI** trên cùng gồm **3 thẻ chỉ số** (`Tác vụ xong`, `Đang xử lý`, `SLA hệ thống`) kèm **biểu đồ cột mini** nhảy chiều cao theo thời gian thực khi công việc thay đổi trạng thái.
- Bảng Kanban **3 cột**: `Cần làm` (`todo`), `Đang xử lý` (`doing`), `Hoàn thành` (`done`).
- **9 thẻ task** kỹ thuật/vận hành (`OPS-101` .. `OPS-109`), mỗi thẻ hiển thị mã ticket, tiêu đề ngắn tiếng Việt, nhãn mức ưu tiên và dấu tick duyệt.
- Nút thao tác nhanh: `Phân loại nhanh` và `Đồng bộ`.
- Khi Agent tác động, thẻ dịch chuyển cột hoặc bật trạng thái duyệt với highlight viền theo màu Agent.
- **Danh sách `data-mua-target` bắt buộc**:
  - `kanban-card-0` .. `kanban-card-8`
  - `kanban-col-todo`, `kanban-col-doing`, `kanban-col-done`
  - `kanban-btn-triage`, `kanban-btn-sync`
  - `kanban-kpi-0` .. `kanban-kpi-2`

### 2.4. `OfficeQuotationStage.jsx` (`office` — Office / Báo giá & Bảng tính)
- Thanh công cụ bảng tính: `Tính lại`, `Duyệt dòng`, `Xuất PDF` (mô phỏng thông báo trong stage, không sinh file thật).
- Thanh công thức **`fx`** cập nhật trực tiếp địa chỉ ô và biểu thức đang chọn (vd. `D4 → =D4*E4`).
- Bảng **8 dòng** sản phẩm/thiết bị thực tế gồm các cột: `Mã hàng`, `Tên hàng`, `ĐVT`, `SL`, `Đơn giá`, `Thành tiền`, `Duyệt`.
- Ô đang có Agent chỉnh sửa hiện viền chọn theo màu của Agent đó kèm tag tên nhỏ gọn.
- Khu vực tổng hợp phía dưới hiển thị **Tạm tính**, **VAT (10%)**, và **Tổng cộng** định dạng `vi-VN`, tự cập nhật tức thì mỗi khi `qty` hoặc `unitPrice` thay đổi.
- **Danh sách `data-mua-target` bắt buộc**:
  - `office-cell-0-qty` .. `office-cell-7-qty`
  - `office-cell-0-price` .. `office-cell-7-price`
  - `office-check-0` .. `office-check-7`
  - `office-btn-recalc`, `office-btn-approve-all`, `office-btn-export`

---

## 3. Sân khấu Chính, Lớp Con trỏ & Điều khiển (`src/pages/Mua/`)

### 3.1. `src/pages/Mua/AgentStageOverlay.jsx`
- `<canvas>` vẽ vệt di chuyển (trail) theo từng màu Agent khi bật `showTrails` (bật `pointer-events: none`).
- Lớp hiệu ứng **Click Ripple** (tự mờ sau ~550ms) và **User Ping Ripple** (vòng sóng đôi nổi bật kèm nhãn `Ping!`).
- Lớp **Agent Cursors** (`1..20`):
  - Mỗi con trỏ gắn `ref` để `MuaPage` cập nhật trực tiếp `transform: translate3d(x, y, 0)` trong vòng `rAF`.
  - Chứa mũi tên SVG sắc nét có viền trắng/tương phản nhẹ để nổi trên mọi nền.
  - Khi `showLabels = true`: hiển thị pill tên vai trò Agent (theo màu Agent) và bong bóng hành động ngắn khi Agent vừa thực hiện thao tác.
  - Dùng thuộc tính kiểm thử rõ ràng (vd. `data-mua-cursor={agent.id}`) để dễ xác minh số lượng con trỏ trong UI test.

### 3.2. `src/pages/Mua/MuaPage.jsx`
- **Metadata & Back link**:
  - `<Helmet>` đặt tiêu đề `Múa - ZepLao Tools Suite` và meta description phù hợp.
  - Link `<Link to="/tools">` với nhãn `← Tất cả Tools`.
- **Trạng thái khởi tạo mặc định (KHÔNG dùng `localStorage`)**:
  - `themeId = 'dev'`
  - `cursorCount = MUA_DEFAULT_CURSORS` (`5`)
  - `speed = MUA_DEFAULT_SPEED` (`1`)
  - `isPlaying = true`
  - `showLabels = true`
  - `showTrails = true`
  - `showFeed = true`
  - `autoShowcase = false`
  - `isZen = false`
  - `feed = []` (tối đa `40` dòng mới nhất ở đầu hoặc cuối, nhất quán thứ tự)
- **Thanh điều khiển gọn theo Genesis Design System**:
  - Hàng 1: 4 nút chọn **Theme thao tác** (`Dev Studio`, `Design Canvas`, `Kanban & Ops`, `Báo giá & Bảng tính`) + nút **Auto-Showcase** kèm thanh tiến trình đếm ngược `35s` khi bật.
  - Hàng 2:
    - Bộ chọn **Số lượng con trỏ**: các nút preset `1 / 3 / 5 / 10 / 20` + `<input type="range" min={1} max={20} ... />` kèm hiển thị số hiện tại.
    - Bộ điều khiển **Nhịp điệu & Hiển thị**: nút `Tạm dừng / Tiếp tục`, nhóm tốc độ `0.5x / 1x / 2x / 3x`, nút `Reset`, công tắc `Nhãn`, `Vệt`, `Nhật ký`, và nút `Toàn màn hình`.
- **Tương tác Ping ("Ra lệnh")**:
  - Khi người dùng click lên vùng sân khấu (không trúng thanh điều khiển), tính tọa độ `{ x, y }` tương đối theo container sân khấu, tìm `data-mua-target` dưới hoặc gần điểm click nhất, tạo hiệu ứng `User Ping Ripple`, gọi `dispatchPingAgents(agents, pingPos, targetId, 2)`, và ghi ngay 1 dòng vào `Live Action Feed` (vd. `Người dùng Ping — đã điều động 2 Agent tới ...`).
- **Phím tắt an toàn** (bỏ qua nếu `event.target` là `input`, `textarea`, `select` hoặc `isContentEditable`):
  - `Space`: bật/tắt Play/Pause (`preventDefault()`).
  - `F`: bật/tắt Zen Mode.
  - `Escape`: thoát Zen Mode (và thoát Fullscreen nếu đang active).
  - `1`, `2`, `3`, `4`: chuyển nhanh lần lượt sang `dev`, `design`, `kanban`, `office`.
- **Chế độ Zen / Fullscreen Mode**:
  - Container sân khấu phủ kín viewport bằng CSS (`position: fixed; inset: 0; z-index: 1200`).
  - Thử gọi `requestFullscreen()` / `exitFullscreen()` trong khối `try/catch` an toàn — **luôn** hoạt động ổn định qua CSS ngay cả khi trình duyệt chặn Fullscreen API (hoặc trong jsdom).
  - Khi `isZen = true`, hiển thị thanh điều khiển mini dạng kính mờ nổi gọn ở cạnh dưới: chuyển nhanh 4 theme, nút `-` / `+` số con trỏ, Play/Pause, và nút `Thoát (Esc)`.
  - Đồng bộ sự kiện `fullscreenchange` để nếu người dùng thoát Fullscreen bằng phím của trình duyệt thì `isZen` cũng cập nhật hợp lý.
- **Live Action Feed**:
  - Bảng nhật ký hoạt động real-time hiển thị tối đa **40 mục** gần nhất (mỗi mục có thời gian, chấm màu Agent, tên vai trò, nội dung hành động).
  - Có nút thu gọn/ẩn (`showFeed`) và nút `Xóa log`.

### 3.3. `src/pages/Mua/Mua.module.css`
- Tuân thủ biến màu/font/border/radius từ `src/styles/App.css` và `genesis-DESIGN.md` — không hardcode màu nền/chữ khiến hỏng Dark Mode.
- Đảm bảo tương phản rõ ở cả **Light Mode** và **Dark Mode** (kể cả trên các cửa sổ theme giả lập).
- Responsive gọn gàng trên Desktop (`>= 1100px`), Tablet (`768px–1099px`) và Mobile (`<= 640px`):
  - Thanh điều khiển wrap hợp lý, không tràn ngang.
  - Sân khấu và Live Action Feed xếp dọc trên màn hình hẹp.
  - Có style keyframes cho `clickRipple`, `pingPulse`, highlight ô bảng tính và chuyển động khối Canvas.

---

## 4. Tích hợp Route, Danh mục `/tools` & Tài liệu

### 4.1. `src/pages/Tools/toolCatalog.js`
Thêm mục `mua` vào mảng `TOOL_CATALOG`:
```js
{
  id: 'mua',
  name: 'Múa',
  category: 'Mô phỏng',
  description: 'Sân khấu mô phỏng đa AI Agent thao tác tự động với 1–20 con trỏ chuột và 4 giao diện làm việc sinh động.',
  path: '/tools/mua',
  keywords: 'mua ai agent swarm chuot con tro mo phong dev design kanban bao gia bang tinh',
  local: true,
  icon: 'cursor',
  previewTitle: 'Xem bầy AI Agent làm việc.',
  steps: ['Chọn theme', 'Số con trỏ', 'Ping lệnh'],
},
```
> **Lưu ý kiểm thử**: `keywords` cố ý không chứa `pdf`, `video`, `thu muc`, `dong dau`, `don` để không làm sai các assertion hiện có trong `tests/clearVideo.test.mjs` và `tests/toolsUI.test.mjs`.

### 4.2. `src/pages/Tools/ToolsPage.jsx`
- Import thêm `FiMousePointer` từ `react-icons/fi`.
- Bổ sung `cursor: FiMousePointer` vào object `TOOL_ICONS`.
- Cập nhật nhẹ `<meta name="description">` để nhắc tới Múa.

### 4.3. `src/App.jsx`
- Lazy import:
  ```jsx
  const MuaPage = lazy(() => import('./pages/Mua/MuaPage.jsx'));
  ```
- Thêm 2 route **công khai** (không bọc `ProtectedRoute`) ngay cạnh nhóm route `/tools/...`:
  ```jsx
  <Route path="/tools/mua" element={<MuaPage />} />
  <Route path="/mua" element={<ToolRedirect to="/tools/mua" />} />
  ```

### 4.4. `docs/tools.md`
- Bổ sung dòng liệt kê `Múa: /tools/mua, dùng trực tiếp không cần đăng nhập.`
- Ghi chú `/mua` chuyển hướng sang `/tools/mua` theo cùng cơ chế `ToolRedirect` (thay thế mục lịch sử hiện tại, giữ query, fragment, location state).

---

## 5. Kiểm thử tự động, Kiểm thử trình duyệt & Tiêu chí nghiệm thu

### 5.1. Unit & UI tests mới

#### [NEW] `tests/muaEngine.test.mjs`
- `clampCursorCount`: kẹp đúng biên `1..20`, làm tròn số thực, fallback `5` khi giá trị không hợp lệ.
- `createAgents`: khởi tạo mặc định 5 con trỏ có màu riêng; tăng từ 5 → 12 giữ nguyên 5 Agent cũ; giảm 12 → 3 giữ 3 Agent đầu; đổi theme cập nhật đúng `role` theo theme mới.
- `easeInOutCubic` & `cubicBezierPoint`: đúng điểm đầu (`t=0`), giữa (`t=0.5`), cuối (`t=1`) và biên nội suy.
- `pickNextTarget`: ưu tiên target ít được đặt chỗ nhất để tránh chồng chéo và tránh lặp lại ngay target hiện tại.
- `applyAgentAction` cho cả 4 theme (`dev`, `design`, `kanban`, `office`):
  - State mới không mutate state cũ.
  - Luôn trả `statusText` và `logText` không rỗng.
  - Với `office`: `computeOfficeTotals` tính đúng `subtotal`, `vat` (10%) và `grandTotal`.
- `dispatchPingAgents`: chọn đúng tối đa 2 Agent gần tọa độ Ping nhất (và xử lý an toàn khi chỉ có 1 Agent).

#### [NEW] `tests/muaUI.test.mjs`
Mount `MuaPage` trong `jsdom` (theo pattern sẵn có trong `tests/toolsUI.test.mjs` — mock `ResizeObserver`, `requestAnimationFrame` và canvas `getContext` nếu cần) để xác minh:
- Khởi tạo mặc định: đúng **5** con trỏ (`[data-mua-cursor]`), theme mặc định **Dev Studio**, tốc độ **1x**, **không gọi `localStorage.getItem` / `localStorage.setItem`**.
- Chuyển lần lượt qua đủ **4 theme** (`dev`, `design`, `kanban`, `office`) và render đúng đặc trưng/target của từng theme.
- Thay đổi số con trỏ qua nút preset (`1`, `10`, `20`) và thanh trượt cập nhật đúng số lượng `[data-mua-cursor]`.
- Bấm `Tạm dừng / Tiếp tục`, đổi tốc độ (`0.5x`, `3x`), bật/tắt `Nhãn`, `Vệt`, thu gọn/mở rộng `Nhật ký`, bật `Auto-Showcase`.
- Bật **Zen Mode** (bấm nút hoặc phím `F`) và thoát bằng phím `Escape`.
- Click trực tiếp lên sân khấu tạo **Ping ripple** và ghi nhận dòng tương ứng trong `Live Action Feed`.

### 5.2. Cập nhật test hiện có & script `package.json`
- **`tests/toolsUI.test.mjs`**:
  - Cập nhật số lượng thẻ công cụ trong `/tools` từ `3` lên **`4`**.
  - Kiểm tra có thẻ liên kết `a[href="/tools/mua"]`.
  - Kiểm tra tìm kiếm `'mua'` trả về duy nhất công cụ Múa.
- **`tests/toolRoutesTransform.mjs`**:
  - Bổ sung stub `'/src/pages/Mua/MuaPage.jsx': 'Mua stage content'`.
- **`tests/toolRoutesUI.test.mjs`**:
  - Thêm test xác minh `/mua?source=bookmark#stage` (kèm `state`) chuyển hướng kiểu `REPLACE` sang `/tools/mua` giữ nguyên query, hash và state.
  - Thêm test xác minh `/tools/mua` mở được công khai khi chưa đăng nhập (`ANONYMOUS`).
- **`package.json`**:
  - Thêm script `"test:mua"` (chạy `muaEngine.test.mjs` và `muaUI.test.mjs` qua cùng loader pattern như `test:tools` / `aiRenameLoader.mjs`).

### 5.3. Lệnh xác minh bắt buộc (phải chạy xanh trước khi bàn giao)

```powershell
npm run test:mua
npm run test:tools
npm run lint
npm run build
```

### 5.4. Kiểm thử trình duyệt (E2E)
1. Mở `/tools` → thấy thẻ **Múa** (danh mục **Mô phỏng**, không gắn nhãn `Cần đăng nhập`), tìm kiếm `"mua"` ra đúng thẻ, click mở `/tools/mua`.
2. Mở `/mua?ref=test#demo` → tự động chuyển hướng sang `/tools/mua?ref=test#demo` và mở thẳng mà không đòi đăng nhập.
3. Kiểm tra cả 4 theme (**Dev Studio**, **Design Canvas**, **Kanban & Ops**, **Báo giá & Bảng tính**) ở cả **Light Mode** và **Dark Mode** — không vỡ bố cục, đủ độ tương phản, con trỏ bấm đúng vùng `[data-mua-target]`.
4. Kéo số con trỏ từ `1` lên `20`, tăng tốc độ lên `3x` — chuyển động vẫn mượt, không nhảy cóc khi đổi tab rồi quay lại.
5. Click bất kỳ vị trí nào trên sân khấu để **Ping** → thấy sóng Ping và 1–2 Agent gần nhất lao tới, có dòng ghi nhận trong **Live Action Feed**.
6. Bật **Auto-Showcase** → thấy thanh tiến trình 35s chạy và tự chuyển sang theme tiếp theo (hoặc tạm dừng khi bấm Pause).
7. Bấm phím `F` vào **Zen / Fullscreen Mode** → sân khấu phủ kín màn hình, có thanh điều khiển mini ở cạnh dưới; bấm `Esc` thoát gọn gàng.
8. Kiểm tra responsive trên màn hình mobile (~`390px`) → không tràn ngang, điều khiển vẫn bấm được.

### 5.5. Tiêu chí nghiệm thu (Definition of Done)
- [ ] Tất cả file mới/cập nhật đúng phạm vi mô tả; không chạm `Header.jsx`, `HomePage`, Supabase hay `localStorage`.
- [ ] Đủ 4 theme thao tác sinh động với `[data-mua-target]` chuẩn xác, hỗ trợ 1–20 con trỏ (mặc định 5, presets `1/3/5/10/20` + slider), Ping, Zen Mode (`F`/`Esc`), Live Action Feed (≤ 40 mục), Auto-Showcase (35s).
- [ ] `npm run test:mua`, `npm run test:tools`, `npm run lint`, `npm run build` đều PASS.
- [ ] Đã kiểm tra trực quan Light/Dark mode và mobile trên trình duyệt.
