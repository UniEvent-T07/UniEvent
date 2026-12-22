# PA5.3 — Bằng chứng bổ sung kiểm thử theo rủi ro

Đo ngày 2026-12-21T15:44:10+07:00. Bản ứng dụng giữ nguyên tại 5733f4614390847e12ec95b28b67976137ad22ae; kết quả được thu trên working tree local trước khi tạo PR. Bộ thay đổi chỉ gồm test/hồ sơ, chưa merge hoặc deploy E1.

## Kết quả

Unit API: 161 → 464 test đạt, tăng 303 test trong 8 file mới. Sau bổ sung: 28 file test, 0 fail, 0 skipped. PostgreSQL E2E hiện có: 135/135 đạt trên PostgreSQL 17.12 disposable, chỉ bind loopback.

| Chỉ số | Trước | Sau | Tăng (điểm %) |
| --- | --- | --- | --- |
| Statements | 42.95% (1012/2356) | 78.56% (1851/2356) | +35.61 |
| Branches | 40.12% (857/2136) | 76.12% (1626/2136) | +36.00 |
| Functions | 45.45% (150/330) | 76.06% (251/330) | +30.61 |
| Lines | 43.35% (995/2295) | 78.82% (1809/2295) | +35.47 |

Giữ nguyên 26 file và mẫu số cho từng file/chỉ số. Include là src/**/*.service.ts, src/**/*.policy.ts, src/**/*.rules.ts. Các file zero-hit vẫn được giữ. Business subset chỉ loại src/prisma.service.ts: Statements 43.07% → 78.82%; Branches 40.29% → 76.44%. Phần trăm dùng tổng covered/tổng total; cách hiển thị cắt hai chữ số thập phân như Istanbul.

| Module | Statements trước | Statements sau | Branches trước | Branches sau |
| --- | --- | --- | --- | --- |
| src/payments | 33.12% | 93.81% | 32.67% | 88.88% |
| src/tickets | 12.92% | 97.75% | 9.93% | 98.01% |
| src/reservations | 40.26% | 98.67% | 42.22% | 96.66% |
| src/demo | 0.89% | 71.42% | 0.00% | 75.00% |
| src/attendance | 34.01% | 97.95% | 44.96% | 95.34% |

## Tệp portable

- unit-before.json, unit-after.json: metadata, covered/total và từng file với đường dẫn tương đối.
- comparison.json: kiểm tra mẫu số, delta điểm phần trăm và tổng theo module.
- checks.json: lệnh/kết quả thực chạy, provenance và giới hạn.

Raw JSON/HTML/log nằm trong logs/coverage-worker/ được Git ignore; chưa publish lên GitHub. HTML trước: unit-before-supported-node/index.html; sau: unit-after/index.html. Unit JSON test results: unit-after-tests.json. Không gộp coverage E2E/Web và không gọi HTTP smoke là browser acceptance.

## Tái lập

Dùng Node 24.22.1 và đúng lockfile/provider Vitest 4.1.12. Đo before trên checkout cô lập của base ở trên trước khi thêm test; đo after trên working tree có test mới, giữ runtime như base. Trong src/api:

    node ../../node_modules/vitest/vitest.mjs run --maxWorkers=2 --coverage --coverage.reporter=json-summary --coverage.reporter=json --coverage.reporter=html --coverage.reporter=text --coverage.reportsDirectory=../../logs/coverage-worker/<phase> '--coverage.include=src/**/*.service.ts' '--coverage.include=src/**/*.policy.ts' '--coverage.include=src/**/*.rules.ts'

Thay <phase> bằng tên thư mục before/after. Lần after còn dùng reporter JSON để lưu test results. Baseline API: 20 file/161 test; sau: 28 file/464 test. Số describe/suite trong JSON reporter khác số file; số file lấy từ testResults.

Lượt baseline đầu với Node 24.11.0/default parallelism đạt 160/161 và timeout ca PNG 5 MiB; log unit-before-output.txt được giữ. Chạy lại 2 worker đạt 161/161. Baseline so sánh chính thức sau đó được đo lại bằng Node 24.22.1/2 worker, cùng môi trường với after; không sửa assertion hay timeout test. Các lỗi typecheck trong test mới đã được sửa bằng khai báo/narrowing; giữ log ban đầu và kiểm tra cuối đạt.

## Giới hạn và bàn giao

Coverage chỉ phản ánh những nhánh đã chạy qua, không chứng minh chất lượng assertion hoặc toàn bộ nghiệm thu. Transaction mock không chứng minh lock/rollback; các ca đó dùng PostgreSQL E2E thật. Demo reset thành công đã nằm trong E2E hiện có; unit demo chủ yếu kiểm guard, registry/client và ngữ cảnh.

Còn Pending: Microsoft account thường/#156, SePay sandbox/IPN và email thật, camera Android/iPhone/NFR, expiry E1 và xác minh #160. Một số auth service và ticket-types.service vẫn chưa có unit coverage; E2E không được dùng để tự nâng các tỷ lệ unit này. Chưa thực hiện human sign-off hay nghiệm thu 149 ca PA4/PA5.

npm ci đã thành công và báo 6 mục audit (2 low, 3 high, 1 critical). Đây là output của công cụ, chưa triage tác động production; không nâng dependency hoặc dùng audit fix trong task này. Học rà riêng trước quyết định release cuối.

Thực hiện: Claude Code Sonnet (standard/medium) viết test/docs; Codex caller review và thực chạy kiểm tra. Bằng chứng này không thay thế review của thành viên.

DB test disposable đã được dừng và xóa sau kiểm tra; không giữ service test chạy nền. Docker Desktop hiện có không bị dừng để tránh ảnh hưởng công việc khác.
