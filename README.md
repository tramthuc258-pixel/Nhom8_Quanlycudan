# Homie

Homie là ứng dụng quản lý chung cư dùng **Flutter và NestJS**, được tổ chức
thành **5 service nghiệp vụ và 1 API Gateway**. Backend đang dùng nằm trong
`backend-microservices/`.

| Service | Chức năng | Bảng nghiệp vụ | Bảng kỹ thuật |
| --- | --- | ---: | ---: |
| Auth | Tài khoản, OTP, phiên đăng nhập, tài khoản nhân viên | 6 | 2 |
| Residence | Tòa nhà, căn hộ, cư trú, phân công, nhà ở | 10 | 2 |
| Operations | Bảo trì, dịch vụ, tiện ích, an ninh, tạm trú | 10 | 1 |
| Billing | Loại phí, hóa đơn, chi tiết và thanh toán | 4 | 1 |
| Communication | Bản tin, thông báo, thiết bị, audit, upload | 5 | 2 |
| **Tổng** | Gateway không cần database | **35** | **8** |

43 bảng là tổng cộng qua 5 database, không phải số bảng của mỗi service.
Các service không lưu bản sao bảng tài khoản, căn hộ hay phân công của nhau.
Dữ liệu cần thiết được lấy qua API nội bộ. Giá, tên và số lượng đã chốt trên
hóa đơn vẫn được giữ làm lịch sử nghiệp vụ.

## Chuẩn bị sau khi giải nén

Trong thư mục gốc, chạy `flutter pub get`. Trong `backend-microservices/`,
chạy `npm ci` để cài lại thư viện và sao chép `.env.example` thành `.env`.
Điền các mật khẩu/khóa cục bộ theo hướng dẫn backend trước khi mở Docker stack.
Các thư mục cache, bản build và cấu hình bí mật không nằm trong bản nộp.

Database lưu trong Docker volume, không nằm trong thư mục source. Trên máy
mới, làm theo mục **Cài trên môi trường trống** trong README backend để
khởi tạo schema rồi nhập dữ liệu đã chuẩn bị. `schema:init` chỉ tạo bảng và
7 vai trò, chưa tạo tài khoản hay dữ liệu demo. Để giữ dữ liệu trên máy đang
làm, không xóa volume và dùng lại cấu hình kết nối đã sao lưu riêng.

## Chạy khi đã có cấu hình và database

Mở Docker Desktop, chạy trong `backend-microservices/`:

```powershell
npm run stack:up
npm run verify:runtime
npm run verify:isolation
```

Gateway dùng `http://localhost:7000`; kiểm tra `GET /health/ready`.
Trong thư mục gốc, dùng cấu hình chạy Flutter trong VS Code hoặc:

```powershell
flutter pub get
flutter run
```

Để chạy web, dùng cấu hình **Homie Web — Chrome** trong VS Code hoặc
`flutter run -d chrome --web-port=7357`. Cổng cố định này khớp nút quay lại
Homie Web sau thanh toán. Nếu đổi cổng, cập nhật `HOMIE_WEB_URL` trong cấu
hình backend rồi chạy lại stack.

Web và desktop dùng `http://localhost:7000/api`; Android emulator dùng
`http://10.0.2.2:7000/api`. Flutter gọi các tuyến `/api/...` qua một Gateway.
Đổi địa chỉ bằng `--dart-define=API_BASE_URL=...`; `GATEWAY_BASE_URL` là cấu
hình dự phòng. Không còn cần các cờ bật Microservices theo từng chức năng.
Gateway vẫn giữ alias `/api/micro/...` để tương thích. Backend chạy cục bộ;
public hosting và tên miền chưa nằm trong cấu hình này.

## Quản lý phí và lập hóa đơn

Danh mục phí định kỳ hiện dùng gồm **Phí quản lý, Tiền nước và Phí gửi xe**.
Tiền điện và Phí Internet ngừng áp dụng cho hóa đơn mới; các dòng đã chốt
trên hóa đơn cũ được giữ nguyên để bảo toàn lịch sử.

- Admin mở **Hóa đơn & công nợ → Danh mục phí** (biểu tượng bảng giá trên
  thanh công cụ) để thêm loại phí, sửa đơn giá hoặc bật/ngừng áp dụng.
- Kế toán chọn **Tạo hóa đơn**, căn hộ và kỳ thu, rồi chọn những khoản thực
  sự phát sinh. Phí theo diện tích lấy diện tích căn hộ; phí cố định tính
  một lần/kỳ; phí theo số lượng cho phép nhập lượng tiêu thụ hoặc số xe đã
  xác nhận. Đơn giá lấy từ danh mục Admin, không nhập lại trong hóa đơn.
- Có thể chọn các dịch vụ đã hoàn tất và chưa tính tiền, kể cả hóa đơn chỉ
  có dịch vụ. Phí gửi xe không tự được thêm khi mở form. Sau khi kiểm tra
  tổng tiền, kế toán lưu nháp hoặc phát hành để cư dân thanh toán.
- Hóa đơn cũ giữ tên khoản thu, số lượng, đơn giá và số tiền đã chốt. Ngừng
  một loại phí không xóa lịch sử. Nếu giá đổi trong lúc đang lập hóa đơn,
  backend yêu cầu tải lại danh mục và kiểm tra tổng tiền.

Ban quản lý được theo dõi trong phạm vi phụ trách. Bảy vai trò và các
nghiệp vụ vận hành cũ được giữ; danh mục dùng bảng `fee_types` hiện có.

Chi tiết lệnh backend và khôi phục dữ liệu nằm trong
[hướng dẫn backend](backend-microservices/README.md).

## Các vai trò

`ADMIN`, `MANAGEMENT`, `ACCOUNTANT`, `RECEPTIONIST`, `SECURITY`, `TECHNICIAN`
và `RESIDENT`. Backend kiểm tra tài khoản, vai trò và phạm vi căn hộ/tòa nhà
hiện hành; vai trò do client tự gửi không cấp thêm quyền.

Firebase phục vụ thông báo đẩy. Supabase được sử dụng làm object storage;
database nghiệp vụ mới nằm trong các database PostgreSQL của từng service.
Google login không được bật, đúng phạm vi ứng dụng cũ.
