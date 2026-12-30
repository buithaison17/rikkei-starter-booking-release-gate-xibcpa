# Starter Booking App & Release Gate

Ứng dụng đặt phòng họp nội bộ (`starter-booking-app`) kèm **Cổng kiểm trước khi đưa web lên mạng (Release Gate)** để trả lời câu hỏi của chị Linh: *"Dựa vào đâu mà bảo là ổn?"*.

## Cấu trúc thư mục

- `src/`: Mã nguồn backend Node.js thuần (không phụ thuộc thư viện ngoài).
  - `validation.js`: Kiểm tra dữ liệu đầu vào, chống prototype pollution, chuẩn hóa múi giờ UTC ISO-8601.
  - `store.js`: Lưu trữ JSON an toàn với khóa tuần tự (mutex), ghi nguyên tử (atomic write), phục hồi tệp hỏng, hủy mềm không làm mất dữ liệu.
  - `app.js`: HTTP router, giới hạn kích thước payload (`413 Payload Too Large`), xử lý lỗi không làm sập máy chủ.
  - `server.js`: Điểm khởi chạy máy chủ web.
- `public/`: Giao diện web đặt phòng (`index.html`, `styles.css`, `app.js`).
- `scripts/`:
  - `release-gate.js`: Chạy toàn bộ cổng kiểm bằng 1 lệnh duy nhất trên thư mục tạm, không đụng dữ liệu thật.
  - `tz-worker.js`: Worker kiểm thử độc lập múi giờ (`UTC`, `Asia/Ho_Chi_Minh`, `America/New_York`).
  - `simulate-regression.js`: Giả lập lỗi cố tình trên bản nháp để chứng minh cổng kiểm bắt được lỗi.
- `tests/app.test.js`: Bộ unit & integration test bằng `node:test`.
- `docs/release-gate.md`: Tài liệu thiết kế cổng kiểm (lý do, cách chạy, tiêu chí đạt).
- `answers.md`: Bảng kết quả chạy lần đầu, nhật ký sửa lỗi, thử nghiệm làm hỏng trên nhánh nháp, rủi ro còn lại và quyết định phát hành.
- `ai-log.md`: Nhật ký phối hợp với AI.
- `evidence/`: Kết quả chạy lệnh thực tế.

## Cách chạy

Yêu cầu: Node.js `>= 18.0.0`. Không cần cài đặt thêm `node_modules`.

1. **Chạy cổng kiểm phát hành (1 lệnh, không đụng dữ liệu thật):**
   ```bash
   npm run release-gate
   ```

2. **Chạy bộ test ứng dụng:**
   ```bash
   npm test
   ```

3. **Chạy demo chứng minh cổng bắt được lỗi cố tình:**
   ```bash
   npm run demo:catch-bug
   ```

4. **Khởi chạy web để dùng thử:**
   ```bash
   npm start
   ```
   Mở trình duyệt tại `http://localhost:3000`.