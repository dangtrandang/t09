Dưới đây là một file chuẩn **Source of Truth (Master Design & Implementation Contract)** được thiết kế chuyên biệt để **AI Agent** đọc xong là nắm trọn triết lý, ranh giới cấm, kiến trúc hệ thống và biết chính xác cần xây dựng/kiểm tra thành phần gameplay nào.

Mày có thể lưu nó thành `00-T09-MASTER-CORE.md` đặt ngang hàng với 4 file spec cũ của mày và bảo Agent dùng file này làm **tài liệu định hướng tối cao (ưu tiên khi có mâu thuẫn)**.

---

```markdown
# T09 — TRẠM 09: TRIẾT LÝ GAME & KIẾN TRÚC GAMEPLAY CỐT LÕI
> **Mục đích tài liệu:** Đây là tài liệu chuẩn mực tối cao (Source of Truth) định nghĩa triết lý thiết kế, ranh giới hệ thống và các thành phần gameplay sẽ triển khai cho dự án **T09 (Trạm 09)**.
> **Đối tượng đọc:** AI Coding Agents, Design Agents và Developers.
> **Quy tắc ưu tiên:** Mọi implementation trên VPS, giao diện trên ESP32, logic cân bằng và sinh văn bản (LLM/Template) **bắt buộc phải tuân thủ** các nguyên tắc trong tài liệu này. Nếu có mâu thuẫn giữa các spec cũ và tài liệu này, ưu tiên tài liệu này.

---

## 1. ĐỊNH VỊ SẢN PHẨM & MÔ HÌNH VẬN HÀNH

- **Thể loại:** Quản lý sinh tồn bất đồng bộ (Asynchronous Survival Command) vận hành theo thời gian thực.
- **Vai trò người chơi:** `Station Commander` — người đứng đầu Trạm 09. Người chơi **không** trực tiếp điều khiển nhân vật đi bắn nhau; người chơi quản lý nguồn lực, ra chỉ thị, ủy quyền, xử lý khủng hoảng và chịu trách nhiệm cho hậu quả dài hạn.
- **Kiến trúc phần cứng & tương tác:**
  - **VPS (Central Source of Truth):** Chạy toàn bộ simulation thời gian thực, Deterministic RNG, Decision Engine, Event Ledger và quản lý trạng thái thế giới.
  - **ESP32 (Diegetic Command Terminal):** Thiết bị vật lý trên bàn làm việc dùng để theo dõi trạng thái Trạm 09 dạng điện tín (Telegraph UI) và gửi lệnh nhanh trong các khoảng thời gian ngắn trong ngày.
  - **Full Log / Web / App View (Optional Companion):** Hiển thị tường trình chi tiết (5-part Debriefing Report), Event Ledger, Lore và quản lý cấu hình chuyên sâu.

---

## 2. TRIẾT LÝ THIẾT KẾ CỐT LÕI (NON-NEGOTIABLE PILLARS)

### Pillar 1: Tách biệt "Nhịp độ chơi" và "Bản chất sinh tồn"
> **"Không trừng phạt sự vắng mặt không có nghĩa là miễn trừ hậu quả của quyết định."**
- **Realchill là nhịp độ (Pacing):** Game tôn trọng đời sống thật. Không ép người chơi online liên tục; không tự giết sạch người, không xóa kho, không đánh sập Trạm 09 chỉ vì người chơi ngủ hoặc bận việc vài ngày.
- **Sinh tồn là bản chất (Core Tension):** Mọi quyết định quản trị, phân bổ tài nguyên, dùng người và đối phó mối đe dọa đều có đánh đổi thực sự và hậu quả ghi nhận vĩnh viễn.
- **Chống "Pause miễn phí":** Sự vắng mặt không xóa sổ Trạm, nhưng làm **bối cảnh xấu đi và cái giá phải trả đắt lên** (mất cơ hội NPC, trạm rơi vào trạng thái tê liệt cầm cự, phương án xử lý khủng hoảng bị thu hẹp).

### Pillar 2: Chỉ huy có thời hạn & Tự chủ có thể dự đoán (Time-bound Command & Predictable Autonomy)
- Người chơi giữ **quyền quyết định tối cao**, nhưng đội ngũ Trạm 09 không đứng im bất động mãi mãi.
- **Phân tầng hành động khi vắng mặt:**
  1. *Tầng vận hành thường quy & Cầu dao kỹ thuật:* Trạm tự thực thi (ngắt công trình khi chạm sàn tài nguyên, quy trình đã ủy quyền).
  2. *Tầng thế giới bên ngoài:* Thời tiết, Threat và NPC bên ngoài tự vận động theo đồng hồ riêng.
  3. *Tầng vượt quyền hạn (Cần chỉ thị):* Gửi yêu cầu tới Commander với thời hạn **12h** (khẩn cấp hiện trường) hoặc **24h** (chiến lược/nội bộ). Nếu quá hạn không có lệnh, nhân sự tự quyết định dựa trên hồ sơ năng lực/tính cách/chỉ thị trước đó, thực thi và **báo cáo lại quá trình ra quyết định khi về trạm**.
- **Giới hạn quyền tự chủ (Guardrail):** Nhân sự dưới quyền chỉ tự quyết trong phạm vi nhiệm vụ được giao; tuyệt đối không tự ý thay đổi mục tiêu dài hạn hoặc vượt quyền chiến lược của Commander.

### Pillar 3: Minh bạch rủi ro & Facts-First (Risk Legibility & Deterministic Core)
- **Facts-first:** Toàn bộ kết quả gameplay được tính bằng **Rule Engine + Deterministic RNG (seed + Event Ledger)**. LLM hoặc Template **chỉ dùng để diễn đạt/kể chuyện từ dữ liệu Facts**, tuyệt đối **không** được để LLM tự quyết định kết quả logic hay hành động của NPC.
- **Ranh giới trách nhiệm vs. RNG:** Thông tin trong thế giới là *không hoàn toàn* (ước lượng mối đe dọa, báo cáo thiếu, Blind Vault), nhưng người chơi phải luôn đọc được **biên độ rủi ro và công cụ giảm thiểu** trước khi xác nhận lệnh. Hạn chế tối đa các pha roll một phát chết luôn không cảnh báo.

### Pillar 4: Ba cấp độ thất bại (Graduated Failure)
Hệ thống tách bạch rõ 3 cấp độ thất bại để tạo sức nặng sinh tồn mà không gây soft-lock bất công:
1. **Cấp 1 — Thất bại cá nhân:** Scavenger bị thương, hỏng/mất gear, thất bại chuyến đi, hoặc chết thật (để lại `Corpse Beacon`).
2. **Cấp 2 — Thất bại chiến lược:** Trạm chạm sàn tài nguyên dẫn đến tê liệt vận hành (`STASIS`), hỏng công trình, mất NPC Trust/Offer, mất quyền kiểm soát khu vực, Threat leo thang.
3. **Cấp 3 — Thất bại tồn vong (Station Collapse / Game Over):** *Không áp dụng tự động do offline*. Chỉ cân nhắc ở chế độ nâng cao hoặc phase sau nếu có thiết kế vòng lặp di sản riêng.

---

## 3. CÁC THÀNH PHẦN GAMEPLAY SẼ TRIỂN KHAI

### 3.1. Trạm 09 & Hệ thống Tài nguyên (Station & Resources)
- **Tài nguyên lõi:** `Water`, `Food`, `Power`, `Defense`, vật tư tiêu hao (`Supplies`/`Medkits`), `Condition` công trình và kho `Gear`.
- **Cơ chế `Floor 10` (Cầu dao kỹ thuật — Fail-safe Stasis):**
  - Tài nguyên cốt lõi không tụt về 0 để gây chết oan khi offline, mà chạm sàn bảo vệ (`Floor 10`).
  - **BẮT BUỘC đi kèm hậu quả vận hành (Soft Penalty):** Chạm sàn không phải trạng thái an toàn bình thường, mà kích hoạt `LOCKDOWN / STASIS`:
    - *Water chạm sàn:* Khóa một số hoạt động sản xuất/hồi phục.
    - *Power chạm sàn:* Ngắt tự động các công trình tiêu thụ điện.
    - *Food chạm sàn:* Giảm thể lực/hiệu suất, không thể điều động nhiệm vụ nặng.
    - *Thiếu nguồn lực chung:* Đóng băng nâng cấp và mở rộng cho tới khi Commander vực dậy.
- **Công trình & Nâng cấp:** Sửa chữa (`Repair`), gia cố (`Fortify`), nâng cấp chức năng. Cần đánh đổi thực sự giữa chi phí duy trì ngắn hạn và năng lực dài hạn.

### 3.2. Đội ngũ dưới quyền — Scavenger & Cơ chế Tự quyết (Subordinates & Autonomy)
*(Lưu ý cho Agent: Tách biệt hoàn toàn entity `Scavenger/Subordinate` với `External NPC`)*

- **Thuộc tính nhân vật:**
  - `Background / Profession`: Ảnh hưởng chỉ số, kỹ năng và hành vi chuyên môn.
  - `Personality Traits`: Quyết định xu hướng hành động khi quá hạn chờ lệnh (ví dụ: *Cẩn trọng*, *Thực dụng*, *Liều lĩnh*, *Trung thành*). **Phải hiển thị rõ cho Commander để làm cơ sở chiến thuật dùng người.**
  - `Directive Bias`: Xu hướng được định hình dần từ các chỉ thị và phản hồi trước đó của Commander.
  - `Status`: HP, Injury/Critical state, Morale/Trust, Gear equipped.
- **Luồng chỉ huy 5 bước (Command & Autonomy Loop):**
  1. **Trigger:** Phát sinh tình huống vượt quyền hạn (trạng thái `WAITING_ORDER`).
  2. **Wait Window:** Gửi cảnh báo tới ESP32/VPS và mở đồng hồ đếm ngược (**12h** hiện trường / **24h** chiến lược).
  3. **Deterministic Autonomy (Nếu hết hạn không có lệnh):**
     - `Decision Engine` chấm điểm các lựa chọn dựa trên 5 biến: `(Traits + Stats + Directive Bias)`, `(Current Information)`, `(Available Resources/HP/Gear)`, `(Mission Goal & Standing Orders)`, `(Urgency/Threat)`.
     - **Autonomy Risk Cap:** Hành động tự quyết có thể sai lầm và gây hậu quả nặng (mất loot, thương tích, hỏng gear, giảm trust, tăng threat), nhưng ưu tiên cơ chế tổn thương nhiều nấc (trọng thương trước khi chết) để tránh chết oan chỉ vì một lần vắng mặt, trừ khi nhân vật vốn đã ở trạng thái nguy kịch hoặc bị đẩy vào vùng tử địa.
     - Xuất ra cấu trúc Facts gồm `chosen_action`, `waited_duration`, `reason_tags[]`, `outcome`, `deltas`.
  4. **Two-Tier Debriefing Report (Báo cáo khi về trạm):**
     - *Tier 1 — ESP32 Telegraph (3–4 dòng):* Ai + Hết hạn mấy giờ + Chọn gì (lý do chính) + Kết quả/Tổn thất.
     - *Tier 2 — Full Report (Ledger/Log, đủ 5 phần):* (1) Vấn đề ban đầu, (2) Thời gian đã chờ lệnh, (3) Lý do chọn phương án đó, (4) Hành động đã làm, (5) Kết quả & hậu quả.
  5. **Post-Report Feedback (Phản hồi chỉ huy — 1 thao tác nhanh):**
     - Commander có thể chọn: `Approve` (ghi nhận, củng cố hành vi & tăng morale), `Reprimand` (chỉnh đốn, cập nhật `Directive Bias` cho lần sau), hoặc `Dismiss` (bỏ qua).

### 3.3. Hệ thống Chuyến thám hiểm (Expedition Loop — 4 Phases)
- **4 pha chuẩn:** `PREPARE / DISPATCH` -> `TRANSIT / EXPLORE` -> `ENCOUNTER (WAITING_ORDER / RESOLUTION)` -> `RETURN / DEBRIEF`.
- **Chiến thuật & Chống lựa chọn tối ưu tuyệt đối (Anti-Dominant Choice):**
  - Các lựa chọn cốt lõi: `FIGHT`, `COUNTERMEASURE`, `RETREAT`, `NEGOTIATE`.
  - **Quy tắc thiết kế balance cho Agent:** Không quy đổi mọi lựa chọn về cùng một trục chi phí. Mỗi lựa chọn phải đánh đổi trên các **trục giá trị khác nhau**:
    - `FIGHT`: Đánh đổi HP/Gear/Nguy cơ tử vong để giữ tài nguyên và uy lực.
    - `COUNTERMEASURE`: Đốt vật tư hiếm/chuyên dụng để giảm mạnh rủi ro thương vong.
    - `RETREAT`: Bảo toàn tính mạng nhưng mất tiến độ, mất loot hoặc tăng Threat đuổi bám.
    - `NEGOTIATE`: Đánh đổi tài nguyên, thông tin hoặc nợ ân tình/NPC Trust.
- **Giới hạn đồng thời:** Giới hạn số lượng sự kiện `WAITING_ORDER` đếm ngược song song (khuyến nghị tối đa 2) để tránh quá tải khi người chơi vắng mặt.

### 3.4. Hệ thống Mối đe dọa & Khủng hoảng (Threat & Crisis)
- **Cấu trúc lõi:** Có `Foreshadowing` (dấu hiệu báo trước), hàng đợi `Max Queue = 2`, có `Cooldown` riêng, có phương án `Mitigation`.
- **Cơ chế "Trượt giá phương án" (Soft Deadline & Stage Escalation):**
  - Crisis **không tự động xử thua Trạm 09** khi người chơi offline.
  - Tuy nhiên, khi vượt qua mốc thời gian cảnh báo (Soft Deadline), Crisis chuyển sang giai đoạn nặng hơn (`Stage 1 -> Stage 2`):
    - Phương án xử lý sớm (rẻ/ít rủi ro) bị khóa hoặc hết hạn.
    - Chỉ còn lại các phương án khắc nghiệt hơn (tốn nhiều tài nguyên hơn, thiệt hại công trình hoặc rủi ro cao hơn).
    - Người bấm quyết định cuối cùng vẫn luôn là `Station Commander`.

### 3.5. NPC bên ngoài & Thế giới (External NPCs & World Simulation)
- **External NPCs (VD: Red Crow, thương nhân, phe phái):**
  - Có `Location` xoay vòng, `Trust`, `Memory` (nhớ hành động quá khứ của Commander), `Offers` có thời hạn và tác động trực tiếp lên thế giới (VD: ảnh hưởng Raiders).
  - **Khác với Scavenger:** Khi Offer/Tối hậu thư hết hạn (12h/24h), External NPC **tự hành động theo lợi ích riêng** (rút kèo, bỏ đi, giảm Trust, hoặc tạo áp lực lên Trạm).
- **World Systems:**
  - `8 Zones` với mức nguy hiểm và loot khác nhau.
  - `Weather System` (hỗ trợ nguồn dữ liệu ngoài RSS/LLM kèm fallback xác định).
  - `Information Asymmetry`: Chỉ cung cấp `Threat Estimate` (ước lượng có sai số phụ thuộc thiết bị/trinh sát), `Story Tapes`, `Map Fragments`, và `Blind Vault` (nội dung niêm phong chờ giải mã).

### 3.6. Di sản & Sổ cái sự kiện (Legacy & Event Ledger)
- **Event Ledger (Immutable Facts Log):** Ghi mọi command, kết quả RNG (kèm seed), quyết định tự chủ, cái chết, thay đổi NPC Trust và biến động trạng thái Trạm; entry quan trọng có `leadership_tags[]` và `leadership_tags_pending[]`.
- **Leadership Tags enum cố định:** Chỉ dùng `HUMANE`, `PRAGMATIC`, `RUTHLESS`, `CAUTIOUS`, `AGGRESSIVE`, `DELEGATED`; gắn theo lựa chọn Commander và feedback. Autonomy timeout dùng `DELEGATED`; `Approve` củng cố tag/bias liên quan, `Reprimand` điều chỉnh DirectiveBias, `Dismiss` không đổi.
- **Dấu vết vật lý & lịch sử:** `Corpse Beacon` (đánh dấu nơi Scavenger chết để cử người thu hồi gear), `NPC Memory`, `Decoded Tapes`, `World State`.
- **Hooks chuẩn bị sẵn cho Phase 3–4 (Bắt buộc có trong Schema ngay từ Phase 1–2):**
  - Mỗi entry quan trọng trong `Event Ledger` phải có `leadership_tags[]` và `leadership_tags_pending[]`; enum cố định `HUMANE`, `PRAGMATIC`, `RUTHLESS`, `CAUTIOUS`, `AGGRESSIVE`, `DELEGATED`, gắn theo lựa chọn Commander và feedback `Approve/Reprimand`.
  - Mục đích: Đảm bảo Phase 3–4 có sẵn dữ liệu lịch sử sạch để hình thành **Bản sắc Trạm 09 (Station Identity)** và hành vi cộng đồng nội bộ mà không phải đập đi xây lại database.

---

## 4. LỘ TRÌNH PHÂN PHA TRIỂN KHAI (SCOPE BOUNDARY)

### Phase 1–2: Core Survival & Command Loop (Triển khai ngay)
- VPS Simulation Engine + Deterministic RNG + Event Ledger (có sẵn `leadership_tags`).
- ESP32 Telegraph UI + Command API.
- Trạm 09: Tài nguyên, Floor 10 (`STASIS` penalties), Công trình, Repair/Fortify/Upgrade.
- Scavenger: Background, Traits, Gear, Injury/Death, Corpse Beacon, Luồng chỉ huy 5 bước (12h/24h timeout -> Deterministic Autonomy -> 2-tier Report -> Post-Report Feedback).
- Expedition 4 phases + 4 lựa chọn chiến thuật + 8 Zones + Weather fallback.
- Crisis System (Foreshadowing, Max Queue 2, Stage Escalation).
- External NPCs (Trust, Memory, Timed Offers, tác động Raiders).
- Legacy: Corpse Beacon, Decoded Tapes, Blind Vault.

### Phase 3–4: Station Identity & Internal Community (Chỉ giữ Hooks, chưa code sâu ở Core)
- Hệ thống cư dân nội bộ đông đảo, phe phái trong trạm, ý chí tập thể.
- Bản sắc xã hội của Trạm 09 phát sinh từ `leadership_tags` tích lũy trong Ledger.
- Các sự kiện chính trị/đạo đức nội bộ dài hạn.

---

## 5. CHỈ THỊ THỰC THI CHO AGENT (AGENT IMPLEMENTATION DIRECTIVES)

Khi đọc tài liệu này để thiết kế schema, viết code, hoặc review spec, Agent **BẮT BUỘC** thực hiện các quy tắc sau:

### 5.1. Checklist kỹ thuật bắt buộc
1. **Tách Engine khỏi Narrative:** Mọi tính toán (Combat, Autonomy choice, Crisis escalation, Resource decay) phải nằm trong Deterministic Engine trả về JSON Facts. Tuyệt đối không gọi LLM để quyết định state game.
2. **Thiết kế Schema tường minh cho Autonomy Report:**
   ```json
   {
     "event_id": "evt_001",
     "entity_type": "SCAVENGER",
     "entity_id": "scav_02",
     "trigger_type": "TIMEOUT_AUTO_DECISION",
     "waited_hours": 12,
     "context_summary": "Raider ambush in Zone 3",
     "decision_factors": ["TRAIT_CAUTIOUS", "LOW_AMMO", "DIRECTIVE_PRESERVE_LIFE"],
     "chosen_action": "RETREAT",
     "outcome_facts": { "hp_delta": -15, "loot_lost_pct": 100, "status": "SAFE_RETURN" },
     "telegraph_esp32": "SCAV-02 [AUTO 12H]\nACT: RETREAT (Low Ammo)\nRES: SAFE | -15HP | 0 LOOT",
     "leadership_tags_pending": ["DELEGATED"],
     "feedback_state": "AWAITING_REVIEW"
   }
   ```
3. **Định nghĩa rõ Bảng hậu quả `Floor 10`:** Không để tài nguyên chạm 10 rồi dừng im không có tác dụng phụ. Phải code rõ trạng thái `STASIS` và danh sách hành động bị khóa/giảm hiệu suất tương ứng với từng loại tài nguyên.
4. **Định nghĩa rõ Stage Escalation của Crisis:** Mỗi Crisis phải có ít nhất `Stage 1 (Fresh)` và `Stage 2 (Escalated)` với danh sách options/costs khác nhau khi vượt Soft Deadline.
5. **Viết Balance Simulation / Test trước khi chốt số liệu:** Với các lựa chọn `FIGHT / COUNTERMEASURE / RETREAT / NEGOTIATE`, chạy kiểm thử kịch bản (hoặc simulation script) để chứng minh **không tồn tại 1 lựa chọn duy nhất luôn tối ưu trong mọi hoàn cảnh**.

## Addendum — Quyết định thiết kế đã chốt (ưu tiên mô tả cũ phía trên)

- **Timeout phân loại:** Scavenger dùng `field_timeout_hours: 12` cho sự cố hiện trường và `strategic_timeout_hours: 24` cho sự cố nội bộ/chiến lược. Crisis có `soft_deadline_hours` riêng 24–36h (Raiders 36h) để kích hoạt Stage Escalation.
- **Floor 10 / Wake 20:** Cờ độc lập `water_stasis`, `power_stasis`, `food_stasis`; `wake_threshold: 20`; cờ bật ở `<=10`, tắt ở `>=wake_threshold`. Water khóa hoạt động tiêu thụ nước; Power ngắt công trình tiêu thụ điện và khóa nâng cấp/mở rộng; Food giới hạn stamina 60 và khóa dispatch Tier 3–4. Có thể giữ `is_hibernating = any(flags)` tương thích.
- **Scavenger Autonomy:** 5 bước Trigger (`WAITING_ORDER`) → Wait Window (12h/24h) → Deterministic Autonomy → Two-Tier Debrief → Feedback (`Approve`/`Reprimand`/`Dismiss`). Traits: `CAUTIOUS`, `PRAGMATIC`, `RECKLESS`, `LOYAL`. `Score(action) = BaseWeight(Trait, action) + StateModifier(HP, Supplies/Ammo, Threat) + DirectiveBias(action)`. Tie-break bằng deterministic RNG; ghi tối đa 3 yếu tố vào `decision_factors[]`. Risk Cap hạn chế chết tức thì lần tự quyết đầu trừ khi nguy kịch/tử địa.
- **Debrief:** `telegraph_esp32` tối đa 3–4 dòng ngắn; Full Report gồm vấn đề, thời gian chờ, lý do, hành động, kết quả/hậu quả. Approve: morale tăng nhẹ + củng cố bias; Reprimand: morale giảm nhẹ + điều chỉnh bias; Dismiss: không đổi.
- **Event Ledger leadership tags:** `leadership_tags[]`, `leadership_tags_pending[]`; enum cố định duy nhất `HUMANE`, `PRAGMATIC`, `RUTHLESS`, `CAUTIOUS`, `AGGRESSIVE`, `DELEGATED`. Gắn theo lệnh Commander và feedback; autonomy timeout dùng `DELEGATED`. `Approve` củng cố tag/bias liên quan, `Reprimand` chỉnh bias, `Dismiss` không đổi.

### 5.2. Danh sách CẤM (Hard Constraints — DO NOT)
- **KHÔNG** tự động kích hoạt Game Over / xóa sạch kho / giết toàn bộ nhân sự ở căn cứ chỉ vì người chơi offline.
- Timeout phải chạy Decision Engine xác định và áp dụng hậu quả phù hợp; không tạo lối thoát mặc định không mất phí.
- **KHÔNG** gộp chung logic xử lý của `Scavenger` (dưới quyền, chờ lệnh, nộp báo cáo) với `External NPC` (độc lập, tự rút offer).
- **KHÔNG** đẩy text tường trình dài lên màn hình ESP32; mọi sự kiện phải có trường `telegraph_esp32` ngắn gọn (tối đa 3–4 dòng).
- **KHÔNG** ẩn hoàn toàn rủi ro trước khi người chơi bấm xác nhận; luôn cung cấp `Threat Estimate` và thông tin công cụ giảm thiểu (`Countermeasure` / `Gear` / `Trait fit`).
```
