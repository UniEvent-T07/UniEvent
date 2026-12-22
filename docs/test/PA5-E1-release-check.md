# PA5.3 · Kiểm tra E1 sau PR #162

Học tổng hợp bằng chứng setup/tích hợp F01–F08 ngày 20/12/2026. Đây là smoke của bộ demo trên E1, không phải nghiệm thu toàn bộ 149 ca hoặc NFR. Các kết quả lịch sử của từng thành viên vẫn giữ theo SHA/thời điểm đã chạy.

## Release và bằng chứng

| Mục | Kết quả đã ghi nhận |
| --- | --- |
| Release | [#162](https://github.com/UniEvent-T07/UniEvent/pull/162) merge thành [`5733f4614390847e12ec95b28b67976137ad22ae`](https://github.com/UniEvent-T07/UniEvent/commit/5733f4614390847e12ec95b28b67976137ad22ae) lúc 21:49:37 GMT+7 ngày 20/12/2026 |
| Head trước merge | `5f1959513ac414c06eb119a057ef6b0550115f54`, tree trùng release, có sửa worker quét active demo schema |
| CI | [Run 50630425851](https://github.com/UniEvent-T07/UniEvent/actions/runs/50630425851) **Success** đúng head trên, gồm lint/typecheck/build API và Web, unit/component, E2E PostgreSQL và checker ca kiểm thử |
| Render | Deploy `dep-dcjum0u0tbcc7391v2g0` **Live** đúng release, hoàn tất 21:51:25 GMT+7 |
| Vercel | GitHub commit status **Success** cùng release; [deployment](https://vercel.com/ko-ko-nut-s-projects/unievent-t07/4zbD3Z4tSpgBs11gpK3w2TbXDRNA) |
| HTTP | [API health](https://unievent-api-pt2m.onrender.com/api/health) 200, [web login](https://unievent-t07.vercel.app/login) 200, web `/api/auth/dev/users` 404. Health chỉ chứng minh endpoint đáp ứng, không tự chứng minh DB/mọi tính năng. |
| Smoke | Bắt đầu `2026-12-20T14:51:43.828Z` (21:51:43 GMT+7), script exit 0, **8/8 nhóm đạt** |

Artifact ngoài Git tại `logs/pr162-fix/logs/` từ checkout gốc: `e1-pr162-smoke.mjs`, `e1-pr162-smoke-result.json`, `pr162-handoff.md`. Script dùng file mật khẩu private trên máy operator. Không đưa mật khẩu, cookie hoặc QR token vào hồ sơ. Bảng dưới chép các quan sát cần cho bàn giao để đọc được khi không có artifact local; không tuyên bố script/JSON local đã publish.

## Kết quả trực tiếp E1

Sáu danh tính `e1.admin`, `e1.organiser`, `e1.approver`, `e1.attendee1`, `e1.attendee2`, `e1.checker` tại miền `demo.example`. Tất cả có Attendee; vai trò bổ sung gồm Administrator, Organiser theo CLB, Approver theo đơn vị, Checker theo sự kiện.

| Nhóm | Quan sát thực tế | Kết quả |
| --- | --- | --- |
| 1. Đăng nhập và lượt dùng chung | 6 login 204, `/auth/me` 200, đúng vai trò/phạm vi và cùng run ID | Pass E1 · HTTP |
| 2. Route và quyền | Route đúng vai trò trả 200; Attendee vào đề xuất, soát vé/reset và Organiser vào queue duyệt bị 403; cả 6 danh sách vé trả 200 | Pass E1 · HTTP |
| 3. Cách ly/đăng nhập dev | Guest không thấy sự kiện demo; demo thấy đúng lượt; Attendee bị 403 ở quản trị; route API dev-login production không mở | Pass E1 · HTTP |
| 4. Reset đầu | 201; 6 phiên sang lượt mới, sự kiện cũ 404; catalogue Guest không đổi | Pass E1 · HTTP |
| 5. Vé riêng và phạm vi Checker | Hai POST nhận vé miễn phí trả 201 với vé khác nhau; chủ vé xem được 200, người còn lại bị 403; Checker vào sự kiện ngoài phạm vi bị 403 | Pass E1 · HTTP |
| 6. Check-in/báo cáo | Check-in `VALID`, lặp `ALREADY_USED`; báo cáo Organiser `issued=2`, `rate=50` | Pass E1 · scan API |
| 7. Check-out/duyệt | Check-out `VALID`; lặp và check-in lại sau check-out đều `ALREADY_USED`; Approver duyệt 200, Organiser thấy `APPROVED` | Pass E1 · HTTP |
| 8. Reset cuối và QR cũ | 201; 6 phiên nhận lượt mới, giữ user ID; vé cũ 404, QR cũ `INVALID`, báo cáo mới `issued=0`, catalogue Guest không đổi | Pass E1 · HTTP |

Đã logout sáu phiên (204). Lượt sạch cuối `17fac8e85d644ad683c0f872087997d7` là snapshot lịch sử; reset tiếp sẽ đổi ID. **Không cộng 8 nhóm smoke vào tổng Pass/Fail của 149 ca PA4/PA5** hoặc suy ra mọi nhánh F01–F08 đều đã nghiệm thu.

## Worker và video

- Regression worker trên PostgreSQL local dùng cùng Reservation ID trong primary/active/archived: nhả suất primary và active, giữ archived, quét lặp không nhả hai lần. Demo E2E **12/12**, API unit **161/161**, Web **134/134**, lint/typecheck/build đạt. Lượt E2E rộng local **134/135** do cấu hình khóa QR fixture; chạy lại F05 với cấu hình fixture đúng **6/6**. CI trọn bộ sau đó xanh đúng `5f19595`; không mô tả lượt local đầu là toàn bộ đạt.
- Chưa chờ worker tự nhả suất thật trên E1: **Pending E1**.
- Video E1 tại `06d40a5`, dài 4:53, phụ đề tiếng Việt, không thuyết minh; bản quay tải được CSV có header và 3 dòng vé. Smoke sau #162 xác nhận trình tự vẫn áp dụng, không quay lại. Xem [bàn giao/mốc video](../guides/demo-handoff.md).
- Smoke dùng scan API, video dùng ô nhập QR dự phòng; không thay thế camera điện thoại hoặc đo độ trễ NFR.

## Pending trước nghiệm thu toàn bộ PA5.3

| Việc | Người phụ trách / bằng chứng cần thêm |
| --- | --- |
| DEF-23 / [#156](https://github.com/UniEvent-T07/UniEvent/issues/156), `TC-F06-12` bằng tài khoản Microsoft thường | Minh/Học retest trên release, ghi SHA/thời gian/HTTP và evidence không chứa secret. Huy cập nhật defect log; giữ fail cũ tại `11381b5`, không đóng lỗi bằng smoke demo. |
| SePay sandbox được ủy quyền, IPN thật, phát vé trả phí/email và NFR-04 | Minh chạy, Kiệt phối hợp F05; ghi kênh thử/timestamps/kết quả thật, không dùng local mock thay thế. |
| Camera Android Chrome/iPhone Safari, hai thiết bị, NFR-01 | Minh chạy, Kiệt hỗ trợ; dữ liệu/scorer theo [kết quả F06/F07](PA5-F06-F07-results.md). |
| Expiry vận hành E1 | Học/Kiệt ghi thời hạn giữ vé, thời điểm worker xử lý và nhả suất trên lượt demo được phép. |
| F02/F03 E1 còn thiếu; NFR-05/08/10 và các ca khác | Giữ Pending theo chủ sở hữu trong [bản tổng hợp PA5](../management/PA5-huy-draft.md). Một quyết định duyệt demo không chứng minh toàn bộ ma trận F03. |

Đánh giá: **GO WITH CONDITIONS cho đóng băng code tại `5733f46`**, chưa phải toàn bộ nghiệm thu PA5.3 Pass. Tiếp tục hoàn thiện hồ sơ và bổ sung kiểm thử; chỉ mở lại code khi tái hiện lỗi chức năng bắt buộc trên release.
