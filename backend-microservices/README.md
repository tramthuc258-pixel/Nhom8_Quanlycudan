# Backend Homie

Workspace hiện hành gồm `api-gateway`, `auth-service`, `residence-service`,
`operations-service`, `billing-service` và `communication-service`.
Mỗi service có tiến trình và database riêng; cùng dùng một PostgreSQL server
cục bộ với 5 database và 5 tài khoản truy cập riêng. Stack chạy 7 container:
6 ứng dụng và 1 PostgreSQL. Giao tiếp sự kiện dùng HTTP cùng outbox/inbox
bền vững, không cần RabbitMQ hoặc Integration Service.

## Chạy dữ liệu hiện có

```powershell
npm run stack:up
npm run verify:runtime
npm run verify:isolation
```

Lệnh đầu dựng image và mở Gateway tại cổng 7000; `GET /health/ready` kiểm tra
cả 5 service. `npm run stack:down` dừng stack và giữ volume database.
Không dùng `docker compose down -v` để dừng thông thường.

Cấu hình riêng tư nằm trong `.env`, thông tin Firebase nằm trong `secrets/`.
Các tệp này không vào Git hoặc image. SMTP, VNPAY, Firebase và Supabase Storage
không kèm trong bản source nộp. File mẫu mặc định tắt push để kiểm thử không gửi
đến thiết bị thật.
Khi dùng gửi push trên máy khác, cần bật
`PUSH_DELIVERY_ENABLED=true`, `NOTIFICATION_PUSH_ENABLED=true` và cấu hình
Firebase hợp lệ. Thông báo trong ứng dụng vẫn được lưu khi push bị tắt.

## Cài trên môi trường trống

1. Cài Node.js 24 và Docker; sao chép `.env.example` thành `.env`, đặt các giá trị
   bí mật ngẫu nhiên và cấu hình nhà cung cấp cần dùng. Năm biến `*_DB_PASSWORD`
   phải là chuỗi hex ngẫu nhiên khác nhau, tối thiểu 24 ký tự, khác mật khẩu
   quản trị `POSTGRES_PASSWORD`. File mẫu có lệnh sinh từng giá trị.
2. Chạy `npm ci` và `docker compose up -d postgres`.
3. Nếu có bản sao lưu database hiện hành, khôi phục dữ liệu theo bộ sao lưu;
   không chạy lại quá trình chuyển đổi từ bản cũ để khởi động thông thường.
4. Với hệ thống mới không nhập dữ liệu cũ: chạy `npm run schema:init` để tạo
   43 bảng và 7 vai trò. Lệnh không tạo tài khoản quản trị hoặc dữ liệu demo.
5. Chạy `npm run stack:up` sau khi đã nhập/khôi phục dữ liệu và tài khoản hợp lệ.

Để chuyển máy mà giữ dữ liệu đang dùng, khôi phục bản dump của 5 database mới
và cấu hình riêng tư. Image không chứa dữ liệu người dùng hoặc bản backup.
`database/init.sh` tạo role/database trên volume trống. Với volume đã có dữ
liệu, đổi mật khẩu phải cập nhật role PostgreSQL và `.env` tương ứng; không
khởi tạo lại volume. `npm run verify:isolation` chỉ đọc để xác minh quyền và
cấu hình container đang chạy.

Mỗi container ứng dụng chỉ nhận database URL của chính nó và cấu hình nhà
cung cấp cần dùng. Gateway không có database URL. PostgreSQL quản trị không
được truyền vào các container ứng dụng.

## API danh mục phí

`GET /api/invoices/fee-types` trả loại phí đang áp dụng cho Admin, Ban quản lý
và Kế toán. Các tuyến dưới đây chỉ dành cho Admin, quyền được kiểm tra lại
từ Auth chứ không tin vai trò trong JWT do client cung cấp:

- `GET /api/invoices/fee-types/catalog`: toàn bộ danh mục, kể cả phí ngừng áp dụng.
- `POST /api/invoices/fee-types`: tạo mã phí duy nhất, tên, mô tả, cách tính,
  đơn giá nguyên VND và trạng thái áp dụng.
- `PATCH /api/invoices/fee-types/:id`: chỉnh nội dung/giá/trạng thái. Mã phí
  bất biến; cách tính không được đổi sau khi đã có dòng hóa đơn tham chiếu.

Không có API xóa cứng loại phí. Không thêm bảng/cột cho tính năng này.
`hasInvoiceItems` là thông tin tính từ các dòng hóa đơn để khóa cách tính.
Lập hóa đơn mới chỉ nhận khoản từ danh mục đang áp dụng và ID dịch vụ hợp
lệ. Khoản nhập ngoài danh mục bị từ chối; `items: []` hợp lệ nếu có dịch vụ.
Phí trùng trên cùng hóa đơn bị chặn. Backend kiểm tra giá còn đúng với giá
người lập đã xem, tính lại số lượng cố định/diện tích, làm tròn từng khoản
đến đồng và lưu số tiền chốt. Invoice giữ khóa đọc trên các loại phí trong
transaction để không bị sửa/ngừng giữa lúc tạo. Giao dịch VNPAY vẫn có
giới hạn tối thiểu 5.000 VND của luồng hiện hành.

## Phát triển và kiểm thử

```powershell
npm ci
npm run build
npm run typecheck
npm run verify:structure
npm run verify:workspace
npm test
```

`npm test` nạp `.env.test` nếu có, để các bộ kiểm tra PostgreSQL và giao nhận
sự kiện cùng dùng database thử. Không điền URL database nghiệp vụ vào tệp này.

Build tự xóa `dist/` và metadata biên dịch tăng dần, sinh Prisma client, kiểm
tra import/ranh giới service rồi đối chiếu file JavaScript đầu ra. Nó giữ
nguyên source, database, backup và `migration-evidence/`. Có thể chỉ dọn đầu
ra bằng `npm run clean:build`.

Mỗi service có `npm run start:auth`, `start:residence`, `start:operations`,
`start:billing`, `start:communication`; Gateway dùng `start:api-gateway`.
Các lệnh này đọc `.env`, đặt tên ứng dụng và kết nối database localhost tương ứng.
Dừng container ứng dụng trước khi chạy dev cùng cổng; có thể giữ PostgreSQL.

Kiểm thử tích hợp cần `.env.test` riêng, có thể sao chép từ `.env.test.example`.
Các URL `AUTH_TEST_DATABASE_URL`,
`RESIDENCE_TEST_DATABASE_URL`, `OPERATIONS_TEST_DATABASE_URL`,
`BILLING_TEST_DATABASE_URL`, `COMMUNICATION_TEST_DATABASE_URL` phải trỏ vào
`homie_compact_test`. Test tạo schema ngẫu nhiên rồi dọn schema của chính nó.
Không trỏ test vào database nghiệp vụ. Chạy đầy đủ:

```powershell
node --env-file=.env.test --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand
npm run test:auth
npm run test:residence
npm run test:communication
```

Các luồng email, FCM, upload và VNPAY trong test dùng mock; không thực hiện
thanh toán, gửi thư hoặc push thật. Khi `.env.test` thiếu, một số test database
được bỏ qua; kết quả Jest đơn lẻ không thay thế toàn bộ kiểm thử tích hợp.

## Nghiệm thu xuyên suốt và nhà cung cấp thật

```powershell
npm run test:system
npm run test:system:flutter
npm run verify:providers
```

Hai lệnh system dùng PostgreSQL tạm trong RAM, tạo đủ 5 database/43 bảng với
dữ liệu giả và chạy 6 tiến trình từ bản build hiện tại. Chúng kiểm tra đăng
nhập 7 vai trò, phạm vi căn hộ, quyền ghi, quy trình bảo trì, phát hành hóa
đơn, outbox đến Communication, audit, refresh và logout. Không đọc `.env` của
stack chính, không gọi provider thật và tự dọn tiến trình/database sau khi
kết thúc. Chạy `npm run build` trước; Docker cần có image `postgres:17-alpine`.
Phần nghiệm thu mở rộng còn kiểm tra hộ gia đình, lưu trú, an ninh, đặt tiện
ích, dịch vụ và chặn tính phí trùng, bản tin, liên hệ công khai và hợp đồng
thuê. Có kiểm tra quan hệ cư trú tương lai/hết hạn và ngày đầu/ngày cuối theo
lịch Việt Nam.

Lệnh Flutter còn chạy widget đăng nhập/trang chính cho 7 vai trò và điều
hướng hóa đơn cư dân/kế toán và chọn căn hộ khi có nhiều căn với Gateway thật
trong môi trường thử. Nó đọc
Flutter SDK từ `FLUTTER_ROOT` hoặc `.dart_tool/package_config.json`; yêu cầu
đã chạy `flutter pub get`. Không dùng Chrome và không thay thế việc xác nhận
push hiển thị trên điện thoại. Fixture tạm có mật khẩu thử được xóa sau test.

`verify:providers` đọc cấu hình riêng tư trên máy: xác thực SMTP, kiểm tra
bucket Storage, xác thực Firebase/FCM ở chế độ dry-run và tải trang VNPAY
Sandbox bằng cookie phiên. Lệnh mặc định không gửi email/push, không upload
và không thanh toán. Các thao tác thật phải chỉ định rõ:

Kiểm tra Storage với `--upload` gửi PNG thử qua Gateway đang chạy bằng
tài khoản Admin hoạt động, xác minh signed download rồi dọn đúng tệp thử.
Backend cần sẵn sàng; phép thử này kiểm tra cả multipart và cấu hình Docker.

```powershell
npm run verify:providers -- --only=storage --upload
npm run verify:providers -- --only=smtp --email=<email-nhan-thu>
npm run verify:providers -- --only=firebase --push-email=<email-tai-khoan-nhan>
# Nếu tài khoản có nhiều Android, chỉ định đúng installation UUID thuộc tài khoản đó:
npm run verify:providers -- --only=firebase --push-email=<email-tai-khoan-nhan> --push-device=<device-id>
```

Upload chỉ dùng PNG 1 pixel do công cụ tạo, kiểm tra signed download rồi xóa
đúng tệp thử. Push yêu cầu tài khoản có đúng một thiết bị Android đang đăng
ký, hoặc chỉ định `--push-device` thuộc chính tài khoản đó; chỉ gửi một thông
báo thử trực tiếp tới thiết bị đã chọn. Probe không thay đổi trạng thái worker.
Chỉ chạy lệnh gửi khi đã xác định người/thiết
bị nhận. SMTP/FCM chấp nhận yêu cầu chưa chứng minh thư/thông báo đã hiển thị;
cần người nhận xác nhận. Kết quả không chứa email/token/khóa bí mật, nằm trong
`migration-evidence/provider-acceptance.json`.

VNPAY cục bộ hiện quay về `http://localhost:7000/api/payments/vnpay/return`
trên cùng máy. Trang kết quả có nút mở Android và nút về Homie Web theo
`HOMIE_WEB_URL` (Compose mặc định `http://localhost:7357/`). Chạy Flutter web
với `flutter run -d chrome --web-port=7357`; khi đổi nơi chạy web, cập nhật URL
này rồi khởi động lại Billing. URL do máy chủ cấu hình, không lấy từ callback.
Homie nhận mã hóa đơn, yêu cầu đăng nhập và tải trạng thái qua API có kiểm
tra quyền; tham số trên URL không xác nhận thanh toán.
Client mới gửi `returnPlatform` là `WEB` hoặc `ANDROID`; Billing chọn URL
cấu hình sẵn tương ứng. Compose mặc định callback Android emulator là
`http://10.0.2.2:7000/api/payments/vnpay/return` qua `VNPAY_ANDROID_RETURN_URL`.
Trên điện thoại thật, đặt cả `VNPAY_RETURN_URL` và `VNPAY_ANDROID_RETURN_URL`
thành URL Gateway thiết bị truy cập được; không dùng lại hostname ngrok đã hết phiên.
Sau khi cập nhật client, Stop rồi Run lại Flutter để dùng mã mới; APK cài
cũ có thể tiếp tục gửi yêu cầu không có `returnPlatform` và nhận callback web.
Nếu Chrome trong emulator báo localhost refused sau khi trả kết quả, chỉ
đổi hostname `localhost` thành `10.0.2.2` trên chính URL đó, giữ nguyên đường
dẫn và toàn bộ tham số để backend xác minh kết quả. Kiểm tra trạng thái hóa
đơn trước khi tạo giao dịch mới. Không tự sửa chữ ký hoặc đánh dấu PAID bằng SQL.
Cấu hình sandbox cho phép
xử lý Return có chữ ký khi không có IPN công khai; mã chỉ bật cơ chế này cho
host sandbox. Triển khai merchant thật cần IPN HTTPS hoạt động và không dùng
Return làm căn cứ xác nhận thanh toán. Probe chỉ tải trang chọn thanh toán,
không nhập thẻ, gửi thanh toán hay ghi dữ liệu tài chính đang dùng.

## Chuyển đổi từ bản 17 ứng dụng

`database/ownership.json` ánh xạ 35 bảng chuẩn sang 5 service. `legacy-ownership.json`
là snapshot đối chiếu nguồn, không phải phụ thuộc runtime. Công cụ dưới đây
chỉ đọc nguồn cũ và chỉ ghi vào các database `homie_core_*` mới:

```powershell
npm run migrate:plan
npm run migrate:backup
npm run test:migration
npm run migrate:apply -- --backup-dir migration-evidence/<backup-directory>
npm run migrate:verify
```

Đây là công cụ chuyển đổi một lần, không cần chạy để mở bài hiện hành.
Mã nguồn, cấu hình và bản dump của hệ thống cũ được giữ ở bản sao lưu cục bộ
bên ngoài thư mục nộp. Backup/apply yêu cầu các writer Homie dừng,
14 bản dump đã xác minh và source không thay đổi; target ban đầu phải trống.
Lệnh apply giữ transaction riêng của từng database và ghi journal để tiếp tục
nếu commit nhiều database bị gián đoạn. Không có distributed transaction.

Dữ liệu đã nhập không được xóa để chạy lại migration. `--resume-dir` chỉ tiếp tục
một journal khớp backup, source và checksum target đã chuẩn bị. Bằng chứng nằm
trong `migration-evidence/`, được Git và Docker bỏ qua.

Runtime hiện tại không cần các container/database cũ. Muốn rollback sau khi đã
có nghiệp vụ ghi ở hệ thống mới, phải đối chiếu hoặc chuyển các thay đổi đó;
không khởi động bản cũ và giả định dữ liệu vẫn đồng nhất.

## Danh mục schema

`npm run schema:catalog` chỉ đọc metadata rồi xuất
`migration-evidence/database-catalog.json`; không xuất các bản ghi người dùng.
Tệp kết quả cục bộ được Git và Docker bỏ qua.
