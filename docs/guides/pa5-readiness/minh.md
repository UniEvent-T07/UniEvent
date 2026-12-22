# Minh — My Tickets, thanh toán, phát vé và test thiết bị PA5

Mục tiêu là xác nhận lại #156 bằng Microsoft thường, kiểm F06 qua kênh thử được phép và bàn giao bằng chứng F07 trên điện thoại thật. Lấy ca chính thức và tiêu chí từ [F06](../../test/F06.md), [F07](../../test/F07.md) và [bảng kết quả F06/F07](https://github.com/UniEvent-T07/UniEvent/blob/5733f4614390847e12ec95b28b67976137ad22ae/docs/test/PA5-F06-F07-results.md).

## 1. Chuẩn bị và retest #156 trước

1. Hỏi [Học](hoc.md) SHA Web/API, Run ID, giờ E1 và tài khoản Microsoft thường có dữ liệu test. Hỏi [Huy](huy.md) và [Kiệt](kiet.md) `eventId`, URL sự kiện đã công bố, vé miễn phí, vé trả phí sandbox và mốc bán. Dùng profile riêng cho Microsoft thường, tài khoản đối chứng, Guest, Administrator và Checker. Ghi rõ đang chạy `E1 ordinary`, `E1 demo`, `local` hay `CI`.
2. Đăng nhập Microsoft trường tại [E1](https://unievent-t07.vercel.app/login) và kiểm vai trò Attendee. Theo `TC-F06-12`, dùng tài khoản thử có vé của mình. Nếu chưa có, đặt vé miễn phí từ sự kiện test đang bán hoặc nhờ nhóm cấp fixture. Chuẩn bị thêm vé của tài khoản đối chứng và fixture tổ chức đã vô hiệu nếu cần đủ biến thể.
3. Mở `/my-tickets` và làm mới trang. Trong Network ghi status của `GET /api/my-tickets`, response time và `rndr-id` / `x-vercel-id` nếu có. Mở chi tiết vé của mình, đối chiếu trạng thái và hiển thị QR. Dùng phiên đối chứng đã được cấp để kiểm vé khác chủ hoặc vé không tồn tại theo đặc tả. Kiểm Guest bị yêu cầu đăng nhập và nhận 401 ở API. Lưu ảnh chỉ chụp giao diện và trạng thái, che QR, email cá nhân và header xác thực.
4. Nếu My Tickets trả 500, ghi giờ GMT+7, SHA, vai trò, bước và request ID rồi đưa [#156](https://github.com/UniEvent-T07/UniEvent/issues/156) cho Học tra log. Nếu list trả 200 nhưng chưa có vé, chỉ ghi kết quả biến thể list. Ghi kết quả của từng biến thể `TC-F06-12`, giữ bằng chứng lỗi trên `11381b5` và dẫn tới retest mới thay vì sửa lịch sử.

## 2. Chạy F06 cùng Kiệt và Huy

Chỉ bắt đầu phần trả phí khi Học xác nhận đúng môi trường, đúng merchant/đường IPN sandbox và tài khoản được phép. Hỏi Huy kết quả mong đợi từ `DT-F06-01`, BR-19/20/22. Chọn riêng đơn thử cho từng ngoại lệ và giữ các mã tham chiếu ở dạng rút gọn.

| Phạm vi | Cần tương tác | Ghi lại và tiêu chí |
| --- | --- | --- |
| Vé miễn phí `TC-F06-10` | Đặt một vé 0 VND, mở chi tiết đơn và **Vé của tôi**. Đối chiếu bài kiểm thử retry cùng request code. | Một Ticket, một lần thay đổi tồn, QR hiển thị đúng chủ. Tách bằng chứng địa chỉ gửi thử, dấu mốc khởi tạo email và kết quả thực sự tới hộp thư. |
| Trả phí `TC-F06-05` | Mở đơn `HOLDING`, vào checkout, xác nhận giá/invoice. Hoàn thành giao dịch qua sandbox được phép. Kiểm trạng thái khi quay về, theo dõi đến lúc có IPN hợp lệ và mở My Tickets. | Giờ nhận IPN, xác nhận/commit và phát vé, trạng thái `HOLDING` → trạng thái hợp lệ theo đặc tả → `ISSUED`, biên nhận xác nhận, số vé và thông tin dispatch. Kết quả trả về browser chỉ là một bước quan sát. |
| IPN và thời hạn `TC-F06-01/02/06–09/19` | Dùng chức năng sandbox được hỗ trợ hoặc test PostgreSQL cô lập để chạy ca gửi lặp, sai khớp, trễ, ranh giới hết hạn, tranh chấp worker và lỗi giao dịch. Chạy đủ biến thể đã chọn trong F06. | So số Receipt/Ticket, suất giữ và ngoại lệ trước/sau. Với NFR-08, 20 IPN hợp lệ lặp của cùng khoản thanh toán chỉ có một hiệu ứng xác nhận/phát vé. Với BR-20, ghi bằng chứng commit, clock và ranh giới; có bất định thì ghi Pending. |
| Ngoại lệ `TC-F06-03/04/11/13–17/20/21` | Trên dữ liệu sandbox/fixture, mở **Ngoại lệ thanh toán** bằng Administrator. Dùng ca đã chuẩn bị cho báo chuyển tiền khi chưa có IPN, thử phát lại, ghi nhận hoàn ngoài hệ thống, rà trạng thái gửi lại email và thử quyền đối chứng. Chạy lỗi rollback/đồng thời ở local. | Ghi loại ngoại lệ, trạng thái trước/sau, Ticket/Allocation/biên nhận nào thay đổi, Audit Entry và tác động doanh thu. Đối chiếu Expected với Huy và Kiệt. |

### NFR-04 — đo 20 giao dịch đủ điều kiện

1. Học xác nhận tải OD-10 trên E1, dữ liệu giả lập và warm-up. Kiệt chuẩn bị đủ loại vé/đơn còn hạn để không nhầm với ca hết suất. Dùng 20 giao dịch sandbox đủ điều kiện, mỗi giao dịch có mã riêng.
2. Ghi từng dòng gồm mã ca, invoice rút gọn, giờ hệ thống nhận IPN đã xác thực, giờ Ticket commit, giờ khởi tạo dispatch, sai số đồng hồ và kết quả. Cả 20 ca phải phát vé và khởi tạo gửi email trong ≤60 giây theo tiêu chí PA4.
3. E1 đang có bằng chứng `LocalMailAdapter` ghi trạng thái dispatch. Kiểm inbox thật chỉ khi đã có tích hợp và địa chỉ thử phù hợp. Giữ Pending phần email thật nếu chưa có bằng chứng. Nếu thiếu sandbox, tải, số mẫu hoặc mốc thời gian, giữ Pending/Blocked cho nghiệm thu NFR-04 và ghi phạm vi đã thực hiện.

## 3. Chạy F07 trên thiết bị thật

1. Chuẩn bị Android Chrome, iPhone Safari, dữ liệu mạng 4G, phiên Checker được gán đúng Event, QR vé fixture do app phát và một màn hình khác để hiển thị QR. Ghi model thiết bị, OS, phiên bản trình duyệt, kết nối, SHA và Run ID. Dùng vé fixture khác nhau cho các biến thể có thay đổi trạng thái.
2. Mở `/scanner`, chọn Event, bật camera. Với `TC-F07-01/02/03/04/06/11`, thử cho phép camera, từ chối rồi khôi phục quyền, check-in hợp lệ, quét lặp, check-out, check-out khi chưa check-in và vé fixture thuộc Event khác. Dùng phiên đúng và ngoài phạm vi đã xác nhận để kiểm trạng thái truy cập. Ghi kết quả chữ hiển thị, timestamp và bộ đếm trước/sau. Nhập mã tay dùng để xác nhận logic scanner, phần camera thật cần bằng chứng riêng.
3. Với `TC-F07-05/07–10/12/13`, đối chiếu các biến thể giờ sự kiện, QR fixture hợp lệ/không hợp lệ từ test kit, hai lần quét đồng thời và hòa giải sau mất phản hồi. Chạy tình huống phải điều khiển mạng/giao dịch trên môi trường test phù hợp. Giữ trace phía UI/server, hai kết quả thao tác, số Attendance Record và trạng thái cuối. Phối hợp Kiệt nếu UI thông báo lỗi nhưng chưa rõ thao tác đã commit hay chưa.
4. **TC-F07-14 / NFR-01.** Hẹn Học xác nhận 20 phiên (gồm người đo), 10 Event, 500 vé giả lập, 200 vé ở Event mục tiêu. Warm-up riêng rồi chạy **100 yêu cầu đã giải mã mỗi trình duyệt** trên 4G. Ghi `scanId`, `serverTraceId`, `operation`, `displayed_operation`, kết quả nhìn thấy, `t0Ms`, `t1Ms`, `elapsedMsRaw` và timestamp theo quy trình F07. Giữ các lượt lỗi trong mẫu số theo đặc tả. Tải JSON từ màn hình scanner, đối chiếu log với Học và đưa dữ liệu vào hai mẫu CSV. Chấm từng trình duyệt riêng, mỗi trình duyệt cần ≥95/100 lượt đúng trong ≤2.000 ms.

Từ thư mục gốc repo, thay đường dẫn bằng hai file CSV đo thật:

```powershell
node scripts/score-f07-nfr01.mjs 'path\android-chrome.csv' 'path\iphone-safari.csv'
```

Lưu CSV, thông tin tải, kết quả chấm, lỗi/trace đại diện và ảnh camera đã che QR. Nếu thiếu thiết bị hoặc một bộ chưa đủ mẫu, ghi Pending/Blocked cho phần tương ứng.

## 4. Bàn giao hồ sơ PA5

- [ ] Gửi Học retest #156, bảng F06/F07, chia rõ bằng chứng sandbox, email, camera và phần còn Pending. Báo Kiệt nếu có sai khác giữ suất/scanner, báo Huy khi Expected trong bảng quyết định cần rà.
- [ ] Rà bằng chứng NFR-10 Học gửi: hai PostgreSQL local riêng, nguồn chỉ đọc, đích rỗng được xác nhận lại, checksum, 7/7 số đếm khớp và thời gian 3,86 giây ở lượt đạt. Ghi nhận lỗi `public` đã có ở lượt đầu và thêm ngày/người rà.
- [ ] Gửi cảnh video vé trả phí/phát vé/soát vé thực sự đạt, mốc thời gian, slide Testing, giờ công, link issue/PR và AI log kèm cách kiểm chứng. Clip có fixture demo dùng nhãn phù hợp.

```text
Run ID | TC/biến thể | E1 ordinary/demo/local/CI | SHA | Giờ GMT+7
Vai trò + Event | Fixture + thiết bị/mạng nếu có | Expected | Actual + HTTP/UI/DB
Pass/Fail/Blocked | Link ảnh/log/CSV đã che dữ liệu | Defect/trace ID | Pending + người xử lý
```

Pass khi đủ điều kiện và biến thể. Fail khi đã quan sát sai so với Expected. Blocked khi thiếu điều kiện, ghi Pending cùng lý do. Che mật khẩu, cookie value, token, QR còn hiệu lực, dữ liệu thanh toán và thông tin cá nhân trước khi gửi bằng chứng.
