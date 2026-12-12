# Tần Số Cuối — Trạm 09

**Trạm 09** là game quản lý sinh tồn hậu tận thế chạy trên web. Người chơi điều hành một căn cứ, giữ ổn định các nguồn lực, nâng cấp công trình, trang bị và điều phối đội Scavenger tới những khu vực nguy hiểm để tìm vật tư, giải quyết sự cố và khám phá bí mật. Trạng thái thế giới được lưu bền vững trong SQLite; giao diện web và máy chủ cùng dùng một nguồn dữ liệu.

> **Tình trạng dự án:** bản hiện tại gồm game server Fastify/TypeScript, React web companion, SQLite migrations, dữ liệu game YAML, Docker image workflow và bộ test. Các sự kiện quan trọng được mô phỏng bằng seed xác định và ghi vào Event Ledger. Timeline dùng một luồng đồng bộ nhân quả chung cho state, action, heartbeat và lệnh tua thời gian; kỳ ngộ `WAITING_ORDER` đóng băng thời gian hành trình cho tới khi có quyết định hoặc Autonomy xử lý.

## Mục lục

- [Bắt đầu chơi](#bắt-đầu-chơi)
- [Vòng lặp gameplay](#vòng-lặp-gameplay)
- [Quản lý Trạm 09](#quản-lý-trạm-09)
- [Đội Scavenger và thám hiểm](#đội-scavenger-và-thám-hiểm)
- [Đe dọa, thời tiết và NPC](#đe-dọa-thời-tiết-và-npc)
- [Các tab và giao diện](#các-tab-và-giao-diện)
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

Mặc định service sử dụng image `ghcr.io/dangtrandang/t09:latest`, cổng `3010` với `network_mode: host`, và lưu database tại `./data/realchill.db` trên host. Truy cập địa chỉ/domain đã cấu hình reverse proxy trỏ tới cổng đó. Kiểm tra trạng thái:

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

- **Nước, Lương thực, Điện:** bị tiêu hao theo nhịp ngày; công trình và thời tiết ảnh hưởng sản lượng.
- **Phòng thủ (`defense`):** chỉ thay đổi bởi hành động/sự kiện, không tự giảm theo tiêu hao hằng ngày. Trần `defense_max` tự đồng bộ theo cấp `Lưới Pin & Phòng Thủ` (`solar_grid`: `55 / 70 / 85 / 100` ở cấp `1 → 4`).
- **Tự hồi phục thụ động tại Trạm (`Passive Base Recovery`, `010_m11_passive_recovery.sql`):** Scavenger còn sống đang ở trạng thái `IDLE` tại Trạm tự hồi chậm theo đồng hồ mô phỏng mà không mất phần lẻ ở tốc độ `1x–100x`: **Thể lực `+6/giờ`** (kẹp trần `60` khi `food_stasis`), **Máu `+2/giờ`** (giảm còn `+1/giờ` khi bật đồng thời `water_stasis` & `food_stasis`), **Tinh thần `+2/giờ`** (tới ngưỡng `80`), và **Nhiễm xạ `-1/2 giờ`** (tạm dừng khi `water_stasis`). Nút `Nghỉ ngơi` / `Dùng vật tư` vẫn dùng để hồi tức thì.
- **Thời gian thi công & hàng đợi chế tạo:** nâng cấp công trình và chế tạo tại Xưởng chạy theo đồng hồ mô phỏng (`station_jobs`), mỗi loại xử lý tối đa 1 công việc tại một thời điểm. Chi phí/nguyên liệu được trừ ngay khi khởi chạy và kết quả (tăng cấp công trình hoặc cộng thành phẩm vào kho) được hoàn tất khi chạm mốc thời gian.
- **Sàn sinh tồn & Tiếp tế khẩn (`resupply`):** Heartbeat giữ Nước/Lương thực/Điện không tụt dưới 10 chỉ bởi tiêu hao nền. Khi tài nguyên thiếu/Tê liệt, người chơi có thể nạp trực tiếp từ kho vật tư (`clean_water` +12 Nước, `canned_food` +12 Lương thực, `battery_cell` +15 Điện, `energy_core` +40 Điện) bằng **1 chạm đề xuất nhanh** trên đầu màn hình hoặc nạp lẻ trong Tab Trạm 09 — không bị khóa bởi Tê liệt và tự bật lại công trình ngay khi chạm ngưỡng hồi phục `20`.
- **Stasis/Tê liệt:** từng tài nguyên có trạng thái khóa riêng. Tài nguyên chạm 10 có thể kích hoạt khóa tương ứng; cần hồi lên ngưỡng 20 để gỡ. Tê liệt Nước khóa hành động hồi phục tiêu thụ nước; Điện ảnh hưởng hoạt động cần điện/nâng cấp; Lương thực giới hạn thể lực và khóa một số chuyến Tier cao.
- Công trình hư hại hoặc nhiễm bẩn giảm hiệu suất cho tới khi được sửa; nâng cấp cấp công trình tối đa là 4.

### Công trình

| Công trình | Vai trò |
| --- | --- |
| Trạm Radio (`radio_station`) | Mở khóa Tier khu vực cao hơn; cấp cao tăng cơ hội phát hiện Blind Vault. |
| Máy Lọc Nước (`water_purifier`) | Tạo Nước; cấp cao hỗ trợ giảm nhiễm xạ khi nghỉ. |
| Vườn Thủy Canh (`hydroponic_garden`) | Tạo Lương thực. |
| Bàn Chế Tạo (`workbench`) | Mở cấp công thức và giảm một số chi phí ở cấp cao. |
| Lưới Pin & Phòng Thủ (`solar_grid`) | Tạo Điện và mở rộng giới hạn Phòng thủ. |

Chi phí nâng cấp, thời lượng thi công/chế tạo, hiệu suất, hiệu ứng thời tiết, công thức và vật phẩm đặt trong `config/*.yaml`; giao diện Admin có thể xem nội dung cấu hình máy chủ đang nạp. Tab **Trạm 09** hiển thị hiệu quả cấp kế tiếp, chi phí nâng cấp/sửa chữa/gia cố, lượng đang có, phần thiếu, thời gian thi công (kèm đồng hồ đếm ngược khi đang nâng cấp) và lý do khóa thao tác (ví dụ đang nâng cấp công trình khác, thiếu tài nguyên hoặc Tê liệt Điện).

## Đội Scavenger và thám hiểm

### Nhân sự (`R / SR / SSR`, Nội tại & Người Thức Tỉnh)

Mỗi Scavenger sở hữu **chỉ số trần & thực chiến riêng** (`max_hp`, `max_stamina`, tốc độ hành quân `speed_pct`, chiến lực nền `base_combat_power`, thưởng loot `loot_bonus_pct`), **Hạng phẩm chất (`R` / `SR` / `SSR`)**, **Nghề nghiệp** (đủ 12+ modifier thực chiến từ `config/backgrounds.yaml`: tốc độ `courier`, leo trèo & né phục kích `night_guard`, hồi máu +30% & tự hồi sau chuyến an toàn `field_medic`, giảm 25% hao mòn + tăng 25% sửa đồ + tốn 3 nước nghỉ `mechanic`, tăng 25% đồ điện & giảm rủi ro Trạm Biến Áp `electrician`), **Trait** (định hướng tự quyết Autonomy) và **Nội tại riêng (`Perks`)** (8 nội tại như *Bản năng săn mồi*, *Khắc tinh bào tử*, *Bóng ma đô thị*, *Bàn tay thợ rèn*, *Sơ cứu chiến trường*, *Chân chạy đường dài*, *Cộng hưởng Tinh thạch*, *Ý chí sắt thép*).

- **Người Thức Tỉnh & Tinh thạch dị biến (`mutant_crystal`):** Scavenger đang `IDLE` tại Trạm có thể tiêu hao **Tinh thạch dị biến** (săn từ Giao tranh/Đối sách trước Thú & Thực vật biến dị) cùng vật tư sinh học/điện để **Đột phá Thức Tỉnh (Bậc I → III)**, tăng vĩnh viễn `max_hp`, `max_stamina`, chiến lực, tốc độ, thưởng loot và mở khóa thêm Nội tại mới (`POST /api/actions/station/awaken`, `011_m12_scavenger_diversity.sql`).
- **Quân số & Chiêu mộ 12h:** Chỉ nhân sự còn sống (`status` khác `DEAD`/`DISCHARGED`, HP > 0) được tính vào giới hạn **6 người còn sống**. Bể chiêu mộ xoay vòng **4–6 ứng viên** mỗi 12 giờ mô phỏng với tỉ lệ hạng `R / SR / SSR`, chỉ số và nội tại riêng; chi phí tiếp nhận trả từ kho Trạm. Nhân sự đang `IDLE` có thể **giải ngũ** (giữ tối thiểu 1 người sống, tự trả toàn bộ trang bị về kho, ghi Ledger tag `PRAGMATIC`).

Trang bị gồm các slot vũ khí, giáp và phụ kiện. Độ bền về 0 làm trang bị tạm mất hiệu lực, không xóa vật phẩm; sửa bằng `repair_kit` (tăng thêm `+25%` hiệu quả khi có Thợ cơ khí ở Trạm hoặc đang mang). Điều trị và nghỉ ngơi tính đúng theo `max_hp`/`max_stamina` riêng của từng người.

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

- **Kỳ ngộ thực địa & Cân bằng 4 phương án (`config/combat_p2.yaml`):**
  - Mối đe dọa gặp ngoài đường được roll có trọng số theo `threat_exposure` của từng khu vực; thẻ **CHỜ CHỈ THỊ** hiển thị rõ tương quan chiến lực và so sánh **Phần thưởng kỳ vọng vs Chi phí / Cái giá** cho từng lựa chọn:
  - **Giao tranh (`FIGHT`):** rủi ro HP/hao trang bị cao nhất và `+5` Threat, nhưng mang lại `120%` loot khu vực + **phần thưởng độc quyền** (`rewards_on_victory`): *Thú biến dị* rơi **Mô biến dị + Tinh thạch dị biến** (+15% Trang bị), *Thực vật biến dị* rơi **Thảo dược đột biến + Tinh thạch dị biến** (+8% Trang bị), *Phiến quân* rơi **Cell pin / Linh kiện / Mảnh bản đồ** (+35% Trang bị Random Stat).
  - **Dùng đối sách (`COUNTERMEASURE`):** tiêu hao vật tư/điện khắc chế, tổn thất HP rất thấp, `0` hao trang bị, nhận mẫu sinh học/pin + cơ hội Tinh thạch/Trang bị và **trừ thật `-10` áp lực Threat**.
  - **Rút lui (`RETREAT`):** bảo toàn lực lượng và độ bền trang bị, nhưng **không còn rút ngắn thời gian về** — phải trả giá bằng **mất ~75% chiến lợi phẩm khu vực** (giữ 50% với nội tại *Bóng ma đô thị*), `0` Tinh thạch/Đồ hiếm, `-10` Thể lực và `+3` Threat đuổi bám (Thú/Phiến quân).
  - **Thương lượng (`NEGOTIATE`):** chỉ hiển thị khi gặp *Phiến quân*, tiêu hao thật `Đồ hộp + Nước sạch` (giảm khi Quạ Đỏ thân thiện), `0` HP mất, **tăng thật `+3` tin cậy Quạ Đỏ** và **trừ `-8` áp lực Phiến quân**.
- **Ba hệ đe dọa:** Thú Biến Dị, Thực Vật Biến Dị và Phiến Quân Lang Thang. Áp lực tích tụ có thể tạo các manh mối báo trước, sau đó mở Crisis; hàng đợi Crisis được giới hạn và có thời gian hồi riêng.
- **Khủng hoảng:** người chơi lựa chọn phương án xử lý và trả chi phí. Khủng hoảng Phiến Quân có cửa sổ mềm dài hơn; hết hạn có thể chuyển giai đoạn, không đồng nghĩa tự động xử thua.
- **Thời tiết:** có các mã thời tiết cấu hình sẵn, ảnh hưởng tài nguyên và/hoặc chuyến đi. Tích hợp RSS/LLM mặc định tắt; engine có dữ liệu fallback xác định.
- **NPC bên ngoài:** Old Hung, Dr. Mai, Tuấn Spark và Red Crow có độ tin cậy, vị trí, giao dịch và lịch sử tương tác. Tác động từng giao dịch/cửa sổ được cấu hình trong YAML.
- **Blind Vault:** các khám phá có thể chứa loot, sự kiện hoặc mảnh truyện. Nội dung chưa mở được bảo vệ khỏi API Admin công khai.
- **Event Ledger:** lưu sự kiện, điều kiện, seed, kết quả và hệ quả để hỗ trợ kiểm tra lịch sử.

## Các tab và giao diện

Giao diện chính chia thành:

- **Thanh chỉ huy đầu trang:** hiển thị tài nguyên Trạm kèm tooltip `?` giải thích ngưỡng bảo toàn `10/20`, dải bản tin sóng ngắn thời tiết (`web_bulletin`), đề xuất tiếp tế khẩn 1 chạm khi thiếu tài nguyên, nút nhạc nền và ngăn **`⚙ Thiết bị`** gọn (chứa Cài App PWA, bật/tắt & gửi thử Thông báo đẩy).
- **Trạm 09:** tổng quan căn cứ, dải trạng thái **tự hồi phục tự nhiên tại Trạm**, cụm **Tiếp tế khẩn**, nút **Gia cố phòng thủ** gọn kèm chi phí/trạng thái, và 5 công trình (khung ảnh `.webp` vuông `1:1`, tiến độ/đếm ngược nâng cấp). *(Nút dev `Chạy nhịp sinh tồn` đã được đưa gọn hoàn toàn sang `/admin`.)*
- **Đội ngũ:** ba sub-tab **Đội hình hiện tại** (badge Hạng `R/SR/SSR`, `Máu/max_hp`, `Thể lực/max_stamina`, dải chiến lực/tốc độ/loot, Nội tại riêng, khối **Đột phá Người Thức Tỉnh**, trang bị, hồi phục & giải ngũ), **Chiêu mộ** (ứng viên `R/SR/SSR` kèm chỉ số/nội tại và đồng hồ làm mới 12 giờ) và **Di sản · Đã hy sinh**.
- **Khu vực:** lưới khu vực, loot/rủi ro/điều kiện mở khóa (hợp nhất lý do khóa, không lặp) và modal lập lệnh thám hiểm hiển thị thời gian & thể lực thực tế theo nghề/nội tại nhân sự.
- **Chế tạo:** kho vật tư & trang bị tại Trạm, danh sách công thức kèm biểu tượng thành phẩm `60×60px` (`CraftOutputIcon` SVG phác thảo nét mực, 0 lỗi 404), nguyên liệu, thời gian chế tạo và tiến độ món đang chế tạo tại Xưởng.
- **Thế giới & Sổ cái:** biểu đồ 6 phong cách lãnh đạo, NPC bên ngoài (khung chân dung `.webp` vuông `1:1`), và hồ sơ Blind Vault / băng ghi âm.
- **Khay Việc Cần Ký:** điện tín mới nhất, báo cáo chuyến về (gồm cả Trang bị chiến lợi phẩm), Khủng hoảng, lệnh **CHỜ CHỈ THỊ** hiển thị rõ *Thưởng thắng vs Cái giá rút lui*, phiếu tường trình 5 phần đã Việt hóa (không còn raw JSON) và đề nghị từ NPC bên ngoài.
- **Quản trị & Mô phỏng (`/admin`):** điều khiển tốc độ, tua giờ, chạy Heartbeat, tạo kịch bản thử, xem Ledger/14 cấu hình YAML và đặt lại thế giới.

Giao diện có thanh điều hướng mobile và được kiểm tra responsive. Playlist nền có nút bài trước/kế tiếp, phát lặp theo danh sách và báo lỗi rõ khi không thể tải/phát âm thanh.

## Thời gian mô phỏng và quản trị

Đồng hồ game được lưu theo UTC milliseconds; UI trình bày theo giờ địa phương. Admin có các mức `1x`, `2x`, `5x`, `20x`, `100x` và các nút tua `+1h`, `+6h`, `+12h`, `+24h`, `+36h`. Đây là công cụ kiểm thử/mô phỏng, nên cần dùng cẩn trọng trên thế giới đang chơi thật.

Trang quản trị tại `/admin` yêu cầu token khi máy chủ được cấu hình `ADMIN_TOKEN`. Token quản trị được lưu trong `localStorage` của trình duyệt hiện tại. Nếu chạy production mà thiếu biến này, các route quản trị bị khóa; nếu sử dụng, hãy thay giá trị mặc định trong Compose bằng secret riêng, không chia sẻ qua ảnh chụp/log và không commit secret vào Git.

**Xác thực chỉ huy (`COMMANDER_PASSWORD`):** Khi đặt biến môi trường `COMMANDER_PASSWORD` (hoặc fallback `OWNER_PASSWORD`), toàn bộ giao diện Bàn chỉ huy và các endpoint `/api/state`, `/api/risk`, `/api/actions/*`, `/api/audio/*`, `/api/push/*` được khóa sau màn hình **TRẠM 09 — XÁC THỰC CHỈ HUY**. Phiên đăng nhập dùng HMAC-SHA256 trong cookie `t09_commander` (`HttpOnly`, `SameSite=Strict`, thời hạn 12 giờ, tự bật `Secure` trên HTTPS/`x-forwarded-proto: https`) và hỗ trợ header `x-commander-token`. Thanh đầu trang hiển thị nút **Khóa Trạm** để đăng xuất khi bật mật khẩu; khi bỏ trống biến này, web mở trực tiếp cho môi trường phát triển/kiểm thử.

Các thao tác **Đặt lại thế giới** xóa tiến trình hiện tại và tạo seed mới; thao tác không thể hoàn tác. Sao lưu database trước khi dùng.

## Âm nhạc nền

Các file âm thanh được đặt tại `web/public/assets/audio/`. Server liệt kê `.mp3`, `.ogg`, `.wav` qua `GET /api/audio/tracks` theo thứ tự tên file ổn định, cả ở development lẫn Docker. Danh sách track được tải trước ngay khi mở ứng dụng và `audio.play()` được gọi đồng bộ trong thao tác người dùng để tương thích Mobile (Chrome Android / Safari iOS). Khi trình duyệt chặn autoplay ban đầu, bộ phát tự gắn cơ chế **Unlock-on-first-touch** (`pointerdown` / `keydown`) và ghi nhớ trạng thái bật/tắt, bài hát, âm lượng trong `localStorage`; nút trước/kế tiếp cho phép đổi bài thủ công, tự chuyển bài khi kết thúc, và giao diện luôn báo trạng thái/lỗi trung thực nếu không tải hoặc không phát được âm thanh.

## Ứng dụng PWA và Thông báo đẩy (Web Push)

Trạm 09 hỗ trợ cài đặt dạng **Progressive Web App (PWA)** lên màn hình chính Android/iOS (`web/public/manifest.webmanifest`, `web/public/icons/*.png`, Service Worker `web/public/sw.js`) và đẩy thông báo **Web Push (VAPID)** theo thời gian thực ngay cả khi người chơi không mở tab trình duyệt:

- **Service Worker & Tối ưu tốc độ tải (`M11`):**
  - Toàn bộ **28 ảnh minh họa** trong `web/public/assets/sketches/` đã được tối ưu sang **`.webp`** (tổng chỉ **`1.24 MB`**, giảm `92.7%` từ `16.99 MB`, `0` lỗi 404 cascade nhờ danh mục ảnh tĩnh trong `resolver.ts` và `decoding="async"`).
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

Trước khi đẩy thay đổi, quy trình chuẩn chạy lần lượt `validate:config`, `typecheck`, `test`, `build`, `simulate:balance` và kiểm tra Chrome CDP (Desktop `1440px` & Mobile `375px`). Test bao phủ migration, state/engine, timeline, API, xác thực `COMMANDER_PASSWORD`, giải ngũ Scavenger, tiếp tế thoát Tê liệt & sửa độ bền trang bị (`repair_kit`), nén HTTP & cache ảnh `.webp`, tự hồi phục thụ động tại Trạm, đa dạng Scavenger `R/SR/SSR`, modifier 5 nghề, Người Thức Tỉnh (`mutant_crystal`), cân bằng phần thưởng chiến đấu/rút lui, âm thanh, tuyển dụng, hàng đợi thi công/chế tạo và PWA/Web Push; lần chạy gần nhất ghi nhận **73 test trên 21 file**. Migrations hiện tại đi từ `001_init.sql` đến `011_m12_scavenger_diversity.sql` (trong đó `007` thêm bể ứng viên 12h, `008` thêm `station_jobs`, `009` thêm PWA/Web Push, `010` thêm tự hồi phục thụ động & đồng bộ `defense_max`, và `011` thêm `R/SR/SSR`, chỉ số trần riêng, nội tại và Thức Tỉnh). Không sửa migration đã chạy trên môi trường production; mọi thay đổi schema mới bắt buộc đánh số từ `012_` trở đi.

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
- **Migrations:** `src/db/migrations/001_init.sql` trở đi được áp dụng theo version. Các file migration cũ là lịch sử schema; không sửa ngược migration đã triển khai. Thêm migration mới để mở rộng schema an toàn.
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
| `POST /api/actions/station/*` | Công trình (`building`), tiếp tế khẩn 1 chạm/lẻ (`resupply`), sửa độ bền trang bị (`repair-gear`), chế tạo (`craft`), trang bị (`equip`), hồi phục (`heal`, `rest`), đột phá Người Thức Tỉnh (`awaken`), chiêu mộ (`recruit`) và giải ngũ (`discharge`). |
| `POST /api/actions/crisis/:id/resolve` | Chọn phương án giải quyết Crisis. |
| `/api/admin/*` | Điều khiển thời gian, tài nguyên thử nghiệm, ledger, cấu hình và reset; cần token nếu cấu hình. |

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
- **Bộ tranh minh họa (`web/public/assets/sketches/`):** Hiện đã phủ **28/30** UI slots dưới dạng **`.webp` tối ưu (`1.24 MB`, 0 lỗi 404)** theo chuẩn mực nước Sepia (`ASSET_STYLE_GUIDE.md`), gồm đủ `1/1` Station, `8/8` Khu vực, `4/4` Scavenger cố định, `4/4` External NPCs, `3/3` Hệ đe dọa, `5/5` Công trình và `3/5` nghề tuyển mới (`electrician`, `field_medic`, `courier`); chỉ còn thiếu 2 chân dung nghề fallback (`mechanic`, `night_guard`, theo dõi tại task `ASSETS-FINAL` trong `TASKS.md`).
- `GAME_BUILD_SPEC.md` là tài liệu thiết kế/lịch sử rộng hơn; README này mô tả route, lệnh và cách deploy theo repository hiện tại.

## Giấy phép và nội dung

Chỉ thêm hình ảnh, nhạc và nội dung mà dự án có quyền sử dụng. Nếu phân phối repository hoặc Docker image công khai, hãy bổ sung giấy phép phù hợp cho mã nguồn và ghi attribution/điều khoản riêng cho mọi tài sản bên thứ ba.
