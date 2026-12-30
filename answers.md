# Báo cáo Thực hiện Cổng Kiểm Phát Hành (Bài 15)

## 1. Kết quả chạy cổng kiểm lần đầu & quá trình sửa từng lỗi

Trên phiên bản `starter-booking-app` ban đầu (trước khi gia cố), cổng kiểm phát hiện **4/4 phép kiểm bị trượt**. Mỗi phép kiểm trượt đã được giao sửa riêng lẻ, mỗi lỗi một commit rõ ràng:

| Mã kiểm | Tên phép kiểm | Kết quả lần đầu | Nguyên nhân trượt ở bản đầu | Commit sửa | Kết quả sau sửa |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GATE-01** | Máy chủ không tắt vì dữ liệu hỏng | **TRƯỢT** | `JSON.parse` không bọc `try/catch` khi đọc thân request và khi đọc tệp lưu trữ trên đĩa; nhận mảng/null gây `TypeError`. | `fix(gate-01): handle malformed json, wrong types, and corrupt storage` | **ĐẠT** |
| **GATE-02** | Dữ liệu quá lớn bị từ chối | **TRƯỢT** | Không kiểm tra `Content-Length` và không đếm byte theo từng chunk khi đọc stream, cho phép payload lớn đi thẳng vào bộ nhớ. | `fix(gate-02): enforce maxBodyBytes limit with 413 response` | **ĐẠT** |
| **GATE-03** | Không phụ thuộc múi giờ máy chủ | **TRƯỢT** | Dùng `new Date().getDate()` theo giờ cục bộ để suy ra `bookingDate`, và chấp nhận chuỗi ngày không có múi giờ dẫn đến lệch kết quả giữa `UTC` và `Asia/Ho_Chi_Minh`. | `fix(gate-03): require explicit timezone and normalize dates in UTC` | **ĐẠT** |
| **GATE-04** | Không mất dữ liệu khi hủy hoặc sửa | **TRƯỢT** | Hủy lịch xóa thẳng phần tử khỏi mảng; sửa bằng `PUT` ghi đè mất các trường không gửi lại (như `notes`). | `fix(gate-04): soft-cancel bookings and preserve fields on partial edit` | **ĐẠT** |

---

## 2. Thử nghiệm cố tình làm hỏng trên nhánh nháp

Để chứng minh cổng kiểm thực sự có tác dụng chặn lỗi chứ không phải chỉ in `PASS` giả tạo:

| Hạng mục | Chi tiết thực hiện |
| :--- | :--- |
| **Nhánh nháp / Môi trường thử** | Nhánh `draft/test-gate-catch` (và tái lập tự động qua `npm run demo:catch-bug` trong `scripts/simulate-regression.js`) |
| **Lỗi cố tình cấy vào** | Thay dòng giữ bản ghi hủy mềm (`db.bookings[index] = cancelled;`) thành xóa bản ghi (`db.bookings.splice(index, 1);`) trong `src/store.js`. |
| **Kết quả chạy `npm run release-gate`** | `[FAIL] GATE-04: User data is preserved across edits, failed edits, and cancellations` — `Expected values to be strictly deep-equal: 1 !== 2`. |
| **Quyết định của cổng** | `RELEASE GATE DECISION: BLOCKED (3/4 checks passed)`, trả về exit code `1`. |
| **Bằng chứng lưu trữ** | Xem tệp `evidence/03-regression-caught.txt`. |

---

## 3. Rủi ro còn lại & Quyết định phát hành

Dù đã vượt qua 4/4 phép kiểm của cổng, hệ thống vẫn còn các rủi ro nghiệp vụ và vận hành sau:

| STT | Rủi ro còn lại | Mức độ | Biện pháp giảm thiểu tạm thời / Lộ trình |
| :--- | :--- | :--- | :--- |
| 1 | **Chưa có đăng nhập / phân quyền (Authentication & Authorization)** | **Cao** | Bất kỳ ai truy cập được URL đều có thể xem, sửa hoặc hủy lịch của người khác. Cần bổ sung SSO công ty hoặc Basic Auth qua Reverse Proxy. |
| 2 | **Chưa có HTTPS (TLS) tích hợp sẵn** | **Trung bình** | Máy chủ chỉ chạy HTTP thuần; nếu mở ra Internet sẽ lộ nội dung cuộc họp và email nhân viên. Cần đặt sau Nginx/Caddy có chứng chỉ TLS. |
| 3 | **Chưa có giới hạn tốc độ (Rate Limiting)** | **Trung bình** | Người dùng hoặc script có thể gửi hàng nghìn request hợp lệ kích thước nhỏ liên tục gây đầy tệp JSON. |
| 4 | **Lưu trữ tệp JSON đơn nút** | **Thấp (nội bộ)** | Phù hợp quy mô công ty vừa và nhỏ; nếu lưu lượng tăng cao cần chuyển sang SQLite hoặc PostgreSQL. |

### Quyết định gửi chị Linh:
- **KHÔNG CHO LÊN INTERNET CÔNG KHAI (NO-GO cho Public Web)** vì chưa có đăng nhập/phân quyền (Rủi ro #1) và chưa có HTTPS (Rủi ro #2).
- **CHO LÊN MẠNG NỘI BỘ CÓ ĐIỀU KIỆN (CONDITIONAL GO cho Intranet/VPN công ty):** Chỉ đưa cho nhân viên dùng trong mạng nội bộ/VPN công ty (nơi đã xác định danh tính mạng) sau khi bật HTTPS qua reverse proxy, đồng thời lập kế hoạch bổ sung đăng nhập ở phiên bản kế tiếp.