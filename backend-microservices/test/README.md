# Kiểm thử backend Homie

Thư mục này chứa kiểm thử dùng chung giữa service và kiểm thử toàn hệ thống.
Kiểm thử riêng từng service nằm trong `apps/<service>/test/`, không đặt trong
`src/`. Các baseline JSON giữ hợp đồng API/DTO cũ để phát hiện thay đổi gây lỗi
Flutter; chúng là dữ liệu kiểm thử đang dùng.

- `*.spec.ts`: Jest kiểm tra Gateway, giao sự kiện, hợp đồng API và ngày nghiệp vụ.
- `system/system.acceptance.mjs`: dựng PostgreSQL tạm và 6 tiến trình thật;
  `feature-flows.mjs` là các kịch bản nghiệp vụ của runner này.
- `migration/compact-migration.mjs`: kiểm tra bảo toàn dữ liệu khi chuyển đổi,
  cần nguồn cũ theo hướng dẫn migration. Không thuộc runtime hằng ngày.

Chạy trong `backend-microservices/` bằng các lệnh `npm test`, `test:system`,
`test:system:flutter` hoặc `test:migration`. Lệnh system tự tạo database tạm,
không cần `.env.test`. Các suite PostgreSQL riêng dùng `.env.test` theo mẫu
`.env.test.example`; tài khoản test cần sở hữu database test và quyền tạo schema.
Fixture và log cục bộ nằm trong `migration-evidence/` ngoài Git/image.

`npm run test:vnpay:sandbox` mở chế độ kiểm tra nhà cung cấp thật: dựng 5
database tạm, Gateway cổng 7358, tài khoản cư dân tổng hợp và hóa đơn 5.000
đồng. Chỉ đọc khóa VNPAY Sandbox từ `.env` và truyền vào tiến trình Billing
thử. Các provider email/push vẫn tắt; không ghi database đang dùng.
Runner xuất đường dẫn `vnpay-checkout.json` riêng tư, chờ kiểm tra trong
trình duyệt tối đa 20 phút. Web thử cần build với
`--dart-define=API_BASE_URL=http://localhost:7358/api` và chạy cổng 7359.
Sau khi thấy hóa đơn đã thanh toán trên web, tạo file `finish-vnpay` trong
cùng thư mục checkout; runner đối chiếu trạng thái PAID và đúng một giao dịch
CONFIRMED rồi tự dọn container tạm. Chỉ dùng thẻ test VNPAY công bố.
