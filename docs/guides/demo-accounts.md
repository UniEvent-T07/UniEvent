# Bộ tài khoản demo và khôi phục dữ liệu

Phạm vi PA5.3 dùng chung, Học vận hành. Xem [ADR-005](../design/adr/005-shared-demo-runs.md) và [kế hoạch nhóm](../management/PA4-phan-cong.md). Không reset/seed toàn DB E1.

## Sáu tài khoản

| Slot | Email | Quyền trong dữ liệu demo |
| --- | --- | --- |
| 1 | `admin@demo.unievent.example` | Quản trị viên và người tham dự |
| 2 | `organiser@demo.unievent.example` | Người tổ chức CLB demo và người tham dự |
| 3 | `approver@demo.unievent.example` | Người duyệt đơn vị demo và người tham dự |
| 4 | `attendee-1@demo.unievent.example` | Người tham dự |
| 5 | `attendee-2@demo.unievent.example` | Người tham dự |
| 6 | `checker@demo.unievent.example` | Soát hai sự kiện demo đã công bố và người tham dự |

Mật khẩu riêng được tạo ngẫu nhiên, không có mật khẩu mặc định trong repo. Học bàn giao qua kênh riêng. Đây là tài khoản Supabase email/password cấp sẵn, không phải tài khoản Microsoft giả.

## Chuẩn bị và triển khai

1. Hoàn tất kiểm thử, review điểm nối và triển khai cùng phiên bản web/API theo quy trình nhóm. Chưa bật `DEMO_ENABLED` trong lúc API vẫn là bản chưa có cách ly.
2. Áp dụng migration mới nhất bằng `prisma migrate deploy` và sinh Prisma client trong build. Migration mới là `20261220090000_f01_demo_runs`.
3. Render: đặt `DEMO_ENABLED=true`. `DEMO_DATABASE_URL` phải là kết nối direct/session pooler của **cùng dự án và DB** với `DATABASE_URL`. Nếu bỏ trống, dùng `DIRECT_URL`, rồi mới tới `DATABASE_URL`. Kết nối này cần tạo schema và các bảng trong schema mới. Không dùng cổng 6543 hoặc URL có `pgbouncer`. Giữ dev login tắt trên E1.
4. Với thanh toán demo, dùng merchant sandbox và secret riêng qua `DEMO_SEPAY_MERCHANT_ID`, `DEMO_SEPAY_SECRET_KEY`, `DEMO_SEPAY_IPN_MODE=live` và tùy chọn `DEMO_SEPAY_IPN_SECRET_KEY`. URL checkout demo chỉ chấp nhận `https://pay-sandbox.sepay.vn/v1/checkout/init`. Trỏ IPN của merchant demo tới `https://<render-host>/api/payments/sepay/demo/ipn`. Không dùng chung secret với merchant thường. Khi chưa có cấu hình này, vẫn dùng được vé miễn phí; không mô phỏng thanh toán như sandbox thật.
5. Tạo sáu danh tính từ máy vận hành bằng CLI dưới đây. CLI cần `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` và kết nối demo/direct trong môi trường riêng của người vận hành. Không thêm service-role key vào Next.js, biến `NEXT_PUBLIC_*`, Git hay video; Render runtime không cần key này.
6. `SUPABASE_PUBLISHABLE_KEY` và cấu hình đăng nhập trên Render vẫn dùng F01 hiện có. Sau khi provision, đăng nhập thực tế bằng một tài khoản để kiểm tra Supabase xác nhận email và phiên UniEvent.

Chạy ở repo bằng PowerShell, sau khi nạp các biến vận hành từ nơi lưu bí mật riêng. File đầu ra phải nằm ngoài repository; thư mục cha phải tồn tại và chỉ chia sẻ cho nhóm được phép dùng demo.

```powershell
$CredentialFile = Join-Path $env:USERPROFILE 'UniEvent-demo-credentials.private.json'
npm run demo:provision --workspace @unievent/api -- --apply --credentials $CredentialFile
```

Nếu E1 đã có sáu danh tính demo, Học đối chiếu slot 1 quản trị, 2 tổ chức, 3 duyệt, 4–5 tham dự, 6 soát vé. Dùng `--adopt-existing` để giữ email/ID; chỉ thêm `--rotate-passwords` khi đã được cho phép đặt mật khẩu mới. File riêng có email thật của bộ demo đang dùng, có thể khác các địa chỉ mặc định ở bảng trên.

```powershell
npm run demo:provision --workspace @unievent/api -- --apply --adopt-existing --rotate-passwords --credentials $CredentialFile
```

Lệnh lưu mật khẩu trước khi gọi Supabase để có thể tiếp tục khi bị ngắt. Mỗi slot gắn đúng Supabase ID, không tự liên kết hoặc chiếm tài khoản đã tồn tại. Chạy lại với **cùng file** để tiếp tục; không ghi đè mật khẩu của danh tính cũ. Nếu email đã tồn tại nhưng file không có Supabase ID, dừng để Học đối chiếu và khôi phục file gốc, không tự đổi mật khẩu.

Nếu Before User Created hook đang chặn tạo danh tính, CLI dừng. Theo [hướng dẫn hook F01](../../src/api/prisma/f01-before-user-created.sql), sáu danh tính được cấp trước khi bật hook. Không tự tắt hook hoặc mở tự đăng ký để xử lý. Học phải rà phương án cấp danh tính với cấu hình Auth thực tế.

Provision lần đầu tạo một lượt demo. Chạy lại thông thường giữ lượt hiện tại. Khi cần chủ động tạo lượt mới bằng CLI sau nâng cấp schema:

```powershell
npm run demo:provision --workspace @unievent/api -- --apply --reset --credentials $CredentialFile
```

Không coi hoàn tất code local là hoàn tất triển khai E1. Cần ghi URL, SHA, migration, giờ kiểm tra và kết quả vào bàn giao.

## Thành viên sử dụng

1. Mở URL web E1 do Học bàn giao, tới Đăng nhập và nhập email/mật khẩu trong phần **Tài khoản demo**.
2. Kiểm tra nhãn **Demo**, vai trò và mã lượt ở đầu trang. Laptop và điện thoại cùng đăng nhập một bộ tài khoản sẽ đọc/ghi cùng dữ liệu server, không dùng dữ liệu mẫu riêng trong từng trình duyệt.
3. Người tổ chức mở đề xuất nháp/chờ duyệt/đã duyệt hoặc tạo mới. Người duyệt xem hàng đợi trong đúng đơn vị. Công bố sự kiện đã duyệt có vé hợp lệ; cấu hình vé trước giờ mở bán sớm nhất.
4. Người tham dự mở sự kiện **đặt vé demo**, mua vé miễn phí và xem QR. Vé trả phí cần SePay sandbox hoạt động; trang quay về không tự xác nhận thanh toán.
5. Người soát vé mở `/scanner`, chọn đúng sự kiện được giao. Với bộ vé có sẵn, chọn sự kiện **soát vé demo**, mở QR của người tham dự 1/2 trên thiết bị khác. Có ba vé chưa quét để thực hành check-in, quét trùng và check-out.
6. Người tổ chức mở báo cáo đúng sự kiện, đối chiếu số vé/tỷ lệ và xuất CSV. Ban đầu sự kiện soát vé có ba vé miễn phí, doanh thu gộp 0 VND, tỷ lệ check-in 0,0%. Sự kiện đặt vé ban đầu chưa có vé phát.

Mốc giờ được tính lại mỗi lượt: sự kiện đặt vé bắt đầu sau 120 phút, đang mở bán và đóng sau 90 phút; sự kiện soát vé đã bắt đầu 30 phút trước. Đề xuất đã duyệt có loại vé mở bán sau 15 phút để tập cấu hình/công bố. Lượt dùng quá lâu có thể hết cửa sổ bán; khôi phục để tập lại.

## Khôi phục để quay lại

1. Người quay thông báo cho nhóm dừng thao tác và hoàn tất thanh toán sandbox đang xử lý nếu cần.
2. Đăng nhập quản trị viên **demo**, chọn **Khôi phục dữ liệu demo**.
3. Đọc hộp xác nhận. **Hủy** không gọi API reset; xác nhận tạo một lượt mới.
4. Sau khi thành công, kiểm tra mã lượt đã đổi. Các thiết bị khác tự kiểm tra mỗi 5 giây và trở về trang tài khoản khi nhận lượt mới; nếu mất mạng, tải lại trước khi thao tác.
5. Mở lại sự kiện/vé từ danh sách mới. Link, đơn và QR lượt cũ không dùng cho lượt mới. Tài khoản và thông tin đăng nhập giữ nguyên, quyền mẫu được tạo lại, dữ liệu thường không bị reset.

Hai quản trị viên cùng xác nhận từ một lượt chỉ có một reset thành công. Thiết bị còn lại nhận xung đột và cần tải lại. Nếu lỗi mạng khiến chưa biết reset có thành công không, kiểm tra mã lượt trước khi bấm lại. Nhật ký, biên nhận và schema của lượt cũ được giữ; không có chức năng xóa lịch sử trong nút này.

## Kiểm tra trước khi quay

- Thử hai lượt liên tiếp trên laptop và điện thoại, ghi mã lượt trước/sau và ID sự kiện tương ứng.
- Kiểm tra người tham dự và quản trị viên thường đều không reset được; demo không đọc được ID sự kiện thường và ngược lại.
- Kiểm tra vé mới quét hợp lệ, quét trùng bị báo đã dùng; QR cũ không quét vào lượt mới.
- Với thanh toán, dùng SePay sandbox thật và lưu ID đối soát. Không gọi công cụ mô phỏng IPN để trình bày như thanh toán sandbox thật.
- Chỉ quay màn hình có dữ liệu giả lập. Không quay file mật khẩu, cookie, token, dashboard secret hay màn hình cấp quyền bằng service-role key.

## Kiểm thử local dành cho người phát triển

Tạo PostgreSQL local riêng, migrate và seed theo README. Không trỏ E2E vào Supabase; suite demo chặn URL không thuộc DB local thử nghiệm và dọn dữ liệu thử do nó tạo.

```powershell
npm run db:generate --workspace @unievent/api
npm exec --workspace @unievent/api -- prisma migrate deploy
npm run db:seed --workspace @unievent/api
npm run test:e2e --workspace @unievent/api -- demo.e2e-spec.ts
npm run test --workspace @unievent/web -- demo-controls.test.tsx
npm run typecheck
```

Giữ `DEMO_ENABLED=false` làm mặc định trong cấu hình dùng chạy bộ test cũ; suite demo bật trong cấu hình test riêng. Để chạy web demo thật, provision danh tính qua Supabase rồi bật demo trên ứng dụng local; không thêm endpoint đăng nhập bỏ qua mật khẩu vào bản production.
