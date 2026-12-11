

---

```markdown
# BUILD SPECIFICATION: TẦN SỐ CUỐI — TRẠM 09 (`REALCHILL`)
**Loại dự án:** Greenfield Full-stack TypeScript (Server + SQLite + Web Companion + ESP32 Simulator + Docker)
**Mục tiêu:** Xây dựng mới hoàn toàn từ đầu, sạch sẽ, không kế thừa codebase cũ bị bug loop. Tuân thủ nghiêm ngặt kiến trúc deterministic, Realchill invariants và Device-Agnostic API.

---

## 1. TECH STACK & MÔI TRƯỜNG ĐÓNG GÓI (BẮT BUỘC)

* **Runtime:** Node.js `22+` LTS, TypeScript (`"strict": true`).
* **Backend Server:** Fastify + Zod (schema validation) + `yaml` (nạp config game).
* **Database:** SQLite (`node:sqlite` hoặc `better-sqlite3`) chạy chế độ `WAL` (`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`). Mọi mutation và catch-up thời gian chạy trong transaction độc quyền `BEGIN IMMEDIATE` (`withTx()`).
* **Frontend (Web Companion + ESP32 Simulator `240×135`):** React + Vite + TypeScript (build static file cho Fastify serve cùng 1 port, không cần chạy 2 server lúc production).
* **Test Runner:** `vitest` (hoặc `node:test`).
* **Deployment / Docker:**
  * `Dockerfile` (multi-stage build: build frontend + server -> image chạy production gọn nhẹ).
  * `docker-compose.yml`:
    * Expose port `3000:3000`.
    * Mount volume `./data:/app/data` để lưu `realchill.db` bền vững qua mọi lần restart/rebuild.
    * Env mặc định: `TZ=UTC`, `DB_PATH=/app/data/realchill.db`, `RSS_ENABLED=0`, `LLM_ENABLED=0`, `TIME_SCALE=1`.

---

## 2. SÁU LUẬT KIẾN TRÚC BẤT BIẾN (CHỐNG BUG LOOP & LỆCH STATE)

Antigravity **BẮT BUỘC** tuân thủ 6 nguyên tắc sau trước khi viết bất kỳ dòng code gameplay nào:

1. **KHÔNG DÙNG BACKGROUND TICK LOOP (`setInterval`):**
   * **Cấm tuyệt đối** tạo vòng lặp `setInterval` hay `while (true)` trong server để trừ tài nguyên hoặc tự đẩy thời gian.
   * Thời gian thế giới chỉ tiến lên thông qua hàm đồng bộ duy nhất: **`advanceWorldTo(db, worldId, nowUtcMs)`** bên trong `withTx()` khi có API request (đọc state hoặc gửi command).
   * `advanceWorldTo()` phải **tuyệt đối idempotent**: gọi 1 lần hay 100 lần với cùng `nowUtcMs` phải cho ra đúng 1 kết quả, không tạo trùng Heartbeat, không tạo trùng Crisis hay Ledger entry. `worlds.last_advanced_at_utc_ms` phải tăng đơn điệu (`Math.max`).
2. **TÁCH ĐÔI SYNC CORE vs. ASYNC SIDE-CHANNEL:**
   * `withTx()` và toàn bộ `engine/*` chạy **100% đồng bộ (synchronous)** — **CẤM** `async/await`, `fetch`, gọi RSS hay LLM bên trong `withTx()`.
   * Kéo RSS và gọi LLM (nếu được bật) chỉ chạy ở **Async Side-Channel** (`services/weather-ingest.ts`, `services/blind-vault-gen.ts`), rồi ghi kết quả vào SQLite cache (`daily_weather`, `blind_vault_entries`, `narration_cache`). Engine chỉ đọc đồng bộ từ DB và tự fallback sang YAML/PRNG nếu thiếu cache.
3. **KHÔNG FRONTEND POLLING FEEDBACK LOOP:**
   * Web UI không được gọi `POST /api/v1/commands` từ trong `useEffect` hoặc render loop.
   * Mọi hành động thay đổi state phải do người dùng bấm nút hoặc batch sync thủ công, luôn kèm `idempotency_key` duy nhất (UUID / `device_id:seq`).
4. **DETERMINISTIC RNG & APPEND-ONLY EVENT LEDGER:**
   * **Cấm tuyệt đối `Math.random()`** trong `engine/*`. Dùng `DeterministicRng` (SHA-256 + Mulberry32) derive từ `(world_seed, scope, key, index)`.
   * Mọi sự kiện quan trọng phải append vào `event_ledger` (`seed`, `preconditions_json`, `facts_json`, `outcome_json`, `consequences_json`, `summary_short <= 140 chars`).
5. **LUẬT `REALCHILL` (KHÔNG PHẠT CHẾT OAN KHI OFFLINE):**
   * Khi người chơi vắng mặt (1 ngày, 7 ngày hay 30 ngày), server **tuyệt đối không được**:
     1. Phá hủy Trạm 09.
     2. Giết cư dân hoặc Scavenger đang ở căn cứ.
     3. Xóa tài nguyên kho hoặc hạ cấp công trình.
     4. Tự động xử thua một khủng hoảng đang chờ (`CRISIS_PENDING`) hoặc một kỳ ngộ (`WAITING_ORDER`).
6. **SINGLE AUTHORITY & DEVICE-AGNOSTIC:**
   * Server SQLite là nguồn chân lý duy nhất. Web, ESP32 thật (`/api/v1/esp/*`), và ESP32 Simulator dùng chung Game Engine và trạng thái thế giới.

---

## 3. CẤU TRÚC THƯ MỤC MỤC TIÊU

```text
realchill/
├── Dockerfile
├── docker-compose.yml
├── package.json
├── tsconfig.json
├── content/
│   └── world/
│       ├── resources.yaml          # Khởi đầu, giới hạn kho, tiêu hao/ngày, sàn ngủ đông, chi phí nâng cấp
│       ├── buildings.yaml          # 5 công trình Lv1..Lv4
│       ├── zones.yaml              # 8 khu vực (4 tier) + threat_exposure
│       ├── items.yaml              # Stackable items (gồm mutant_tissue, mutant_herb)
│       ├── recipes.yaml            # Công thức Workbench (gồm thuốc/sửa đồ Tầng 1)
│       ├── gear.yaml               # 3 slots, 4 rarities, 7 affixes + caps
│       ├── backgrounds.yaml        # 5 nghề nghiệp Scavenger
│       ├── weather_p2.yaml         # 12 mã thời tiết + modifiers + keyword_rules + fallback templates
│       ├── threats_p2.yaml         # mutant_beast, mutant_flora, roaming_raiders + foreshadowing templates
│       ├── combat_p2.yaml          # Hệ số Combat 2 lớp + loot/building damage
│       ├── external_npcs_p2.yaml   # old_hung, dr_mai, tuan_spark, red_crow + offers
│       └── blind_vault_fallback.yaml
├── server/
│   └── src/
│       ├── index.ts                # Fastify bootstrap + static web serve + optional async cron
│       ├── config/yaml-loader.ts   # Load & Zod-validate toàn bộ content/world/*.yaml
│       ├── db/
│       │   ├── connection.ts       # SQLite WAL + withTx() (BEGIN IMMEDIATE) + migration runner
│       │   └── migrations/
│       │       └── 001_init.sql    # Unified greenfield schema (Core + Phase 2)
│       ├── rng/deterministic-rng.ts
│       ├── clock/
│       │   ├── time-utils.ts       # UTC ms <-> GMT+7 dayKey (06:00 GMT+7 heartbeat)
│       │   └── catchup.ts          # advanceWorldTo() — pure synchronous chronological processor
│       ├── engine/
│       │   ├── bootstrap.ts        # Khởi tạo Trạm 09 chuẩn hóa (world_seed, base, starter scavenger, 4 NPCs, vault)
│       │   ├── ledger.ts           # appendLedger()
│       │   ├── resource-cycle.ts   # applyDailyHeartbeat(), recomputeHibernationState()
│       │   ├── scavenger.ts        # Stats, gear bonuses + caps, death -> corpse_beacon + candidates
│       │   ├── expedition.ts       # 4 phases (TRAVELING_OUT -> EXPLORING/WAITING_ORDER -> RETURNING -> ARRIVED_WAIT_CLAIM)
│       │   ├── weather.ts          # Đọc daily_weather đồng bộ hoặc deterministic fallback
│       │   ├── threat-crisis.ts    # Threat Engine, Foreshadowing Chain (>=2 clues), Crisis Queue (max 2, freeze, 48h cooldown)
│       │   ├── combat-resolver.ts  # 2-Layer Combat Resolver (Field + Base Defense Safety)
│       │   ├── npc.ts              # 4 External NPCs rotation, memory (max 5), trust, trade
│       │   └── blind-vault.ts      # Discovery, Zod Guardrails, resolution
│       ├── commands/
│       │   └── command-handler.ts  # Idempotent dispatcher cho mọi command
│       ├── services/               # ASYNC ONLY (chạy ngoài withTx)
│       │   ├── weather-ingest.ts   # RSS fetch (timeout 8s, max 256KB) + optional LLM + keyword fallback
│       │   └── blind-vault-gen.ts  # Optional LLM generation + Zod Guardrails
│       └── api/
│           ├── state-view.ts       # buildCoreWorldState() & buildEspState() (<= 3,584 B hard cap)
│           ├── core-routes.ts      # /api/v1/world/state, /commands, /commands/batch
│           ├── esp-routes.ts       # /api/v1/esp/state, /esp/sync
│           └── admin-routes.ts     # /api/v1/admin/* (time advance, rss/llm toggles, weather refresh, blind vault stats)
├── server/tests/                   # Automated verification suite
└── web/                            # React + Vite Web Companion + ESP32 240x135 Simulator
```

---

## 4. DATABASE SCHEMA (`001_init.sql` — UNIFIED GREENFIELD)

Thiết kế sạch ngay từ `001_init.sql` (đã giải quyết triệt để tách cột `buildings.condition`, `threat_states`, `foreshadowing_clues`, `crises.soft_deadline_utc_ms`):

* `worlds`: `id`, `world_seed`, `time_scale` (default `1`), `field_timeout_hours` (default `12`), `strategic_timeout_hours` (default `24`), `rss_enabled` (`0`), `llm_enabled` (`0`), `rss_feeds_json`, `last_advanced_at_utc_ms`, `last_heartbeat_day_key`, `state_rev`.
* `base_resources`: `world_id`, `water`, `food`, `power`, `defense`, max values, `water_stasis`, `power_stasis`, `food_stasis`, derived `is_hibernating`.
* `buildings`: `(world_id, building_id)`, `level` (`1..4`), `status` (`'ACTIVE' | 'PAUSED_HIBERNATION'`), `condition` (`'INTACT' | 'DAMAGED' | 'CONTAMINATED'`). *(Chú ý: `recomputeHibernationState()` CHỈ được phép sửa `status`, tuyệt đối không chạm `condition`.)*
* `scavengers`: `id`, `world_id`, `name`, `background_id`, `traits_json` (`CAUTIOUS|PRAGMATIC|RECKLESS|LOYAL`), `directive_bias_json`, `autonomy_decision_count`, `status`, `hp`, `stamina`, `radiation`, `morale`, equipped gear IDs, timestamps.
* `expeditions`: `id`, `world_id`, `scavenger_id`, `zone_id`, `phase` (`TRAVELING_OUT|EXPLORING|WAITING_ORDER|RETURNING|ARRIVED_WAIT_CLAIM|COMPLETED|FAILED_DEAD`), `waiting_type` (`FIELD|STRATEGIC`), `started_at_utc_ms`, `total_duration_ms`, `paused_at_utc_ms`, `waiting_deadline_utc_ms`, `pending_event_json`, `decision_factors_json` (max 3), `telegraph_esp32` (max 4 lines), `debrief_json`, `staged_loot_json`, `staged_gear_json`, `log_json`, `seed`.
* `scavenger_candidates`: `id`, `world_id`, `name`, `background_id`, `stats_json`, `created_at_utc_ms`.
* `inventory_items`: `(world_id, item_id)`, `quantity`.
* `gear_items`: `id`, `world_id`, `slot` (`'weapon'|'armor'|'accessory'`), `name`, `rarity` (`'common'|'uncommon'|'rare'|'epic'`), `durability`, `max_durability`, `affixes_json`, `is_equipped_by`.
* `corpse_beacons`: `id`, `world_id`, `scavenger_id`, `scavenger_name`, `zone_id`, `gear_ids_json`, `created_at_utc_ms` (giữ tối đa 1 beacon active mới nhất).
* `threat_states`: `(world_id, threat_system)` (`'mutant_beast'|'mutant_flora'|'roaming_raiders'`), `state` (`'DORMANT'|'BUILDING_PRESSURE'|'FORESHADOW_1'|'FORESHADOW_2'|'QUEUED_FROZEN'|'CRISIS_ACTIVE'|'COOLDOWN_48H'`), `pressure` (`0..150`), `severity` (`1..3`), `cause_chain_key`, `prepared_mitigation_pct` (`0..60`), `last_cause_source`, `updated_at_utc_ms`.
* `foreshadowing_clues`: `id`, `world_id`, `threat_system`, `cause_chain_key`, `stage` (`1|2`), `title`, `detail`, `mitigated`, `ledger_seq`, `occurred_at_utc_ms`, `UNIQUE(world_id, threat_system, cause_chain_key, stage)`.
* `crises`: `id`, `world_id`, `threat_system`, `cause_chain_key`, `severity` (`1..3`), `status` (`CRISIS_PENDING|RESOLVED`), `stage` (`1|2`), `soft_deadline_hours` (`24|36`), `soft_deadline_utc_ms`, `stage_options_json` (options include `id`, `cost`, `locked`), `escalated_at_utc_ms`, `created_at_utc_ms`, `resolved_at_utc_ms`, `outcome_json`.
* `threat_cooldowns`: `(world_id, threat_system)`, `cooldown_until_utc_ms`.
* `daily_weather`: `(world_id, day_key)`, `weather_code`, `source` (`'RSS_LLM'|'RSS_KEYWORD'|'DETERMINISTIC_FALLBACK'`), `headline_raw_json`, `esp_bulletin`, `web_bulletin`, `modifiers_json`, `created_at_utc_ms`.
* `external_npcs`: `(world_id, npc_id)`, `trust_score` (`-100..100`), `attitude`, `current_zone_id`, `rotation_day_key`, `flags_json`, `memory_summary_json` (max 5), `last_traded_day_key`, `updated_at_utc_ms`.
* `blind_vault_entries`: `id`, `world_id`, `kind` (`'vault_encounter'|'vault_radio_signal'|'vault_lore_fragment'`), `min_tier`, `max_tier`, `status` (`'SEALED'|'DISCOVERED'|'CLAIMED'|'FAILED'`), `source`, `payload_json`, `discovered_in_exp_id`, `created_at_utc_ms`, `resolved_at_utc_ms`.
* `narration_cache`: `cache_key`, `world_id`, `scope`, `payload_json`, `created_at_utc_ms`.
* `decoded_tapes`: `(world_id, tape_id)`, `decoded_at_utc_ms`, `lore_text`.
* `event_ledger`: `seq` (autoincrement), `world_id`, `event_type`, `actor_type`, `occurred_at_utc_ms`, `seed`, `summary_short` (`<= 140` chars), `preconditions_json`, `facts_json`, `outcome_json`, `consequences_json`, `leadership_tags_json`, `leadership_tags_pending_json`. Allowed tag enum: `HUMANE|PRAGMATIC|RUTHLESS|CAUTIOUS|AGGRESSIVE|DELEGATED`.
* `command_idempotency`: `(world_id, idempotency_key)`, `command_type`, `result_status`, `response_json`, `created_at_utc_ms`.

*(Ghi chú mở rộng cho Phase 3/4 tương lai: không triển khai cư dân nội bộ/tội phạm ở bản này, nhưng giữ `CombatResolver` có sẵn tham số `assignedGuardCount = 0`, `external_npcs` gắn theo `world_id`, và `scavengers` dùng UUID độc lập.)*

---

## 5. ĐẶC TẢ GAMEPLAY CHI TIẾT (PHASE 1 + PHASE 2 TÍCH HỢP)

### 5.1. Thời gian, Tài nguyên & Công trình
* **Quy ước thời gian:** 1 ngày game = `24 giờ thực / time_scale`. Lưu UTC ms, hiển thị GMT+7. `Daily Heartbeat` kích hoạt tại mỗi mốc `06:00 GMT+7` đã đi qua trong `advanceWorldTo()`.
* **4 Tài nguyên (`0..max`):** `water`, `food`, `power`, `defense`.
  * Tiêu hao cơ bản/ngày (`resources.yaml`): `water -10`, `food -10`, `power -8`. `defense` **KHÔNG** tự giảm hoặc tự hồi thụ động.
  * **Thứ tự tính toán mỗi Heartbeat:**
    1. Xác định `weather` cho `dayKey`.
    2. Tính sản lượng từng công trình (`water_purifier`, `hydroponic_garden`, `solar_grid`). Nếu `buildings.condition !== 'INTACT'` (`DAMAGED` hoặc `CONTAMINATED`) -> sản lượng **giảm `50%`** (`Math.floor(out * 0.5)`), **không hạ `level`**.
    3. Nếu `is_hibernating`: `water_purifier` & `hydroponic_garden` dừng (`status = 'PAUSED_HIBERNATION'`), nhưng **`solar_grid` vẫn chạy** để người chơi có thể phục hồi điện.
    4. Cộng sản lượng -> áp dụng weather modifier -> trừ tiêu hao cơ bản -> **kẹp sàn `Realchill = 10`** cho `water/food/power` (không bao giờ về `0` hoặc âm do Heartbeat) -> kẹp trần `*_max`.
    5. Chạy `recomputeHibernationState()`: nếu `water <= 10 || food <= 10 || power <= 10` -> `is_hibernating = 1` (trần stamina Scavenger còn `60%`, khóa đi Tier 3–4 cho tới khi `water > 20 && food > 20 && power > 20`). Khi `power > 10` và tài nguyên vượt ngưỡng thoát -> khôi phục `ACTIVE`.
* **5 Công trình (`Lv1 -> Lv4`, cấu hình chi phí nâng cấp & kho trần trong `resources.yaml` & `buildings.yaml`):**
  * `radio_station`: mở Tier 1..4; Lv4 `+15%` tỉ lệ phát hiện Blind Vault (`+0%/+5%/+10%/+15%`).
  * `water_purifier`: `+4/+8/+13/+18 water/ngày`; Lv3+ tẩy `-5 radiation/giờ` khi nghỉ.
  * `hydroponic_garden`: `+4/+8/+12/+17 food/ngày`.
  * `workbench`: mở công thức Tầng 1..4; Lv3+ giảm chi phí sửa/chế tạo.
  * `solar_grid`: `+6/+11/+16/+22 power/ngày`; tăng `defense_max` thêm `+15` mỗi cấp.
  * **Cam kết:** Nâng cấp công trình **KHÔNG BAO GIỜ** làm tăng áp lực hoặc tần suất Threat/Crisis.

### 5.2. Scavenger, Gear Random Stat & Legacy
* **4 chỉ số (`0..100`):** `hp` (`<=30` trọng thương `+25%` thời gian đi; `<=0` chết ngoài thực địa), `stamina` (`<20` tăng `+15%` rủi ro sự cố; hồi khi nghỉ ở trạm nếu đủ nước/lương thực), `radiation` (`>=50` giảm `15%` loot; `>=80` mất `5 hp` mỗi pha di chuyển), `morale` (`>=80` `+10%` rare find; `<=25` tăng tiêu hao stamina).
* **5 nghề (`backgrounds.yaml`):** `electrician`, `field_medic`, `courier`, `mechanic`, `night_guard` với đúng buff/trade-off trong `01-world-design.md`.
* **Gear (`3` slots: `weapon`, `armor`, `accessory`):**
  * Rarity: `common` (`1` affix, dur `20`), `uncommon` (`2`, dur `28`), `rare` (`2-3`, dur `36`), `epic` (`3-4`, dur `45`).
  * 7 Affix khóa cứng (`gear.yaml` định nghĩa biên `%` + quy tắc cộng dồn & cap): `combat_power`, `evasion`, `rad_resist`, `loot_bonus`, `rare_find`, `speed_boost` (**giá trị âm = giảm thời gian chuyến đi**), `durability_save`.
  * Độ bền về `0` -> **hỏng tạm thời** (mất buff, không xóa vật phẩm), sửa bằng `repair_kit` hoặc `REPAIR_GEAR` tại `workbench`.
* **Legacy (`Corpse Beacon`):** Chết ngoài thực địa (`hp <= 0`) -> giữ nguyên căn cứ, kho, bản đồ, NPC memory, Blind Vault; rơi 3 món gear đang mặc thành `corpse_beacon` tại `zone_id` đó (chỉ giữ `1` beacon mới nhất); sinh `2–3` ứng viên mới để tuyển miễn phí; Scavenger đời sau quay lại đúng khu đó sẽ thu hồi lại bộ gear cũ.

### 5.3. Bản đồ 8 Khu vực & Vòng lặp RTS 4 Pha
* **8 khu (`zones.yaml`):**
  * Tier 1 (`15m` `old_tenement`, `20m` `abandoned_market`)
  * Tier 2 (`30m` `field_hospital`, `35m` `power_substation` cần `1 map_fragment`)
  * Tier 3 (`45m` `flooded_metro` cần `filter_mask`, `55m` `container_port` cần `2 map_fragment`)
  * Tier 4 (`75m` `research_lab` cần `rad_suit`, `90m` `broadcast_tower` cần `3` manh mối/tapes cốt truyện)
* **4 Pha chuyến đi:**
  1. `TRAVELING_OUT` (`0%..30%` T)
  2. `EXPLORING` (`30%..70%` T): có thể kích hoạt `WAITING_ORDER` (`ENCOUNTER` / `CORPSE_BEACON` / `FIELD_COMBAT` / `EXTERNAL_NPC` / `BLIND_VAULT`) và **đóng băng đồng hồ**.
  3. `RETURNING` (`70%..100%` T)
  4. `ARRIVED_WAIT_CLAIM` (`100%`): chờ `CLAIM_EXPEDITION`.
* **Timeout `WAITING_ORDER`:** `FIELD` outside the death zone uses `12h`; `STRATEGIC` internal/strategic events use `24h`. Expiry invokes deterministic autonomy; no free automatic safe-retreat default.

### 5.4. Bảy Hệ thống Phase 2 (Triển khai Đầy đủ)
1. **Threat Engine (`mutant_beast`, `mutant_flora`, `roaming_raiders`):**
   * `DORMANT -> BUILDING_PRESSURE -> FORESHADOW_1 (pressure >= 35) -> FORESHADOW_2 (pressure >= 70) -> CRISIS_ACTIVE / QUEUED_FROZEN (pressure >= 100) -> COOLDOWN_48H`.
   * Tích tụ áp lực từ `Daily Heartbeat` (weather bias, `red_crow` trust) + chuyến đi về (`zone.threat_exposure`), **không nhân với level công trình**.
2. **Foreshadowing Chain (Nhân quả Bắt buộc):**
   * Phải ghi thật cả `stage = 1` và `stage = 2` vào `foreshadowing_clues` + `event_ledger` trước khi sinh `CRISIS_PENDING`. **Cấm tạo ngược**.
   * Ở `FORESHADOW_1`/`2`, mở khóa lệnh `MITIGATE_THREAT` (tiêu hao vật tư khắc chế để hạ `pressure` hoặc tăng `prepared_mitigation_pct` tối đa `60%`).
3. **Crisis Queue:**
   * Tối đa `2` `CRISIS_PENDING` cùng lúc (khác `threat_system`).
   * Nếu trùng `threat_system` đang chờ -> gộp tăng `severity = MIN(3, severity + 1)` (`CRISIS_MERGED`).
   * Nếu đã đủ `2/2` -> hệ thứ 3 chuyển sang `QUEUED_FROZEN` trong `threat_states` (bảo toàn nguyên `pressure` & `prepared_mitigation_pct`). Khi `RESOLVE_CRISIS` giải phóng 1 slot, tự động thăng cấp `QUEUED_FROZEN` hợp lệ lên `CRISIS_PENDING`.
   * Khi giải quyết xong 1 crisis -> riêng `threat_system` đó vào `threat_cooldowns` `48 giờ`.
   * **`roaming_raiders` 36h Soft Deadline:** Stage 1 dùng cửa sổ 36h; quá hạn tự chuyển sang Stage 2, thay bộ lựa chọn rẻ bằng lựa chọn khắc nghiệt hơn (bao gồm mức cống nạp cao hơn). Stage 2 là cơ chế duy nhất, không có phụ phí thời gian tách rời. Không tự xử thua; Commander vẫn quyết định cuối.
4. **Combat Resolver v2 (2 Lớp Tách biệt + Base Defender Safety):**
   * **Lớp 1 (`Perimeter`):** dùng `base_resources.defense` vs `threat_score` (đã trừ `prepared_mitigation_pct`) -> quyết định hư hại vòng ngoài (`defenseDelta`, `damagedBuildingId`, `buildingCondition`).
   * **Lớp 2 (`Active Defense`):** chỉ kích hoạt `scavengerDefender` nếu có Scavenger `status === 'IDLE' && hp > 30` và có `>= 1` gear `durability > 0` (tính `combat_power`, `evasion`, `rad_resist`, `tactic_id`). **TUYỆT ĐỐI KHÔNG cộng thẳng `defense` + `combat_power`**.
   * **Base Defender Safety:** Scavenger thủ Trạm 09 **KHÔNG THỂ CHẾT**; thua nặng HP chỉ kẹp sàn **`Math.max(15, hp + hpDelta)`** (trọng thương). Ngoài đường (`Field Combat`) vẫn có thể chết (`hp <= 0`).
   * **Sàn Realchill:** Mọi trừ tài nguyên kho do thất bại đều kẹp `>= 10`.
   * **Hậu quả `buildings.condition`:** `mutant_beast` có thể gây `DAMAGED`; `mutant_flora` có thể gây `CONTAMINATED` (sản lượng `-50%`).
5. **Chống Soft-lock (Repair & Fortify):**
   * `REPAIR_BUILDING`: chỉ dùng nguyên liệu Tầng 1 + `power <= 8` (`DAMAGED`: `scrap_metal = 2 + level, power = 2 + level`; `CONTAMINATED`: `clean_water = 1 + floor(level/2), cloth = 1 + level, power = 2`).
   * `FORTIFY_BASE`: tiêu hao `scrap_metal: 3, power: 4` -> tăng `defense +8` (max `defense_max`). Cả Web và ESP32 phải hiển thị rõ preview chi phí & kết quả trước khi bấm.
6. **Weather Engine (12 Mã Khóa Cứng):**
   * `CLEAR_SIGNAL, SOLAR_FLARE, TOXIC_FOG, ACID_RAIN, SCAVENGER_BOOM, RAIDER_ALERT, POWER_SURGE, SUPPLY_SCARCITY, STATIC_STORM, COOL_BREEZE, BLACK_MARKET, ANOMALY_SPIKE`.
   * Mặc định **`rss_enabled = 0`** và **`llm_enabled = 0`** (tắt hoàn toàn). Có thể bật/tắt độc lập qua Admin/env. Mọi lỗi mạng/timeout RSS hoặc LLM đều không được chặn Heartbeat/game loop, tự rơi về `RSS_KEYWORD` hoặc `DETERMINISTIC_FALLBACK`.
7. **External NPCs & Blind Vault:**
   * **4 NPC (`old_hung`, `dr_mai`, `tuan_spark`, `red_crow`):** Gắn với `world_id` (sống qua nhiều đời Scavenger), xoay vị trí mỗi ngày giữa 2 khu sở trường, lưu `memory_summary` (tối đa 5 dòng). `NPC_TRADE` hợp lệ khi đang gặp ở `WAITING_ORDER` hoặc NPC đang ở khu đã mở + `trust_score >= 20` (1 lần/ngày). `red_crow.trust_score >= 25` giảm `25%` áp lực `roaming_raiders` & `-40%` chi phí `NEGOTIATE`; `<= -25` tăng áp lực & `+50%` chi phí.
   * **Blind Vault:** `SEALED -> DISCOVERED -> CLAIMED | FAILED`. Admin API chỉ trả `COUNT(*)` theo `kind` & `status` — **tuyệt đối không lộ `payload_json` của bản ghi `SEALED`**. Mọi entry (YAML hoặc LLM) phải qua Zod Guardrails: whitelist `item_id` trong `items.yaml`; giới hạn sát thương (`Tier 1 >= -15, Tier 2 >= -25, Tier 3 >= -40, Tier 4 >= -55`); giới hạn rarity (`Tier 1 <= uncommon, Tier 2-3 <= rare, Tier 4 <= epic`); giới hạn text ESP32 (`<= 4` trang × `<= 140` chars, `1..3` choices × `<= 28` chars).

*(Ghi chú — Tính năng mở rộng chưa duyệt từ Mục 10.4: KHÔNG tự động bật converter `1 battery_cell -> 6 power`, không bật multi-Scavenger hoặc dân số/người xin trú trong bản core trừ khi có cờ cấu hình riêng sau khi nghiệm thu xong core Phase 1+2.)*

---

## 6. API CONTRACT & GIỚI HẠN ESP32

* **State Endpoints:**
  * `GET /api/v1/world/state`: chạy `advanceWorldTo(now)` trong `withTx()` rồi trả `CoreWorldState` đầy đủ (`world`, `base_resources`, `buildings` kèm `repair_preview`, `fortify_preview`, `scavengers`, `candidates`, `inventory`, `gear`, `expedition`, `corpse_beacon`, `weather`, `threats`, `foreshadowing`, `crises` kèm `soft_deadline_utc_ms` & `choices[].cost_preview`, `external_npcs`, `blind_vault_progress`, `recent_ledger`).
  * `GET /api/v1/esp/state`: nén payload **bắt buộc `<= 3,584` bytes UTF-8**. Nếu có cả `CRISIS_PENDING` và `WAITING_ORDER`, ưu tiên `alert_priority = 'CRISIS'` và `pending_crisis` lên đầu, **nhưng vẫn giữ `pending_event` độc lập**. Thứ tự cắt giảm nếu vượt `3,584` B: `inbox` dư -> `cache.gear` dư -> `actions` phụ -> `bulletin` -> **cấm cắt mất `pending_crisis` hoặc `pending_event`**.
* **Command Endpoints (Idempotent):**
  * `POST /api/v1/commands` & `POST /api/v1/commands/batch` & `POST /api/v1/esp/sync`
  * Danh sách `command_type`:
    * Core: `DISPATCH_EXPEDITION`, `CLAIM_EXPEDITION`, `REPLY_EVENT`, `USE_ITEM`, `EQUIP_GEAR`, `CRAFT_ITEM`, `REPAIR_GEAR`, `UPGRADE_BUILDING`, `RECRUIT_SCAVENGER`.
    * Phase 2: `MITIGATE_THREAT`, `RESOLVE_CRISIS`, `REPAIR_BUILDING`, `FORTIFY_BASE`, `NPC_TRADE`.
* **Admin Endpoints:**
  * `POST /api/v1/admin/advance-time` (chỉ phục vụ test/dev mode khi bật `ENABLE_ADMIN_TIME_SKIP=1`), `PATCH /api/v1/admin/config` (field timeout cố định `12h`, strategic timeout cố định `24h`; không còn tùy chọn Scavenger `36h/Disabled`), `PATCH /api/v1/admin/rss`, `PATCH /api/v1/admin/llm`, `POST /api/v1/admin/weather/refresh`, `GET /api/v1/admin/blind-vault/stats`, `POST /api/v1/admin/blind-vault/generate`.

---

## 7. LỘ TRÌNH XÂY DỰNG & TEST BẮT BUỘC (ANTIGRAVITY EXECUTION PLAN)

Yêu cầu Antigravity triển khai tuần tự và **chạy test pass hết từng bước** trước khi qua bước sau:

1. **Bước 1 — Foundation & Docker:** Tạo repo, `Dockerfile`, `docker-compose.yml`, SQLite WAL + `001_init.sql`, `DeterministicRng`, `yaml-loader.ts` + toàn bộ file `content/world/*.yaml`, `bootstrap.ts`, `ledger.ts`.
2. **Bước 2 — Core Engine & Anti-Loop Catchup:** Cài đặt `advanceWorldTo()`, `resource-cycle.ts`, `scavenger.ts`, `expedition.ts`, `command-handler.ts`.
   * *Gate Test:* Test chứng minh `advanceWorldTo()` là idempotent (gọi lặp 50 lần cùng timestamp không thay đổi state), offline 30 ngày không giết Scavenger ở nhà và kẹp sàn `>= 10`, hysteresis từng tài nguyên chỉ thoát stasis tại `>=20`; autonomy dùng 12h/24h và chọn theo deterministic matrix + risk cap.
3. **Bước 3 — Weather, Threat Engine, Foreshadowing & Crisis Queue:** Cài đặt `weather.ts`, `weather-ingest.ts`, `threat-crisis.ts`.
   * *Gate Test:* Chứng minh RSS/LLM lỗi không crash Heartbeat; Crisis không bao giờ sinh ra khi thiếu 2 dấu hiệu nhân quả trong `foreshadowing_clues` + `event_ledger`; nâng cấp công trình Lv4 không tăng Threat; hàng đợi `2/2` đẩy hệ thứ 3 vào `QUEUED_FROZEN` và tự thăng cấp sau `RESOLVE_CRISIS` + `48h` cooldown riêng từng hệ; mọi Crisis quá soft deadline chuyển Stage 1 sang Stage 2, không tự xử thua.
4. **Bước 4 — Combat Resolver v2, External NPCs & Blind Vault:** Cài đặt `combat-resolver.ts`, `npc.ts`, `blind-vault.ts`, `blind-vault-gen.ts`.
   * *Gate Test:* Tách biệt `defense` vs `combat_power`; Base Defender không thể chết (`hp >= 15`); `buildings.condition` giữ nguyên qua `recomputeHibernationState()` và giảm `50%` sản lượng cho tới khi `REPAIR_BUILDING`; không softlock khi `solar_grid` vừa `DAMAGED` vừa ngủ đông; NPC memory sống qua đời Scavenger; Blind Vault Zod chặn 100% payload bẩn và ẩn `SEALED` trên Admin API.
5. **Bước 5 — API + ESP32 Payload + Web Companion & ESP32 Sim:** Dựng toàn bộ routes, kiểm tra `GET /api/v1/esp/state` luôn `<= 3,584` bytes trong mọi kịch bản nặng nhất; dựng Web UI (quản lý trạm, bản đồ, túi đồ/gear, điều phối expedition, cảnh báo/khủng hoảng kèm preview chi phí, NPC trade, Blind Vault counter, Admin panel) + khung ESP32 Simulator `240×135`.
6. **Bước 6 — Docker Verification:** Build `docker compose up --build`, chạy toàn bộ test suite trong container, restart container kiểm tra persistence của SQLite trên `./data`.

## 8. BỔ SUNG ĐÃ CHỐT — PHASE 1–2 (ghi đè quy tắc xung đột phía trên)

### Schema delta (001_init.sql / API Zod)
* `worlds`: `field_timeout_hours` (default `12`), `strategic_timeout_hours` (default `24`), RSS/LLM toggles, clock/heartbeat state.
* `base_resources`: thêm boolean `water_stasis`, `power_stasis`, `food_stasis`; `is_hibernating` chỉ là derived `any(flags)`.
- `scavengers`: thêm `traits_json` (enum `CAUTIOUS|PRAGMATIC|RECKLESS|LOYAL`), `directive_bias_json`, `autonomy_decision_count`.
- `expeditions`: thêm `waiting_type` (`FIELD|STRATEGIC`), `decision_factors_json`, `telegraph_esp32`, `debrief_json`.
- `crises`: thêm `stage` (`1|2`), `soft_deadline_hours` (`24..36`), `stage_options_json`, `escalated_at_utc_ms`; stage option gồm `id`, `cost`, `locked`.
- `event_ledger`: thêm `leadership_tags_json` (`leadership_tags[]`) và `leadership_tags_pending_json` (`leadership_tags_pending[]`); enum chỉ `HUMANE|PRAGMATIC|RUTHLESS|CAUTIOUS|AGGRESSIVE|DELEGATED`.

### 5.1 thay thế — Floor 10 / Wake 20 & Heartbeat
Ba cờ stasis độc lập bật khi resource `<=10`, chỉ gỡ khi `>=20`; trong vùng 11–19 giữ nguyên cờ trước đó. Water khóa hoạt động sản xuất/hồi phục tiêu thụ nước. Power tự ngắt công trình tiêu thụ điện và khóa nâng cấp/mở rộng. Food đặt stamina cap 60 và khóa dispatch Tier 3–4. Sàn Heartbeat vẫn là 10.
Heartbeat order: (1) weather; (2) đọc stasis đầu nhịp; (3) tính output eligible theo cờ và condition (solar_grid được phép hồi power khi `power_stasis`); (4) áp weather; (5) sản lượng/tiêu hao, clamp floor/cap; (6) cập nhật cờ theo hysteresis 10/20; (7) áp trạng thái building/action lock cuối nhịp; (8) ghi facts/ledger. Không khóa chéo tài nguyên.

### 5.3 thay thế — Scavenger Autonomy
Scavenger dùng cửa sổ cố định `FIELD=12h`, `STRATEGIC=24h`; Crisis dùng deadline riêng 24–36h. Khi hết cửa sổ, chạy deterministic Utility Matrix, không tự động chọn cùng một hành động để né hậu quả. Luồng: Trigger (`WAITING_ORDER`) → Wait Window → Deterministic Autonomy → Two-Tier Debrief → Feedback (`APPROVE|REPRIMAND|DISMISS`). Traits: `CAUTIOUS|PRAGMATIC|RECKLESS|LOYAL`. `Score(action) = BaseWeight(Trait, action) + StateModifier(HP, Supplies/Ammo, Threat) + DirectiveBias(action)`; tie-break deterministic RNG; tối đa 3 yếu tố vào `decision_factors[]`. Risk Cap hạn chế chết tức thì lần tự quyết đầu trừ nguy kịch/tử địa; ưu tiên thương tích, mất loot, hỏng gear, tăng threat. Telegraph 3–4 dòng; Full Report 5 phần. Approve tăng morale nhẹ/củng cố bias; Reprimand giảm morale nhẹ/điều chỉnh bias; Dismiss không đổi.

### 5.4 bổ sung — Crisis escalation & leadership
Mọi crisis có Stage 1/2 và `soft_deadline_hours` 24 hoặc 36 theo loại; Raiders=36. Stage data/options/costs phải được khai báo cho từng threat system trong `threats_p2.yaml`. Hết hạn chuyển Stage 2, khóa phương án rẻ/hết hạn, chỉ giữ phương án khắc nghiệt hơn; không tự xử thua, Commander quyết định cuối. Ledger có hai mảng tag theo schema; gắn từ lệnh Commander, autonomy tạo pending `DELEGATED`; Approve củng cố tag/bias liên quan, Reprimand điều chỉnh bias, Dismiss không đổi.

### 6 bổ sung — ESP32
`pending_crisis`, `pending_event` và `telegraph_esp32` độc lập; telegraph tối đa 3–4 dòng ngắn, không bị cắt trước dữ liệu phụ; toàn payload vẫn `<=3,584` bytes.

### Gate Tests bổ sung
- Hysteresis riêng từng resource: bật tại 10, giữ cờ ở 11–19, gỡ tại 20; không khóa chéo.
- Autonomy deterministic theo state/seed; tie-break tái lập; Risk Cap chặn instant death trừ ngoại lệ.
- Crisis Stage 1→2 đúng deadline, khóa lựa chọn rẻ, không auto-loss.
- Telegraph <=4 dòng và ESP payload <=3,584 bytes.
- Zod boot validation mọi YAML + cross-reference ID fail-fast.
- Anti-Dominant Choice simulation chứng minh không action nào tối ưu ở mọi trạng thái.
```
```


## 9. Product Delivery Priority — Headless Backend First

- Mốc 2B tập trung hoàn thiện backend game core và simulator; không triển khai, kết nối hoặc mô phỏng phần cứng ESP32 trong mốc này.
- Mốc 3 ưu tiên Web Companion có thể chơi và quản lý toàn bộ Trạm 09. API/UI dùng server SQLite làm nguồn chân lý duy nhất.
- `telegraph_esp32` vẫn là data contract ngắn (tối đa 4 dòng), được lưu trong Event Ledger/debrief và có thể hiển thị dưới dạng summary card trên Web; việc giữ field không đồng nghĩa triển khai ESP32.
- Raiders dùng duy nhất cơ chế Crisis Stage 1 → Stage 2 sau soft deadline 36h. Chi phí Stage 2 trong `threats_p2.yaml` là mức khắc nghiệt thay cho Stage 1; không có time-based surcharge flag riêng.
