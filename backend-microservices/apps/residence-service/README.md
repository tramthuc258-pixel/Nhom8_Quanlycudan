# Residence Service

Sở hữu cư trú, tòa nhà, căn hộ, thành viên hộ gia đình, xác minh cư trú, phân
công tòa nhà, tin thuê/mua, liên hệ, hồ sơ và hợp đồng. `database/` chứa SQL
chính thức; `prisma/` và `prisma.config.ts` sinh client vào `src/generated/`.

`src/` chia theo nghiệp vụ: `apartments/`, `residents/`, `housing/`, `staff/`.
`people/` tra cứu tài khoản từ Auth; `internal/` cung cấp API dữ liệu/quyền.
`database/` bên trong src là code kết nối/giao dịch, khác SQL ở cấp service.
`test/residence.integration.mjs` dùng schema test riêng và mock dịch vụ ngoài.
Chạy bằng `npm run start:residence` hoặc `npm run test:residence` tại backend.
