# PA5.3 — Kiểm thử theo rủi ro cho thanh toán, giữ chỗ và soát vé

Tài liệu này ánh xạ **rủi ro → FR/BR → ca kiểm thử (TC) hiện có → file/tên test → lớp kiểm thử → trạng thái chạy**. Nó phục vụ quyết định đóng băng code PA5.3. Mục tiêu là bằng chứng cho từng rủi ro, không phải con số coverage tổng.

> **Đã kiểm tra local: 464/464 API unit và 135/135 PostgreSQL E2E đạt.**
> Worker viết test/docs; caller đã review, sửa lỗi kiểu qua worker và chạy lệnh thật. Chưa chạy E1/thiết bị trong nhiệm vụ này; các mục tương ứng vẫn Pending. Kết quả được thu local trước commit; chưa merge hoặc deploy E1.

## 1. Phạm vi và quy ước

- Nguồn chuẩn: `docs/requirements/UNIEVENT-SPEC.md` (F05, F06, F07, BR-13–15, BR-17–22; BR-10 chỉ cho ràng buộc vô hiệu tổ chức ở P1-16), `docs/design/contracts.md`, ADR-002/003/005, `docs/test/F05.md`, `F06.md`, `F07.md`.
- Nếu code hiện tại khác đặc tả, đặc tả đã duyệt quyết định kết quả mong đợi. Mục 5 liệt kê điểm chưa chắc để chủ tính năng quyết định; test không hạ kỳ vọng để làm xanh.
- Đề xuất PA3 về lần kiểm tra cuối dưới khóa cho BR-20 **chưa được duyệt**. Test chỉ khẳng định luật PA2 hiện hành: xác nhận hợp lệ đầu tiên phải commit **trước** `expiresAt`; tại mốc hoặc sau mốc là thanh toán trễ.

### Lớp kiểm thử

| Ký hiệu | Lớp | Chứng minh được | Không chứng minh được |
| --- | --- | --- | --- |
| **U-mock** | Unit chạy service thật, mock biên Prisma/Clock/Config/Mail/TicketIssuance | Nhánh nghiệp vụ, thứ tự gọi, dữ liệu ghi, từ chối, lặp, lỗi ném lại | Khóa `FOR UPDATE`, đồng thời, rollback thật, ràng buộc DB, trigger |
| **U-rule** | Unit hàm thuần (`*.rules`, `*.policy`) | Bảng quyết định, biên | Tích hợp |
| **E2E-PG** | PostgreSQL E2E có sẵn | Khóa, transaction, ràng buộc, đồng thời, rollback | Giao diện, thiết bị, E1 |
| **Thiết bị/E1** | Kiểm tra tay hoặc môi trường E1 | Camera, SePay thật, email thật, worker E1 | Chưa có bằng chứng |

`$transaction` trong mock chỉ chạy callback. Test dùng nó **không** tuyên bố đã kiểm chứng khóa hay atomicity. Chỗ nào test nói "rollback", ý là lỗi được ném ra cho caller và không có kết quả thành công giả; hành vi hoàn tác thật nằm ở E2E-PG.

### File mới (chỉ test và helper test)

| File | Vai trò |
| --- | --- |
| `src/api/src/testing/service-test-kit-spec.ts` | Helper nhỏ: config giả, clock giả theo kịch bản, `TicketQrService` thật với secret giả, lỗi P2002 giả. Tên kết thúc `-spec.ts` nên bị loại khỏi build (`tsconfig.build.json`) và không bị Vitest coi là suite. |
| `src/api/src/payments/payment-ipn.service.spec.ts` | IPN SePay R1–R11, BR-17, BR-20 |
| `src/api/src/payments/payment-exceptions.service.spec.ts` | Recovery, hoàn tiền ngoài hệ thống, retry, doanh thu gộp |
| `src/api/src/tickets/ticket-issuance.service.spec.ts` | Phát vé miễn phí/trả phí, TX-B lỗi và retry, email |
| `src/api/src/tickets/my-tickets.service.spec.ts` | My Tickets đúng chủ/sai chủ, báo thanh toán không IPN |
| `src/api/src/reservations/reservations.service.spec.ts` | Giữ chỗ, idempotent, hết hạn, checkout, sweep (bổ sung, không nhân đôi `reservations-expiry-worker.spec.ts`) |
| `src/api/src/demo/demo.service.spec.ts` | Guard demo: trạng thái, xác nhận reset, cấu hình kết nối, registry |
| `src/api/src/demo/demo.service.client.spec.ts` | Demo: client theo run, ngắt kết nối, ngữ cảnh request (mock PrismaClient/adapter) |
| `src/api/src/attendance/attendance.service.spec.ts` | Quét check-in/check-out, quyền Checker, đối soát |

Không sửa runtime, schema, migration, dependency, spec hiện có hay E2E hiện có.

## 2. Baseline và số liệu thực đo

Base runtime: 5733f4614390847e12ec95b28b67976137ad22ae. Node 24.22.1; Vitest 4.1.12/V8; maxWorkers=2. Runtime/dependency không đổi; giữ nguyên 26 file và mẫu số.

| Chỉ số | Trước | Sau | Tăng (điểm %) |
| --- | --- | --- | --- |
| Statements | 42.95% (1012/2356) | 78.56% (1851/2356) | +35.61 |
| Branches | 40.12% (857/2136) | 76.12% (1626/2136) | +36.00 |
| Functions | 45.45% (150/330) | 76.06% (251/330) | +30.61 |
| Lines | 43.35% (995/2295) | 78.82% (1809/2295) | +35.47 |

Unit API: 161 → 464 test đạt (28 file sau bổ sung); tăng 303 test trong 8 file. Business subset 25 file (chỉ loại Prisma infrastructure): Statements 43.07% → 78.82%; Branches 40.29% → 76.44%.

Nguồn portable và lệnh tái lập: [bộ bằng chứng](../../pa/PA5/evidence/risk-based-coverage/README.md). Không gộp Web/E2E coverage hoặc lấy trung bình phần trăm các file. Baseline timeout ban đầu và lỗi typecheck đã sửa vẫn được ghi nhận trong evidence; không ghi đè lịch sử.

## 3. Ma trận rủi ro

Các unit test mới được xác minh trong lượt toàn bộ 464/464; các suite PostgreSQL E2E hiện có đạt 135/135. Dòng ghi chưa có unit riêng, E1 hoặc thiết bị vẫn giữ đúng giới hạn. Các kết quả này không được cộng vào Pass của 149 ca nghiệm thu.

### P1 — Thanh toán và phát vé

| # | Rủi ro | FR / BR | TC hiện có | Test (file → nhóm/ca) | Lớp |
| --- | --- | --- | --- | --- | --- |
| P1-01 | IPN giả hoặc sai khóa được chấp nhận; production chạy chế độ mock | FR-F06-01, BR-17 | TC-F06-01 | `payment-ipn.service.spec.ts` → "R1 xác thực IPN" (thiếu header, sai secret, production+mock, production thiếu secret, mock cục bộ, header mảng); khẳng định không chạm DB | U-mock |
| P1-02 | Thiếu mã giao dịch: tiền không đáng tin bị ghi, hoặc tiền đáng tin bị bỏ sót | FR-F06-01, FR-F06-05 | TC-F06-01 | → "R4/R5" (từ chối R5; anomaly R4; gửi lại không tạo bản hai; race P2002; lỗi khác ném lại) | U-mock |
| P1-03 | Hóa đơn lạ: mất bằng chứng tiền hoặc tạo vé | FR-F06-05 | TC-F06-01 | → "R6/R7" (R7 từ chối; R6 receipt UNMATCHED + exception MISMATCH; amount/currency null; race P2002 → replay) | U-mock |
| P1-04 | IPN lặp phát vé thêm hoặc đổi receipt gốc; lặp khác nội dung bị nuốt | FR-F06-01, FR-F06-02 | TC-F06-01, TC-F06-09 | → "R2/R3" (replay không gọi TX-B; R3 giữ bằng chứng; khử trùng anomaly; receipt legacy: hóa đơn, số tiền, currency, trạng thái) và "trùng lặp đồng thời" (kiểm tra lại trong lock, P2002) | U-mock; đồng thời thật: E2E-PG |
| P1-05 | Sai số tiền/hóa đơn/kênh làm xác nhận đơn | FR-F06-01, BR-17 | TC-F06-01 | → "R8/R9" (R9 từ chối; R8 UNMATCHED, đơn vẫn HOLDING, không vé) | U-mock |
| P1-06 | Chuyển khoản thừa làm đổi link xác nhận hoặc phát vé thêm | FR-F06-05, BR-17, BR-19, BR-22 | TC-F06-09 | → "R10" (đơn đã có receipt xác nhận; HOLDING có br20-pending) | U-mock |
| P1-07 | BR-20: đúng hạn / đúng mốc / quá hạn | FR-F06-01, FR-F06-05, BR-20 | TC-F06-05, 06, 07 | → "R11" (1 ms trước mốc được xác nhận; đúng mốc và quá hạn là LATE, không link receipt, không vé; đơn EXPIRED, mất suất, không có `expiresAt`) | U-mock |
| P1-08 | BR-20: commit chạm biên mốc, không chứng minh được thời điểm | BR-20, BR-22 | TC-F06-19 | → "R11" (probe trước commit chạm biên → ghi PENDING_COMMIT_TIME_EVIDENCE rolledBack; stall sau commit → PENDING, không gọi TX-B; deadline crossed → LATE_AFTER_ROLLBACK; P2002/lỗi khác ở bước ghi nhận) | U-mock; hoàn tác thật: E2E-PG |
| P1-09 | Phát vé đúng một lần; TX-B lỗi và retry | FR-F06-02, FR-F06-07 | TC-F06-03, 05 | `ticket-issuance.service.spec.ts` → "đường thành công", "ALREADY_ISSUED", "lỗi TX-B tự động" (ISSUANCE_FAILURE dedupKey, dùng lại, race P2002, lỗi khác ném lại); `payment-ipn.service.spec.ts` → CONFIRMED_ISSUANCE_FAILED | U-mock; đúng một vé dưới đồng thời: E2E-PG |
| P1-10 | Hoàn tiền cạnh tranh với phát vé | FR-F06-07, BR-19 | TC-F06-21 | `ticket-issuance.service.spec.ts` → INELIGIBLE: CONFIRMING_RECEIPT_REFUNDED, ALLOCATION_NOT_RETAINED, RESERVATION_NOT_CONFIRMED; admin retry ném 409 đúng mã; `payment-exceptions.service.spec.ts` → hoàn đủ nhả đúng một suất; đã phát vé → chỉ policy review | U-mock; cạnh tranh khóa thật: E2E-PG |
| P1-11 | Hoàn tiền ngoài hệ thống sai đối tượng/số tiền/lặp | FR-F06-07, BR-19 | TC-F06-04, 15, 16, 20 | `payment-exceptions.service.spec.ts` → `recordExternalRefund` (đầu vào, đã RESOLVED, thiếu receipt, trước thời điểm receipt, vượt tiền, một phần/tách lượt, đã hoàn, trùng mã/chứng từ, P2002; extra/unmatched không nhả suất; audit cùng transaction) và `recordIssuedTicketPolicyReview` | U-mock; audit nguyên tử thật: E2E-PG |
| P1-12 | Giao dịch đã xác nhận nhưng chưa phát vé bị bỏ sót hoặc phát vé sai bằng chứng | FR-F06-05, BR-20 | TC-F06-19 | → `reconcileUnissuedConfirmedReservations` (BEFORE_EXPIRY, legacy, in-flight trước/tại/sau mốc, không `expiresAt`, chạy lại không trùng, bỏ qua đơn đã phát vé/đã hoàn/mất suất/đã có exception) | U-mock |
| P1-13 | Doanh thu gộp tính sai (trễ, thừa, chờ bằng chứng, vé miễn phí) | BR-20, BR-22 | TC-F06-17 | → `getEventRevenueSnapshot` (loại receipt chờ bằng chứng/in-flight/vé miễn phí; không trừ hoàn tiền; làm tròn tỉ lệ check-in) | U-mock + U-rule (`br20-commit-evidence.policy.spec.ts` có sẵn) |
| P1-14 | Vé miễn phí: Reservation + Allocation + Ticket không cùng thành công; email sai thời điểm | FR-F05-03, FR-F06-02, FR-F06-03 | TC-F06-10 | `ticket-issuance.service.spec.ts` → `issueFreeTicketInTransaction` (tạo một vé, dùng lại, lỗi ném cho caller, không receipt); `reservations.service.spec.ts` → vé miễn phí phát trong cùng transaction, mail chỉ sau commit, lỗi phát vé thì không gửi mail | U-mock; rollback nguyên tử thật: E2E-PG |
| P1-15 | Email lỗi làm mất vé; gửi lại tạo vé mới | FR-F06-03 | TC-F06-11 | `ticket-issuance.service.spec.ts` → mail ném lỗi/accepted=false/không phải Error, cắt 120 ký tự; `resendTicketEmail` audit SUCCESS/FAILED, không tạo vé; `payment-exceptions.service.spec.ts` → danh sách email lỗi | U-mock |
| P1-16 | My Tickets lộ vé người khác; tài khoản thường; vé biến mất khi tổ chức bị vô hiệu | FR-F06-04, BR-10 | TC-F06-12 | `my-tickets.service.spec.ts` → `listMyTickets` (lọc theo `attendeeId`), `getMyTicket` (404, 403, 409, QR ký đúng, CLB bị vô hiệu vẫn xem được) | U-mock; **tài khoản Microsoft thường: Pending (mục 6)** |
| P1-17 | Báo đã trả mà không có IPN bị coi là xác nhận | FR-F06-05, AC-F06-05.3 | TC-F06-13 | `my-tickets.service.spec.ts` → `reportPaymentWithoutIpn` (cần bằng chứng, sai chủ, đơn miễn phí, đã xác nhận, báo lặp, chỉ tạo exception OPEN, không receipt/vé, cắt độ dài) | U-mock |
| P1-18 | Quyền xem/thao tác ngoại lệ thanh toán | FR-F06-06, FR-F06-07 | TC-F06-14 | Phần service: `payment-exceptions.service.spec.ts` → `listExceptions`, `getExceptionDetail`, `retryIssuance`, `resend*`. Quyền Administrator ở guard/controller **không** được phủ ở đây | U-mock (service); guard: E2E-PG hiện có |

### P2 — Giữ chỗ, hết hạn, demo

| # | Rủi ro | FR / BR | TC hiện có | Test | Lớp |
| --- | --- | --- | --- | --- | --- |
| P2-01 | Đặt vé lặp tạo đơn/suất thứ hai; requestCode dùng cho loại vé khác | FR-F05-01, BR-15 | TC-F05-06 | `reservations.service.spec.ts` → "từ chối và idempotent" (trả đơn cũ, REQUEST_CODE_CONFLICT, kiểm tra lại trong khóa, P2002) | U-mock; đồng thời thật: E2E-PG |
| P2-02 | Bán sai điều kiện (chưa công bố, CLB bị vô hiệu, ngoài cửa sổ bán, vượt giới hạn, hết suất) | FR-F05-01, BR-13–15 | TC-F05-05, 07, 08 | → "điều kiện bán vé" (kể cả đúng mốc `salesEnd`; hold hết hạn không tính giới hạn; thu hồi hold quá hạn) | U-mock |
| P2-03 | Nhả suất đúng một lần; không nhả đơn CONFIRMED/ISSUED (`HOLDING → EXPIRED`, theo `contracts.md`) | FR-F05-02, BR-18, BR-20 | TC-F05-08 | → `expireSingleReservation` (không khóa được, hết hạn nhả đúng suất, lần hai không nhả thêm, CONFIRMED/ISSUED/chưa tới hạn không đổi, đúng mốc `<= now`) | U-mock; một-lần dưới tranh chấp khóa: E2E-PG (`f05-reservations.e2e-spec.ts`, `f06-payment-fulfilment.e2e-spec.ts`) |
| P2-04 | Worker sweep: lặp/chồng lấn, lỗi, gộp demo, cấu hình chu kỳ | FR-F05-02, ADR-005 | TC-F05-08 | → `expireDueReservations`, `runScheduledExpirySweep` (gộp primary + demo, chỉ primary, lỗi được nuốt và cờ chạy được giải phóng), `onModuleInit` (chu kỳ không hợp lệ về 30 giây, tắt cứng). `reservations-expiry-worker.spec.ts` có sẵn phủ bật/tắt, hủy timer, chống chồng | U-mock; worker trên E1: Pending (mục 6) |
| P2-05 | Checkout sai: mở lại sau hết hạn hoặc khi chờ BR-20; tạo hóa đơn thứ hai | FR-F05-04, FR-F05-05 | TC-F05-09, 10, 11 | → `prepareCheckout` (404/403, đơn miễn phí, pending evidence, hết hạn, IPN thắng khóa, không còn HOLDING, dùng lại invoice/giá, bỏ `/` cuối `WEB_ORIGIN`) | U-mock |
| P2-06 | Trạng thái hiệu lực hiển thị sai (EXPIRED, PENDING_COMMIT_EVIDENCE, đã hoàn) | FR-F05-05, BR-18, BR-20 | TC-F05-04, 11 | → `getReservation`/`listMyReservations`; `my-tickets.service.spec.ts` → `effectiveStatus` của `pendingReservations` (BR-18, BR-20) | U-mock |
| P2-07 | Demo: reset không có xác nhận, sai quyền, kết nối pooler | ADR-005 | — (xem `test/demo.e2e-spec.ts`) | `demo.service.spec.ts` → `reset` guard (403, 400 confirm, 503 tắt/pooler/pgbouncer), `status`, registry hỏng, `withInvoice` | U-mock |
| P2-08 | Demo: client không được ngắt kết nối; ngữ cảnh DB rò giữa request | ADR-005 | — | `demo.service.client.spec.ts` → cấu hình adapter theo schema, ngắt kết nối mọi nhánh (kể cả lỗi), ngữ cảnh chỉ trong action, `activate` | U-mock (mock client) |
| P2-09 | Reset demo: nguyên tử, giữ danh tính, không đụng catalogue thường, vô hiệu vé/QR cũ, lỗi reset giữ run hợp lệ | ADR-005 | — | **Không có unit.** Dựa vào `test/demo.e2e-spec.ts` và regression #162 hiện có; không viết lại | E2E-PG |

### P3 — Soát vé và quyền

| # | Rủi ro | FR / BR | TC hiện có | Test | Lớp |
| --- | --- | --- | --- | --- | --- |
| P3-01 | Checker bị thu hồi/khóa/chưa xác minh/slot demo vẫn quét được | FR-F07-01 | TC-F07-04 | `attendance.service.spec.ts` → "quyền Checker" (khẳng định đủ điều kiện truy vấn; 403 cho `scanTicket`, `reconcileTicketStatus`, `getScannerEvent`) | U-mock (điều kiện truy vấn); trạng thái tài khoản thật: E2E-PG |
| P3-02 | Vòng đời check-in/check-out sai trạng thái; quét lặp; check-out trước check-in | FR-F07-02/03/04, BR-21 | TC-F07-01 (lifecycle), TC-F07-02 (quét lặp; phần sai Event ở P3-03), TC-F07-06 (check-out trước check-in) | → "vòng đời một chiều" (check-in đầu, dòng rỗng tương thích, lặp, re-entry, check-out trước check-in, check-out hợp lệ, check-out lặp, đồng hồ lùi) | U-mock + U-rule (`attendance.rules.spec.ts` có sẵn) |
| P3-02b | Check-in trước/trong/sau thời gian sự kiện đều phải Valid (BR-21) | FR-F07-02, BR-21 | TC-F07-05 | **Chưa có test unit riêng cho các mốc thời gian sự kiện** trong `attendance.service.spec.ts` (nhóm "vòng đời" không dựng ba mốc trước/trong/sau). Không tuyên bố đã phủ. Mốc giờ sự kiện: E2E-PG (`f07-attendance.e2e-spec.ts`) đã có test TC-F07-05 kiểm đủ 7 mốc thời gian và nằm trong lượt 135/135 đạt | Chưa phủ bằng unit mới |
| P3-03 | QR giả, vé không tồn tại, sai sự kiện | FR-F07-02, FR-F07-04 | TC-F07-02 (sai Event), TC-F07-07 (chữ ký sai/thiếu), TC-F07-08 (vé không tồn tại) | → "từ chối trước khi ghi" (chữ ký sai, secret khác, vé không có, đơn chưa ISSUED, WRONG_EVENT theo DB và theo QR). Nhánh "đơn chưa ISSUED" không có TC-F07 riêng | U-mock |
| P3-04 | Quét đồng thời tạo hai bản ghi hoặc ghi dở khi lỗi | FR-F07-04, NFR-08 | TC-F07-09, 10, 12 | → lỗi ghi và lỗi hook trước commit làm scan thất bại, không trả VALID giả. **Không** chứng minh khóa/rollback | E2E-PG (`f07-attendance.e2e-spec.ts`) |
| P3-05 | Đối soát sau mất phản hồi: lộ trạng thái hoặc ghi dữ liệu | FR-F07-04 | TC-F07-13 | → `reconcileTicketStatus` (chỉ đọc, không `$transaction`; không lộ trạng thái khi sai sự kiện) | U-mock |
| P3-06 | Log trace chứa QR/PII | NFR-09 | — (không có TC-F07 riêng; TC-F07-14 là hiệu năng NFR-01) | → log JSON không chứa payload QR hay secret | U-mock |
| P3-07 | Secret ký QR rơi về SESSION_SECRET trong production | NFR-09 | — | → secret (production 503, thiếu hai secret 503, token F07 trùng định dạng với `TicketQrService`) | U-mock |
| P3-08 | Camera, hiệu năng điện thoại | FR-F07-01, FR-F07-04, NFR-01, NFR-07 | TC-F07-03 (NFR-07), TC-F07-11 (NFR-07), TC-F07-14 (NFR-01, NFR-07) | **Không có test tự động.** Pending (mục 6) | Thiết bị |

## 4. Khoảng trống chưa phủ bằng unit

- Khóa `FOR UPDATE` / `SKIP LOCKED`, đồng thời giữa IPN, worker hết hạn, hoàn tiền và TX-B (TC-F06-08, TC-F06-21, TC-F07-09/10): chỉ E2E-PG chứng minh. Unit-mock không thay thế.
- Rollback thật khi ghi dữ liệu/audit lỗi: E2E-PG.
- Guard phân quyền ở controller (Administrator, Checker, Attendee, Guest): không nằm trong các spec service mới. Dựa vào E2E hiện có. Đã chạy toàn bộ E2E hiện có; chưa đo coverage E2E hoặc kết luận mọi nhánh F01 đều được phủ. Học tiếp tục rà ma trận khi nghiệm thu.
- Reset demo (P2-09): chỉ E2E-PG. Unit chạm guard và client, không chạm `reset` thành công.
- `src/api/src/auth/*.service.ts`: chưa viết test mới ở lượt này. Chưa có căn cứ rủi ro riêng cho P3 ngoài quyền Checker trong `AttendanceService`.

## 5. Quan sát từ đọc code (chưa phải lỗi đã tái hiện)

Cột **Loại bằng chứng** dùng ba nhãn: **code inspection** (chỉ đọc code, chưa có reproducer), **characterization** (test ghi lại hành vi runtime hiện tại; không phải yêu cầu) và **lỗi đã tái hiện** (có reproducer chạy). Hiện **không có** dòng nào thuộc loại thứ ba. Chủ tính năng chỉ quyết định khi nguồn (spec, contracts, ADR, TC) chưa chốt hành vi.

| # | Loại bằng chứng | Quan sát | Chủ | Hành động đề xuất |
| --- | --- | --- | --- | --- |
| O-1 | Code inspection | `payment-ipn.service.ts` `handleRecordedIdentity`: biểu thức `existing.reservation?.confirmingPaymentReceiptId !== null` là `true` khi `reservation` là `null`. Khi đó receipt đã có `immutableFields`, `classifyDtF0601Rule` trả R2/R3 trước khi dùng tham số này, nên **không có tác động quan sát được**. Ghi nhận để dọn khi sửa đoạn này. | Minh | Không cần sửa gấp |
| O-2 | Code inspection | `payment-exceptions.service.ts` `reconcileUnissuedConfirmedReservations`: chú thích mô tả "xóa link xác nhận/CONFIRMED", nhưng code chỉ cập nhật `evidence` (link write-once). Có vẻ chú thích lỗi thời. Nếu spec muốn xóa link, đây mới là lệch. | Minh | Xác nhận ý định, cập nhật chú thích |
| O-3 | Code inspection (suy luận từ thứ tự `expiresAt asc`; chưa có reproducer và không có test nào khẳng định lỗi từng dòng) | `reservations.service.ts` `expireDueReservations`: lỗi ở một dòng làm dừng cả sweep (lỗi lan lên `runScheduledExpirySweep`, bị nuốt và ghi cảnh báo). Vì sắp xếp `expiresAt asc`, một dòng lỗi lặp lại ở đầu hàng **có thể** chặn các dòng sau ở mọi chu kỳ. Nguồn (FR-F05-02, BR-18, BR-20; `contracts.md` `HOLDING → EXPIRED`) nêu "nhả Allocation đúng một lần khi đến hạn" và không nói về cô lập lỗi từng dòng, nên đây là câu hỏi mở về độ bền của worker, không phải yêu cầu đã chốt. | Kiệt | Hỏi Kiệt có cần cô lập lỗi từng dòng; nếu có, viết E2E tái hiện trước khi sửa |
| O-4 | Characterization (test `reservation không còn tồn tại...`) + code inspection | `ticket-issuance.service.ts` `issuePaidTicket` (đường tự động): `NotFoundException` do không khóa được reservation hiện được chuyển thành `ISSUANCE_FAILED` với `exceptionId` rỗng (không có exception để tạo). Test chỉ ghi lại hành vi runtime này; nguồn không nêu trường hợp, nên không phải yêu cầu. | Minh | Xác nhận hành vi mong muốn; sửa test nếu đổi |
| O-5 | Characterization (test khẳng định 403 hiện tại) | `my-tickets.service.ts` `getMyTicket`: runtime trả 403 cho vé của người khác và 404 cho vé không tồn tại. TC-F06-12 chỉ yêu cầu không lộ QR/vé của người khác, không nêu mã trạng thái, nên test 403 là ghi lại hành vi hiện tại, chưa phải kỳ vọng từ nguồn. | Minh/Huy | Chỉ cần quyết định nếu muốn chặn việc suy ra "vé có tồn tại"; nếu không, giữ test là characterization |
| O-6 | Code inspection | `payment-ipn.service.ts`: nhánh ghi nhận sau rollback luôn đặt `currency: 'VND'`, không lấy từ IPN. Với IPN đã qua BR-17 thì tiền tệ là VND nên chưa thấy lệch. | Minh | Không cần hành động nếu BR-17 giữ nguyên |

Chưa phát hiện hành vi trái đặc tả đã được xác nhận. Không có failing regression nào được giữ riêng.

## 6. Việc Pending theo người (không mô phỏng, không ghi Pass E1)

| Việc | Chủ | Bước chạy | Dữ liệu cần | Kết quả mong đợi | Nơi lưu bằng chứng | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| Retest My Tickets bằng tài khoản Microsoft thường (#156 / DEF-23) | Minh, Học | Đăng nhập tài khoản thường, mở danh sách và chi tiết vé của chính mình, thử mở vé của người khác | Tài khoản thường đã xác minh; một vé đã phát | Chỉ thấy vé của mình; không rò QR; demo pass không thay thế | Cập nhật `docs/test/PA5-F06-F07-results.md` | Pending |
| SePay sandbox/IPN, email thật, thời điểm | Minh, Kiệt | Theo quyền được cấp, một giao dịch sandbox có IPN thật | Quyền sandbox, hộp thư test | IPN được xác thực; vé và email theo BR-20; timing theo NFR-04 | Kèm log đã che dữ liệu nhạy cảm | Pending |
| Camera Android Chrome / iPhone Safari, NFR-01, NFR-07 | Minh, Kiệt | TC-F07-03, 11 (NFR-07) và 14 (NFR-01, NFR-07) trên thiết bị thật | Điện thoại, vé QR test | Camera và hiệu năng theo TC | Ảnh/ghi chú thiết bị | Pending |
| Worker tự hết hạn trên E1 | Học, Kiệt | Quan sát worker hết hạn một hold thật | E1, một hold thử | Suất được nhả đúng một lần theo chu kỳ cấu hình | Log E1 đã che | Pending |
| Trạng thái blocker hạ tầng #160 | Học | Xác minh trước kết luận release | — | Ghi rõ tình trạng | Issue #160 | Pending |

## 7. Kiểm tra đã chạy

| Lệnh / kiểm tra | Kết quả |
| --- | --- |
| API unit coverage · Vitest/V8 --maxWorkers=2 | Exit 0 · 464/464 tests · 28 files · 0 skipped; 26 selected source files |
| npm run test:e2e -w @unievent/api | Exit 0 · 135/135 tests · 12 files · PostgreSQL 17.12 disposable |
| npm run lint -w @unievent/api | Exit 0 · oxlint type-aware đạt |
| npm run lint -w @unievent/web | Exit 0 · ESLint đạt |
| npm run typecheck -w @unievent/api | Exit 0 · TypeScript đạt sau sửa narrowing trong test |
| npm run typecheck -w @unievent/web | Exit 0 · TypeScript đạt |
| npm run build --workspaces | Exit 0 · Next.js và NestJS đạt; helper test không nằm trong dist |
| node scripts/test-cases.mjs --strict | Exit 0 · 47/47 FR · 149 ca · 20/20 đặc tả · 0 errors/warnings |
| git diff --check | Exit 0 · Không có thay đổi tracked; kiểm tra UTF-8/whitespace riêng cho file mới |

Đã migrate đủ 10 migration và seed hai lần trên PostgreSQL 17.12 disposable ở loopback. Không dùng DB E1. Lượt unit coverage cuối có JSON test results và đủ 26 file kể cả zero-hit. Chi tiết lệnh, log local và số liệu: [evidence](../../pa/PA5/evidence/risk-based-coverage/README.md).

Lịch sử cần giữ: baseline đầu 160/161 do ca PNG 5 MiB timeout ở chế độ chạy song song mặc định; chạy lại giới hạn 2 worker đạt 161/161. Baseline so sánh chính thức dùng Node 24.22.1/2 worker giống after. Lỗi TypeScript trong test mới đã được worker sửa bằng kiểu/narrowing, caller kiểm tra lại đạt.

Các test BR-20 có clock giả theo kịch bản. Khi thay đổi runtime hoặc thứ tự lấy clock, cần rà lại oracle theo contract, không cập nhật test chỉ để làm xanh.

## 8. Đánh giá đóng băng

Bằng chứng tự động hiện có ủng hộ **giữ nguyên runtime và đóng băng code có điều kiện** tại release 5733f46, sau khi nhóm review bộ test local này. Không có thay đổi chức năng hoặc failing regression được xác nhận trong nhiệm vụ.

Đây chưa phải nghiệm thu toàn bộ PA5: các mục E1/thiết bị/hạ tầng ở mục 6 vẫn Pending; chủ tính năng cần rà những quan sát chưa xác nhận ở mục 5. Không diễn giải 464 unit test và 135 E2E thành 149 ca nghiệm thu/NFR đã Pass.

Bộ test và bằng chứng cần được nhóm review trước merge; runtime E1 chưa được cập nhật bởi đợt kiểm thử này. npm ci có cảnh báo audit chưa triage; Học cần rà riêng trước release cuối. Không nâng dependency trong phạm vi này. Kết quả test/coverage không thay thế đánh giá hạ tầng, bảo mật hoặc human sign-off.
