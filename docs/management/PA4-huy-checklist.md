Viết cho: Huy, Học, Kiệt và Minh, để rà tiêu chí và bàn giao phần PA4 của Huy.

# Đối chiếu và bàn giao PA4 của Huy

**Ảnh chụp PA4.2 ngày 01/12:** giữ bảng và bằng chứng lịch sử bên dưới. Kết quả rà PA4.3 hiện tại, bản sửa local và đối chiếu 47 FR nằm trong [báo cáo review #114](PA4-huy-review.md). Không dùng trạng thái Draft/chờ review hoặc số ca trong ảnh chụp này để thay cho trạng thái GitHub hiện hành.

Cập nhật ngày **01/12/2026, GMT+7**. Thứ tự rà: [issue #72](https://github.com/UniEvent-T07/UniEvent/issues/72) và [PR #81](https://github.com/UniEvent-T07/UniEvent/pull/81), rồi [#87](https://github.com/UniEvent-T07/UniEvent/issues/87), [#89](https://github.com/UniEvent-T07/UniEvent/issues/89), [#100](https://github.com/UniEvent-T07/UniEvent/issues/100). Mốc đối chiếu GitHub là commit `97ca263`; bảng này ghi thêm các sửa tài liệu độc lập của đợt rà PA4.2 tiếp theo. Trạng thái commit/review mới nhất được kiểm trên PR.

**Đã rà nội dung** nghĩa là đã đọc ca, dữ liệu và kết quả mong đợi với nguồn yêu cầu. **Còn chờ xác nhận** là điểm nối hoặc nhận xét của chủ phần liên quan chưa được chốt. **Chưa thực thi** nghĩa là chưa có kết quả chạy ứng dụng ở PA5. Các trạng thái này được ghi riêng; số ca và checker không thay cho nghiệm thu nghiệp vụ. Bảng dưới đây hỗ trợ review, không cập nhật checkbox/đóng issue hoặc quyết định merge.

## Nguồn và phạm vi

- [PA2 SRS](../../pa/PA2/T07-PA2.docx), §§5.1, 5.3, 5.4 và 7: FR/AC F02, F03, FR-F06-07; UC-09–13/19; BR-02–07/11/12/19/22. SHA-256: `0ee05a5f6bfd77c4c11dff561751ae87154c163e8b1fda8caa75dd34f53a7a72`.
- [PA3](../../pa/PA3/T07-PA3.docx), §5.3 và mô tả TX-B: biên nhận xác nhận được chọn, suất còn giữ và tuần tự hóa ghi hoàn/phát vé. SHA-256: `1c1c7ccfe1caec98b22aab39bb8491fa3b168decb82781878f006d8a2d5f62cd`. Các lựa chọn biểu diễn/khóa vẫn phải theo xác nhận ở contracts.
- [Đặc tả rút gọn](../requirements/UNIEVENT-SPEC.md), [glossary](../../GLOSSARY.md), [contracts](../design/contracts.md), [kế hoạch](PA4-phan-cong.md) và [quy ước ca kiểm thử](../test/README.md). Giữ tiêu đề/cột mục 1–5 theo template; nội dung Fxx viết bằng tiếng Anh.
- Huy phụ trách F02/F03 và ca ngoại lệ BR-19. Minh sở hữu bộ F06 và phương pháp kiểm thử. Đợt này không làm code PA5, không sửa ca F01/F08 hoặc phần scanner F07, không đổi PA2/PA3/ADR và không tạo TRACEABILITY bằng tay.
- Bộ ca đã rà: **F02 28 ca/6 FR/hai đặc tả; F03 19 ca/7 FR/hai đặc tả; F06 21 ca/7 FR/bốn đặc tả của cả bộ**, trong đó TC-F06-04 là đặc tả ngoại lệ Huy bàn giao. Không cộng lại phần đã được Minh gộp thành đóng góp mới.

## 1. Issue #72 và PR #81

| Tiêu chí hoặc nhận xét | Nội dung và bằng chứng đã rà | Phần còn chờ |
| --- | --- | --- |
| #72: review GLOSSARY trong PR #68 trước 26/11, 22:00. | GitHub ghi [Huy APPROVED PR #68](https://github.com/UniEvent-T07/UniEvent/pull/68#pullrequestreview-6057011336) tại `ae402b0` lúc 18:46 ngày 25/11, trước hạn; danh sách file PR có GLOSSARY.md. Review không có nhận xét chữ riêng cho glossary. Đã rà lại thuật ngữ hiện tại: một Event xuyên suốt các vòng, Review Round tối đa một quyết định, khóa cấu hình độc lập công bố, Payment Receipt có thể chưa khớp đơn, Confirming Receipt là khoản đầu tiên đủ điều kiện. Bổ sung rõ ngoại lệ chưa khớp đơn trong định nghĩa Payment Exception để khớp receipt/contracts. | Không có quyết định thuật ngữ mới cần Huy chọn trong phạm vi này. Kiệt tiếp tục xác nhận ánh xạ trường/biểu diễn triển khai ở contracts. |
| #72: F02 phủ FR-F02-01–06, bảng trạng thái, hai ca chi tiết và công bố khi vé hợp lệ. | [F02 mục 3–5](../test/F02.md#3-decision-tables): DT-F02-01; TC-F02-04 poster 5 MiB; TC-F02-10 gửi lại giữ lịch sử; TC-F02-12/13 công bố hợp lệ/từ chối; TC-F02-28 công bố đồng thời. Mục 3 dưới đây đối chiếu đủ 12 AC. | Review bản cuối và điểm nối F04; chưa chạy các ca trên sản phẩm. |
| #72: F03 phủ FR-F03-01–07, bảng quyết định, hai ca chi tiết và hai người duyệt cùng vòng. | [F03 mục 3–5](../test/F03.md#3-decision-tables): DT-F03-01; TC-F03-05 duyệt hợp lệ; TC-F03-09 từ chối sai đơn vị/tự duyệt/thiếu vai trò; TC-F03-12 yêu cầu bằng chứng B chờ cùng khóa trước commit A. Mục 3 dưới đây đối chiếu đủ 14 AC. | Tài khoản Approver thứ hai, điểm nối vòng hiện tại, barrier và bằng chứng chạy. |
| #72: nháp ca BR-19 và gửi Minh gộp. | [Bàn giao ở #72](https://github.com/UniEvent-T07/UniEvent/issues/72#issuecomment-7188390182), [bàn giao đầy đủ ở #74](https://github.com/UniEvent-T07/UniEvent/issues/74#issuecomment-7257751975), [Minh xác nhận](https://github.com/UniEvent-T07/UniEvent/issues/72#issuecomment-7259149087). [TC-F06-04](../test/F06.md#tc-f06-04) đã được Minh gộp qua PR #80; giữ dữ liệu riêng 100.000 VND, không dùng số tiền seed mặc định làm oracle. | Minh rà lại các ghi chú của bản cuối; không cần viết một ca chi tiết trùng TC-F06-04. |
| #72: ghi điểm nối F01/F04 còn cần chốt vào issue. | [Comment của Huy ở #72](https://github.com/UniEvent-T07/UniEvent/issues/72#issuecomment-7258514814) đã ghi tài khoản/tuyến duyệt, audit fault, cấu hình vé, giờ server và Allocation. Mục 6 của F02/F03/F06 và mục 4 dưới đây cập nhật trạng thái từng điểm. | Các xác nhận mới vẫn chờ đúng chủ phần; không tự coi đề xuất của Huy là đồng thuận. |
| PR #81: đồng bộ BR-12 với PR #82 và mô tả dữ liệu F02/F03 đọc. | [Giao thức F04 đề xuất](../test/F02.md#proposed-f04-read-and-fixture-protocol-shared-with-pr-82) ghi `id/eventId/name/priceVnd/quantity/perAccountLimit/salesStart/salesEnd` và các trường Event. TC-F02-12 nay ghi đủ trước/đúng/sau khóa trong cả phân hoạch, danh sách và hành động/kết quả. Approved có cấu hình hợp lệ vẫn công bố tại/sau khóa. | Kiệt xác nhận loader, read/API mapping, helper kiểm cấu hình và cơ chế giờ; các đề xuất vẫn được đánh dấu chờ. |
| PR #81: bổ sung công bố đồng thời. | TC-F02-28 theo UC-13 A1/E2: hai phiên cùng Event, đảo yêu cầu thắng ở hai lượt, có bằng chứng tranh khóa và một chuyển trạng thái đã commit. Yêu cầu còn lại nhận trạng thái đã công bố, không báo một lần thành công mới. | Cách trả response cụ thể và công cụ tạo cạnh tranh thuộc hợp đồng/triển khai PA5. Thiếu bằng chứng thì ca Pending. |
| PR #81: cập nhật fixture/audit và giữ quyết định dùng chung khi giải quyết xung đột. | Main `37269f6` đã có PR #79, `rcpt_unmatched`/`pex_unmatched`; giữ quyết định F07 tạo Attendance Record ở check-in hợp lệ đầu tiên và ghi chú fixture. [Học đã đồng ý](https://github.com/UniEvent-T07/UniEvent/pull/81#pullrequestreview-6124471496) trigger audit có điều kiện trên DB test riêng. Giữ log AI của main và nhánh. | Học cung cấp fixture còn thiếu và fault controls. Test session của Setup v0 không chứng minh thao tác F02/F03/F06 bằng phiên cũ. |
| PR #81: biên nhận được chọn và cạnh tranh hoàn/phát vé. | TC-F06-20/21 phân biệt hoàn khoản chính/khoản chuyển thêm và hai thứ tự commit. [Minh đã approve nội dung này tại 67b4769](https://github.com/UniEvent-T07/UniEvent/pull/81#pullrequestreview-6114389847); phần luật giữ nguyên trên nền 97ca263. | Approval cũ đã bị dismiss sau push. Biểu diễn Reservation/Allocation, khóa chung và lưu/tra cứu chứng từ chờ vẫn cần Kiệt/Minh; không phê duyệt thay ADR đang Proposed. |
| PR #81: checker và review đúng bản mới. | CI `46645186150` đã pass trên 97ca263. Đợt rà này kiểm riêng cây chỉ chứa thay đổi PA4 của Huy và các nội dung đã commit; số liệu ở mục 5. | Chưa có review/approval trên 97ca263 khi lấy snapshot. Sau sửa cần review đúng commit mới; chưa chuyển Ready hoặc merge. |

## 2. Issue #87, #89 và #100

| Issue và tiêu chí | Bằng chứng nội dung | Kết luận trong phạm vi Huy |
| --- | --- | --- |
| #87: hai ca chi tiết về Draft/poster và gửi lại; ca công bố khi vé hợp lệ. | [TC-F02-04](../test/F02.md#tc-f02-04) dùng 5.242.879/5.242.880/5.242.881 byte và gọi API trực tiếp để từ chối ảnh quá cỡ. [TC-F02-10](../test/F02.md#tc-f02-10) kiểm n + 1, người/thời gian gửi mới và lịch sử cũ không đổi. TC-F02-12/13/28 kiểm công bố hợp lệ, từ chối và cạnh tranh. | Đã rà nội dung. Đã làm rõ đúng mốc khóa ở TC-F02-12 và dữ liệu cấu hình lỗi/đối chứng ở TC-F02-13. Không thay đổi oracle nghiệp vụ. |
| #87: đối chiếu FR/TC, checker không lỗi và liên kết PR/kết quả. | Sáu FR và 12 AC có ca tương ứng ở mục 3; checker trên cây đã tách không có error. PR #81 và issue #87 đã tham chiếu nhau trong nội dung; checklist này lưu kết quả và phạm vi. | Phần chuẩn bị tài liệu độc lập đã có. Review/điểm nối còn chờ; không tự tick hoặc đóng issue. |
| #89: hai ca chi tiết duyệt hợp lệ và từ chối quyền/tự duyệt; chỉ một quyết định mỗi vòng. | [TC-F03-05](../test/F03.md#tc-f03-05), [TC-F03-09](../test/F03.md#tc-f03-09), TC-F03-12 và giao thức tranh khóa ở mục 6. Duyệt không làm Event thành Published; tự duyệt bị chặn cho cả ba loại quyết định. | Đã rà nội dung, giữ nguyên đặc tả chi tiết và luật BR-02–06. Phương pháp tranh khóa đã được Minh xác nhận, triển khai/chạy chưa có. |
| #89: đối chiếu FR/TC, checker không lỗi và liên kết PR/kết quả. | Bảy FR và 14 AC có ca tương ứng ở mục 3; PR #81 liên quan #89; kết quả kiểm ở mục 5. | Phần chuẩn bị tài liệu độc lập đã có. Còn tài khoản/điểm nối và review bản cuối. |
| #100: một ca Admin giải quyết ngoại lệ có chứng từ và AuditLog. | TC-F06-04 có hai yêu cầu thiếu riêng từng chứng từ, một hoàn toàn phần, replay, mã/chứng từ trùng trên ngoại lệ thứ hai và lỗi audit thật. Kết quả kiểm khoản hoàn/audit/nhả suất nguyên tử và doanh thu gộp không đổi. | Nội dung Huy đã bàn giao và Minh đã gộp. Giữ nguyên ca chi tiết; phương pháp trigger đã được Học đồng ý, chưa có fault hook hoặc kết quả chạy. |
| #100: đối chiếu biên nhận được chọn, cạnh tranh hoàn/phát vé, xác nhận còn chờ và bàn giao Minh. | TC-F06-20: hoàn biên nhận chuyển thêm cùng Reservation giữ suất và quyền phát vé của khoản chính. TC-F06-21: hoàn thắng thì không phát vé; phát vé thắng thì không nhả suất hoặc tự đóng hoàn, giữ chứng từ chờ chính sách. Lịch sử bàn giao và review đã dẫn ở mục 1. | Đã rõ luật/kết quả mong đợi theo PA2 và PA3 §5.3. Còn xác nhận biểu diễn/khóa/lưu chứng từ và Minh review bản cuối. |

## 3. Đối chiếu AC với ca có dữ liệu và kết quả mong đợi

Các mã AC được đọc từ PA2 DOCX. Bảng ghi phạm vi thiết kế đã rà; mọi ca dưới đây vẫn chưa có kết quả thực thi PA5 trong đợt này. Ma trận 47 FR của toàn nhóm tiếp tục do Học sinh ở PA4.3.

### F02 — sáu FR, 12 AC

Ca và đặc tả nằm trong [F02](../test/F02.md#4-list-of-test-cases).

| AC | TC-F02 tương ứng | Điểm đã đối chiếu |
| --- | --- | --- |
| AC-F02-01.1 | 01, 04 | Một Draft của đúng CLB, người/thời điểm tạo; poster hợp lệ tại biên được chấp nhận. |
| AC-F02-01.2 | 02, 03, 04 | Thiếu từng trường, giờ/sức chứa/định dạng/kích thước sai bị từ chối; không lưu Draft lỗi. |
| AC-F02-02.1 | 05, 10, 19, 24 | Sửa Draft/Changes Requested đúng phạm vi, giữ metadata/tuyến và ràng buộc vé. |
| AC-F02-02.2 | 06, 07, 11, 24 | Chặn sai trạng thái/phạm vi hoặc sửa làm sai sức chứa/lịch vé; bản lưu không đổi. |
| AC-F02-03.1 | 08 | Lần gửi 1, người/thời gian gửi và đúng một mục ở hàng đợi đúng đơn vị. |
| AC-F02-03.2 | 11, 16 | Gửi lại Submitted không thêm vòng; tuyến thiếu/không hoạt động bị chặn. |
| AC-F02-04.1 | 10 | Gửi lại Changes Requested tạo vòng n + 1, giữ các quyết định trước. |
| AC-F02-04.2 | 11, 17 | Rejected không gửi lại; lần thử mới dùng một Event khác. |
| AC-F02-05.1 | 10, 14 | Danh sách/trạng thái của đúng CLB và lịch sử quyết định được giữ. |
| AC-F02-05.2 | 15, 21 | Đọc trực tiếp trạng thái/lịch sử ngoài phạm vi hoặc sau mất quyền bị từ chối. |
| AC-F02-06.1 | 12, 22, 25 (đối chứng), 28 | Approved có cấu hình hợp lệ công bố; gọi lại/tranh chấp không tạo chuyển trạng thái mới. |
| AC-F02-06.2 | 07, 13, 21 | Chặn chưa duyệt, thiếu/cấu hình vé sai và sai quyền; không lộ lịch sử riêng. |

TC-F02-09/18/20/23/26/27 bổ sung biên thời gian, quyền tạo, rollback audit, hủy xác nhận, lỗi đọc/Retry và bỏ thay đổi chưa lưu theo BR/UC. Không thay chúng thành bằng chứng cho ca cạnh tranh TC-F02-28.

### F03 — bảy FR, 14 AC

Ca và đặc tả nằm trong [F03](../test/F03.md#4-list-of-test-cases).

| AC | TC-F03 tương ứng | Điểm đã đối chiếu |
| --- | --- | --- |
| AC-F03-01.1 | 01, 17 | Chỉ đề xuất Submitted của đơn vị được cấp quyền, đúng một lần và đủ thông tin lần gửi. |
| AC-F03-01.2 | 02 | Hàng đợi tải thành công nhưng không có mục đủ điều kiện hiện trạng thái rỗng. |
| AC-F03-02.1 | 03 | Nội dung đã gửi, quyết định cũ và cấu hình vé có/không có dữ liệu. |
| AC-F03-02.2 | 04 | Đọc chi tiết của đơn vị khác bị chặn mà không lộ nội dung. |
| AC-F03-03.1 | 05 | Một quyết định Approved, một audit, Event chưa Published. |
| AC-F03-03.2 | 09, 10 | Chặn tài khoản đồng thời tổ chức CLB gửi hoặc vòng đã quyết định; không ghi đè. |
| AC-F03-04.1 | 06 | Rejected có lý do được lưu và rời hàng đợi. |
| AC-F03-04.2 | 08, 09 | Chặn thiếu lý do hoặc tự quyết định Reject, không thêm quyết định. |
| AC-F03-05.1 | 07 | Changes Requested có mô tả và kết thúc vòng đang chờ. |
| AC-F03-05.2 | 08, 09 | Chặn thiếu mô tả hoặc tự quyết định Request Changes. |
| AC-F03-06.1 | 11, 15 | Hai người đọc đúng quyền thấy đủ lịch sử hai vòng; người ngoài phạm vi bị chặn. |
| AC-F03-06.2 | 12 | Hai yêu cầu tranh cùng vòng chỉ commit một quyết định; giữ lịch sử và trả trạng thái hiện hành. |
| AC-F03-07.1 | 13, 17 | Tìm theo tiêu đề chỉ trả quyết định ở đơn vị còn quyền. |
| AC-F03-07.2 | 14 | Không có tiêu đề khớp hiện kết quả rỗng, không đổi dữ liệu. |

TC-F03-16/18/19 bổ sung lỗi audit, hủy trước quyết định và lỗi truy xuất/Retry; không lấy lỗi đọc làm kết quả rỗng thành công.

### FR-F06-07 — phần ngoại lệ Huy bàn giao trong bộ của Minh

Ca nằm trong [F06](../test/F06.md#4-list-of-test-cases). Bốn đặc tả chi tiết là của cả bộ F06; TC-F06-04 là phần Huy được giao.

| AC | TC-F06 tương ứng | Điểm đã đối chiếu |
| --- | --- | --- |
| AC-F06-07.1 | 03 (Minh) | Thử phát lại quyền hợp lệ tối đa một Ticket và có audit; phần này do Minh sở hữu. |
| AC-F06-07.2 | 04, 15, 20, 21 | Một hoàn toàn phần đủ chứng từ/audit, chỉ nhả suất còn giữ đủ điều kiện; unmatched/expired không tạo hoặc nhả thêm suất, gross không đổi. |
| AC-F06-07.3 | 04, 15 | Chặn thiếu chứng từ, mã/chứng từ trùng, lặp giải quyết hoặc vượt tiền; không lưu một phần. |
| AC-F06-07.4 | 15 | Hoàn một phần/chia lượt/biên nhận đã hoàn không tự đóng, chứng từ ngoài vẫn được giữ để xem xét. |
| AC-F06-07.5 | 16, 21 (phát vé thắng) | Vé đã phát/đã dùng giữ nguyên quyền vào; chứng từ được giữ với trạng thái chờ chính sách, không tự đóng hoàn. |

## 4. Xác nhận còn chờ và người xử lý

| Người | Điều đã có bằng chứng | Xác nhận/đầu ra còn cần | Phân biệt PA4 và PA5 |
| --- | --- | --- | --- |
| Học | Đã xác nhận danh sách tài khoản/tuyến seed và đồng ý phương pháp trigger audit theo action/target trên DB test riêng. Main có unmatched fixture và test phiên sau khóa tài khoản. | Bổ sung Organiser thuần thứ hai CLB A, Approver thứ hai đơn vị A không có quyền Organiser CLB A, Approver chỉ thuộc B, CLB thiếu tuyến và CLB trỏ đơn vị bị vô hiệu; cung cấp fault controls và kiểm quyền hiện tại cho thao tác nghiệp vụ. | Phương pháp/nguồn fixture được ghi trong Docs; tạo dữ liệu/hook và chạy thực tế thuộc PA5. Fixture riêng 100.000 VND được Minh xác nhận, khác mức 50.000 VND của seed chung. |
| Kiệt | PA2 BR-12 đã chốt luật giờ khóa; bản PR #82 dùng cùng luật. F02/F03 đã ghi đề xuất trường nguồn, nạp/đọc dữ liệu và giờ server. | Xác nhận loader/read/API mapping và helper BR-12; cách tạo cấu hình đầu vào lỗi cho TC-F02-13 mà vẫn giữ DB guard; cách đo giờ đúng biên; đọc/nhả Allocation, biểu diễn Reservation sau hoàn và khóa chung hoàn/TX-B. | Luật/kết quả mong đợi đã rõ; giao diện cụ thể và quyết định thiết kế còn chờ. Triển khai/đo bằng chứng thuộc PA5. |
| Minh | Đã xác nhận phương pháp tranh khóa TC-F03-12, hai request thiếu riêng chứng từ, fixture riêng 100.000 VND và gộp TC-F06-04. Đã approve TC-F06-20/21 trên commit cũ. | Rà bản tài liệu mới; xác nhận cách nhận diện chứng từ trùng, lookup/lưu chứng từ chờ nếu vé đã phát và kế hoạch bằng chứng TC-F02-28/TC-F06-21. | Không phải xác nhận lại luật PA2; cần thống nhất cách kiểm/chỗ lưu rồi triển khai và thực thi PA5. |
| Huy | Đã rà nội dung, mã AC/FR và giới hạn phép kiểm của phần được giao. | Xử lý phản hồi đúng phạm vi sau khi chủ phần trả lời; giữ các quyết định chưa chốt ở trạng thái chờ. | Không tự phê duyệt thay người phụ trách, không bắt đầu code PA5 hoặc merge trong đầu việc này. |

## 5. Kiểm tra bản tài liệu đã tách

| Phép kiểm | Kết quả và phạm vi |
| --- | --- |
| `node scripts/test-cases.mjs` trên cây chỉ chứa nội dung PR và phần sửa PA4 này | Exit 0: **39/47 FR, 118 ca, 15/20 đặc tả, 0 lỗi/4 cảnh báo**. Bốn cảnh báo do F04/F05 chưa nằm trong nhánh này. |
| `node scripts/test-cases.mjs --strict` trên cùng cây | Exit 1: bốn lỗi tương ứng file/FR F04/F05 ngoài phạm vi. Chưa phải kết quả chốt bộ PA4 toàn nhóm. |
| Checker ở checkout local | **39/47 FR, 126 ca, 15/20 đặc tả, 0 lỗi/4 cảnh báo**; gồm ca F01/F08 local ngoài PR. Không dùng tổng local làm tổng PR. |
| Kiểm cấu trúc và nguồn bổ sung | Đạt: **51 liên kết file/anchor**, **67 mã FR/AC duy nhất** được dẫn khớp PA2 và **31 dòng ánh xạ AC** có ca hiện hữu (12 F02, 14 F03, 5 của FR-F06-07). Giữ tiêu đề/cột template, toàn bộ ID ca và các đặc tả chi tiết cũ; nguồn DOCX và file/hunk local ngoài phạm vi được bảo toàn. |
| CI đã có | [Run 46645186150](https://github.com/UniEvent-T07/UniEvent/actions/runs/46645186150) SUCCESS tại **97ca263**, gồm nền Setup v0 và checker. Kết quả này áp dụng commit đó; bản sửa phát sinh phải được kiểm riêng. |

Đợt rà chỉ hoàn thiện thiết kế và bằng chứng bàn giao PA4. Không có kết quả chạy nghiệp vụ, database local, staging, SePay live hoặc điện thoại. Chưa có phản hồi mới trên PR khi lấy snapshot. Checklist và các liên kết phục vụ lần review tiếp theo; các issue vẫn mở cho tới khi được xử lý theo quy trình nhóm.
