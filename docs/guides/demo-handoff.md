# Bàn giao bộ demo và video · 20/12/2026

Phạm vi: hỗ trợ Học, PA5.3 setup dùng chung và diễn tập các điểm nối F01–F08. **Đã deploy E1** qua [#161](https://github.com/UniEvent-T07/UniEvent/pull/161), kiểm tra lại sau [#162](https://github.com/UniEvent-T07/UniEvent/pull/162) tại `5733f4614390847e12ec95b28b67976137ad22ae`. Hướng dẫn vận hành: [demo-accounts.md](demo-accounts.md); thiết kế: [ADR-005](../design/adr/005-shared-demo-runs.md).

## Bàn giao hiện tại sau #162

- Render deploy `dep-dcjum0u0tbcc7391v2g0` đã Live trên `5733f46` lúc **21:51:25 GMT+7 ngày 20/12/2026**; Vercel thành công cùng SHA. API health và trang đăng nhập web trả 200.
- Smoke bắt đầu **21:51:43 GMT+7**, đạt **8/8 nhóm kiểm tra**: sáu tài khoản đúng vai trò/phạm vi, đặt vé miễn phí, quyền xem vé, check-in/quét trùng/check-out, duyệt đề xuất, báo cáo và reset. Chi tiết, loại bằng chứng và giới hạn nằm trong [báo cáo E1](../test/PA5-E1-release-check.md).
- Đã reset hai lần: cả sáu phiên nhận lượt mới, giữ danh tính; vé/QR cũ mất hiệu lực; catalogue thường không đổi. Lượt sạch cuối là `17fac8e85d644ad683c0f872087997d7` (mốc lịch sử, sẽ đổi khi reset tiếp). Đã đăng xuất sáu phiên.
- Video chính là **`UniEvent-E1-6-accounts-1080p.mp4`**, quay trực tiếp E1 tại `06d40a5`, dài **4:53**, H.264 1920×1080, phụ đề tiếng Việt gắn vào hình, không thuyết minh, không dev-login. Sau #162, trình tự vẫn đúng nên không quay lại. CSV trong bản quay đã tải được, gồm header và 3 dòng vé.
- Artifact video ngoài Git ở `logs/demo-worktree/logs/video-e1/` tính từ checkout gốc của người quay; kèm `HUONG-DAN-TEAM-E1.md`, `UniEvent-E1-6-accounts.vi.srt`, `E1-demo-attendance.csv`, `verification.json`. Cần gửi file cho nhóm; đường dẫn local không phải link tải dùng được trên máy khác. Không gửi file mật khẩu kèm video.

| Mốc video E1 | Nội dung |
| --- | --- |
| 00:09 / 00:25 / 01:09 | Administrator / Organiser gửi nháp / Approver duyệt |
| 01:40 / 02:41 | Attendee 1 nhận vé miễn phí và QR / Attendee 2 có danh sách riêng |
| 02:59 | Checker check-in, quét trùng, check-out bằng ô nhập QR |
| 04:04 / 04:12 / 04:20 | Báo cáo / tải CSV / xem phân công Checker |
| 04:28 / 04:45 | Administrator reset / thấy mã lượt mới |

**Tập lại:** dùng profile/thiết bị riêng cho từng vai trò, kiểm tra cùng mã lượt. Trước reset, cả nhóm dừng thao tác; Administrator chọn Khôi phục dữ liệu demo, xác nhận một lần và chờ xong. Mọi người tải lại, mở sự kiện từ danh sách mới và lấy QR mới; không dùng link/vé/QR lượt cũ. Khi hết cửa sổ mở bán, reset trước khi tập. Không seed/reset dữ liệu thường.

**Pending:** Minh/Học retest `TC-F06-12` bằng tài khoản Microsoft thường, Huy cập nhật DEF-23/#156 sau xác minh; Minh/Kiệt kiểm tra SePay sandbox/IPN thật, email, camera điện thoại và NFR; Học/Kiệt kiểm tra worker expiry thật trên E1. Smoke vé miễn phí và scan API không thay các bằng chứng này. Các màn hình quản trị/phân công trong video chỉ hướng dẫn vị trí, không chứng minh mọi thao tác quản trị đã được test.

Có thể đóng băng code ở `5733f46` có điều kiện để hoàn thiện hồ sơ và bổ sung kiểm thử; chưa tuyên bố nghiệm thu toàn bộ PA5.3. Chỉ mở lại code nếu tái hiện lỗi chức năng bắt buộc trên release.

### Mẫu cập nhật gửi người đăng #112

> E1 đã deploy `5733f4614390847e12ec95b28b67976137ad22ae` sau #162; Render Live lúc 21:51:25 GMT+7 ngày 20/12/2026, Vercel thành công cùng SHA. Smoke bắt đầu 21:51:43 GMT+7 đạt 8/8 nhóm: đủ 6 vai trò, đặt vé miễn phí, quyền xem vé, check-in/quét trùng/check-out, duyệt, báo cáo và reset. Hai lần reset giữ danh tính, QR cũ mất hiệu lực, catalogue thường không đổi. Video E1 1080p 4:53 vẫn áp dụng. Pending: tài khoản thường/My Tickets (#156), SePay/email thật, camera/NFR và expiry E1. Chi tiết: docs/test/PA5-E1-release-check.md.

Chưa đăng comment lên #112. **Các mục dưới là lịch sử chuẩn bị trước deploy**, giữ lại để truy vết; các câu “chưa deploy”, “video local” và số liệu local ở đó không mô tả trạng thái E1 hiện tại. Bảng PR lịch sử: [demo-pr-readiness.md](demo-pr-readiness.md).

## Lịch sử trước deploy · E1 đã thực hiện

- Đã đối chiếu và giữ nguyên Supabase ID/email của sáu tài khoản `e1.admin`, `e1.organiser`, `e1.approver`, `e1.attendee1`, `e1.attendee2`, `e1.checker` tại miền `demo.example`.
- Đã đặt mật khẩu mới theo yêu cầu và lưu riêng tại `C:\Users\CYBORG\Desktop\UniEvent-demo-credentials.private.json`. Không chép nội dung file vào Git, issue hoặc video.
- Đã áp dụng 4 migration còn thiếu: `20261214183000_f05_reservation_constraints`, `20261217103000_f06_payment_fulfilment`, `20261217123000_f07_attendance_constraints`, `20261220090000_f01_demo_runs`. E1 có 10 migration tại thời điểm kiểm tra.
- Đã tạo dữ liệu diễn tập trong schema riêng, sau đó tạo lượt mới có poster PNG hợp lệ. Lượt hiện tại sau kiểm tra: `eb246f8ce3b841b6817665ca5bed661b`; lượt trước được giữ lại.
- Sau lần khôi phục, đã đăng nhập mật khẩu qua Supabase cho cả 6 tài khoản, xác nhận ID và tải quyền nghiệp vụ của lượt mới. Kết quả: admin, organiser, approver, hai attendee và checker đúng phạm vi. Ai cũng có Attendee.
- Dữ liệu nghiệp vụ thường không được seed/reset. Danh tính và thông tin đăng nhập được giữ khi khôi phục lượt.

## Lịch sử trước deploy · Video local

File local: `logs/video/UniEvent-demo-team-1080p.mp4`, H.264 1920×1080, khoảng 4 phút, phụ đề tiếng Việt đã gắn vào hình. Phụ đề riêng: `logs/video/UniEvent-demo-vi.srt`. Video không có lời thuyết minh.

Đây là bản quay ứng dụng local với dữ liệu giả lập. Đổi vai trò bằng `/dev-login` chỉ dùng khi phát triển; trên E1 dùng email/mật khẩu Supabase của bộ demo. Không bật dev-login trên production.

| Mốc video | Nội dung |
| --- | --- |
| 00:00 | Vai trò và lượt dữ liệu dùng chung |
| 00:12 | Organiser gửi bản nháp |
| 00:38 | Approver phê duyệt và lịch sử quyết định |
| 01:08 | Attendee chọn sự kiện và nhận vé miễn phí |
| 02:10 | Vé QR và danh sách vé |
| 02:52 | Một lượt khác: Checker check-in, quét trùng và check-out bằng ô nhập QR dự phòng |
| 03:12 | Organiser đối chiếu báo cáo: 3 vé, 0 VND, 33,3% check-in |
| 03:42 | Administrator xác nhận khôi phục, kiểm tra mã lượt mới |

Khi nhóm tự quay: phân mỗi vai trò vào một profile/thiết bị, kiểm tra cùng mã lượt, dừng thao tác trước khi admin khôi phục, sau đó mở lại các sự kiện từ danh sách mới. Dành khoảng 10 phút tập thử và 5 phút quay. Attendee 2 dùng để thử giới hạn vé hoặc quét độc lập trên thiết bị thứ hai.

Video chưa trình bày thanh toán SePay sandbox thật, gửi email thật hoặc quét bằng camera điện thoại. Thao tác Xuất CSV gặp lỗi chờ tải file của công cụ trình duyệt; video chỉ hướng dẫn vị trí nút. API xuất CSV đã được kiểm thử tự động, không dùng lỗi công cụ làm bằng chứng rằng tải file trình duyệt đã đạt.

## Lịch sử trước deploy · Kiểm tra và việc còn chờ

- API unit lần cuối trước PR: **150/150**, gồm 3 ca tách secret và giới hạn checkout sandbox.
- Web lần cuối sau khi tách banner khỏi header: **124/124**, gồm giao diện reset và hủy xác nhận; typecheck, lint và build web đều đạt.
- E2E toàn bộ lần cuối trước PR: **133/133** trên PostgreSQL local, gồm **11/11** ca demo: gửi bản nháp với poster hợp lệ, tách dữ liệu, phân quyền, rollback, reset đồng thời, QR cũ và IPN muộn. Đặc tả: **47/47 FR, 149 ca, 0 lỗi/cảnh báo**.
- Build API/web và typecheck/lint đã chạy thành công trong phiên. Lần cuối API typecheck, lint và build sau định dạng code đều đạt; xác nhận lúc 13:33 GMT+7 ngày 20/12/2026. Video cuối dài 240 giây, đã giải mã toàn bộ bằng FFmpeg không lỗi. Không dùng số liệu local để khẳng định NFR trên E1.
- Đã xác định lỗi thao tác metadata: attach worktree không chuyển cwd của chat. Helper xác nhận `metadata_matches=true` (exit 0) khi dùng cwd thật là checkout chính. Các thao tác Git của bộ demo phải chỉ định worktree riêng bằng đường dẫn tường minh, không gán metadata nhánh demo cho chat còn ở checkout chính. Không sửa SQLite/JSONL hoặc khởi động lại ứng dụng. Khi chuyển workspace thật sự, chạy lại đủ bước nhận diện và đồng bộ metadata.
- Render/Vercel chưa chạy code demo mới. Không coi bước tạo tài khoản/DB hoàn tất là E1 đã dùng được toàn bộ nghiệp vụ demo. Sau deploy cần kiểm tra 6 phiên thật, hai thiết bị và reset qua UI.
- Minh cần cấu hình SePay sandbox riêng bằng `DEMO_SEPAY_*`, webhook demo theo runbook và kiểm tra thanh toán/IPN thật. Không dùng chung secret thanh toán thường và demo.
- Minh/Kiệt cần quay/test camera điện thoại; người phụ trách các đầu F02–F08 rà điểm nối trước khi đưa code lên E1.

## Lịch sử trước deploy · Mẫu gửi người đăng issue #112

> Đã cấp lại mật khẩu cho 6 danh tính demo E1, giữ ID/email, lưu file riêng ngoài repo. E1 đã áp dụng đủ 10 migration và có lượt demo tách schema; xác minh cả 6 tài khoản Supabase đăng nhập thành công và đúng vai trò sau khôi phục. Code reset theo lượt và video hướng dẫn local 1080p đã chuẩn bị. Chưa deploy API/web mới, chưa kiểm tra thanh toán sandbox thật hoặc camera điện thoại. SHA đang chạy trên Render/Vercel và thời gian health check cần ghi lại sau deploy; không dùng SHA base của bản local để thay thế SHA đang chạy.

Chưa đăng comment lên #112; người dùng sẽ đăng phần bàn giao.
