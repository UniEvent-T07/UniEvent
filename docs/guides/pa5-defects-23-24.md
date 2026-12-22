# DEF-23 và DEF-24 — triển khai bản sửa

## Bổ sung khắc phục đăng nhập demo sau đổi role

Script ban đầu chỉ cấp quyền trên public. SessionService.createSession còn đọc users của schema demo đang active bằng kết nối API chính và SELECT FOR SHARE. Role hạn chế bị thiếu quyền ở điểm nối này, gây lỗi đăng nhập demo sau khi chuyển DATABASE_URL.

Script được bổ sung USAGE trên schema active, SELECT trên ba cột id/status/email_verified_at và UPDATE(id) để PostgreSQL cho phép khóa hàng. Policy chỉ cho đọc các danh tính demo đã provision. Policy UPDATE có WITH CHECK(false), không cho sửa hàng. Giới hạn audit giữ nguyên. DemoService.reset cấp cùng quyền trong transaction tạo schema mới, không dựa vào tên role từ request.

Hotfix quyền đã áp dụng cho schema đang chạy, không reset và không ghi dữ liệu nghiệp vụ. Một câu truy vấn chẩn đoán SELECT FOR SHARE dưới đúng kết nối unievent_api với WHERE false đã hết lỗi quyền, không chọn hàng hoặc tạo phiên. Đây chưa phải xác nhận đăng nhập UI thành công. Log Render hiện trả 503 nên chưa lấy được stack trace. Không chạy suite test hoặc reset để kiểm bản sửa tương lai trong phiên này.

## Phạm vi

Học phụ trách migration, tài khoản DB và triển khai. Minh rà điểm nối My Tickets của F06. Kiệt rà thao tác ghi audit và demo. PR này chưa thay trạng thái hai defect thành Fixed trên E1.

## DEF-23

Ngày 20/12, My Tickets trả 500 trên E1 với tài khoản Microsoft thường. Ngày 21/12, Minh đã ghi nhận danh sách trống trả 200 và Guest trả 401, được lưu trong PR #169. Chưa có log Render chứng minh nguyên nhân gốc. Giả thuyết thiếu migration vẫn là giả thuyết.

`prestart:prod` chạy `prisma migrate deploy` trước `start:prod`. Nếu migration thất bại, npm dừng trước khi khởi động API. Điều này ngăn lần triển khai qua npm phục vụ mã mới trên schema chưa cập nhật. Không đổi MyTicketsService để che lỗi truy vấn hoặc trả danh sách rỗng khi DB lỗi.

Render phải dùng `npm run start:prod --workspace @unievent/api` từ repo root, hoặc `npm run start:prod` từ src/api. Lệnh `node dist/src/main.js` trực tiếp bỏ qua npm hook. Prisma CLI, prisma.config.ts và thư mục migrations phải còn trong release image. Build phải sinh Prisma client từ schema hiện hành. `DIRECT_URL` dùng tài khoản migration đúng database. Không ghi URL kết nối vào log hoặc PR.

## DEF-24

Migration mới bật RLS trên 20 bảng còn thiếu. Hai migration cũ đã bật cho login_attempts và demo_runs, tổng cộng 22 bảng ứng dụng. SQL không định danh schema để demo reset tiếp tục replay vào schema riêng. Không bật FORCE RLS vì Prisma hiện có đường kết nối owner.

Script `src/api/prisma/configure-api-role.sql` cấp quyền cho một login API riêng đã được operator tạo trước. Script từ chối superuser, BYPASSRLS, quyền tạo role/database, chủ bảng hoặc role kế thừa chủ bảng. Role anon/authenticated không được kế thừa role API. Policy cho role API dựa vào RBAC của NestJS. Các role client không được script cấp policy. Những policy có sẵn khác cần được operator rà trước triển khai.

Với role API, audit_logs chỉ có SELECT và INSERT. Script kiểm cả quyền UPDATE trên cột và quyền kế thừa. Nếu còn quyền sửa/xóa/truncate/trigger, cả transaction hoàn tác. Không cấp role API cho anon/authenticated/service_role hoặc dùng khóa client để kết nối Prisma.

Chạy bằng psql, lấy kết nối quản trị qua cấu hình riêng. Tên `unievent_api` bên dưới là ví dụ cho login operator đã tạo.

```powershell
psql -X -v ON_ERROR_STOP=1 -v api_role=unievent_api -f src/api/prisma/configure-api-role.sql
```

Sau khi migrate và cấu hình, DATABASE_URL của API dùng login hạn chế. DIRECT_URL vẫn dành cho migration. Demo reset cần kết nối riêng DEMO_DATABASE_URL có quyền quản lý schema demo, không dùng login ordinary API hạn chế. Archived demo schemas và các bảng mới trong tương lai cần kế hoạch quyền riêng. Không reset lượt demo đang chạy để áp dụng PR này.

## Bằng chứng còn cần khi triển khai

- Đối chiếu SHA API và danh sách migration đã áp dụng, giữ log triển khai không có secrets.
- Rà pg_class của 22 bảng ứng dụng với relrowsecurity=true. Rà policies hiện hữu và quyền role client. Xác minh anon/authenticated không đọc/ghi được dữ liệu ứng dụng qua PostgREST.
- Bằng đúng DATABASE_URL runtime, xác minh audit cho phép SELECT/INSERT và từ chối UPDATE/DELETE/TRUNCATE. Role owner hoặc demo connection không chứng minh giới hạn này.
- Với Microsoft Attendee có vé, My Tickets trả 200. Kiểm Guest 401 và giữ bằng chứng trong #156. Chỉ sau triển khai và bằng chứng phù hợp mới đóng defect.

Phiên sửa này không chạy thêm test hoặc thay đổi E1 theo yêu cầu hiện hành. CI của PR sẽ dùng migration mới cùng các suite sẵn có. Các bước triển khai bên trên chưa được báo là đã hoàn tất.

Tham khảo PostgreSQL về [RLS](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) và [GRANT](https://www.postgresql.org/docs/17/sql-grant.html).
