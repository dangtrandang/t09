# 01 — Kịch bản Thế giới & Luật chơi: **Tần Số Cuối — Trạm 09 (`Realchill`)** *(Bản hợp nhất v2.1 — Đã chốt Nhóm A, sẵn sàng cho `02-server-spec.md`)*

> **Trạng thái / thẩm quyền:** Tài liệu thiết kế và tầm nhìn, không phải mô tả gameplay đang live hoặc API/runtime contract. Những luật, thông số và roadmap ở đây có thể chưa được triển khai hoặc đã khác code hiện tại. Backend/API hiện hành được mô tả tại [VPS_SOURCE_OF_TRUTH.md](VPS_SOURCE_OF_TRUTH.md); trước mỗi firmware build dùng [ESP32_FIRMWARE_BUILD_PROCEDURE.md](ESP32_FIRMWARE_BUILD_PROCEDURE.md).
>
> **Mục tiêu tài liệu:** Lưu giữ tầm nhìn thế giới, luật sinh tồn dự kiến, vòng lặp RTS bất đồng bộ, hệ đe dọa, xã hội – tư pháp và các nguyên tắc thiết kế. Các nhãn thống nhất trong tài liệu này không tự xác nhận triển khai/runtime.
>
> **Bản tham khảo lưu trữ:** [archive/01-world-design-v1.md](archive/01-world-design-v1.md) · [archive/01-world-design-chatgpt.md](archive/01-world-design-chatgpt.md)

---

## Quy ước Nhãn Phân loại trong Tài liệu

Mỗi mục, quy tắc hoặc thông số dưới đây đều gắn nhãn phân loại để tránh nhầm giữa luật đã chốt và thông số đề xuất tạm:

| Nhãn | Ý nghĩa |
| :--- | :--- |
| **`[Gốc]`** | Đã có trong thiết kế gốc (`01-world-design-v1.md`). |
| **`[Đã thống nhất]`** | Đã được thống nhất bổ sung/điều chỉnh qua trao đổi và trở thành quy tắc bắt buộc. |
| **`[Đề xuất kỹ thuật]`** | Cơ chế hoặc thông số đề xuất tạm; **chưa phải luật chính thức** cho tới khi xác nhận công thức ở vòng rà soát. |
| **`[Initial Balance — YAML]`** | Thông số cân bằng khởi điểm đặt trong file YAML cấu hình; có thể tinh chỉnh dễ dàng mà không phá vỡ luật cốt lõi. |
| **`[Chưa quyết định]`** | Vấn đề thiết kế còn mở, cần người dùng xác nhận trước khi triển khai giai đoạn tương ứng. |
| **`[Giai đoạn 1..4]`** | Giai đoạn triển khai theo lộ trình 4 bước (không đưa tính năng GĐ 2–4 vào MVP, nhưng không loại bỏ). |

> **Danh xưng thống nhất:** Người chơi đóng vai **Trạm trưởng Trạm 09 (`Station Commander`)** `[Đã thống nhất]`.

---

# PHẦN I — TẦM NHÌN, TRIẾT LÝ & NGUYÊN TẮC BẤT BIẾN

## 1. Tổng quan & Bốn Trụ cột Thiết kế

* **Tên dự án:** Tần Số Cuối — Trạm 09 (`Realchill`) `[Gốc]`
* **Thể loại:** Sinh tồn hậu tận thế chơi đơn (Solo), **RTS bất đồng bộ kiểu Lưu tin – Chờ phản hồi (`Store-and-Forward RTS`)**, mô phỏng kể chuyện & kế thừa (`Roguelike Legacy`). `[Gốc][Đã thống nhất]`
* **Bốn trụ cột cốt lõi:**
  1. **`Survival` — Sinh tồn:** Duy trì nước, lương thực, điện năng, phòng thủ; thám hiểm thu vật tư; chế tạo/sửa chữa; đối mặt thời tiết, bức xạ, thú/thực vật biến dị và phiến quân. `[Gốc][Đã thống nhất]`
  2. **`Society` — Xã hội:** Cư dân tại Trạm 09 có tính cách, nghề nghiệp, mục tiêu, quan hệ và lịch sử riêng; có thể hợp tác, tranh chấp, tạo xung đột nội bộ hoặc phản kháng Trạm trưởng. `[Đã thống nhất][Giai đoạn 3][Giai đoạn 4]`
  3. **`Consequence` — Hậu quả:** Không dùng thanh Thiện/Ác tuyến tính. Mọi quyết định lớn đều có đánh đổi thực tế, không hiển thị trước toàn bộ kết cục, có hậu quả ngắn hạn lẫn dài hạn và định hình hướng phát triển cộng đồng. `[Đã thống nhất]`
  4. **`Realchill` — Nguyên tắc Bắt buộc (Không phạt chết oan lúc bận):** Thế giới vận hành theo thời gian thực trên VPS nhưng luôn bảo vệ người chơi bận rộn qua cơ chế ngủ đông và `CRISIS_PENDING`. `[Gốc][Đã thống nhất]`

---

## 2. Luật Bất biến của `Realchill` & Hàng đợi `CRISIS_PENDING` `[Đã thống nhất]`

Thế giới được phép tiếp tục diễn biến khi người chơi offline, **nhưng Server tuyệt đối KHÔNG ĐƯỢC tự động thực hiện 4 hành vi sau trong lúc vắng mặt**:
1. **Phá hủy Trạm 09.**
2. **Giết cư dân hoặc `Scavenger` đang ở căn cứ.**
3. **Xóa tài nguyên kho hoặc làm mất tiến trình quan trọng.**
4. **Kết thúc một cuộc khủng hoảng nghiêm trọng theo hướng thất bại khi người chơi chưa có cơ hội can thiệp.**

### Cơ chế Hàng đợi Khủng hoảng (`CRISIS_PENDING`)
* Khi áp lực đạt ngưỡng, Crisis được tạo ở `CRISIS_PENDING` chờ Commander ra quyết định. **Offline không tự động xử thua, phá hủy Trạm, xóa kho hoặc giết người ở căn cứ.** `[Đã thống nhất]`
* `CRISIS_PENDING` không đồng nghĩa với đóng băng toàn bộ Crisis: áp dụng `Soft Deadline` riêng (24h hoặc 36h tùy loại; Raiders = 36h). Khi quá hạn, crisis chuyển `Stage 1 (Fresh) -> Stage 2 (Escalated)`, khóa/hết hạn lựa chọn rẻ và chỉ còn phương án khắc nghiệt hơn; Crisis vẫn chờ quyết định cuối của Commander, không tự giải quyết theo hướng thất bại. `[Đã thống nhất]`
* **Quy tắc gộp, giới hạn & cooldown chống spam thông báo:** `[Đã thống nhất]`
  * **Giới hạn hàng đợi:** Tối đa **`2` khủng hoảng chưa giải quyết cùng lúc**. `[Đã thống nhất]`
  * **Gộp cùng hệ, cùng chuỗi nguyên nhân:** Nhiều đợt tích tụ thuộc cùng hệ đe dọa và cùng chuỗi nguyên nhân được gộp vào **1 khủng hoảng duy nhất**, tăng mức độ nghiêm trọng nhưng có giới hạn trần. `[Đã thống nhất]`
  * **Không lặp cùng loại:** Không tạo thêm khủng hoảng cùng loại khi đã có một khủng hoảng loại đó đang ở trạng thái chưa giải quyết. `[Đã thống nhất]`
  * **Hai khủng hoảng khác loại tồn tại đồng thời:** Không bắt buộc phải có đúng 1 khủng hoảng môi trường và 1 khủng hoảng con người (VD: Thú biến dị và Thực vật biến dị có cách đối phó hoàn toàn khác nhau nên được phép tồn tại đồng thời như 2 khủng hoảng riêng). `[Đã thống nhất]`
  * **Cooldown `48 giờ` tính riêng theo từng hệ đe dọa:** Khi giải quyết xong một đợt của hệ nào (VD: `mutant_beast`), chỉ riêng hệ đó vào cooldown `48 giờ`; các hệ khác (`mutant_flora`, `roaming_raiders`) không bị khóa chéo. `[Đã thống nhất]`
  * **Khi hàng đợi đầy (`2/2`):** Áp lực mới phải được giữ ở trạng thái chờ hoặc tạm đóng băng — **tuyệt đối không âm thầm xóa nguyên nhân sự kiện**, cũng **không để chúng tự leo thang thành thất bại**. `[Đã thống nhất]`

---

## 3. Các Nguyên tắc Kiến trúc Mô phỏng Bắt buộc `[Đã thống nhất]`

1. **Code thuần quyết định Sự thật (`Facts`) và Kết quả:** Mọi thay đổi chỉ số, loot, thắng/thua giao tranh, bằng chứng vụ án, trạng thái sống/chết và quan hệ đều do logic TypeScript trên Server quyết định và kiểm chứng.
2. **LLM chỉ diễn đạt trong giới hạn:** LLM viết bản tin phát thanh, văn bản bộ đàm, hội thoại NPC, tâm lý và biến thể lời khai dựa trên `Facts` có sẵn; tuyệt đối không tự bịa vật phẩm, công trình, địa điểm, cái chết hay lịch sử trái sự thật.
3. **Không mô phỏng NPC liên tục:** Trạng thái xã hội nội bộ và áp lực thế giới sử dụng **`Daily Heartbeat`** (1 nhịp/ngày hoặc sau mỗi chuyến đi về) kết hợp **`event-driven simulation`**, không chạy vòng lặp AI liên tục tốn tài nguyên.
4. **Có `seed` và `Event Ledger` để truy nguyên:** Mọi sự kiện random quan trọng đều lưu `seed`, `preconditions`, `facts`, `outcome` và `consequences` vào sổ cái sự kiện (`Event Ledger`) để tái dựng, kiểm tra logic và giữ nhất quán tuyệt đối giữa ESP32 và Web.
5. **100% có Fallback:** Nếu RSS hoặc API LLM lỗi/hết quota, game tự động dùng mẫu sự kiện và bản tin dự phòng từ YAML; không bao giờ làm kẹt chuyến đi hay hỏng trạng thái thế giới.
6. **Quy ước Thời gian Trong Game:** Một ngày trong game tương ứng **`24 giờ thực`**. Hệ thống lưu trữ mọi mốc thời gian nội bộ bằng **UTC** và hiển thị ra giao diện theo múi giờ **GMT+7**. `[Đã thống nhất]`
7. **Kiến trúc Game Engine Độc lập Thiết bị (`Device-Agnostic`):** Backend API và Game Engine phải hoàn toàn độc lập với thiết bị đầu cuối. ESP32, Web và **Android Client (tương lai)** dùng chung một Game Engine, cùng một tài khoản và cùng một thế giới; logic game không được phụ thuộc vào ESP32 hay giao diện Web. `[Đã thống nhất]`
8. **Đồng bộ Đa thiết bị An toàn (`Transaction & Idempotency`):** Mọi thao tác từ ESP32, Web hoặc Android tương lai phải qua Transaction, kiểm tra state mới nhất và dùng `idempotency_key` toàn cục.
9. **`Event Ledger` & leadership hooks:** Mọi entry quan trọng lưu `leadership_tags[]` và `leadership_tags_pending[]`; enum duy nhất `HUMANE`, `PRAGMATIC`, `RUTHLESS`, `CAUTIOUS`, `AGGRESSIVE`, `DELEGATED`. Tag được gắn theo command Commander và feedback autonomy; là dữ liệu nền cho Station Identity Phase 3–4. `[Đã thống nhất]`

---

# PHẦN II — BỐI CẢNH THẾ GIỚI & CÁC NHÓM NHÂN VẬT

## 4. Bối cảnh Thế giới & Địa điểm `[Gốc]`

* **Thảm họa "Ngày Tắt Lưới":** Một chuỗi Siêu Bão Mặt Trời gây hiệu ứng EMP và biến đổi tầng khí quyển, đánh sập lưới điện, vệ tinh và viễn thông toàn cầu; mặt đất thường xuyên xuất hiện **Sương Bụi Bức Xạ** và **Khí Độc tầng thấp**, kéo theo sự biến đổi của hệ sinh thái và sự trỗi dậy của các nhóm vũ trang. `[Gốc][Đã thống nhất]`
* **Địa điểm — Thành phố Cảng Cũ:** Đô thị ven sông mang phong cách Việt Nam / Đông Nam Á (khu tập thể rêu phong, chợ đầu mối đổ nát, bệnh viện dã chiến, trạm biến áp, hầm metro ngập nước, cảng container, khu nghiên cứu, tháp phát sóng). `[Gốc]`
* **Trạm 09:** Hầm kỹ thuật nằm sâu dưới một trạm bơm nước cũ, còn giữ được máy phát dự phòng và bộ thu phát sóng ngắn. Về mặt thiết kế dài hạn, Trạm 09 vừa là căn cứ sinh tồn (GĐ1–2), vừa là một **cộng đồng thu nhỏ** có người sinh sống, làm việc và nảy sinh mâu thuẫn (GĐ3–4). `[Gốc][Đã thống nhất]`
* **Tông giọng Kể chuyện:** Thực tế, gãy gọn đúng chất điện đàm sinh tồn, pha chút đời thường và châm biếm nhẹ, xen kẽ những khoảng lặng nhân văn. `[Gốc]`

## 5. Ba Nhóm Nhân vật & Quyền lực có Giới hạn `[Gốc][Đã thống nhất]`

| Nhóm | Vai trò | Phạm vi & Giới hạn | Giai đoạn |
| :--- | :--- | :--- | :---: |
| **Trạm trưởng (Người chơi)** | Điều hành toàn bộ Trạm 09: phân bổ tài nguyên, cử đi thám hiểm, nâng cấp, xử lý khủng hoảng & xét xử. | Quyền lực có giới hạn; chịu ảnh hưởng bởi lòng tin, uy tín, an ninh và lịch sử quyết định (cư dân có thể bất mãn/phản kháng ở GĐ3–4). | `[Gốc][Đã thống nhất]` |
| **`Scavenger` (Người thực địa)** | Người trực tiếp ra ngoài thám hiểm, thu vật tư, giao dịch, chiến đấu và gửi tín hiệu bộ đàm về trạm. | Có nghề nghiệp, chỉ số, trang bị, giọng điệu riêng; có thể trọng thương hoặc hy sinh ngoài thực địa. | `[Gốc]` |
| **Cư dân nội bộ** | Những người sống và làm việc bên trong Trạm 09 (`4–8` người có tên tuổi). | Có tính cách, nghề nghiệp, mục tiêu, quan hệ và lịch sử; không ép buộc phải đồng thuận vô điều kiện với Trạm trưởng. | `[Đã thống nhất][Giai đoạn 3]` |

## 6. Phân vai Thiết bị & Bề mặt Tương tác `[Gốc][Đã thống nhất]`

| Thành phần | Vai trò chính | Giới hạn bắt buộc |
| :--- | :--- | :--- |
| **VPS Server + SQLite** | Bộ não mô phỏng RTS, nguồn sự thật duy nhất (`Facts`), quản lý `seed` & `Event Ledger`, Cron RSS, Pre-generate LLM, Blind Vault. | Nơi duy nhất tính toán logic & lưu trạng thái chính thức. |
| **Web Companion (`VPS`)** | Giao diện quản lý sâu: bản đồ, sắp xếp đồ Random Stat, quản lý căn cứ, hồ sơ cư dân, điều tra vụ án/xét xử (GĐ4), bản tin đầy đủ & Admin. | Mọi hoạt động xã hội/điều tra nhiều bước đặt tại đây. |
| **ESP32-S3 (`especc` `240×135`)** | **Bộ đàm cầm tay:** Xem trạng thái Trạm 09, tiến độ chuyến đi, đọc tin vắn, trả lời kỳ ngộ/khủng hoảng nhanh, dùng đồ/đổi trang bị từ cache. | **Không chạy logic mô phỏng nặng**, không giả lập đồng hồ khi mất sóng, không đưa giao diện điều tra phức tạp lên màn hình nhỏ. |
| **Android Client *(Tương lai)*** `[Đã thống nhất]` | Ứng dụng di động dùng chung API lõi với Web & ESP32. | Chưa triển khai trong giai đoạn đầu, nhưng Backend phải thiết kế API độc lập thiết bị ngay từ `02-server-spec.md`. |

---

# PHẦN III — GIAI ĐOẠN 1: SINH TỒN, CĂN CỨ, SCAVENGER, THÁM HIỂM, TRANG BỊ & RTS `[Giai đoạn 1]`

> **Mục tiêu Giai đoạn 1:** Hoàn thiện vòng lặp sinh tồn cốt lõi chơi thật được trên cả **Web** và **ESP32 (`especc`)**. Chưa cần Combat phức tạp, chưa cần 3 hệ đe dọa sâu, chưa cần cư dân nội bộ/tư pháp.

## 7. Scavenger & Cơ chế Kế thừa (`Legacy`) `[Gốc]`

### 7.1. Bốn Chỉ số Sinh tồn (`0–100`)
* Cấu trúc 4 chỉ số (`hp`, `stamina`, `radiation`, `morale`) là thiết kế `[Gốc]`; các ngưỡng và con số dưới đây là `[Đề xuất kỹ thuật]`:

| Mã chỉ số | Tên hiển thị | Mặc định | Quy tắc & Ngưỡng đề xuất `[Đề xuất kỹ thuật]` |
| :--- | :--- | :---: | :--- |
| `hp` | Sinh lực | `100` | `<= 30`: Trọng thương (chậm `25%` tốc độ đi). `<= 0`: **Hy sinh** tại khu vực hiện tại. |
| `stamina` | Thể lực | `100` | Tiêu hao `15–45` mỗi chuyến tùy khu vực. `< 20`: Tăng `15%` rủi ro gặp sự cố. Tự hồi khi nghỉ ở trạm nếu đủ Nước & Lương thực. |
| `radiation` | Nhiễm xạ | `0` | Tích lũy ở vùng độc hại hoặc bão bức xạ. `>= 50`: Giảm `15%` hiệu quả loot. `>= 80`: Mất `5 hp` mỗi chặng di chuyển cho tới khi giải độc. |
| `morale` | Tinh thần | `75` | `>= 80`: `+10%` tỉ lệ tìm đồ hiếm. `<= 25`: Có thể từ chối phương án quá liều lĩnh hoặc tăng tiêu hao `stamina`. |

### 7.2. Năm Nghề nghiệp Cũ (`Background & Trait`) `[Gốc]`
* Danh sách 5 nghề và định hướng ưu/nhược điểm là `[Gốc]`; các con số `%` cụ thể là `[Đề xuất kỹ thuật]`:

| `background_id` | Nghề cũ | Ưu thế (`Buff`) `[Đề xuất kỹ thuật]` | Điểm yếu (`Trade-off`) `[Đề xuất kỹ thuật]` | Phong cách bộ đàm `[Gốc]` |
| :--- | :--- | :--- | :--- | :--- |
| `electrician` | Thợ điện lưới | `+25%` tìm linh kiện điện & pin; giảm `10%` rủi ro ở `power_substation` | `-10%` kháng khí độc sinh học | Kỹ thuật, ngắn gọn, hay nhắc thông số |
| `field_medic` | Y tá dã chiến | Hiệu quả thuốc hồi máu/giải độc `+30%`; tự hồi `+5 hp` sau chuyến an toàn | Giảm `1` ô loot phụ | Bình tĩnh, để ý dấu hiệu sức khỏe |
| `courier` | Tài xế giao hàng | Giảm `15%` thời gian di chuyển mọi khu vực | Giảm `10%` sát thương khi buộc giao tranh | Nhanh nhảu, thực dụng, đùa nhẹ |
| `mechanic` | Thợ cơ khí | Giảm `25%` hao mòn độ bền vũ khí/giáp; tăng hiệu quả sửa đồ | Tốn thêm `15%` nước khi nghỉ | Cộc lốc, thẳng thắn, quý đồ nghề |
| `night_guard` | Cựu bảo vệ đêm | `+15%` né phục kích; tăng `morale` trong ca đêm/thời tiết xấu | Chậm `10%` ở khu vực cần leo trèo | Cảnh giác cao, báo rõ vị trí ẩn nấp |

### 7.3. Cơ chế Chết & Thu hồi Di vật (`Corpse Beacon`) `[Gốc]`
Khi `hp <= 0` ngoài thực địa:
1. Giữ nguyên `100%` cấp độ căn cứ, tài nguyên trong kho, bản đồ đã mở, vật phẩm dự trữ, tiến độ Blind Vault và ký ức NPC.
2. Toàn bộ trang bị Random Stat đang mặc trên 3 ô (`weapon`, `armor`, `accessory`) rơi lại tại khu vực hy sinh thành `corpse_beacon` (chỉ giữ `1` beacon gần nhất để tránh rác bản đồ).
3. Lần mở game tiếp theo có `2–3` ứng viên mới (khác nghề nghiệp/chỉ số) gõ cửa Trạm 09 để tuyển miễn phí.
4. Khi phái Scavenger mới quay lại đúng khu vực có `corpse_beacon`, chuyến đi kích hoạt sự kiện thu hồi lại toàn bộ trang bị cũ (giảm nhẹ độ bền) kèm nhật ký tưởng niệm.

---

## 8. Căn cứ (Trạm 09), Tài nguyên & Ngủ đông `Realchill`

### 8.1. Bốn Tài nguyên Căn cứ (`0–100`) `[Gốc]`
* `water` (Nước sạch): Hồi thể lực, vận hành Vườn thủy canh, sinh hoạt. *(Mặc định khởi điểm: `-10/ngày` `[Initial Balance — YAML]`)*
* `food` (Lương thực): Hồi thể lực và tinh thần. *(Mặc định khởi điểm: `-10/ngày` `[Initial Balance — YAML]`)*
* `power` (Điện năng): Vận hành Radio, Máy lọc nước, Vườn thủy canh, hệ thống phòng thủ. *(Mặc định khởi điểm: `-8/ngày` trước sản lượng `[Initial Balance — YAML]`)*
* `defense` (Phòng thủ): Năng lực phòng thủ cơ học/hạ tầng của Trạm 09 (tách biệt đơn vị với `combat_power` của nhân vật). `[Gốc][Đã thống nhất]`

> **Lưu ý cân bằng ròng ở Lv1 (`[Initial Balance — YAML]`):** Với 3 công trình sản xuất đều ở `Lv1`, chênh lệch ròng mỗi ngày là `Water -6`, `Food -6`, `Power -2`. Điều này có chủ đích tạo động lực thám hiểm và nâng cấp căn cứ, nhưng cần kiểm chứng tốc độ cạn kho thực tế và bổ sung đầy đủ 4 định nghĩa trong `02-server-spec.md`: **(1) Mức tài nguyên khởi đầu**, **(2) Giới hạn kho tối đa**, **(3) Chi phí nâng cấp từng công trình**, và **(4) Thứ tự tính toán sản xuất → tiêu hao → chạm sàn ngủ đông**. `[Đã thống nhất]`

### 8.2. Năm Công trình Nâng cấp (`Lv 1 → Lv 4`) `[Gốc]`
* Vai trò 5 công trình là `[Gốc]`; con số sản lượng từng cấp giữ làm mặc định trong YAML (`[Initial Balance — YAML]`):

| `building_id` | Tên công trình | Vai trò cốt lõi `[Gốc]` | Tiến trình Lv 1 → Lv 4 `[Initial Balance — YAML]` |
| :--- | :--- | :--- | :--- |
| `radio_station` | **Trạm Radio** | Mở khóa các tầng bản đồ xa hơn & bắt tín hiệu ẩn | Lv1: Tầng 1 · Lv2: Tầng 2 · Lv3: Tầng 3 · Lv4: Tầng 4 + `+15%` tín hiệu ẩn |
| `water_purifier` | **Máy Lọc Nước** | Sản xuất nước thụ động & tẩy xạ nhẹ khi nghỉ | `+4 / +8 / +13 / +18 water/ngày`; Lv3+ giảm `-5 radiation/giờ` khi nghỉ |
| `hydroponic_garden` | **Vườn Thủy Canh** | Sản xuất lương thực thụ động | `+4 / +8 / +12 / +17 food/ngày` |
| `workbench` | **Bàn Chế Tạo** | Chế tạo vật tư, mặt nạ, sửa độ bền trang bị | Mở công thức Tầng 1 → 4; Lv3+ sửa/nâng cấp tiết kiệm phôi hiếm |
| `solar_grid` | **Lưới Pin & Phòng Thủ** | Thu điện mặt trời & gia cố cửa hầm | `+6 / +11 / +16 / +22 power/ngày`; tăng trần `defense` thêm `+15` mỗi cấp |

> **Cam kết chống phạt tiến độ `[Đã thống nhất]`:** Việc nâng cấp công trình (kể cả `radio_station` hay mở rộng kho) **KHÔNG BAO GIỜ** tự động làm tăng tần suất căn cứ bị tấn công.

### 8.3. Trạng thái Floor 10 / STASIS & Wake 20 theo từng tài nguyên `[Đã thống nhất]`
`water`, `food`, `power` không giảm dưới sàn `10`. Mỗi tài nguyên có cờ hysteresis độc lập; bật khi `<=10`, chỉ gỡ khi `>=20`. `is_hibernating` (nếu giữ để tương thích) là cờ tổng hợp `any(water_stasis, power_stasis, food_stasis)`, không thay thế các cờ riêng.

| Cờ | Khi bật (`resource <= 10`) | Điều kiện thoát | Hiệu ứng STASIS |
|---|---:|---:|---|
| `water_stasis` | `water <= 10` | `water >= 20` | Khóa hoạt động sản xuất/hồi phục tiêu thụ nước. |
| `power_stasis` | `power <= 10` | `power >= 20` | Tự ngắt công trình tiêu thụ điện; khóa nâng cấp/mở rộng công trình. `solar_grid` được phép hoạt động để phục hồi điện. |
| `food_stasis` | `food <= 10` | `food >= 20` | `stamina_cap = 60`; khóa dispatch vào Zone Tier 3–4. |

Trong vùng `11..19`, giữ nguyên trạng thái cờ trước đó để tránh nhấp nháy. Các cờ không khóa chéo tài nguyên; tổng hợp trạng thái không đồng nghĩa ngừng mọi công trình. Offline không làm tài nguyên âm, không giết Scavenger/cư dân ở căn cứ, không phá hủy Trạm. Heartbeat cập nhật sản lượng/tiêu hao, clamp sàn/trần rồi đồng bộ cờ theo hysteresis trước khi áp dụng khóa hoạt động. `[Đã thống nhất]`

---

## 9. Bản đồ 8 Khu vực (4 Tầng độ nguy hiểm) `[Gốc]`

Thời gian gốc ở tốc độ `1x` và tỉ lệ kỳ ngộ giữ làm mặc định trong YAML (`[Initial Balance — YAML]`); danh sách 8 khu và điều kiện tầng là `[Gốc]`:

| Tầng | `zone_id` | Tên khu vực | Thời gian `[Initial Balance — YAML]` | Điều kiện mở khóa | Tài nguyên đặc trưng | Tỉ lệ kỳ ngộ `[Initial Balance — YAML]` |
| :---: | :--- | :--- | :---: | :--- | :--- | :---: |
| **1** | `old_tenement` | **Khu Tập Thể Cũ** | `15 phút` | Mở sẵn | Phế liệu, vải, nước đóng chai, đồ dân dụng | `40%` |
| **1** | `abandoned_market` | **Chợ Đầu Mối Hoang** | `20 phút` | Mở sẵn | Đồ hộp, hạt giống, gia vị, hàng trao đổi NPC | `45%` |
| **2** | `field_hospital` | **Bệnh Viện Dã Chiến** | `30 phút` | `radio_station` Lv2 | Thuốc hồi máu, băng gạc, thuốc giải xạ | `55%` |
| **2** | `power_substation` | **Trạm Biến Áp** | `35 phút` | `radio_station` Lv2 + `1 map_fragment` | Dây đồng, cell pin, linh kiện điện tử | `55%` |
| **3** | `flooded_metro` | **Hầm Metro Ngập Nước** | `45 phút` | `radio_station` Lv3 + `filter_mask` | Linh kiện hiếm, mảnh bản đồ, gear `rare` | `70%` |
| **3** | `container_port` | **Cảng Container** | `55 phút` | `radio_station` Lv3 + `2 map_fragment` | Thép hợp kim, nhiên liệu, vũ khí/giáp `rare/epic` | `70%` |
| **4** | `research_lab` | **Khu Nghiên Cứu Bỏ Hoang** | `75 phút` | `radio_station` Lv4 + `rad_suit` | Lõi năng lượng, hồ sơ Ngày Tắt Lưới | `85%` |
| **4** | `broadcast_tower` | **Tháp Phát Sóng Tầng Cao** | `90 phút` | `radio_station` Lv4 + 3 manh mối cốt truyện | Gear `epic`, lõi phát sóng, bí mật kết mùa | `90%` |

---

## 10. Vòng lặp RTS Bất đồng bộ & Online/Offline ESP32 `[Gốc][Đã thống nhất]`

### 10.1. Bốn Pha của Một Chuyến đi `[Gốc]`
Với tổng thời gian chuyến đi $T$:
1. **`TRAVELING_OUT` (`0% → 30%` $T$):** Hành quân tới khu vực. Server âm thầm **Pre-generate** nội dung diễn đạt (kịch bản & các nhánh kết quả dựa trên `Facts` và `seed`) lưu sẵn vào SQLite. `[Gốc][Đề xuất kỹ thuật]`
2. **`EXPLORING` (`30% → 70%` $T$):** Lục soát, thu thập. Nếu kích hoạt kỳ ngộ/đụng độ/NPC cần quyết định, chuyến đi chuyển sang **`WAITING_ORDER`** và **đóng băng đồng hồ**. `[Gốc]`
3. **`RETURNING` (`70% → 100%` $T$):** Rút về Trạm 09. Mở ESP32 lúc này hiển thị rõ thời gian dự kiến về tới trạm. `[Gốc]`
4. **`ARRIVED_WAIT_CLAIM` (`100%`):** Đã về tới cửa hầm an toàn, chờ nhận đồ & xem báo cáo tổng kết. `[Gốc]`

### 10.2. Chỉ huy có thời hạn & Tự chủ Scavenger `[Đã thống nhất]`
* `FIELD` (sự cố hiện trường ngoài vùng đất chết): `field_timeout_hours = 12`. `STRATEGIC` (sự cố nội bộ/chiến lược): `strategic_timeout_hours = 24`; Crisis dùng riêng `soft_deadline_hours` 24–36h (Raiders 36h).
* **Luồng 5 bước:** (1) Trigger `WAITING_ORDER`; (2) Wait Window 12h/24h; (3) hết hạn chạy Deterministic Autonomy; (4) Two-Tier Debrief; (5) Post-Report Feedback `Approve / Reprimand / Dismiss`.
* **Decision Matrix:** Traits cố định `CAUTIOUS`, `PRAGMATIC`, `RECKLESS`, `LOYAL`. `Score(action) = BaseWeight(Trait, action) + StateModifier(HP, Supplies/Ammo, Threat) + DirectiveBias(action)`. Tie-break bằng deterministic RNG; lưu tối đa 3 yếu tố vào `decision_factors[]`.
* **Autonomy Risk Cap:** hạn chế chết ngay tức thì trong lần tự quyết đầu nếu chưa nguy kịch/ở tử địa; ưu tiên trọng thương, mất loot, hỏng gear hoặc tăng threat.
* **Debrief:** `telegraph_esp32` tối đa 3–4 dòng ngắn; Full Report đủ 5 phần: vấn đề ban đầu, thời gian chờ, lý do chọn, hành động, kết quả/hậu quả. Approve tăng morale nhẹ và củng cố `DirectiveBias`; Reprimand giảm morale nhẹ và điều chỉnh bias; Dismiss không đổi.

### 10.3. Quy tắc Online / Offline / Deep Sleep trên ESP32 `[Đã thống nhất]`
* **Không giả lập đồng hồ sau Deep Sleep hoặc khi mất Wi-Fi:**
  * Khi Online: Server trả `eta_sec` tương đối; ESP32 trừ dần theo `millis()` trong lúc màn hình sáng.
  * Khi Offline: Hiển thị trung thực bản chụp gần nhất trong NVS: `[MẤT SÓNG · Dữ liệu lúc HH:MM] Trạng thái cuối: ... · Nối Wi-Fi để cập nhật tiến độ thực`.
* **Phân quyền thao tác khi Offline (`Outbox` NVS):**
  * **Bắt buộc Online:** Phái Scavenger đi thám hiểm, Nhận đồ chuyến về (`claim`), Đồng bộ bản tin RSS mới.
  * **Chạy được Offline (lưu `Outbox`):** Dùng vật phẩm hồi phục, Đổi trang bị, Chế tạo/Nâng cấp (khi đủ nguyên liệu trong cache), Trả lời trước kỳ ngộ đã tải về, Đọc nhật ký/bản tin/túi đồ.
  * **Đồng bộ an toàn đa thiết bị:** Mỗi lệnh `Outbox` mang `idempotency_key` toàn cục (kèm `device_id` + `seq`); khi có Wi-Fi, Server chạy qua **Transaction** kiểm tra trạng thái mới nhất thực tế — lệnh nào trùng hoặc không còn hợp lệ (VD do đã thực hiện trên Web/Android trước đó) bị bỏ qua an toàn và trả về trạng thái chuẩn mới nhất. `[Đã thống nhất]`

### 10.4. Ưu tiên hiển thị & báo cáo khi có đồng thời Crisis và `WAITING_ORDER` `[Đã thống nhất]`
* ESP32 ưu tiên `CRISIS_PENDING`, nhưng giữ `WAITING_ORDER` độc lập; Web/Android hiển thị đồng thời. Không tự giải quyết event này vì Commander đang xử lý event kia.
* Autonomy `telegraph_esp32` (tối đa 3–4 dòng ngắn) hiển thị cùng pending payload. Khi có đồng thời Crisis, phải giữ `pending_crisis`, `pending_event` và telegraph trong giới hạn payload.
* Crisis `Soft Deadline` 24h/36h chỉ chuyển Stage 1 sang Stage 2 và khóa phương án rẻ; không tự xử thua offline.

---

## 11. Vật phẩm & Trang bị Random Stat `[Gốc]`

### 11.1. Vật phẩm Cộng dồn (`Stackable`)
* **Nhu yếu phẩm & Hồi phục:** `clean_water`, `canned_food`, `herbal_medkit`, `rad_away`, `stim_coffee`. `[Gốc]`
* **Nguyên liệu chế tạo:** `scrap_metal`, `cloth`, `electronic_parts`, `battery_cell`, `alloy_plate`, `energy_core`. `[Gốc]`
* **Chế tạo & Mở khóa:** `filter_mask`, `rad_suit`, `repair_kit`. `[Gốc]`
* **Mảnh đặc biệt:** `map_fragment`, `story_tape`. `[Gốc]`
* **Nguyên liệu sinh học từ 3 hệ đe dọa:** `mutant_tissue` (rớt từ thú biến dị), `mutant_herb` (rớt từ thực vật biến dị). `[Đề xuất kỹ thuật][Giai đoạn 2]`

### 11.2. Trang bị Có Chỉ số Ngẫu nhiên (`Instanced Gear`) `[Gốc]`
* **3 ô trang bị:** `weapon`, `armor`, `accessory`. `[Gốc]`
* **4 bậc hiếm (`rarity`)** *(số affix & độ bền tối đa giữ làm mặc định `[Initial Balance — YAML]`)*:
  * `common` (`1` affix, độ bền `20`) · `uncommon` (`2` affix, `28`) · `rare` (`2–3` affix, `36`) · `epic` (`3–4` affix, `45`).
* **Độ bền (`durability`):** Hao mòn `1–2` điểm/chuyến đi (thêm `1–2` nếu giao tranh). Về `0` chỉ **hỏng tạm thời** (mất buff cho tới khi sửa bằng `repair_kit` hoặc `workbench`), **không xóa vĩnh viễn**. `[Gốc]`
* **Pool Affix khóa cứng** *(biên `%` là `[Initial Balance — YAML]`)*:
  `combat_power` (`+5% → +28%`), `evasion` (`+4% → +22%`), `rad_resist` (`+6% → +35%`), `loot_bonus` (`+5% → +25%`), `rare_find` (`+3% → +18%`), `speed_boost` (`-4% → -20%`), `durability_save` (`+8% → +30%`).
  * **Quy ước `speed_boost`:** Giá trị **âm** biểu thị **giảm thời gian chuyến đi** (không phải giảm tốc độ). `[Đã thống nhất]`
  * **Cộng dồn & giới hạn buff:** Khi trang bị nhiều món có cùng affix, cần áp dụng quy tắc cộng dồn và giới hạn trần (`cap`) định nghĩa trong YAML ở `02-server-spec.md`. `[Đã thống nhất]`

---

# PHẦN IV — GIAI ĐOẠN 2: BA HỆ ĐE DỌA, COMBAT, THỜI TIẾT, NPC NGOÀI & BLIND VAULT `[Giai đoạn 2]`

> **Mục tiêu Giai đoạn 2:** Đưa thế giới bên ngoài thực sự "sống" và tạo sức ép chiến thuật lên cả `Scavenger` lẫn `Trạm 09` thông qua 3 hệ đe dọa tách biệt, giao tranh có `seed`, bản tin RSS hằng ngày, 4 NPC bên ngoài có trí nhớ và Blind Vault.

## 12. Ba Hệ Đe Dọa & Áp lực Tách biệt `[Đã thống nhất]`

Để tạo sức ép đa dạng mà không trùng lặp cơ chế, 3 hệ đe dọa được tách rõ thành **Áp lực Môi trường** (sinh học/tự nhiên) và **Áp lực Con người** (xã hội/vũ trang):

| Nhóm áp lực | Hệ đe dọa | Bản chất & Khu vực chính `[Đề xuất kỹ thuật]` | Áp lực lên `Scavenger` ngoài đường `[Đã thống nhất]` | Áp lực khi tấn công `Trạm 09` `[Đã thống nhất]` | Cách khắc chế & Phần thưởng `[Đã thống nhất][Đề xuất kỹ thuật]` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Áp lực Môi trường (Vật lý)** | **1. Thú biến dị** (`mutant_beast`) | Chó hoang, chuột cống đột biến, dơi hầm, quạ xạ (*Tập thể, Chợ, Metro, Cảng*) | Đánh nhanh, sát thương `hp` cao, dễ gây trọng thương/chảy máu, hao mòn giáp | **Đột kích vật lý** vào cửa hầm/lỗ thông gió: làm hư hại nhẹ công trình hoặc thương tích người gác | **Khắc chế:** `combat_power`, `evasion`, vũ khí, `defense` vật lý. **Thưởng:** `mutant_tissue` |
| **Áp lực Môi trường (Sinh học)** | **2. Thực vật biến dị** (`mutant_flora`) | Dây leo gai, nấm bào tử, rêu ăn mòn (*Chợ, Bệnh viện, Metro, Khu Nghiên cứu*) | Phát tán bào tử tăng `radiation`, trói chân kéo dài thời gian chuyến đi, ăn mòn độ bền giáp | **Xâm lấn âm thầm** vào đường ống, `water_purifier` & `hydroponic_garden`: làm bẩn/giảm hiệu suất nước & lương thực cho tới khi tẩy sạch | **Khắc chế:** `rad_resist`, `filter_mask`, `rad_suit`, xả nhiệt/hóa chất tẩy. **Thưởng:** `mutant_herb` |
| **Áp lực Con người** | **3. Phiến quân lang thang** (`roaming_raiders`) | Toán vũ trang, lính đào ngũ, băng cướp (có liên hệ phe *Quạ Đỏ*) (*Trạm biến áp, Cảng, Khu Nghiên cứu*) | **Có trí tuệ:** Phục kích cướp loot, chặn đường thu "phí qua trạm", gài bẫy hoặc ép giao dịch | **Bao vây & Gửi tối hậu thư qua Radio** đòi nộp tài nguyên (`water/food/battery_cell`), đánh chiếm kho, hoặc tìm cách cài người vào trạm (mở rộng sang GĐ3–4) | **Khắc chế:** `combat_power`, `night_guard`, `defense`, hoặc **đàm phán / hối lộ / uy tín**. **Thưởng:** Gear Random Stat, pin, `map_fragment` |

---

## 13. Luật Nguồn gốc Tấn công Căn cứ (`Foreshadowing Chain`) `[Đã thống nhất]`

Khắc phục hoàn toàn lỗi thiết kế thường gặp ở game sinh tồn là tự nhiên bị cướp đánh bất thình lình hoặc bị phạt vì nâng cấp căn cứ:

1. **Không phạt nâng cấp căn cứ:** Nâng cấp `radio_station`, `workbench`, `solar_grid` hay tích trữ tài nguyên **không tự động** làm tăng tần suất các đợt tấn công căn cứ. `[Đã thống nhất]`
2. **Ba quy tắc bắt buộc của Chuỗi Dấu hiệu Cảnh báo (`Foreshadowing Chain`):** `[Đã thống nhất]`
   * **Tối thiểu `2` dấu hiệu KHÁC NHAU có quan hệ nhân quả** trước khi phát sinh tấn công căn cứ *(không phải gửi hai thông báo giống hệt nhau)*.
   * **Ít nhất `1` dấu hiệu phải có khả năng giúp người chơi chuẩn bị hoặc phòng ngừa** trước khi đợt tấn công bùng phát.
   * **Ghi thật vào `Event Ledger`:** Mọi dấu hiệu phải được ghi nhận tại thời điểm phát sinh trong `Event Ledger`, **tuyệt đối không tạo ngược** sau khi cuộc tấn công đã xảy ra để hợp thức hóa sự kiện.
   * *Ví dụ minh họa (`mutant_beast`):*
     1. **Dấu hiệu 1 — Bất thường môi trường:** Có tiếng động quanh cửa xả, camera ghi nhận dấu chân lớn.
     2. **Dấu hiệu 2 — Nguy cơ tiếp cận:** `Scavenger` phát hiện xác động vật bị kéo về gần trạm *(người chơi có thể gia cố/đặt bẫy phòng ngừa)*.
     3. **`BASE_CRISIS` (`CRISIS_PENDING`):** Đàn thú bắt đầu đột kích cửa hầm.
* **Stage escalation (không phải auto-loss):** Nếu vượt soft deadline riêng 24h/36h, Stage 1 chuyển Stage 2, lựa chọn rẻ bị khóa; Crisis vẫn chờ Commander và không tự xử thua khi offline. `[Đã thống nhất]`
   * *Nguồn dẫn của 2 hệ còn lại:* Thực vật biến dị (chuỗi `TOXIC_FOG`/`ACID_RAIN` → bào tử bám ống lọc chưa tẩy → xâm lấn trạm); Phiến quân lang thang (bị bám đuôi/va chạm với phe ngoài → trinh sát lảng vảng quanh trạm → bao vây/tối hậu thư). `[Đã thống nhất]`
3. **Luồng xử lý an toàn khi Offline (`CRISIS_PENDING`):**
   * Nếu người chơi offline và bỏ qua cảnh báo, đợt tấn công vẫn có thể xuất hiện dưới dạng **`CRISIS_PENDING`**, nhưng **tuyệt đối không tự động xử thua**. Người chơi vẫn chịu hậu quả từ việc bỏ qua dấu hiệu (áp lực đụng độ thật), nhưng không bị mất căn cứ chỉ vì bận. `[Đã thống nhất]`

---

## 14. Hệ thống Giao tranh (`Combat` & `Base Defense`) `[Đã thống nhất]`

* **Nguyên tắc cho RTS Bất đồng bộ & ESP32:** Không dùng đánh theo lượt nhiều bước rườm rà. Mọi đụng độ dùng mô hình **Tactical Auto-Resolve** (`1` quyết định chiến thuật từ người chơi + tính toán xác định theo `combat_seed` trên Server). `[Đã thống nhất]`
* **Tách biệt 2 khái niệm phòng thủ (Không cộng thẳng trực tiếp):** `[Đã thống nhất]`
  * `defense`: Năng lực phòng thủ của **công trình / căn cứ** (tường chắn, bẫy, lưới điện).
  * `combat_power`: Sức chiến đấu của **nhân vật và trang bị**.
  * Tuyệt đối không cộng trực tiếp hai giá trị khác đơn vị rồi xem kết quả là sức mạnh tổng hợp.
* **Vai trò của `Scavenger` khi Trạm 09 bị tấn công:** `[Đã thống nhất]`
  * **`Scavenger` đang ở Trạm 09 được tham gia phòng thủ**, nếu thỏa đồng thời 3 điều kiện: *(1) Đang ở căn cứ, không trong chuyến thám hiểm; (2) Không bị trọng thương hoặc mất khả năng chiến đấu; (3) Có trang bị phù hợp*.
  * Nếu đang đi thám hiểm bên ngoài thì **không** được tính vào sức phòng thủ trạm.
  * Từ **Giai đoạn 3**, các **cư dân được phân công bảo vệ** mới tham gia bổ sung phòng thủ căn cứ.
* **Giao tranh ngoài đường (`Scavenger`):** Scavenger báo loại địch (Thú / Thực vật / Phiến quân) và mức độ nguy hiểm ước tính; Operator chọn phương án (`Đánh trực diện` / `Dùng vật tư khắc chế` / `Rút lui có điều kiện`; riêng Phiến quân có thêm `Đàm phán`). `[Đã thống nhất]`
* **Hoãn công thức chi tiết sang GĐ2 (`[Initial Balance — YAML]`):** Hệ số chiến đấu, công thức sát thương, tỉ lệ né tránh và xác suất thương tích sẽ cấu hình trong YAML khi triển khai GĐ2. Backend ở GĐ1 chỉ định nghĩa trước **giao diện đầu vào / đầu ra của `Combat Resolver`**. `[Đã thống nhất]`

---

## 15. Thế giới theo Tin tức Thực tế (`News-Driven World`) `[Gốc]`

* **Chu trình Cron (`06:00` GMT+7):** Kéo RSS → gửi LLM kèm ngữ cảnh ngày trước → ép trả JSON với `weather_code` thuộc 12 mã cố định + `esp_bulletin` (`<= 220` ký tự) + `web_bulletin` (~500 ký tự). Lỗi RSS/LLM tự rơi về Fallback YAML. `[Gốc]`
* **12 mã thời tiết khóa cứng** *(giá trị `%` tác động là `[Đề xuất kỹ thuật]`)*:
  `CLEAR_SIGNAL`, `SOLAR_FLARE`, `TOXIC_FOG`, `ACID_RAIN`, `SCAVENGER_BOOM`, `RAIDER_ALERT`, `POWER_SURGE`, `SUPPLY_SCARCITY`, `STATIC_STORM`, `COOL_BREEZE`, `BLACK_MARKET`, `ANOMALY_SPIKE`. `[Gốc]`
* **Liên kết thời tiết với 3 hệ đe dọa:** Trong GĐ2, các mã như `TOXIC_FOG`/`ACID_RAIN` làm tăng tỉ lệ dấu hiệu Thực vật biến dị; `ANOMALY_SPIKE`/`SOLAR_FLARE` kích thích Thú biến dị; `RAIDER_ALERT` tăng hoạt động Phiến quân lang thang. `[Đã thống nhất][Đề xuất kỹ thuật]`

---

## 16. Bốn NPC Bên ngoài có Trí nhớ (`Persistent Memory`) `[Gốc]`

Lưu riêng trong SQLite (`trust_score -100..+100`, `flags[]`, tối đa `5` dòng `memory_summary[]`) và **không reset khi Scavenger chết**:
* `old_hung` (**Lão Hùng** — Lái buôn chợ đen): Thực dụng, trọng chữ tín (`abandoned_market`, `container_port`).
* `dr_mai` (**Bác sĩ Mai** — Y sĩ lang thang): Nhân hậu, ghét bạo lực vô cớ (`field_hospital`, `old_tenement`).
* `tuan_spark` (**Kỹ sư Toàn** — Thợ điện ẩn dật): Nghiện công nghệ cũ (`power_substation`, `flooded_metro`).
* `red_crow` (**Quạ Đỏ** — Thủ lĩnh băng vùng cảng): Lạnh lùng, tôn trọng kẻ mạnh/biết điều; đầu mối ngoại giao hoặc xung đột trực tiếp với phe **Phiến quân lang thang** (`container_port`, `research_lab`). `[Gốc][Đã thống nhất]`

---

## 17. Két Sắt Mù (`Blind Vault`) & Hàng rào Chống AI Bịa Đặt `[Gốc][Đã thống nhất]`

* **3 loại bí mật:** `vault_encounter`, `vault_radio_signal`, `vault_lore_fragment`. Web Admin chỉ hiển thị bộ đếm tiến độ (`Đã khám phá X/Y`) và nút nhờ AI tạo thêm; **ẩn hoàn toàn nội dung chưa mở**. `[Gốc]`
* **Guardrails bắt buộc trước khi lưu DB:**
  * Whitelist `item_id` có thật trong `items.yaml`; cấm tự tạo công trình/địa điểm/cái chết tức thì. `[Gốc][Đã thống nhất]`
  * Giới hạn sát thương tối đa mỗi lựa chọn (`Tier 1: 15`, `Tier 2: 25`, `Tier 3: 40`, `Tier 4: 55`) và độ hiếm trang bị tối đa (`Tier 1: uncommon`, `Tier 2–3: rare`, `Tier 4: epic`) `[Đề xuất kỹ thuật]`.
  * Giới hạn hiển thị ESP32: tối đa `140` ký tự/trang, tối đa `4` trang/kỳ ngộ, nhãn lựa chọn tối đa `28` ký tự `[Đề xuất kỹ thuật]`.

---

# PHẦN V — GIAI ĐOẠN 3: CƯ DÂN, QUAN HỆ, CÔNG VIỆC & XUNG ĐỘT NỘI BỘ `[Đã thống nhất][Giai đoạn 3]`

> **Lưu ý phạm vi:** Không đưa vào MVP (GĐ1–2), nhưng cấu trúc dữ liệu sẽ chừa sẵn khớp nối sạch sẽ để mở rộng mượt mà ở GĐ3.

## 18. Quy mô Dân số & Nguyên tắc Thiết kế Cư dân
* **Quy mô chặt chẽ:** Khởi đầu **`3–4` cư dân cố định**, phát triển tối đa **`4–8` cư dân có tên tuổi** *(chỉ mô phỏng nhóm nhỏ nhưng có chiều sâu, không biến thành game quản lý thuộc địa hàng chục dân kiểu RimWorld)*. `[Đã thống nhất]`
* **Danh tính & tiểu sử cụ thể từng người khởi đầu:** **`[Chưa quyết định]`** (cố ý để mở cho bước thiết kế GĐ3, hoặc sinh ngẫu nhiên có kiểm soát khi khởi tạo Trạm 09).
* **Nguyên tắc cân bằng tính cách:** **Không biến tất cả cư dân thành nhân vật có bí mật đen tối hoặc tội phạm.** Phần lớn cư dân là người bình thường cố gắng sống sót, làm việc, lo cho bản thân/người thân; bí mật hay động cơ phạm tội chỉ xuất hiện có điều kiện và tỉ lệ hợp lý. `[Đã thống nhất]`

## 19. Hồ sơ Cư dân & Phân công Công việc
* **Các trường hồ sơ lõi** (triển khai tăng dần, không ép mọi NPC đều phải phức tạp ngay): `identity` (tên, tuổi, xuất thân), `personality`, `goals`, `needs`, `skills`, `relationships`, `trust` (niềm tin với Trạm trưởng), `loyalty`, `memories`, `history`, `status` (đang sống / bị thương / mất tích / bị giam / đã chết), và `secrets` (tùy chọn, không phải ai cũng có). `[Đã thống nhất]`
* **Phân công công việc:** Kỹ thuật bảo trì, Y tế, Kho & Hậu cần, Trồng trọt/Lọc nước, Bảo vệ (trực tiếp tăng năng lực chống Thú/Thực vật/Phiến quân khi thủ căn cứ), và Dự bị/Scavenger. `[Đã thống nhất]`
* **Mô phỏng:** Chạy theo **`Daily Heartbeat`** và **sự kiện kích hoạt (`event-driven`)**, không mô phỏng vi mô từng giờ. `[Đã thống nhất]`

## 20. Xung đột Nội bộ
Phát sinh có điều kiện từ lịch sử vận hành Trạm 09 và sự kiện bên ngoài:
* **Tranh chấp tài nguyên:** Thiếu nước/lương thực, phân phối không đồng đều, ưu tiên thiên vị.
* **Xung đột lợi ích:** Phần thưởng của Scavenger, quyền dùng vật tư hiếm, tranh vị trí phụ trách.
* **Xung đột quan hệ:** Mâu thuẫn cá nhân, thù hận, bao che cho người thân.
* **Xung đột tư tưởng:** Đóng cửa hay nhận người tị nạn? Có nên giao thương/nhượng bộ Phiến quân? Dùng kỷ luật cứng hay đồng thuận?
* **Xung đột quyền lực:** Bất mãn tích tụ dẫn tới chống đối chỉ thị, hình thành nhóm lợi ích hoặc âm mưu thay đổi lãnh đạo. `[Đã thống nhất]`

---

# PHẦN VI — GIAI ĐOẠN 4: TỘI PHẠM, ÁN MẠNG, ĐIỀU TRA, TƯ PHÁP & HẬU QUẢ QUYỀN LỰC `[Đã thống nhất][Giai đoạn 4]`

> **Lưu ý phạm vi:** Toàn bộ giao diện điều tra, đọc hồ sơ, thẩm vấn và xét xử đặt trên **Web Companion**; ESP32 chỉ nhận báo động khẩn hoặc chọn quyết định cuối nếu cần.

## 21. Hệ thống Tội phạm & Nguyên tắc Điều tra Sự thật (`Facts-First`)
* **Các loại vi phạm:** Trộm cắp kho, phá hoại công trình, ẩu đả, buôn lậu/tuồn tin cho Phiến quân (gián điệp), lừa đảo, phản bội, án mạng. `[Đã thống nhất]`
* **Luật bất biến chống án mạng vô lý:** Không bao giờ random một vụ án rời rạc. Mọi vụ án nghiêm trọng phải do Server sinh đầy đủ dữ liệu **Sự thật (`Case Facts`)** trước: `victim`, `culprit`, `motive`, `opportunity`, `method`, `timeline`, `witnesses`, `evidence`, `witness_knowledge[]`, và `contradictions[]`. `[Đã thống nhất]`
* **Vai trò của LLM:** Chỉ diễn đạt lời khai, thái độ và tâm lý nhân chứng dựa đúng trên `witness_knowledge[]` (người không có mặt không thể tự biết sự thật; nhân chứng có thể nói dối hoặc giấu thông tin vì lợi ích/nỗi sợ). `[Đã thống nhất]`

## 22. Xét xử, Kết án Oan & Phản kháng Quyền lực
* **Trạm trưởng tự điều tra & kết luận:** Hệ thống không tự chỉ điểm hung thủ. Người chơi xem hồ sơ, đối chất mâu thuẫn, cân nhắc bằng chứng (có thể thiếu hoặc bị phá hủy) rồi chọn hình thức xử lý (cảnh cáo, bồi thường, lao động công ích, tước quyền, giam giữ, trục xuất, xử nặng). `[Đã thống nhất]`
* **Hậu quả kết án oan:** Nếu kết luận sai, người bị oan & nhóm thân cận mất lòng tin, uy tín Trạm trưởng giảm mạnh, còn hung thủ thật vẫn tự do hoạt động ngầm. `[Đã thống nhất]`
* **Phản kháng & Hướng phát triển mở (Không thiện/ác cố định):**
  * Tùy chuỗi quyết định lâu dài, Trạm 09 tự hình thành bản sắc (cộng đồng nhân đạo, căn cứ quân sự kỷ luật, trung tâm thương mại, chế độ độc tài kiểm soát bằng sợ hãi, hoặc xã hội chia rẽ tham nhũng).
  * Hướng nào cũng có cái giá riêng: độc tài dễ gặp âm mưu lật đổ; quá nhân đạo dễ thiếu hụt tài nguyên hoặc bị Phiến quân/kẻ gian lợi dụng.
  * **Các kết cục mở:** Trở thành nơi trú ẩn kết nối các khu định cư, trở thành pháo đài quân sự, tan rã vì nội chiến/chiếm đóng, lật đổ Trạm trưởng, hoặc khám phá sự thật sau cùng về *"Ngày Tắt Lưới"* tại `broadcast_tower`. `[Đã thống nhất]`

---

# PHẦN VII — LỘ TRÌNH PHÁT TRIỂN 4 GIAI ĐOẠN `[Đã thống nhất]`

Triển khai tuần tự, mỗi giai đoạn đều có đầu ra **chơi & kiểm thử độc lập được**, không đưa tính năng giai đoạn sau vào MVP nhưng luôn thiết kế dữ liệu mở đường sẵn:

| Giai đoạn | Phạm vi Chức năng | Đầu ra Kiểm thử Độc lập |
| :---: | :--- | :--- |
| **Giai đoạn 1** *(MVP)* | Sinh tồn cốt lõi, Trạm 09 (4 tài nguyên, 5 công trình), Scavenger & `Legacy`, bản đồ 8 khu, vật phẩm & trang bị Random Stat, vòng lặp RTS 4 pha + Outbox Offline trên `especc` + Web Companion cơ bản | Cầm ESP32 bật Wi-Fi/Offline điều phối chuyến đi thật, dùng đồ/đổi đồ, nhận loot & nâng cấp căn cứ |
| **Giai đoạn 2** | **Combat có `seed`**, **3 hệ đe dọa** (Thú biến dị, Thực vật biến dị, Phiến quân) + Tấn công căn cứ có dấu hiệu cảnh báo & `CRISIS_PENDING`, Thời tiết RSS hằng ngày, 4 NPC bên ngoài có trí nhớ, **Blind Vault** | Thế giới có áp lực thật, mỗi ngày có tin tức RSS riêng, kỳ ngộ ẩn bất ngờ, đụng độ & thủ Trạm 09 |
| **Giai đoạn 3** | Hệ thống **4–8 cư dân có tên tuổi** (khởi đầu 3–4), hồ sơ, phân công công việc, `Daily Heartbeat`, quan hệ & 5 nhóm xung đột nội bộ | Trạm 09 có cộng đồng sống bên trong phản ứng theo chính sách điều hành của Trạm trưởng |
| **Giai đoạn 4** | Tội phạm, án mạng có `Case Facts`, điều tra/đối chất trên Web, xét xử & hậu quả kết án oan, phản kháng/nổi loạn, các hướng phát triển & kết cục dài hạn | Hoàn chỉnh vòng đời xã hội hậu tận thế, âm mưu gián điệp Phiến quân & hồi kết Ngày Tắt Lưới |

---

# PHẦN VIII — BẢNG TÌNH HUỐNG BIÊN & CÁC MÂU THUẪN ĐÃ HÓA GIẢI

| Tình huống biên | Rủi ro trước hợp nhất | Cách thiết kế v2 giải quyết |
| :--- | :--- | :--- |
| **Người chơi bận 3–7 ngày không mở ESP32/Web** | Phiến quân phá sập Trạm 09, cư dân chết đói hoặc nổi loạn tự kết thúc khi chưa vào game | **Luật bất biến `Realchill` + `CRISIS_PENDING`:** Tài nguyên vào STASIS theo từng cờ Floor 10/Wake 20; Crisis chờ Commander, không tự xử thua offline; soft deadline có thể đẩy Stage 1→2 và khóa phương án rẻ. |
| **Nâng cấp căn cứ mạnh lên (`radio_station`, kho đầy)** | Game tự phạt bằng cách tăng tần suất quái/cướp đánh căn cứ | **Cấm phạt nâng cấp:** Mọi cuộc tấn công căn cứ phải xuất phát từ nguyên nhân cụ thể và chuỗi dấu hiệu cảnh báo trước (`Foreshadowing Chain`). |
| **ESP32 mất Wi-Fi hoặc trôi đồng hồ RTC sau Deep Sleep** | Hiện sai thời gian `eta_sec`, tạo ảo giác đồng bộ | **Không giả lập đồng hồ:** Hiển thị trung thực ảnh chụp cuối kèm mốc giờ Server; cho phép thao tác nội bộ qua hàng đợi `Outbox` và đối chiếu an toàn khi sync. |
| **Dùng đồ trên ESP32 Offline trùng với Web 4G / Android** | Trừ âm kho hoặc nhân đôi vật tư | Server là nguồn chân lý duy nhất; mọi lệnh dùng **Transaction + `idempotency_key` toàn cục** (`device_id` + `seq`), kiểm tra trạng thái mới nhất và bỏ qua an toàn nếu điều kiện kho không còn thỏa lúc sync. |
| **LLM tạo NPC biết điều chưa xảy ra hoặc bịa đồ `epic`** | Hỏng logic điều tra, phá cân bằng game | **Facts-First + Zod Guardrails:** Server giữ toàn bộ `Case Facts`, `seed`, `Event Ledger`; LLM chỉ diễn đạt theo whitelist `item_id` và trần sát thương/rarity theo Tier. |
| **API LLM / RSS sập hoặc chậm lúc mở pin ESP32** | Đứng máy, hao pin chờ phản hồi | Server **Pre-generate ngầm** khi `TRAVELING_OUT`; lỗi API tự chuyển sang YAML Fallback Template. |

---

# PHẦN IX — TỔNG HỢP QUYẾT ĐỊNH ĐÃ CHỐT & ĐẦU VIỆC BÀN GIAO SANG `02-server-spec.md`

## 23. Phân loại Kết quả Rà soát Nhóm A (Sẵn sàng cho `02-server-spec.md`) `[Đã thống nhất]`

Sau vòng rà soát, các mục Nhóm A được phân loại rạch ròi thành **Luật đã chốt**, **Cấu hình YAML**, và **Đầu việc đặc tả kỹ thuật trong `02-server-spec.md`**; các chốt bổ sung Floor/Wake, Crisis escalation, Scavenger autonomy và leadership tags cũng là luật chính thức:

| Hạng mục | Nhóm phân loại | Nội dung chốt |
| :--- | :--- | :--- |
| **Giới hạn & Cooldown `CRISIS_PENDING`** | **Đã chốt thành Luật** `[Đã thống nhất]` | Tối đa `2` khủng hoảng chưa giải quyết cùng lúc; gộp cùng hệ + cùng chuỗi nguyên nhân; không bắt buộc 1 môi trường + 1 con người; cooldown `48h` tính riêng từng hệ đe dọa; hàng đợi đầy thì giữ/đóng băng áp lực mới (không xóa, không tự xử thua). |
| **Chuỗi Cảnh báo (`Foreshadowing Chain`)** | **Đã chốt thành Luật** `[Đã thống nhất]` | Tối thiểu `2` dấu hiệu **khác nhau** có quan hệ nhân quả; ít nhất `1` dấu hiệu cho phép chuẩn bị/phòng ngừa; ghi thật vào `Event Ledger` (cấm tạo ngược); bỏ qua lúc offline vẫn chỉ thành `CRISIS_PENDING`. |
| **`WAITING_ORDER` & Ưu tiên Hiển thị** | **Đã chốt thành Luật** `[Đã thống nhất]` | Scavenger hết cửa sổ sẽ chạy deterministic autonomy theo Traits/State/DirectiveBias và chịu hậu quả của hành động. ESP32 ưu tiên `CRISIS_PENDING`, giữ `WAITING_ORDER` độc lập và hiển thị autonomy telegraph tối đa 3–4 dòng; Web hiện cả hai. |
| **Crisis Stage Escalation** | **Đã chốt thành Luật** `[Đã thống nhất]` | Crisis không tự xử thua offline. Soft deadline 24h/36h theo loại (Raiders=36h) chuyển Stage 1→2, khóa phương án rẻ; vẫn chờ Commander quyết định. |
| **Floor 10 / Wake 20** | **Đã chốt thành Luật** `[Đã thống nhất]` | Stasis độc lập theo Water/Power/Food, bật `<=10`, thoát `>=20`; Water khóa tác vụ tiêu thụ nước, Power ngắt tải/khóa upgrade, Food stamina cap 60 và khóa Tier 3–4. |
| **Nguyên tắc Combat & Thủ căn cứ** | **Đã chốt nguyên tắc; công thức để GĐ2 YAML** `[Đã thống nhất]` | `Scavenger` đang ở Trạm 09 (không đi thám hiểm, đủ sức khỏe & trang bị) tham gia phòng thủ; cư dân bảo vệ bổ sung ở GĐ3. Tách riêng `defense` (căn cứ) và `combat_power` (nhân vật/trang bị), không cộng trực tiếp. Backend chỉ định nghĩa giao diện I/O của `Combat Resolver`. |
| **Bộ thông số cân bằng GĐ1** | **Để YAML (`[Initial Balance — YAML]`)** | Tiêu hao `-10/-10/-8`, Floor `10`/Wake `20`, stasis riêng từng resource, sản lượng Lv1–Lv4, thời lượng 8 khu (`15–90 phút`), biên 7 affix (+ quy tắc `speed_boost` âm = giảm thời gian, cộng dồn và cap). |
| **Event Ledger & Leadership** | **Đã chốt thành Luật** `[Đã thống nhất]` | Ledger có `leadership_tags[]` và `leadership_tags_pending[]`, enum cố định `HUMANE|PRAGMATIC|RUTHLESS|CAUTIOUS|AGGRESSIVE|DELEGATED`; tag từ lệnh Commander/feedback, làm hook Station Identity Phase 3–4. |

### Các Đầu việc Kỹ thuật Bắt buộc Thiết kế trong `02-server-spec.md` `[Đã thống nhất]`
1. **Kiến trúc API Độc lập Thiết bị (`Device-Agnostic`):** ESP32, Web và Android tương lai dùng chung 1 Game Engine, 1 tài khoản, 1 thế giới.
2. **Định nghĩa Thời gian & Vòng đời Tài nguyên đầy đủ:**
   * 1 ngày game = `24 giờ` thực (lưu UTC, hiển thị GMT+7).
   * Bổ sung 4 thông số/quy tắc GĐ1: **mức tài nguyên khởi đầu**, **giới hạn kho tối đa**, **chi phí nâng cấp từng công trình**, **thứ tự tính sản xuất → tiêu hao → chạm sàn ngủ đông**.
   * Làm rõ: khi chạm sàn/về 0 thì công trình nào ngừng, tài nguyên nào không được phép về 0, cách Server tính bù khi quay lại sau nhiều ngày (VD 7 ngày), và chu kỳ sản xuất (Heartbeat vs liên tục).
3. **Đồng bộ Đa thiết bị (`Transaction & Idempotency`):** Quy tắc Transaction, kiểm tra trạng thái mới nhất và `idempotency_key` toàn cục cho lệnh đồng thời giữa ESP32 / Web / Android tương lai.
4. **Cơ chế Khởi tạo Thế giới Ban đầu (`World Bootstrap`):** Dữ liệu tạo Trạm 09 chuẩn hóa (tài nguyên, cấp công trình, Scavenger đầu tiên, trang bị, bản đồ mở khóa, `world_seed`) để tái tạo lỗi và kiểm thử lặp lại được.
5. **Giao diện `Combat Resolver` (I/O) & Cấu trúc `Event Ledger` / `Daily Heartbeat`.**

---

## 24. Nhóm B — Các Vấn đề `[Chưa quyết định]` Dành cho Giai đoạn 3 & 4

Các mục sau giữ ở trạng thái mở (chỉ chừa bảng/khóa ngoại sẵn trong DB ở `02-server-spec.md`, không cản trở GĐ1–GĐ2):
1. **Cơ chế tiêu hao tài nguyên của `3–8` cư dân ở GĐ3:** Dùng chung định mức Trạm 09 hay cộng thêm mức tiêu hao nhẹ theo đầu người + điều kiện tăng giới hạn từ `4` lên `8` dân. `[Chưa quyết định][Giai đoạn 3]`
2. **Khung phân bổ `3–4` cư dân khởi đầu:** Cố định khung vai trò ban đầu hay random có kiểm soát, đảm bảo phần lớn cư dân là người bình thường không mang bí mật tội phạm. `[Chưa quyết định][Giai đoạn 3]`
3. **Ngưỡng kích hoạt Xung đột Nội bộ, Nổi loạn & Hậu quả Lật đổ:** Điều kiện tối thiểu để cư dân đình công/phản kháng, và hậu quả nếu Trạm trưởng bị lật đổ. `[Chưa quyết định][Giai đoạn 3][Giai đoạn 4]`
4. **Điều kiện phát sinh Án mạng/Tội phạm & Mức án giam giữ/trục xuất:** Ngưỡng căng thẳng xã hội tối thiểu để vụ án được phép sinh ra và ảnh hưởng nhân lực khi giam/trục xuất. `[Chưa quyết định][Giai đoạn 4]`
