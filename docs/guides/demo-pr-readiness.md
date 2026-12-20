# Đối chiếu PR trước khi đưa bộ demo lên E1

> **Bản ghi lịch sử trước deploy.** Bảng và các điểm chặn dưới đây phản ánh lần rà tại `11381b5`, không phải danh sách PR đang mở hay trạng thái E1 hiện tại. Bộ demo đã deploy qua #161 và kiểm tra sau #162 tại `5733f46`; xem [bàn giao hiện tại](demo-handoff.md) và [kết quả E1/phần Pending](../test/PA5-E1-release-check.md). DEF-23/#156 vẫn cần retest bằng tài khoản thường; kết quả tài khoản demo không tự đóng lỗi này.

Kiểm tra ngày 20/12/2026 trên `main` `11381b518178bf9d6284266e786f3b57788d034a`. Phạm vi: nội dung thay đổi, CI và điểm nối với bộ demo; chưa thay thế việc người phụ trách duyệt toàn bộ từng PR. Chưa merge hoặc triển khai production.

| PR đang mở | Phạm vi và kết quả đối chiếu | Trước khi deploy |
| --- | --- | --- |
| [#154](https://github.com/UniEvent-T07/UniEvent/pull/154) · `11481e2` | Chỉ đồng bộ nhãn kết quả F07 trong tài liệu; không chung file với bộ demo. CI xanh, GitHub báo merge được. | Giữ nguyên các ca thiết bị đang chờ Minh. |
| [#155](https://github.com/UniEvent-T07/UniEvent/pull/155) · `7a0d705` | Bổ sung E2E F02/cấu hình vé F04, bằng chứng E1 và nhật ký AI. CI xanh, GitHub báo merge được. | Kết quả E1 còn chờ đủ vai trò; không thay bằng video local. |
| [#157](https://github.com/UniEvent-T07/UniEvent/pull/157) · `31e5e96` | Bản nháp các mục báo cáo PA5, không thay đổi runtime. CI xanh, GitHub báo merge được. | Rà lại mô tả demo và #156 sau deploy; giữ các mục chưa kiểm tra ở trạng thái chờ. |
| [#158](https://github.com/UniEvent-T07/UniEvent/pull/158) · `7f0598e` | Chặn lộ bản nháp qua quyết định duyệt và sửa UX F02/F03. File `approvals.http.spec.ts` cùng được bộ demo sửa để cung cấp mock DI, nhưng merge thử ba chiều sạch. CI xanh, GitHub báo merge được. | Nên ưu tiên rà bản sửa phân quyền trước khi nghiệm thu E1. Giữ cả test bảo mật của PR này và mock demo. |
| [#159](https://github.com/UniEvent-T07/UniEvent/pull/159) · `1f9f280` | UI dùng chung, header, CSS, font và footer. Ban đầu có xung đột tại `PublicHeader`; bộ demo đã tách `PublicDemoControls` thành phần tử riêng trong layout. Merge thử ba chiều cả `shell.tsx` và `layout.tsx` đều sạch. CI xanh, GitHub báo merge được. | Giữ banner demo ngoài header sticky, giữ `aria-current`, font, footer và các sửa tương phản/bảng của PR. |

Các file còn lại của năm PR không trùng đường dẫn bộ demo, ngoại trừ nhật ký AI PA5. Dòng setup demo được đặt trước dòng hiện có để không ghi đè dòng Huy thêm ở #155. Cần chạy merge thử theo các HEAD thực tế trước khi merge vì PR có thể cập nhật tiếp.

## Điểm chặn triển khai

- [#156](https://github.com/UniEvent-T07/UniEvent/issues/156) ghi nhận `GET /api/my-tickets` trả 500 ở E1. Phiên này đã xác minh E1 thiếu migration và bổ sung đủ 10 migration, nhưng chưa kiểm tra lại HTTP trên bản Render/Vercel mới với tài khoản Microsoft; không tự đóng issue hoặc khẳng định đã sửa triệt để.
- Đưa các PR vào `main` chỉ sau khi Học và người phụ trách duyệt. Có thể rà #158 trước, rồi #159 và bộ demo; #154/#155/#157 được rà độc lập. Không tự gộp nội dung PR khác vào nhánh demo.
- Bộ demo tắt mặc định (`DEMO_ENABLED=false`). Sau khi code mới được duyệt/deploy, cấu hình direct/session DB cùng E1, bật demo, kiểm tra sáu phiên và reset trên hai thiết bị. Không đưa service-role key lên runtime.
- SePay demo cần merchant/secret sandbox riêng và endpoint demo trong runbook. Chưa có bằng chứng thanh toán sandbox thật hoặc camera điện thoại.
- Push nhánh và mở draft PR có thể tạo Vercel Preview theo tích hợp hiện có; đây không phải nghiệm thu production. Không merge `main`, gọi deploy hook hoặc thay cấu hình production trong bước mở PR.
