# Học — Điều phối PA5, E1, F01 và F08

Mục tiêu là khóa được bản nộp có thể kiểm tra lại. Học chốt môi trường và quyền cho nhóm, chịu trách nhiệm F01/F08 và #160, phối hợp Minh xác nhận #156, rồi ghép bằng chứng theo mẫu PA5. Dùng [đặc tả](../../requirements/UNIEVENT-SPEC.md), [F01](../../test/F01.md), [F08](../../test/F08.md) và [Google Docs PA5](https://docs.google.com/document/d/16VHuiRG2JEUzchV-FUcGrr9mQlEiRuWvr9PC7Xi4x4w/edit?tab=t.0) làm nguồn đối chiếu.

## 1. Mở lượt E1 cho cả nhóm

1. Trên Render và Vercel, ghi SHA và link deploy đang phục vụ [E1](https://unievent-t07.vercel.app). Kiểm `GET /api/health` và `/api/events` trả 200 qua Web. Guest mở My Tickets bị yêu cầu đăng nhập, API trả 401. `/dev-login` trên E1 trả 404. Snapshot kiểm tra ngày 21/12/2026 ghi Render Live và Vercel Success tại `7e54180`, 10/10 migration và 8/8 nhóm smoke demo. Chụp lại nếu deploy đã đổi.
2. Đăng nhập Microsoft bằng tài khoản quản trị thường. Mở màn hình **Tổ chức** và **Cấp quyền** để đối chiếu `E1-119-CLUB` → `E1-119-UNIT`. Kiểm Huy có Organiser đúng CLB. Nhờ Kiệt xác nhận tài khoản Microsoft trường rồi cấp Approver cho đúng đơn vị nếu còn thiếu. Minh cần Attendee và một tài khoản/fixture đối chứng riêng cho #156. Huy gán Checker theo sự kiện cần kiểm, sau khi xác nhận tài khoản với Minh và Kiệt.
3. Chia hai lượt rõ ràng. **E1 ordinary** dùng tài khoản Microsoft và sự kiện kiểm thử được nhóm đồng ý. **E1 demo** dùng sáu tài khoản và dữ liệu tách riêng để diễn tập, quay video hoặc thử reset. Mỗi vai trò dùng một profile trình duyệt. Hẹn giờ chạy cùng nhau, thống nhất tên `PA5-<ngày>-<lượt>`, `eventId`, người giữ mỗi vai trò và người được reset. Dừng luồng demo trước khi reset, tải lại các profile sau reset và ghi ID lượt mới.
4. Kiểm điều kiện thanh toán với Kiệt và Minh. Xác nhận kênh SePay **sandbox**, biến cấu hình hoạt động trên đúng môi trường và đường IPN được nhóm cho phép. Ghi có/thiếu theo tên biến, bảo mật giá trị. Kiểm tra cả nhóm biến dùng chung của Render nếu có. Dùng kênh riêng để bàn giao mật khẩu demo cho giảng viên khi hồ sơ sẵn sàng.
5. Giao chuỗi chạy chung theo thứ tự [Huy](huy.md) tạo và gửi → [Kiệt](kiet.md) duyệt theo kịch bản của Huy, cấu hình vé → Huy công bố → [Minh](minh.md) đặt vé, kiểm phát vé và quét → Học kiểm dashboard/CSV. Nếu thay deploy, đổi dữ liệu hoặc reset giữa lượt, ghi Run ID mới và kiểm lại bước bị ảnh hưởng.

## 2. Kiểm F01 trên trình duyệt

| Ca ưu tiên | Thao tác | Tiêu chí và bằng chứng |
| --- | --- | --- |
| TC-F01-05, 09, 21 | Vào `/login`, đăng nhập Microsoft đến hết callback. Kiểm `/api/auth/me`, mở catalogue, đăng xuất và mở lại màn hình bảo vệ. Thử profile Guest riêng. | Ghi vai trò và trạng thái HTTP, chỉ chụp tên thuộc tính cookie `Secure`, `HttpOnly`, `SameSite=Lax`. Phiên đã logout bị từ chối. Guest chỉ thấy sự kiện Published. Trường hợp email/password trong PA4 được đối chiếu với phần sai khác OAuth trong PA5. |
| TC-F01-12, 16, 18, 24 | Dùng tổ chức kiểm thử để tạo/đổi tên. Cấp vai trò theo phạm vi, kiểm tài khoản nhận quyền mở được màn hình tương ứng. Huy gán rồi gỡ Checker trên sự kiện của mình. | Ghi mã tổ chức, tuyến duyệt, vai trò/phạm vi trước và sau, Audit Entry và tác động lên màn hình của người nhận. Kiểm mã, loại và tuyến duyệt giữ nguyên khi đổi tên. |
| TC-F01-10, 13, 14, 15, 17, 22 | Dùng fixture được chỉ định. Kiểm một phiên đúng quyền và một phiên vai trò/phạm vi khác. Với ca khóa/thu hồi, giữ phiên test đã đăng nhập trước khi đổi quyền, kiểm ở yêu cầu tiếp theo. Mở khóa lại và thử phiên mới. | Thao tác ngoài phạm vi bị từ chối. Phiên trước khi khóa không dùng lại được. Chỉ Administrator đọc audit, thứ tự mới nhất trước và phân trang đúng. Ghi cả trạng thái trước/sau, khôi phục quyền fixture sau lượt chạy. |
| TC-F01-07, 08, 19, 20, 23, 25 | Đối chiếu đặc tả từng ca về thời hạn phiên, vô hiệu tổ chức, bố cục và rollback. Dùng fixture cô lập hoặc test có đồng hồ kiểm soát cho biến thể theo thời gian và lỗi ghi. | Giữ đúng nguồn bằng chứng của từng biến thể. Với giao diện, chụp 360×800 và 1366×768, kèm label, focus, điều hướng bàn phím và lỗi bằng chữ. |

Điền các ca F01 còn lại từ bảng PA4. Các biến thể dựa trên đăng ký cũ cần ghi `Blocked` hoặc nêu đối chiếu tương đương đã được nhóm chốt, cùng lý do và phần sai khác.

## 3. Kiểm F08 và NFR-10

1. **TC-F08-01/02.** Mở **Báo cáo** bằng Organiser đúng CLB, chọn sự kiện Minh đang kiểm. Ghi `issued`, doanh thu gộp và tỷ lệ check-in trước/sau một lượt phát vé và quét. Vé miễn phí tăng số vé phát hành nhưng doanh thu giữ 0 nếu sự kiện chỉ có vé miễn phí. Tỷ lệ dùng số vé đã từng check-in chia số vé đã phát, làm tròn một chữ số thập phân. Xuất CSV, so số dòng với số vé, kiểm 10 cột, UTF-8 BOM, mốc giờ `+07:00` và một `CSV_EXPORTED` tương ứng. Lưu bản CSV đã ẩn dữ liệu cá nhân.
2. **TC-F08-03/04/05/07–20.** Dùng sự kiện test rỗng, phiên đúng/sai phạm vi và biến thể mất kết nối/Retry từ F08. Kiểm trạng thái loading, empty, last known và thu hồi quyền. Ghi dashboard/CSV từ chối đúng theo vai trò. So biên nhận được xác nhận với doanh thu, tách đơn Holding/Expired, biên nhận phụ và Pending Commit Evidence. Dùng test local/CI cho lỗi có chủ đích và các biến thể phải điều khiển đồng thời.
3. **TC-F08-06 / NFR-05.** Điều phối tải theo OD-10 với 20 phiên, 10 sự kiện, 500 vé giả lập, trong đó 200 vé ở sự kiện mục tiêu. Warm-up trước khi đo. Giữ tab dashboard đang nhận cập nhật, chạy 20 thay đổi lần lượt, mỗi lần ghi thời điểm commit từ hệ thống, thời điểm dashboard render đúng giá trị, sai số đồng hồ và chênh lệch. Mỗi lần phải ≤5 giây theo tiêu chí PA4. Ghi rõ E1 hiện dùng HTTP polling và đối chiếu sai khác so với thiết kế WSS. Nếu chưa có dấu mốc commit/render hoặc tải đúng, giữ Pending/Blocked ở mức nghiệm thu.
4. **TC-NFR-10.** Gửi Minh bằng chứng lượt phục hồi local trên hai PostgreSQL 17.12 riêng: 3,86 giây, 7/7 số đếm khớp, checksum và log restore thành công. Giữ cả lượt đầu lỗi trùng schema `public`. Nếu cần chạy lại, dùng hai DB riêng chứa dữ liệu giả lập, nguồn chỉ đọc và đích rỗng. Tính giờ từ lần đếm nguồn đến khi đối chiếu xong. Giữ bản sao lưu có bảo vệ, giờ chạy, phiên bản công cụ, trạng thái restore và bảy số đếm, rồi xin Minh xác nhận.

## 4. Xử lý hai blocker và chốt hồ sơ

- **[#156](https://github.com/UniEvent-T07/UniEvent/issues/156)** đã có log Prisma `P2022` do thiếu `payment_exceptions.dedup_key` trên bản cũ. E1 đã có cột và migration tương ứng. Phần Học là xác nhận deploy/migration, cấp fixture vé thường nếu thiếu và hỗ trợ tra log theo request ID Minh gửi. Chốt kết quả retest sau khi có bằng chứng tài khoản Microsoft thường và các biến thể `TC-F06-12` đã chạy.
- **[#160](https://github.com/UniEvent-T07/UniEvent/issues/160)** có snapshot 19/22 bảng bật RLS. Đối chiếu lại metadata trên dự án E1. Chuẩn bị migration/rà quyền cho `payment_anomaly_evidences`, `policy_review_records`, `ticket_email_dispatches` và kiểm quyền runtime đúng với `audit_logs`. Kiểm cơ chế tách owner/migration và tài khoản ứng dụng, giữ khả năng ghi audit và reset demo. Rà thay đổi trên DB cô lập trước, rồi theo luồng review của repo. Hồ sơ đóng cần metadata RLS/quyền, bằng chứng kiểm chính sách trên fixture được phép, CI và smoke sau triển khai. Giữ trạng thái bảo mật và release Pending khi thiếu bằng chứng.
- **Baseline.** Đối chiếu trạng thái #163/#167 và CI đúng head trước khi ghi báo cáo. Giữ #164 ngoài bản nộp hiện tại. Phân biệt kết quả PR, commit đã merge và SHA đã deploy. Khi tiêu chí release được xác nhận, ghi tag, release notes, SHA Web/API và link hướng dẫn tại cả hai vị trí trong PA5.
- **Bản nộp.** Ghép báo cáo theo mẫu thầy, link repo, các ví dụ review, ảnh lint, ảnh CI build + unit, coverage statement/branch đúng phạm vi, bốn kịch bản Playwright và bảng nghiệm thu có trạng thái thật. Tổng hợp cả bốn xác nhận đóng góp về 100%, giờ công đối chiếu kế hoạch và AI log có cách kiểm chứng. Chỉ gỡ đánh dấu tài liệu sau khi đã có giá trị và bằng chứng.
- **Video và thuyết trình.** Ghép video ≤10 phút bao phủ Must-have theo mốc thời gian và thử link khi chưa đăng nhập. Giữ bản diễn tập 4:53 để dùng lại cảnh phù hợp. Chốt 15–20 slide, diễn tập 15 phút, mỗi người ≥2 phút, chuẩn bị tối đa 10 phút hỏi đáp. Xác nhận quy cách/hạn nộp trên hệ thống môn học.

## Mẫu ghi kết quả và bàn giao

Mỗi ca dùng một dòng, thêm dòng cho các biến thể độc lập. Khi chạy lại, giữ dòng cũ và dẫn bằng chứng mới.

```text
Run ID | TC/biến thể | E1 ordinary/demo/local/CI | SHA Web/API hoặc CI run | Giờ GMT+7
Vai trò + phạm vi | Fixture đã ẩn danh | Bước đã chạy | Expected | Actual + HTTP/UI/DB
Pass/Fail/Blocked | Link ảnh/log/CSV | Defect/trace ID | Việc Pending + người xử lý
```

**Pass** khi đủ biến thể và đúng kết quả mong đợi. **Fail** khi quan sát sai khác, có bước tái hiện và bằng chứng. **Blocked** khi thiếu điều kiện hoặc chưa chạy đủ, ghi `Pending` và lý do. Loại bỏ mật khẩu, token, cookie value, QR còn hiệu lực và thông tin cá nhân khỏi ảnh/log chia sẻ.
