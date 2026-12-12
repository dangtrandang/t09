# ASSET_MANIFEST — Danh Mục Tài Sản Hình Ảnh Trạm 09 (Mốc 3.5-A)

> **Nguồn đối chiếu đã xác minh:** Toàn bộ 14 file YAML trong `config/` và nguồn dữ liệu runtime `src/api/app.ts`.
> **Quy chuẩn phong cách:** `T09 – Ink & Sepia Watercolor Field Journal` (chi tiết xem [ASSET_STYLE_GUIDE.md](./ASSET_STYLE_GUIDE.md)).
> **Thư mục đích:** `web/public/assets/sketches/` (Asset Resolver tìm theo thứ tự: `.webp` → `.png` → `.jpg`).
> **Nguyên tắc:** Không đổi ID backend để khớp tên file. Mọi ID dưới đây khớp 1-1 với dữ liệu thật của game.

---

## Tổng quan số lượng

| Nhóm (`category`) | Số lượng | Tỷ lệ | Kích thước mục tiêu | Ghi chú nguồn ID |
| :--- | :---: | :---: | :---: | :--- |
| `station` | 1 | 16:9 | 1600 × 900 | ID cố định cho banner bàn chỉ huy |
| `backgrounds` | 1 | 16:9 | 1600 × 900 | ID cố định cho ảnh nền trang (tùy chọn) |
| `zones` | 8 | 4:3 | 1200 × 900 | `config/zones.yaml` |
| `scavengers` (cố định khi bootstrap) | 4 | 3:4 | 900 × 1200 | `src/api/app.ts` (`bootstrapWorld`) |
| `scavengers` (fallback theo nghề nghiệp) | 5 | 3:4 | 900 × 1200 | `config/backgrounds.yaml` (dùng cho nhân sự tuyển mới) |
| `npcs` | 4 | 3:4 | 900 × 1200 | `config/external_npcs_p2.yaml` |
| `threats` | 3 | 4:3 | 1200 × 900 | `config/threats_p2.yaml` |
| `buildings` | 5 | 4:3 | 1200 × 900 | `config/buildings.yaml` |
| **Tổng cộng** | **31** | | | **Không trùng ID** |

> **Lưu ý về ảnh đang có trong `imgdemo/`:**
> Thư mục `imgdemo/` hiện có **10 file PNG mẫu** chưa chuyển vào `web/public/assets/sketches/` (xem cột *Trạng thái* bên dưới). Cần kiểm tra chất lượng theo `ASSET_STYLE_GUIDE.md` và chuyển đổi sang `.webp` (hoặc giữ `.png`) đúng đường dẫn đích trước khi xóa/bỏ qua `imgdemo/`.

---

## 1. Station — Trạm 09 (Ưu tiên Đợt 1)

| Category | Entity ID | Tên tiếng Việt | Đường dẫn đích | Tỷ lệ | Trạng thái | File mẫu liên quan | Prompt / Nội dung cần vẽ |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- | :--- |
| `station` | `command_desk` | Bàn chỉ huy Trạm 09 | `web/public/assets/sketches/station/command_desk.webp` | 16:9 | Có bản demo | `imgdemo/station_09.png` | Banner ngang không gian hầm sinh tồn bê tông cũ, bàn chỉ huy gỗ/kim loại, đèn bàn vàng ấm, máy radio sóng ngắn, giấy tờ công văn và bản đồ gấp. Không có người đứng chiếm trung tâm. Chiều sâu ấm áp nhưng nghiêm túc. |

## 2. Zones — 8 Khu Vực Thám Hiểm (Đợt 2)

Nguồn: `config/zones.yaml`.

| Category | Entity ID | Tên tiếng Việt | Cấp | Đường dẫn đích | Tỷ lệ | Trạng thái | File mẫu liên quan | Prompt / Nội dung cần vẽ |
| :--- | :--- | :--- | :---: | :--- | :---: | :--- | :--- | :--- |
| `zones` | `old_tenement` | Khu Tập Thể Cũ | 1 | `web/public/assets/sketches/zones/old_tenement.webp` | 4:3 | Có bản demo | `imgdemo/zone_old_tenement.png` | Dãy nhà tập thể bê tông cũ bỏ hoang, ban công rỉ sét, dây điện võng, vết rêu và đồ đạc vương vãi. Không khí hậu tận thế trầm lắng, vành đai ngoài. |
| `zones` | `abandoned_market` | Chợ Đầu Mối Hoang | 1 | `web/public/assets/sketches/zones/abandoned_market.webp` | 4:3 | Có bản demo | `imgdemo/zone_abandoned_market.png` | Khu chợ mái tôn sụp một phần, quầy hàng trống, bạt rách bay nhẹ, lối đi ẩm ướt đầy phế liệu. Dấu vết sinh tồn và trao đổi cũ. |
| `zones` | `field_hospital` | Bệnh Viện Dã Chiến | 2 | `web/public/assets/sketches/zones/field_hospital.webp` | 4:3 | Có bản demo | `imgdemo/zone_field_hospital.png` | Khu nhà cấp cứu cũ kết hợp lều dã chiến rách, cửa kính vỡ, dấu thập đỏ phai màu (không chữ), rêu ẩm và sương nhẹ quanh lối vào. |
| `zones` | `power_substation` | Trạm Biến Áp | 2 | `web/public/assets/sketches/zones/power_substation.webp` | 4:3 | Có bản demo | `imgdemo/zone_power_substation.png` | Trạm biến áp điện lưới bỏ hoang với máy biến thế gỉ sét, cột sứ cách điện, hàng rào lưới B40 thủng, dây cáp đứt rủ xuống đất. |
| `zones` | `flooded_metro` | Hầm Metro Ngập Nước | 3 | `web/public/assets/sketches/zones/flooded_metro.webp` | 4:3 | Có bản demo | `imgdemo/zone_flooded_metro.png` | Cửa xuống ga tàu điện ngầm bê tông tối, bậc thang dẫn xuống mặt nước đen phản chiếu ánh sáng mờ, đường ray chìm và dây leo ẩm ướt trên tường. |
| `zones` | `container_port` | Cảng Container | 3 | `web/public/assets/sketches/zones/container_port.webp` | 4:3 | Có bản demo | `imgdemo/zone_container_port.png` | Bãi cảng rộng với các chồng container gỉ sét, cần cẩu giàn cao vút dưới bầu trời xám, mặt đường nứt nẻ ven sông. |
| `zones` | `research_lab` | Khu Nghiên Cứu Bỏ Hoang | 4 | `web/public/assets/sketches/zones/research_lab.webp` | 4:3 | Có bản demo | `imgdemo/zone_research_lab.png` | Tổ hợp phòng thí nghiệm bê tông kiên cố bị niêm phong, cửa hầm thép lệch bản lề, ống thông gió vỡ, sương độc xanh xám lơ lửng sát mặt đất. |
| `zones` | `broadcast_tower` | Tháp Phát Sóng Tầng Cao | 4 | `web/public/assets/sketches/zones/broadcast_tower.webp` | 4:3 | Có bản demo | `imgdemo/zone_broadcast_tower.png` | Tháp thép phát sóng cao chót vót giữa đô thị đổ nát, dây neo căng gió, chảo ăng-ten gỉ sét và mây thấp phủ ngang thân tháp. |

## 3. Scavengers — Nhân Sự Trạm 09 (Đợt 3)

Cần **phân biệt rõ 2 nhóm**:
1. **4 nhân sự cố định** được khởi tạo trong `bootstrapWorld()` (`src/api/app.ts`) — mỗi người có tên, nghề nghiệp và Trait riêng nên cần **chân dung riêng biệt**.
2. **Nhân sự tuyển mới động** (`recruitScavenger()` tạo ID dạng `scav-<hex>`) — UI sẽ fallback theo `background_id` từ `config/backgrounds.yaml`.

### 3A. 4 Scavenger cố định khi khởi tạo (ưu tiên cao)

| Category | Entity ID | Tên nhân vật | Nghề (`background_id`) | Trait | Đường dẫn đích | Tỷ lệ | Trạng thái | Ghi chú ngoại hình |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `scavengers` | `scav-cautious` | Mai An | Y tá dã chiến (`field_medic`) | Cẩn trọng (`CAUTIOUS`) | `web/public/assets/sketches/scavengers/scav-cautious.webp` | 3:4 | Chưa tạo | Nữ trẻ, nét mặt điềm tĩnh, ánh mắt quan sát kỹ. Khăn băng/túi sơ cứu đeo chéo. **Phải khác hoàn toàn với NPC `dr_mai` (Bác sĩ Mai).** |
| `scavengers` | `scav-pragmatic` | Trọng | Thợ cơ khí (`mechanic`) | Thực dụng (`PRAGMATIC`) | `web/public/assets/sketches/scavengers/scav-pragmatic.webp` | 3:4 | Chưa tạo | Nam trung niên, vẻ mặt thẳng thắn, thực tế. Áo bảo hộ lấm dầu, găng tay da, cờ lê hoặc dao dã chiến cài dây. |
| `scavengers` | `scav-reckless` | Hải Đăng | Cựu bảo vệ đêm (`night_guard`) | Liều lĩnh (`RECKLESS`) | `web/public/assets/sketches/scavengers/scav-reckless.webp` | 3:4 | Chưa tạo | Nam gầy chắc, ánh mắt sắc, hơi bất cần. Áo khoác dày sờn vai, đèn pin cài ngực, vết sẹo nhỏ gần mày. |
| `scavengers` | `scav-loyal` | Bình | Tài xế giao hàng (`courier`) | Trung thành (`LOYAL`) | `web/public/assets/sketches/scavengers/scav-loyal.webp` | 3:4 | Chưa tạo | Nam/trẻ nhanh nhẹn, dáng vẻ đáng tin cậy. Áo khoác chống gió, ba lô gọn, dây đeo bộ đàm trước ngực. |

> `imgdemo/scavenger_portrait.png` chỉ là 1 ảnh demo kiểm tra phong cách — **không dùng chung cho cả 4 nhân vật**.

### 3B. Chân dung fallback theo Nghề nghiệp (cho nhân sự tuyển mới)

Nguồn: `config/backgrounds.yaml`. Asset Resolver ưu tiên `scavengers/{scavenger_id}` → nếu không có thì fallback sang `scavengers/{background_id}`.

| Category | Entity ID (`background_id`) | Tên nghề nghiệp | Đường dẫn đích | Tỷ lệ | Trạng thái | Ghi chú giọng điệu / trang phục từ YAML |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `scavengers` | `electrician` | Thợ điện lưới | `web/public/assets/sketches/scavengers/electrician.webp` | 3:4 | Chưa tạo | Găng cách điện, cuộn dây đồng/đồng hồ đo, ánh mắt tập trung kỹ thuật. |
| `scavengers` | `field_medic` | Y tá dã chiến | `web/public/assets/sketches/scavengers/field_medic.webp` | 3:4 | Chưa tạo | Túi sơ cứu vải bạt, khẩu trang kéo xuống cổ, vẻ điềm tĩnh. |
| `scavengers` | `courier` | Tài xế giao hàng | `web/public/assets/sketches/scavengers/courier.webp` | 3:4 | Chưa tạo | Áo khoác nhẹ linh hoạt, túi đeo chéo, ánh mắt nhanh nhảu thực dụng. |
| `scavengers` | `mechanic` | Thợ cơ khí | `web/public/assets/sketches/scavengers/mechanic.webp` | 3:4 | Chưa tạo | Áo yếm/áo kỹ thuật dày, vệt dầu máy, dụng cụ cầm tay. |
| `scavengers` | `night_guard` | Cựu bảo vệ đêm | `web/public/assets/sketches/scavengers/night_guard.webp` | 3:4 | Chưa tạo | Áo khoác tối màu, đèn pin dã chiến, nét cảnh giác cao. |

## 4. External NPCs — 4 Nhân Vật Bên Ngoài (Đợt 4)

Nguồn: `config/external_npcs_p2.yaml`. Không tái sử dụng chân dung Scavenger.

| Category | Entity ID | Tên tiếng Việt | Vai trò | Vùng hoạt động | Đường dẫn đích | Tỷ lệ | Trạng thái | Prompt / Nội dung cần vẽ |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `npcs` | `old_hung` | Lão Hùng | Lái buôn chợ đen | `abandoned_market`, `container_port` | `web/public/assets/sketches/npcs/old_hung.webp` | 3:4 | Chưa tạo | Đàn ông lớn tuổi, nụ cười khẽ tính toán, áo khoác nhiều túi, kính cũ hoặc mũ lưỡi trai sờn, túi hàng đeo vai. |
| `npcs` | `dr_mai` | Bác sĩ Mai | Y sĩ lang thang | `field_hospital`, `old_tenement` | `web/public/assets/sketches/npcs/dr_mai.webp` | 3:4 | Chưa tạo | Phụ nữ chín chắn ngoài 40 (phân biệt rõ tuổi và nét mặt với `scav-cautious` Mai An), tóc búi gọn, áo choàng thực địa bạc màu, túi thuốc da cũ. |
| `npcs` | `tuan_spark` | Kỹ sư Toàn | Thợ điện ẩn dật | `power_substation`, `flooded_metro` | `web/public/assets/sketches/npcs/tuan_spark.webp` | 3:4 | Chưa tạo | Đàn ông gầy, kính bảo hộ đẩy lên trán, vẻ kín tiếng và am hiểu mạch điện, cổ áo cao, đèn đầu. |
| `npcs` | `red_crow` | Quạ Đỏ | Thủ lĩnh vùng cảng | `container_port`, `research_lab` | `web/public/assets/sketches/npcs/red_crow.webp` | 3:4 | Chưa tạo | Nhân vật uy quyền, ánh mắt lạnh lùng sắc sảo, áo khoác dài sẫm có khăn đỏ gạch sờn làm điểm nhấn duy nhất. |

## 5. Threats — 3 Hệ Mối Đe Dọa (Đợt 5)

Nguồn: `config/threats_p2.yaml`. *(Lưu ý audit: `src/api/app.ts` dòng 73 đang ghi nhầm `internal_sabotage` trong zod enum của `/api/admin/spawn-crisis` — cần sửa thành `mutant_flora` ở M3.5-D.)*

| Category | Entity ID | Tên tiếng Việt | Đường dẫn đích | Tỷ lệ | Trạng thái | Prompt / Nội dung cần vẽ |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `threats` | `mutant_beast` | Thú Biến Dị | `web/public/assets/sketches/threats/mutant_beast.webp` | 4:3 | Chưa tạo | Phác thảo sinh vật học kiểu sổ tay khảo sát: chó hoang/dơi hầm biến dị gầy gò cơ bắp, tư thế rình mồi gần nắp cống, nét mực gạch bóng rõ cấu trúc giải phẫu. |
| `threats` | `mutant_flora` | Thực Vật Biến Dị | `web/public/assets/sketches/threats/mutant_flora.webp` | 4:3 | Chưa tạo | Dây leo gai và nấm bào tử tím/xanh rêu bám quanh van ống kim loại gỉ sét, vẽ như mẫu thực vật thực địa kèm chi tiết rễ ăn mòn. |
| `threats` | `roaming_raiders` | Phiến Quân Lang Thang | `web/public/assets/sketches/threats/roaming_raiders.webp` | 4:3 | Chưa tạo | Nhóm 2–3 trinh sát vũ trang tự chế đứng trên gờ bê tông quan sát từ xa, mặt nạ che bụi, áo khoác chắp vá, ánh đèn radio leo lét. |

## 6. Buildings — 5 Công Trình Trạm 09 (Đợt 6)

Nguồn: `config/buildings.yaml`.

| Category | Entity ID | Tên tiếng Việt | Đường dẫn đích | Tỷ lệ | Trạng thái | Prompt / Nội dung cần vẽ |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `buildings` | `radio_station` | Trạm Radio | `web/public/assets/sketches/buildings/radio_station.webp` | 4:3 | Chưa tạo | Góc nhìn 3/4 góc hầm lắp đặt máy phát sóng ngắn, bảng nút xoay đồng hồ kim, dây ăng-ten chạy lên trần bê tông. |
| `buildings` | `water_purifier` | Máy Lọc Nước | `web/public/assets/sketches/buildings/water_purifier.webp` | 4:3 | Chưa tạo | Hệ thống bồn lọc, ống dẫn kim loại, van áp suất, bể chứa nước sạch xanh xám đặt sát vách hầm ẩm. |
| `buildings` | `hydroponic_garden` | Vườn Thủy Canh | `web/public/assets/sketches/buildings/hydroponic_garden.webp` | 4:3 | Chưa tạo | Giàn ống thủy canh nhiều tầng trồng rau xanh rêu dưới đèn chiếu sáng vàng ấm tự chế. |
| `buildings` | `workbench` | Bàn Chế Tạo | `web/public/assets/sketches/buildings/workbench.webp` | 4:3 | Chưa tạo | Bàn gỗ thép dày, ê-tô, bảng treo dụng cụ, linh kiện điện tử, vải bạt và phế liệu xếp ngăn nắp. |
| `buildings` | `solar_grid` | Lưới Pin & Phòng Thủ | `web/public/assets/sketches/buildings/solar_grid.webp` | 4:3 | Chưa tạo | Dàn tấm pin mặt trời chắp vá đặt gần cửa giếng trời kết hợp ắc-quy lưu trữ và hàng rào gia cố thép bảo vệ cửa hầm. |

## 7. Backgrounds — Nền Giao Diện (Đợt 7 — Tùy chọn)

| Category | Entity ID | Tên tiếng Việt | Đường dẫn đích | Tỷ lệ | Trạng thái | Ghi chú |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `backgrounds` | `command_background` | Nền mặt bàn chỉ huy | `web/public/assets/sketches/backgrounds/command_background.webp` | 16:9 | Chưa tạo | Nền gỗ sẫm/giấy khảo sát rất nhẹ cho lớp ngoài màn hình desktop (`#1C1917`), ít chi tiết để không gây nhiễu chữ. |

---

## Kiểm kê các phát hiện quan trọng từ Audit (M3.5-A)

1. **Bug backend phát hiện trong `src/api/app.ts`:** Endpoint `/api/admin/spawn-crisis` dùng `z.enum(['roaming_raiders','mutant_beast','internal_sabotage'])`, trong khi `config/threats_p2.yaml` chỉ có 3 hệ: `mutant_beast`, `mutant_flora`, `roaming_raiders`. Cần sửa `internal_sabotage` → `mutant_flora` ở M3.5-D.
2. **Trùng tên dễ gây nhầm khi vẽ chân dung:** `scav-cautious` (bootstrap) tên là **Mai An** (`field_medic`), còn External NPC `dr_mai` tên là **Bác sĩ Mai** (y sĩ lang thang). Đã ghi chú rõ để họa sĩ vẽ 2 khuôn mặt, độ tuổi và phục trang khác hẳn nhau.
3. **Thay đổi chưa commit từ lượt trước:** `src/api/app.ts` hiện đã có sửa đổi cục bộ chưa commit (fail-closed `ADMIN_TOKEN` khi `NODE_ENV=production` và thêm `GET /api/risk`).
4. **Hành vi `imgdemo/`:** Có sẵn 10 file PNG demo trong `imgdemo/`. Đợt triển khai M3.5-C sẽ chuyển hoặc sao chép sang `web/public/assets/sketches/` theo đúng cấu trúc và tên file ở bảng trên (không sửa tên trong `imgdemo/` nếu bạn muốn giữ làm bản gốc).
