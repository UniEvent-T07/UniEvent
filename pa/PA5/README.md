# PA5 consolidated draft

Phạm vi: phần tổng hợp của Học, dựa trên mẫu gốc **Implementation, Testing & Deployment** do giảng viên cung cấp và nội dung của nhóm tại `7599f38` (PR #163). Bản triển khai được báo cáo là `5733f46`; không trộn kết quả của PR #164 chưa merge vào nghiệm thu E1.

## File bàn giao

- [T07-PA5.docx](T07-PA5.docx): bản Word chỉnh sửa được, đủ 7 mục chính và các mục con của template.
- [T07-PA5.md](T07-PA5.md): nội dung nguồn để rà diff và tìm Pending.
- [Coverage](evidence/coverage-summary.json), [số liệu PR/review](evidence/review-statistics.json), [metadata CI](evidence/ci-run.json), [review #162](evidence/review-162.json): bằng chứng có phạm vi và thời điểm.
- [Manifest](evidence/draft-manifest.json): nguồn, số lượng, coverage và phần còn chờ. Ảnh coverage, static analysis và CI nằm cùng thư mục evidence và được nhúng trong Word.

Template chỉ được cung cấp dưới dạng PDF. Bản Word tái tạo cấu trúc, bảng, màu tiêu đề và khổ A4; không tuyên bố bảo toàn nguyên trạng style của DOCX gốc chưa có. Tài liệu chính dùng tiếng Anh như các bản nộp trước. Các kết quả lịch sử/CI/local/E1 được ghi riêng.

## Kết quả đã làm

- Chạy 161/161 API unit tests với V8 coverage trên `5f19595`, có cùng code ứng dụng và dependencies với `5733f46` và docs base `7599f38`.
- Đo đủ 26 file service/rule/policy đã chọn, giữ file zero-hit: statement **42.95%**, branch **40.12%**. Subset nghiệp vụ loại riêng `src/prisma.service.ts`: 25 file, statement **43.07%**, branch **40.29%**. Không gộp coverage E2E/Web chưa đo; không sửa test hoặc code để tăng số.
- Chạy `npm run lint` trên cùng code, exit 0; ghi rõ ảnh static analysis là bản render log thực tế, không giả làm ảnh terminal.
- Giữ 24 UC, 149 ca logic và 29 defect từ nguồn; bổ sung các cột/bảng của mẫu. Priority chưa có bằng chứng giữ Pending triage.
- Sinh lại `docs/test/TRACEABILITY.md` bằng `node scripts/test-cases.mjs --strict --write`: 47/47 FR, 149 ca, 20/20 đặc tả, 0 lỗi/cảnh báo; khắc phục sai lệch tài liệu DEF-22.
- Bổ sung phần tiêu chí kết thúc PA4: **chưa đạt nghiệm thu sản phẩm** khi còn Fail/Pending/Blocked hoặc thiếu biến thể/NFR bắt buộc.
- Cập nhật mục lục và xuất kiểm tra bằng **Microsoft Word 16.0**: 41 trang, 18 bảng native, 3 ảnh nhúng. Đã rà render và kiểm tra hình học trang; không có chữ vượt mép trang. [Kiểm tra gói bàn giao](evidence/package-validation.json) ghi kết quả, checksum và phạm vi kiểm tra.

## Phần chưa đủ để nộp cuối

| Mục | Còn chờ | Người phụ trách |
| --- | --- | --- |
| 1 | Đồng thuận tỷ lệ đóng góp PA5, tổng đúng 100%; không lấy 25% của PA4 thay xác nhận PA5 | Cả nhóm / Học |
| 2.1, 4.2 | Release tag được duyệt và release notes cuối; chưa tạo tag/publish release trong việc docs này | Học |
| 3.1–3.3 | Ca nghiệm thu thường, biến thể, NFR; retest #156; xử lý/xác minh #160; triage Priority | Chủ F / Huy / Minh / Học |
| 3.5 | Tối thiểu 2 UC × 2 kịch bản chạy qua trình duyệt; không lấy Supertest/API thay browser system tests | Kiệt / Minh |
| 4.1 | Bàn giao mật khẩu demo cho giảng viên qua kênh hạn chế và xác nhận đăng nhập | Học |
| 4.3 | Video ≤10 phút đủ mọi Must-have và URL giảng viên truy cập được; video training local 4:53 chưa chứng minh đủ | Học / cả nhóm |
| 5 | Actual effort được đo/đối chiếu, xác nhận retrospective | Cả nhóm |
| 6 | Slide 15–20 trang, diễn tập 15 phút, mỗi người nói ít nhất 2 phút, chuẩn bị Q&A ≤10 phút | Cả nhóm / Học |
| 7 | Mỗi người xác nhận khai báo AI và cách đã kiểm chứng/chỉnh đầu ra | Cả nhóm |

Mục 3.2 giữ Pending cho ca chưa có evidence. Khi chốt kết quả, chỉ dùng Blocked nếu thực sự có phụ thuộc/môi trường chặn và ghi lý do; giữ lần Fail cũ bên cạnh Run ID retest. Không cộng 8 nhóm demo smoke vào tổng 149 ca, không gọi mọi test runtime là ca nghiệm thu.

## Cập nhật và kiểm tra tiếp

1. Chỉnh nội dung nguồn và Word đồng bộ; giữ heading/bảng theo mẫu, không điền số giả để bỏ Pending. Sao chép lệnh dài từ Markdown để giữ nguyên cú pháp PowerShell; các dòng trong Word được xuống hàng để trình bày.
2. Bổ sung artifact thật và link tương đối, che mật khẩu/cookie/QR token/connection string. Không đặt credentials trong repo.
3. Chạy `node scripts/test-cases.mjs --strict` và `git diff --check`. Nếu thay đổi ca nguồn, sinh lại traceability bằng script.
4. Trong Word cập nhật toàn bộ field/mục lục, lưu file rồi xuất PDF kiểm tra tất cả trang, bảng và ảnh. Kiểm tra liên kết và tìm Pending trước khi đóng gói.
5. Chỉ đổi trạng thái bản nộp sau khi chủ phần xác nhận và có URL/evidence truy cập được. PR docs này không merge/deploy, không tạo release và không thay ruleset.
