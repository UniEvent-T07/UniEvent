# UniEvent

UniEvent is a web platform that lets university student clubs get event approval, sell tickets with automatic VietQR payment confirmation and check attendees in by QR code, with optional attendance-based conduct score management.

Course project of **Team T07** – Introduction to Software Engineering, Software Engineering Department, Faculty of Information Technology, University of Science (VNU-HCM).

## Team

| Member | Main role | Backup role |
| --- | --- | --- |
| Lê Nguyễn Quốc Học | Team lead / Project manager; Developer | Business analyst |
| Thái Quang Huy | Business analyst; Developer | Tester |
| Trần Vũ Anh Kiệt | Designer / Architect; Developer | Team lead / Project manager |
| Nguyễn Văn Minh | Tester / DevOps; Developer | Designer / Architect |

## Main features

| ID | Feature | Priority |
| --- | --- | --- |
| F01 | Accounts and role-based access | Must |
| F02 | Event creation and submission | Must |
| F03 | Event approval workflow | Must |
| F04 | Ticket type configuration | Must |
| F05 | Ticket reservation and VietQR payment (SePay) | Must |
| F06 | Payment confirmation and ticket issuing | Must |
| F07 | QR check-in | Must |
| F08 | Real-time organiser dashboard | Must |
| F09 | Conduct score records | Should |
| F10 | Cancellation and refund policy | Should |

## Công nghệ và hosting

- Web dùng Next.js và Tailwind CSS. API dùng NestJS và xử lý luật nghiệp vụ.
- PostgreSQL chạy bằng Docker Compose cho dev và kiểm thử. Prisma dùng `DATABASE_URL` cho ứng dụng và `DIRECT_URL` cho migration. Staging dùng Supabase PostgreSQL.
- Staging đặt web trên Vercel và API trên Render. Vercel chuyển tiếp yêu cầu REST ở `/api/*` đến Render để trình duyệt gửi cookie phiên cùng site. Kết nối Socket.IO và IPN SePay đi thẳng tới Render. [ADR-004](docs/design/adr/004-same-site-hosting-and-session-cookies.md)

## Repository structure

| Folder | Content |
| --- | --- |
| `/src` | Source code |
| `/docs/management` | Project plan; weekly status reports in `/docs/management/weekly` |
| `/docs/requirements` | Vision, SRS, use cases, mockups |
| `/docs/design` | Architecture (C4), ADRs, UML models, UI design |
| `/docs/test` | Test plan, test cases, test reports |
| `/docs/ai-usage` | AI usage logs (`PAx.md`) |
| `/docs/devops` | Tooling and automation notes |
| `/pa/PA0` … `/pa/PA5` | One sub-folder per PA submission (PDF + source files) |

## Chạy local

Cần Git, Node.js 22.22.3 trở lên trong dòng 22.x, npm và Docker có Compose.

```bash
git clone https://github.com/UniEvent-T07/UniEvent.git
cd UniEvent
npm ci
```

Tạo tệp môi trường cho hai ứng dụng bằng PowerShell.

```powershell
Copy-Item src/api/.env.example src/api/.env
Copy-Item src/web/.env.example src/web/.env.local
```

Trên Bash, dùng `cp`.

```bash
cp src/api/.env.example src/api/.env
cp src/web/.env.example src/web/.env.local
```

```bash
npm run db:up
npm run db:migrate
npm run db:seed
npm run dev
```

`npm run db:seed` và `npm run db:reset` chỉ dùng cho `unievent_dev` hoặc `unievent_test` trên địa chỉ loopback, với URL PostgreSQL không có tham số truy vấn.

Mở trang đăng nhập dev, chọn `usr_organiser_club_a`, rồi kiểm tra thông tin phiên ở `/me`. Web dùng cổng `3000`. API dùng cổng `4000` và có `GET /api/health`. [Đăng nhập dev](http://localhost:3000/dev-login)

Đăng nhập dev chỉ bật khi `DEV_LOGIN_ENABLED=true` và `NODE_ENV` khác `production`. Giữ `SESSION_SECRET` riêng cho từng môi trường triển khai.

### F01 PA5 · Supabase Auth và phiên UniEvent

1. Trong Entra, giữ ứng dụng Web single tenant VNU-HCMUS. Sao chép Callback URL của provider Azure trên Supabase vào Redirect URI của Entra. Thêm optional claim `xms_edov` cho ID token. Đặt Client ID và **giá trị** Client Secret trong provider Azure trên Supabase. Dùng Azure Tenant URL theo Directory ID của trường. Xem [hướng dẫn Azure](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure).
2. Trên Supabase E1, đặt Site URL là `https://unievent-t07.vercel.app`. Thêm chính xác `https://unievent-t07.vercel.app/api/auth/callback` vào Redirect URLs. Môi trường local riêng dùng `http://localhost:3000/api/auth/callback`. Tránh wildcard và tắt liên kết danh tính thủ công.
3. Trên API, đặt `SUPABASE_URL` là URL dự án HTTPS không có dấu / cuối, `SUPABASE_PUBLISHABLE_KEY` và `AZURE_TENANT_ID` là Directory ID dạng UUID chữ thường cho biến cuối. Giữ `SESSION_SECRET` riêng, `WEB_ORIGIN` là origin web và `DEV_LOGIN_ENABLED=false` trên E1. Web chỉ cần `API_ORIGIN` trỏ Render. Không dùng service role, SMTP hoặc khóa Microsoft ở web/API.
4. Khi được phép, chạy `npx prisma migrate deploy` từ src/api. Trong khi tắt đăng ký công khai, dùng Auth Users tạo trước sáu tài khoản demo email/password đã xác nhận, email ngoài miền trường. Ánh xạ mỗi UUID vào một User riêng trong bảng users bằng supabase_id, email chữ thường khớp, demo_slot duy nhất từ 1 đến 6, ACTIVE và email_verified_at. Không gắn tài khoản thường vào demo. Bàn giao mật khẩu qua kênh riêng.
5. Cài [hàm SQL](src/api/prisma/f01-before-user-created.sql) và chọn hàm trong [Before User Created](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook). Chỉ mở đăng ký cho lần đầu Microsoft khi hook đã hoạt động. Giữ provider Email cho demo. Hook dựa vào app_metadata do Auth đặt, từ chối mọi nguồn ngoài Azure đúng miền, kể cả tạo thêm demo qua signup. Nếu hook không khả dụng, giữ đăng ký đóng và báo chặn lần đầu Microsoft. Kiểm tra bằng yêu cầu signup mật khẩu trực tiếp trên dự án thử, xác nhận bị từ chối và không có User mới. Kiểm tra RLS và quyền Data API trên các bảng nghiệp vụ trước khi mở Auth.
6. Mở /login, thử sinh viên thứ hai. POST /api/auth/microsoft yêu cầu scope email, PKCE S256. Callback GET đổi mã ở NestJS và kiểm tra getUser, tenant, miền, danh tính duy nhất và ID. Không tự ghép email. Phiên Supabase chỉ dùng trong request. Demo gọi POST /api/auth/login, mặc định tối đa 5 lần sai trong 900 giây. Mọi POST cần Origin khớp. Tải lại, kiểm tra /api/auth/me và cookie Secure, HttpOnly, SameSite=Lax qua rewrite. Kiểm tra sau logout, 30 phút không hoạt động và 8 giờ tuyệt đối. Không ghi mã callback hoặc thông tin xác thực vào log.
7. Bộ demo đã triển khai trên E1 qua #161 và kiểm tra lại sau #162 (`5733f46`): sáu tài khoản có quyền theo vùng dữ liệu demo, đặt vé miễn phí/soát vé và reset hai lượt đạt trong phạm vi smoke. Dùng [hướng dẫn tài khoản](docs/guides/demo-accounts.md), [bàn giao/video E1](docs/guides/demo-handoff.md) và [kết quả cùng phần Pending](docs/test/PA5-E1-release-check.md). Chưa coi smoke demo là nghiệm thu SePay thật, camera điện thoại hoặc toàn bộ PA5.3.

### Chạy kiểm tra

Chạy các lệnh sau khi đã khởi động, migrate và seed cơ sở dữ liệu. E2E của API dùng PostgreSQL và dữ liệu từ seed.

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e -w @unievent/api
npm run test:cases
```

### Docker Desktop trên Windows

Nếu Docker dùng WSL 2 và chiếm nhiều tài nguyên, có thể đặt giới hạn phù hợp với máy trong `%UserProfile%\.wslconfig`.

```ini
[wsl2]
memory=4GB
processors=2
```

Lưu công việc đang mở trong WSL rồi dùng `wsl --shutdown` từ PowerShell. Mở lại Docker Desktop để áp dụng.

## Ways of working

- Every change to `main` goes through a pull request with at least one review.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`).
- Tasks are GitHub issues on the GitHub Project [**Team Management**](https://github.com/orgs/UniEvent-T07/projects/1); new and newly assigned tasks are posted automatically to the Discord channel `#task-updates` (see [`docs/devops/task-notifications.md`](docs/devops/task-notifications.md)).
- Team guides (Vietnamese): [Discord](docs/guides/discord.md) · [GitHub Project](docs/guides/github-project.md).
- Diễn tập PA5: [6 tài khoản demo và cách khôi phục](docs/guides/demo-accounts.md) · [Bàn giao video và trạng thái E1](docs/guides/demo-handoff.md).
- Team communication: Discord server **UniEvent - T07**.
- Weekly status reports: every Sunday 22:00 (GMT+7) in `/docs/management/weekly/`.
