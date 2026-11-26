# Operations Service

Sở hữu bảo trì, dịch vụ cư dân, tiện ích, an ninh và lưu trú. `database/` chứa
SQL chính thức; `prisma/` và `prisma.config.ts` phục vụ sinh client. Các module
nghiệp vụ cùng tiến trình và database, giao tiếp Residence/Auth bằng API.

`src/controllers/`, `src/dto/`, `src/services/` chứa nghiệp vụ vận hành;
`src/maintenance/` gom module bảo trì và lịch sử xử lý. `src/database/` chứa
kết nối và khóa giao dịch. `test/` chứa kiểm thử PostgreSQL/HTTP của service.
Chạy bằng `npm run start:operations` tại workspace backend; kiểm thử qua Jest
hoặc `npm run test:system` để kiểm tra giao tiếp đầy đủ giữa các service.
