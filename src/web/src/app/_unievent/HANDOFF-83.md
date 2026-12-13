# Khung Web PA5.1 và PA5.2 · Học, T07

Đối chiếu [#83](https://github.com/UniEvent-T07/UniEvent/issues/83) và [draft #127](https://github.com/UniEvent-T07/UniEvent/pull/127), từ 5302a0a. [Danh mục PA2](https://unievent-pa2-prototype.solecone.chatgpt.site/#index) có 22 trạng thái logic. [#53](https://github.com/UniEvent-T07/UniEvent/issues/53) dùng lại mã PA2. TC-F04-10 trong docs/test/F04.md nhắc thêm SC-F04-02. Kiệt cần đối chiếu lại mã này. Bản mẫu dùng chung SC-F04-01 để thêm và sửa vé.

Chạy npm run dev:web ở thư mục gốc. Bản dev tự bật mẫu. Khi build để rà trên máy, đặt NEXT_PUBLIC_UNIEVENT_FIXTURES=1 trước build. Không bật cờ này cho staging thật. Dữ liệu lưu theo tab. Đổi vai ở /me bằng Đăng xuất rồi mở lại /login trong cùng tab. Chỉ dùng thông tin giả. API Setup v0 cung cấp đọc phiên và đăng xuất. Tất cả nghiệp vụ dưới đây dùng dữ liệu mẫu, kể cả khi hiển thị phiên Setup v0.

Các đường dẫn bắt đầu bằng dấu + trong bảng thuộc /workspace/. Thay :id bằng mã của đối tượng đang mở. Các trang dùng chung UniEventProvider và PublicHeader. WorkspaceShell hiển thị menu theo vai trò, AccessRequired và WorkspaceContent kiểm tra quyền phía giao diện. API phải kiểm tra lại quyền và phạm vi.

| Mã | Đường dẫn và thành phần dùng chung | Đã có trong mẫu | Người nối và phần còn chờ |
|---|---|---|---|
| SC-F01-01 | /register | Đăng ký, xác minh, gửi lại | Học · email, hạn và tài khoản thật |
| SC-F01-02 | /login và /me | Chọn phiên, trả về đúng vé, xem quyền | Học · mật khẩu, hết phiên và chuyển hướng thật |
| SC-F01-03 | / và /events/:id | Tìm và xem sự kiện đã công bố | Học, Huy · danh mục công khai F02, Kiệt · tồn vé |
| SC-F01-04 | +roles | Cấp và thu hồi quyền | Học · phân quyền và audit |
| SC-F01-05 | +organisations | Quản lý tổ chức | Học · tuyến duyệt và điều kiện vô hiệu hóa |
| SC-F01-06 | +accounts | Khóa và mở tài khoản | Học · thu hồi phiên |
| SC-F01-07 | +proposals/:id/staff | Gán người soát vé trong trang đề xuất | Học, Kiệt · phạm vi scanner |
| SC-F01-08 | +audit | Xem nhật ký | Học · phân trang và bản ghi bất biến |
| SC-F02-01 | +proposals/new và +proposals/:id/edit | Tạo và sửa chung biểu mẫu | Huy · lưu, poster, kiểm tra dữ liệu |
| SC-F02-02 | +proposals/:id | Xác nhận gửi và gửi lại | Huy · vòng duyệt và audit |
| SC-F02-03 | +proposals và +proposals/:id | Danh sách, chi tiết, lý do, lịch sử | Huy · dữ liệu theo CLB |
| SC-F02-04 | +proposals/:id | Chặn thiếu vé, công bố và mở trang công khai | Huy, Kiệt · điều kiện F04 trong giao dịch |
| SC-F03-01 | +reviews | Hàng đợi theo đơn vị | Huy · truy vấn theo quyền |
| SC-F03-02 | +reviews/:id | Xác nhận quyết định và lý do | Huy · khóa vòng, cấm tự duyệt |
| SC-F03-03 | +reviews/history và +reviews/:id/history | Dùng chung danh sách và chi tiết | Huy · lịch sử đã gửi |
| SC-F04-01 | +proposals/:id/tickets | Thêm, sửa trước giờ khóa, kiểm tra sức chứa | Kiệt · lưu, khóa BR-12 và Allocation |
| SC-F05-01 | /events/:id?ticket=:type | Chọn và xác nhận trong trang công khai | Kiệt · giữ suất, kiểm tra tồn và yêu cầu lặp |
| SC-F05-02 | +orders/:id | VietQR minh họa, đếm ngược, chờ và hết hạn | Kiệt, Minh · hóa đơn và SePay |
| SC-F06-01 | +my-tickets và +my-tickets/:id | Danh sách đơn và vé, xem QR | Minh · xác nhận, phát vé và email |
| SC-F06-02 | +payment-exceptions và +payment-exceptions/:id | Đối soát ngoại lệ | Minh · giao dịch, chứng từ và nhật ký |
| SC-F07-01 | +checker | Camera xem trước và nhập mã mô phỏng | Kiệt · giải mã, ghi nhận, Minh · hai điện thoại thật |
| SC-F08-01 | +reports và +reports/:id | Ba chỉ số, thử lại và CSV | Học · dữ liệu F06/F07, Confirming Receipt và audit trước tải |

## Điểm nối sau khi #128 vào main

Giữ một provider và một thanh điều hướng. Khi tắt mẫu, dùng danh mục và chi tiết Published của Huy tại / và /events/:id, giữ tham số ticket cho bước F05. Dùng /proposals và /reviews cho phiên thật, giữ /workspace cho bản mẫu. Nối trang cấu hình của Kiệt tại /organiser/events/:id/ticket-types khi F04 có trên main. Không dùng phiên mẫu để gọi API ghi. Kiểm tra lại CSS, khóa phụ thuộc, liên kết theo vai trò, tải lại trang, người dùng sai CLB và cả hai đường quay về đăng nhập.

## Kiểm tra lại

- Chọn Ngày hội Công nghệ, mở đăng nhập, đăng ký, Về đăng nhập, chọn Người tham dự mới. Xác nhận đúng vé, mở VietQR, mô phỏng xác nhận rồi phát vé và mở QR. Lặp lại với sự kiện miễn phí, xác minh tài khoản mẫu và dùng Đăng nhập trên thanh điều hướng.
- Dùng Người tổ chức CLB A để sửa evt_changes_requested và gửi lại. Đổi sang Người duyệt đơn vị A, duyệt rồi kiểm tra lịch sử. Trở lại CLB A, kiểm tra chặn công bố khi thiếu vé, thêm vé và mở trang công khai sau công bố.
- Dùng Người soát vé mẫu nhập UE-DEMO-101, thử check-in hai lượt và check-out. Với CLB A, xuất CSV của Ngày hội Công nghệ. Đối chiếu nhãn với docs/design/contracts.md mục B. Mẫu dùng confirmedAt thay cho liên kết biên nhận thật. Chưa chứng minh giao dịch hoặc độ bền nhật ký.

## Kết quả rà khung ngày 13/12/2026

Edge chạy bản build có cờ mẫu, dùng 401 giả cho /api/auth/me. Kịch bản đi qua 22/22 mã trên và đạt 10 nhóm kiểm tra. Đã tạo đề xuất kèm poster, gửi, đổi vai trong cùng tab, duyệt, xác nhận chặn khi thiếu vé, thêm loại vé, công bố và tìm lại ngoài danh mục. Đã thử riêng đường sửa và gửi lại, cấu hình trước duyệt và khóa sau mở bán.

Vé trả phí giữ evt_published_paid và tt_locked qua Về đăng nhập. Vé miễn phí giữ evt_published_free và tt_free_open qua đăng ký, xác minh và Đăng nhập ở thanh trên. Đã thử QR, chờ xác nhận, phát vé, hết hạn, các trang quản trị, check-in lặp và check-out ở kích thước 360×800. Dashboard mẫu có 3 vé, 250.000 VND và 66,7%. CSV đã kiểm nhãn trả phí, miễn phí, ba trạng thái tham dự và từ chối CLB B. Web đạt 12/12 test, lint, typecheck và build. Các kết quả này chỉ áp dụng cho khung mẫu. Còn chờ E1, SePay và thiết bị thật.
