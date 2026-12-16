# T09 — TRẠM 09: BẢNG ĐIỀU PHỐI TASK & LỘ TRÌNH NÂNG CẤP (`M11` → `M16`)

> **Tài liệu tối cao (Source of Truth):** Mọi thiết kế, schema, logic mô phỏng và văn bản đều phải tuân thủ bất biến tại [00-T09-MASTER-CORE.md](00-T09-MASTER-CORE.md), đối chiếu cùng [01-world-design.md](01-world-design.md), [Gamecore.md](Gamecore.md), [GAME_BUILD_SPEC.md](GAME_BUILD_SPEC.md) và [12file.md](12file.md).

---

## 1. Trạng thái Hiện tại (Current Status)

- **Nhánh Git & Commit mới nhất:** `main` @ `cef93d6` (`M15.3` — Open Ledger UI, Vietnamese typography, scene/portrait art & 3-leg encounter rates)
- **Các mốc đã hoàn tất (`M1` → `M15.3`):**
  - `M1–M4`: Core Engine (SQLite WAL, Deterministic RNG, Append-only Event Ledger + 6 `leadership_tags`, Floor 10 / Wake 20 hysteresis, Threat/Crisis Stage 1→2, Scavenger Autonomy 12h/24h, External NPCs, 14 YAML configs + Zod validator).
  - `M5–M6.1`: Web Companion (Sepia Bunker Dossier), Timeline FSM đóng băng ETA khi `WAITING_ORDER`, Nhật ký hành trình theo thời gian, Tab Chế tạo, Di sản (`Corpse Beacon`) & Audio playlist.
  - `M7–M8`: Hiển thị chi phí nâng cấp & điều kiện mở khu vực, bể ứng viên tuyển mộ xoay vòng 12h (`recruit_pool_candidates`), hàng đợi thi công nâng cấp & chế tạo theo thời gian thực (`station_jobs`).
  - `M9`: Xác thực Chỉ huy (HttpOnly cookie), giải ngũ Scavenger, chân dung 1:1, icon chế tạo, unlock audio trên mobile.
  - `M10–M10.1`: Android installable PWA, VAPID Web Push + Background timeline ticker, Tiếp tế Trạm 09 từ kho (kèm thanh gợi ý 1-click) & sửa độ bền trang bị bằng `repair_kit`.
  - `M11–M14.11`: WebP optimization (`@fastify/compress`, 7d cache), Passive Base Recovery, Scavenger `R/SR/SSR` + Awakening risk/pity, Weather 5 modifiers + RSS/LLM Web Config + Sổ Kiểm Kê Vật Tư + FX 2 lớp, Cư dân Boong-ke, Combat 2 lớp, Xung đột nội bộ, Tư pháp `Case Facts`, Bản sắc Trạm 09 & 3 hồi kết Tháp Phát Sóng.
  - `M15–M15.3`: Nhà Chính `command_core` World Tier 1–10, 11 Công trình Cấp 1–10, Thức Tỉnh 10 bậc, Tỷ lệ 1:3 (`2→24` : `6→72`), Sổ Tay Sinh Vật 12 loài × 4 bậc Fog-of-War, Kỳ ngộ 3 chặng theo xác suất (`35% / zone_chance+25% / 30%`), Đại tu thị giác Hồ sơ mở (`83→21` border 4 cạnh, 3 tầng dấu mộc, bỏ nền màu nguyên liệu), cặp font chuẩn tiếng Việt (`Lora` + `JetBrains Mono`), đồng bộ hình ảnh/chân dung & Danh sách kiểm kê trang bị 5 dòng.
- **Database Migration cuối cùng hiện có:** `src/db/migrations/026_m16_lifecycle_family.sql`
  - **Bắt buộc:** Mọi migration mới tiếp theo bắt đầu `027_` trở đi. Không sửa các migration `001_`–`026_` đã áp dụng.
- **Trạng thái Ảnh minh họa (`web/public/assets/sketches/`):**
  - Đã hoàn tất **`68` ảnh `.webp` (`< 4.5 MB`)** — gồm thêm **`5` ảnh hiện trường/sự cố `M15B.1`** (`crimes/murder_scene.webp`, `crimes/sabotage_theft.webp`, `events/ultimatum_protest.webp`, `events/internal_conflict.webp`, `events/wanderer_gate.webp`, `< 70 KB/ảnh`), `11/11` công trình, `12/12` Bestiary, `8/8` NPC lang thang, `8/8` khu vực, `3/3` đe dọa, `19` chân dung (`0` lỗi 404).

---

## 2. Đang thực hiện & Bàn giao (Handover Notes)

> *Cập nhật khu vực này mỗi khi bắt đầu, tạm dừng giữa chừng hoặc kết thúc một phiên làm việc để phiên sau tiếp nối không bị đứt mạch.*

- **Ngày cập nhật:** 2026-12-16
- **Trạng thái hiện tại:** Roadmap M1–M16 đã hoàn tất; đang nghiệm thu thay đổi cân bằng xạ và chế tạo theo mẻ. `validate:config`, `typecheck`, `npm test` (45 files / 164 tests) và `build` đều PASS. Chrome CDP xác nhận stepper hiện diện, hai viewport không tràn ngang và không có 404/runtime; tuy nhiên script kết thúc mã lỗi do không xóa được thư mục profile tạm trên Windows (`EPERM`), và phép bấm tăng trong fixture hiện báo `×1` nên cần rà lại trước khi coi UI increment đã được chứng minh.
  - Migration `026_m16_lifecycle_family.sql`: mở rộng `age BETWEEN 0 AND 95`, thêm `life_stage` (`INFANT`/`CHILD`/`ADULT`/`ELDER`), `health`, `illness_state` (`NONE`/`SICK`/`CRITICAL`), `illness_days`, `is_pregnant`, `pregnancy_partner_id`, `pregnancy_due_day`, `child_matures_at_day`, `parent_ids_json`, `birth_traits_json`, `last_aged_day`; mở rộng `resident_relationships` thêm `PARTNER`/`PARENT`/`CHILD`.
  - Vòng đời cư dân: lão hóa (+1 tuổi/3 ngày sinh tồn), bệnh tật (`SICK → CRITICAL`) kèm thẻ cảnh báo ở `Khay Việc Cần Ký` & nút `Điều trị` 1 chạm (hoặc tử vong tự nhiên `DEAD` khi bỏ mặc/tuổi cao `>= 80t`), kết đôi `PARTNER` (`affinity >= 35`) → mang thai `3 ngày` → sinh bé F2 `INFANT` (khóa phân công lao động, tiêu hao nước/lương nhẹ `0.4`) → `5 ngày` trưởng thành `ADULT` mang nội tại **`Sinh trong Boong-ke`** (`bunker_born`).
  - UX & Tư pháp: thay 5 nút phân công lặp lại trên thẻ Cư dân thành 1 `<select>` dropdown gọn 1 dòng; bỏ chữ cũ `RealChill` / `Tê liệt` / `(RESTITUTION)`; bấm vào thẻ `Án đã khép` mở **Modal Hồ sơ Vụ án Lưu trữ** xem đầy đủ ảnh hiện trường, nạn nhân, vật chứng, lời khai, phán quyết & hung thủ thực sự; bổ sung Web Push cho bé F2 chào đời / bệnh nguy kịch / qua đời tự nhiên & 4 nút QA `/admin`.
- **Trạng thái `ASSETS-M15` + `M15B.1`:** **HOÀN TẤT `68` file `.webp` (`< 4.5 MB`)**, `0` lỗi 404.
- **Cân bằng drop trang bị:** affix được giới hạn theo slot; vũ khí bắt buộc `combat_power`, mũ/giáp bắt buộc `rad_resist`, giày bắt buộc `evasion` hoặc `speed_boost`, phụ kiện bắt buộc `loot_bonus` hoặc `rare_find`. Affix phụ cùng nhóm hợp lý và vẫn giữ số affix theo độ hiếm; test deterministic kiểm tra nhiều seed.
- **Test/Build lần này:** config validation PASS (19 YAML) · typecheck PASS · full suite PASS (46 files / 167 tests) · build PASS.
- **Bổ sung 2026-12-16 — Nhiễm xạ & chế tạo theo mẻ:** giảm xạ cấu hình ở 8 zone; tăng hồi xạ thụ động tại Trạm lên `-2/giờ` (dừng khi `water_stasis`); tăng `rad_away` lên `-45` xạ / `+10` HP và nới công thức `craft_rad_away_bio` xuống Workbench cấp 1. API/UI hỗ trợ mẻ `1–20`, cộng dồn nguyên liệu/điện/thời lượng và hiển thị số thành phẩm. Full checks PASS (45 files / 164 tests); CDP layout pass nhưng thao tác increment chưa được xác minh, cleanup lỗi `EPERM`.
- **Điều chỉnh thời gian chế tạo 2026-12-16:** rút thời gian item đơn từ `10–60` phút xuống `1–10` phút tùy độ phức tạp; chế tạo theo mẻ vẫn scale thời gian tuyến tính theo số lượng. Chưa commit/push phần điều chỉnh thời gian này.
- **Test / Build gần nhất:** `validate:config` PASS (19 YAML) · `typecheck` PASS · `npm test` PASS (**45/45 files, 164/164 tests**) · `npm run build` PASS. CDP xác nhận stepper hiển thị, layout desktop/mobile không tràn ngang, không 404/runtime; kiểm thử increment chưa đáng tin vì fixture trả `×1`, script cuối cùng thoát `EPERM` khi cleanup thư mục profile tạm trên Windows.

---

## 3. Quy tắc Làm việc Bắt buộc (Working Rules)

1. **Cập nhật tiến độ tức thì:** Làm xong subtask nào thì đánh dấu `[x]` ngay vào `TASKS.md` và ghi tóm tắt ngắn vào mục **Đang thực hiện & Bàn giao** trước khi kết thúc phiên.
2. **Bảo toàn bất biến T09 (`00-T09-MASTER-CORE.md`):**
   - **Realchill:** Offline không tự phá Trạm, không giết nhân sự/cư dân ở căn cứ, không xóa kho, không auto-loss Crisis.
   - **Facts-First & Deterministic:** Tuyệt đối không dùng `Math.random()` trong `src/engine/*`. LLM chỉ diễn đạt từ `Facts` đã kiểm chứng + Zod Guardrails, 100% có YAML fallback.
   - **Sync Core vs. Async Side-Channel:** Mọi thao tác mạng (RSS fetch, gọi LLM) chạy bất đồng bộ bên ngoài `db.transaction()` / `withTx()`, ghi vào bảng cache SQLite; engine chỉ đọc đồng bộ.
3. **Chất lượng, Đồng bộ Docs & Quy trình Push theo Mốc:**
   - Hoàn tất trọn vẹn từng Mốc (chạy pass sạch `npm run validate:config`, `npm run typecheck`, `npm test`, `npm run build`, kiểm tra Chrome CDP Desktop/Mobile, và `npm run simulate:balance` khi đụng tới combat/economy) → cập nhật `[x]` + `Handover Notes` trong `TASKS.md`, cập nhật `README.md` và ghi phiên bản mới vào `CHANGELOG.md` → `git commit` gọn gàng theo Conventional Commits → **`git push origin main` ngay** để kích hoạt CI/GHCR và bấm Update kiểm thử thực tế trên Dockge.

---

## 4. Lộ trình Chi tiết 4 Mốc Nâng cấp (`M11` → `M14`) & Assets

### M11 (Giai đoạn A) — UX Boong-ke, Dọn Wall-of-text & Tăng tốc Tải ảnh

> **Mục tiêu:** Cắt giảm thời gian tải giao diện & băng thông ảnh từ `16.99 MB` xuống `< 2.5 MB`, triệt tiêu chuỗi 404 cascade, gỡ thao tác dev khỏi giao diện người chơi và biến Bàn chỉ huy thành giao diện gọn, dễ quét mắt (không wall-of-text).

- [x] **`M11.1` — Chuyển đổi 28 ảnh `sketches/` sang `.webp` & loại bỏ 404 cascade**
  - **Nội dung:**
    - Chuyển toàn bộ 28 ảnh hiện có (`18 .jpg` 1152×864 / 864×1152 và `10 .png` 320×320) sang định dạng `.webp` tối ưu kích thước hiển thị thực tế sao cho **tổng dung lượng toàn thư mục `< 2.5 MB`**.
    - Sửa `web/src/assets/resolver.ts`: loại bỏ cơ chế thử mù 3 đuôi `['webp', 'png', 'jpg']` gây 2–6 request 404 tuần tự; chỉ định rõ định dạng chuẩn `.webp` (hoặc manifest ảnh hợp lệ cho các slot đã có).
    - Thêm `decoding="async"` (và giữ `loading="lazy"`) trong `web/src/components/SketchFrame.tsx`.
  - **File dự kiến:** `web/public/assets/sketches/**/*`, `web/src/assets/resolver.ts`, `web/src/components/SketchFrame.tsx`.
  - **Tiêu chí hoàn thành (DoD):** Tổng dung lượng `web/public/assets/sketches/` `< 2.5 MB`; mở tất cả 5 tab không phát sinh 404 ảnh thừa (trừ 2 slot `mechanic`/`night_guard` chưa sinh hoặc đã có fallback hợp lệ không bắn 404 lặp).

- [x] **`M11.2` — Nén HTTP (`@fastify/compress`) & `Cache-Control` 7 ngày cho ảnh**
  - **Nội dung:**
    - Cài và đăng ký `@fastify/compress` trong `src/api/app.ts` để nén gzip/brotli cho API JSON và static assets văn bản (JS/CSS/HTML).
    - Cấu hình `@fastify/static` (hoặc hook `onSend`) trả `Cache-Control: public, max-age=604800` (7 ngày) cho `/assets/sketches/*` (giữ `no-cache` cho `/sw.js` và `/manifest.webmanifest`).
    - Cân nhắc bổ sung chiến lược cache-first / stale-while-revalidate gọn cho `/assets/sketches/*` trong `web/public/sw.js` (nếu phù hợp, không ảnh hưởng cập nhật app shell).
  - **File dự kiến:** `package.json`, `package-lock.json`, `src/api/app.ts`, `web/public/sw.js`.
  - **Tiêu chí hoàn thành (DoD):** Response `/api/state` và JS/CSS có `Content-Encoding: gzip|br`; response `/assets/sketches/*.webp` trả đúng header `Cache-Control` 7 ngày (`max-age=604800`); test API kiểm tra header pass.

- [x] **`M11.3` — Làm sạch Tab `Trạm 09`, gom `PwaPushPanel` & sửa bug `defense_max` của `solar_grid`**
  - **Nội dung:**
    - Gỡ hoàn toàn nút dev `Chạy nhịp sinh tồn` khỏi Tab `Trạm 09` (`web/src/components/ActivityDossier.tsx`); chỉ giữ nút này trong `AdminConsole.tsx`.
    - Di chuyển `PwaPushPanel` ra khỏi phần thân Tab `Trạm 09`, đưa vào ngăn/popover `⚙ Thiết bị` gọn gàng trên `TopCommandBar.tsx` (giữ đủ tính năng Cài App, Bật/Tắt Push, Gửi thử).
    - Làm gọn nút `Gia cố phòng thủ`: tách hiển thị chi phí (`3 Phế liệu · 4 Điện → +8 Phòng thủ`) và lý do khóa ra ngoài thẻ `<button>` để nút ngắn gọn, rõ trạng thái.
    - Sửa bug `solar_grid`: khi `completeStationJobs()` hoàn tất nâng cấp `solar_grid` lên cấp `2/3/4` (và kiểm tra cả khi bootstrap), cập nhật lại `base_resources.defense_max = base_defense_max + defense_max_bonus` (40 + 15/30/45/60) theo `config/resources.yaml` & `config/buildings.yaml`.
  - **File dự kiến:** `src/engine/station.ts`, `src/api/app.ts`, `web/src/components/ActivityDossier.tsx`, `web/src/components/TopCommandBar.tsx`, `web/src/components/PwaPushPanel.tsx`, `web/src/style.css`.
  - **Tiêu chí hoàn thành (DoD):** Tab `Trạm 09` không còn nút `Chạy nhịp sinh tồn` và không còn khối PWA lớn ở giữa trang; nâng cấp `solar_grid` tăng đúng trần `defense_max` trong DB & UI; có unit test xác nhận `defense_max`.

- [x] **`M11.4` — Dọn Wall-of-text & sửa lỗi hiển thị trên Giao diện Chơi chính**
  - **Nội dung:**
    - `TopCommandBar.tsx`: chuyển dòng `.resource-legend` dài sang biểu tượng/tooltip `?` gọn cạnh khu vực tài nguyên; hiển thị tóm tắt bản tin radio `web_bulletin` của thời tiết hiện tại (gọn, dễ đọc).
    - `PriorityDesk.tsx`:
      - Bỏ câu giải thích luật autonomy 12h/24h lặp lại ở từng thẻ `WAITING_ORDER`.
      - Format tiếng Việt sạch cho `outcome_and_consequences` trong Phiếu Tường Trình 5 phần thay vì in raw `JSON.stringify(v)`.
      - Ẩn hoặc disable rõ ràng nút `Thương lượng (NEGOTIATE)` khi mối đe dọa không phải `roaming_raiders` (không để người chơi bấm vào rồi ăn lỗi 400).
      - Làm gọn câu mô tả trong các nút chiến thuật (`i18n.ts`).
    - `ActivityDossier.tsx`:
      - Bỏ câu lặp giải thích luật autonomy 12h/24h ở Tab `Đội ngũ` và Modal `Lập Lệnh Thám Hiểm`.
      - Chống trùng lặp cảnh báo khóa trong Modal `Lập Lệnh Thám Hiểm` (hiện 1 hộp lý do hợp nhất thay vì lặp 3 lần cùng lỗi `food_stasis`).
      - Rút gọn văn bản hướng dẫn dài ở hộp Tiếp tế khẩn, thẻ Công trình, thẻ Công thức chế tạo và hộp Corpse Beacon.
      - Gỡ khối `Kho vật tư` bị trùng ở Tab `Thế giới & Sổ cái` (giữ một nguồn duy nhất tại Tab `Chế tạo`).
  - **File dự kiến:** `web/src/components/TopCommandBar.tsx`, `web/src/components/PriorityDesk.tsx`, `web/src/components/ActivityDossier.tsx`, `web/src/lib/i18n.ts`, `web/src/style.css`.
  - **Tiêu chí hoàn thành (DoD):** Không còn `JSON.stringify` lộ ra UI; không còn lỗi khóa lặp 3 lần hay nút `NEGOTIATE` bấm vào báo lỗi 400; giao diện gọn trên cả Desktop lẫn Mobile (390px).

- [x] **`M11.5` — Kiểm thử & Nghiệm thu M11**
  - **Nội dung:** Chạy `validate:config`, `typecheck`, `test`, `build`; kiểm tra thực tế trên trình duyệt (Desktop + Mobile) về dung lượng transfer, HTTP headers, 0 console/404 thừa; commit local gọn cho `M11`.
  - **Tiêu chí hoàn thành (DoD):** Toàn bộ test pass, build xanh, xác nhận bằng số liệu đo thực tế trước khi chuyển sang `M12`.

- [x] **`M11.6` — Tự hồi phục thụ động khi Scavenger ở Trạm (`Passive Base Recovery`)**
  - **Nội dung:**
    - Bổ sung migration `010_m11_passive_recovery.sql` (lưu mốc `last_recovery_at_utc_ms` / phần dư tích lũy chính xác theo giây/phút của `simNow` để không mất phần lẻ khi chạy `1x–100x`).
    - Trong `advanceTimeline(simNow)` (`src/engine/station.ts` / `src/api/app.ts`), áp dụng hồi phục chậm theo giờ mô phỏng cho mọi Scavenger còn sống đang ở trạng thái `IDLE` tại Trạm:
      - **Thể lực:** `+6 / giờ` (kẹp trần `60` nếu đang `food_stasis`, bình thường tới trần tối đa `100`).
      - **Máu:** `+2 / giờ` (giảm một nửa còn `+1 / giờ` hoặc tạm ngừng nếu đồng thời bật cả `water_stasis` & `food_stasis`).
      - **Tinh thần:** `+2 / giờ` (hồi dần tới ngưỡng ổn định `80`).
      - **Nhiễm xạ:** `-1 / 2 giờ` (tạm ngừng khi `water_stasis` đang bật — muốn giải nhanh vẫn cần dùng Thuốc giải xạ).
    - Trên UI (`Tab Đội ngũ` & `Tab Trạm 09`), hiển thị 1 dòng trạng thái ngắn gọn kiểu *"Đang hồi phục tự nhiên tại Trạm..."* khi chỉ số nhân sự ở Trạm chưa đầy; nút `Nghỉ ngơi` / `Dùng vật tư` dùng để hồi tức thì.
    - Viết test kiểm chứng hồi phục thụ động khi tua `+4h` / `+12h`, tích lũy không mất phần lẻ và bị kẹp trần khi `food_stasis` / `water_stasis`.
  - **File dự kiến:** `src/db/migrations/010_m11_passive_recovery.sql`, `src/engine/station.ts`, `src/api/app.ts`, `web/src/components/ActivityDossier.tsx`, `tests/m11_ux_recovery.test.ts`.
  - **Tiêu chí hoàn thành (DoD):** Scavenger ở Trạm tự hồi phục đều đặn theo đồng hồ mô phỏng không bị mất phần lẻ, tuân thủ giới hạn `stasis`, UI hiển thị trạng thái gọn gàng, test pass 100%.

---

### M12 (Giai đoạn B) — Đa dạng Scavenger (`R/SR/SSR`), Người Thức Tỉnh & Lý do Chiến đấu

> **Mục tiêu:** Biến từng Scavenger thành nhân sự có cá tính thực chiến khác biệt (không còn 100/100 giống hệt nhau), mở vòng lặp săn **Tinh thạch dị biến** để đột phá **Người Thức Tỉnh**, và tạo lý do rõ ràng/đánh đổi thật giữa `FIGHT` vs `COUNTERMEASURE` vs `RETREAT` vs `NEGOTIATE`.

- [x] **`M12.1` — Migration `011_` & Mở rộng Schema/Chỉ số Đa dạng cho Scavenger (`R/SR/SSR`, `Perks`)**
  - **Nội dung:**
    - Tạo migration `src/db/migrations/011_m12_scavenger_diversity.sql` bổ sung vào `scavengers` (và `recruit_pool_candidates`):
      - Trần & chỉ số riêng: `max_hp`, `max_stamina`, `speed` (hoặc `speed_pct`), `base_combat_power`, `loot_bonus_pct`.
      - Phẩm chất & kỹ năng: `rarity` (`'R' | 'SR' | 'SSR'`), `passive_perks_json` (nội tại riêng), `awakening_stage` (`0..3` hoặc cờ `is_awakened` + cấp bậc).
    - Tạo config `config/scavenger_rarities.yaml` (hoặc mở rộng `backgrounds.yaml`) quy định biên chỉ số, tỉ lệ ra `R / SR / SSR` trong bể chiêu mộ 12h, và danh sách Nội tại (`Perks`) có hiệu ứng deterministic rõ ràng.
    - Cập nhật `bootstrapWorld()`, `resetWorld()`, `ensureRecruitPool()`, `recruitScavenger()`, `healScavenger()`, `restScavenger()`, `previewExpedition()` dùng `max_hp`/`max_stamina` riêng thay vì hardcode `100`.
    - Đồng bộ hoặc loại bỏ nhánh sinh ứng viên cũ `scavenger_candidates` (cứng 100/100) ở `expedition.ts` khi Scavenger hy sinh để thống nhất với `recruit_pool_candidates`.
  - **File dự kiến:** `src/db/migrations/011_m12_scavenger_diversity.sql`, `config/scavenger_rarities.yaml` (hoặc `config/backgrounds.yaml`), `src/config/schemas.ts`, `src/config/loader.ts`, `src/api/app.ts`, `src/engine/station.ts`, `src/engine/expedition.ts`.
  - **Tiêu chí hoàn thành (DoD):** Mỗi Scavenger có `max_hp`, `max_stamina`, tốc độ, chiến lực, khả năng loot, hạng `R/SR/SSR` và nội tại riêng; hồi máu/nghỉ ngơi chặn đúng theo `max_hp`/`max_stamina` cá nhân; migration chạy an toàn trên DB có sẵn dữ liệu cũ.

- [x] **`M12.2` — Nối `9/12` Modifier Nghề nghiệp từ `backgrounds.yaml` vào Engine thực chiến**
  - **Nội dung:** Hiện thực hóa toàn bộ modifier đang bị bỏ quên của 5 nghề trong `config/backgrounds.yaml`:
    - `courier`: `expedition_time_pct` (-15% thời gian đi), `combat_power_pct` (-10% sức chiến đấu).
    - `night_guard`: `climbing_time_pct` (+10% thời gian ở zone `needs_climbing: true`), `bad_weather_morale_bonus` (+5 tinh thần khi thời tiết xấu).
    - `electrician`: `electric_loot_bonus_pct` (+25% lượng/tỉ lệ đồ điện tử & pin).
    - `field_medic`: `med_heal_bonus_pct` (+30% hiệu quả thuốc hồi phục), `safe_trip_hp_regen` (+5 HP sau chuyến về an toàn), `extra_loot_slots` (-1 ô loot phụ).
    - `mechanic`: `durability_wear_reduction_pct` (-25% hao mòn gear), `repair_bonus_pct` (+25% hiệu quả sửa đồ), `rest_water_cost_pct` (+15% chi phí nước khi nghỉ).
  - **File dự kiến:** `src/engine/expedition.ts`, `src/engine/station.ts`, `src/engine/heartbeat.ts` (nếu cần).
  - **Tiêu chí hoàn thành (DoD):** 12/12 modifier trong `backgrounds.yaml` đều có hiệu ứng thực tế trong engine và có unit test kiểm chứng từng nghề.

- [x] **`M12.3` — Cơ chế Người Thức Tỉnh & Tinh thạch Dị biến (`mutant_crystal`)**
  - **Nội dung:**
    - Thêm vật phẩm `mutant_crystal` (**Tinh thạch dị biến**) vào `config/items.yaml` (và `i18n.ts`).
    - Xây dựng action `POST /api/actions/station/awaken` + hàm engine `awakenScavenger()` trong `src/engine/station.ts`: tiêu hao `mutant_crystal` (+ vật tư sinh học/điện tùy bậc) cho Scavenger đang `IDLE` tại Trạm để **Thức Tỉnh / Đột phá** (tăng `max_hp`, `max_stamina`, `base_combat_power`, `loot_bonus_pct`, mở khóa/nâng cấp Nội tại Thức Tỉnh; ghi nhận `SCAVENGER_AWAKENED` vào `event_ledger`).
  - **File dự kiến:** `config/items.yaml`, `config/scavenger_rarities.yaml`, `src/engine/station.ts`, `src/api/app.ts`, `web/src/lib/i18n.ts`.
  - **Tiêu chí hoàn thành (DoD):** Có vòng lặp hoàn chỉnh Săn Tinh thạch → Thức Tỉnh Scavenger → tăng sức mạnh/nội tại rõ rệt; không lỗi khi không đủ nguyên liệu hoặc nhân sự đang đi vắng.

- [x] **`M12.4` — Tái cân bằng Kỳ ngộ, Nối `combat_p2.yaml` (`rewards_on_victory`) & Sửa đánh đổi 4 phương án**
  - **Nội dung:**
    - **Chọn mối đe dọa thực địa có trọng số** theo `zone.threat_exposure` bằng `DeterministicRng` (thay vì luôn chọn cứng 1 loại địch cao nhất).
    - **Nối `combat_p2.yaml` (`force_mult`, `risk_mult`, `rewards_on_victory`) vào `resolveEncounter()`:**
      - `FIGHT` (Giao tranh trực diện): tính sức mạnh theo `base_combat_power` + nghề + nội tại + gear + `force_mult`; khi thắng rơi **phần thưởng độc quyền** đưa vào `staged_loot_json` / `staged_gear_json`:
        - *Thú biến dị (`mutant_beast`)* → `mutant_tissue` + **`mutant_crystal` (Tinh thạch)** + cơ hội rơi Gear.
        - *Thực vật biến dị (`mutant_flora`)* → `mutant_herb` + **`mutant_crystal` (Tinh thạch)** + cơ hội rơi Gear.
        - *Phiến quân (`roaming_raiders`)* → `battery_cell` / `electronic_parts` / `map_fragment` + tỉ lệ rơi **Gear Random Stat** cao.
      - `COUNTERMEASURE` (Đối sách khắc chế): tiêu hao vật tư/điện đúng `combat_p2.yaml`, giảm sát thương & hao gear, nhận phần thưởng chiến lợi phẩm ở mức an toàn (có thể thấp hơn `FIGHT` hoặc không rơi bonus hiếm bằng `FIGHT`), VÀ **trừ thật `threatDelta` âm vào `threat_states.pressure`** trong DB.
      - `RETREAT` (Rút lui): **bỏ lợi thế vô lý "về nhanh gấp đôi mà vẫn ôm 100% loot"** — rút lui bảo toàn HP/Gear nhưng phải đánh đổi thực tế: mất toàn bộ hoặc phần lớn chiến lợi phẩm đang gom (hoặc chỉ giữ một phần nhỏ tùy nội tại/chỉ số), tốn thêm thể lực hoặc tăng Threat đuổi bám nếu gặp Thú/Phiến quân.
      - `NEGOTIATE` (Thương lượng — chỉ dành cho `roaming_raiders`): **tiêu hao vật tư thật** (căn cứ `red_crow` trust), giảm sát thương về 0, **ghi nhận thật `trustDelta` vào `external_npcs`** và giảm áp lực `roaming_raiders` thật trong `threat_states`.
    - Nối thưởng encounter (`staged_loot_json`, `staged_gear_json`, `lootDelta`) vào `advanceExpedition()` & `claimExpedition()` để hiển thị rõ trong Báo cáo chuyến đi về trạm.
  - **File dự kiến:** `config/combat_p2.yaml`, `src/engine/expedition.ts`, `src/engine/crisis.ts` (hàm giảm pressure an toàn), `src/engine/autonomy.ts`.
  - **Tiêu chí hoàn thành (DoD):** `RETREAT` không còn thắng áp đảo mọi trục; `FIGHT` là nguồn chính săn `mutant_tissue`, `mutant_herb`, `mutant_crystal` và Gear; `COUNTERMEASURE` và `NEGOTIATE` có chi phí và tác động DB thật.

- [x] **`M12.5` — UI Thẻ `CHỜ CHỈ THỊ` Minh bạch Thưởng/Phạt & Hồ sơ Scavenger `R/SR/SSR`**
  - **Nội dung:**
    - Trên `PriorityDesk.tsx` (thẻ `CHỜ CHỈ THỊ`): hiển thị rõ **Loại địch + Ước lượng tương quan lực lượng + Phần thưởng độc quyền nếu Giao tranh vs Chi phí Đối sách/Thương lượng vs Cái giá nếu Rút lui** (cập nhật API `/api/state` trả `encounter_preview` từ server, giữ nguyên tắc Facts-First).
    - Trên `ActivityDossier.tsx` (Tab `Đội ngũ` & `Ứng viên chiêu mộ`): hiển thị badge Hạng **`R / SR / SSR`**, thanh `HP / max_hp`, `Thể lực / max_stamina`, tốc độ, chiến lực, thưởng loot, Nội tại nghề & Perk riêng, trạng thái **Người Thức Tỉnh** và nút Đột phá bằng Tinh thạch.
  - **File dự kiến:** `src/api/app.ts`, `web/src/components/PriorityDesk.tsx`, `web/src/components/ActivityDossier.tsx`, `web/src/lib/i18n.ts`, `web/src/style.css`.
  - **Tiêu chí hoàn thành (DoD):** Người chơi nhìn vào thẻ `CHỜ CHỈ THỊ` biết ngay tại sao nên Đánh / Dùng đối sách / Thương lượng hay Rút lui; hồ sơ từng Scavenger nhìn rõ sự khác biệt ngay từ cái nhìn đầu tiên.

- [x] **`M12.6` — Balance Simulation & Kiểm thử M12**
  - **Nội dung:** Cập nhật `src/sim/balance.ts` phản ánh công thức thật của `resolveEncounter`, chạy `npm run simulate:balance` xác nhận **Anti-Dominant Choice** (không phương án nào thống trị tuyệt đối mọi tình huống); chạy full test + build + commit local.
  - **Tiêu chí hoàn thành (DoD):** Balance simulator xác nhận không có dominant strategy; toàn bộ test & build pass.

---

### M13 (Giai đoạn C) — Thế giới sống (`RSS + LLM`) & Giải mật Cốt truyện Trạm 09

> **Mục tiêu:** Đưa thế giới bên ngoài vào đời sống thật qua RSS thời tiết & tin tức (kèm LLM chuyển thể đúng chất Trạm 09, 100% có fallback), làm thời tiết ảnh hưởng rõ rệt lên đi loot/chiến đấu, và hoàn thiện hệ thống Cốt truyện (`Story Tapes` + `Blind Vault`).

- [x] **`M13.1` — Nối đủ `5` nhóm Weather Modifier bị bỏ quên vào Gameplay & UI Bảng Lợi/Hại Thời tiết**
  - **Nội dung:**
    - Nối toàn bộ modifier trong `config/weather_p2.yaml` vào engine:
      - `loot_bonus_pct` → tác động số lượng/tỉ lệ loot chuyến đi (`expedition.ts`).
      - `expedition_time_pct` → tác động thời lượng chuyến đi (`previewExpedition` & `dispatchExpedition`).
      - `rad_per_leg_delta` → tác động nhiễm xạ tích lũy mỗi chuyến đi.
      - `stamina_cap_delta` → tác động trần thể lực hiệu dụng trong ngày.
      - `combat_modifiers` (`beastPowerPct`, `floraRadPct`, `raiderAggroPct`) → tác động vào giao tranh thực địa.
      - `threat_bias` → cộng vào áp lực `threat_states` trong `dailyWorldTick()` (khi áp lực > 0 hoặc theo drift ngày, vẫn tôn trọng cooldown & Foreshadowing Chain).
    - Hiển thị **Bảng Lợi / Bất lợi thời tiết hôm nay** (ảnh hưởng sản xuất, đi loot, tốc độ, bức xạ, mối đe dọa) gọn gàng ngay trên `TopCommandBar` (popover/drawer) và trong Modal `Lập Lệnh Thám Hiểm`.
  - **File dự kiến:** `src/engine/expedition.ts`, `src/engine/world.ts`, `src/engine/heartbeat.ts`, `src/api/app.ts`, `web/src/components/TopCommandBar.tsx`, `web/src/components/ActivityDossier.tsx`.
  - **Tiêu chí hoàn thành (DoD):** 100% modifier trong `weather_p2.yaml` có tác động thật lên chuyến đi/chiến đấu/sản xuất và hiển thị rõ lợi/hại cho người chơi trước khi cử đội đi loot.

- [x] **`M13.2` — Async Side-Channel: RSS Thời tiết thật + Fallback YAML (`weatherIngest`)**
  - **Nội dung:**
    - Tạo `src/services/weatherIngest.ts` chạy **hoàn toàn ngoài `withTx()`**: kéo RSS thời tiết (timeout 8s, giới hạn 256 KB), phân loại sang 12 mã thời tiết cố định bằng `keyword_rules` (`weather_p2.yaml`) hoặc LLM (nếu `llm_enabled=1`), lưu kết quả vào `daily_weather` (`source`: `RSS_LLM` | `RSS_KEYWORD` | `DETERMINISTIC_FALLBACK`, kèm `headline_raw_json`).
    - Đảm bảo lỗi mạng/timeout/parse RSS **không bao giờ** chặn `syncTimeline` hay `dailyWorldTick`.
    - Bổ sung Admin API & UI `/admin`: bật/tắt `rss_enabled`, cấu hình danh sách URL RSS (`rss_feeds_json`), nút `Làm mới thời tiết ngay` (`/api/admin/weather/refresh`).
  - **File dự kiến:** `src/services/weatherIngest.ts`, `src/engine/world.ts`, `src/api/app.ts`, `web/src/components/AdminConsole.tsx`, `.env.example`.
  - **Tiêu chí hoàn thành (DoD):** Mặc định `RSS_ENABLED=0`; khi bật + có feed hợp lệ, cập nhật `daily_weather` từ RSS; khi feed lỗi/timeout, rơi êm về `DETERMINISTIC_FALLBACK` và có test mock kiểm chứng.

- [x] **`M13.3` — RSS Tin tức ngoài đời + LLM Chuyển thể thành Sóng Radio & Kỳ ngộ Trạm 09**
  - **Nội dung:**
    - Tạo `src/services/llmClient.ts` (hỗ trợ cấu hình API key/model qua env, timeout chặt, mặc định `LLM_ENABLED=0`) và `src/services/newsEncounterService.ts`.
    - Luồng **Facts-First**: lấy tiêu đề/tóm tắt RSS tin tức thực tế → chuyển cho LLM chuyển thể thành:
      1. Bản tin sóng ngắn (`esp_bulletin <= 220` chars & `web_bulletin ~500` chars) mang văn phong hậu tận thế Trạm 09.
      2. **Kỳ ngộ đặc biệt (News-driven Vault Encounter)** lưu vào `blind_vault_entries` (`status='SEALED'`, `source='RSS_LLM'`) — bắt buộc đi qua **Zod Guardrails** (whitelist `item_id` trong `items.yaml`, chặn chết ngay, khóa sát thương & rarity theo Tier, chặn tràn ký tự).
    - Bổ sung công tắc `llm_enabled` & nút tạo kỳ ngộ / xem thống kê (ẩn nội dung `SEALED`) trên `/admin`.
  - **File dự kiến:** `src/services/llmClient.ts`, `src/services/newsEncounterService.ts`, `src/config/schemas.ts`, `src/api/app.ts`, `web/src/components/AdminConsole.tsx`, `.env.example`.
  - **Tiêu chí hoàn thành (DoD):** Khi tắt hoặc lỗi LLM, game vận hành 100% deterministic không crash; Zod Guardrails chặn 100% payload AI bịa item/sát thương vượt ngưỡng; Admin không bao giờ lộ `payload_json` của bản ghi `SEALED`.

- [x] **`M13.4` — Kho Băng ghi âm (`Story Tapes`) & Tuyến Cốt truyện "Ngày Tắt Lưới"**
  - **Nội dung:**
    - Tạo `config/story_tapes.yaml` (validate bằng Zod trong `loader.ts`) chứa chuỗi chương cốt truyện chính thức (tối thiểu 6–8 cuộn băng chia theo Tier 1→4, dẫn dắt bí mật Ngày Tắt Lưới tới `broadcast_tower`).
    - Sửa `decodeStoryTape()` (`src/engine/world.ts`): **tiêu hao `1 story_tape`** trong kho, tự động chọn cuộn băng kế tiếp chưa giải mã (deterministic, không trùng), lưu `tape_id` + tiêu đề + `lore_text` chuẩn vào `decoded_tapes`, ghi Ledger.
    - Sửa UI Tab `Thế giới & Sổ cái` (`ActivityDossier.tsx`): bỏ ô input tự gõ tay; thay bằng nút **Giải mã băng ghi âm** (kèm tiến độ `X/N` cuộn băng & giao diện đọc hồ sơ giải mật đẹp mắt).
  - **File dự kiến:** `config/story_tapes.yaml`, `src/config/schemas.ts`, `src/config/loader.ts`, `src/engine/world.ts`, `src/api/app.ts`, `web/src/components/ActivityDossier.tsx`.
  - **Tiêu chí hoàn thành (DoD):** Giải mã băng trừ đúng 1 `story_tape`, mở đúng chương cốt truyện kế tiếp, không còn ô gõ tay thủ công, tiến độ giải mã nối sạch với điều kiện mở `broadcast_tower`.

- [x] **`M13.5` — Hoàn thiện luồng `Blind Vault` End-to-End**
  - **Nội dung:**
    - Mở rộng `config/blind_vault_fallback.yaml` đa dạng hơn cho cả 4 Tier; khởi tạo pool `SEALED` khi bootstrap/reset (kèm bổ sung từ LLM nếu bật) để không phát hiện trùng lặp vô hạn 1 trong 3 mẫu cũ.
    - Sửa `claimBlindVault()` (`src/engine/world.ts`): áp dụng đầy đủ `hp_delta`, `radiation_delta`, `items`, và sinh `gear_items` khi có `gear_bonus_rarity` (tôn trọng sàn an toàn / không gây chết oan ngoài quy tắc).
    - Sửa luồng `WAITING_ORDER` dạng `BLIND_VAULT`: khi expedition dừng gặp Blind Vault (`expedition.ts:43`), `PriorityDesk.tsx` hiển thị đúng các trang nội dung & lựa chọn của Vault (không hiện 4 nút combat `FIGHT/COUNTERMEASURE/RETREAT/NEGOTIATE`); sau khi Commander chọn (hoặc hết hạn 24h autonomy), expedition chuyển tiếp về `RETURNING` bình thường.
  - **File dự kiến:** `config/blind_vault_fallback.yaml`, `src/engine/world.ts`, `src/engine/expedition.ts`, `src/engine/autonomy.ts`, `src/api/app.ts`, `web/src/components/PriorityDesk.tsx`, `web/src/components/ActivityDossier.tsx`.
  - **Tiêu chí hoàn thành (DoD):** Chọn phương án Blind Vault áp dụng đủ HP/Xạ/Item/Gear và giải phóng chuyến đi đang chờ lệnh; Admin chỉ xem được bộ đếm `SEALED / DISCOVERED / CLAIMED`.

- [x] **`M13.6` — Kiểm thử & Nghiệm thu M13**
  - **Nội dung:** Unit/integration tests cho 5 weather modifiers, RSS/LLM mock + fallback, Zod Guardrails, Story Tapes & Blind Vault; full gates `validate:config`, `typecheck`, `test`, `build`, `simulate:balance`; CDP 1440px/375px bao gồm thẻ Blind Vault live, đúng ba lựa chọn và thao tác resolve.
  - **Kết quả:** PASS 15 YAML; typecheck; tests (sau bổ sung test settings); build; balance simulation; CDP cả hai viewport, đúng lựa chọn Mở niêm phong / Quét cẩn trọng / Bỏ qua niêm phong, resolve thành công, không 404/runtime, không tràn ngang. `/admin` lưu RSS/LLM vào SQLite, API key không trả raw, key rỗng giữ nguyên và chỉ xóa qua xác nhận rõ.
  - **Tiêu chí hoàn thành (DoD):** 100% tests/gates và CDP pass, không regression các mốc trước.

- [x] **`M13.11` — Sổ Kiểm Kê Vật Tư (`Trước → Sau`), Nhiệm vụ Sóng ngắn Đếm ngược, Hiệu ứng Thời tiết 2 lớp Sắc nét & Sửa triệt để Copy RSS/LLM**
  - **Nội dung:**
    - Migration `015_m13_11_signal_timer_and_supply_log.sql`: thêm bảng `supply_ledger` và các cột timer (`active_choice_id`, `started_at_utc_ms`, `resolves_at_utc_ms`, `duration_sim_ms`, `pending_cost_json`) trên `world_news_signals`.
    - `src/engine/supplyLedger.ts` + ghi nhận tại `newsRssIngest`, `expedition`, `station`, `world`, `crisis`, trả `supply_history` trong `GET /api/state` & `GET /api/supply-history`; UI **Sổ Kiểm Kê Vật Tư & Tài Nguyên** (lọc nhanh `Tất cả | Sóng ngắn | Thám hiểm | Chế tạo | Giao dịch | Trạm & Kho`) trong Tab `Thế giới & Sổ cái` + nút nhảy từ Tab `Chế tạo`.
    - Nhiệm vụ Sóng ngắn minh bạch thời lượng (`10 phút` / `15 phút` / `Tức thì`), trừ chi phí đầu vào ngay, đếm ngược sống `MM:SS` (kèm thời gian thực khi `time_scale > 1`), tự roll xác suất + cộng kho + ghi Sổ Kiểm Kê + lập Phiếu kết quả + đẩy Web Push khi `simNow >= resolves_at_utc_ms` qua `advanceTimeline(simNow)`.
    - `WeatherAtmosphereLayer` tách 2 lớp riêng biệt (`.atmo-ambient-layer` `z-index: 0` + `.atmo-particles-layer` `z-index: 1` với `filter: none !important`, cả 2 cùng `mask-image: linear-gradient(...)` tan mượt vào `#EAE2D0`) + bộ chọn nhanh Thời tiết & Giờ trong ngày (`POST /api/admin/weather/override`) trên `/admin`.
    - Việt hóa 100% `choice_id` (`scan_salvage`...), dựng lại chip `+/-` cho cả phiếu cũ, bỏ `SÓNG RSS · MẪU` / `[RSS SÓNG NGẮN]`, khớp mẫu fallback theo từ khóa headline (quân sự, bão/thiên tai, đấu giá/kinh tế...) không lộ tên riêng đời thực, và hiển thị cảnh báo đỏ nêu rõ lý do lỗi LLM trên `/admin`.
  - **Tiêu chí hoàn thành (DoD):** 100% gates (`validate:config`, `typecheck`, `84/84` tests, `build`) và Chrome CDP (`1440px` & `375px`) pass.

---

### M14 (Giai đoạn D) — Dân cư Boong-ke, Xung đột Trong/Ngoài Trạm & Bản sắc Trạm 09 (Phase 3–4)

> **Mục tiêu:** Biến Trạm 09 từ một căn cứ trống thành cộng đồng sống động `4–8` cư dân có tên tuổi, phân công công việc, phòng thủ căn cứ 2 lớp thật sự, xung đột nội/ngoại trạm, điều tra `Case Facts` và Bản sắc Trạm 09 hình thành tự nhiên từ `leadership_tags`.

- [x] **`M14.1` — Schema & Hệ thống Cư dân (`residents`), Phân công Công việc & Người xin trú (`wanderers`)**
  - **Nội dung:**
    - Chốt 3 điểm Nhóm B (`01-world-design.md`): định mức tiêu hao tài nguyên của cư dân, khung 3–4 dân khởi đầu, điều kiện mở rộng sức chứa lên 8 dân.
    - Tạo migration mới (`011+`): bảng `residents` (`identity`, `personality`, `goals_json`, `needs_json`, `skills_json`, `trust`, `loyalty`, `memories_json`, `secrets_json`, `job_role`, `status`), `resident_relationships`, `wanderer_arrivals`.
    - **Vòng đời sinh/tử/trục xuất của Cư dân (`residents.status`):** hỗ trợ đầy đủ 5 trạng thái `ACTIVE` (đang sinh sống & làm việc), `DEAD` (tử vong do dịch bệnh / khủng hoảng / thủ thành thất bại), `MURDERED` (bị sát hại trong án mạng nội bộ), `EXILED` (bị Tư pháp xử trục xuất khỏi Trạm 09), và `LEFT` (chủ động rời bỏ Trạm do bất mãn kéo dài). Tuân thủ bất biến `Realchill`: tuyệt đối không tự giết dân hàng loạt chỉ vì người chơi offline.
    - Tách biệt hoàn toàn `residents` với `scavengers`. Hỗ trợ phân công 5 vai trò cốt lõi: **Kỹ thuật bảo trì**, **Y tế**, **Kho & Hậu cần**, **Trồng trọt/Lọc nước**, **Bảo vệ thủ Trạm** (`assignedGuardCount`).
    - Mô phỏng theo `Daily Heartbeat` + `event-driven` (tuân thủ `Realchill`: offline không giết cư dân). Sự kiện `WANDERER_ARRIVAL` chờ Commander duyệt nhận/từ chối.
    - UI quản lý Cư dân & Phân công trên Web Companion.
  - **File dự kiến:** `src/db/migrations/011_*.sql`, `config/residents_p3.yaml`, `src/engine/residents.ts`, `src/engine/heartbeat.ts`, `src/api/app.ts`, `web/src/components/ActivityDossier.tsx`.
  - **Tiêu chí hoàn thành (DoD):** Khởi đầu 3–4 cư dân, phát triển tối đa 8; phân công việc tạo hiệu quả thật lên Trạm 09; offline 30 ngày không giết cư dân.

- [x] **`M14.2` — Hiện thực hóa `CombatResolver` 2 lớp cho Thủ Trạm (`Defense` + `assignedGuardCount`)**
  - **Nội dung:**
    - Nâng cấp `resolveCrisis()` (`src/engine/crisis.ts`) tách thành `src/engine/combatResolver.ts` chuẩn 2 lớp theo `01-world-design.md` & `GAME_BUILD_SPEC.md`:
      - **Lớp 1 (`Perimeter`):** `base_resources.defense` vs `threat_score` (đã trừ `prepared_mitigation_pct`) quyết định mức hao `defense` và xác suất hư hại công trình (`buildings.condition = 'DAMAGED'` từ Thú hoặc `'CONTAMINATED'` từ Thực vật → giảm 50% sản lượng, không hạ level).
      - **Lớp 2 (`Active Defense`):** Scavenger đang `IDLE` tại Trạm (`hp > 30`, có gear `durability > 0`) + **`assignedGuardCount`** từ cư dân Bảo vệ (tuyệt đối **không cộng thẳng** `defense + combat_power`).
      - **Base Defender Safety:** Scavenger thủ nhà **không thể chết** (`hp >= 15`); tài nguyên kho bị trừ vẫn kẹp sàn `>= 10`.
    - Bổ sung lệnh `MITIGATE_THREAT` (phòng ngừa ở giai đoạn `FORESHADOW_1/2`) lên API & UI `PriorityDesk`.
  - **File dự kiến:** `src/engine/combatResolver.ts`, `src/engine/crisis.ts`, `src/api/app.ts`, `web/src/components/PriorityDesk.tsx`.
  - **Tiêu chí hoàn thành (DoD):** `Gia cố phòng thủ` và cư dân Bảo vệ có tác dụng rõ ràng khi thủ Trạm; công trình có thể bị `DAMAGED`/`CONTAMINATED` và sửa lại được bằng `repairBuilding`; Base Defender không bao giờ tụt dưới `15 HP`.

- [x] **`M14.3` — 5 nhóm Xung đột Nội bộ & Liên kết Xung đột Ngoài trạm**
  - **Nội dung:**
    - Xây dựng máy trạng thái xung đột nội bộ (`internal_conflicts`) phát sinh có điều kiện từ lịch sử vận hành, thiếu hụt tài nguyên, thiên vị, hoặc sức ép bên ngoài (5 nhóm: Tài nguyên, Lợi ích, Quan hệ, Tư tưởng, Quyền lực/chống đối).
    - Nối liên kết xung đột trong/ngoài trạm (VD: Phiến quân cài người / áp lực từ `red_crow` kích hoạt mâu thuẫn tư tưởng hoặc gián điệp trong Trạm).
    - Tôn trọng hàng đợi `CRISIS_PENDING` và `Realchill` (chờ quyết định Commander, không tự nổi loạn xử thua lúc offline).
  - **File dự kiến:** `src/db/migrations/012_*.sql`, `config/internal_conflicts_p3.yaml`, `src/engine/conflicts.ts`, `src/engine/world.ts`, `web/src/components/PriorityDesk.tsx`.
  - **Tiêu chí hoàn thành (DoD):** Xung đột nội bộ phát sinh có nhân quả ghi trong `event_ledger`, quyết định của Commander tạo thay đổi thật về `trust`/`loyalty`/`relationships` và gắn `leadership_tags`.

- [x] **`M14.4` — Tội phạm, Điều tra `Case Facts` & Tư pháp trên Web (Phase 4)**
  - **Nội dung:**
    - Tạo bảng `crime_cases` & engine sinh `Case Facts` bất biến trên Server trước (`victim`, `culprit`, `motive`, `opportunity`, `method`, `timeline`, `witnesses`, `evidence`, `witness_knowledge[]`, `contradictions[]`).
    - LLM (hoặc template fallback) chỉ diễn đạt lời khai theo đúng `witness_knowledge[]` — không bịa thông tin nhân chứng không chứng kiến.
    - UI Điều tra & Xét xử trên Web Companion: đọc hồ sơ bằng chứng, đối chất nhân chứng, chọn bản án (Cảnh cáo, Bồi thường, Lao động công ích, Tước quyền, Giam giữ, Trục xuất...) + cơ chế hậu quả kết án oan (giảm uy tín/trust, hung thủ thật còn tự do).
  - **File dự kiến:** `src/db/migrations/013_*.sql`, `src/engine/investigation.ts`, `src/services/witnessDialogue.ts`, `src/api/app.ts`, `web/src/components/InvestigationModal.tsx` (hoặc tab chuyên biệt).
  - **Tiêu chí hoàn thành (DoD):** Vụ án nhất quán 100% với `Case Facts`; kết án đúng và kết án oan cho hậu quả khác biệt rõ ràng và được ghi vào `event_ledger`.

- [x] **`M14.5` — Bản sắc Trạm 09 (`Station Identity`) & Đồng bộ `leadership_tags`**
  - **Nội dung:**
    - Bổ sung ghi `leadership_tags` còn thiếu trong `resolveEncounter()` (`src/engine/expedition.ts`) và toàn bộ quyết định cư dân/xung đột/tư pháp theo `config/leadership_tags.yaml`.
    - Tính toán **Bản sắc Trạm 09 (`Station Identity`)** động từ tổng hợp 6 `leadership_tags` trong `event_ledger` (Nhân đạo / Quân sự kỷ luật / Thương mại thực dụng / Độc tài kiểm soát / Chia rẽ), tác động ngược lên thái độ NPC ngoài, tỷ lệ người xin trú và phản ứng cư dân.
    - Bổ sung các mốc kết cục mở tại `broadcast_tower` phản ánh Bản sắc Trạm 09 & tiến trình giải mật Ngày Tắt Lưới.
    - **Hậu quả cộng đồng & Sổ lưu trữ cư dân đã khuất/bị trục xuất:** ghi nhận đầy đủ cư dân `DEAD` / `MURDERED` / `EXILED` / `LEFT` vào hồ sơ lưu trữ cộng đồng; xử oan hoặc trục xuất bất công làm tăng bất mãn toàn Trạm và kéo theo phản ứng tức thì từ các cư dân có quan hệ thân thiết (`resident_relationships`), đồng thời giữ nguyên tắc `Realchill` (không tự giết dân hàng loạt khi offline).
  - **File dự kiến:** `src/engine/expedition.ts`, `src/engine/identity.ts`, `src/api/app.ts`, `web/src/components/ActivityDossier.tsx`.
  - **Tiêu chí hoàn thành (DoD):** `leadership_profile` phản ánh đầy đủ mọi quyết định chỉ huy; Bản sắc Trạm 09 hiển thị trực quan và có tác động gameplay thật.

- [x] **`M14.6` — Kiểm thử & Nghiệm thu M14**
  - **Nội dung:** Test suite đầy đủ cho cư dân, Combat 2 lớp + `assignedGuardCount`, xung đột nội bộ, `Case Facts`, Station Identity & Realchill invariants; chạy `validate:config`, `typecheck`, `test`, `build` và commit local.
  - **Tiêu chí hoàn thành (DoD):** Toàn bộ gate tests pass 100%, không còn nợ kỹ thuật từ Phase 1–4.

- [x] **`M14.7` — Đại tu Playtest 11 hạng mục (5 ô trang bị, độ khắc nghiệt mạt thế, rơi đồ Phiến quân, 5 khu cư dân & Zero-spoiler)**
- [x] **`M14.8` — Tab Tư pháp toàn chiều rộng + Án treo 72h, 19 icon vật tư, Sơ đồ 5 ô trực quan, Điều trị 1 chạm & Đồng bộ giới tính 100%**
- [x] **`M14.9` — 10 Công trình mở rộng không giới hạn Dân cư & Scavenger, Áp lực tài nguyên thực theo đầu người/tải điện, Phát sóng gọi dân & Hợp nhất bảng 4 tài nguyên Tab Trạm 09**
- [x] **`M14.10` — Fix triệt để Reset Thế giới sạch 100% (gỡ leak Sổ cái/Bản sắc/Điện tín/Clock cũ), 4 Scavenger khởi đầu `R`, Tư pháp tinh gọn 2 vật chứng/3 nhân chứng xoay vòng 4 loại án, Hợp nhất TopCommandBar 4 Tài nguyên + Áp lực, Bảng Telemetry/Tỷ lệ Drop Admin & 8 NPC lang thang kèm ảnh Sepia**
- [x] **`M14.11` — Tỷ lệ Đột phá Thức Tỉnh có rủi ro thất bại + Phản phệ + Pity (`70%/50%/30%`, `+5%/cấp Trạm Xá`) & Hệ thống Bậc Đột Biến Quái/Thực vật (`Thường 15% / Biến dị nặng 45% / Đầu đàn 85%`)**

---

### Task Bổ sung Assets (`ASSETS-FINAL`)

- [x] **`ASSETS-FINAL` — Hoàn thiện nốt 2 ảnh nghề còn thiếu (`30/30` slot ảnh `.webp`) + 10 chân dung Scavenger đa dạng (`M13.10`)**
  - **Nội dung:**
    - Đã sinh và nén `.webp` (540×720) cả `mechanic.webp`, `night_guard.webp` và bộ 10 chân dung đa dạng (`diverse_01.webp` → `diverse_10.webp`); cập nhật `resolver.ts` cho đủ **40 ảnh `.webp` (`1.82 MB`)**, `0` lỗi 404.
  - **Tiêu chí hoàn thành (DoD):** Đủ `30/30` slot gốc + `10` chân dung đa dạng, hiển thị đồng nhất phong cách Ink & Sepia Watercolor.

---

### M15 (Giai đoạn E) — World Tier 1–10, Sổ Tay Sinh Vật, Kỳ ngộ 3 Chặng & Đại tu Thị giác Hồ sơ mở (`M15` → `M15.3`)

- [x] **`M15` + `ASSETS-M15` — Nhà Chính `command_core` (World Tier 1–10), 11 Công trình Cấp 1–10, Thức Tỉnh 10 Bậc, Tỷ lệ 1:3 (`2→24` : `6→72`), Sổ Tay Sinh Vật 12 loài × 4 bậc Fog-of-War, Kỳ ngộ 3 chặng & đủ `62` ảnh `.webp` (`3.77 MB`)**
- [x] **`M15.1` — Đại tu thị giác Hồ sơ mở: gỡ lạm dụng border 4 cạnh (`83 → 21`), phân cấp 3 tầng dấu mộc (`.stamp` / `.status-tag` / `.meta-note`), bỏ nền màu bọc nguyên liệu & ô vuông quanh icon**
- [x] **`M15.2` — Cặp font chuẩn tiếng Việt (`Lora` + `JetBrains Mono`), sửa responsive header & lưới nút tablet/mobile, thêm chân dung & ảnh hiện trường Tư pháp/Xung đột/Cảnh báo sớm, thu gọn Phiếu kết quả chuyến đi, bỏ câu đỏ lặp lại trên Công trình & cân bằng tỷ lệ kỳ ngộ 3 chặng (`35% / zone_chance+25% / 30%`)**
- [x] **`M15.3` — Thay Sơ đồ Trang bị 5 ô chữ thập + người que bằng Danh sách Kiểm kê Quân nhu 5 dòng, gắn ảnh bối cảnh Tín hiệu Đài 09 / Tư pháp / Xưởng chế tạo (`workbench.webp`), thu gọn nút mở Tư pháp & giải thích bản chất 4 phương án chỉ thị thực địa**
- [x] **`M13.12` — Bộ đối sách dã chiến mang theo balo (`022_m13_12_field_countermeasure_pack.sql`, checkbox lúc lập lệnh, hoàn trả kho khi về an toàn nếu chưa dùng, khóa `COUNTERMEASURE` cả thủ công & Autonomy khi không mang) + Thu gọn thẻ `CHỜ CHỈ THỊ` không lặp thông tin, ảnh Kho niêm phong (`sealed_vault.webp`), icon PWA Đài phát Radio, fix deadlock nâng cấp Nhà Chính Cấp 2–4 & fix `SketchFrame` load ảnh tức thì**
- [x] **`M13.13` — Khung đối đầu `VS` cắt chéo áp sát (`Split-Diagonal Clash Banner` + vệt tia lửa hổ phách/đỏ + dải chỉ số 2 bên), gom chiến lợi phẩm thật vào `field_loot_bag` TRƯỚC khi đụng độ, nút xổ `Balo đã loot: X món ▾` & đánh cược balo 3 mức (`FIGHT` giữ 100% + thưởng độc quyền · `COUNTERMEASURE` mất ~35% balo + Bộ đối sách · `RETREAT` mất 100% balo)**
- [x] **`M13.14` — Căn khít 100% đường cắt chéo `VS` (`54% → 46%`) trùng tuyệt đối với vệt tia sáng SVG, bỏ cơ chế ứng trước/hoàn trả Bộ đối sách để dùng trực tiếp ~35% balo làm mồi nhử, bỏ tag đỏ trùng lặp trên nút lệnh & dọn sạch Modal Lập Lệnh Thám Hiểm (xóa dropdown lặp, tách lưới 2 cột `Sẵn sàng` và dải `Đang chờ chỉ thị / Đang quay về` chuẩn xác)**

---

### M15A–M16 (Giai đoạn F) — Độ Khắc Nghiệt Mạt Thế, Xã Hội Sâu, Nhận Thức Chỉ Huy & World Lore LLM

- [x] **`M15A` — Thiếu Thốn Thật (Bỏ Floor 10), Bất Mãn & Đảo Chính (`Unrest / Ultimatum 24h / FALLEN`), `Commander Identity & Perception` (3 góc nhìn) & Tab `Nhật ký Hải trình`**
  - **Nội dung:**
    - Migration `024_m15a_survival_unrest_perception.sql`: thêm `started_at_utc_ms`, `unrest`, `station_status`, `fallen_at_utc_ms`, `fallen_summary_json`, `commander_name`, `commander_portrait_key`, `dynasty_number` trên `worlds`; tạo bảng `unrest_ultimatums` và `commander_perceptions` (`RESIDENTS` / `SCAVENGERS` / `EXTERNAL`).
    - Tháo `Floor 10 / Tê liệt` (`resources.yaml`, `schemas.ts`, `heartbeat.ts`, `crisis.ts`, `combatResolver.ts`, `investigation.ts`, `newsRssIngest.ts`, `station.ts`, `expedition.ts`, `residents.ts`): tài nguyên tụt về `0` thật gây đói khát/suy kiệt/tăng `Unrest`; bảo vệ Anti-Softlock (Zone Tier 1 & tiếp tế khẩn không bao giờ bị khóa).
    - Cơ chế `Unrest 0–100%`, Tối hậu thư `24h` (3 phương án: Nhượng bộ / Hòa giải / Đàn áp có rủi ro phản thùng), Đảo chính lật đổ `FALLEN` + màn hình Phán quyết & Bàn giao Chỉ huy kế nhiệm (giữ nguyên Lore & Băng ghi âm đã giải mã).
    - Hệ thống `Commander Identity` (Tên + Chân dung) & `Commander Perception` (3 góc nhìn độc lập đa chiều `trust`/`fear`/`fairness`/`pragmatism` + ký ức/tin đồn sai lệch theo quyết định).
    - Badge `SINH TỒN: NGÀY THỨ X` + `Bất mãn %` trên `TopCommandBar` và Tab riêng `Nhật ký Hải trình` (`getCaptainChronicle` lọc sạch log kỹ thuật nhiễu, nhóm theo ngày: Biến cố → Quyết định → Hậu quả).
- [x] **`M15B` — World Lore Base cho LLM, Án mạng thật (`MURDER`), Mở rộng LLM (`narration_cache`) theo `Commander Perception`, Dọn sạch Tab `Nhật ký Trạm` & Công cụ QA Xã hội `/admin`**
- [x] **`M15B.1` — Fix `Hạn chót: NaN:NaN` & văn phong Tối hậu thư, đưa thẻ Vụ án / Án mạng lên đầu `Khay Việc Cần Ký`, thêm mức án `Xử tử` & Chân dung nạn nhân cho `MURDER`, sinh 5 ảnh hiện trường `.webp` (`< 70 KB/ảnh`, tổng `68` ảnh `.webp`)**
  - **Nội dung:** Xây `config/world_lore_base.yaml` làm ngữ cảnh chung cho LLM, kích hoạt bảng `narration_cache`, nối LLM (Facts-First + Zod Guardrails + 100% fallback) cho lời khai Tư pháp, tường trình Autonomy, xung đột nội bộ, Blind Vault, thời tiết ngày và đối thoại phản ánh đúng `Commander Perception` 3 góc nhìn.
- [x] **`M16` — Vòng Đời Sinh/Lão/Bệnh/Tử, Gia Đình & Thế Hệ F2 (`Sinh trong Boong-ke`), Modal Hồ Sơ `Án Đã Khép` & Dọn UX Cư Dân**
  - **Nội dung:** Migration `026_m16_lifecycle_family.sql` mở rộng tuổi `0–95`, `life_stage` (`INFANT`/`CHILD`/`ADULT`/`ELDER`), `health`/`illness_state` (`NONE`/`SICK`/`CRITICAL`), mang thai & `PARTNER`/`PARENT`/`CHILD`; vòng đời tăng tuổi (+1t/3 ngày), bệnh tật (chữa bằng `herbal_medkit`/`rad_detox` hoặc tử vong tự nhiên `DEAD`), kết đôi `PARTNER` → mang thai `3 ngày` → sinh bé F2 `INFANT` (khóa lao động) → `5 ngày` trưởng thành `ADULT` mang nội tại `bunker_born`; dropdown phân công 1 dòng, Modal Hồ sơ Vụ án Lưu trữ khi bấm `Án đã khép`, Web Push sinh/bệnh/tử & cụm nút QA `/admin`.

- [x] **`M16.1` — Thanh điều hướng đáy Mobile giấy mực thanh mảnh (`49px`, 5 nút + khay nổi `Hồ sơ` chứa `Chế tạo`/`Tư pháp`/`Nhật ký Trạm`/`Sổ cái`), 7 tai bìa Desktop gọn 1 hàng & đồng nhất tên `Trung Tâm Chỉ Huy`**
- [x] **`M16.2` — Chia trang `/admin` (`AdminConsole.tsx`) thành 4 Tab kẹp bìa (`Thời gian & Thời tiết` · `Kịch bản & Cân bằng` với 3 nhóm QA + bảng Cân bằng thu gọn · `RSS & AI (LLM)` bỏ lặp `Đã lưu key:` · `Sổ cái, YAML & Reset`) & thu gọn thanh `ADMIN_TOKEN` khi đã xác thực**
- [x] **`M17` — Trạm 09 Live: Phá án không Spoiler, Đối thoại Thật với Trí nhớ 3 Tầng Có Giới Hạn Cứng & AI Social Director**
  - **Nội dung:**
    - Migration `027_m17_dialogue_memory_social.sql`: thêm bảng `dialogue_sessions`, `dialogue_messages`, `social_director_events`, cùng `scavengers.memories_json`, `last_chat_effect_day` (trên `residents` & `scavengers`) và `worlds.last_social_director_day_key`.
    - **Phá án không Spoiler (`investigation.ts`, `InvestigationPanel.tsx`):** bỏ hoàn toàn nhãn lộ đáp án `Ngoại phạm`/`Gần hiện trường`; đảo ngẫu nhiên vị trí hung thủ và thứ tự nghi phạm bằng `DeterministicRng`; thay vật chứng chỉ thẳng tên bằng manh mối gián tiếp (thời gian, cảm biến cửa, đồ nghề ca trực) để đối chất.
    - **Trí nhớ 3 Tầng Có Giới Hạn Cứng (`memory.ts`):** Tầng 1 giới hạn `6–8 lượt/phiên`, tự nén thành 1 dòng Ký ức `<= 160 ký tự` khi đóng hoặc quá `24h` và tự dọn log chat thô quá `7 ngày` (giữ tối đa `2` phiên đóng gần nhất ngoài án đang mở); Tầng 2 kẹp cứng tối đa `10 mục/người` (`4` Khắc cốt `core: true` không bị đẩy trôi + `6` Gần đây FIFO); Tầng 3 kẹp ngân sách ngữ cảnh LLM `~600–800 tokens` + chống cày chỉ số tối đa **1 lần/ngày** (`-6..+6`).
    - **Phòng Đối Thoại & Thẩm Vấn Trực Tiếp (`dialogueEngine.ts`, `DialogueModal.tsx`):** hỗ trợ Thẩm vấn Vụ án, Thương lượng Tối hậu thư/Xung đột/Quạ Đỏ và Trò chuyện Cư dân/Scavenger (kèm gợi ý câu hỏi nhanh & fallback sạch khi tắt LLM).
    - **AI Social Director (`socialDirector.ts`):** Async Side-Channel sinh Sự kiện Đời sống Boong-ke Độc bản từ Nhật ký Trạm + Gia đình + Commander Perception, kẹp cứng tác động trong 3 gói ngân sách an toàn `SMALL / MEDIUM / LARGE`.
- [x] **`M17.1` — Tù giam có thời hạn & Ân xá sớm, Khóa độ tuổi sinh sản & Trẻ sơ sinh, Ảnh chân dung đúng Giới tính/Độ tuổi & Xóa raw ID `res-...`**
  - **Nội dung:**
    - Migration `028_m17_1_detention_and_portraits.sql`: thêm `residents.detained_until_day` & backfill `portrait_key` đúng độ tuổi/giới tính.
    - **Tù giam (`DETAINED`) có thời hạn (`5 ngày` thường / `7 ngày` án mạng):** hiển thị mộc đỏ `ĐANG GIAM GIỮ · Mãn hạn Ngày #X (còn Y ngày)`, khóa phân công lao động/nghi phạm/sinh sản, tự động phóng thích khi hết hạn và thêm nút **`Ân xá / Phóng thích sớm`** (`POST /api/actions/residents/:id/pardon`).
    - **Khóa chặt Sinh sản & Trẻ sơ sinh:** chỉ ghép đôi & mang thai khi cả hai `ACTIVE` + `illness_state='NONE'`, 1 Nam (`18–58t`) + 1 Nữ (`18–50t`), chênh lệch `≤ 20t`, khác huyết thống (áp dụng cả tự nhiên & nút QA `/admin`); ẩn & khóa `Trò chuyện` cho trẻ `< 5 tuổi`.
    - **Ảnh chân dung theo Độ tuổi/Giới tính & Sửa raw ID `res-...`:** thêm 4 ảnh `.webp` `540×720` (`residents/elder_male.webp`, `elder_female.webp`, `child_infant.webp`, `child_older.webp`, tổng `76` ảnh `.webp`), `pickAgeGenderPortrait` tự động đồng bộ khi sinh/lão hóa/trưởng thành; `getCommunityState` tra tên cả cư dân đã mất/rời (`Minh Khôi (Đã mất)`), tuyệt đối không lòi `res-...`.
- [x] **`M17.2` — Thương lượng NPC có Tác Dụng Thật, Loa Boong-ke & Cư dân có Mục đích gặp, Minh bạch Lực lượng Đàn áp, Đồng nhất Nút Khay Việc Cần Ký & Chatbox Streaming SSE**
  - **Nội dung:**
    - Migration `029_m17_2_remove_f2_pregnancy.sql` (gỡ cơ chế mang thai / F2) & `030_m17_2_negotiation_broadcast_ux.sql` (thêm `give_override_json`, `receive_override_json`, `negotiation_note` trên `npc_offers` và `last_bunker_broadcast_day`, `last_bunker_broadcast_json` trên `worlds`).
    - **Thương lượng NPC có tác dụng thật (`world.ts`, `dialogueEngine.ts`, `PriorityDesk.tsx`, `DialogueModal.tsx`):** truyền đúng `offerRowId`, nạp tính cách thật từng NPC từ `external_npcs_p2.yaml`, xóa câu fallback hardcode Quạ Đỏ; mặc cả giảm giá nhẹ hoặc đổi vật tư tương đương sẽ lưu `give_override_json` thật trên `npc_offers`, hiển thị nút **`Chốt kèo mới`** ngay trong khung chat và `tradeWithNpc()` trừ đúng chi phí mới.
    - **Cư dân có mục đích gặp, Scavenger có manh mối & `Phát biểu qua Loa Boong-ke` (`residents.ts`, `dialogueEngine.ts`, `ActivityDossier.tsx`):** mỗi ngày chọn `2–3` cư dân nổi bật badge **`Muốn gặp Chỉ huy`** kèm chủ đề; thêm nút **`Phát biểu qua Loa Boong-ke`** (cooldown 1 lần/ngày sinh tồn, phản ứng 2–3 nhóm dân theo `Commander Perception`); hiển thị badge **`Đã tiếp chuyện hôm nay`** (`last_chat_effect_day`), Scavenger chat thưởng `+4..6 Tinh thần` + **Manh mối thực địa**; dọn sạch dead-code `child_infant`/`isChild`/`isInfant`.
    - **Minh bạch quân số Đàn áp ở `Tối hậu thư 24h` (`unrest.ts`, `PriorityDesk.tsx`):** hiển thị rõ số **Bảo vệ trung thành (`loyalty >= 60`)**, **Scavenger cận vệ tại Trạm (`IDLE`, `morale >= 55`)** và **Phòng thủ (`Defense`)** so với số dân bất mãn.
    - **Đồng nhất 1 kiểu nút bấm toàn Khay Việc Cần Ký & Dọn sạch Raw Keys (`PriorityDesk.tsx`, `i18n.ts`, `style.css`):** toàn bộ thẻ trong Khay Việc Cần Ký chuyển sang `.dossier-choice-stack` + `.dossier-choice-btn` (trừ 3 dấu mộc `.btn-stamp` ở Báo cáo tự quyết); bổ sung `localizeItemOrResource()` sửa triệt để `water: 8, food: 8`, vật phẩm trong Balo và độ hiếm trang bị `GEAR_RARITY_LABELS`.
    - **Chatbox Streaming SSE & Slim Context (`llmClient.ts`, `dialogueEngine.ts`, `app.ts`, `DialogueModal.tsx`):** thêm `streamLlmText()` SSE thực thụ cho OpenAI/9Router (`stream: true`) & Gemini (`:streamGenerateContent?alt=sse`), endpoint `POST /api/actions/dialogue/:sessionId/stream` dùng Slim Context (1 nhóm Perception, tối đa 5 ký ức) và lượt cuối nén ký ức deterministic tức thì không chặn người chơi.
- [x] **`M17.3` — 3 Thanh Áp lực Vây Hãm Trạm (`0 → 150`) trên Đầu trang, Fix Nguyên liệu Đủ bị đỏ & `NHÀ CHÍNH`, Đồng bộ Kèo NPC 100%, 4 Ngưỡng Phạt Nhiễm xạ & Gọn Khay Việc Cần Ký**
  - **Nội dung:**
    - **3 Thanh Áp lực Vây Hãm Trạm (`TopCommandBar.tsx`, `style.css`):** hiển thị 3 thanh đo mảnh cho `Thú Biến Dị`, `Thực Vật Đột Biến`, `Phiến Quân` (`X / 150`) ngay dưới 4 tài nguyên Trạm (đổi màu hổ phách `≥90`, đỏ son `≥125` kèm nhãn `Sắp tập kích!` + chú giải 1 dòng); nút `Dùng đối sách` trên thẻ `CHỜ CHỈ THỊ` hiện rõ `-10 Áp lực [Phe] (X → Y/150)`.
    - **Sửa lỗi hiển thị & giảm tải Khay Việc Cần Ký (`ActivityDossier.tsx`, `PriorityDesk.tsx`, `style.css`):** thêm `.cost-pill.is-ok` màu xanh lá đậm cho nguyên liệu đã đủ `have >= qty` (không còn tô đỏ nhầm), đổi `NHÀ CHÍNH` → **`LÕI ĐIỀU HÀNH`**, tự động gập gọn `Đề nghị NPC` (còn 1 thẻ) và `Báo cáo chuyến đi` khi đang có việc khẩn cấp.
    - **Hoàn thiện trọn bộ `M17.2.1`:** sửa tương phản `.order-card .dossier-choice-btn` nền kem sáng đồng nhất; đồng bộ kèo thương lượng NPC 100% giữa Backend ↔ lời thoại LLM ↔ nút `Chốt kèo mới` (hỗ trợ cả mặc cả giảm món Giao, đổi vật liệu lẫn đòi tăng `+1` món Nhận); đa dạng chủ đề `Muốn gặp Chỉ huy` theo nghề (không trùng câu) + tooltip `Tin cậy / Trung thành`; nối **4 ngưỡng phạt thật của `Nhiễm xạ`** (`0–29` An toàn, `30–59` `-15%` Lực & `-30%` hồi thể lực, `60–89` `-30%` Lực & `-20%` trần Máu, `≥90` khóa xuất phát).
- [x] **`M17.4` — Auto-RSS 3 lần/ngày, Ký ức & Đuổi/Hàn gắn NPC, Kèo 2 bên có Ảnh + Kho vật tư nhanh & Responsive Áp lực Vây Trạm**
  - **Nội dung:**
    - **Auto-RSS ngẫu nhiên 3 lần/ngày (`newsRssIngest.ts`, `app.ts`):** tự sinh 3 mốc giờ Sáng/Chiều/Tối theo `world_seed + day_key` khi bật RSS, chạy nền không chặn gameplay.
    - **Đuổi đi / Vỡ kèo thật + Ký ức NPC + Hàn gắn Tin cậy (`dialogueEngine.ts`, `DialogueModal.tsx`):** đuổi/hủy kèo làm NPC rút đơn (`DECLINED`), trừ `-8` Tin cậy (`+10` Áp lực Phiến Quân nếu là Quạ Đỏ), lưu ký ức vào `external_npcs.memory_summary_json` (8 dòng); lần sau có thể xin lỗi (`+5` khi `HOSTILE`) hoặc chốt kèo sòng phẳng để gỡ điểm; giữ nguyên phiên thương lượng khi đóng chatbox và không cộng tin cậy trước khi chốt giao dịch.
    - **UI Thương lượng 2 bên & Áp lực Vây Trạm gọn (`DialogueModal.tsx`, `TopCommandBar.tsx`, `style.css`):** khung kèo hiển thị ảnh căn cứ Trạm 09 `⇄` ảnh NPC kèm nút `Xem Kho vật tư Trạm` chọn nhanh món đổi; dải `Áp lực vây Trạm` thu gọn 1 hàng kèm icon SVG từng phe, responsive chuẩn Desktop / Tablet (3 cột) / Mobile (1 cột thẳng hàng).
- [x] **`M18A` — Tối ưu 60 FPS (Cô lập Live Timers), Tách `/api/catalogs` (`max-age=86400` + ETag), Lệnh 1-Trip & Vá 5 lỗi P0 toàn vẹn dữ liệu (`A1, A2, G1, F1, F2`)**
  - **Nội dung:**
    - **60 FPS Render Isolation (`LiveCountdown.tsx`, `TopCommandBar.tsx`, `PriorityDesk.tsx`, `ActivityDossier.tsx`, `AdminConsole.tsx`, `main.tsx`, `style.css`):** tách `<LiveClock />` tự tick độc lập, bọc `React.memo` & `useCallback`/`useMemo` (xác nhận `0` re-render ở `ActivityDossier`/`PriorityDesk`/`TopCommandBar` suốt 3.5s đồng hồ nhảy khi có chuyến đi đang chạy), thêm `content-visibility: auto` cho danh sách thẻ dài, tối ưu GPU `will-change` + `backface-visibility: hidden` cho `WeatherAtmosphereLayer`, và thêm hiệu ứng `.is-pending` / `aria-busy` trên nút đang gửi lệnh.
    - **1-Trip Actions & Tách `catalogs` (`src/api/app.ts`, `web/src/main.tsx`):** `GET /api/catalogs` cache `max-age=86400` + ETag (`304`); `GET /api/state` mặc định bỏ static catalogs (`54.24 KB` so với `101.09 KB` — giảm `46.3%`, hỗ trợ `?includeCatalogs=1`); `POST /api/actions/*` trả kèm `state` mới nhất ngay trong response (`0` request `GET /api/state` theo sau).
    - **Vá 5 lỗi P0 (`032_m18a_corpse_gear_lock.sql`, `expedition.ts`, `station.ts`, `autonomy.ts`, `app.ts`):**
      - `A1`: khóa trang bị của người chết lên `corpse_beacon_id` (chặn `equipGear`/`repairGear`, bỏ qua ở `quickEquip`/`repairAll`), chỉ mở khóa về kho khi thu hồi beacon mà không đụng đồ của người khác.
      - `A2 + G1`: `advanceTimeline()` cô lập từng expedition/autonomy bằng savepoint; `autonomy.ts` kiểm tra đúng `getNegotiateCost()` (tính hệ số Quạ Đỏ) và tự fallback sang phương án khả dụng khác thay vì làm sập `/api/state`.
      - `F1 + F2`: khóa `equipGear`, `unequipGear`, `healScavenger`, `restScavenger` khi nhân sự không `IDLE` (hoặc đã `DEAD`) và cấm cướp trang bị đang được nhân sự khác mang ngoài thực địa.
    - **Kiểm chứng (`tests/m18a_perf_and_p0_guards.test.ts`, `tools/m18a_cdp_check.mjs`):** `validate:config`, `typecheck`, `44` test files / `161` tests, `build` và Chrome CDP (`1440px` & `375px`) PASS 100%, `0` lỗi 404/runtime, `overflowX: false`.
- [x] **`M18B` — Hậu cần Bảo dưỡng tại Trạm, Tháo rã trang bị dư (`Salvage`) & Vá toàn bộ mâu thuẫn Gameplay từ Deep Audit**
  - **Nội dung:**
    - **Bảo dưỡng & Tháo rã (`033_m18b_maintenance_and_expedition.sql`, `station.ts`, `app.ts`, `ActivityDossier.tsx`):**
      - Đội `MAINTENANCE` + Bàn Chế Tạo tự động bảo dưỡng nền đồ còn độ bền (`> 0`, không hồi sinh đồ gãy `0`) cho nhân sự `IDLE`, giữ dự trữ tối thiểu `5` Phế liệu, giảm giá thật theo `workbench.repair_discount_pct` (`15%→60%` từ Lv3→Lv10), hiển thị gọn trong dòng `Hồi tự nhiên` (`· Bảo trì +Xđ/h`).
      - UX sửa gọn 1 luồng: trên từng món đồ chỉ còn đúng **1 nút `Sửa`** ngắn gọn bằng nguyên liệu thô (mòn nhẹ `≤ 6` chỉ tốn `1` nguyên liệu chính; chi phí hiện ở dòng phụ nhỏ/tooltip tránh vỡ cột tên trang bị) hoặc **`Phục hồi`** bằng `repair_kit` khi đồ gãy `0`; góc trên khung Trang bị có nút **`Sửa cả bộ`** dùng `1 repair_kit` (`45`đ / `56`đ với Thợ Máy) san đều cả bộ; thêm **Tháo rã (`Salvage`)** trang bị dư và phạt `-25%` chỉ số khi đồ mòn `< 25%`.
    - **Gỡ mâu thuẫn vật phẩm & tiến trình (`items.yaml`, `external_npcs_p2.yaml`, `expedition.ts`, `station.ts`):**
      - `broadcast_tower` tính `story_tape` trong kho + đã giải mã (`decoded_tapes`), `flooded_metro` chấp nhận cả `rad_suit` lẫn `filter_mask`, `map_fragment` dùng kích hoạt boost lúc xuất phát (`useMapBoost`, `+15%` Kho Bí Mật & `+10%` loot) + kèo đổi ở Thầy Minh Xạ, `stim_coffee` nâng lên `+45 Thể lực / +15 Tinh thần / -5 Xạ`, mở khóa chế `craft_herbal_medkit` (`power_cost = 0`) khi mất điện, và đồng bộ `water_stasis` chặn `restScavenger`.
    - **Nhất quán Expedition, Chiến đấu, Kho Bí Mật & Mô hình cơ thể (`expedition.ts`, `world.ts`, `heartbeat.ts`, `crisis.ts`, `perception.ts`, `autonomy_matrix.yaml`, `PriorityDesk.tsx`):**
      - Hoãn roll loot chính đến chặng `EXPLORE` (chặng đi chỉ có nhặt dọc đường nhỏ); đồ & gear từ **Blind Vault** cất vào balo thực địa (về nhà mới nhập kho) và bỏ clamp `>= 1 HP` (liều mạng ở máu thấp có thể tử vong thật).
      - `FIGHT` thêm nhánh `DEFEATED` khi lực chiến bất lợi nặng (`< 72%` địch) + nối thực sự `weakness` từ `bestiary.yaml` vào chiến đấu; `COUNTERMEASURE` không thưởng Tinh thạch/Gear/Bestiary Kill và ưu tiên bỏ đồ giá trị thấp; `RETREAT` chuyển thẳng sang `RETURNING` & kích hoạt perk `urban_ghost` (`25%`); `NEGOTIATE` nộp từ balo (miễn phí khi Quạ Đỏ tin cậy `≥ 25`, không móc kho Trạm).
      - Vá `LEG 3` (`pauseCount >= 2`), nối `hpCapPenaltyPct`, `radStamMult`, `injury_state` phạt lực chiến & reset khi hồi đầy, `rare_find`, `morale`, chia xạ Zone theo 3 chặng, áp đói khát lên nhân sự đang `ON_EXPEDITION`, nối `weather.threat_bias`, và phản hồi tử vong thực địa lên `Unrest (+10)`, `SCAVENGER_DEATH` Perception & Tinh thần đồng đội (`-10`).
    - **Kiểm chứng (`tests/m18b_economy_combat_consistency.test.ts`, `tools/m18b_cdp_check.mjs`):** `validate:config`, `typecheck`, `45` test files / `164` tests, `build`, `simulate:balance` (không còn chiến thuật áp đảo) và Chrome CDP (`1440px` & `375px`) PASS 100%, `0` lỗi 404/runtime, `overflowX: false`.

---

## 5. Bảng Theo dõi Tổng quan (Milestone Tracker)

| Mốc | Giai đoạn | Trọng tâm | Trạng thái | Tiến độ Subtasks |
| :--- | :---: | :--- | :---: | :---: |
| **`M1` → `M10.1`** | Core + P2 nền + PWA | Engine nền, Web Companion, Push, Resupply | Hoàn tất | `100%` |
| **`M11`** | **Giai đoạn A** | UX Boong-ke, Dọn Wall-of-text, Tối ưu Ảnh & Tự hồi phục | Hoàn tất | `6 / 6` |
| **`M12`** | **Giai đoạn B** | Scavenger `R/SR/SSR`, Thức Tỉnh & Cân bằng Chiến đấu | Hoàn tất | `6 / 6` |
| **`M13` + `M13.9–11`** | **Giai đoạn C** | RSS/LLM Web Config, Sóng ngắn đếm ngược, Sổ Kiểm Kê Vật Tư, Story Tapes, Blind Vault, 10 Chân dung đa dạng & FX Thời tiết 2 lớp | Hoàn tất | `100%` |
| **`M14` + `M14.7–11`** | **Giai đoạn D** | Dân cư, Thủ Trạm 2 lớp, Xung đột, Tư pháp, Station Identity & Bậc đột biến | Hoàn tất | `100%` |
| **`ASSETS-FINAL`** | Bổ sung | `mechanic` & `night_guard` (`30/30` gốc) + 10 ảnh đa dạng (`40` `.webp`) | Hoàn tất | `1 / 1` |
| **`M15` + `ASSETS-M15`** | **Giai đoạn E** | World Tier 1–10, Bestiary 12 loài Fog-of-War, 3 chặng, `62` ảnh `.webp` | Hoàn tất | `100%` |
| **`M15.1` → `M15.3` + `M13.12–14`** | **Hoàn thiện UX/UI & Thực địa** | Hồ sơ mở, Font Việt `Lora/JetBrains Mono`, Responsive, Kiểm kê 5 dòng, Khung VS SVG cắt chéo khít 100%, Balo thực địa cược 3 mức trực tiếp, Modal lập lệnh gọn sạch, `63` ảnh `.webp` & icon PWA Đài Radio | Hoàn tất | `100%` |
| **`M15A`** | **Giai đoạn F1** | Bỏ Floor 10 (Thiếu thốn thật + Anti-Softlock), Bất mãn/Tối hậu thư 24h/Đảo chính `FALLEN`, `Commander Identity & Perception` 3 góc nhìn, Badge Ngày sinh tồn & Tab `Nhật ký Hải trình` | Hoàn tất | `100%` |
| **`M15B`** | **Giai đoạn F2** | World Lore Base (`world_lore_base.yaml`), Án mạng thật `MURDER`, `Narrative Engine` + `narration_cache`, Tab `Nhật ký Trạm` gập ngày & QA xã hội `/admin` | Hoàn tất | `100%` |
| **`M16`** | **Giai đoạn F3** | Vòng đời Sinh/Lão/Bệnh/Tử, Gia đình & Thế hệ F2 (`Sinh trong Boong-ke`), Modal Hồ sơ `Án đã khép`, Web Push sinh/bệnh/tử & QA vòng đời | Hoàn tất | `100%` |
| **`M16.1`–`M16.2`** | **Tinh chỉnh UI tiền-M17** | Thanh đáy Mobile giấy mực `49px` (5 nút + khay nổi `Hồ sơ` có `Tư pháp`/`Nhật ký Trạm`), 7 tai bìa Desktop 1 hàng, chuẩn hóa tên `Trung Tâm Chỉ Huy` & trang `/admin` 4 Tab gọn gàng | Hoàn tất | `100%` |
| **`M17`** | **Giai đoạn G (Live AI)** | Phá án không Spoiler + đảo ngẫu nhiên hung thủ, Trí nhớ 3 tầng có giới hạn cứng (`8 lượt`, `10 ký ức`, chống cày 1x/ngày), Phòng Đối thoại/Thẩm vấn trực tiếp & AI Social Director (`SMALL/MEDIUM/LARGE`) | Hoàn tất | `100%` |
| **`M17.1`–`M17.4`** | **Ổn định & Nâng cấp Live AI** | Tù giam + Ân xá, Thương lượng NPC đồng bộ 100% + Ký ức/Đuổi/Hàn gắn + Kèo 2 bên kèm Kho nhanh (`030_`), Auto-RSS 3 lần/ngày, Loa Boong-ke, Minh bạch Đàn áp, Dải 1 hàng 3 thanh Áp lực có icon responsive, 4 ngưỡng phạt Nhiễm xạ & Chatbox Streaming SSE (`42` files / `154` tests) | Hoàn tất | `100%` |
| **`M18A`** | **Hiệu năng 60 FPS & Vá P0** | Cô lập `<LiveClock />`/`<LiveCountdown />` + `React.memo` + `content-visibility: auto` (`0` re-render theo nhịp 1s), tách `/api/catalogs` (`max-age=86400` + ETag, giảm `46.3%` `/api/state`), lệnh 1-trip trả kèm `state`, vá 5 lỗi P0 (`032_`, Corpse Gear Lock, Autonomy Red Crow cost, Timeline isolation, Backend `IDLE` guards) (`44` files / `161` tests) | Hoàn tất | `100%` |
| **`M18B`** | **Kinh tế Bảo dưỡng, Salvage & Đồng nhất Thực địa** | Tự bảo dưỡng tại Trạm theo `repair_priority` + `workbench.repair_discount_pct` (`15%→60%`), Sửa xưởng trực tiếp, `repair_kit` quỹ `45` điểm (`56` Thợ Máy) san đều, Tháo rã (`Salvage`), phạt `<25%` độ bền, gỡ mâu thuẫn `story_tape`/`rad_suit`/`map_fragment`/`stim_coffee`, tách loot theo chặng, Blind Vault vào balo & tử vong thật, `FIGHT` nhánh thua + điểm yếu Bestiary, `RETREAT` về thật, `NEGOTIATE` từ balo & hậu quả tử vong lên Trạm (`033_`, `45` files / `164` tests) | Hoàn tất | `100%` |
