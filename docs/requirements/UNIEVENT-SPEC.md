# Đặc tả hệ thống UniEvent rút gọn

Tài liệu dành cho agent thực hiện từng đầu việc. Nội dung tóm tắt PA2 SRS, các điểm làm rõ trong PA3 và phần kiểm thử PA4. Dùng mã Fxx để tìm phần cần đọc. FR là yêu cầu chức năng, BR là luật nghiệp vụ, UC là luồng sử dụng và NFR là yêu cầu phi chức năng. Nếu một tình huống chưa đủ rõ để viết code hoặc kết quả mong đợi, đưa câu hỏi về cho Huy xác nhận bằng Markdown.

## Luồng chính và phạm vi

UniEvent giúp CLB tạo đề xuất, được duyệt, công bố sự kiện, bán vé hoặc phát vé miễn phí, ghi nhận tham dự bằng QR và xem thống kê. Phạm vi bắt buộc gồm **F01–F08, 47 FR**. F09 điểm rèn luyện và F10 chính sách hủy/hoàn vé nằm ngoài baseline này. F06 vẫn phải xử lý ngoại lệ khoản tiền đã nhận theo BR-19.

- **Attendee** là sinh viên đã xác minh email. **Guest** xem sự kiện công khai. **Organiser** có quyền theo CLB. **Approver** có quyền theo đơn vị duyệt. **Checker** được giao theo sự kiện. **Administrator** quản lý tổ chức, quyền và ngoại lệ thanh toán.
- **Thiết kế PA3** dùng Next.js, một backend NestJS chia module, PostgreSQL/Prisma, Socket.IO cho dashboard và dịch vụ email. Đọc ADR Markdown liên quan khi đầu việc cần chi tiết thiết kế. Các ADR trong repo ghi trạng thái **Proposed**. [Kiến trúc](../design/adr/001-modular-monolith.md) · [Dữ liệu và tồn vé](../design/adr/002-postgresql-transactional-inventory.md) · [Thanh toán](../design/adr/003-sepay-payment-fulfilment.md)
- **Điểm nối** dùng danh tính và quyền từ F01. F02 gửi để F03 duyệt, rồi dùng cấu hình F04 để công bố. F05 tạo đơn và giữ suất cho F06 phát vé. F07 quét vé do F06 phát. F08 dùng dữ liệu đã ghi nhận của F06/F07.

## F01

**Tài khoản và phân quyền** · `FR-F01-01–12`, UC-01–08.

- Đăng ký Attendee bằng tên hiển thị tối đa 150 ký tự, email có miền chính xác `student.hcmus.edu.vn` hoặc `hcmus.edu.vn` và mật khẩu 15–128 ký tự. Kích hoạt sau khi xác minh email. Link dùng một lần trong 15 phút, chờ 60 giây giữa hai lần gửi. Phiên hết hạn sau 30 phút không hoạt động hoặc 8 giờ kể từ lúc đăng nhập. Logout và khóa tài khoản làm phiên mất hiệu lực.
- Server kiểm tra tài khoản đang hoạt động, vai trò và đúng phạm vi ở mỗi yêu cầu được bảo vệ. Một tài khoản có thể có nhiều quyền độc lập. Admin cấp/thu hồi Organiser theo CLB và Approver theo đơn vị, khóa/mở khóa tài khoản thường. Organiser gán/gỡ checker đủ điều kiện cho sự kiện thuộc CLB của mình.
- Admin quản lý tổ chức. Mã, loại và tuyến duyệt của tổ chức giữ nguyên sau khi tạo. Việc vô hiệu hóa phải xét CLB phụ thuộc, đề xuất đang chờ, sự kiện đang hoặc sắp diễn ra, suất giữ và ngoại lệ chưa giải quyết theo BR-10. Chỉ Admin xem nhật ký theo trang. Khách chỉ xem catalogue và thông tin công khai của sự kiện Published.

## F02

**Tạo và gửi đề xuất** · `FR-F02-01–06`, UC-09/10/12/13, BR-05–07. [Bản Word PA2, §5.1 và §5.4](../../pa/PA2/T07-PA2.docx)

- `FR-F02-01` · Người tổ chức tạo Draft trong phạm vi CLB của mình. Cần có tiêu đề, mô tả, giờ bắt đầu và kết thúc, địa điểm, sức chứa nguyên dương, poster PNG/JPEG tối đa 5 MiB. Giờ kết thúc sau giờ bắt đầu. Lưu người tạo và thời điểm tạo.
- `FR-F02-02` · Chỉ sửa nội dung đề xuất của CLB mình ở Draft hoặc Changes Requested. Giữ CLB và tuyến duyệt ban đầu. Khi lưu bản sửa vẫn kiểm các trường và poster theo BR-07; từ chối dữ liệu sai và giữ bản đã lưu. Từ chối sửa nếu làm cấu hình vé hiện có vi phạm ràng buộc sức chứa hoặc giờ bán.
- `FR-F02-03` · Gửi Draft hợp lệ khi giờ bắt đầu ở tương lai và đơn vị duyệt theo tuyến gốc còn hiệu lực. Xác nhận nêu đúng đơn vị duyệt; hủy xác nhận không thay đổi đề xuất. Chuyển sang Submitted, ghi lần gửi số 1, tài khoản và thời điểm gửi, rồi hiển thị đề xuất đúng một lần trong hàng đợi của đơn vị duyệt.
- `FR-F02-04` · Gửi lại Changes Requested với cùng điều kiện dữ liệu và tuyến duyệt. Chuyển sang Submitted, tăng số lần gửi thêm 1 và giữ lịch sử quyết định cũ. Lần nộp tiếp theo sau Rejected phải dùng đề xuất mới.
- `FR-F02-05` · Người tổ chức xem danh sách đề xuất và trạng thái của CLB mình, cùng lịch sử quyết định được phép xem. Máy chủ từ chối truy cập trạng thái hoặc lịch sử của đề xuất riêng tư ngoài phạm vi. Theo UC-12 E2, lỗi truy xuất phải hiện không lấy được dữ liệu và Retry, không thay bằng kết quả rỗng thành công hoặc sửa bản ghi.
- `FR-F02-06` · Người tổ chức chỉ công bố đề xuất Approved của CLB mình khi có loại vé cấu hình hợp lệ. Đề xuất đủ điều kiện vẫn được công bố sau mốc khóa cấu hình vé. Khi đề xuất chuyển sang Published, danh mục và trang chi tiết công khai chỉ hiển thị thông tin công khai của sự kiện. Yêu cầu công bố lại trả trạng thái Published hiện có, không tạo lần chuyển trạng thái mới hoặc thay đổi lịch sử. Theo UC-13 E2, lỗi cơ sở dữ liệu hoặc thay đổi trạng thái đồng thời không được báo một lần công bố mới thành công; lỗi giao dịch không để lại công bố một phần.

Theo UC-09 A3, hủy trước khi lưu không tạo Draft mới hoặc thay đổi dữ liệu đã lưu của đề xuất hiện có.

## F03

**Duyệt đề xuất** · `FR-F03-01–07`, UC-11/12, BR-01–06. [Bản Word PA2, §5.1, §5.4 và UC-11/12](../../pa/PA2/T07-PA2.docx)

Máy chủ kiểm tra tài khoản đang hoạt động, quyền hiện hành và đơn vị theo tuyến gốc ở mỗi yêu cầu được bảo vệ. Approver đồng thời có quyền Organiser tại CLB gửi đề xuất bị từ chối quyết định nhưng vẫn giữ quyền đọc hợp lệ. Hủy trước khi lưu quyết định không đổi trạng thái, vòng hoặc lịch sử.

- `FR-F03-01` · Hàng đợi chỉ chứa đề xuất Submitted thuộc các đơn vị duyệt được cấp quyền, mỗi đề xuất đúng một lần, kèm tiêu đề, CLB và thời điểm gửi của vòng hiện tại. Không có đề xuất đủ điều kiện thì hiện trạng thái rỗng.
- `FR-F03-02` · Người duyệt đúng phạm vi xem nội dung đã gửi, poster, quyết định cũ và các loại vé đã cấu hình nếu có. Từ chối đọc chi tiết ngoài đơn vị mà không lộ dữ liệu riêng tư.
- `FR-F03-03` · Người duyệt đủ điều kiện phê duyệt vòng hiện tại của đề xuất Submitted. Lưu Approved và một quyết định; sự kiện chưa được công khai cho đến khi F02 công bố.
- `FR-F03-04` · Từ chối đề xuất Submitted cần lý do có nội dung. Lưu Rejected và lý do; đề xuất đó kết thúc, lần nộp mới dùng đề xuất khác.
- `FR-F03-05` · Yêu cầu chỉnh sửa đề xuất Submitted cần mô tả có nội dung. Lưu Changes Requested và mô tả để F02 sửa, gửi vòng mới trên cùng Event.
- `FR-F03-06` · Lịch sử chỉ được nối thêm; Organiser của CLB gửi và Approver của đơn vị theo tuyến được xem từng vòng, loại quyết định, đơn vị, thời điểm, số lần gửi và lý do/mô tả bắt buộc. Lưu nội bộ tài khoản quyết định; Approved không cần bình luận. Mỗi vòng có tối đa một quyết định đã commit. Khi hai yêu cầu cùng vòng cạnh tranh, giữ quyết định thành công đầu tiên, trả trạng thái hiện tại cho yêu cầu còn lại và không ghi đè lịch sử.
- `FR-F03-07` · Approver tìm lịch sử theo tiêu đề sự kiện trong các đơn vị được cấp quyền; không có tiêu đề khớp thì hiện kết quả rỗng, không thay đổi quyết định.

Theo UC-12 E2, lỗi đọc danh sách lịch sử, trạng thái/lịch sử đề xuất hoặc tìm kiếm phải hiện không lấy được dữ liệu và Retry; không coi lỗi là kết quả rỗng thành công hoặc thay đổi Event, vòng hay quyết định. Khi hết lỗi, Retry lấy lại dữ liệu trong phạm vi quyền hiện hành.

Quyết định, trạng thái Event và nhật ký BR-11 phải commit cùng nhau. Yêu cầu sai vòng, vòng đã quyết định hoặc lỗi ghi dữ liệu/nhật ký không được lưu quyết định hay trạng thái một phần.

## F04

**Cấu hình loại vé** · `FR-F04-01–03`, UC-14, BR-12.

- Organiser cấu hình tên, giá VND nguyên không âm, số lượng và giới hạn mỗi tài khoản nguyên dương. Tổng số vé các loại không vượt sức chứa. `sales_start < sales_end ≤ event_start`. Khách xem loại vé, giá, thời gian bán và số vé còn của sự kiện Published.
- Theo BR-12, người tổ chức thêm và sửa loại vé của sự kiện trong phạm vi của mình trước mốc mở bán sớm nhất đang được cấu hình, độc lập với trạng thái duyệt. Từ mốc đó, cả hai thao tác bị khóa. Cấu hình mới phải có giờ mở bán sớm nhất ở tương lai. Giá đã lưu trên đơn giữ nguyên.

## F05

**Giữ vé và mở thanh toán** · `FR-F05-01–05`, UC-15/16, BR-13–16/18/20.

- Attendee đã xác minh và chưa bị khóa đặt một vé mỗi đơn trong cửa sổ bán `[sales_start, sales_end)` của sự kiện Published. Kiểm tra sức chứa và giới hạn tài khoản trong cùng giao dịch. Tính cả hold chưa hết hạn, đơn đã xác nhận còn giữ suất và vé đã phát.
- Đơn trả phí giữ suất 15 phút theo giờ server. Hết hạn nhả suất chưa xác nhận đúng một lần. Đơn miễn phí ghi đơn, phân bổ và phát một vé trong cùng giao dịch. Nếu giao dịch thất bại, hoàn tác cả ba. Khi thử lại, dùng cùng mã yêu cầu để nhận đúng kết quả.
- Thanh toán qua **SePay Payment Gateway**, một kênh VietQR `BANK_TRANSFER` bằng VND. Tạo checkout ký phía server với mã hóa đơn và số tiền từ đơn đã lưu. Thử lại dùng cùng hóa đơn. Trang quay về hiển thị trạng thái từ server. Xác nhận thanh toán thuộc F06.

## F06

**Xác nhận thanh toán và phát hành vé** · `FR-F06-01–07`, UC-17–19, BR-17–20.

- Xác thực IPN (thông báo thanh toán từ SePay) bằng cơ chế đã cấu hình. Đối chiếu giao dịch duy nhất, hóa đơn, kênh, phương thức, VND và số tiền. Điều kiện trả phí thành công của BR-17 gồm `ORDER_PAID`, `CAPTURED`, `APPROVED`, `PAYMENT` và `BANK_TRANSFER`. IPN lặp lại và khoản chuyển thêm không được phát thêm vé.
- Theo **BR-20 hiện hành**, giao dịch xác nhận hợp lệ đầu tiên phải **commit trước** mốc hết hạn giữ vé và vẫn còn suất được giữ. Tại hoặc sau mốc đó, lưu ngoại lệ thanh toán trễ. PA3 đề xuất dùng lần kiểm tra cuối khi đang giữ lock, hiện còn chờ duyệt. Giữ kết quả mong đợi theo luật PA2 hiện hành.
- Một đơn đủ điều kiện phát đúng một vé QR ký số. Nếu phát vé trả phí lỗi, giữ receipt và suất để Admin thử lại. Sau khi vé được lưu, email lỗi vẫn giữ vé cho chủ đơn trong My Tickets. Thử gửi lại cùng vé.
- Admin xem ngoại lệ như thanh toán trễ, chưa khớp đơn, sai khớp, chuyển thừa hoặc đã xác nhận nhưng chưa phát vé. `FR-F06-07` chỉ cho tài khoản Administrator đang hoạt động thử phát lại an toàn hoặc ghi một khoản hoàn đã thực hiện bên ngoài. Theo BR-19 và AC-F06-07.2–07.5, khoản hoàn phải bằng toàn bộ số tiền biên nhận đã xác thực đủ điều kiện, dù đã khớp hay chưa khớp đơn, chưa có khoản hoàn được ghi nhận trước đó và chưa liên quan vé đã phát. Hồ sơ cần số tiền, thời điểm, mã chuyển khoản duy nhất, chứng từ, lý do và bằng chứng đã báo người trả. Chặn chứng từ trùng, ghi lặp khoản hoàn, hoàn vượt tiền hoặc nhận thêm kết quả tài chính sau một lần giải quyết đã commit. Thử phát lại sau lần phát thành công chỉ trả cùng vé hiện có, không tạo quyền hoặc vé mới.
- Lưu khoản hoàn hợp lệ, nhật ký và việc nhả suất đủ điều kiện trong cùng giao dịch, đúng một lần; UniEvent không gửi lệnh chuyển tiền. Theo PA3 §5.3, chỉ hoàn toàn phần Confirming Receipt đã chọn của đơn đã xác nhận nhưng chưa phát vé mới nhả suất còn giữ. Hoàn biên nhận chuyển thêm dù cùng đơn không nhả suất hoặc chặn phát vé của khoản thanh toán chính còn hợp lệ. Ghi hoàn khoản chính và TX-B phải tuần tự hóa trên cùng đơn/suất: hoàn commit trước thì không phát vé; phát vé commit trước thì không tự giải quyết hoàn hay nhả suất, giữ chứng từ chờ chính sách. Không được vừa phát vé vừa nhả cùng suất. Với biên nhận chưa khớp đơn, không tạo đơn, vé hay suất; với đơn hết hạn đã nhả suất, không nhả lần nữa. Hoàn một phần, nhiều lượt chuyển hoặc biên nhận đã ghi nhận hoàn không được tự đóng ngoại lệ hay ghi nhận thêm tài chính. Giữ chứng từ hoàn bên ngoài để xem xét; chứng từ liên quan vé đã phát/đã dùng được đánh dấu chờ chính sách, không tự hủy vé hoặc đổi quyền vào sự kiện. Mọi nhánh giữ nguyên doanh thu gộp BR-22. Cách lưu chứng từ chờ, biểu diễn trạng thái đơn sau nhả suất và cơ chế khóa còn cần chốt trong contracts.md; các điều kiện từ chối trên đã được PA2 xác định.

## F07

**Check-in và check-out bằng QR** · `FR-F07-01–04`, UC-20–22, BR-21.

- Checker mở scanner trên điện thoại cho đúng sự kiện được giao. Server kiểm tra quyền, chữ ký QR, sự kiện và trạng thái vé. Chuyển trạng thái theo **chưa check-in → đã check-in → đã check-out**. Mỗi bước chỉ ghi một lần, kể cả khi quét cùng lúc.
- Trả kết quả **hợp lệ**, **đã dùng** hoặc **không hợp lệ** cùng thao tác và giờ liên quan. Quét sai sự kiện hoặc check-out trước check-in là không hợp lệ. Thử vào lại sau check-out là đã dùng. Lỗi mạng cần kiểm tra lại trạng thái server.

## F08

**Dashboard và CSV** · `FR-F08-01–03`, UC-23/24, BR-22, OD-08/09.

- Organiser xem số vé đã phát, doanh thu gộp từ receipt xác nhận của đơn và tỷ lệ check-in. Doanh thu gồm khoản xác nhận đủ điều kiện dù chưa phát vé, bỏ khoản chuyển thừa, không khớp và vé miễn phí. Hoàn tiền ghi ngoài hệ thống không trừ doanh thu gộp. Tỷ lệ lấy số vé đã từng check-in chia số vé đã phát, làm tròn một chữ số thập phân, mặc định 0,0%.
- Cập nhật từ dữ liệu đã commit. Hiển thị khác nhau khi đang tải, chưa có dữ liệu, không lấy được dữ liệu và khi chỉ có bản xem gần nhất. Retry lấy bản mới theo quyền hiện tại.
- CSV mỗi vé đã phát một dòng, đúng phạm vi sự kiện, ghi audit trước khi cho tải. Cột theo thứ tự `ticket_id,event_title,ticket_type,attendee_name,attendee_email,payment_status,issued_at,check_in_at,check_out_at,attendance_state`. UTF-8 BOM, phân cách dấu phẩy, xử lý dấu nháy và chặn công thức trong ô văn bản. Giờ ISO-8601 ở +07:00, để trống giờ chưa có. Không xuất QR hay thông tin xác thực.

## Luật và kiểm thử dùng chung

- **BR-11** ghi nhật ký bất biến cho cấp/thu hồi quyền, gán/gỡ checker, khóa/mở khóa tài khoản, vô hiệu hóa tổ chức, tạo/gửi/gửi lại đề xuất, quyết định duyệt, giải quyết ngoại lệ thanh toán và xuất CSV. Ghi người thực hiện, thời điểm, thao tác, đích/phạm vi và kết quả. Lưu cùng giao dịch cho thao tác thay đổi dữ liệu.
- **NFR-02/06/09** kiểm tra quyền ở server, HTTPS/WSS, cookie phiên Secure/HttpOnly/SameSite, bảo vệ CSRF, băm mật khẩu và lưu digest của token xác minh dùng một lần. QR không chứa dữ liệu cá nhân. Log và CSV không chứa bí mật.
- **NFR-03/07** thử màn hình ở 360×800 và 1366×768, kiểm tra nhãn, focus bàn phím, lỗi bằng văn bản và độ tương phản chữ thường ít nhất 4,5:1. Chạy Chrome/Edge desktop, Android Chrome và iPhone Safari. Dùng điện thoại thật cho camera.
- **NFR-01/04/05/08** trên môi trường nghiệm thu PA5 E1, dùng 20 phiên đồng thời, 10 sự kiện, 500 vé giả lập toàn hệ thống và 200 vé trong sự kiện mục tiêu. F07 có ít nhất 95/100 yêu cầu quét đã giải mã mỗi trình duyệt điện thoại trên 4G trả kết quả trong 2 giây. F06 phát vé và khởi tạo gửi email trong 60 giây cho mỗi ca trong 20 ca thanh toán đủ điều kiện. F08 hiện từng cập nhật trong 5 giây cho 20 cập nhật trên kết nối đang hoạt động. Kiểm tra 20 yêu cầu tranh suất cuối và 20 IPN lặp để xác minh tồn vé và tính duy nhất.
- **NFR-10** trước nghiệm thu PA5, sao lưu có bảo vệ và phục hồi vào PostgreSQL riêng trong 60 phút. So số bản ghi tổ chức, quyền, đơn, receipt, vé, tham dự và nhật ký.
- **PA4** ghi kế hoạch, kỹ thuật thiết kế test, danh sách ca, đặc tả chi tiết và ma trận nối đủ 47 FR với ít nhất một ca mỗi FR. Nhóm đã phân 20 ca chi tiết theo tính năng. Test Plan có phạm vi, cấp/loại test, môi trường, dữ liệu, tiêu chí vào/ra, lịch, rủi ro và cách báo lỗi. Hồ sơ có đóng góp đủ 100%, bằng chứng và log AI. Ghi kết quả chạy thực tế ở PA5.
