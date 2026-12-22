# Huy — Đề xuất, duyệt và rà nghiệp vụ PA5

Mục tiêu là có kết quả truy vết được cho F02/F03 và một sự kiện Published để nhóm chạy vé → tham dự → báo cáo. Huy giữ vai trò Organiser trong lượt thường. Kiệt thao tác Approver theo kịch bản của Huy. Nguồn chi tiết: [F02](../../test/F02.md), [F03](../../test/F03.md), [F06](../../test/F06.md) và [hợp đồng](../../design/contracts.md).

## 1. Chuẩn bị lượt chạy

1. Lấy Run ID, SHA Web/API và giờ từ [Học](hoc.md). Đăng nhập Microsoft trường trên [E1](https://unievent-t07.vercel.app/login), vào `/proposals`. Xác nhận Organiser của `E1-119-CLUB`. Nhờ [Kiệt](kiet.md) mở `/reviews` trong profile riêng và xác nhận Approver thuộc `E1-119-UNIT`. Nếu thiếu quyền thì chuyển cho Học kiểm, dùng demo để tập trước và lưu kết quả theo nhãn `E1 demo`.
2. Tạo các đề xuất thử có tên theo Run ID và hậu tố `MAIN`, `REJECT`, `CANCEL`, `BOUNDARY`. Dùng poster giả lập, sức chứa và khung giờ ghi trước. Chừa đủ thời gian trước giờ mở bán để Kiệt cấu hình vé. Dùng một fixture khác cho các ca sát giờ hoặc thay đổi quyền.
3. Chuẩn bị profile Guest để kiểm catalogue và tài khoản thử đúng/sai đơn vị hoặc CLB nếu Học đã cấp. Ghi đủ bản đồ `eventId`, CLB, đơn vị duyệt và mục đích. Chỉ dùng dữ liệu đã được nhóm duyệt cho lượt kiểm thử.

## 2. Chạy luồng chính với Kiệt

| Bước | Ai và làm gì | Kết quả để ghi |
| --- | --- | --- |
| 1. Tạo và sửa Draft | **Huy** mở `/proposals/new`, nhập trường bắt buộc và poster, lưu. Mở lại sau reload, sửa địa điểm và lưu. **Guest** kiểm catalogue. | `TC-F02-01/05`, trạng thái Draft, ID, người tạo/tuyến duyệt giữ nguyên và Guest chưa thấy sự kiện. |
| 2. Gửi vòng 1 | **Huy** bấm Gửi duyệt và xác nhận. **Kiệt** mở `/reviews`, vào đúng đề xuất. | `TC-F02-08`, `TC-F03-01/03`. Một mục trong queue đúng đơn vị, vòng 1, thông tin theo bản đã gửi và các loại vé nếu đã cấu hình. |
| 3. Yêu cầu chỉnh sửa | **Kiệt** chọn Yêu cầu chỉnh sửa, thử thiếu nội dung, sau đó nhập lý do giả lập rõ ràng và xác nhận. | `TC-F03-07/08`. Lần thiếu nội dung không tạo quyết định. Lần hợp lệ kết thúc vòng 1 và Huy thấy nội dung cần sửa. |
| 4. Gửi lại | **Huy** sửa đề xuất. Kiệt đối chiếu phần đã gửi trước khi Huy gửi lại. **Huy** gửi vòng 2 sau khi kiểm nội dung. Hai vai mở lịch sử. | `TC-F02-10`, `TC-F03-11`. Vòng 2 xuất hiện đúng một lần, vòng 1 giữ nguyên quyết định và lý do. Tách bằng chứng nháp và bản đã gửi. |
| 5. Duyệt | **Kiệt** chọn Duyệt cho vòng hiện tại. **Huy** tải lại đề xuất. | `TC-F03-05/10`. Một quyết định được ghi, đề xuất là Approved và không còn trong queue chờ. Ca quyết định lặp/vòng cũ dùng fixture riêng và có ảnh lịch sử không đổi. |
| 6. Vé và công bố | **Kiệt** kiểm loại vé trong phiên Organiser được cấp đúng CLB hoặc hướng dẫn Huy thao tác. **Huy** công bố sau khi vé hợp lệ. **Guest** mở catalogue và trang chi tiết. | `TC-F02-12/13/22`. Ghi trạng thái trước/sau, vé hợp lệ, sự kiện xuất hiện trên catalogue và lịch sử giữ nguyên khi kiểm công bố lặp. Biến thể thiếu/sai vé chạy trước trên `BOUNDARY`. Bàn giao URL sự kiện và mốc mở bán cho Minh. |

Ghi ảnh danh sách, chi tiết và lịch sử ở mỗi mốc thay đổi. Nếu thiếu biến thể tại/thời điểm sau khóa cấu hình vé của `TC-F02-12`, chỉ ghi kết quả biến thể thực chạy và giữ phần còn lại Blocked.

## 3. Chạy biến thể và rà nghiệp vụ

- **Form và biên** — `TC-F02-02/03/04/06/09/19/24/27`. Thử thiếu từng trường, ngày không hợp lệ, sức chứa sai, poster đúng 5 MiB và vượt 1 byte theo đặc tả. Kiểm hủy nháp hoặc hủy sửa giữ bản đã lưu. Ghi số byte thực, lỗi UI/HTTP, số bản ghi và dữ liệu sau reload. Với ca `TC-F02-24`, dùng cả Draft và Changes Requested.
- **Từ chối và hủy** — `TC-F02-11/17/23`, `TC-F03-06/08/18`. Dùng fixture `REJECT` để thử từ chối có và thiếu lý do, rồi tạo đề xuất mới và đối chiếu lịch sử cũ còn nguyên. Dùng `CANCEL` để bấm hủy xác nhận gửi/quyết định và ghi queue, vòng, lịch sử trước/sau.
- **Phạm vi và lịch sử** — `TC-F02-07/14/15/16/18/21`, `TC-F03-02/04/09/13/14/15/17`. Dùng tài khoản và tổ chức thử đã được cấp. So màn hình của đúng CLB/đơn vị và tài khoản ngoài phạm vi. Kiểm queue rỗng, tìm lịch sử theo tiêu đề hợp lệ/không khớp, quyền tự duyệt và lịch sử không đổi khi bị từ chối. Thiếu fixture sai phạm vi hoặc tài khoản khóa/thu hồi thì ghi rõ điều kiện còn thiếu.
- **Lỗi và đồng thời** — `TC-F02-20/25/26/28`, `TC-F03-12/16/19`. Thử trạng thái unavailable/Retry trên fixture và kết nối thử được kiểm soát. Đối chiếu kết quả đã có ở PostgreSQL E2E cho rollback audit, đua công bố và đua quyết định. Nếu cần chạy lại fault injection, dùng local/CI với DB cô lập. Ghi biến thể, thứ tự commit và số vòng/quyết định/audit thực tế.
- **Ngoại lệ F06** — cùng [Minh](minh.md) đọc `DT-F06-01` và các ca F06 được chọn trước khi chạy sandbox. Với mỗi dòng ngoại lệ, viết Expected gồm điều kiện, trạng thái đơn, biên nhận, vé, suất giữ, ngoại lệ/audit và tác động doanh thu. Rà BR-19/20/22 cho hoàn đủ, chuyển thừa và ranh giới thời gian. Mốc kết luận dựa trên thời điểm commit và bằng chứng hệ thống.

## 4. Gửi lại cho Học

```text
Run ID | TC/biến thể | E1 ordinary/demo/local/CI | SHA | Giờ GMT+7
Vai trò + CLB/đơn vị | Fixture | Bước | Expected | Actual + HTTP/UI
Pass/Fail/Blocked | Ảnh/log đã che dữ liệu | Defect/trace ID | Pending + người xử lý
```

- [ ] Bàn giao `eventId`, URL công khai, CLB, thời gian bán, loại vé và người chạy bước tiếp theo cho Kiệt/Minh. Báo Học trạng thái chuỗi xuyên suốt.
- [ ] Đối chiếu số ca với bảng PA4. Snapshot cũ có 5 ca F02 Pass đầy đủ và 4 ca F02 chỉ có kết quả một phần. Giữ bằng chứng lịch sử và gắn Run ID mới cho retest. Pass khi đủ biến thể, Fail khi đã quan sát sai, Blocked/Pending khi thiếu bước hoặc điều kiện.
- [ ] Gửi đoạn quay đề xuất → duyệt → công bố, mốc thời gian cho video, nội dung slide yêu cầu/nghiệp vụ, link issue/PR đóng góp, giờ công và các lần dùng AI đáng kể kèm cách kiểm chứng. Che thông tin người thật, cookie, QR và bí mật trong ảnh/log.
