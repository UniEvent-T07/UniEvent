# Đặc tả hệ thống UniEvent rút gọn

Tài liệu dành cho agent thực hiện từng đầu việc. Nội dung tóm tắt PA2 SRS, các điểm làm rõ trong PA3 và phần kiểm thử PA4. Dùng mã Fxx để tìm phần cần đọc. FR là yêu cầu chức năng, BR là luật nghiệp vụ, UC là luồng sử dụng và NFR là yêu cầu phi chức năng. Nếu một tình huống chưa đủ rõ để viết code hoặc kết quả mong đợi, đưa câu hỏi về cho Huy xác nhận bằng Markdown.

## Luồng chính và phạm vi

UniEvent giúp CLB tạo đề xuất, được duyệt, công bố sự kiện, bán vé hoặc phát vé miễn phí, ghi nhận tham dự bằng QR và xem thống kê. Phạm vi bắt buộc gồm **F01–F08, 47 FR**. F09 điểm rèn luyện và F10 chính sách hủy/hoàn vé nằm ngoài baseline này. F06 vẫn phải xử lý ngoại lệ khoản tiền đã nhận theo BR-19.

- **Attendee** là sinh viên đã xác minh email. **Guest** xem sự kiện công khai. **Organiser** có quyền theo CLB. **Approver** có quyền theo đơn vị duyệt. **Checker** được giao theo sự kiện. **Administrator** quản lý tổ chức, quyền và ngoại lệ thanh toán.
- **Thiết kế PA3** dùng Next.js, một backend NestJS chia module, PostgreSQL/Prisma, Socket.IO cho dashboard và dịch vụ email. Đọc ADR Markdown liên quan khi đầu việc cần chi tiết thiết kế. Các ADR trong repo ghi trạng thái **Proposed**. [Kiến trúc](../design/adr/001-modular-monolith.md) · [Dữ liệu và tồn vé](../design/adr/002-postgresql-transactional-inventory.md) · [Thanh toán](../design/adr/003-sepay-payment-fulfilment.md)
- **Điểm nối** dùng danh tính và quyền từ F01. F02 gửi để F03 duyệt, rồi dùng cấu hình F04 để công bố. F05 tạo đơn và giữ suất cho F06 phát vé. F07 quét vé do F06 phát. F08 dùng dữ liệu đã ghi nhận của F06/F07.

## Nguồn đối chiếu PA4.3

Ánh xạ 47 FR ở các mục F01–F08 đã được đối chiếu trực tiếp với bảng yêu cầu PA2 §5.1, AC §5.4, UC và BR trong `pa/PA2/T07-PA2.docx` ngày 03/12/2026. SHA-256 nguồn: `0ee05a5f6bfd77c4c11dff561751ae87154c163e8b1fda8caa75dd34f53a7a72`. Đây là diễn giải nguồn đã có để dùng trong Markdown, không phải yêu cầu mới hoặc bằng chứng ứng dụng đã chạy đạt. PA2 giữ nguyên byte; không đọc hoặc chuyển đổi PDF.

## F01

**Tài khoản và phân quyền** · `FR-F01-01–12`, UC-01–08. [Bản Word PA2, §5.1, §5.4 và §7](../../pa/PA2/T07-PA2.docx)

- Đăng ký Attendee bằng tên hiển thị tối đa 150 ký tự, email có miền chính xác `student.hcmus.edu.vn` hoặc `hcmus.edu.vn` và mật khẩu 15–128 ký tự. Kích hoạt sau khi xác minh email. Link dùng một lần trong 15 phút, chờ 60 giây giữa hai lần gửi. Phiên hết hạn sau 30 phút không hoạt động hoặc 8 giờ kể từ lúc đăng nhập. Logout và khóa tài khoản làm phiên mất hiệu lực.
- Server kiểm tra tài khoản đang hoạt động, vai trò và đúng phạm vi ở mỗi yêu cầu được bảo vệ. Một tài khoản có thể có nhiều quyền độc lập. Admin cấp/thu hồi Organiser theo CLB và Approver theo đơn vị, khóa/mở khóa tài khoản thường. Organiser gán/gỡ checker đủ điều kiện cho sự kiện thuộc CLB của mình.
- Admin quản lý tổ chức. Mã, loại và tuyến duyệt của tổ chức giữ nguyên sau khi tạo. BR-10 chặn vô hiệu hóa khi còn CLB phụ thuộc đang hoạt động, đề xuất Submitted, sự kiện Published ở tương lai hoặc đang diễn ra, Allocation chưa nhả hoặc ngoại lệ thanh toán chưa giải quyết; không tự đặt thêm giới hạn số giờ/ngày cho sự kiện tương lai. Chỉ Admin xem nhật ký theo trang. Khách chỉ xem catalogue và thông tin công khai của sự kiện Published.
- AC-F01-01.1 yêu cầu mở link hiện tại trước hạn; tại mốc 15 phút link đã hết hạn. AC-F01-03.2 yêu cầu đăng nhập lại tại thời điểm phiên hết hạn: đúng 30 phút không hoạt động hoặc đúng 8 giờ kể từ đăng nhập đều không cho dùng lại phiên. Kiểm tra các biên bằng đồng hồ kiểm thử hoặc mốc thời gian được kiểm soát, không chờ thời gian thực.

Ánh xạ mã yêu cầu theo PA2, dùng thống nhất khi viết ca kiểm thử:

| Mã yêu cầu | Nội dung | Ca sử dụng |
| --- | --- | --- |
| `FR-F01-01` | Đăng ký Attendee và xác minh email trước khi kích hoạt. | UC-01 |
| `FR-F01-02` | Đăng nhập tài khoản đã xác minh, không bị khóa. Thông tin sai, chưa xác minh hoặc bị khóa đều không tạo phiên và hiện thông báo thất bại chung; giới hạn các lần thử thất bại lặp lại theo AC-F01-02.2. | UC-02 |
| `FR-F01-03` | Hủy phiên khi đăng xuất hoặc hết hạn; yêu cầu đăng nhập lại. | UC-02 |
| `FR-F01-04` | Kiểm tra trạng thái tài khoản, vai trò và phạm vi hiện tại ở server; hỗ trợ nhiều quyền độc lập. | Dùng chung cho các ca có yêu cầu được bảo vệ, gồm UC-05/08. |
| `FR-F01-05` | Khách và người đã đăng nhập xem catalogue và thông tin công khai của sự kiện Published. | UC-03 |
| `FR-F01-06` | Admin tạo tổ chức với mã duy nhất, tên, loại và đơn vị duyệt còn hiệu lực cho CLB. | UC-04 |
| `FR-F01-07` | Admin đổi tên hoặc vô hiệu hóa tổ chức theo BR-10; giữ mã, tuyến duyệt và lịch sử. | UC-04 |
| `FR-F01-08` | Admin cấp/thu hồi Organiser theo tổ chức và Approver theo đơn vị duyệt đang hoạt động. | UC-05 |
| `FR-F01-09` | Admin khóa/mở khóa tài khoản không có vai trò Administrator; khóa làm mất hiệu lực phiên cũ. | UC-06 |
| `FR-F01-10` | Organiser liệt kê, gán và gỡ Checker đã xác minh cho sự kiện thuộc tổ chức mình; UC-08 yêu cầu tài khoản đích không bị khóa. | UC-08 |
| `FR-F01-11` | Chỉ Admin xem nhật ký bất biến, mới nhất trước, phân trang cơ bản; OD-07 không yêu cầu bộ lọc nâng cao. | UC-07 |
| `FR-F01-12` | Ghi nhật ký cho các thao tác thuộc BR-11, gồm người thực hiện, thời điểm, thao tác, đích/phạm vi và kết quả. Thay đổi dữ liệu và audit cùng commit hoặc cùng hoàn tác; CSV chỉ được cung cấp sau khi ghi audit. | Dùng chung, gồm UC-04/05/06/08/09/10/11/19/24. |

Theo BR-11 và AC-F01-12.1/12.2, xem nhật ký và ghi nhật ký là hai yêu cầu riêng. Đăng ký, xác minh email, tạo và đổi tên tổ chức không thuộc danh sách audit dùng chung này. Những yêu cầu có ghi audit phải có ca kiểm tra dữ liệu bản ghi và hoàn tác khi ghi dữ liệu hoặc audit thất bại.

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

| Mã yêu cầu | Nội dung | Ca sử dụng |
| --- | --- | --- |
| `FR-F04-01` | Organiser thêm loại vé với tên, giá VND, số lượng, cửa sổ bán và giới hạn tài khoản trước khóa cấu hình toàn sự kiện BR-12. | UC-14 |
| `FR-F04-02` | Organiser sửa loại vé trước khóa cấu hình BR-12. | UC-14 |
| `FR-F04-03` | Công khai loại vé của sự kiện Published với giá, cửa sổ bán và tồn hiện tại; không lộ dữ liệu quản trị. | UC-03/15 |

- Organiser cấu hình tên, giá VND nguyên không âm, số lượng và giới hạn mỗi tài khoản nguyên dương. Tổng số vé các loại không vượt sức chứa. `sales_start < sales_end ≤ event_start`. Khách xem loại vé, giá, thời gian bán và số vé còn của sự kiện Published.
- Theo BR-12, người tổ chức thêm và sửa loại vé của sự kiện trong phạm vi của mình trước mốc mở bán sớm nhất đang được cấu hình, độc lập với trạng thái duyệt. Từ mốc đó, cả hai thao tác bị khóa. Cấu hình mới phải có giờ mở bán sớm nhất ở tương lai. Giá đã lưu trên đơn giữ nguyên.

## F05

**Giữ vé và mở thanh toán** · `FR-F05-01–05`, UC-15/16, BR-13–16/18/20.

| Mã yêu cầu | Nội dung | Ca sử dụng |
| --- | --- | --- |
| `FR-F05-01` | Attendee đã xác minh, chưa bị khóa đặt một vé cho sự kiện Published; kiểm tồn và giới hạn tài khoản nguyên tử. | UC-15 |
| `FR-F05-02` | Hết hạn đơn chưa thanh toán tại mốc 15 phút của server, nhả suất một lần, giữ xác nhận đủ điều kiện đã commit trước hạn; không mất hoặc nhân suất khi cạnh tranh. | UC-15 |
| `FR-F05-03` | Đơn miễn phí, suất và một vé cùng commit; lỗi trước commit không để lại đơn được chấp nhận hoặc suất bị chiếm; retry dùng cùng mã yêu cầu. | UC-15/17 |
| `FR-F05-04` | Server ký checkout SePay BANK_TRANSFER cho đơn trả phí thuộc chủ yêu cầu, chưa hết hạn; dùng invoice duy nhất và giá VND đã lưu, retry không thêm invoice phải trả. | UC-16 |
| `FR-F05-05` | Chủ đơn xem số tiền, hạn server, hướng dẫn VietQR và trạng thái thanh toán/vé từ server; URL quay về không phải bằng chứng thanh toán. | UC-16 |

- Attendee đã xác minh và chưa bị khóa đặt một vé mỗi đơn trong cửa sổ bán `[sales_start, sales_end)` của sự kiện Published. Kiểm tra sức chứa và giới hạn tài khoản trong cùng giao dịch. Tính cả hold chưa hết hạn, đơn đã xác nhận còn giữ suất và vé đã phát.
- Đơn trả phí giữ suất 15 phút theo giờ server. Hết hạn nhả suất chưa xác nhận đúng một lần. Đơn miễn phí ghi đơn, phân bổ và phát một vé trong cùng giao dịch. Nếu giao dịch thất bại, hoàn tác cả ba. Khi thử lại, dùng cùng mã yêu cầu để nhận đúng kết quả.
- Thanh toán qua **SePay Payment Gateway**, một kênh VietQR `BANK_TRANSFER` bằng VND. Tạo checkout ký phía server với mã hóa đơn và số tiền từ đơn đã lưu. Thử lại dùng cùng hóa đơn. Trang quay về hiển thị trạng thái từ server. Xác nhận thanh toán thuộc F06.

## F06

**Xác nhận thanh toán và phát hành vé** · `FR-F06-01–07`, UC-17–19, BR-17–20.

| Mã yêu cầu | Nội dung | Ca sử dụng |
| --- | --- | --- |
| `FR-F06-01` | Xác thực IPN và đối chiếu thành công, mã giao dịch duy nhất, invoice, kênh, tiền tệ và số tiền đúng đơn đã lưu trước khi ghi receipt một lần hoặc cấp quyền nhận vé. | UC-17 |
| `FR-F06-02` | Mỗi đơn miễn phí hoặc trả phí đã xác nhận đủ điều kiện có một QR ký số; phát vé và chuyển Allocation cùng commit, retry dùng lại vé. | UC-17 |
| `FR-F06-03` | Khởi tạo email vé cho chủ vé; lỗi email giữ vé đã phát, gửi lại có quyền dùng cùng vé. | UC-17 |
| `FR-F06-04` | Attendee chỉ liệt kê và mở vé đã phát của mình, gồm sự kiện, loại vé, trạng thái và QR ký số. | UC-18 |
| `FR-F06-05` | Giữ ngoại lệ và bằng chứng cho tiền đã xác nhận nhưng chưa phát vé, trễ/chưa rõ, unmatched/mismatch, chuyển thêm và báo đã trả nhưng thiếu IPN; không phát vé suy đoán. | UC-17/19 |
| `FR-F06-06` | Chỉ Administrator đang hoạt động liệt kê và xem ngoại lệ với bằng chứng cần giải quyết. | UC-19 |
| `FR-F06-07` | Chỉ Administrator đang hoạt động retry phát vé an toàn hoặc ghi khoản hoàn ngân hàng đã thực hiện bên ngoài với receipt, số tiền, thời gian, mã chuyển khoản duy nhất, chứng từ, lý do và bằng chứng báo người trả. Chặn ghi lặp/vượt tiền; trạng thái, nhả suất hợp lệ, tài chính và audit nhất quán; không chuyển tiền trong ứng dụng hoặc tự hủy vé. | UC-19 |

- Xác thực IPN (thông báo thanh toán từ SePay) bằng cơ chế đã cấu hình. Đối chiếu giao dịch duy nhất, hóa đơn, kênh, phương thức, VND và số tiền. Điều kiện trả phí thành công của BR-17 gồm `ORDER_PAID`, `CAPTURED`, `APPROVED`, `PAYMENT` và `BANK_TRANSFER`. IPN lặp lại và khoản chuyển thêm không được phát thêm vé.
- Theo **BR-20 hiện hành**, giao dịch xác nhận hợp lệ đầu tiên phải **commit trước** mốc hết hạn giữ vé và vẫn còn suất được giữ. Tại hoặc sau mốc đó, lưu ngoại lệ thanh toán trễ. PA3 đề xuất dùng lần kiểm tra cuối khi đang giữ lock, hiện còn chờ duyệt. Giữ kết quả mong đợi theo luật PA2 hiện hành.
- Một đơn đủ điều kiện phát đúng một vé QR ký số. Nếu phát vé trả phí lỗi, giữ receipt và suất để Admin thử lại. Sau khi vé được lưu, email lỗi vẫn giữ vé cho chủ đơn trong My Tickets. Thử gửi lại cùng vé.
- Admin xem ngoại lệ như thanh toán trễ, chưa khớp đơn, sai khớp, chuyển thừa hoặc đã xác nhận nhưng chưa phát vé. `FR-F06-07` chỉ cho tài khoản Administrator đang hoạt động thử phát lại an toàn hoặc ghi một khoản hoàn đã thực hiện bên ngoài. Theo BR-19 và AC-F06-07.2–07.5, khoản hoàn phải bằng toàn bộ số tiền biên nhận đã xác thực đủ điều kiện, dù đã khớp hay chưa khớp đơn, chưa có khoản hoàn được ghi nhận trước đó và chưa liên quan vé đã phát. Hồ sơ cần số tiền, thời điểm, mã chuyển khoản duy nhất, chứng từ, lý do và bằng chứng đã báo người trả. Chặn chứng từ trùng, ghi lặp khoản hoàn, hoàn vượt tiền hoặc nhận thêm kết quả tài chính sau một lần giải quyết đã commit. Thử phát lại sau lần phát thành công chỉ trả cùng vé hiện có, không tạo quyền hoặc vé mới.
- Lưu khoản hoàn hợp lệ, nhật ký và việc nhả suất đủ điều kiện trong cùng giao dịch, đúng một lần; UniEvent không gửi lệnh chuyển tiền. Theo PA3 §5.3, chỉ hoàn toàn phần Confirming Receipt đã chọn của đơn đã xác nhận nhưng chưa phát vé mới nhả suất còn giữ. Hoàn biên nhận chuyển thêm dù cùng đơn không nhả suất hoặc chặn phát vé của khoản thanh toán chính còn hợp lệ. Ghi hoàn khoản chính và TX-B phải tuần tự hóa trên cùng đơn/suất: hoàn commit trước thì không phát vé; phát vé commit trước thì không tự giải quyết hoàn hay nhả suất, giữ chứng từ chờ chính sách. Không được vừa phát vé vừa nhả cùng suất. Với biên nhận chưa khớp đơn, không tạo đơn, vé hay suất; với đơn hết hạn đã nhả suất, không nhả lần nữa. Hoàn một phần, nhiều lượt chuyển hoặc biên nhận đã ghi nhận hoàn không được tự đóng ngoại lệ hay ghi nhận thêm tài chính. Giữ chứng từ hoàn bên ngoài để xem xét; chứng từ liên quan vé đã phát/đã dùng được đánh dấu chờ chính sách, không tự hủy vé hoặc đổi quyền vào sự kiện. Mọi nhánh giữ nguyên doanh thu gộp BR-22. Cách lưu chứng từ chờ, biểu diễn trạng thái đơn sau nhả suất và cơ chế khóa còn cần chốt trong contracts.md; các điều kiện từ chối trên đã được PA2 xác định.

## F07

**Check-in và check-out bằng QR** · `FR-F07-01–04`, UC-20–22, BR-21.

| Mã yêu cầu | Nội dung | Ca sử dụng |
| --- | --- | --- |
| `FR-F07-01` | Checker đã đăng nhập chỉ mở scanner trình duyệt điện thoại cho sự kiện được giao. | UC-20/21/22 |
| `FR-F07-02` | Xác thực QR ký số đúng sự kiện và ghi check-in một lần, nguyên tử, cho vé chưa check-in. | UC-20/22 |
| `FR-F07-03` | Xác thực QR ký số và ghi check-out một lần, nguyên tử, sau check-in hợp lệ; MVP không cho vào lại. | UC-21/22 |
| `FR-F07-04` | Hiện kết quả hợp lệ, đã dùng hoặc không hợp lệ cùng thao tác và thời điểm đã ghi liên quan; validation thất bại không đổi tham dự. | UC-22 |

- Checker mở scanner trên điện thoại cho đúng sự kiện được giao. Server kiểm tra quyền, chữ ký QR, sự kiện và trạng thái vé. Chuyển trạng thái theo **chưa check-in → đã check-in → đã check-out**. Mỗi bước chỉ ghi một lần, kể cả khi quét cùng lúc.
- Trả kết quả **hợp lệ**, **đã dùng** hoặc **không hợp lệ** cùng thao tác và giờ liên quan. Quét sai sự kiện hoặc check-out trước check-in là không hợp lệ. Thử vào lại sau check-out là đã dùng. Lỗi mạng cần kiểm tra lại trạng thái server.

## F08

**Dashboard và CSV** · `FR-F08-01–03`, UC-23/24, BR-22, OD-08/09.

| Mã yêu cầu | Nội dung | Ca sử dụng |
| --- | --- | --- |
| `FR-F08-01` | Organiser xem ba chỉ số BR-22 trong đúng phạm vi sự kiện của mình, cập nhật trong giới hạn NFR-05. | UC-23 |
| `FR-F08-02` | Phân biệt loading, empty, unavailable và last-known; Retry thành công lấy snapshot hiện tại theo quyền đang có. | UC-23 |
| `FR-F08-03` | Xuất CSV đúng phạm vi, định dạng cố định và ghi audit trước khi cung cấp file; audit dùng chung thuộc `FR-F01-12`. | UC-24 |

- Organiser xem số vé đã phát, doanh thu gộp từ receipt xác nhận của đơn và tỷ lệ check-in. Doanh thu gồm khoản xác nhận đủ điều kiện dù chưa phát vé, bỏ khoản chuyển thừa, không khớp và vé miễn phí. Hoàn tiền ghi ngoài hệ thống không trừ doanh thu gộp. Tỷ lệ lấy số vé đã từng check-in chia số vé đã phát, làm tròn một chữ số thập phân, mặc định 0,0%.
- Theo ma trận quyền PA2 §4, quyền Administrator riêng lẻ không cấp quyền CSV của Organiser. F08 kiểm tra quyền Organiser độc lập và đúng CLB/sự kiện; có cùng vai trò Organiser nhưng thuộc CLB khác vẫn bị từ chối. Tài khoản nhiều vai trò chỉ dùng những quyền riêng đang có trong đúng phạm vi.
- Cập nhật từ dữ liệu đã commit. Hiển thị khác nhau khi đang tải, chưa có dữ liệu, không lấy được dữ liệu và khi chỉ có bản xem gần nhất. Retry lấy bản mới theo quyền hiện tại.
- Theo AC-F08-02.1 và UC-23 E2, lỗi đọc/tổng hợp lần đầu khi chưa có bản xem phải hiện không lấy được dữ liệu và Retry, không thay bằng các chỉ số 0 giả. Đây là nhánh riêng với lỗi cập nhật khi đã có bản xem gần nhất (AC-F08-02.2).
- CSV mỗi vé đã phát một dòng, đúng phạm vi sự kiện, ghi audit trước khi cho tải. Cột theo thứ tự `ticket_id,event_title,ticket_type,attendee_name,attendee_email,payment_status,issued_at,check_in_at,check_out_at,attendance_state`. UTF-8 BOM, phân cách dấu phẩy, xử lý dấu nháy và chặn công thức trong ô văn bản. Giờ ISO-8601 ở +07:00, để trống giờ chưa có. Không xuất QR hay thông tin xác thực.
- Theo AC-F08-03.2(c), UC-24 E2 và BR-11, lỗi tạo CSV hoặc ghi audit bắt buộc phải hiện thất bại/Retry và không cung cấp file dở dang hay hoàn chỉnh. File chỉ có dòng tiêu đề cũng phải qua bước ghi audit. [Nguồn PA2, §5.4 và §7.23–7.24](../../pa/PA2/T07-PA2.docx)
- Dữ liệu tham chiếu AC-F08-01.1 là một cấu hình kiểm thử riêng: bốn vé đã phát, ba receipt xác nhận 100.000 VND cho vé trả phí, một receipt 50.000 VND cho đơn đã xác nhận nhưng chưa phát vé và hai vé đã từng check-in; kết quả là 4 vé, 350.000 VND và 50,0%. Không đồng nhất cấu hình này với seed Setup v0. Ca kiểm thử so sánh giá trị số theo định dạng hiển thị hiện có và kiểm tra ô CSV là văn bản an toàn, không tự bổ sung quy định về ký hiệu tiền, dấu thập phân hoặc một cách chặn công thức duy nhất.

## Luật và kiểm thử dùng chung

- **BR-11** ghi nhật ký bất biến cho cấp/thu hồi quyền, gán/gỡ checker, khóa/mở khóa tài khoản, vô hiệu hóa tổ chức, tạo/gửi/gửi lại đề xuất, quyết định duyệt, giải quyết ngoại lệ thanh toán và xuất CSV. Ghi người thực hiện, thời điểm, thao tác, đích/phạm vi và kết quả. Lưu cùng giao dịch cho thao tác thay đổi dữ liệu.
- **NFR-02/06/09** kiểm tra quyền ở server, HTTPS/WSS, cookie phiên Secure/HttpOnly/SameSite, bảo vệ CSRF, băm mật khẩu và lưu digest của token xác minh dùng một lần. QR không chứa dữ liệu cá nhân. Log và CSV không chứa bí mật.
- **NFR-03/07** thử màn hình ở 360×800 và 1366×768, kiểm tra nhãn, focus bàn phím, lỗi bằng văn bản và độ tương phản chữ thường ít nhất 4,5:1. Chạy Chrome/Edge desktop, Android Chrome và iPhone Safari. Dùng điện thoại thật cho camera.
- **NFR-01/04/05/08** trên môi trường nghiệm thu PA5 E1, dùng 20 phiên đồng thời, 10 sự kiện, 500 vé giả lập toàn hệ thống và 200 vé trong sự kiện mục tiêu. F07 có ít nhất 95/100 yêu cầu quét đã giải mã mỗi trình duyệt điện thoại trên 4G trả kết quả trong 2 giây. F06 phát vé và khởi tạo gửi email trong 60 giây cho mỗi ca trong 20 ca thanh toán đủ điều kiện. F08 hiện từng cập nhật trong 5 giây cho 20 cập nhật trên kết nối đang hoạt động. Kiểm tra 20 yêu cầu tranh suất cuối và 20 IPN lặp để xác minh tồn vé và tính duy nhất.
- **NFR-10** trước nghiệm thu PA5, sao lưu có bảo vệ và phục hồi vào PostgreSQL riêng trong 60 phút. So số bản ghi tổ chức, quyền, đơn, receipt, vé, tham dự và nhật ký.
- **PA4** ghi kế hoạch, kỹ thuật thiết kế test, danh sách ca, đặc tả chi tiết và ma trận nối đủ 47 FR với ít nhất một ca mỗi FR. Nhóm đã phân 20 ca chi tiết theo tính năng. Test Plan có phạm vi, cấp/loại test, môi trường, dữ liệu, tiêu chí vào/ra, lịch, rủi ro và cách báo lỗi. Hồ sơ có đóng góp đủ 100%, bằng chứng và log AI. Ghi kết quả chạy thực tế ở PA5.
