# Changelog — Tần Số Cuối (Trạm 09)

Tất cả các thay đổi đáng chú ý qua từng phiên bản / cột mốc của **Trạm 09** được ghi nhận theo trình tự thời gian ngược (mới nhất ở trên cùng).

## [M18.1 — Dialogue Marker Sanitization] — 2026-12-17
### Sửa lỗi hiển thị
- **Ẩn marker nội bộ khỏi toàn bộ chatbox gameplay** (`src/services/dialogueEngine.ts`, `web/src/components/DialogueModal.tsx`): parser nhận `[DELTA:s,p]` cùng các biến thể LLM như `[DELTA:-4,p:-12]`, `[DELTA:-4,p=-12]` và `[DELTA:s=-4,p=-12]`; marker không còn lọt vào bong bóng chat khi streaming hoặc khi tải lại lịch sử.
- Lớp lọc UI dùng chung cho cả 6 loại phòng đối thoại; `[SUGGEST:...]` và thẻ `<think>` cũng được ẩn khỏi nội dung nhập vai.
- Bổ sung test hồi quy cho các format `DELTA` có nhãn.

---

## [M18 — Tactical Maps, Quick-Equip, Contextual Chat & Commander UX] — 2026-12-15
### Tính năng mới & Cải thiện UX
- **Bản đồ địa hình thực địa & Sơ đồ mặt cắt boong-ke Trạm 09 (`web/src/components/ActivityDossier.tsx`, `web/src/style.css`, `web/public/assets/sketches/`):**
  - Tạo 2 bản vẽ mực nước Sepia độ phân giải cao không chữ: **Bản đồ địa hình thực địa Thành phố Cảng** (`zones/tactical_field_map.jpg`) gắn 8 ghim khu vực + mốc **★ Trạm 09** và **Sơ đồ mặt cắt 3 tầng boong-ke Trạm 09** (`station/bunker_cutaway_map.jpg`) gắn 11 ghim phòng ban (`Mặt đất · B1 · B2`) hiển thị cấp độ, trạng thái thi công (`⚒`) và cảnh báo hư hại/nhiễm xạ (`⚠`).
  - Tự động mở sẵn cả 2 bản đồ trên **Desktop & Tablet (`>= 640px`)**; thu gọn mặc định danh sách 10 công trình phía dưới trên Desktop/Tablet (bấm trực tiếp vào phòng trên sơ đồ để mở nhanh thẻ thao tác của phòng đó, hoặc bấm `Mở toàn bộ`).
- **Mặc nhanh & Tháo hết trang bị cho Scavenger (`src/engine/station.ts`, `src/api/app.ts`, `web/src/components/ActivityDossier.tsx`):**
  - Thêm `quickEquipBestGear()` (`POST /api/actions/station/quick-equip`) tự động chấm điểm & mặc trang bị còn độ bền tốt nhất từ kho vào ô trống/thay đồ hỏng/nâng cấp đồ yếu hơn cho cả 5 ô, và `unequipAllGear()` (`POST /api/actions/station/unequip-all`) tháo toàn bộ về kho trong 1 chạm.
- **Gợi ý 3 câu hỏi tiếp theo theo ngữ cảnh cho mọi chatbox (`src/services/dialogueEngine.ts`, `src/db/migrations/031_m18_dialogue_suggested_prompts.sql`, `web/src/components/DialogueModal.tsx`):**
  - Khi bật LLM (stream SSE & JSON), tách thẻ `[SUGGEST: ... | ... | ...]` / `suggested_prompts` ngay trong cùng 1 lượt gọi (0 độ trễ thêm) và ẩn sạch khỏi bóng chat khi streaming.
  - Khi tắt LLM (fallback), tự lọc câu đã hỏi và sinh 3 gợi ý bám theo từ khóa câu trả lời gần nhất, trạng thái thực tế & số lượt còn lại trên cả 6 loại phòng đối thoại.
- **Làm rõ cơ chế Nghỉ ngơi & Sửa lỗi Trò chuyện Scavenger (`web/src/components/ActivityDossier.tsx`):**
  - Sửa lỗi `ReferenceError` (`bg?.name` → `bgName`) khiến nút **Trò chuyện (+Tinh thần & Manh mối)** trên Scavenger không mở được hộp thoại.
  - Ghi rõ nút **Nghỉ ngơi tức thì (+X TL · -Nước / -2 Lương)** kèm dòng giải thích không tốn thời gian chờ và tự khóa khi thể lực đã đầy.
- **Hồ sơ Trạm trưởng sạch hơn & Tự sinh tên/chân dung (`src/engine/perception.ts`, `web/src/components/ChroniclePanel.tsx`, `web/src/style.css`):**
  - Gỡ `command_desk` khỏi danh sách chân dung Trạm trưởng; thay dropdown chữ bằng **lưới chọn ảnh chân dung trực quan**, thêm nút **🎲 Tên ngẫu nhiên** / **🎲 Ảnh ngẫu nhiên** và tự sinh tên thuần Việt cho save mặc định.
  - Đổi `.perception-grid` sang `repeat(auto-fit, minmax(230px, 1fr))` tránh tràn/cắt chữ cạnh phải, đồng thời cải thiện log khởi động/lỗi cổng trong `src/index.ts`.
- Kiểm thử: `typecheck` + `build` + **43/43 test files (`157/157 tests`) PASS**.

---

## [M17.7 — Perf P2] — 2026-12-15
### Tối ưu hiệu năng (P2 — GPU Compositor, Fonts & Code-Splitting)
- **Giảm tải GPU/Compositor lớp thời tiết (`web/src/style.css`, `web/src/components/WeatherAtmosphereLayer.tsx`):**
  - Bỏ 3 lớp `filter: blur(12px / 14px / 16px)` trên `.atmo-wash`, `.atmo-desk-lamp`, `.atmo-mist-veil` (nền đã dùng `radial-gradient` mờ sẵn), thêm `contain: layout paint style` cho `.weather-atmosphere-layer`, bọc `React.memo` cho `WeatherAtmosphereLayer`.
  - Gỡ `will-change: transform, opacity` dư thừa trên 18–26 hạt mưa/tuyết/bụi và giảm 50% số hạt trên màn hình di động (`@media (max-width: 768px)`).
- **Tải font song song không chặn CSS (`web/index.html`, `web/src/style.css`):**
  - Chuyển Google Fonts (`Lora`, `JetBrains Mono`) từ `@import` bên trong `style.css` sang `<link rel="stylesheet">` ngay trong `index.html` tận dụng `preconnect`.
- **Tách chunk JS theo nhu cầu (`web/vite.config.ts`, `web/src/main.tsx`, `web/src/components/ActivityDossier.tsx`):**
  - Áp dụng `React.lazy` + `Suspense` cho `AdminConsole` (`40.8 KB`), `InvestigationPanel` (`12.5 KB`), `DialogueModal` (`11.0 KB`), `ChroniclePanel` (`9.3 KB`), `FallenVerdictScreen` (`4.4 KB`) và tách `react-vendor` (`12.2 KB`).
  - Bundle JS khởi đầu giảm từ **`517.9 KB` → `432.8 KB`** (tách `~78 KB` các màn hình phụ chỉ tải khi mở).
- Kiểm thử: `typecheck` + `build` + **42/42 test files (`154/154 tests`) PASS**.

---

## [M17.6 — Perf P1] — 2026-12-15
### Tối ưu hiệu năng (P1 — Độ trễ bấm lệnh & Băng thông)
- **Gộp 2 vòng gọi mạng sau mỗi lần bấm lệnh còn 1 vòng (`src/api/app.ts`, `web/src/lib/api.ts`, `web/src/main.tsx`):**
  - Thêm hook `preSerialization` cho `POST /api/actions/*`: khi client gửi header `x-t09-include-state: 1`, server trả kèm luôn `__state` mới nhất trong cùng 1 response (không cần chờ thêm 1 vòng `GET /api/state` và bỏ chạy lặp `syncTimeline()` lần 2) → giảm **50% độ trễ mạng** trên mỗi thao tác bấm nút.
  - Sửa `onRequest` auth gate trả `return reply.code(401).send(...)` đúng chuẩn Fastify v5.
- **Tách `catalogs` tĩnh ra endpoint riêng `/api/catalogs` (`src/api/app.ts`, `web/src/main.tsx`):**
  - Frontend chỉ tải `/api/catalogs` (`Cache-Control: public, max-age=3600`) đúng 1 lần khi mở game và gửi `x-t09-omit-catalogs: 1` cho `/api/state` + các action tiếp theo (vẫn giữ tương thích 100% khi không gửi header).
  - Payload `/api/state` giảm từ **`109.4 KB` (`23.2 KB` gzip) → `62.6 KB` (`13.7 KB` gzip)** (**-43%** dung lượng truyền tải mỗi lần poll/click).
- **Tối ưu truy vấn SQLite trong `getWorldState()` (`src/api/app.ts`):**
  - Bỏ `SELECT * FROM event_ledger` (1.111+ dòng) bằng cache đếm `leadership_tags_json` theo `(worldId, resetFloorSeq, MAX(seq))`.
  - Xóa truy vấn N+1 cho `gear_items` (scavengers, corpse beacons) và `inventory_items` (zones) + bỏ query lặp `gear_items`/`inventory_items`/`external_npcs` ở cuối hàm → `getWorldState()` trung bình chỉ còn **`4.54ms`**.
- Kiểm thử: `typecheck` + `build` + **42/42 test files (`154/154 tests`) PASS**.

---

## [M17.5 — Perf P0] — 2026-12-15
### Tối ưu hiệu năng (P0 — Quick Wins)
- **Cache cấu hình YAML trong RAM (`src/config/loader.ts`, `src/api/app.ts`):**
  - Thêm `getCachedConfigs()` singleton đọc & validate 19 file YAML đúng 1 lần duy nhất thay vì đọc đĩa + chạy Zod ở mọi request `/api/state` (và 3 lần/người trong danh sách `fallen`). Benchmark thực tế `getWorldState()` giảm từ **`72.4ms` → `4.88ms`** (~14.8× nhanh hơn).
- **Chấm dứt re-render toàn UI 4 lần/giây (`web/src/hooks/useLiveSimNow.ts`, `web/src/components/LiveCountdown.tsx`, `ActivityDossier.tsx`, `PriorityDesk.tsx`, `InvestigationPanel.tsx`):**
  - Tách bộ theo dõi hạn (`useDeadlineWatcher` không gây re-render) và cô lập toàn bộ đồng hồ đếm ngược/thanh tiến độ vào `<LiveCountdown />`, `<LiveProgress />`, `<LiveMinutes />` dùng chung 1 timer (`1000ms` ở `1x`, `500ms` ở `>1x`, tự tạm dừng khi tab ẩn).
- **Mượt cuộn trang & ảnh minh họa (`web/src/style.css`, `web/src/components/SketchFrame.tsx`):**
  - Bỏ `background-attachment: fixed` trên `html, body` (tránh repaint mỗi frame cuộn trên CPU).
  - Bổ sung `loading="lazy"` cho toàn bộ 27 vị trí dùng `SketchFrame`.
- **HTTP Cache, Service Worker & Audio Streaming (`src/api/app.ts`, `web/public/sw.js`, `src/db/connection.ts`):**
  - Bật `Cache-Control: public, max-age=31536000, immutable` cho Vite hashed assets (`/assets/*.js|css`), `max-age=604800` cho `/icons/*` & `/assets/audio/*`, và cache-first cho Vite assets trong `sw.js` (`t09-shell-v3`, `t09-assets-v1`).
  - Chuyển `/assets/audio/:filename` từ `fs.readFileSync` sang `fs.createReadStream` hỗ trợ HTTP `Range` (`206 Partial Content`).
  - Bật `PRAGMA synchronous = NORMAL;` cho SQLite (đi cùng `WAL` mode) để giảm độ trễ commit ghi đĩa.
- Kiểm thử: `typecheck` + `build` + **42/42 test files (`154/154 tests`) PASS**.

---

## [M15.3] — 2026-12-13
### Đã thay đổi
- **Đồng bộ hình ảnh & ngữ cảnh cho toàn bộ Khay Việc Cần Ký (`web/src/components/PriorityDesk.tsx`):**
  - **Tín hiệu Đài 09 · Kỳ ngộ:** gắn ảnh bối cảnh địa điểm khớp nội dung bản tin (`zones/*` hoặc `buildings/radio_station`), thêm nhãn `Tín hiệu Radio ngoài vùng · Kỳ ngộ tùy chọn` và dòng giải thích ngắn gọn vai trò.
  - **Hồ sơ Điều tra & Tư pháp trên Khay Việc Cần Ký:** gắn ảnh hiện trường vụ án theo địa điểm/loại án và thu gọn nút `Mở hồ sơ xét xử →` (`btn-sm`) đặt cùng hàng với dòng tiến độ.
  - **Thẻ `CHỜ CHỈ THỊ`:** bổ sung mô tả ngắn giải thích bản chất chiến thuật của từng phương án (**Giao tranh**, **Dùng đối sách**, **Rút lui**, **Thương lượng**) ngay dưới tên nút mà không spoil con số kết quả.
- **Thay Sơ đồ Trang bị 5 ô chữ thập bằng Danh sách Kiểm kê Quân nhu 5 dòng (`web/src/components/ActivityDossier.tsx`, `web/src/style.css`):**
  - Bỏ hình người que SVG và 4 khung hộp nét đứt trống trải; thay bằng 5 dòng sổ cái ngăn bằng đường chấm mảnh (`Vũ khí`, `Mũ / Mặt nạ`, `Giáp / Áo`, `Giày / Ủng`, `Phụ kiện`) với icon không nền vuông, tên món, độ bền, chỉ số và thao tác gọn.
- **Thêm tranh minh họa Xưởng chế tạo (`buildings/workbench.webp`)** ở đầu Tab **Chế tạo** kèm trạng thái vận hành và công năng nâng cấp Bàn chế tạo.

---

## [M15.2] — 2026-12-13
### Đã thay đổi
- **Sửa triệt để lỗi font tiếng Việt (`web/src/style.css`, `web/index.html`):**
  - Thay `Newsreader` (thiếu subset `vietnamese`) & `IBM Plex Mono` bằng cặp font hỗ trợ **100% dấu tiếng Việt**: **`Lora`** (serif hồ sơ/tiêu đề) + **`JetBrains Mono`** (mono kỹ thuật/số liệu), kèm `preconnect` Google Fonts.
- **Sửa layout responsive Tablet & Mobile (`TopCommandBar.tsx`, `style.css`):**
  - Xóa khoảng trống dọc ~200px dưới bản tin thời tiết trên mobile (do `flex-basis: 380px` của `.brand-block` khi `command-bar-top` stack dọc).
  - Chuyển cụm nút điều phối nhanh (`.station-quick-actions`) sang **CSS Grid 2 cột đều nhau** trên tablet & mobile (`<= 900px`), gom 2 nút mở ngăn (`Chi tiết áp lực ▾`, `Nạp lẻ từng món ▾`) thành cụm `.station-drawer-toggles` cân đối, và cho `.card-head` tự `flex-wrap: wrap` (khắc phục lỗi bóp chữ ở *Bản sắc Trạm 09* và *Hồi kết* trên mobile).
- **Nâng cấp khả năng đọc & minh họa trực quan trên Khay Việc Cần Ký, Công trình, Sổ Tay & Tư pháp (`PriorityDesk.tsx`, `ActivityDossier.tsx`, `InvestigationPanel.tsx`):**
  - **Thẻ `CHỜ CHỈ THỊ`:** tách rõ khối Scavenger + Thời gian chờ, tách hàng tên địch/bậc đột biến và thanh tương quan chiến lực sáng rõ trên nền nâu sẫm, thêm khoảng thở cho đặc tính/điểm yếu.
  - **Thẻ Công trình & Nhà Chính:** bỏ dòng cảnh báo đỏ lặp lại bên dưới nút khi nút đã hiển thị `Cần Nhà Chính Cấp X` hoặc `Thiếu vật tư` (và chi phí phía trên đã tô đỏ rõ món thiếu).
  - **Sổ Tay Sinh Vật (`Bestiary`):** cấu trúc lại dải chỉ số mono + bảng nhãn–giá trị 2 cột (`Đặc tính`, `Điểm yếu`, `Địa bàn`, `Vật phẩm rơi`).
  - **Người xin trú, Xung đột nội bộ & Cảnh báo sớm:** tách bảng nhãn–giá trị + icon vật phẩm mang theo; gắn ảnh bối cảnh riêng (Xung đột dùng ảnh NPC/công trình nội bộ + avatar cư dân liên quan, không trùng ảnh phe địch của Cảnh báo sớm); Cảnh báo sớm gắn ảnh phe địch + thanh tiến độ áp lực + giải thích rõ hậu quả chạm mốc và tác dụng phòng ngừa.
  - **Phiếu kết quả chuyến đi vừa về:** gắn chân dung Scavenger `64×64`, đưa chiến lợi phẩm (có icon) và biến động chỉ số lên trên, thu gọn Nhật ký hành trình vào mục mở rộng `<details>`.
  - **Tư pháp (`InvestigationPanel.tsx`):** thêm **ảnh hiện trường vụ án** theo địa điểm/loại án, **chân dung `52×52`** cho từng người liên quan ở bước Đối chất và avatar tròn trên nút Chọn nghi phạm.
- **Cân bằng tỷ lệ nổ kỳ ngộ 3 chặng thực địa (`src/engine/expedition.ts`):**
  - Chuyển từ nổ sự kiện gần như 100% mỗi chặng sang xác suất tự nhiên: **Đường đi (`OUTBOUND`) `35%`** · **Điểm đến (`EXPLORE`)** theo `encounter_chance` khu vực / Blind Vault / `25%` khoang khuất · **Đường về (`RETURN`) `30%`**; các chặng êm ả không còn spam nhật ký hành trình (`tests/m15_world_tier_bestiary_3leg.test.ts` PASS 4/4).

---

## [M15.1] — 2026-12-13
### Đã thay đổi
- **Đại tu thị giác Hồ sơ mở — Gỡ lạm dụng border/hình hộp (`web/src/style.css`):**
  - Giảm số selector đóng khung 4 cạnh từ **83 → 21**, hạ độ gắt đường kẻ (`--rule-soft`, `--rule`, `--rule-strong`) để chấm dứt cảm giác hộp lồng hộp 3–4 tầng trên các tờ hồ sơ, sub-card, KPI cell, dòng lịch sử, chip và bảng điều khiển; thay bằng phân tầng sắc độ giấy, bóng đổ mềm và đường kẻ sổ cái mảnh.
  - **Bỏ hoàn toàn nền màu bọc nguyên liệu & ô nền vuông quanh icon nguyên liệu** (`.cost-pill`, `.craft-output-icon`, `.craft-icon-*`, `.supply-chip`, `.news-delta-chip`, `.scav-chip`): các danh sách chi phí/vật tư hiển thị sạch gọn chỉ gồm **icon nét mực + tên nguyên liệu + số lượng** (thiếu hiện chữ đỏ, nhận thêm hiện chữ xanh).
- **Phân cấp lại 3 tầng Dấu mộc trên toàn UI (`TopCommandBar.tsx`, `PriorityDesk.tsx`, `ActivityDossier.tsx`, `InvestigationPanel.tsx`, `PwaPushPanel.tsx`, `AdminConsole.tsx`):**
  - **Tầng 1 — Dấu mộc thật (`.stamp`):** chỉ giữ cho tình huống trọng yếu, khẩn cấp hoặc phán quyết (Khủng hoảng, Hết hạn giai đoạn 1, Khóa tê liệt điện, Án hình sự & phán quyết tư pháp, Xung đột nội bộ, Lệnh `CHỜ CHỈ THỊ` & Boss `APEX`/`ALPHA`, Chờ đóng dấu báo cáo 5 phần, Liệt sĩ `ĐÃ HY SINH`, Kết cục phát sóng sẵn sàng/hoàn thành, Cảnh báo tốc độ mô phỏng `Nx`).
  - **Tầng 2 — Nhãn trạng thái phẳng (`.status-tag`):** không viền 4 cạnh, không xoay nghiêng — dùng cho trạng thái thường ngày (`Sẵn sàng`, `Đang đi`, `Ổn định`, `Đã xử lý`, `Xin trú`, `Giao dịch`, `Kho bí mật`, `Chưa mở khóa`, `Đã thức tỉnh`, `Mới vào sổ tay`, `Gần hiện trường / Ngoại phạm`, `Đang chạy dạng App`...).
  - **Tầng 3 — Metadata & Bộ đếm thuần chữ (`.meta-note`):** không nền, không viền — dùng cho cấp độ & số đếm (`World Cấp X/10`, `Cấp X/10` của 10 công trình, `X hồ sơ`, `X ghi nhận`, `Đã khám phá X/Y`, tên nhóm Bestiary, tên nguồn `Sóng Đài 09`, `zone_hint`).

---

## [M15] — 2026-12-13
### Đã thêm
- **Nhà Chính `Trung Tâm Chỉ Huy Trạm 09` (`command_core`, Cấp 1 → 10) & Tiến trình World Tier (`021_m15_world_tier_bestiary.sql`, `config/buildings.yaml`, `src/engine/station.ts`):**
  - Toàn bộ **11 công trình** (`command_core` + 10 công trình sản xuất/hỗ trợ) mở rộng lên **Cấp 1 → 10**, và mọi công trình khác đều bị giới hạn không vượt quá cấp của `command_core`.
  - Nâng `command_core` nâng trực tiếp **World Tier (1 → 10)**: mở trần công trình, mở trần **Thức Tỉnh Bậc I → X**, mở khóa chủng loài sinh vật bậc cao mới, tăng thưởng chất lượng Loot (`0% → +90%`), đồng thời tăng sức mạnh toàn bộ Quái/Thực vật/Phiến quân ngoài vùng (`0% → +200%`). Có xác nhận 2 bước kèm cảnh báo rõ ràng trên Tab `Trạm 09`.
- **Sổ Tay Sinh Vật & Địch Thủ (`config/bestiary.yaml`, `src/engine/bestiary.ts`, Tab `Thế giới & Sổ cái`):**
  - Danh mục **12 chủng loài** phân theo 3 hệ (`4 Thú Biến Dị`, `4 Thực Vật Biến Dị`, `4 Phiến Quân`) và **4 bậc đột biến** (`Bậc I Thường 12%`, `Bậc II Biến dị nặng 35%`, `Bậc III Đầu đàn 70%`, `Bậc IV Ác chủng APEX 100%` mở từ World Cấp 3+).
  - **Cơ chế Sương mù (Fog-of-War):** chủng loài chưa chạm trán hiển thị `??? · Chưa ghi nhận thực địa`; ngay khi chạm trán ngoài thực địa, hệ thống tự ghi vào `bestiary_discoveries` và mở đầy đủ hồ sơ (tranh minh họa, đặc tính, điểm yếu, địa bàn, vật phẩm rơi, số lần gặp/hạ và bậc cao nhất từng thấy).
  - Đã hoàn tất **trọn bộ 13 tranh mực nước Sepia riêng (`720×540` `.webp`)** cho **12/12 chủng loài Bestiary** (`web/public/assets/sketches/bestiary/*.webp`) và **Nhà Chính `command_core.webp`** (tổng thư viện ảnh đạt **62 file `.webp` / `3.77 MB`**, `0` lỗi 404); đồng thời gắn chân dung NPC trực tiếp vào các thẻ **Đề nghị từ NPC bên ngoài** trên Khay Việc Cần Ký (`PriorityDesk.tsx`).
- **Kỳ ngộ 3 chặng suốt hành trình thám hiểm (`OUTBOUND` 25% · `EXPLORE` 55% · `RETURN` 82%, `src/engine/expedition.ts`):**
  - Mọi chuyến thám hiểm đều phát sinh sự kiện có ý nghĩa ở cả 3 chặng (lưu trong `expeditions.leg_events_json` và `return_reports`): đường đi (nhặt tiếp tế ven đường / phục kích / lối tắt / bụi xạ), điểm thám hiểm (đụng độ chủng loài Bestiary / Kho Bí Mật / khảo sát khoang khuất), và đường về (truy kích cướp đồ / nhặt đồ ven đường / đổi hướng tránh tuần tra). Giới hạn tối đa 2 lần tạm dừng `WAITING_ORDER` mỗi chuyến.
- **Thức Tỉnh 10 bậc (`Bậc I → X`, `config/backgrounds.yaml`):**
  - Mở khóa theo cấp `command_core` (`nextStage <= worldTier`), tỉ lệ nền `75% → 15%`, cộng `+3%/cấp Trạm Xá` (tối đa `+30%` ở Cấp 10), `+5%/+10%` cho `SR/SSR`, và `+8%` Pity mỗi lần thất bại (trần `95%`).

### Đã thay đổi
- **Tỷ lệ dân số chuẩn `1:3` (Scavenger : Cư dân) & bỏ lối tắt `∞` ở Cấp 4:**
  - Khởi đầu thế giới mới (cả `bootstrapWorld` và `resetWorld`): **2 Scavenger hạng `R`** (*Mai An, Trọng* — trần nền `3`) và **6 Cư dân Trạm** (*Chú Tư Hiền, Cô Lan Y Tá, Minh Khôi, Bác Sáu Tường, Chị Thu Thủy, Anh Hoàng Phúc* — trần nền `6`).
  - `Doanh Trại Thực Địa` (`barracks` Cấp 1→10): mở quân số Scavenger `3 → 4 → 5 → 6 → 8 → 10 → 12 → 14 → 17 → 20 → 24`.
  - `Khu Trú Ẩn Dân Cư` (`living_quarters` Cấp 1→10): mở chỗ ở Cư dân `6 → 10 → 14 → 18 → 24 → 30 → 36 → 42 → 51 → 60 → 72` (giữ đúng tỷ lệ `1:3`).
  - Cân bằng công thức tiêu thụ Nước/Lương thực theo tỷ lệ `1:3`: `4 + round(Scavenger × 1.5 + Cư dân × 0.8)`.
- Cập nhật **18 file YAML** (`config/bestiary.yaml`), **21 migrations**, **62 file `.webp` (`3.77 MB`)**, **33 test files / 119 tests PASS** (`tests/m15_world_tier_bestiary_3leg.test.ts`), Chrome CDP QA PASS 100% ở `1440px` & `375px`.

---

## [M14.11] — 2026-12-13
### Đã thêm
- **Tỷ lệ Đột phá Thức Tỉnh có rủi ro thất bại + Phản phệ + Pity (`config/backgrounds.yaml`, `src/engine/station.ts`):**
  - Tỉ lệ thành công nền theo bậc: **Bậc I `70%` · Bậc II `50%` · Bậc III `30%`** (không còn mặc định 100%).
  - Cộng dồn tăng an toàn (trần `95%`): **`+5%` mỗi cấp `Trạm Xá Boong-ke`**, **`+5%` (SR) / `+10%` (SSR)**, và **`+10%` tích lũy sau mỗi lần thất bại** của chính Scavenger đó.
  - Khi thất bại (`SCAVENGER_AWAKEN_FAILED`): tiêu hao toàn bộ nguyên liệu/Điện đã chi và chịu **phản phệ sinh học** (`-18 HP` kẹp sàn an toàn `>= 15`, `+12 Nhiễm xạ`, `-6 Tinh thần`). Hiển thị trực tiếp tỉ lệ thành công & chi tiết cộng dồn trong hồ sơ Scavenger.
- **Hệ thống Bậc Đột Biến của Quái vật / Thực vật (`COMMON` / `ELITE` / `ALPHA`, `src/engine/expedition.ts`):**
  - Tỉ lệ rớt **Tinh thạch dị biến** gắn chặt với **bản chất cá thể địch** chứ không còn phụ thuộc máy móc vào "vùng xa":
    - **Cá thể Thường (`COMMON`, lực `×1.0`):** `15%` khi Giao tranh (`7.5%` khi Đối sách).
    - **Biến dị nặng (`ELITE`, lực `×1.45`):** `45%` khi Giao tranh (`22.5%` khi Đối sách).
    - **Đầu đàn dị biến (`ALPHA`, lực `×1.95`):** `85%` khi Giao tranh (có `35%` rớt `2` viên; `42.5%` khi Đối sách).
    - **Phiến quân lang thang:** `0%` rớt Tinh thạch (chỉ rơi vật tư & trang bị).
  - Mức ô nhiễm khu vực chỉ ảnh hưởng **xác suất bắt gặp** từng bậc (`72/23/5%` → `15/38/47%`) — ngay cả vùng gần vẫn có thể đụng `Biến dị nặng` hoặc `Đầu đàn`.
  - Hiển thị tem bậc đột biến ngay trên thẻ kỳ ngộ `CHỜ CHỈ THỊ` (`PriorityDesk.tsx`) và cập nhật bảng Telemetry `/admin`.
- Bộ kiểm thử đạt **32 files / 115 tests** (`tests/m14_11_awakening_risk_mutation_ranks.test.ts`).

---

## [M14.10] — 2026-12-13 (`e3d1186`)
### Đã thêm
- **4 NPC lang thang mới kèm chân dung mực nước Sepia (`540×720` `.webp`)**, nâng tổng số NPC bên ngoài từ `4` lên **8 NPC** (xoay vòng tối đa 4 đề nghị giao dịch/ngày, tự đồng bộ vào DB hiện có):
  - *Bà Bảy Hạt Giống* (`ba_bay_hat`), *Thầy Minh Khảo Cổ* (`thay_minh_xa`), *Cô Vy Đưa Thư* (`co_vy_shipper`), *Ông Tư Thợ Rèn* (`ong_tu_ren`).
- **Bảng Tổng quan Vận hành & Tỷ lệ Cân bằng Game** trong `/admin` (`GET /api/admin/telemetry`): hiển thị chỉ số thế giới đang chạy (quân số `R/SR/SSR`, tổng chiến lực, cư dân, công trình, cân bằng/ngày) cùng tỉ lệ chiêu mộ, tỉ lệ rớt Tinh thạch theo **Cấp Khu vực 1 → 4** (ghi rõ không phải tỉ lệ nâng cấp; Thức Tỉnh 100% thành công), độ khó chiến đấu theo Cấp Khu vực, hao mòn trang bị & công thức áp lực tài nguyên.
- **Dải hướng dẫn sức chứa & mở rộng** ngay đầu Tab **Đội ngũ** (hiển thị rõ trần mặc định Scavenger `6`, Cư dân `4` và lộ trình nâng cấp lên `∞` ở Cấp 4).
- Bộ chọn loại án (xoay vòng ngẫu nhiên hoặc chỉ định) trong `/admin`.

### Đã thay đổi
- **Hợp nhất thanh Tài nguyên & Áp lực trên `TopCommandBar`:** gộp 4 thẻ tài nguyên với biến động ròng/ngày (`+Trạm · +Dân · -Tiêu thụ`), pill sức chứa `Scavenger / Cư dân`, ngăn **Chi tiết áp lực ▾**, nút thao tác 1 chạm (`Tiếp tế nhanh`, `Gia cố phòng thủ`, `Phát sóng gọi dân`) và ngăn **Nạp lẻ từng món ▾** thu gọn mặc định; xóa khối trùng lặp ở Tab `Trạm 09`.
- **Tinh gọn quy trình Tư pháp:** rút xuống **2 vật chứng súc tích** + **3 người liên quan** (lời khai 1 câu ngắn đúng `witness_knowledge[]`) + chọn nghi phạm/mức án bằng nút pill 1 chạm; tự xoay vòng tránh trùng loại án liên tiếp.
- **Cân bằng khởi đầu công bằng:** toàn bộ 4 Scavenger khởi đầu (*Mai An, Trọng, Hải Đăng, Bình*) chuyển về hạng **`R`** (thay vì tặng sẵn 2 `SR`).
- Bộ ảnh `web/public/assets/sketches/` đạt **49 file `.webp` (`2.56 MB`)**; bộ kiểm thử đạt **31 files / 113 tests**.

### Đã sửa
- **Fix triệt để lỗi `Đặt lại thế giới` (`/api/admin/reset`):** bổ sung mốc lọc `getWorldResetFloorSeq()` (`seq > last WORLD_RESET`) cho `Sổ Kiểm Kê Vật Tư`, `Bản sắc Trạm 09`, `Điện tín mới nhất` và `/api/admin/ledger`; reset sạch `clock_anchor_sim_utc_ms`, `time_scale=1`, `water_max/food_max/power_max=100` và ngăn chạy đúp Heartbeat ngày đầu (tài nguyên khởi tạo chuẩn `50 / 50 / 55 / 25`, 0 dòng sổ cái cũ, 0 quyết định cũ).

---

## [M14.9] — 2026-12-13 (`cfc8586`, `1a91a54`)
### Đã thêm
- **5 công trình mới xây từ Cấp 0 → 4** (nâng tổng công trình lên **10/10**), kèm **5 ảnh minh họa mực nước Sepia (`720×540` `.webp`)** đồng bộ hoàn toàn:
  - *Khu Trú Ẩn Dân Cư* (`living_quarters` — mở chỗ ở Cư dân `+4/+8/+14` → **Cấp 4 không giới hạn `∞`**, `+1/+2/+3` Niềm tin/ngày).
  - *Doanh Trại Thực Địa* (`barracks` — mở quân số Scavenger `+3/+6/+12` → **Cấp 4 không giới hạn `∞`**, `+2/+4/+6/+8` Thể lực/giờ).
  - *Trạm Xá Boong-ke* (`medical_bay` — `+1/+2/+3/+5` Máu/giờ, `+10/+20/+30/+45%` hiệu quả thuốc & khử xạ).
  - *Kho Dự Trữ Trung Tâm* (`storage_depot` — mở trần kho Nước/Lương/Điện `130 / 160 / 200 / 250`).
  - *Pháo Đài Cửa Hầm* (`bunker_fortification` — `+15/+30/+50/+75` trần Phòng thủ, tự hồi `+2/+4/+6/+9` Phòng thủ/ngày).
- **Phát sóng gọi người sống sót (`POST /api/actions/station/broadcast-call`):** tốn 6 Điện để chủ động gọi người xin trú tới cửa hầm; bổ sung bộ sinh người sống sót procedural vô hạn khớp giới tính/chân dung sau khi dùng hết 8 hồ sơ cốt truyện.
- **Kinh tế & Áp lực tài nguyên thực (`getDailyEconomyForecast`):** Nước & Lương thực tiêu hao theo tổng `Scavenger + Cư dân` (`4 + round(số người × 1.2)`), Điện tiêu hao theo tổng tải công trình (`4 + tổng power_upkeep_per_day`), vẫn giữ sàn `Realchill = 10`.

### Đã thay đổi
- Gỡ dải text hồi phục thụ động dư thừa khỏi Tab `Trạm 09` (giữ riêng trong từng hồ sơ Tab `Đội ngũ`).
- Đưa `Gia cố phòng thủ (+8)` đi chung với 3 tài nguyên còn lại và thu gọn nhóm nạp lẻ từng vật phẩm vào nút sổ ra.
- Bỏ viền nét đứt (`border-style: dashed`) trên thẻ công trình chưa xây để thống nhất khung viền toàn bộ 10 công trình.

---

## [M14.8] — 2026-12-13 (`1084f00`)
### Đã thêm
- Migration `020_m14_8_gender_and_case_deadline.sql`: thêm cột `gender` (`male | female`) cho `scavengers`, `recruit_pool_candidates`, `residents`, `wanderer_arrivals`, thêm `deadline_utc_ms` (72h) cho `crime_cases` và tự sửa khớp chân dung cho dữ liệu cũ.
- **Tab `Tư pháp` chuyên biệt toàn chiều rộng** (`InvestigationPanel.tsx`) kèm **thời hiệu 72 giờ** tự chuyển thành **Án treo** theo luật `Realchill`.
- **19 icon SVG riêng biệt** cho toàn bộ vật tư/nguyên liệu (`CraftOutputIcon.tsx`), **Sơ đồ Trang bị 5 ô trực quan + hình bóng nhân vật (`TacticalSilhouette`)**, và **thanh Điều trị 1 chạm có icon** thay cho dropdown.

### Đã sửa
- Rà soát thị giác toàn bộ 19 ảnh chân dung để tách chuẩn 100% thư viện ảnh Nam / Nữ (khắc phục lỗi *Cô Lan Y Tá* hiện ảnh nam, *Minh Khôi* / *Vĩnh Khang* hiện ảnh nữ).

---

## [M14.7] — 2026-12-13 (`6be3ed0`)
### Đã thêm
- Migration `019_m14_7_gear_slots.sql`: chuẩn hóa **5 ô trang bị cố định** (`weapon`, `helmet`, `armor`, `boots`, `accessory` — tối đa 1 món/ô).
- Nút **`Sửa tất cả trang bị`** (`POST /api/actions/station/repair-all-gear`) và **4 bộ lọc Kho Trang bị** (`Trong kho` / `Đang mang` / `Cần sửa` / `Tất cả`).
- Chân dung cho thẻ Người xin trú (`WANDERER_ARRIVAL`) và hiển thị **Chiến lực thực chiến tổng (`Nền + Nội tại + Đồ`)** xác minh 100% nội tại hoạt động thực tế.

### Đã thay đổi
- **Đại tu cân bằng độ khắc nghiệt mạt thế:** chiêu mộ `R 84% · SR 13.5% · SSR 2.5%`; Tinh thạch dị biến rớt hiếm theo Tier (`18% → 80%`, Sóng ngắn `12%`); địch scale mạnh theo Tier (`×1.0 → ×2.2`, có nguy cơ tử vong thật); hao mòn trang bị tăng lên `3–5` (thường) / `5–9` (giao tranh); giao tranh Phiến quân rơi vật tư + 35% trang bị.
- Chuyển phân công Cư dân sang **5 nút Khu vực làm việc tại Trạm 09** (bỏ lựa chọn "Nghỉ ngơi" thủ công, chỉ tự điều dưỡng khi bị thương).
- **Zero-Spoiler UI:** gỡ toàn bộ spoiler hệ quả ẩn trên mọi nút lựa chọn để Trạm trưởng tự đọc và cân nhắc.

---

## [M14.1 → M14.6] — 2026-12-13 (`4b897bd` → `d95d651`)
### Đã thêm
- **M14.1 (`016_m14_1_residents.sql`):** Hệ thống **Cư dân Boong-ke** tách biệt với Scavenger, 5 vai trò lao động tác động thật lên sản xuất/phòng thủ, quan hệ nội bộ, `WANDERER_ARRIVAL` và bất biến Realchill 30 ngày offline không chết dân.
- **M14.2:** **`CombatResolver` 2 lớp** cho Thủ Trạm (Lớp 1 Vòng ngoài `defense` + hỏng/nhiễm bẩn công trình `DAMAGED`/`CONTAMINATED`; Lớp 2 Nội tuyến Scavenger `IDLE` + `assignedGuardCount`, an toàn `HP >= 15`) và hành động phòng ngừa sớm **`MITIGATE_THREAT`** (`POST /api/actions/threat/:system/mitigate`).
- **M14.3 (`017_m14_3_internal_conflicts.sql`):** **5 nhóm Xung đột Nội bộ** (Tài nguyên, Lợi ích, Quan hệ, Tư tưởng, Quyền lực) liên kết áp lực Phiến quân & Quạ Đỏ.
- **M14.4 (`018_m14_4_crime_cases.sql`):** Engine **Điều tra `Case Facts` bất biến** (`witness_knowledge[]` chống bịa đặt) & hệ quả kết án đúng / kết án oan.
- **M14.5:** **Bản sắc Trạm 09 (`Station Identity`)** tổng hợp từ 6 `leadership_tags` + **3 hồi kết mở "Ngày Tắt Lưới"** tại Tháp Phát Sóng (`POST /api/actions/station/ending-broadcast`).
- **M14.6:** Script kiểm định tự động **Headless Chrome CDP** (`tools/m14_cdp_check.mjs`) tại `1440px` & `375px`.

---

## [M13.9 → M13.11 & UI Polish] — 2026-12-12 (`d842675` → `d1bd685`)
### Đã thêm
- **M13.9:** Phiếu kết quả xử lý Sóng ngắn có biến động `+/-` kèm `Trước → Sau`, Việt hóa sạch bản tin.
- **M13.10 (`014_`):** Bộ **12 chân dung `.webp`** (`mechanic`, `night_guard` + `diverse_01` → `diverse_10`) ghép `portrait_key` tránh trùng mặt; lớp khí quyển thời tiết & Ngày/Đêm trên `TopCommandBar`.
- **M13.11 (`015_`):** **Sổ Kiểm Kê Vật Tư & Tài Nguyên (`supply_ledger`)**, nhiệm vụ Sóng ngắn có **thời lượng & đếm ngược sống `MM:SS`**, hiệu ứng hạt thời tiết 2 tầng không blur sắc nét.
- **UI & Art:** Banner Bàn chỉ huy Trạm 09 chuẩn `16:9` (`1280×720`), nền giấy Sepia toàn màn hình liền mạch, mặc định mở Tab `Trạm 09` trên Mobile với thanh điều hướng đáy gọn mới.

---

## [M13] — 2026-12-12 (`5dca5b1` → `3fc1bb6`)
### Đã thêm
- **Thế giới sống RSS + LLM Facts-First (`012_`, `013_`):** thời tiết thật (Open-Meteo), RSS tin tức (RSS 2.0 & Atom), cấu hình trực tiếp trên Web `/admin` lưu SQLite (`Google Gemini`, `OpenAI`, `OpenAI-Compatible`), tải danh sách model, test kết nối, sửa System Prompt; luôn có YAML fallback.
- **Kho 8 chương Story Tapes ("Ngày Tắt Lưới")** giải mã tuần tự và **Blind Vault** nhiều trang có lựa chọn.
- Thiết kế lại Tab **Đội ngũ** theo bố cục hồ sơ 2 tầng rộng rãi.

---

## [M12] — 2026-12-12 (`40c4cf1`, `6c05178`)
### Đã thêm
- Migration `011_m12_scavenger_diversity.sql`: **Đa dạng Scavenger (`R / SR / SSR`)**, chỉ số trần riêng, **8 Nội tại riêng (`Perks`)**, đầy đủ modifier của 5 nghề nghiệp, **Tinh thạch dị biến (`mutant_crystal`)** và hệ thống **Đột phá Người Thức Tỉnh (Bậc I → III)**.
- Cân bằng phần thưởng giao tranh (chiến lợi phẩm sinh học & tỉ lệ rơi đồ).

---

## [M11] — 2026-12-12 (`1512ed0`)
### Đã thêm
- Migration `010_m11_passive_recovery.sql`: **Tự hồi phục thụ động tại Trạm (`Passive Base Recovery`)** cho Scavenger `IDLE` không mất phần lẻ ở tốc độ `1x–100x`.
- Nén HTTP toàn cục (`@fastify/compress`) và `Cache-Control` 7 ngày cho ảnh.

### Đã thay đổi
- Chuyển đổi toàn bộ bộ ảnh sang `.webp` (giảm từ `16.99 MB` xuống `< 2 MB`), loại bỏ chuỗi 404 cascade trong `resolver.ts`.
- Dọn wall-of-text, đưa `PwaPushPanel` vào ngăn `⚙ Thiết bị`, chuyển nút dev `Chạy nhịp sinh tồn` sang `/admin` và sửa lỗi đồng bộ `defense_max` khi nâng `solar_grid`.

---

## [M10 → M10.1] — 2026-12-12 (`eae2dc7` → `8aa08c9`)
### Đã thêm
- Migration `009_m10_push.sql`: **PWA cài đặt lên Android/iOS** (`manifest.webmanifest`, `sw.js`), **Web Push VAPID** tự sinh khóa bền vững và **Background Simulation Ticker**.
- **M10.1:** Cơ chế **Tiếp tế khẩn Trạm 09** từ kho vật tư (chống soft-lock khi Tê liệt `10/10/10`, kèm thanh **Tiếp tế nhanh 1 chạm**) và sửa độ bền trang bị bằng `repair_kit`.

---

## [M7 → M9] — 2026-12-12 (`624b5f9` → `9b7bda2`)
### Đã thêm
- **M7 (`007_`):** Hiển thị rõ chi phí nâng cấp công trình, điều kiện mở khu vực & **bể ứng viên chiêu mộ xoay vòng 12 giờ**.
- **M8 (`008_`):** Hàng đợi thi công nâng cấp công trình & chế tạo theo thời gian mô phỏng (`station_jobs`).
- **M9:** **Xác thực Chỉ huy (`COMMANDER_PASSWORD` + cookie `HttpOnly`)**, giải ngũ Scavenger, khung chân dung 1:1, icon chế tạo, bộ ảnh nền bổ sung và cơ chế unlock audio trên Mobile.

---

## [M1 → M6.1] — 2026-12-12 (`c2f16c0` → `e2ce9fd`)
### Đã thêm
- **M1–M2 (`001_`–`003_`):** Nền tảng Trạm 09 (14 file cấu hình YAML + Zod validator, SQLite WAL, `DeterministicRng`, `EventLedger` append-only + 6 `leadership_tags`, luật `Realchill` Floor 10 / Wake 20, Khủng hoảng Giai đoạn 1 → 2, Thám hiểm 8 khu vực, Scavenger Autonomy 12h/24h, External NPCs & Balance Simulator).
- **M3–M4:** REST API Fastify, Web Companion phong cách **Tactical Dossier** (mực nâu / giấy Sepia), Việt hóa 100%, Docker/Dockge & CI GHCR.
- **M5–M6.1 (`004_`–`006_`):** Tốc độ mô phỏng `1x–100x` + đồng hồ đếm ngược đồng bộ, nhạc nền playlist `.mp3`, Tab Chế tạo, Di sản & `Corpse Beacon`, Nhật ký hành trình theo mốc thời gian thực và **đóng băng ETA chuyến đi khi `WAITING_ORDER`**.
