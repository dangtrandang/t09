# ASSET_STYLE_GUIDE — Quy Chuẩn Tranh Minh Họa Trạm 09

> **Tên quy chuẩn:** **T09 – Ink & Sepia Watercolor Field Journal**
> **Cảm giác tổng thể:** Trang sổ khảo sát thực địa, ghi chép sinh tồn bằng mực nâu đen vẽ tay kết hợp màu nước Sepia và sắc phụ tiết chế trên nền giấy ngà cũ.

---

## 1. Bảng chất liệu & màu sắc thống nhất

| Thành phần | Quy chuẩn bắt buộc |
| :--- | :--- |
| **Chất liệu** | Nét mực vẽ tay (dip pen / fineliner) kết hợp màu nước loang nhẹ (watercolor wash) |
| **Nền giấy** | Giấy ngà, giấy khảo sát cũ hơi ố (`#EAE2D0` – `#F4EFE4`) |
| **Đường nét** | Nâu đen / sepia đậm, nét gạch bóng chéo (cross-hatching) tự nhiên |
| **Màu chính** | Sepia, nâu đất, vàng đất cũ |
| **Màu phụ tiết chế** | Xanh xám (bầu trời/nước/kim loại), xanh rêu (thực vật/ẩm mốc), đỏ gạch (gỉ sét/dấu hiệu nguy hiểm) |
| **Ánh sáng** | Tự nhiên, dịu, không quá tương phản, không neon |
| **Bố cục** | Tương tự tranh minh họa trong sổ tay khảo sát / nhật ký dã chiến |

### TUYỆT ĐỐI KHÔNG DÙNG
- Grayscale (`filter: grayscale(100%)`) hoặc bộ lọc CSS làm mất màu nước.
- Photorealistic, 3D render, anime, comic bóng bẩy, vector phẳng SaaS.
- SVG sóng/đồi núi giả lập thay cho ảnh thiếu.
- Chữ AI tự sinh bên trong hình (tên khu vực, cấp nguy hiểm, Trait, watermark, chữ ký giả).

---

## 2. Quy chuẩn khung & kích thước

| Nhóm | Tỷ lệ | Kích thước mục tiêu | Ghi chú bố cục |
| :--- | :---: | :---: | :--- |
| `station` | 16:9 | 1600 × 900 | Banner ngang, có chiều sâu không gian, không có người chiếm giữa |
| `backgrounds` | 16:9 | 1600 × 900 | Kết cấu dịu, độ tương phản thấp để không lấn át chữ |
| `zones` | 4:3 | 1200 × 900 | Thấy rõ kiến trúc/địa hình và dấu vết sinh tồn, không chỉ 1 biểu tượng |
| `scavengers` | 3:4 | 900 × 1200 | Chân dung từ ngực lên, rõ mặt, nền giấy đơn giản, khác biệt tuổi/nét mặt |
| `npcs` | 3:4 | 900 × 1200 | Tương tự Scavenger nhưng thể hiện rõ vai trò ngoài trạm |
| `threats` | 4:3 | 1200 × 900 | Phong cách khảo sát sinh vật/mối đe dọa, không kinh dị photorealistic |
| `buildings` | 4:3 | 1200 × 900 | Góc nhìn 3/4, rõ công năng vận hành trong hầm Trạm 09 |

---

## 3. Khung Prompt mẫu theo nhóm

> Luôn gắn đoạn khóa phong cách chung ở cuối mỗi prompt và tham chiếu 4 ảnh chuẩn (Station, Zone, Character, Threat).

**Khóa phong cách chung (Style Lock):**
```text
hand-drawn dark brown ink and sepia watercolor field sketch on aged ivory survey paper, subtle cross-hatching, restrained muted washes of dusty slate blue, moss green, and rust terracotta, natural soft lighting, archival post-apocalyptic survival journal illustration, clean paper margins, no text, no labels, no letters, no watermark, no signature, no photorealism, no 3D render, no anime
```

- **Zone (4:3):** `Wide 4:3 architectural field survey illustration of [mô tả khu vực theo ASSET_MANIFEST.md], weathering and subtle signs of abandonment, atmospheric depth, [Style Lock]`
- **Scavenger / NPC (3:4):** `Vertical 3:4 chest-up portrait of [giới tính, độ tuổi, nghề nghiệp, nét mặt, trang phục và vật dụng theo ASSET_MANIFEST.md], distinct believable face, quiet expressive posture, minimal pale aged paper backdrop, [Style Lock]`
- **Threat (4:3):** `4:3 naturalist field-journal study of [mô tả sinh vật/thực vật/nhóm vũ trang theo ASSET_MANIFEST.md], recognizable silhouette in its environment, documentary tone, [Style Lock]`
- **Building (4:3):** `4:3 three-quarter cutaway sketch of [mô tả công trình theo ASSET_MANIFEST.md] inside a concrete underground survival bunker, practical improvised engineering details, [Style Lock]`

---

## 4. Nghiệm thu mỗi file ảnh trước khi đưa vào `web/public/assets/sketches/`

- [ ] Đúng ID trong `ASSET_MANIFEST.md`, đúng thư mục, định dạng ưu tiên `.webp` (hoặc `.png` / `.jpg`).
- [ ] Đúng tỷ lệ khung hình, không cắt mất khuôn mặt hoặc kiến trúc chính.
- [ ] Không có chữ/số/watermark do AI tự sinh.
- [ ] Giữ nguyên màu nước sepia/màu phụ, không trùng khuôn mặt giữa các nhân vật khác nhau.
