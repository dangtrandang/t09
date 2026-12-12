# 05 — T09 WEB UI & MANAGEMENT SPEC (TACTICAL DOSSIER – FIELD OPERATIONS JOURNAL)

> **Mục đích tài liệu:** Đặc tả thẩm mỹ (Art Direction), hệ thống giao diện (Design System), bố cục Responsive (Mobile & Desktop), luồng UX điều hành và cấu trúc quản lý (`Admin Console`) cho Web App của **Trạm 09** tại `https://t09.hongngochuyenhoc.com/`.
> **Kiến trúc triển khai:** Single-container Dockge — Frontend build tĩnh (React + Vite) được serve trực tiếp bởi Fastify Backend, không tách container thứ hai.
> **Ưu tiên hiện tại:** Chưa triển khai phần cứng ESP32. Trường `telegraph_esp32` từ Backend được hiển thị dưới dạng **Phiếu Điện Tín (Telegraph Slip)** trên Web UI và giữ nguyên contract API cho tương lai.
> **Tài liệu liên quan:** [ASSET_MANIFEST.md](./ASSET_MANIFEST.md) · [ASSET_STYLE_GUIDE.md](./ASSET_STYLE_GUIDE.md).

---

## 1. THẨM MỸ & PHONG CÁCH THỊ GIÁC (ART DIRECTION)

- **Chủ đề cốt lõi:** **Tactical Dossier – Field Operations Journal** — Bàn chỉ huy sinh tồn, nơi Commander tiếp nhận điện tín, xem hồ sơ, theo dõi hoạt động và đưa ra quyết định.
- **Phong cách hình ảnh đã chốt:** **Ink & Sepia Watercolor Field Sketch** (mực nâu đen vẽ tay + màu nước sepia + sắc phụ tiết chế: xanh xám, xanh rêu, đỏ gạch trên nền giấy ngà cũ).
- **Ngôn ngữ UI:** **100% tiếng Việt tự nhiên** trên màn hình chơi game và `/admin`. Không hiển thị raw ID tiếng Anh (VD: `OLD_TENEMENT • FIELD SKETCH`) hay nhãn `Tier 10 / Tier 20` lên mặt giao diện.
- **TUYỆT ĐỐI KHÔNG:** giao diện SaaS trắng-tím, neon cyberpunk, glassmorphism, `grayscale(100%)` làm mất màu nước, hoặc SVG sóng/phong cảnh giả lập lặp lại.

### 1.1. Bảng màu chuẩn (Paper, Ink & Stamp)
- **Mặt bàn làm việc (Outer Desk Backdrop):** `#1C1917`
- **Mặt giấy hồ sơ chính (Primary Dossier Paper):** `#EAE2D0`
- **Thẻ phụ / Phiếu điện tín:** `#F4EFE4` và bìa kẹp chưa chọn `#DDD2BC`
- **Đường kẻ phụ / Viền chính:** `#B8AC96` và `#4A433A`
- **Mực chữ:** Chính `#1E1B18`, phụ `#5C5349`
- **Mực dấu mộc & tín hiệu:**
  - **Đỏ son (`#9E2A2B`):** `TÊ LIỆT (STASIS)`, `Khủng hoảng Giai đoạn 2`, `Corpse Beacon`, `Khiển trách`.
  - **Nâu hổ phách (`#B4651D`):** `Chờ chỉ thị (12h/24h)`, `Khủng hoảng Giai đoạn 1`, tài nguyên trong vùng cảnh báo (`11–19`).
  - **Xanh rêu (`#2D5A3D`):** Ổn định (`>= 20`), dấu mộc `ĐÃ DUYỆT`, hoàn thành nhiệm vụ.
  - **Xanh thép (`#2B4C5E`):** Nhân vật bên ngoài (`NPC`), `Blind Vault`, `Băng ghi âm`, thông tin giải mật.

### 1.2. Typography (Hỗ trợ tiếng Việt chuẩn)
- **Tiêu đề / Tường trình / Lore:** `Newsreader` hoặc `Lora` (fallback `Georgia, serif`).
- **Số liệu / Đồng hồ / Mã sự kiện / Phiếu Điện Tín:** `IBM Plex Mono` (fallback monospace hệ thống).
- **Dấu mộc:** In hoa, `letter-spacing: 0.08em`, viền đôi hơi nghiêng `-2deg` đến `-4deg`.

---

## 2. HỆ THỐNG HÌNH ẢNH (`<SketchFrame>` + Asset Resolver)

- **Cấu trúc thư mục chính thức:** `web/public/assets/sketches/`
  - `station/command_desk.webp` (16:9) — Banner bàn chỉ huy Trạm 09.
  - `backgrounds/command_background.webp` (16:9) — Nền giao diện (tùy chọn).
  - `zones/{zone_id}.webp` (4:3) — 8 khu vực.
  - `scavengers/{scavenger_id}.webp` & fallback `{background_id}.webp` (3:4) — Nhân sự Trạm 09.
  - `npcs/{npc_id}.webp` (3:4) — 4 nhân vật bên ngoài.
  - `threats/{threat_id}.webp` (4:3) — 3 hệ mối đe dọa.
  - `buildings/{building_id}.webp` (4:3) — 5 công trình.
- **Thứ tự dò định dạng:** `.webp` → `.png` → `.jpg` thông qua **Asset Resolver** thống nhất (không hardcode đường dẫn ở nhiều component).
- **Bảo toàn màu tranh:** **TUYỆT ĐỐI KHÔNG** dùng `filter: grayscale(100%)`. Không áp `mix-blend-mode: multiply` trực tiếp lên thẻ `<img>` nếu làm xỉn màu nước; trình bày như tờ minh họa giấy cũ dán/kẹp lên mặt hồ sơ (viền mực mảnh, bóng nhẹ, đúng tỷ lệ không kéo méo).
- **Trạng thái chưa có ảnh:** Hiển thị **tem hồ sơ trống gọn gàng** ghi tên tiếng Việt và đường dẫn file đang chờ (VD: `assets/sketches/zones/field_hospital.webp`). Không hiện icon ảnh vỡ và không vẽ SVG phong cảnh giả lập.

---

## 3. KIẾN TRÚC GIAO DIỆN & BỐ CỤC RESPONSIVE

### 3.1. Top Command Bar (Luôn hiển thị)
- Tên trạm: **`TRẠM 09 — BÀN CHỈ HUY`** + Ngày/Giờ thế giới game + Thời tiết hiện tại (tiếng Việt).
- 4 tài nguyên: **`Nước`**, **`Điện`**, **`Lương thực`**, **`Phòng thủ`**.
  - Luôn hiển thị dạng tách rõ: `44 / 100` (không để CSS làm dính số).
  - Vạch mốc tại **`10` (`Tê liệt`)** và **`20` (`Hồi phục`)**, chú giải rõ `Tê liệt: 10 · Hồi phục: 20`.
  - Không chỉ dùng màu sắc để báo nguy hiểm — luôn kèm nhãn/dấu mộc.
- Nút **`Quản trị & Mô phỏng`** nổi bật ở góc phải (`/admin`).

### 3.2. Desktop (`>= 1024px`) — 2 Cột Độc Lập
- **Cột trái — `Khay Việc Cần Ký` (Thứ tự ưu tiên cố định):**
  1. Phiếu Điện Tín mới nhất (`telegraph_esp32`).
  2. Khủng hoảng (`Crisis Queue`, tối đa 2) — giai đoạn 1/2, hạn xử lý, nút xử lý.
  3. Lệnh hiện trường chờ chỉ thị (`WAITING_ORDER`, tối đa 2) — đếm ngược `12h/24h`, bảng đánh đổi 4 chiến thuật + `Risk Legibility`.
  4. Báo cáo tường trình 5 phần chờ phê duyệt (`Duyệt` / `Khiển trách` / `Lưu hồ sơ`).
  5. Đề nghị có thời hạn từ NPC bên ngoài.
  - Khi trống: chỉ hiện hộp gọn *"Hiện chưa có sự vụ khẩn chờ ký — Trạm đang vận hành ổn định."* **Không nhân đôi nội dung cột phải sang cột trái.**
- **Cột phải — `Hồ Sơ Hoạt Động` (Các tab kẹp bìa):**
  - `Trạm 09` (tài nguyên chi tiết, công trình, chế tạo, vận hành)
  - `Đội ngũ` (danh sách gọn + panel chi tiết khi chọn nhân sự: chân dung, nghề, máu, tính cách, xu hướng tự quyết khi hết hạn, trang bị)
  - `Khu vực` (bản đồ / danh sách 8 Zone + luồng cử đi thám hiểm + chuyến đi đang chạy + `Corpse Beacon`)
  - `Thế giới & Sổ cái` (NPC bên ngoài, `Blind Vault`, `Băng ghi âm`, kho vật tư, hồ sơ lãnh đạo)

### 3.3. Mobile (`< 1024px`) — 1 Cột Thuận Tay
- Top Bar gọn + Bottom Navigation Bar 5 nút (`Cần ký`, `Trạm 09`, `Đội ngũ`, `Khu vực`, `Hồ sơ`), vùng chạm tối thiểu `44px`.
- Không tràn ngang ở `375px` và `1440px`. Không ẩn thông tin quan trọng chỉ sau hover.

---

## 4. CÁC COMPONENT & LUỒNG UX BẮT BUỘC

1. **Thẻ Khu vực (Zone Card):** Trả lời đủ 5 câu hỏi — *là nơi nào, nguy hiểm cấp 1–4, ước lượng rủi ro, chiến lợi phẩm kỳ vọng, thời gian chuyến đi, `Corpse Beacon` / trạng thái mở khóa*. Giá trị lấy từ backend hoặc ghi rõ là ước lượng.
2. **Luồng cử đi thám hiểm:** Chọn khu vực → Chọn nhân vật (panel chi tiết hiện ngay) → Xem trước hậu quả/rủi ro → Xác nhận xuất phát (chỉ báo thành công sau khi backend xác nhận) → Theo dõi chuyến đi đang chạy.
3. **Thể hiện quyền tự chủ của NPC:** Hiển thị rõ trạng thái đang chờ chỉ thị, thời gian chờ còn lại (`12 giờ` / `24 giờ`), và xu hướng tự quyết theo Trait khi hết hạn.
4. **Phiếu Tường Trình 5 Phần:** Đủ 5 mục tường trình + 3 nút đóng dấu (`Duyệt`, `Khiển trách`, `Lưu hồ sơ`).
5. **Khủng hoảng Giai đoạn 1 → 2:** Khi đã leo thang sang Giai đoạn 2, hiển thị rõ phương án Giai đoạn 1 bị gạch ngang/đóng dấu `HẾT HẠN`.
6. **Phản hồi thao tác trung thực:** Mọi nút hành động hiển thị trạng thái đang gửi, kết quả sau khi backend xác nhận, hoặc thông báo lỗi tiếng Việt rõ ràng khi thất bại/mất kết nối.

---

## 5. KHU QUẢN TRỊ & KIỂM THỬ (`/admin`)

- **Ngôn ngữ 100% tiếng Việt** theo thẩm mỹ Tactical Dossier:
  - Tua thời gian: `+1 giờ`, `+6 giờ`, `+12 giờ`, `+24 giờ`, `+36 giờ`, `Chạy Heartbeat ngay`.
  - Công cụ kiểm thử: chỉnh tài nguyên (test ngưỡng 10/20), `Tạo khủng hoảng thử nghiệm`, `Tạo sự cố thử nghiệm`, `Đặt lại thế giới` (xác nhận 2 bước).
  - `Sổ cái` + biểu đồ `Sáu phong cách lãnh đạo` (`HUMANE`, `PRAGMATIC`, `RUTHLESS`, `CAUTIOUS`, `AGGRESSIVE`, `DELEGATED`).
  - `Xem 14 hồ sơ YAML` (chỉ đọc).
- **Bảo mật fail-closed phía server:** Khi `NODE_ENV=production` mà thiếu `ADMIN_TOKEN`, mọi endpoint `/api/admin/*` bắt buộc từ chối truy cập (`401`/`403`). Không nhúng token vào bundle frontend.
