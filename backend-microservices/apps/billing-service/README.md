# Billing Service

Sở hữu loại phí, hóa đơn, chi tiết hóa đơn và thanh toán. `database/` chứa SQL
chính thức; `prisma/` và `prisma.config.ts` sinh client riêng. Phí dịch vụ hoàn
tất được lấy từ Operations; thông tin căn hộ/quyền từ Residence và người dùng
từ Auth. Không có bảng sao chép danh bạ hoặc căn hộ.

`src/controllers/`, `src/dto/`, `src/services/` xử lý API/nghiệp vụ; `src/views/`
chứa trang Return VNPAY. `test/` kiểm tra tài chính, VNPAY và trang Return.
Chạy bằng `npm run start:billing` tại backend; Jest hoặc system acceptance
kiểm tra luồng mà không thực hiện thanh toán thật.

Danh mục phí do Admin quản lý tại `controllers/fee-types.controller.ts`,
`dto/save-fee-type.dto.ts` và `services/fee-types.service.ts`. Dùng bảng
`fee_types` hiện có; ngừng áp dụng giữ nguyên lịch sử. Mã phí không đổi,
cách tính đã dùng trên hóa đơn không đổi. Kế toán lập hóa đơn bằng danh
mục đang áp dụng và dịch vụ đủ điều kiện; Billing chốt tên/giá/số lượng/số
tiền, kiểm tra giá cũ và tính trùng. Xem API và quy tắc tại README backend.
