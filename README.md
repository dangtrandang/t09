# Tần Số Cuối — Trạm 09

**Trạm 09** là game quản lý sinh tồn hậu tận thế chạy trên web. Người chơi điều hành một căn cứ, giữ ổn định các nguồn lực, nâng cấp công trình, trang bị và điều phối đội Scavenger tới những khu vực nguy hiểm để tìm vật tư, giải quyết sự cố và khám phá bí mật. Trạng thái thế giới được lưu bền vững trong SQLite; giao diện web và máy chủ cùng dùng một nguồn dữ liệu.

> **Ghi chú hội thoại:** mọi phòng chat gameplay (thẩm vấn, thương lượng, hòa giải, cư dân và Scavenger) dùng chung `DialogueModal`. Marker nội bộ LLM như `[DELTA:s,p]`, các biến thể có `s:`/`p:` hoặc dấu `=`, cùng `[SUGGEST:...]`, được parse ở backend và ẩn khỏi bong bóng chat; UI cũng lọc phòng thủ các tin nhắn cũ đã lưu.

> **Tình trạng dự án (`M18B` — Simplified Repair/Salvage Economy, Progression Fixes & Consistent Expedition Simulation):** bản hiện tại gồm game server Fastify/TypeScript & React web companion đã đơn giản hóa và hoàn thiện kinh tế bảo dưỡng trang bị tại Trạm (tự bảo dưỡng nền đồ `> 0` độ bền khi ở Trạm, giữ dự trữ tối thiểu `5` Phế liệu và giảm giá thật `workbench.repair_discount_pct` `15%→60%`; mỗi món trang bị có đúng **1 nút `Sửa` gọn** bằng nguyên liệu thô — mòn nhẹ `≤ 6` chỉ tốn `1` nguyên liệu chính — hoặc **`Phục hồi`** bằng `Bộ đồ nghề` khi gãy `0`; nút **`Sửa cả bộ`** dùng 1 `Bộ đồ nghề` quỹ `45`/`56` điểm san đều cho cả bộ đang mặc; **Tháo rã trang bị dư `Salvage`**; phạt `-25%` chỉ số khi độ bền `< 25%`), gỡ mâu thuẫn tiến trình (`decoded_tapes`, `rad_suit`, `map_fragment` dispatch boost, `stim_coffee`, chế đồ `power_cost = 0` khi mất điện), đồng nhất mô phỏng Expedition & Chiến đấu (loot chính roll tại `EXPLORE`, Blind Vault vào balo & có thể tử vong thật, `FIGHT` nhánh `DEFEATED` + điểm yếu Bestiary, `COUNTERMEASURE` không farm Tinh thạch, `RETREAT` quay về thật, `NEGOTIATE` nộp từ balo, xạ chia chặng & tử vong dội lên `Unrest`/`Perception`/Tinh thần), giữ nguyên tối ưu 60 FPS (`M18A`, tách `/api/catalogs`, lệnh 1-trip, khóa P0), SQLite migrations (`001`–`033`), dữ liệu game YAML (`19` file), **`76` ảnh minh họa** (74 `.webp` + 2 bản đồ chiến thuật `.jpg`), Docker image workflow và bộ test (`45` files / `164` tests). Xem chi tiết tại [CHANGELOG.md](CHANGELOG.md).

## Mục lục

- [Bắt đầu chơi](#bắt-đầu-chơi)
- [Vòng lặp gameplay](#vòng-lặp-gameplay)
- [Quản lý Trạm 09](#quản-lý-trạm-09)
- [Đội Scavenger và thám hiểm](#đội-scavenger-và-thám-hiểm)
- [Đe dọa, thời tiết và NPC](#đe-dọa-thời-tiết-và-npc)
- [Các tab và giao diện](#các-tab-và-giao-diện)
- [Hội thoại và thẩm vấn](#hội-thoại-và-thẩm-vấn)
- [Thời gian mô phỏng và quản trị](#thời-gian-mô-phỏng-và-quản-trị)
- [Âm nhạc nền](#âm-nhạc-nền)
- [Ứng dụng PWA và Thông báo đẩy (Web Push)](#ứng-dụng-pwa-và-thông-báo-đẩy-web-push)
- [Phát triển và kiểm thử](#phát-triển-và-kiểm-thử)
- [Docker, Dockge và GHCR](#docker-dockge-và-ghcr)
- [Cấu hình, dữ liệu và migrations](#cấu-hình-dữ-liệu-và-migrations)
- [API chính](#api-chính)
- [Cấu trúc repository](#cấu-trúc-repository)
- [Giới hạn đã biết](#giới-hạn-đã-biết)

## Bắt đầu chơi

### Chạy bằng Docker Compose

Yêu cầu Docker Engine và Docker Compose. Trong production, đặt `ADMIN_TOKEN` thành chuỗi bí mật mạnh, duy nhất; không giữ giá trị mẫu trong `compose.yaml`. Để bảo vệ giao diện Bàn chỉ huy và các route gameplay API bằng mật khẩu, cấu hình thêm `COMMANDER_PASSWORD` (hoặc biến tương thích `OWNER_PASSWORD`). Không commit secret thật vào Git.

```powershell
$env:ADMIN_TOKEN = "thay-bang-chuoi-bi-mat-dai-va-ngau-nhien"
$env:COMMANDER_PASSWORD = "mat-khau-chi-huy-tuy-chon"
docker compose pull
docker compose up -d
```

Mọi tùy chọn RSS/LLM trong Compose/.env chỉ là **fallback khởi tạo** khi chưa lưu cấu hình Web; để trống vẫn chạy bình thường bằng fallback nội bộ. Sau khi lưu qua `/admin`, SQLite là nguồn ưu tiên và thay đổi có hiệu lực ngay, không cần sửa `.env` hoặc restart container. API key chỉ nhập tại Web UI và không được trả về nguyên văn.

```dotenv
RSS_ENABLED=0
LLM_ENABLED=0
RSS_FEEDS=https://vnexpress.net/rss/tin-moi-nhat.rss
LLM_PROVIDER=openai
LLM_API_KEY=
LLM_BASE_URL=
LLM_MODEL=
COMMANDER_PASSWORD=
```

`WEATHER_LAT`, `WEATHER_LON`, `WEATHER_LOCATION` là fallback vị trí thời tiết. Cấu hình chính được quản lý trong **Quản trị → Thế giới sống — RSS Thời tiết, Tin tức & LLM** (`/admin`): bật/tắt RSS và LLM, chọn preset/tọa độ, quản lý & **Test nguồn RSS** (RSS 2.0 & Atom), chọn rõ 3 chuẩn provider (**Google Gemini** mặc định `https://generativelanguage.googleapis.com/v1beta`, **OpenAI** mặc định `https://api.openai.com/v1`, và **OpenAI-Compatible** cho 9Router/OpenRouter/Ollama/proxy), bấm **Tải danh sách Model** từ endpoint (`/models`), lưu/xóa API key, và gọi **Test kết nối LLM** trực tiếp. Cấu hình lưu bền vững trong SQLite (`app_settings`) và áp dụng ngay; GET không trả raw key, chỉ trả trạng thái đã lưu và giá trị che. POST không ghi đè key đã lưu nếu ô key rỗng; chỉ thao tác xóa mới xóa key.

```powershell
docker compose ps
docker compose logs -f t09
```

Endpoint health check là `/health`. Volume `./data:/app/data` giữ tiến trình khi container được tạo lại hoặc nâng image. Sao lưu thư mục `data` trước khi nâng cấp hoặc thao tác quản trị có tính phá hủy.

### Chạy trực tiếp từ source

Yêu cầu Node.js 22 trở lên (workflow CI kiểm thử với Node 24).

```powershell
npm ci
npm run validate:config
npm run typecheck
npm test
npm run build
npm start
```

Mặc định server nghe ở `0.0.0.0:3000`, database ở `data/t09.sqlite` (trừ khi đặt `DB_PATH`). Mở `http://localhost:3000`. Có thể chọn host/cổng/database qua biến môi trường `HOST`, `PORT`, `DB_PATH`.

Để phát triển frontend bằng Vite, chạy server API riêng và frontend dev server:

```powershell
npm run dev:web
```

Vite được cấu hình trong `web/vite.config.ts`; khi build production, tài nguyên frontend được đóng vào `dist/public` và Fastify phục vụ cùng server.

## Vòng lặp gameplay

1. **Giữ Trạm hoạt động:** cân bằng Nước, Lương thực, Điện và Phòng thủ; đầu tư các công trình sản xuất và mở khóa khu vực.
2. **Chuẩn bị đội:** chọn Scavenger phù hợp, bảo đảm HP/thể lực và trang bị còn độ bền.
3. **Lập lệnh thám hiểm:** chọn một trong tám khu vực, đọc mức rủi ro, thời gian, chiến lợi phẩm dự kiến và các điều kiện mở khóa.
4. **Xử lý sự kiện:** khi Scavenger gặp sự cố, Commander chọn hành động trong Khay Việc Cần Ký. Nếu hết cửa sổ chờ, Autonomy quyết định dựa trên tính cách, tình trạng và vật tư có sẵn, sau đó tạo báo cáo.
5. **Thu hồi kết quả:** nhận loot, xem nhật ký hành trình và báo cáo; trang bị rơi tại Corpse Beacon có thể được thu hồi bởi chuyến đi sau.
6. **Mở rộng căn cứ:** nâng cấp Radio, Máy Lọc Nước, Vườn Thủy Canh, Bàn Chế Tạo và Lưới Pin/Phòng Thủ để tiến sâu hơn.

Game dùng seed xác định cho các kết quả mô phỏng. Với cùng seed, input và trạng thái, các phép rút ngẫu nhiên trong engine được tái lập; các sự kiện quan trọng được ghi trong `event_ledger`.

## Quản lý Trạm 09

### Tài nguyên và Tê liệt

- **Nước, Lương thực, Điện & Áp lực dân số/công trình (`M15`):** tiêu hao Nước & Lương thực mỗi ngày scale theo tỷ lệ `1:3` (`4 + round(Scavenger × 1.5 + Cư dân × 0.8)`); tiêu hao Điện scale theo tổng **tải điện công trình (`4 + tổng power_upkeep_per_day`)**. Dự báo sản lượng / tiêu hao / chênh lệch ròng (`+X / -Y`) hiển thị trực tiếp ngay trên thanh **Tài nguyên & Áp lực Trạm 09**.
- **Phòng thủ (`defense`):** chỉ thay đổi bởi hành động/sự kiện và các công trình/cư dân gia cố. Trần `defense_max` tự đồng bộ theo cấp `Lưới Pin & Phòng Thủ` (`solar_grid` Cấp 1–10) cộng `Pháo Đài Cửa Hầm` (`bunker_fortification` Cấp 1–10). Trần Nước/Lương/Điện mặc định `100` và mở rộng lên tới `500` nhờ `Kho Dự Trữ Trung Tâm` (`storage_depot` Cấp 1–10).
- **Tự hồi phục thụ động tại Trạm (`Passive Base Recovery`, `010_m11_passive_recovery.sql`):** Scavenger còn sống đang ở trạng thái `IDLE` tại Trạm tự hồi theo đồng hồ mô phỏng, không mất phần lẻ ở tốc độ `1x–100x`: **Thể lực `+6/giờ`** (+bonus từ `Doanh Trại Thực Địa`), **Máu `+2/giờ`** (+bonus từ `Trạm Xá Boong-ke`), **Tinh thần `+2/giờ`** (tới ngưỡng `80`), và **Nhiễm xạ `-2/giờ`** (cộng hiệu quả từ `Trạm Xá Boong-ke`, tạm dừng khi `water_stasis`).
- **Thời gian thi công & hàng đợi chế tạo:** nâng cấp công trình và chế tạo tại Xưởng chạy theo đồng hồ mô phỏng (`station_jobs`), mỗi loại xử lý tối đa 1 công việc tại một thời điểm. Chi phí/nguyên liệu được trừ ngay khi khởi chạy; chế tạo item mất khoảng **1–10 phút cho một mẻ đơn** tùy độ phức tạp. Có thể chọn **1–20 món trong một mẻ**; thời gian và nguyên liệu tăng theo số lượng; thành phẩm nhận khi job hoàn tất.
- **Sàn sinh tồn & Tiếp tế khẩn (`resupply`):** Heartbeat giữ Nước/Lương thực/Điện không tụt dưới 10 chỉ bởi tiêu hao nền. Khi tài nguyên thiếu/Tê liệt, người chơi có thể nạp trực tiếp từ kho vật tư (`clean_water` +12 Nước, `canned_food` +12 Lương thực, `battery_cell` +15 Điện, `energy_core` +40 Điện) bằng **1 chạm đề xuất nhanh** trên đầu màn hình hoặc nạp lẻ — không bị khóa bởi Tê liệt và tự bật lại công trình ngay khi chạm ngưỡng hồi phục `20`.
- **Stasis/Tê liệt:** từng tài nguyên có trạng thái khóa riêng. Tài nguyên chạm 10 có thể kích hoạt khóa tương ứng; cần hồi lên ngưỡng 20 để gỡ.
- Công trình hư hại hoặc nhiễm bẩn giảm hiệu suất cho tới khi được sửa; **toàn bộ 11 công trình nâng cấp từ Cấp 1 → 10**, và mọi công trình khác không thể vượt cấp **Trung Tâm Chỉ Huy Trạm 09 (`command_core`)**.

### Công trình (11 công trình — Nhà Chính + 5 khởi đầu + 5 xây mới, Cấp 1 → 10)

| Công trình | Vai trò & Lý do nâng cấp |
| --- | --- |
| Trung Tâm Chỉ Huy (`command_core`) | **Nhà Chính (World Tier 1 → 10):** quyết định trần cấp cho toàn bộ 10 công trình khác & trần **Thức Tỉnh Bậc I → X**, tăng thưởng chất lượng Loot (`+0% → +90%`), mở khóa sinh vật bậc cao và tăng sức mạnh địch ngoài vùng (`+0% → +200%`). |
| Trạm Radio (`radio_station`) | Mở khóa khu vực cấp `1 → 4`, tăng cơ hội phát hiện Blind Vault và tăng tỷ lệ người sống sót tìm tới cửa hầm. |
| Máy Lọc Nước (`water_purifier`) | Tạo Nước (`5 → 86/ngày` ở Cấp 1–10) để gánh áp lực tiêu thụ khi đông dân/quân; cấp cao hỗ trợ khử xạ. |
| Vườn Thủy Canh (`hydroponic_garden`) | Tạo Lương thực (`5 → 86/ngày` ở Cấp 1–10) để nuôi đội Scavenger và cộng đồng boong-ke mở rộng. |
| Bàn Chế Tạo (`workbench`) | Mở công thức cấp `1 → 4`, giảm chi phí sửa chữa theo cấp và hỗ trợ chế tạo theo mẻ `1–20` món. |
| Lưới Pin & Phòng Thủ (`solar_grid`) | Tạo Điện (`7 → 95/ngày`) gánh tải điện toàn Trạm và mở rộng trần Phòng thủ. |
| Khu Trú Ẩn Dân Cư (`living_quarters`) | Xây từ Cấp 0 → 10: mở rộng chỗ ở Cư dân từ nền `6` lên tối đa **`72` Cư dân** (giữ đúng tỷ lệ `1:3`) và tăng Niềm tin cộng đồng. |
| Doanh Trại Thực Địa (`barracks`) | Xây từ Cấp 0 → 10: mở rộng quân số Scavenger từ nền `3` lên tối đa **`24` Scavenger** và tăng tốc hồi Thể lực tại Trạm. |
| Trạm Xá Boong-ke (`medical_bay`) | Xây từ Cấp 0 → 10: tăng hồi Máu tự nhiên, hiệu quả y tế, khử xạ và **cộng `+3%/cấp` tỉ lệ thành công Đột phá Thức Tỉnh (tối đa `+30%`)**. |
| Kho Dự Trữ Trung Tâm (`storage_depot`) | Xây từ Cấp 0 → 10: mở trần kho dự trữ Nước / Lương thực / Điện từ `100` lên tối đa `500`. |
| Pháo Đài Cửa Hầm (`bunker_fortification`) | Xây từ Cấp 0 → 10: mở thêm trần Phòng thủ và tự động hồi phục Phòng thủ mỗi ngày. |

Chi phí nâng cấp, thời lượng thi công/chế tạo, hiệu suất, hiệu ứng thời tiết, công thức và vật phẩm đặt trong `config/*.yaml`; giao diện Admin có thể xem nội dung cấu hình máy chủ đang nạp. Tab **Trạm 09** hiển thị hiệu quả cấp kế tiếp, chi phí nâng cấp/sửa chữa/gia cố, lượng đang có, phần thiếu, thời gian thi công (kèm đồng hồ đếm ngược khi đang nâng cấp) và lý do khóa thao tác (ví dụ đang nâng cấp công trình khác, thiếu tài nguyên hoặc Tê liệt Điện).

## Đội Scavenger và thám hiểm

### Nhân sự (`R / SR / SSR`, Nội tại & Người Thức Tỉnh)

Mỗi Scavenger sở hữu **chỉ số trần & thực chiến riêng** (`max_hp`, `max_stamina`, tốc độ hành quân `speed_pct`, chiến lực nền `base_combat_power`, thưởng loot `loot_bonus_pct`), **Hạng phẩm chất (`R` / `SR` / `SSR`)**, **Nghề nghiệp** (đủ 12+ modifier thực chiến từ `config/backgrounds.yaml`: tốc độ `courier`, leo trèo & né phục kích `night_guard`, hồi máu +30% & tự hồi sau chuyến an toàn `field_medic`, giảm 25% hao mòn + tăng 25% sửa đồ + tốn 3 nước nghỉ `mechanic`, tăng 25% đồ điện & giảm rủi ro Trạm Biến Áp `electrician`), **Trait** (định hướng tự quyết Autonomy) và **Nội tại riêng (`Perks`)** (8 nội tại như *Bản năng săn mồi*, *Khắc tinh bào tử*, *Bóng ma đô thị*, *Bàn tay thợ rèn*, *Sơ cứu chiến trường*, *Chân chạy đường dài*, *Cộng hưởng Tinh thạch*, *Ý chí sắt thép*).

- **Người Thức Tỉnh 10 Bậc (`Bậc I → X`) & Sổ Tay Sinh Vật (`Bestiary`, `M15`):**
  - **Sổ Tay Sinh Vật & Địch Thủ (12 loài × 4 bậc, Fog-of-War):** gồm 4 Thú Biến Dị, 4 Thực Vật Biến Dị và 4 Phiến Quân (`config/bestiary.yaml`). Chủng loài chỉ mở khóa hồ sơ đặc tính, điểm yếu và vật phẩm rơi sau khi đội chạm trán ngoài thực địa. Tỉ lệ rớt Tinh thạch gắn theo **4 bậc sinh vật**: **Bậc I Thường (`12%`) · Bậc II Biến dị nặng (`35%`) · Bậc III Đầu đàn (`70%`) · Bậc IV Ác chủng APEX (`100%`, mở từ World Cấp 3+)** khi `FIGHT` (Phiến quân `0%`).
  - **Kỳ ngộ 3 chặng theo tỷ lệ xác suất thực tế (`M15.2`):** mỗi chuyến thám hiểm roll độc lập ở **Đường đi (25% hành trình — 35% nổ kỳ ngộ)**, **Tại điểm thám hiểm (55% — theo `encounter_chance` khu vực / Blind Vault / 25% khoang khuất)** và **Đường về (82% — 30% nổ kỳ ngộ)**; tối đa 2 lần tạm dừng `WAITING_ORDER`/chuyến, các chặng êm ả không spam nhật ký hành trình.
  - **Đột phá Thức Tỉnh Bậc I → X (`POST /api/actions/station/awaken`):** mở khóa dần theo cấp `Trung Tâm Chỉ Huy Trạm 09`, tỉ lệ thành công nền `75% → 15%`, cộng **`+3%/cấp Trạm Xá Boong-ke` (tối đa `+30%`)**, **`+5%/+10%` cho hạng `SR/SSR`** và **`+8%` Pity sau mỗi lần thất bại** (trần `95%`). Thất bại tiêu hao vật tư và chịu phản phệ (`-18 HP` sàn `>= 15`, `+12 Xạ`, `-6 Tinh thần`).
- **Quân số & Tỷ lệ dân cư `1:3`:** Khởi đầu **2 Scavenger hạng `R`** (trần nền `3`) đi cùng **6 Cư dân Trạm** (trần nền `6`). Mở rộng theo lộ trình Cấp 1–10 qua **Doanh Trại Thực Địa (`3 → 24` Scavenger)** và **Khu Trú Ẩn Dân Cư (`6 → 72` Cư dân)**. Bể chiêu mộ xoay vòng **4–6 ứng viên** mỗi 12 giờ (`R 84% · SR 13.5% · SSR 2.5%`). Nhân sự đang `IDLE` có thể **giải ngũ** (giữ tối thiểu 1 người sống, trả trang bị về kho).

Trang bị gồm **5 ô vị trí cố định** (tối đa **1 món / ô**, chuẩn hóa ở `019_m14_7_gear_slots.sql`): **Vũ khí (`weapon`)**, **Mũ / Mặt nạ (`helmet`)**, **Giáp / Áo (`armor`)**, **Giày / Ủng (`boots`)** và **Phụ kiện (`accessory`)**, hiển thị dạng **Lưới 5 ô** bấm chọn trực tiếp món cùng loại từ kho. Drop có affix theo công dụng slot: **vũ khí luôn cộng Lực**, **mũ/giáp luôn có Kháng xạ**, **giày luôn có Né hoặc tốc độ**, **phụ kiện luôn có Loot hoặc Đồ hiếm**; affix phụ chỉ lấy trong nhóm phù hợp, không còn giày cộng Lực hay vũ khí chỉ có chỉ số tiện ích. Độ hiếm quyết định số affix và độ bền tối đa `28 / 36 / 46 / 60`; hao mòn thực tế `3–5` (+Tier) mỗi chuyến và thêm `5–9` (+Tier) khi giao tranh (`2–4` khi rút lui). Độ bền về 0 làm trang bị tạm mất hiệu lực, không xóa vật phẩm; hỗ trợ sửa lẻ hoặc **Sửa tất cả trang bị hư hại** (`POST /api/actions/station/repair-all-gear`) bằng `repair_kit` (tăng thêm `+25%` hiệu quả khi có Thợ cơ khí).

### Tám khu vực

| Tier | Khu vực | Thời lượng cấu hình | Điều kiện chính |
| --- | --- | ---: | --- |
| 1 | Khu Tập Thể Cũ | 15 phút | Radio cấp 1 |
| 1 | Chợ Đầu Mối Hoang | 20 phút | Radio cấp 1 |
| 2 | Bệnh Viện Dã Chiến | 30 phút | Radio cấp 2 |
| 2 | Trạm Biến Áp | 35 phút | Radio cấp 2, cần Mảnh bản đồ |
| 3 | Hầm Metro Ngập Nước | 45 phút | Radio cấp 3, cần Mặt nạ lọc khí |
| 3 | Cảng Container | 55 phút | Radio cấp 3, cần Mảnh bản đồ |
| 4 | Phòng Thí Nghiệm Nghiên Cứu | 75 phút | Radio cấp 4, cần Đồ bảo hộ chống xạ |
| 4 | Tháp Phát Sóng | 90 phút | Radio cấp 4 và yêu cầu manh mối/cốt truyện |

Thời lượng và yêu cầu chính thức được định nghĩa trong `config/zones.yaml` (bảng trên là hướng dẫn tổng quan). Khu vực chưa mở khóa sẽ nêu điều kiện cụ thể, chẳng hạn cấp Radio tối thiểu hoặc vật phẩm cần có trong kho. Với Trạm Biến Áp, Mảnh bản đồ là điều kiện sở hữu và **không bị tiêu hao** khi điều động. Các pha chuyến đi gồm di chuyển ra ngoài, khảo sát, quay về và chờ nhận kết quả. Sự cố có thể tạm dừng hành trình và yêu cầu Commander chọn phương án; khi `WAITING_ORDER`, ETA hành trình được đóng băng. Cửa sổ FIELD mặc định 12 giờ, STRATEGIC 24 giờ. Khi kỳ ngộ được tự quyết, game tạo báo cáo Autonomy gồm vấn đề, thời gian chờ, lý do, hành động và kết quả/hậu quả.

### Hy sinh và Corpse Beacon

Nhân sự có thể hy sinh ngoài thực địa khi HP cạn. Trạm, kho, bản đồ và NPC không bị xóa cùng nhân vật. Trang bị rơi được lưu thành tín hiệu di vật tại khu vực tử nạn; một nhân sự khác có thể quay lại khu đó và hoàn thành chuyến trở về an toàn để thu hồi. Tab tưởng niệm hiển thị nghề, nơi/thời điểm tử nạn khi có dữ liệu, thông tin chuyến cuối và trạng thái di vật.

## Đe dọa, thời tiết và NPC

  - **Kỳ ngộ thực địa & Bậc Đột Biến (`config/combat_p2.yaml`, `M14.7 & M14.11`):**
  - Mọi cá thể địch gặp ngoài thực địa đều mang **Bậc Đột Biến riêng (`Cá thể Thường ×1.0` / `Biến dị nặng ×1.45` / `Đầu đàn ×1.95`)** kèm độ nguy hiểm địa hình; giao tranh liều lĩnh với `Biến dị nặng` / `Đầu đàn` khi thiếu giáp hoặc HP thấp có **nguy cơ tử vong thật** (để lại `Corpse Beacon`).
  - **Giao tranh (`FIGHT`):** rủi ro HP & hao mòn trang bị cao (`5–9` độ bền + Tier), mang lại `120%` loot khu vực + chiến lợi phẩm trực tiếp: *Thú biến dị* rơi **Mô biến dị + Phế liệu**, *Thực vật biến dị* rơi **Thảo dược đột biến + Vải bạt**, *Phiến quân* rơi **Phế liệu + Đồ hộp + Cell pin + Linh kiện + Mảnh bản đồ** (+35% Trang bị Random Stat); **Tinh thạch dị biến** chỉ rớt từ Thú/Thực vật theo bậc đột biến (**Thường `15%` · Biến dị nặng `45%` · Đầu đàn `85%`**).
  - **Không spoil hệ quả ẩn:** Mọi thẻ lựa chọn (Kỳ ngộ, Két Sắt Mù, Sóng ngắn, Người xin trú, Xung đột nội bộ) chỉ hiển thị **chi phí trả trước** và bối cảnh/tương quan rủi ro — Trạm trưởng tự đọc, phân tích thiệt hơn và ra quyết định.
- **Ba hệ đe dọa:** Thú Biến Dị, Thực Vật Biến Dị và Phiến Quân Lang Thang. Áp lực tích tụ có thể tạo các manh mối báo trước, sau đó mở Crisis; hàng đợi Crisis được giới hạn và có thời gian hồi riêng.
- **Khủng hoảng & Thủ Trạm 2 lớp (`M14.2`):**
  - Khi áp lực chạm ngưỡng cảnh báo (`FORESHADOW_1/2`), người chơi có thể bấm **Phòng ngừa sớm (`MITIGATE_THREAT`)** ngay trên Khay Việc Cần Ký để giảm áp lực và tích lũy **giảm chấn phòng ngừa (`prepared_mitigation_pct`, tối đa 60%)**.
  - Khi Khủng hoảng bùng phát, `CombatResolver` xử lý tuần tự **2 lớp tách bạch** (không cộng thẳng `defense + combat_power`): **Lớp 1 (Vòng ngoài)** dùng `defense` và giảm chấn để cản phá, quyết định hao Phòng thủ và xác suất làm công trình bị `DAMAGED` (Thú/Phiến quân) hoặc `CONTAMINATED` (Thực vật, giảm 50% sản lượng, không hạ cấp); **Lớp 2 (Nội tuyến)** huy động Scavenger `IDLE` (`hp > 30`, có trang bị còn độ bền) cùng cư dân Bảo vệ (`assignedGuardCount`) và Y tế giảm thương tích — tuân thủ bất biến *Base Defender Safety* (`hp >= 15`, không chết khi thủ nhà) và sàn tài nguyên `>= 10`. Khủng hoảng Phiến Quân có cửa sổ mềm 36h; quá hạn trượt lên Giai đoạn 2, không tự động xử thua.
- **Thời tiết động (M13):** modifier thời tiết tác động thực tế lên thời lượng, loot, thể lực, nhiễm xạ, chiến đấu và áp lực đe dọa; bảng Lợi/Hại được hiển thị ở thanh chỉ huy và modal lập lệnh. RSS thời tiết/Open-Meteo, RSS tin tức và LLM là side-channel tùy chọn, mặc định tắt; mọi fetch ngoài transaction, có timeout/cache và fallback YAML xác định.
- **RSS News + LLM Facts-first:** khi bật cấu hình, tin RSS có thể tạo bản tin radio và lựa chọn kỳ ngộ Trạm 09 theo archetype đã kiểm soát; LLM chỉ viết nội dung trong giới hạn, còn engine quyết định hiệu ứng. RSS/LLM lỗi hoặc tắt thì dùng template/fallback, không làm gián đoạn game loop.
- **Story Tapes:** kho 8 chương tuyến truyện “Ngày Tắt Lưới”, giải mã tuần tự bằng băng ghi âm và Điện; không nhập lore thủ công.
- **Blind Vault:** khám phá có lựa chọn ảnh hưởng HP, nhiễm xạ, vật phẩm/trang bị; lựa chọn chờ lệnh được nối tiếp chuyến đi và payload `SEALED` không lộ qua Admin.

- **Event Ledger:** lưu sự kiện, điều kiện, seed, kết quả và hệ quả để hỗ trợ kiểm tra lịch sử.

## Các tab và giao diện

Giao diện chính chia thành:

- **Thanh chỉ huy đầu trang (`M14.10`):** hợp nhất toàn bộ **4 Tài nguyên Trạm 09 (`Nước / Điện / Lương thực / Phòng thủ`)** kèm **biến động ròng/ngày (`+Trạm · +Dân · -Tiêu thụ`)**, pill sức chứa **Scavenger / Cư dân**, ngăn **Chi tiết áp lực ▾** (phân rã tiêu thụ theo đầu người, đóng góp cư dân và tải điện công trình), nút thao tác 1 chạm (**Tiếp tế nhanh**, **Gia cố phòng thủ**, **Phát sóng gọi dân**) và ngăn **Nạp lẻ từng món ▾** thu gọn mặc định; bản tin thời tiết, nhạc nền và cài đặt thiết bị/PWA.
- **Trạm 09 (`M15`):** banner **Trung Tâm Chỉ Huy Trạm 09** (World Tier 1 → 10) và lưới **10 công trình** đồng bộ 100% ảnh minh họa `.webp` mực nước Sepia (`720×540`) với hỗ trợ bấm phóng to toàn màn hình (Lightbox). *(Nút dev `Chạy nhịp sinh tồn` nằm gọn trong `/admin`.)*
- **Hệ thống thị giác Hồ sơ mở & Typography Tiếng Việt (`M15.1–M15.2`):** dùng cặp font hỗ trợ đầy đủ dấu tiếng Việt (**`Lora`** + **`JetBrains Mono`**), loại bỏ tình trạng đóng hộp 4 cạnh lồng nhau trên thẻ con/KPI/chip, nguyên liệu hiển thị trực tiếp **icon + tên + số lượng** không nền màu bọc thừa, tách rõ **3 tầng phân cấp** (`.stamp` chỉ cho khẩn cấp/phán quyết · `.status-tag` cho trạng thái thường · `.meta-note` cho metadata/bộ đếm), lưới nút responsive chuẩn trên tablet/mobile, và bổ sung đầy đủ **chân dung / tranh hiện trường** cho Tư pháp, Xung đột nội bộ, Cảnh báo sớm, Người xin trú và Phiếu kết quả chuyến đi thu gọn.
- **Đội ngũ:** hiển thị dải **Sức chứa & Hướng dẫn mở rộng** ngay đầu tab, cùng bốn sub-tab **Đội hình hiện tại** (badge Hạng `R/SR/SSR`, nhãn giới tính **Nam / Nữ**, **Chiến lực thực chiến tổng**, **Danh sách Kiểm kê Trang bị 5 vị trí dạng sổ cái gọn sạch**, **nút Điều trị 1 chạm có icon**, Nội tại, **Đột phá Người Thức Tỉnh Bậc I → X** & giải ngũ), **Cư dân Trạm** (hỗ trợ đủ 5 trạng thái vòng đời `ACTIVE / DEAD / MURDERED / EXILED / LEFT`, phản ứng cư dân thân thiết & **Hồ sơ cư dân đã rời / đã khuất**), **Chiêu mộ** và **Di sản · Đã hy sinh**. Avatar Scavenger trong Đội ngũ, Khay Cần Ký và báo cáo hành trình dùng chung quy tắc `portrait_key` → ID Scavenger để giữ đúng một chân dung.
- **Khu vực:** lưới khu vực, loot/rủi ro/điều kiện mở khóa và modal lập lệnh thám hiểm gọn sạch (`M13.14` — chọn trực tiếp trên lưới 2 cột nhân sự **Sẵn sàng tại Trạm**, dải riêng cho nhân sự **Đang chờ chỉ thị / Đang quay về**, ẩn nhân sự đã hy sinh, kèm bảng lợi/hại thời tiết và thời gian/thể lực/xạ dự kiến).
- **Chế tạo:** mở đầu bằng **tranh minh họa Xưởng chế tạo (`workbench.webp`)** kèm cấp bàn và trạng thái vận hành; kho vật tư có **icon SVG riêng cho cả 19 vật phẩm/nguyên liệu**, nút xem nhật ký nhập/xuất kho, **Kho Trang bị dạng thẻ 2 cột có 4 bộ lọc** (`Trong kho` / `Đang mang` / `Cần sửa` / `Tất cả`) và nút **`Sửa tất cả trang bị`**. Công thức có nút chọn số lượng theo mẻ (**1–20 món**, nút tăng/giảm và **Max**); UI hiển thị tổng nguyên liệu, điện, thời gian và thành phẩm của mẻ.
- **Tư pháp (`M14.8 & M14.10`):** tab chuyên biệt gọn nhẹ gồm **3 bước súc tích** (không wall-of-text): **2 vật chứng hiện trường**, **đối chất 3 người liên quan** với lời khai 1 câu đúng `witness_knowledge[]` và **phán quyết 1 chạm** dạng pill; xoay vòng đều 4 loại án (`Trộm cắp`, `Phá hoại`, `Tuồn tin`, `Ẩu đả`) và tự khép **Án treo** sau **72 giờ** nếu quá hạn.
- **Thế giới & Sổ cái:** **Sổ Kiểm Kê Vật Tư & Tài Nguyên** (đối soát minh bạch mọi biến động Tiêu hao `-` / Thực nhận `+` kèm số `Trước → Sau`, tự xóa sạch hoàn toàn khi Reset thế giới), **Bản sắc Trạm 09 (`Station Identity`)**, **Hồi kết mở "Ngày Tắt Lưới" tại Tháp Phát Sóng**, **8 NPC lang thang bên ngoài** (Bác sĩ Mai, Lão Hùng, Quạ Đỏ, Kỹ sư Toàn, Bà Bảy Hạt Giống, Thầy Minh Khảo Cổ, Cô Vy Đưa Thư, Ông Tư Thợ Rèn — đủ 8 chân dung mực nước Sepia, tối đa 4 đề nghị giao dịch xoay vòng/ngày), hồ sơ Blind Vault, kho 8 chương Story Tapes và lưu trữ Sóng ngắn Đài 09.
- **Khay Việc Cần Ký:** điện tín, báo cáo chuyến đi, **Phiếu kết quả xử lý Sóng ngắn**, thẻ **Hồ sơ Điều tra & Tư pháp**, **Người xin trú (`WANDERER_ARRIVAL`)**, **Xung đột nội bộ Trạm 09**, **Cảnh báo sớm (`MITIGATE_THREAT`)**, **Tín hiệu Đài 09 có đếm ngược sống `MM:SS`**, Crisis, thẻ **CHỜ CHỈ THỊ** (`M13.12–M13.14` — khung **Split-Diagonal VS Clash** cắt chéo `54% → 46%` trùng khít vệt sáng SVG, chất tướng `R/SR/SSR`, nút xổ **`Balo đã loot: X món ▾`** gom đồ thật trước khi đụng độ với 3 mức cược trực tiếp `Giao tranh 100% + độc quyền / Đối sách bỏ ~35% balo giữ ~65% / Rút lui bỏ 100% balo`, ảnh minh họa Kho niêm phong) và báo cáo Autonomy.
- **Quản trị & Mô phỏng (`/admin`, `M14.10`):** **Bảng Tổng quan Vận hành & Tỷ lệ Cân bằng Game** (`GET /api/admin/telemetry` hiển thị chỉ số thế giới live, tỉ lệ chiêu mộ `R/SR/SSR`, tỉ lệ rớt Tinh thạch `T1–T4`, độ khó chiến đấu, hao mòn trang bị & công thức áp lực tài nguyên), điều khiển thời gian/Heartbeat, kịch bản thử (kèm bộ chọn loại án xoay vòng), kiểm thử Thời tiết & Giờ trong ngày, cấu hình RSS/LLM, xem **17 hồ sơ YAML** và **Đặt lại thế giới sạch 100%** (xóa sạch Sổ cái vật tư, điểm Bản sắc, Điện tín cũ, đồng hồ mô phỏng & khởi tạo lại 4 Scavenger `R` chuẩn `50/50/55/25`).

Giao diện có thanh điều hướng mobile và được kiểm tra responsive. Playlist nền có nút bài trước/kế tiếp, phát lặp theo danh sách và báo lỗi rõ khi không thể tải/phát âm thanh.

## Hội thoại và thẩm vấn

- Sáu loại phòng đối thoại dùng chung một modal: thẩm vấn vụ án, tối hậu thư, hòa giải xung đột, thương lượng NPC, chat cư dân và chat Scavenger.
- LLM có thể trả marker trạng thái nội bộ như `[DELTA:-4,p:-12]` hoặc `[DELTA:s=-4,p=-12]`; marker chỉ dùng để cập nhật cảm xúc/điểm thuyết phục, không hiển thị cho người chơi.
- Luồng SSE giữ marker lại trước khi render; parser backend chấp nhận dạng chuẩn và các biến thể `:`/`=`. Lớp lọc UI còn che marker trong lịch sử cũ để tránh làm lộ format prompt.
- Gợi ý câu hỏi tiếp theo `[SUGGEST: ...]` cũng được tách khỏi nội dung nhập vai và hiển thị dưới dạng nút gợi ý.

## Thời gian mô phỏng và quản trị

Đồng hồ game được lưu theo UTC milliseconds; UI trình bày theo giờ địa phương. Admin có các mức `1x`, `2x`, `5x`, `20x`, `100x` và các nút tua `+1h`, `+6h`, `+12h`, `+24h`, `+36h`. Đây là công cụ kiểm thử/mô phỏng, nên cần dùng cẩn trọng trên thế giới đang chơi thật.

Trang quản trị tại `/admin` yêu cầu token khi máy chủ được cấu hình `ADMIN_TOKEN`. Token quản trị được lưu trong `localStorage` của trình duyệt hiện tại. Nếu chạy production mà thiếu biến này, các route quản trị bị khóa; nếu sử dụng, hãy thay giá trị mặc định trong Compose bằng secret riêng, không chia sẻ qua ảnh chụp/log và không commit secret vào Git.

**Xác thực chỉ huy (`COMMANDER_PASSWORD`):** Khi đặt biến môi trường `COMMANDER_PASSWORD` (hoặc fallback `OWNER_PASSWORD`), toàn bộ giao diện Bàn chỉ huy và các endpoint `/api/state`, `/api/risk`, `/api/actions/*`, `/api/audio/*`, `/api/push/*` được khóa sau màn hình **TRẠM 09 — XÁC THỰC CHỈ HUY**. Phiên đăng nhập dùng HMAC-SHA256 trong cookie `t09_commander` (`HttpOnly`, `SameSite=Strict`, thời hạn 12 giờ, tự bật `Secure` trên HTTPS/`x-forwarded-proto: https`) và hỗ trợ header `x-commander-token`. Thanh đầu trang hiển thị nút **Khóa Trạm** để đăng xuất khi bật mật khẩu; khi bỏ trống biến này, web mở trực tiếp cho môi trường phát triển/kiểm thử.

Các thao tác **Đặt lại thế giới** xóa tiến trình hiện tại và tạo seed mới; thao tác không thể hoàn tác. Sao lưu database trước khi dùng.

## Âm nhạc nền

Các file âm thanh được đặt tại `web/public/assets/audio/`. Server liệt kê `.mp3`, `.ogg`, `.wav` qua `GET /api/audio/tracks` theo thứ tự tên file ổn định, cả ở development lẫn Docker. Danh sách track được tải trước ngay khi mở ứng dụng và `audio.play()` được gọi đồng bộ trong thao tác người dùng để tương thích Mobile (Chrome Android / Safari iOS). Khi trình duyệt chặn autoplay ban đầu, bộ phát tự gắn cơ chế **Unlock-on-first-touch** (`pointerdown` / `keydown`) và ghi nhớ trạng thái bật/tắt, bài hát, âm lượng trong `localStorage`; nút trước/kế tiếp cho phép đổi bài thủ công, tự chuyển bài khi kết thúc, và giao diện luôn báo trạng thái/lỗi trung thực nếu không tải hoặc không phát được âm thanh.

## Ứng dụng PWA và Thông báo đẩy (Web Push)

Trạm 09 hỗ trợ cài đặt dạng **Progressive Web App (PWA)** lên màn hình chính Android/iOS (`web/public/manifest.webmanifest`, `web/public/icons/*.png`, Service Worker `web/public/sw.js`) và đẩy thông báo **Web Push (VAPID)** theo thời gian thực ngay cả khi người chơi không mở tab trình duyệt:

- **Service Worker, Tối ưu Ảnh & Khí quyển Thời tiết/Ngày-Đêm 2 lớp (`M11`, `M13.10` & `M13.11`):**
  - Toàn bộ **49 ảnh minh họa** trong `web/public/assets/sketches/` đã được tối ưu sang **`.webp`** (tổng **`2.56 MB`**, `0` lỗi 404 cascade nhờ danh mục ảnh tĩnh trong `resolver.ts` và `decoding="async"`), gồm đủ `10/10` công trình, `8/8` NPC lang thang, `8/8` khu vực, `3/3` đe dọa, `1/1` Station, `9` chân dung Scavenger gốc và `10` chân dung Scavenger đa dạng (`diverse_01` → `diverse_10`) ghép `portrait_key` tự động khớp giới tính & tránh trùng mặt trong bể chiêu mộ 12h.
  - `TopCommandBar` tích hợp lớp `WeatherAtmosphereLayer` **2 tầng riêng biệt** (tầng không khí/ánh sáng `z-index: 0` có blur nhẹ theo chu kỳ Bình minh / Ban ngày / Hoàng hôn / Ban đêm + đèn bàn ban đêm, và tầng hạt/vệt mưa/tuyết/tia nắng/sóng nhiễu `z-index: 1` **tuyệt đối không blur** sắc nét bằng mắt thường; cả 2 tầng dùng `mask-image` gradient tan mượt hoàn toàn vào nền giấy `#EAE2D0` và tôn trọng `prefers-reduced-motion`).
  - Server bật nén HTTP toàn cục (`@fastify/compress`: `zstd`/`br`/`gzip`) cho JSON/JS/CSS và trả header **`Cache-Control: public, max-age=604800`** (7 ngày) cho `/assets/sketches/*`.
  - `sw.js` dùng **Network-only** tuyệt đối cho `/api/*`, `/assets/audio/*`, `/health`, `/sw.js` (`Cache-Control: no-cache`), **Cache-first** (`t09-sketches-v1`) cho ảnh `.webp`, và **Network-first** nhẹ cho app shell để tránh dính state cũ khi Update trên Dockge.
- **Auto-VAPID bền vững:** Server hỗ trợ biến môi trường tùy chọn `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Nếu để trống, server tự sinh cặp khóa VAPID ở lần khởi động đầu tiên và lưu bền vững vào bảng `app_settings` trong SQLite (`009_m10_push.sql`), không bị mất khóa khi restart/update container trên Dockge.
- **Background Simulation Ticker:** Server chạy vòng lặp nền tuần tự qua cùng mutex `withWriteLock` và `syncTimeline(simNow)` (mỗi ~`20s` ở tốc độ `1x`, hoặc ~`2s` khi `time_scale > 1`). Khi phát sinh kỳ ngộ `CHỜ CHỈ THỊ`, Autonomy nộp báo cáo 5 phần, Scavenger về tới Trạm / hy sinh, Khủng hoảng mới / trượt lên Giai đoạn 2, tài nguyên chạm Tê liệt (`<= 10`), hoặc hoàn tất nâng cấp/chế tạo, server đẩy thông báo tiếng Việt đúng 1 lần/sự kiện (`push_dispatched_keys`) và tự xóa các subscription đã hết hạn (`404`/`410 Gone`).
- **Điều khiển trên UI:** Bấm nút **`⚙ Thiết bị`** trên thanh chỉ huy đầu trang để mở ngăn cài đặt gồm nút **Cài App lên máy** (bắt `beforeinstallprompt` của Chrome Android), công tắc **Thông báo đẩy** và nút **Gửi thử**.

## Phát triển và kiểm thử

Cài dependencies đúng lockfile:

```powershell
npm ci
```

Các lệnh thường dùng:

| Lệnh | Tác dụng |
| --- | --- |
| `npm run validate:config` | Kiểm tra cú pháp YAML và liên kết ID cấu hình. |
| `npm run typecheck` | TypeScript strict typecheck, không phát sinh build output. |
| `npm test` | Chạy toàn bộ Vitest suite. |
| `npm run build` | Build web static và compile backend vào `dist`. |
| `npm run dev:web` | Khởi chạy Vite dev server cho frontend. |
| `npm run simulate:balance` | Chạy mô phỏng audit cân bằng. |
| `npm start` | Chạy server đã build. |

Trước khi đẩy thay đổi, quy trình chuẩn chạy `validate:config`, `typecheck`, `test`, `build`, `simulate:balance` và kiểm tra Chrome CDP (Desktop `1440px` & Mobile `375px`, gồm cả `tools/m14_cdp_check.mjs` xác nhận 0 lỗi 404/runtime, không tràn ngang, thanh 4 tài nguyên hợp nhất + ngăn nạp lẻ thu gọn, 10 công trình `.webp`, 8 NPC lang thang `.webp`, Tab Tư pháp rút gọn 2 vật chứng/3 nhân chứng + đếm ngược 72h, Sơ đồ 5 ô trang bị + Silhouette, 19 icon vật tư, nút Điều trị 1 chạm, nút Sửa tất cả, 5 khu cư dân, chân dung khớp giới tính & zero-spoiler). Test bao phủ migration, state/engine, timeline, API, xác thực, M11/M12, M13–M13.11 và **trọn bộ M14 (`M14.1–M14.11`)**, cùng PWA/Web Push; hiện có **115 tests trên 32 file**. Migrations hiện tại từ `001_init.sql` đến `020_m14_8_gender_and_case_deadline.sql`; migration tiếp theo bắt đầu `021_`. Không sửa migration đã chạy trên production.

## Docker, Dockge và GHCR

Repository có `Dockerfile` multi-stage: build frontend/backend ở stage Node, sau đó tạo runtime image. `compose.yaml` dùng `ghcr.io/dangtrandang/t09:latest`, mount `./data:/app/data`, health check `/health` và restart policy.

GitHub Actions workflow `.github/workflows/docker-publish.yml` chạy khi push lên `main` hoặc chạy thủ công (`workflow_dispatch`). Gate trước build image thực hiện `npm ci`, `validate:config`, `typecheck`, `npm test`; chỉ khi pass mới build/push GHCR với tag nhánh `latest` và SHA. Khi workflow publish xong, Dockge có thể kéo image mới:

```powershell
docker compose pull
docker compose up -d
```

Trong UI Dockge, thao tác Update cần kéo image mới; nếu workflow chưa thành công, registry vẫn giữ image cũ. Kiểm tra run trong tab Actions và image/tag trên GHCR trước khi nâng production. Không dùng `docker compose down -v` nếu muốn giữ database.

## Cấu hình, dữ liệu và migrations

- **Gameplay/config:** `config/*.yaml`, được load/validate lúc server khởi động. Thay đổi config phải qua `npm run validate:config`.
- **Database:** SQLite; mặc định local là `data/t09.sqlite`, container dùng `/app/data/realchill.db`.
- **Migrations:** hiện tới `020_m14_8_gender_and_case_deadline.sql` (M14.8 thêm `gender` cho Scavenger/Cư dân/Ứng viên/Người xin trú, tự sửa khớp chân dung & thêm `deadline_utc_ms` 72h cho vụ án); migration tiếp theo bắt đầu `021_`. Các migration cũ là lịch sử schema; không sửa ngược migration đã triển khai.
- **Logs:** `docker compose logs`; Event Ledger là lịch sử sự kiện trong DB, không thay thế backup.
- **Backup:** dừng/đóng băng ghi nếu có thể rồi sao lưu file SQLite cùng các file `-wal`/`-shm` khi tồn tại, hoặc dùng SQLite backup API thích hợp. Không đặt database production trong container filesystem không có volume.

## API chính

Các route hiện hành nằm trong `src/api/app.ts` (không nhầm với API versioned trong tài liệu thiết kế cũ):

| Route | Mục đích |
| --- | --- |
| `GET /health` | Health check (công khai). |
| `GET /api/auth/status`, `POST /api/auth/login`, `POST /api/auth/logout` | Kiểm tra trạng thái khóa, đăng nhập bằng `COMMANDER_PASSWORD` và đăng xuất (công khai). |
| `GET /api/state` | Đồng bộ timeline rồi trả trạng thái thế giới, trạm, đội, chuyến đi, queue, loot và catalogs. |
| `GET /api/risk?scavengerId=…&zoneId=…` | Tính preview rủi ro chuyến đi. |
| `GET /api/audio/tracks` | Danh sách file playlist. |
| `GET /api/push/vapid-public-key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`, `POST /api/push/test` | Lấy khóa công khai VAPID, đăng ký/hủy thiết bị nhận Web Push và gửi tín hiệu thử nghiệm. |
| `POST /api/actions/dispatch` | Cử nhân sự đi thám hiểm. |
| `POST /api/actions/order` | Trả lời sự kiện hiện trường. |
| `POST /api/actions/heartbeat` | Chạy nhịp sinh tồn thủ công. |
| `POST /api/actions/station/*` | Công trình (`building` — xây mới từ Cấp 0, nâng cấp, sửa chữa, gia cố phòng thủ), phát sóng Radio gọi người sống sót (`broadcast-call`), tiếp tế khẩn 1 chạm/lẻ (`resupply`), sửa độ bền trang bị (`repair-gear`, `repair-all-gear`), chế tạo (`craft`), trang bị 5 ô (`equip`), hồi phục (`heal`, `rest`), đột phá Người Thức Tỉnh (`awaken`), chiêu mộ (`recruit`), giải ngũ (`discharge`) và phát sóng hồi kết Tháp Phát Sóng (`ending-broadcast`). |
| `POST /api/actions/residents/:id/assign`, `POST /api/actions/wanderers/:id/resolve`, `POST /api/actions/conflicts/:id/resolve`, `POST /api/actions/cases/:id/*` | Phân công 5 vai trò cho cư dân boong-ke, duyệt người xin trú, xử lý 5 nhóm xung đột nội/ngoại trạm, và điều tra `Case Facts` (`inspect`, `question`, `verdict`). |
| `POST /api/actions/crisis/:id/resolve`, `POST /api/actions/threat/:system/mitigate` | Giải quyết Khủng hoảng qua `CombatResolver` 2 lớp và triển khai phòng ngừa sớm (`MITIGATE_THREAT`) khi có dấu hiệu cảnh báo. |
| `/api/admin/ingest-settings` (GET/POST), `/api/admin/llm/models` (POST), `/api/admin/llm/test` (POST), `/api/admin/rss/test` (POST) | Đọc/lưu RSS + LLM bền vững trong SQLite, tải danh sách model từ Google Gemini / OpenAI / OpenAI-Compatible, kiểm thử kết nối LLM và nguồn RSS/Atom; GET không trả API key nguyên văn, key rỗng giữ key cũ, chỉ `clear_api_key: true` mới xóa. Bảo vệ bằng `ADMIN_TOKEN` (nếu cấu hình) và Commander auth. |
| `/api/admin/*` | Điều khiển mô phỏng, cấu hình, thống kê Blind Vault; `/api/admin/world-feeds` tương thích cấu hình RSS/LLM/địa điểm cũ và `/api/admin/weather/refresh` làm mới tín hiệu. Cần token nếu máy chủ cấu hình `ADMIN_TOKEN`. |

Schema body/validation là nguồn chính xác cho từng lệnh; xem `src/api/app.ts` và component tương ứng. API Admin không nên public trực tiếp ra Internet mà không có reverse proxy/TLS và secret mạnh.

## Cấu trúc repository

```text
.
├── .github/workflows/     # CI gate và publish image GHCR
├── config/                # YAML game data: zones, items, threats, weather, NPCs…
├── src/
│   ├── api/               # Fastify routes, bootstrap và state projection
│   ├── db/                # SQLite connection và migrations
│   ├── engine/            # Expedition, autonomy, heartbeat, station, world…
│   ├── config/            # Loader/validator cho YAML
│   └── sim/               # Mô phỏng cân bằng
├── tests/                 # Vitest regression và engine/API tests
├── tools/                 # Kiểm tra CDP/headless và công cụ phát triển
├── web/
│   ├── src/               # React UI, components, hooks và styles
│   └── public/assets/     # Ảnh, âm thanh và static assets
├── Dockerfile
├── compose.yaml
└── package.json
```

## Giới hạn đã biết

- RSS/LLM không phải dependency bắt buộc của game loop và mặc định tắt; không kỳ vọng nội dung động từ nguồn ngoài nếu chưa cấu hình/tích hợp.
- `time_scale` và tua giờ là công cụ mô phỏng mạnh. Timeline tuần tự xử lý các mốc nhân quả và đóng băng ETA Expedition trong `WAITING_ORDER`; vẫn nên sao lưu database trước khi thử nghiệm tua thời gian dài trên thế giới đang chơi thật. Báo lỗi kèm seed, phase, thời gian mô phỏng và log liên quan để có thể tái lập.
- Local development dùng dữ liệu database tách biệt với volume production. Không copy database live vào test hoặc chạy reset trên nhầm instance.
- **Bộ tranh minh họa (`web/public/assets/sketches/`):** Đã hoàn tất **49 ảnh `.webp` tối ưu (`2.56 MB`, 0 lỗi 404)** theo chuẩn mực nước Sepia (`ASSET_STYLE_GUIDE.md`), gồm đủ `1/1` Station, `8/8` Khu vực, `4/4` Scavenger khởi đầu, `5/5` nghề tuyển mới (`electrician`, `field_medic`, `courier`, `mechanic`, `night_guard`), `10/10` chân dung Scavenger đa dạng (`diverse_01`–`diverse_10`), `8/8` External NPCs, `3/3` Hệ đe dọa và `10/10` Công trình. Các vật phẩm chế tạo dùng bộ icon SVG nét mực đồng bộ (`CraftOutputIcon.tsx`).
- `GAME_BUILD_SPEC.md` là tài liệu thiết kế/lịch sử rộng hơn; README này mô tả route, lệnh và cách deploy theo repository hiện tại.

## Giấy phép và nội dung

Chỉ thêm hình ảnh, nhạc và nội dung mà dự án có quyền sử dụng. Nếu phân phối repository hoặc Docker image công khai, hãy bổ sung giấy phép phù hợp cho mã nguồn và ghi attribution/điều khoản riêng cho mọi tài sản bên thứ ba.
