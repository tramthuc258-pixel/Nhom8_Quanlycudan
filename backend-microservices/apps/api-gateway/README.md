# API Gateway

Nhận yêu cầu Flutter tại `/api/`, định tuyến tới 5 service và ghi audit trước
các thao tác có xác thực. Gateway không sở hữu database. `src/` chứa route
table, proxy, readiness và audit client; kiểm thử Gateway nằm trong `../../test/`.

Chạy bằng `npm run start:api-gateway` trong workspace backend hoặc Compose.
Các tuyến nội bộ bị chặn khỏi client; alias cũ được giữ để tương thích.
