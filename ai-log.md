# Nhật ký làm việc với AI (AI Log)

- **Bài tập:** S13 Bài 15 — Cổng kiểm trước khi đưa web lên mạng
- **Công cụ AI sử dụng:** Coding Agent (Antigravity)

## 1. Tóm tắt các lượt trao đổi chính

| Lượt | Yêu cầu giao cho AI | Kết quả AI tạo ra | Kiểm chứng & chỉnh sửa của tôi |
| :--- | :--- | :--- | :--- |
| **1** | Cùng thiết kế 4 phép kiểm và viết tài liệu `docs/release-gate.md`. | Đề xuất 4 gate (`GATE-01` đến `GATE-04`), nêu lý do, cách chạy bằng 1 lệnh và tiêu chí đạt. | Yêu cầu bổ sung thêm kiểm tra cô lập dữ liệu (`ISOLATION`) để chắc chắn cổng kiểm không đụng `data/bookings.json`. |
| **2** | Viết script `scripts/release-gate.js` và chạy thử trên bản starter ban đầu. | Viết runner tự tạo thư mục tạm và chạy thử. Lần đầu chạy cả 4 gate đều trượt như dự đoán. | Xác nhận log trượt hợp lý và lưu kết quả vào `evidence/01-initial-gate-run.txt`. |
| **3** | Sửa từng lỗi trượt theo đúng thứ tự: dữ liệu hỏng → payload quá lớn → múi giờ → mất dữ liệu khi hủy/sửa (mỗi lỗi 1 commit). | Cập nhật `src/validation.js`, `src/app.js`, `src/store.js`, bổ sung `scripts/tz-worker.js` chạy dưới 3 biến `TZ`. | Yêu cầu thêm kiểm tra `chunked` payload (không chỉ dựa vào `Content-Length`) ở `GATE-02` và kiểm tra cả ngày xuyên nửa đêm UTC ở `GATE-03`. |
| **4** | Cố tình làm hỏng phần hủy lịch trên nhánh nháp / sandbox để chứng minh cổng bắt được lỗi. | Viết `scripts/simulate-regression.js` tạo bản sao tạm, cấy lỗi xóa bản ghi và chạy `release-gate.js`. | Chạy xác nhận cổng báo `BLOCKED` với exit code `1` và lưu log vào `evidence/03-regression-caught.txt`. |

## 2. Tự đánh giá độ tin cậy

- Toàn bộ các bài kiểm tra chạy trên máy chủ HTTP thật (qua `127.0.0.1` cổng ngẫu nhiên) và tiến trình con đổi biến `TZ` thật, không mock giả kết quả.
- Đã đối chiếu rủi ro còn lại (thiếu đăng nhập, thiếu HTTPS) để đưa ra quyết định phát hành trung thực cho chị Linh thay vì chỉ báo "ổn hết".