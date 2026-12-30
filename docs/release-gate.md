# Tài liệu Cổng Kiểm Phát Hành (Release Gate)

Tài liệu này định nghĩa các phép kiểm bắt buộc trước khi đưa ứng dụng **Starter Booking App** lên mạng cho cả công ty sử dụng, nhằm trả lời trực tiếp câu hỏi của chị Linh: *"Dựa vào đâu mà bảo là ổn?"*.

## 1. Nguyên tắc vận hành cổng kiểm

- **Chạy bằng một lệnh duy nhất:** `npm run release-gate`
- **Cô lập hoàn toàn dữ liệu thật:** Cổng kiểm tự tạo thư mục tạm trong `os.tmpdir()` (ví dụ `/tmp/booking-release-gate-*`), tuyệt đối không đọc hay ghi vào `data/bookings.json`. Cuối phiên chạy, cổng kiểm đối chiếu lại tệp dữ liệu thật để xác nhận không bị thay đổi.
- **Quyết định nhị phân rõ ràng:** Nếu **100%** phép kiểm đạt (`4/4` + `ISOLATION`), cổng trả về `PASS` (exit code `0`). Chỉ cần **1** phép kiểm trượt, cổng trả về `BLOCKED` (exit code `1`) và chặn phát hành.

---

## 2. Danh sách các phép kiểm

### GATE-01: Máy chủ không tắt vì dữ liệu hỏng
- **Lý do:** Người dùng hoặc công cụ tích hợp có thể gửi JSON sai cú pháp, sai kiểu dữ liệu (mảng, chuỗi rỗng), chèn khóa nguy hiểm (`__proto__`), hoặc tệp lưu trữ trên ổ đĩa bị hỏng do mất điện đột ngột. Nếu máy chủ văng lỗi chưa bắt (uncaught exception), toàn bộ nhân viên công ty sẽ mất kết nối ngay lập tức.
- **Cách chạy:** Nằm trong `scripts/release-gate.js` (`runGate1MalformedAndCorrupt`):
  1. Ghi sẵn chuỗi JSON hỏng `{corrupt-json-on-disk!!!` vào tệp dữ liệu tạm trước khi bật máy chủ.
  2. Gửi lần lượt `GET /api/bookings`, `POST` chứa JSON cụt đuôi, `POST` chứa mảng `[1, 2, 3]`, và `POST` chứa `__proto__`.
  3. Gửi lại `GET /health` để kiểm tra máy chủ vẫn sống.
- **Thế nào là đạt:**
  - Máy chủ khởi động bình thường, sao lưu tệp hỏng và trả danh sách rỗng `200 OK`.
  - Mọi request sai định dạng đều bị chặn với mã `400 Bad Request`, không làm ô nhiễm `Object.prototype`.
  - `GET /health` sau cùng vẫn trả `200 OK`.

### GATE-02: Dữ liệu quá lớn bị từ chối
- **Lý do:** Kẻ xấu hoặc lỗi copy-paste của người dùng có thể gửi payload hàng chục MB làm tràn RAM (OOM) hoặc treo máy chủ Node.js.
- **Cách chạy:** Nằm trong `scripts/release-gate.js` (`runGate2OversizedPayload`):
  1. Khởi tạo máy chủ với giới hạn `maxBodyBytes = 8192` (8 KB).
  2. Gửi payload `> 12 KB` có kèm `Content-Length`.
  3. Gửi payload `> 12 KB` dạng `Transfer-Encoding: chunked` (không có `Content-Length`).
  4. Gửi một payload hợp lệ kích thước nhỏ ngay sau đó.
- **Thế nào là đạt:**
  - Cả hai request quá cỡ (có `Content-Length` và `chunked`) đều bị từ chối ngay với mã `413 Payload Too Large`.
  - Request hợp lệ kế tiếp vẫn tạo được lịch thành công (`201 Created`).

### GATE-03: Kết quả không phụ thuộc múi giờ máy chủ
- **Lý do:** Máy thử nghiệm ở Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7) nhưng máy chủ cloud thường chạy `UTC` hoặc đặt tại Mỹ (`America/New_York`). Nếu logic dùng giờ cục bộ (`getDate()`, `getHours()`), cùng một cuộc họp sẽ bị tính sai ngày, sai thời lượng hoặc bỏ sót trùng lịch khi chuyển máy chủ.
- **Cách chạy:** `scripts/release-gate.js` (`runGate3TimezoneIndependence`) gọi `scripts/tz-worker.js` trong 3 tiến trình riêng biệt với biến môi trường `TZ=UTC`, `TZ=Asia/Ho_Chi_Minh`, `TZ=America/New_York`:
  1. Đặt lịch xuyên nửa đêm UTC (`2026-06-15T22:00:00-04:00` đến `2026-06-16T06:30:00+07:00`).
  2. Đặt lịch trùng giờ theo múi giờ `+09:00` (`2026-06-16T11:15:00+09:00`).
  3. Đặt lịch thiếu múi giờ (`2026-06-16T04:00:00`).
- **Thế nào là đạt:**
  - Cả 3 tiến trình ở 3 múi giờ trả kết quả giống hệt nhau: `bookingDate === "2026-06-16"`, `durationMinutes === 210`, lịch trùng bị chặn `409 Conflict`, và thời gian thiếu múi giờ bị từ chối `400 Bad Request`.

### GATE-04: Dữ liệu người dùng không bị mất khi hủy hoặc sửa
- **Lý do:** Nhân viên thường xuyên sửa tiêu đề, đổi giờ hoặc hủy lịch họp. Nếu hủy bằng cách xóa hẳn bản ghi (hard delete), sửa một trường mà làm mất các trường khác, hoặc sửa lỗi làm ghi đè hỏng dữ liệu cũ, công ty sẽ mất vết kiểm toán và mất thông tin đặt phòng của người khác.
- **Cách chạy:** Nằm trong `scripts/release-gate.js` (`runGate4NoDataLossOnCancelOrEdit`):
  1. Tạo 2 lịch đặt phòng (`b1`, `b2`) kèm đầy đủ `notes`, `userName`, `userEmail`.
  2. Gửi `PATCH` chỉ sửa `title` của `b1`.
  3. Gửi `PATCH` sai hợp lệ (`endTime < startTime`) lên `b1`.
  4. Hủy `b2` qua `/cancel`.
  5. Gọi `GET /api/bookings` kiểm tra toàn bộ danh sách.
- **Thế nào là đạt:**
  - Sửa `b1` giữ nguyên `notes`, `userEmail`, `createdAt` và không ảnh hưởng `b2`.
  - Sửa lỗi bị từ chối `400`, dữ liệu `b1` trước đó còn nguyên vẹn.
  - Hủy `b2` chuyển `status` thành `"cancelled"`, có `cancelledAt` và **vẫn giữ nguyên** toàn bộ thông tin người dùng; `GET /api/bookings` vẫn còn đủ 2 bản ghi.

---

## 3. Chứng minh cổng bắt được lỗi

Chạy lệnh sau để thử nghiệm một bản sao có lỗi cố tình (xóa mất bản ghi khi hủy):
```bash
npm run demo:catch-bug
```
Cổng kiểm phải dừng lại ở `GATE-04`, in `[FAIL]` và trả về `RELEASE GATE DECISION: BLOCKED` (exit code `1`).