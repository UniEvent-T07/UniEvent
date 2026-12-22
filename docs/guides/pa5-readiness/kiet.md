# Kiệt — Loại vé, giữ suất và scanner PA5

Mục tiêu là kiểm F04/F05 trên cùng sự kiện Huy và Minh sử dụng, có bằng chứng riêng cho worker hết hạn, và hỗ trợ xác minh F07. Đối chiếu từng biến thể với [F04](../../test/F04.md), [F05](../../test/F05.md), [F07](../../test/F07.md) và [hợp đồng](../../design/contracts.md).

## 1. Nhận quyền và dữ liệu thử

1. Đăng nhập Microsoft trường tại [E1](https://unievent-t07.vercel.app/login). Xác nhận tài khoản với [Học](hoc.md) qua kênh riêng để nhận Approver trong `E1-119-UNIT`. Mở `/reviews` và báo [Huy](huy.md) khi đã thấy đúng queue. Thao tác yêu cầu chỉnh sửa, từ chối và duyệt theo Run ID và mã vòng Huy bàn giao.
2. Dành profile riêng cho Organiser/Attendee/Checker. Trên lượt ordinary, dùng tài khoản đúng vai trò đã được xác nhận. Nếu mình không có Organiser đúng CLB, hướng dẫn Huy thao tác cấu hình và nhận bằng chứng. Trên lượt demo, dùng đúng tài khoản trong bộ demo. Ghi `E1 ordinary` hoặc `E1 demo` cho từng ca.
3. Xin `eventId`, sức chứa, thời điểm bắt đầu/kết thúc và SHA Web/API từ Huy/Học. Chuẩn bị ít nhất một loại vé miễn phí, một loại trả phí sandbox, và fixture riêng có một suất cuối hoặc khung giờ sắp khóa. Xác nhận trước giờ nào nhóm được thử ghi dữ liệu và reset demo.

## 2. Cấu hình loại vé và bàn giao sự kiện

1. **TC-F04-03/05.** Từ đề xuất hoặc trang sự kiện, vào **Cấu hình loại vé**. Tạo vé miễn phí 0 VND và vé trả phí với tên, số lượng, giới hạn mỗi tài khoản và thời gian bán. Lưu, reload, đối chiếu dữ liệu trên UI. Dùng các trạng thái Draft/Approved/Published trước khóa theo đặc tả. Khi thử sửa giá, lưu ảnh cấu hình trước/sau và đối chiếu snapshot giá của đơn fixture đã có.
2. **TC-F04-01/04.** Trên fixture riêng, đặt tổng số lượng đúng bằng sức chứa rồi thử vượt một vé. Thử các biến thể giá, số lượng, giới hạn và mốc thời gian ở F04. Sau mỗi lần bị từ chối, kiểm giá trị đã lưu giữ nguyên. Ghi input và thông báo thực tế cho từng biến thể.
3. **TC-F04-02.** Chuẩn bị sự kiện có hai loại vé và hai mốc mở bán. Kiểm chỉnh sửa trước mốc sớm nhất, rồi kiểm không thêm/sửa được tại và sau mốc khóa. Đối chiếu giờ server cùng múi giờ. Kiểm đúng biên bằng test có đồng hồ kiểm soát nếu UI E1 không thể bấm chính xác thời điểm. Ghi nguồn bằng chứng từng biến thể.
4. **TC-F04-06–10.** Kiểm phiên ngoài vai trò/phạm vi bằng fixture đã cấp. Sau khi Huy công bố, mở trang vé ở profile Guest, so giá VND, Sales Window và số suất. Dùng loại vé chưa mở, đã đóng và hết vé để kiểm nút/trạng thái tương ứng. Đối chiếu ca đồng thời bằng E2E. Chụp cấu hình vé và trang công khai ở 360×800 và 1366×768, có ghi label, focus, lỗi và khả năng thao tác bằng bàn phím.
5. Gửi Huy và Minh URL, `eventId`, ID hoặc nhãn hai loại vé, giờ mở bán, giá và tồn ban đầu. Đánh dấu chính xác fixture nào dành cho quay video, fixture nào dùng thử biên hoặc đồng thời.

## 3. Giữ chỗ, đặt vé và checkout

| Ca | Thao tác | Tiêu chí cần ghi |
| --- | --- | --- |
| TC-F05-03 | Trong profile Attendee, mở vé miễn phí đang bán, đặt một vé rồi mở **Vé của tôi**. Đối chiếu biến thể retry cùng mã yêu cầu bằng bài test hiện có. | Một đơn, một vé, tồn giảm đúng một lần. Ghi trạng thái đơn, mã tham chiếu rút gọn và ảnh xác nhận. |
| TC-F05-05/06/10/11 | Giữ một vé trả phí, đối chiếu trang đơn với giá và giờ hết hạn server. Dùng Checkout lại khi còn hạn. Kiểm chủ khác bằng tài khoản đối chứng thử. | `HOLDING`, số tiền VND cố định, một invoice, thời hạn 15 phút. Lần thử lại hợp lệ giữ invoice và hạn cũ. Phiên khác chủ bị từ chối. |
| TC-F05-02/08 | Ghi một đơn chưa trả tiền, giờ `expiresAt`, trạng thái và suất đang giữ. Sau khi tạo đơn, tránh các thao tác có thể kích hoạt thu hồi ngay. Nhờ Học quan sát log worker hoặc snapshot DB chỉ đọc qua mốc hết hạn. Sau khi đã có bằng chứng trạng thái lưu trữ, dùng fixture để kiểm có thể đặt lại nếu còn suất. | Trạng thái lưu trữ chuyển `EXPIRED`, một suất được trả, đặt lại hợp lệ theo giới hạn. Ghi nguyên nhân quan sát được và giờ chuyển. Đồng hồ UI về 0 chỉ là bằng chứng UI, phần worker vẫn Pending nếu không có quan sát ở server/DB. |
| TC-F05-01/07 | Dùng sự kiện QA được Học duyệt, hoặc DB test cô lập. Chạy fixture 20 Attendee tranh suất cuối theo đặc tả, rồi rà giới hạn theo tài khoản và trạng thái vé không đủ điều kiện. | Đúng một người giữ suất cuối, tồn không âm, không phát sinh đơn vượt giới hạn. Ghi kích thước mẫu, cách xác nhận các yêu cầu cùng lượt và trạng thái cuối. Giữ Pending cho NFR-08 trên E1 nếu chỉ có bằng chứng local/CI. |
| TC-F05-04/09/12 | Phối hợp Minh sau khi Học xác nhận kênh sandbox. Mở VietQR checkout từ chính đơn thử, đối chiếu giá/invoice và khi quay về kiểm trạng thái do server trả. Thử bố cục 360×800 và 1366×768. | Return trước khi có IPN hợp lệ không tự xác nhận. Ghi sandbox, HTTP/UI và dấu mốc ở checkout đã che giá trị nhạy cảm. Chỉ chạy sandbox đã được phép. |

## 4. Hỗ trợ Minh kiểm scanner và review

- Với Huy, kiểm Checker được gán vào đúng Event. Dùng fixture đã phát vé, chọn đúng sự kiện ở `/scanner`, thử check-in, lặp, check-out, QR của sự kiện khác và check-out trước check-in theo `TC-F07-01/02/04/06`. Đối chiếu `VALID`, `ALREADY_USED`, `INVALID`, bộ đếm và timestamp trước/sau.
- Phối hợp Minh ghi thiết bị, trạng thái quyền camera, thao tác chọn Event, giá trị hiển thị và trace đã ẩn danh. Đối chiếu xử lý camera/reconcile bằng [ca F07](../../test/F07.md) nếu có sự cố. Minh tổng hợp test thiết bị và NFR-01. Kiệt xác nhận hành vi scanner và tác động dữ liệu.
- Cùng Minh kiểm điểm nối F05/F06 khi IPN đến gần hạn, worker thu hồi và phát vé. Lấy `TC-F06-08/20/21` trong [F06](../../test/F06.md) làm căn cứ, ghi thứ tự giao dịch và suất giữ nếu đã có test E2E tương ứng.
- Khi Học gửi yêu cầu review #163/#167, kiểm head mới nhất, đọc bằng chứng #167 trên DB test cô lập và ghi kết quả review theo ruleset. **#164** nằm ngoài baseline đang dùng cho video và nghiệm thu.

## Gửi lại cho Học và Minh

```text
Run ID | TC/biến thể | E1 ordinary/demo/local/CI | SHA | Giờ GMT+7
Vai trò + Event | Vé/đơn thử | Bước | Expected | Actual + trạng thái/tồn vé
Pass/Fail/Blocked | Ảnh/log đã che dữ liệu | Defect/trace ID | Pending + người xử lý
```

- [ ] Gửi bộ fixture, số liệu trước/sau, mốc server, ảnh bước cấu hình/checkout và Run ID tham chiếu cho Huy, Minh, Học.
- [ ] Đánh Pass sau khi đủ biến thể. Sai khác quan sát được là Fail. Thiếu sandbox, thiết bị, đồng hồ chính xác hoặc fixture thì ghi Blocked/Pending kèm điều kiện thiếu.
- [ ] Gửi cảnh video cấu hình vé/giữ chỗ/soát vé, slide thiết kế/ADR, link issue/PR, giờ công và các lần dùng AI đáng kể kèm cách kiểm chứng. Che giá trị bí mật, QR và dữ liệu người thật trong bằng chứng chia sẻ.
