Qua hai tài liệu `01-world-design.md` và `03-phase2-tech-design.md`, tôi hiểu tổng thể dự án **Tần Số Cuối — Trạm 09 (`Realchill`)** và trạng thái thiết kế hiện tại như sau:

---

### 1. Thẩm quyền & Ranh giới của hai tài liệu (Rất quan trọng)
* Cả hai file đều là **tài liệu thiết kế / tầm nhìn** (`01`) và **đặc tả kỹ thuật dự kiến cho Phase 2** (`03`), **không phải runtime contract** hay bằng chứng code đang chạy trên production.
* Mọi mô tả về code đang live hoặc API hiện hành phải đối chiếu với `VPS_SOURCE_OF_TRUTH.md`. Tài liệu `03` phân biệt rõ giữa phần **`[Đã có trong code]`** (Phase 1) và phần **`[Mới là Interface / Stub]`** / **`[Cần triển khai mới]`** (Phase 2).

---

### 2. Bản chất trò chơi & Các Luật Bất biến (`01-world-design.md`)
* **Thể loại & Trải nghiệm:** Game sinh tồn hậu tận thế chơi đơn (lấy bối cảnh Thành phố Cảng Cũ phong cách Việt Nam/Đông Nam Á sau "Ngày Tắt Lưới"), vận hành theo mô hình **Store-and-Forward RTS** bất đồng bộ kết hợp **Roguelike Legacy**. Người chơi đóng vai **Trạm trưởng (`Station Commander`)**.
* **Nguyên tắc sống còn `Realchill`:** Thế giới chạy thời gian thực (1 ngày game = 24 giờ thực; lưu UTC, hiển thị GMT+7). Offline không tự phá Trạm, giết người ở căn cứ, xóa kho hay tự xử thua Crisis. Water/Power/Food có stasis độc lập: bật tại `<=10`, chỉ gỡ ở `>=20`; tác động tương ứng là khóa tác vụ tiêu thụ nước, ngắt tải điện/khóa upgrade, và stamina cap 60 + khóa dispatch Tier 3–4.
* **Crisis queue & escalation:** `CRISIS_PENDING` chờ Commander nhưng không đóng băng deadline. Soft deadline theo crisis là 24h hoặc 36h (Raiders=36h); quá hạn Stage 1→2, khóa lựa chọn rẻ, vẫn không auto-loss. Max queue 2, gộp cùng hệ/chuỗi, giữ áp lực mới khi đầy, cooldown 48h riêng.
* **Nguyên tắc Kiến trúc Bắt buộc:**
  1. **Code thuần quyết định `Facts`**, dùng `DeterministicRng` (`seed`) và sổ cái `Event Ledger` (append-only). LLM chỉ diễn đạt văn bản trong giới hạn `Facts` + whitelist/Zod guardrails; 100% có YAML fallback nếu RSS/LLM lỗi.
  2. **Device-Agnostic & Single Authority:** VPS + SQLite là nguồn chân lý duy nhất. Web Companion, ESP32-S3 (`240×135`, đóng vai bộ đàm cầm tay có `Outbox` offline nhưng không tự giả lập đồng hồ) và Android (tương lai) dùng chung một Game Engine qua transaction + `idempotency_key` toàn cục.
  3. **Cấm phạt nâng cấp căn cứ & Luật `Foreshadowing Chain`:** Nâng cấp công trình không tự làm tăng tấn công căn cứ. Mọi cuộc tấn công phải có ít nhất `2` dấu hiệu cảnh báo **khác nhau** có nhân quả, ghi thật vào `Event Ledger` (cấm tạo ngược), trong đó ít nhất `1` dấu hiệu cho phép phòng ngừa trước.
  4. **Tách biệt `defense` vs. `combat_power`:** Không cộng trực tiếp điểm phòng thủ công trình với sức chiến đấu nhân vật; giao tranh giải quyết kiểu Tactical Auto-Resolve.
* **Scavenger Autonomy:** Timeout `FIELD=12h`, `STRATEGIC=24h`; 36h chỉ dùng làm Crisis deadline cho Raiders. Luồng 5 bước Trigger (`WAITING_ORDER`) → Wait Window → Deterministic Autonomy → Two-Tier Debrief → `Approve/Reprimand/Dismiss`. Traits `CAUTIOUS|PRAGMATIC|RECKLESS|LOYAL`; score tuyến tính theo Trait + State (HP/Supplies/Ammo/Threat) + DirectiveBias, tie-break deterministic RNG; ghi tối đa 3 `decision_factors[]`, áp dụng Risk Cap.
* **Event Ledger leadership hooks:** Mọi entry dùng `leadership_tags[]` và `leadership_tags_pending[]`, enum cố định `HUMANE|PRAGMATIC|RUTHLESS|CAUTIOUS|AGGRESSIVE|DELEGATED`; Commander/feedback gắn hoặc điều chỉnh tag/bias, làm dữ liệu Station Identity GĐ3–4.
* **Lộ trình 4 Giai đoạn:**
  * **GĐ1 (MVP):** Sinh tồn cốt lõi, Trạm 09 (4 tài nguyên, 5 công trình), Scavenger + `Corpse Beacon`, 8 khu vực, trang bị Random Stat, vòng lặp RTS 4 pha + Outbox.
  * **GĐ2:** 3 hệ đe dọa tách biệt (`mutant_beast`, `mutant_flora`, `roaming_raiders`), Combat có seed, Thời tiết RSS, 4 External NPC có trí nhớ, Blind Vault.
  * **GĐ3–4 (Chưa đưa vào MVP, mới chừa khớp nối):** Cư dân nội bộ (4–8 người), xung đột nội bộ, tội phạm/án mạng `Case Facts`, điều tra/xét xử trên Web & các kết cục mở.

---

### 3. Những gì `03-phase2-tech-design.md` giải quyết từ thực tế Codebase Phase 1
Tài liệu `03` bắt đầu bằng việc **audit code Phase 1 thực tế** (`catchup.ts`, `deterministic-rng.ts`, `resource-cycle.ts`, `command-handler.ts`, `001_init.sql`, `002_decoded_tapes.sql`...) và chỉ ra **7 mâu thuẫn/lỗ hổng kỹ thuật** cần xử lý dứt điểm trước khi code Phase 2:

1. **Tách `buildings.condition` khỏi `buildings.status`:** Vì `recomputeHibernationState()` trong code Phase 1 đang ghi đè `buildings.status` thành `ACTIVE`/`PAUSED_HIBERNATION`, nên hư hại/nhiễm bẩn ở Phase 2 phải dùng cột mới `buildings.condition` (`INTACT | DAMAGED | CONTAMINATED`), giảm 50% sản lượng chứ không hạ level.
2. **Tách `Async Side-Channel` khỏi `Sync Core (withTx)`:** Toàn bộ `advanceWorldTo()` và engine chạy đồng bộ bên trong transaction `BEGIN IMMEDIATE` của `node:sqlite`. Vì vậy việc kéo RSS hay gọi LLM bắt buộc chạy bất đồng bộ bên ngoài, ghi cache vào `daily_weather` / `blind_vault_entries` / `narration_cache`; trong `withTx()` chỉ đọc đồng bộ và tự fallback về YAML/PRNG nếu chưa có cache.
3. **Đánh số migration là `003_phase2.sql`** (vì `002` đã dùng cho `decoded_tapes`), đồng bộ tên chuẩn `mutant_beast` (thay cho stub `mutant_fauna` ở một fixture test cũ).
4. **Mở rộng `ICombatResolver` & Persisted Threat State:** Thêm bảng `threat_states` (để lưu trạng thái `QUEUED_FROZEN` khi hàng đợi `2/2` đầy) và `foreshadowing_clues` (tránh tạo ngược dấu hiệu), cùng các trường chi phí/hư hại/trói chân (`extraDurationSec`)/loot cho Combat v2.
5. **Chống soft-lock hệ thống:** Bổ sung `REPAIR_BUILDING` và `FORTIFY_BASE` với chi phí chỉ dùng nguyên liệu Tầng 1 + lượng điện nhỏ (`<= 8` / `4 power`), đảm bảo kể cả khi `solar_grid` vừa `DAMAGED` vừa ngủ đông vẫn hồi phục được, hoặc Scavenger bị trọng thương vẫn chế `herbal_medkit` ở `workbench Lv1` để hồi phục.
6. **Cập nhật ESP32 payload (`<= 3,584` B):** `pending_crisis` ưu tiên hiển thị nhưng vẫn giữ `WAITING_ORDER` độc lập; có preview chi phí/hậu quả, autonomy `telegraph_esp32` tối đa 3–4 dòng và feedback `Approve/Reprimand/Dismiss`.

---

### 4. Cấu trúc 7 hệ Phase 2 & 5 Quyết định đã chốt (`[Đã thống nhất — P2]`)
* **7 hệ triển khai trong `03`:**
  1. **Threat Engine** (`DORMANT → BUILDING_PRESSURE → FORESHADOW_1 → FORESHADOW_2 → CRISIS_ACTIVE / QUEUED_FROZEN → COOLDOWN_48H`).
  2. **Foreshadowing System** (mở lệnh `MITIGATE_THREAT` ở `stage 2`, gom cùng chuỗi nguyên nhân tránh spam).
  3. **Crisis Queue** (max `2`, cooldown `48h`/hệ, freeze trong `threat_states`, 4 chiến thuật `FIGHT | COUNTERMEASURE | EVADE_FORTIFY | NEGOTIATE`).
  4. **Combat Resolver v2** (2 lớp tuần tự: Lớp 1 `base_defense` cản phá vòng ngoài → Lớp 2 `combat_power` + trang bị + chiến thuật của Scavenger đủ điều kiện ở trạm).
  5. **Weather Engine** (12 mã cố định, `rss_enabled = 0` & `llm_enabled = 0` mặc định, bật/tắt độc lập, lỗi không chặn Heartbeat).
  6. **External NPCs** (`old_hung`, `dr_mai`, `tuan_spark`, `red_crow` gắn theo `world_id` không reset khi Scavenger chết; xoay giữa 2 khu/ngày; lệnh `NPC_TRADE`; `red_crow` tác động trực tiếp áp lực & chi phí đàm phán `roaming_raiders`).
  7. **Blind Vault** (`SEALED → DISCOVERED → CLAIMED | FAILED`, Admin chỉ thấy `COUNT(*)`, mọi payload đều qua Zod Guardrails chặn item lạ / sát thương chết ngay / tràn ký tự ESP32).

* **Các Quyết định Phase 2 đã phê duyệt (bắt buộc cho M1–M6):**
  1. **Base Defender Safety:** Scavenger thủ căn cứ **không thể chết** (thua nặng tối đa tụt về sàn `hp = 15` và trọng thương; chỉ tử vong `hp <= 0` ngoài expedition).
  2. **Crisis Stage Escalation:** Soft deadline per crisis is 24h or 36h (Raiders=36h); exceeding it moves Stage 1→2 and locks cheaper options, but does not auto-resolve as a loss.
  3. **Base Defense Recovery:** `defense` không tự hồi; dùng `FORTIFY_BASE` (`scrap_metal + power`), phải có preview chi phí & lượng hồi.
  4. **RSS / LLM Default:** Mặc định **TẮT cả hai (`0`)**, cấu hình độc lập, không chặn vòng lặp game.
  5. **Building Condition:** Tách khỏi `buildings.status`; `DAMAGED` / `CONTAMINATED` giảm **`50%`** sản lượng, giữ nguyên `level`, hồi 100% qua `REPAIR_BUILDING`.

---

### 5. Lộ trình Milestone & Phần Mở rộng Chưa Duyệt (Mục 10.4)
* **Triển khai Phase 2 theo 6 Milestone tuần tự (`M1 → M6`):**
  * **M1:** Migration `003_phase2.sql`, YAML schemas, tách `buildings.condition`. *(Lưu ý phần header `03` ghi chú rằng tại thời điểm cập nhật doc, M1 đã có nền tảng/schema nhưng M2–M6 vẫn là thiết kế/backlog theo `phase2-todo.md`, và các hệ Phase 2 vẫn ở trạng thái dormant nếu chưa nối flow.)*
  * **M2:** Weather Engine & RSS side-channel.
  * **M3:** Threat Engine, Foreshadowing, Crisis Queue + Stage 1/2 escalation, `MITIGATE_THREAT` / `REPAIR_BUILDING` / `FORTIFY_BASE`, `pending_crisis` and autonomy telegraph ESP32.
  * **M4:** Combat Resolver v2 (`RESOLVE_CRISIS`, `FIELD_COMBAT`) + Scavenger autonomy 12h/24h and feedback report.
  * **M5:** External NPCs & Blind Vault.
  * **M6:** Web Companion UI & ESP32 Simulator.
* **Đề xuất mở rộng mới ở Mục 10.4 (Chưa duyệt — chưa được phép code cứng các thông số chưa chốt):**
  * **Điện năng:** Thêm converter chủ động từ `battery_cell` → `power` (đề xuất cân bằng `1 cell → 6 power`, không vượt cap, **chưa triển khai số 6 cho tới khi duyệt**), không biến `electronic_parts` thành điện.
  * **Nhiều Scavenger (Phase 2) & Chuyển đổi từ Cư dân (Phase 3):** Mở rộng `scavengers` để giữ nhiều người đã tuyển & chọn `scavenger_id` khi đi (nhưng **vẫn chỉ 1 expedition đang chạy trên toàn thế giới**); việc chuyển dân thường thành Scavenger để sang GĐ3.
  * **Dân số & Người xin trú (`station_population` vs `wanderers`):** Tách người trong trạm và người ngoài trạm chờ quyết định (`WANDERER_ARRIVAL`), đẩy thành milestone xã hội riêng (Phase 3 hoặc Phase 2.x được duyệt), giữ nguyên `Realchill` không chết người khi offline.

---

Nếu bạn muốn bước tiếp theo (ví dụ: rà soát điểm xung đột, chuẩn bị checklist triển khai cho một Milestone cụ thể, hay chốt các con số còn mở ở mục 10.4 / Nhóm B), cứ nêu yêu cầu cụ thể nhé.