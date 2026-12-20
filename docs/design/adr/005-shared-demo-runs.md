# ADR-005 · Dữ liệu demo dùng chung theo lượt

Trạng thái: đề xuất triển khai cho PA5.3; cần Học và người phụ trách các điểm nối F02–F08 rà trước khi đưa lên E1.

## Bối cảnh

Sáu tài khoản demo đã có đường đăng nhập Supabase trong F01 nhưng bị chặn API nghiệp vụ. Nhóm cần diễn tập trên nhiều thiết bị và khôi phục nhiều lần mà không thay đổi dữ liệu thường, xóa nhật ký hoặc biên nhận.

## Quyết định

- Danh tính Supabase, `demo_slot` và phiên đăng nhập giữ ở schema `public`. Chỉ CLI vận hành được cấp sẵn sáu danh tính; API không cho tự tạo hoặc liên kết theo email. Các tài khoản Microsoft vẫn đi theo luồng hiện có.
- Mỗi lượt có một PostgreSQL schema `unievent_demo_<UUID không dấu gạch>`. Bảng `public.demo_runs` lưu lịch sử và có partial unique index bảo đảm chỉ một lượt đang hoạt động.
- Trong mỗi schema có sáu bản ghi người dùng phục vụ nghiệp vụ, cùng ID danh tính gốc và dữ liệu giả lập. Chúng không chứa Supabase ID, `demo_slot` hay phiên đăng nhập. Chúng nhận quyền theo CLB/đơn vị/sự kiện trong chính schema đó, nên các luật phân quyền F01–F08 vẫn được thực thi.
- Middleware tạo `AsyncLocalStorage` riêng cho từng HTTP request. Sau khi xác thực phiên gốc, guard nạp quyền hiện hành của người dùng trong lượt demo và định tuyến Prisma sang schema đó. Cả truy vấn ORM, transaction và SQL trực tiếp đều dùng cùng schema; `search_path` không có `public` để tránh rơi về dữ liệu thường.
- Các route xác thực, xem trạng thái và reset dùng client gốc rõ ràng. Tài khoản demo bị chặn nghiệp vụ khi `DEMO_ENABLED` chưa bật hoặc không khởi tạo được phạm vi, không tự rơi về client thường. Người thường và khách luôn dùng dữ liệu thường.
- Reset chỉ dành cho quản trị viên demo, cần xác nhận và ID lượt đang xem. Advisory lock tuần tự hóa reset; ID lượt tránh hai thiết bị vô tình tạo hai lượt liên tiếp. Tạo schema, seed, ghi audit và đổi lượt trong cùng transaction. Lỗi hoàn tác toàn bộ.
- Lượt cũ không bị xóa hoặc sửa để giả thành mới. ID sự kiện/vé chứa ID lượt; đơn trả phí có invoice prefix `DEMO-<runId>-`. Endpoint IPN chung định tuyến invoice tới đúng schema, sau đó F06 vẫn tự xác thực IPN. Demo dùng merchant/secret sandbox riêng qua các biến `DEMO_SEPAY_*`; endpoint `/payments/sepay/demo/ipn` giữ cả thông báo thiếu invoice trong phạm vi demo, trong khi khóa demo không được chấp nhận ở endpoint thường. IPN của lượt cũ chỉ xử lý trong schema cũ.
- Các schema mới không cấp quyền trực tiếp cho `PUBLIC`, `anon`, `authenticated`. Chỉ backend truy cập bằng kết nối vận hành; không thêm demo schema vào danh sách schema công khai của Supabase Data API.
- Header web hiển thị nhãn Demo. Các thiết bị kiểm tra lượt mỗi 5 giây và trở về tài khoản khi lượt đổi; request mang ID cũ không tìm được tài nguyên trong schema mới.

## Hệ quả và giới hạn

- Dùng lại code nghiệp vụ thay vì dựng bộ API giả. Tài khoản demo không được quyền quản trị dữ liệu thường chỉ vì có vai trò quản trị trong lượt của mình.
- Demo cần kết nối PostgreSQL direct hoặc session pooler tới **cùng DB** với ứng dụng. Không dùng transaction pooler cho kết nối demo vì SQL trực tiếp cần `search_path` ổn định. Mỗi request demo mở client riêng, tối đa hai kết nối, đóng khi response kết thúc; không dùng môi trường demo để đo NFR.
- Tạo schema cần quyền DDL; server demo đang dùng cùng thông tin vận hành với quyền tạo schema. Không cung cấp kết nối hoặc quyền đó cho trình duyệt. Production cần rà quyền DB và dung lượng trước khi bật.
- Worker hết hạn quét DB thường trong context rỗng rồi chụp lượt demo đang hoạt động để quét trong client/schema riêng. Client được đóng sau mỗi sweep. Nếu reset diễn ra giữa sweep, tác vụ đang chạy hoàn tất ở schema đã chụp (schema đó vẫn được giữ); lượt kế tiếp đọc registry mới. Không quét định kỳ các lượt đã lưu trữ.
- Mỗi reset giữ lại một schema. Không có chức năng dọn lịch sử tự động trong đầu việc này. Học theo dõi dung lượng và quản lý lưu trữ theo chính sách của nhóm.
- Schema mới dựng từ migration nghiệp vụ trong repo và giữ các check constraint/trigger. Migration riêng cho registry không được đưa vào schema nghiệp vụ. Khi thay đổi schema nghiệp vụ, phải thử reset và khởi tạo lượt mới trước khi diễn tập bản mới; lượt cũ giữ cấu trúc lúc tạo.
- Vé được seed là dữ liệu diễn tập, không chứng minh thanh toán hay gửi email thật. Thanh toán qua SePay sandbox vẫn cần merchant, secret và IPN hợp lệ trên host.

## Kiểm tra

`src/api/test/demo.e2e-spec.ts` chạy trên PostgreSQL local riêng: phiên của sáu vai, phân tách catalogue với request đồng thời, quyền reset/Origin/xác nhận, rollback do audit lỗi, reset cạnh tranh, bảo toàn dữ liệu thường, invoice và QR của lượt cũ. Bộ này không được chạy trên E1.
