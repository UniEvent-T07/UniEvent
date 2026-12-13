Viết cho: Huy, Học, Kiệt và Minh, để review bộ Docs PA4.3 của issue #114 trước khi Học gộp hồ sơ.

# Review PR #123 và đối chiếu 47 FR cho issue #114

Báo cáo lịch sử ngày **03/12/2026, GMT+7**, cho [snapshot PR #126 tại `a86f481`](https://github.com/UniEvent-T07/UniEvent/blob/a86f481d807f52ff22ae982d8c8a5dd41602edc7/docs/management/PA4-huy-review.md) của issue #114. Phạm vi là Docs/Test PA4. Các số liệu và nhận xét dưới đây ghi lại lượt rà tại snapshot đó.

## 1. Kết luận hiện tại

- **Đã rà và chuẩn bị bộ sửa Docs của Huy cho #114:** đủ 47 FR được đối chiếu trực tiếp với nguồn PA2, có mã ca, kết quả mong đợi, chủ phần và kết quả rà lại. R1/R3 đã sửa local; R2 vốn đã có trong nháp local và được giữ, bổ sung kiểm độc lập token; Q1/Q2 đã giải quyết bằng nguồn gốc.
- **PR #123 tại e119257:** chưa phát hiện lỗi mới cần chặn trong thiết kế F06/F07 đã rà. Retry trả cùng vé, BR-19, selected/extra receipt, cạnh tranh hoàn/phát vé, Gross Confirmed Revenue và trạng thái F07 khớp nguồn. Chưa gửi review/approval.
- **Snapshot PR #126 đạt 47/47 FR, 148 ca, 20/20 đặc tả, 0 lỗi, 0 cảnh báo** bằng checker `--strict`. Snapshot #126 giữ F06/F07 từ main `a4e9586`. Kết quả bộ ghép thử với PR #123 được ghi riêng ở mục 7; cả hai đều là kiểm Docs, chưa có Actual Result PA5.
- Học/Kiệt/Minh review phần Docs và điểm nối của mình trước khi Học merge. PR dùng `Refs #114`, không tự đóng issue; không gửi approval cho PR #123 hoặc tự merge trong đầu việc này.
- Không giữ các lựa chọn triển khai PA5 như lý do để trì hoãn việc bàn giao kết quả rà PA4. Chưa sinh TRACEABILITY.md; Học sinh từ bộ hồ sơ thực sự đã gộp ở #116.

## 2. Nguồn, bản kiểm và bảo toàn

- **Nguồn gốc:** `pa/PA2/T07-PA2.docx`, bảng FR §5.1, AC §5.4, BR-10/11/12/19/20/22, OD-06/09 và các UC liên quan. SHA-256 **`0ee05a5f6bfd77c4c11dff561751ae87154c163e8b1fda8caa75dd34f53a7a72`**. Chỉ đọc XML văn bản/bảng trong DOCX; không đổi byte nguồn và không mở/chuyển đổi PDF. Bảng nguồn trích để kiểm ở thư mục evidence.
- **Nguồn Markdown:** [đặc tả rút gọn](../requirements/UNIEVENT-SPEC.md), [contracts](../design/contracts.md), glossary, ADR-002/003/004, kế hoạch và hướng dẫn ca. Đã thêm định nghĩa còn thiếu để Markdown có đủ 47 mã FR riêng lẻ; nội dung diễn giải PA2, không thêm luật.
- **Main a4e9586:** `a4e9586850b9cc3ead5adda9ccba79cab85492ad`.
- **PR #123 e119257:** `e1192571d52489513d0deaf01de1ffd019aac793`; chỉ được review và dùng trong bộ ghép thử trước khi xuất bản. Cây PR cho issue #114 giữ F06/F07 nguyên main `a4e9586`, không kéo thay đổi của PR #123 vào đây.
- **PR #124 6159f8f:** `6159f8fe92b2cf7175a51d8302fae60ae72bdd8a`; đã so sánh với local, không chép đè file F01 hoặc đổi mã ca đang có.
- **PR #125 6e17336:** `6e17336101fc7ec8e6e2143c43f6fd3445a8ba29`; giữ các sửa local F08 và nhận thêm nội dung paid/free, timestamp, quyền và audit-commit trước response đã đối chiếu.
- **Cây PR #126 được kiểm:** main `a4e9586` cộng đúng 9 file Docs của nhánh #114. F05/F06/F07 giữ nguyên từ main `a4e9586`. Bộ ghép thử trước đó dùng F06/F07 từ PR #123 cộng các file local đã sửa; được ghi là phép kiểm riêng. Tổng PR #126 có 9 file, không gồm README gốc, STATUS, mã thực thi hoặc các dòng log nháp ngoài phạm vi.
- Lượt sửa local trước đó đã sao lưu 8 file dirty/untracked. Khi chuẩn bị PR, tạo worktree riêng từ main, giữ nguyên HEAD/index và mọi bản nháp của checkout gốc; chỉ cập nhật STATUS gốc sau khi bàn giao. Log AI của PR giữ nguyên mọi dòng trên main, chỉ thêm receipt thuộc #114; không sao chép các dòng nháp cũ hoặc xóa log Kiệt.

## 3. Findings và kết quả xử lý

### R1 · P2 · Đã sửa dữ liệu TC-F04-09 trong PR

- **Vị trí gốc:** [F04 trên main, dòng 84](https://github.com/UniEvent-T07/UniEvent/blob/a4e9586850b9cc3ead5adda9ccba79cab85492ad/docs/test/F04.md#L84). **Chủ phần:** Kiệt; Huy chuẩn bị và rà bản sửa local.
- **Lỗi:** baseline 40/40, edit/edit thành 65 làm từng request riêng có tổng 105; edit/add thành 70 hoặc thêm 40 làm tổng riêng 110/120. Tài liệu đòi một commit dù cả hai request đã sai độc lập.
- **Nguồn độc lập:** PA2 BR-12 và FR-F04-01/02 giữ tổng quantity không quá capacity. Không dùng output ứng dụng làm oracle.
- **Sửa:** giữ capacity 100 và baseline 40/40; edit/edit thành 60/60, edit/add thành sửa một loại lên 60 và thêm 20. Mỗi request riêng tổng 100, kết hợp tổng 120; giữ oracle đúng một commit và tổng cuối không quá 100. Add/add 60/60 giữ nguyên.
- **Rà lại:** kiểm cả hai thứ tự tuần tự hợp lệ của cả 3 biến thể, tổng 6 lượt phân tích số học. Bổ sung positive control từng request trên bản sao độc lập, hai phiên Organiser, bằng chứng tranh cùng Event lock trước commit và independent DB read.
- **Trạng thái:** sửa trong [docs/test/F04.md](../test/F04.md#4-list-of-test-cases), chờ Kiệt review PR. Đây là sửa tiền đề dữ liệu được chứng minh độc lập, không nới assertion hoặc thay yêu cầu. Chưa chạy cạnh tranh trên ứng dụng.

### R2 · P2 · Sửa lại kết luận cũ và tăng tính độc lập của ca hết hạn

- **Vị trí PR còn thiếu:** [F01 tại PR #124, dòng 44](https://github.com/UniEvent-T07/UniEvent/blob/6159f8fe92b2cf7175a51d8302fae60ae72bdd8a/docs/test/F01.md#L44). **Chủ phần:** Học; Huy đối chiếu nguồn.
- **Đính chính lượt rà trước:** nháp F01 local đã có đúng các mốc 15 phút, 30 phút và 8 giờ, cùng các lượt trước/sau; khoảng trống khi đó nằm ở bản PR được rà. Không được báo rằng phần nháp này chưa được làm.
- **Nguồn:** AC-F01-01.1 yêu cầu link hiện tại trước expiry; AC-F01-03.2 từ chối request tại configured expiry; OD-06/NFR-06 cho mốc 15 phút, idle 30 phút và absolute 8 giờ.
- **Sửa thêm:** TC-F01-02 dùng tài khoản/token riêng cho exact expiry và after expiry, mỗi token unused/current chỉ mở một lần để không lẫn lỗi đã dùng với lỗi hết hạn. TC-F01-07/08 giữ session độc lập cho từng biên, không để request thành công làm mới idle clock của lượt sau.
- **Giữ sửa PR #124 có ích:** TC-F01-14 bổ sung grant Organiser CLB B độc lập và protected read dùng chính phiên cũ sau khi thu hồi CLB A; quyền CLB B còn dùng được, quyền CLB A bị chặn. Kiểm khóa Checker dùng đúng scanner API của Event.
- **Trạng thái:** nguồn và thiết kế local đã đồng bộ, không còn hỏi lại quy tắc đúng hạn; clock/test helper và kết quả chạy vẫn thuộc PA5. Không bịa số lần hoặc cửa sổ throttle; TC-F01-06 đã có từ trước và yêu cầu Học cung cấp cấu hình đo.

### R3 · P2 · Đã bổ sung 18 biến thể CSV trong PR

- **Vị trí:** [TC-F08-12](../test/F08.md#scenario-data-and-expected-results), TC-F08-02. **Chủ phần:** Học; Huy rà oracle, Kiệt/Minh rà dữ liệu điểm nối.
- **Lỗi gốc:** ca chi tiết chỉ cho dấu bằng làm ví dụ nguy hiểm; phân hoạch còn có cộng, trừ, @, tab và CR nhưng chưa gán lượt thực hiện đủ.
- **Sửa:** sáu tiền tố `=`, `+`, `-`, `@`, U+0009 và U+000D, kiểm độc lập trong attendee name, Event title và Ticket Type name, tổng **18 cặp field/prefix**. Giữ benign controls có tiếng Việt, dấu phẩy, nháy và xuống dòng.
- **Oracle:** CSV được parse thành đúng 10 cột và đúng số dòng; ô nguy hiểm là văn bản an toàn, không thực thi công thức; giữ BOM, quyền, không lộ QR/secret và audit commit trước file release. Không áp một thuật toán escape duy nhất.
- **Tránh PASS giả:** phải chứng minh giá trị nguồn tới đúng bước export; nếu validation hoặc chuẩn hóa loại input sớm, ghi evidence và giữ biến thể Pending export-path evidence thay vì coi neutralisation đã đạt. Chưa mở spreadsheet hoặc chạy exporter thực tế.
- **Đồng bộ PR #125:** TC-F08-02 giữ lượt vé trả phí/miễn phí, trạng thái attendance và timestamps đúng dữ liệu lưu; quan sát audit đã commit qua kết nối riêng ngay lần response write đầu. Mỗi biến thể text có baseline/audit riêng.
- **Trạng thái:** sửa Docs để review; 18 biến thể mới là kế hoạch, chưa phải 18 kết quả chạy ứng dụng.

### R4 · P2 · Ánh xạ F01 đúng ở local và PR #124, main chưa được gộp

- **Vị trí:** [F01 local](../test/F01.md#1-test-design-techniques), [PR #124](https://github.com/UniEvent-T07/UniEvent/pull/124).
- Đã đối chiếu trực tiếp tất cả 12 FR-F01 với PA2: xem audit là FR-F01-11, ghi audit là FR-F01-12; tạo Organisation là FR-F01-06. Giữ định nghĩa/mã ca local đúng nguồn.
- Main cũ có 11 tập ánh xạ FR-F01-02–12 khác PR #124. Báo cáo không dùng checker xanh làm bằng chứng mapping cũ đã đúng.
- **Trạng thái:** bản sửa Docs nằm trong PR #126. Học quyết định gộp sau review. Giữ bảng tương ứng mã ca ở mục 5 để không gán nhầm các số 24/25.

### Q1/Q2 · Đã xác minh nguồn 47 FR và chốt mapping F08

- PA2 §5.1 có đúng **47 FR Must**; danh sách source ID khớp đúng 47 mã riêng lẻ trong SPEC local và 47 dòng ma trận ở mục 6.
- FR-F08-01 nêu rõ metrics được refreshed within NFR-05. FR-F08-02 nêu loading/empty/unavailable/last-known và successful Retry. Đã sửa SPEC, bảng kỹ thuật, phân hoạch và TC-F08-06 local theo nguồn này; không tự đổi yêu cầu.
- AC-F01-02.2 yêu cầu generic failure và throttle; bản local đã có TC-F01-06 và không bịa ngưỡng. Cấu hình triển khai tiếp tục do Học cung cấp.
- Không còn lấy chính bảng ca làm bằng chứng duy nhất cho ý nghĩa nhãn FR. Q3 triển khai/biểu diễn vẫn theo dõi riêng ở mục 8.

## 4. Review riêng PR #123 sau đối chiếu nguồn

| Nội dung | Kết quả rà thiết kế |
| --- | --- |
| Retry sau commit, TC-F06-03 | Cùng Ticket ID, một conversion; thông báo đã giải quyết riêng lẻ không thay cho vé hiện có. |
| BR-19, TC-F06-04/15/16 | Ca Huy vẫn giữ; thiếu chứng từ độc lập, proof/reference trùng, audit rollback, unmatched/expired/issued/used có oracle riêng. |
| Selected/extra receipt, TC-F06-20 | Hoàn extra receipt cùng Reservation không nhả suất của khoản chính, không đổi gross hoặc chặn phát vé còn đủ điều kiện. |
| Cạnh tranh hoàn/TX-B, TC-F06-21 | Hai thứ tự commit có oracle riêng; không vừa issue vừa release cùng Allocation; issuance-first không tự hủy vé hoặc bắt ngoại lệ đã giải quyết mở lại. |
| BR-20/NFR-04 | Giữ commit trước hạn thay vì chỉ final check dưới lock; đủ 20 ca với cả issued Ticket và email initiation trong 60 giây, clock/correlation có evidence. |
| F07 và source seed hiện tại | `tkt_issued_unchecked` không có AttendanceRecord; `tkt_issued_free` có empty compatibility row. First valid check-in tạo/populate một row. CSV dùng nhãn dẫn xuất. |
| Hai thiết bị, lỗi và NFR-01 | Một transition mỗi thao tác; lost response phải đối soát server; mỗi browser thật có 100 decoded attempts, ít nhất 95 đúng trong tối đa 2.000 ms. Unverified không bị bỏ khỏi mẫu. |
| Giới hạn kết luận | Chưa chạy app/DB/SePay/camera/staging; no findings mới trong PR không phải bằng chứng bảo mật, hiệu năng hoặc chức năng đã đạt PA5. |

## 5. Giữ mã ca và cách bàn giao qua các nhánh

Các số mã local đã tồn tại trước lượt sửa được giữ nguyên. Không thể chép đè cả file từ PR vì có số trùng nhưng nghĩa khác.

| Mã trên PR | Nội dung | Mã/điểm tương ứng ở local sau sửa |
| --- | --- | --- |
| PR #124 TC-F01-24 | Rollback khi audit lỗi. | TC-F01-25 đã có local, rộng hơn: business-write và actual audit-write failure cho từng hành động BR-11 F01. |
| PR #124 TC-F01-25 | Guest gọi protected route. | TC-F01-21/DT-F01-01 của local đã phân biệt public và protected; Học rà khi gộp để không bỏ ca. |
| PR #125 TC-F08-14 | Lỗi generation hoặc audit. | Local TC-F08-15/16 tách hai fault, giữ nguyên cả hai. |
| PR #125 TC-F08-15 | Lỗi đọc dashboard ban đầu. | Local TC-F08-14 đã có read/aggregation độc lập. |
| PR #125 TC-F08-02 | Paid/free CSV, audit tại response start. | Nhận các kiểm chứng này vào TC-F08-02 của nhánh #114, giữ các ca nháp 14–19 đã đối chiếu. |
| PR #123 F06/F07 | Bộ Minh đã ghim e119257. | Giữ nguyên trong snapshot kiểm tra; không ghi đè F06/F07 checkout. |

Bản sửa F04 lấy từ đúng main đã merge PR #82 rồi sửa TC-F04-09. F05/F06/F07 trên nhánh #114 giữ nguyên main; không sao chép F06/F07 từ PR #123. F01/F08 giữ những sửa Docs có nguồn thuộc lượt rà #114, nên có phần chồng với PR #124/#125. Chủ phần đối chiếu bảng trên và diff khi chọn thứ tự gộp; chưa đổi hai PR của Học.

## 6. Ma trận đối chiếu đủ 47 FR sau sửa

Mỗi dòng đã đọc định nghĩa FR/AC gốc và kiểm lại ý nghĩa kết quả mong đợi với Markdown/contracts. Cột ca được trích từ đúng section 4 của bộ snapshot kiểm. Các trạng thái dưới đây mô tả **thiết kế kiểm thử**, không phải Actual Result PA5.

### F01 · Học

Nguồn: PA2 §5.1/§5.4, SPEC mục F01 và contracts. Bản sửa local trong `docs/test/F01.md`.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F01-01` | Đăng ký với tên tối đa 150 ký tự, đúng miền email, mật khẩu hợp lệ; chỉ kích hoạt sau link hiện tại, dùng một lần; gửi lại có khoảng chờ 60 giây. | `TC-F01-01`, `TC-F01-02`, `TC-F01-03`, `TC-F01-04`, `TC-F01-23` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-02` | Đăng nhập đúng tạo phiên; sai thông tin, chưa xác minh hoặc bị khóa không tạo phiên và dùng thông báo thất bại chung. | `TC-F01-02`, `TC-F01-04`, `TC-F01-05`, `TC-F01-06`, `TC-F01-15`, `TC-F01-23` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-03` | Logout và hết hạn idle 30 phút hoặc tuổi tuyệt đối 8 giờ làm phiên cũ vô hiệu; hoạt động liên tục không kéo dài tuổi tuyệt đối. | `TC-F01-07`, `TC-F01-08`, `TC-F01-09`, `TC-F01-15` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-04` | Mỗi request được bảo vệ kiểm tài khoản, vai trò và phạm vi hiện tại; quyền độc lập ngoài phạm vi bị thu hồi vẫn dùng được. | `TC-F01-04`, `TC-F01-10`, `TC-F01-11`, `TC-F01-13`, `TC-F01-14`, `TC-F01-16`, `TC-F01-17`, `TC-F01-21` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-05` | Guest và người đã đăng nhập chỉ xem catalogue/thông tin công khai của Published; Draft không lộ qua URL trực tiếp; catalogue có trạng thái rỗng thật. | `TC-F01-21` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-06` | Admin tạo tổ chức với mã duy nhất, loại và tuyến hợp lệ; CLB chỉ trỏ đến đơn vị duyệt đang hoạt động. | `TC-F01-18` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-07` | Đổi tên giữ mã/loại/tuyến/lịch sử; vô hiệu hóa xét đủ dữ liệu phụ thuộc BR-10, không tự đặt cửa sổ thời gian mới. | `TC-F01-18`, `TC-F01-19`, `TC-F01-20`, `TC-F01-24`, `TC-F01-25` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-08` | Chỉ Admin cấp/thu hồi Organiser theo CLB và Approver theo đơn vị; việc thay quyền và audit cùng commit. | `TC-F01-11`, `TC-F01-12`, `TC-F01-13`, `TC-F01-14`, `TC-F01-25` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-09` | Khóa/mở khóa tài khoản thường; không khóa Admin; khóa hủy phiên cũ và mở khóa không khôi phục phiên cũ. | `TC-F01-14`, `TC-F01-15`, `TC-F01-25` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-10` | Organiser liệt kê/gán/gỡ Checker đủ điều kiện chỉ cho Event của CLB mình; gán/gỡ có audit. | `TC-F01-16`, `TC-F01-17`, `TC-F01-25` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-11` | Chỉ Admin xem audit mới nhất trước, phân trang; không sửa/xóa audit. | `TC-F01-22` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |
| `FR-F01-12` | Audit chứa actor/time/action/target/outcome; thay đổi dữ liệu và audit cùng commit hoặc cùng rollback; không phát CSV trước audit. | `TC-F01-11`, `TC-F01-12`, `TC-F01-14`, `TC-F01-15`, `TC-F01-16`, `TC-F01-20`, `TC-F01-25`, `TC-F08-02`, `TC-F08-10`, `TC-F08-15`, `TC-F08-16` | Giữ ánh xạ local đúng PA2; exact expiry và quyền độc lập đã rà. Học review bản ghép. |

### F02 · Huy

Nguồn: PA2 §5.1/§5.4, SPEC mục F02 và contracts. Bản F02 từ main a4e9586 được giữ nguyên trong snapshot kiểm tra.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F02-01` | Đúng Organiser tạo một Draft hợp lệ, poster PNG/JPEG tối đa 5 MiB, sức chứa nguyên dương, metadata và audit; chưa có vòng duyệt. | `TC-F02-01`, `TC-F02-02`, `TC-F02-03`, `TC-F02-04`, `TC-F02-18`, `TC-F02-20`, `TC-F02-21`, `TC-F02-27` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F02-02` | Chỉ sửa Draft/Changes Requested trong CLB; giữ danh tính/tuyến/lịch sử, chặn dữ liệu sửa làm sai cấu hình vé; hủy sửa giữ bản đã lưu. | `TC-F02-05`, `TC-F02-06`, `TC-F02-07`, `TC-F02-10`, `TC-F02-11`, `TC-F02-19`, `TC-F02-21`, `TC-F02-24`, `TC-F02-27` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F02-03` | Gửi Draft với start tương lai và tuyến gốc đang hoạt động; xác nhận đúng đơn vị, tạo vòng 1 và một queue entry cùng audit; hủy không đổi dữ liệu. | `TC-F02-07`, `TC-F02-08`, `TC-F02-09`, `TC-F02-11`, `TC-F02-16`, `TC-F02-20`, `TC-F02-21`, `TC-F02-23` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F02-04` | Gửi lại cùng Event từ Changes Requested, tăng vòng đúng 1 và giữ quyết định cũ; sau Rejected tạo đề xuất mới. | `TC-F02-07`, `TC-F02-09`, `TC-F02-10`, `TC-F02-11`, `TC-F02-16`, `TC-F02-17`, `TC-F02-20`, `TC-F02-21`, `TC-F02-23` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F02-05` | List/status/history chỉ trong CLB; lỗi truy xuất khác kết quả rỗng, Retry lấy dữ liệu mới trong quyền hiện tại. | `TC-F02-10`, `TC-F02-14`, `TC-F02-15`, `TC-F02-21`, `TC-F02-26` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F02-06` | Chỉ Approved có vé hợp lệ được Published, kể cả tại/sau khóa cấu hình vé; công bố lặp hoặc đồng thời chỉ một chuyển trạng thái; lỗi lưu không lộ công khai. | `TC-F02-07`, `TC-F02-12`, `TC-F02-13`, `TC-F02-21`, `TC-F02-22`, `TC-F02-25`, `TC-F02-28` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |

### F03 · Huy

Nguồn: PA2 §5.1/§5.4, SPEC mục F03 và contracts. Bản F03 từ main a4e9586 được giữ nguyên trong snapshot kiểm tra.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F03-01` | Queue chỉ có Submitted của đúng đơn vị, mỗi Event một lần, đúng title/CLB/thời gian vòng hiện tại; rỗng thật khi không có dữ liệu. | `TC-F03-01`, `TC-F03-02`, `TC-F03-17` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F03-02` | Đúng Approver đọc nội dung vòng hiện tại, poster, lịch sử và loại vé nếu có; ngoài đơn vị không lộ chi tiết. | `TC-F03-03`, `TC-F03-04`, `TC-F03-17` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F03-03` | Approve đúng vòng Submitted, một quyết định và audit, Approved chưa công khai; tự duyệt/sai quyền bị chặn. | `TC-F03-05`, `TC-F03-09`, `TC-F03-10`, `TC-F03-12`, `TC-F03-16`, `TC-F03-17`, `TC-F03-18` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F03-04` | Reject cần lý do có nội dung; lưu Rejected và audit nguyên tử, kết thúc đề xuất; không ghi đè vòng đã quyết định. | `TC-F03-06`, `TC-F03-08`, `TC-F03-09`, `TC-F03-10`, `TC-F03-12`, `TC-F03-16`, `TC-F03-17`, `TC-F03-18` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F03-05` | Request Changes cần mô tả; lưu trạng thái và audit, cho F02 gửi vòng mới cùng Event; hủy/thiếu mô tả không ghi quyết định. | `TC-F03-07`, `TC-F03-08`, `TC-F03-09`, `TC-F03-10`, `TC-F03-16`, `TC-F03-17`, `TC-F03-18` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F03-06` | Lịch sử nối thêm, đủ vòng/đơn vị/quyết định/thời gian/lý do; hai quyết định tranh cùng vòng chỉ một commit; rollback không lưu một phần. | `TC-F03-11`, `TC-F03-12`, `TC-F03-15`, `TC-F03-17`, `TC-F03-19` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F03-07` | Tìm lịch sử theo title trong đơn vị được cấp quyền; không khớp là rỗng, lỗi đọc phải Unavailable/Retry và không đổi quyết định. | `TC-F03-13`, `TC-F03-14`, `TC-F03-17`, `TC-F03-19` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |

### F04 · Kiệt

Nguồn: PA2 §5.1/§5.4, SPEC mục F04 và contracts. Bản sửa local trong `docs/test/F04.md`.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F04-01` | Thêm loại vé với giá VND nguyên không âm, quantity/limit nguyên dương, tổng không vượt capacity và lịch bán hợp lệ; đúng quyền trước khóa. | `TC-F04-01`, `TC-F04-02`, `TC-F04-03`, `TC-F04-04`, `TC-F04-06`, `TC-F04-09`, `TC-F04-10` | R1 đã sửa dữ liệu local, giữ oracle sức chứa. Kiệt review. |
| `FR-F04-02` | Sửa trước min(salesStart) toàn Event; tại/sau khóa chặn thêm và sửa kể cả loại bắt đầu muộn; không đổi giá đã lưu trên Reservation. | `TC-F04-01`, `TC-F04-02`, `TC-F04-04`, `TC-F04-05`, `TC-F04-06`, `TC-F04-09` | R1 đã sửa dữ liệu local, giữ oracle sức chứa. Kiệt review. |
| `FR-F04-03` | Public chỉ thấy vé của Published, tên/giá/lịch/tồn đúng, hết vé hoặc ngoài cửa sổ không đặt được; không lộ dữ liệu riêng tư. | `TC-F04-07`, `TC-F04-08`, `TC-F04-10` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |

### F05 · Kiệt

Nguồn: PA2 §5.1/§5.4, SPEC mục F05 và contracts. Bản F05 từ main a4e9586 được giữ nguyên trong snapshot kiểm tra.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F05-01` | Attendee hợp lệ đặt đúng một vé trong cửa sổ [start,end); giữ suất và giới hạn tài khoản nguyên tử, không vượt tồn, retry cùng request không nhân đơn. | `TC-F05-01`, `TC-F05-05`, `TC-F05-06`, `TC-F05-07`, `TC-F05-08`, `TC-F05-12` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F05-02` | Hold trả phí 15 phút theo server; đúng hạn nhả suất chưa xác nhận một lần; confirmation commit trước hạn giữ suất; tại/sau hạn là trễ. | `TC-F05-02`, `TC-F05-08` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F05-03` | Vé miễn phí tạo Reservation/Allocation/Ticket cùng transaction, không gọi SePay; lỗi rollback hết, retry trả cùng mã đơn/vé. | `TC-F05-03` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F05-04` | Checkout SePay BANK_TRANSFER ký server, VND và invoice/giá đã lưu; retry không tạo invoice thứ hai, đơn không còn payable bị chặn. | `TC-F05-09`, `TC-F05-10`, `TC-F05-11` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F05-05` | Trang thanh toán/quay về chỉ chủ đơn đọc số tiền/hạn/trạng thái server; tham số success/cancel/error không xác nhận hoặc hủy thanh toán. | `TC-F05-04`, `TC-F05-09`, `TC-F05-10`, `TC-F05-11`, `TC-F05-12` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |

### F06 · Minh; Huy rà BR-19

Nguồn: PA2 §5.1/§5.4, SPEC mục F06 và contracts. F06 trong cây PR giữ nguyên main a4e9586; bản e119257 của PR #123 được review riêng.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F06-01` | Xác thực IPN tách khỏi chữ ký checkout; đối chiếu identity/invoice/channel/method/currency/amount/success; replay không thêm receipt/vé/gross. | `TC-F06-01`, `TC-F06-02`, `TC-F06-05`, `TC-F06-06`, `TC-F06-07`, `TC-F06-08`, `TC-F06-09`, `TC-F06-17`, `TC-F06-19` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F06-02` | Một đơn đủ điều kiện phát đúng một QR ký số; convert Allocation nguyên tử; free path chung transaction; retry trả cùng Ticket ID. | `TC-F06-01`, `TC-F06-03`, `TC-F06-05`, `TC-F06-08`, `TC-F06-10`, `TC-F06-17`, `TC-F06-18`, `TC-F06-20`, `TC-F06-21` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F06-03` | Email bắt đầu sau commit vé; dispatch lỗi vẫn giữ vé trong My Tickets và gửi lại chính vé đó. | `TC-F06-05`, `TC-F06-11`, `TC-F06-18` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F06-04` | My Tickets list/detail/QR chỉ cho chủ vé, giữ dữ liệu lịch sử khi Organisation vô hiệu; phân biệt empty/pending/error, không tạo vé giả. | `TC-F06-11`, `TC-F06-12` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F06-05` | Giữ bằng chứng ngoại lệ tiền đã nhận: late/unmatched/mismatch/extra/issuance failure; BR-20 dựa commit trước expiry, không dựa redirect hoặc bank time. | `TC-F06-01`, `TC-F06-02`, `TC-F06-03`, `TC-F06-06`, `TC-F06-07`, `TC-F06-08`, `TC-F06-09`, `TC-F06-13`, `TC-F06-17`, `TC-F06-19` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F06-06` | Chỉ Admin đang có quyền đọc danh sách/chi tiết ngoại lệ; unmatched không bịa liên kết đơn, Allocation hoặc vé, không lộ secret. | `TC-F06-14` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F06-07` | Admin retry an toàn hoặc ghi hoàn toàn phần có đủ chứng từ; chặn thiếu/trùng/lặp/partial/issued; chỉ refund selected receipt đủ điều kiện nhả suất; audit nguyên tử và gross không đổi. | `TC-F06-03`, `TC-F06-04`, `TC-F06-15`, `TC-F06-16`, `TC-F06-17`, `TC-F06-20`, `TC-F06-21` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |

### F07 · Minh Docs; Kiệt Code

Nguồn: PA2 §5.1/§5.4, SPEC mục F07 và contracts. F07 trong cây PR giữ nguyên main a4e9586; bản e119257 của PR #123 được review riêng.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F07-01` | Checker có assignment hiện tại mở đúng scanner/camera; Guest/sai Event/thu hồi assignment bị chặn ở server, có hướng dẫn khôi phục camera/kết nối. | `TC-F07-03`, `TC-F07-04`, `TC-F07-11`, `TC-F07-12` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F07-02` | Check-in xác thực QR/vé/Event, chỉ từ chưa check-in; không chặn chỉ vì giờ Event; đồng thời chỉ một Valid và một timestamp. | `TC-F07-01`, `TC-F07-02`, `TC-F07-05`, `TC-F07-07`, `TC-F07-08`, `TC-F07-09` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F07-03` | Check-out chỉ sau check-in, ghi một lần; trước check-in Invalid, lặp Already Used; không sửa check-in cũ. | `TC-F07-01`, `TC-F07-02`, `TC-F07-06`, `TC-F07-07`, `TC-F07-10` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |
| `FR-F07-04` | Phone hiện đúng thao tác, Valid/Already Used/Invalid và thời gian đã lưu; lỗi kỹ thuật khác kết quả nghiệp vụ, mất response phải đối soát server. | `TC-F07-01`, `TC-F07-02`, `TC-F07-06`, `TC-F07-07`, `TC-F07-08`, `TC-F07-09`, `TC-F07-10`, `TC-F07-12`, `TC-F07-13`, `TC-F07-14` | Đối chiếu trực tiếp PA2 và Markdown; thiết kế phù hợp. Chưa chạy PA5. |

### F08 · Học

Nguồn: PA2 §5.1/§5.4, SPEC mục F08 và contracts. Bản sửa local trong `docs/test/F08.md`.

| FR | Kết quả mong đợi đã đối chiếu | Ca trong bộ dự kiến | Kết quả rà và chủ phần |
| --- | --- | --- | --- |
| `FR-F08-01` | Đúng Organiser xem issued count, gross theo selected receipts và ever-checked-in rate; refunded gross giữ nguyên, free/extra/mismatch/late không cộng; làm tròn 1 chữ số. Cập nhật trong 5 giây thuộc FR này theo PA2/NFR-05. | `TC-F08-01`, `TC-F08-03`, `TC-F08-05`, `TC-F08-06`, `TC-F08-07`, `TC-F08-08`, `TC-F08-11`, `TC-F08-17`, `TC-F08-18`, `TC-F08-19` | Q2 đã chốt theo PA2; Học review bản ghép. |
| `FR-F08-02` | Loading/empty/unavailable/last-known khác nhau; Retry dùng quyền hiện tại, lỗi ban đầu không bịa số 0; cập nhật chỉ từ dữ liệu commit. | `TC-F08-01`, `TC-F08-03`, `TC-F08-04`, `TC-F08-05`, `TC-F08-13`, `TC-F08-14` | Giữ trạng thái dữ liệu/Retry; không gán riêng NFR-05 vào mã này. |
| `FR-F08-03` | CSV một dòng mỗi issued Ticket đúng Event, 10 cột, BOM/comma/quoting, +07:00, giờ trống phù hợp; văn bản an toàn, không QR/secret; audit commit trước response. | `TC-F08-02`, `TC-F08-09`, `TC-F08-10`, `TC-F08-12`, `TC-F08-15`, `TC-F08-16`, `TC-F08-17`, `TC-F08-18` | R3 đã bổ sung 18 biến thể, audit trước response và paid/free. Học/Kiệt/Minh review mapping. |

## 7. Kiểm tra và bằng chứng

| Phạm vi | Lệnh/phép kiểm | Kết quả |
| --- | --- | --- |
| Cây nội dung PR cho issue #114 từ main a4e9586 | `node scripts/test-cases.mjs --strict` | Exit 0; 47/47 FR, 148 ca, 20/20 đặc tả, 0 lỗi, 0 cảnh báo. |
| Bộ ghép thử trước đó, có F06/F07 từ PR #123 | Cùng lệnh trên snapshot riêng | Exit 0; 47/47 FR, 148 ca, 20/20 đặc tả, 0 lỗi, 0 cảnh báo; không dùng thay cây PR cho issue #114. |
| Checkout cũ có bản nháp | `node scripts/test-cases.mjs` | Exit 0; 42/47 FR, 136 ca, 17/20 đặc tả, 0 lỗi, 2 cảnh báo vì nhánh chưa có F05. Không dùng số này đại diện main. |
| Source mapping | Đối chiếu trực tiếp bảng 47 FR PA2; kiểm FR/AC/BR/UC/NFR references của file sửa với nguồn; kiểm hash PA2. | Đủ 47 ID, không thêm mã giả, nguồn PA2 không đổi. |
| Fixture R1 | Tính từng request riêng và cả hai thứ tự tuần tự sau lock ở 3 biến thể. | 6 lượt phân tích có một commit, giữ tổng không vượt capacity 100. Không phải kết quả race trên DB. |
| R2/R3 | Đọc lại exact boundaries, independent token/session và 18 cặp field/prefix cùng oracle. | Giữ các biên đã có; không trộn used-token với expiry hoặc input rejection với export neutralisation. Chưa chạy tính năng. |
| Bảo toàn | So trước/sau ID ca, 3 đặc tả F01/2 đặc tả F08, header/cột mục 1–5, index/HEAD; giữ README và prefix log cũ. | Không renumber hoặc xóa ca/đặc tả; không thay runtime/checker/ADR hoặc nguồn PA2. |
| Diff | `git diff --check`, đọc diff theo file so backup đầu lượt, kiểm Markdown links và số dòng/ID. | Kết quả kiểm cuối ở evidence, không coi retry checker là sửa flaky test. |

Số ca F01–F08 là **25, 28, 19, 10, 12, 21, 14, 19**, tổng **148**; quota đặc tả **3, 2, 2, 2, 3, 4, 2, 2**, tổng **20**. Tăng từ bộ PR dự kiến 144 lên 148 do giữ thêm bốn ca F08 đã có trong nháp local, không phải bốn kết quả chạy mới.

Evidence local đợt sửa: `D:/Temp/unievent-pa43-fix-7uy3ul85`. Evidence xuất bản/kiểm đúng cây PR: `D:/Temp/unievent-pa43-publish-4d_mwbmi`, gồm manifest phạm vi, bảo toàn checkout, checker output và so sánh cây commit. CI của PR là bằng chứng công khai khi có kết quả; không mặc nhiên coi đã pass. Báo cáo independent review trước sửa được giữ nguyên trong backup; không xóa dấu vết findings.

## 8. Phần tiếp theo và giới hạn

- **Huy:** bàn giao kết quả #114 qua PR #126 và rà lại đúng head khi chủ phần sửa/push. Review PR #123 vẫn ở phạm vi tài liệu, chưa gửi approval. Chưa tick/đóng issue.
- **Học:** review F01/F08, đối chiếu mã ca trùng số, gộp nguồn SPEC và sinh TRACEABILITY từ bộ final; quản lý clock, throttle, fault hooks, guard, seed/staging và PA4 #116.
- **Kiệt:** review sửa tiền đề F04; chốt API/read/loader/clock F04, biểu diễn Allocation/Reservation và shared lock hoàn/TX-B; triển khai scanner.
- **Minh:** review liên kết F06/F07 → F08 và phối hợp QR, duplicate-proof/evidence storage, công cụ và kết quả PA5.
- Nhãn CSV PAID/FREE và ba nhãn attendance được đưa vào contracts dưới dạng **đề xuất đang chờ review điểm nối**, không giả lập approval thay Kiệt/Minh. Ý nghĩa paid/free/ever-checked-in đã đúng luật nguồn.
- Không suy rộng đủ 47 FR hoặc checker xanh thành main đã merge, app đã chạy đúng, CI đã kiểm patch này, staging hoàn tất hoặc Học đã nhận bàn giao. Không bảo đảm tuyệt đối không còn sai sót; mỗi claim giới hạn ở nguồn và phép kiểm được liệt kê.
