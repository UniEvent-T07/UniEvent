# UniEvent

UniEvent is a web platform for university student clubs. Clubs submit event proposals for approval, issue free or paid tickets with VietQR payment through SePay, and check attendees in by QR code. Organisers follow sales and attendance on a dashboard and export the attendee list.

Course project of **Team T07**, Introduction to Software Engineering, Faculty of Information Technology, University of Science (VNU-HCM).

| | |
| --- | --- |
| Live demo (E1) | <https://unievent-t07.vercel.app> |
| API health check | <https://unievent-api-pt2m.onrender.com/api/health> |
| Demo video | [Working software video, 6:50](https://drive.google.com/file/d/1t5z4bKqFJAzpjeKF8v5oVvgL1AqLELEn/view) |
| Releases | [GitHub Releases](https://github.com/UniEvent-T07/UniEvent/releases) |
| User guide | [Using the live demo](#using-the-live-demo) |
| Run it yourself | [Run locally](#run-locally) |

The API runs on a free Render instance that sleeps when idle, so the first request can take about a minute.

## Features

| ID | Feature | Priority | Status |
| --- | --- | --- | --- |
| F01 | Accounts and role-based access | Must | Implemented |
| F02 | Event creation and submission | Must | Implemented |
| F03 | Event approval workflow | Must | Implemented |
| F04 | Ticket type configuration | Must | Implemented |
| F05 | Ticket reservation and VietQR payment (SePay) | Must | Implemented |
| F06 | Payment confirmation and ticket issuing | Must | Implemented |
| F07 | QR check-in and check-out | Must | Implemented |
| F08 | Organiser dashboard and CSV export | Must | Implemented |
| F09 | Conduct score records | Should | Deferred |
| F10 | Cancellation and refund policy | Should | Deferred |

"Implemented" describes the code. Test results, known deviations from the design and open limitations are in the PA5 report and in [docs/test](docs/test/README.md).

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|pages| W[Next.js web on Vercel]
  B -->|/api/*| W
  W -->|rewrite /api/*| A[NestJS API on Render]
  S[SePay] -->|payment notification| A
  A --> D[(PostgreSQL on Supabase)]
  A --> U[Supabase Auth and Microsoft Entra ID]
```

- **Web:** Next.js, React and Tailwind CSS. The browser calls `/api/*` on the web origin, and Next.js rewrites those requests to the API so the session cookie stays first-party ([ADR-004](docs/design/adr/004-same-site-hosting-and-session-cookies.md)).
- **API:** a NestJS modular monolith with one module per business area ([ADR-001](docs/design/adr/001-modular-monolith.md)).
- **Data:** PostgreSQL 17 through Prisma.
- **Dashboard updates:** the web app polls the API every 2 seconds. This replaces the Socket.IO design in PA3 (deviation DEV-03 in the PA5 report).

## Repository structure

| Folder | Content |
| --- | --- |
| [`src/web`](src/web/README.md) | Next.js web app |
| [`src/api`](src/api/README.md) | NestJS API, Prisma schema, migrations and seed data |
| `e2e` | Playwright system tests |
| `scripts` | Test case checker and F07 measurement tools |
| `docs/requirements` | Requirements summary |
| `docs/design` | ADRs and cross-feature contracts |
| `docs/test` | Test cases, traceability matrix and test results |
| `docs/management` | Plans and weekly status reports |
| `docs/guides` | Demo, deployment and team guides |
| `docs/ai-usage` | AI usage logs, one file per PA |
| `pa` | Submitted files for each PA |

## Run locally

You need Git, Node.js 22 (22.22.3 or later), npm, and Docker with Compose. Ports 3000, 4000 and 5432 must be free.

### 1. Install

```bash
git clone https://github.com/UniEvent-T07/UniEvent.git
cd UniEvent
npm ci
```

### 2. Configure

PowerShell:

```powershell
Copy-Item src/api/.env.example src/api/.env
Copy-Item src/web/.env.example src/web/.env.local
```

Bash:

```bash
cp src/api/.env.example src/api/.env
cp src/web/.env.example src/web/.env.local
```

The defaults work for local development. No Supabase, Microsoft or SePay account is needed: sign-in uses the development login, and payments use a mock provider. Every variable is described in the [API guide](src/api/README.md#configuration).

### 3. Prepare the database

```bash
npm run db:up
npm run db:migrate
npm run db:seed
```

`db:seed` and `db:reset` refuse to run unless the target is `unievent_dev` or `unievent_test` on the local machine.

### 4. Start

```bash
npm run dev
```

Open <http://localhost:3000/dev-login> and pick a seeded user:

| User | Role | Try |
| --- | --- | --- |
| `usr_organiser_club_a` | Organiser of Club A | `/proposals` |
| `usr_approver_unit_a` | Approver of Unit A | `/reviews` |
| `usr_attendee` | Attendee | `/`, then `/my-tickets` |
| `usr_checker_other_evt` | Checker of the free event | `/scanner` |
| `usr_admin` | Administrator | `/admin/organisations` |

The development login works only when `DEV_LOGIN_ENABLED=true` and `NODE_ENV` is not `production`. It is disabled on the live site.

## Build and test

```bash
npm run build --workspaces
npm run lint
npm run typecheck
npm test
npm run test:cases
```

`npm test` runs the API unit tests and the web component tests. `test:cases` checks that every functional requirement is covered by a test case.

### API integration and system tests

These suites need a separate database named `unievent_test`. Create it once:

```bash
docker compose exec db createdb -U unievent unievent_test
```

Point the current terminal at it, then migrate and seed. PowerShell:

```powershell
$env:DATABASE_URL = "postgresql://unievent:unievent@localhost:5432/unievent_test"
$env:DIRECT_URL = $env:DATABASE_URL
```

Bash:

```bash
export DATABASE_URL=postgresql://unievent:unievent@localhost:5432/unievent_test
export DIRECT_URL=$DATABASE_URL
```

```bash
npm run db:migrate
npm run db:seed
npm run test:e2e --workspace @unievent/api
```

The API integration tests leave data behind, so recreate `unievent_test` before running the Playwright system tests. Also stop `npm run dev`, because the system tests start their own servers on the same ports. In the same terminal:

```bash
docker compose exec db dropdb -U unievent unievent_test
docker compose exec db createdb -U unievent unievent_test
npm run db:migrate
npx playwright install chromium
npm run build --workspace @unievent/api
npm run test:system
```

The system tests load their own seed data.

Open a new terminal before returning to normal development, so the commands use `unievent_dev` again.

[GitHub Actions](.github/workflows/ci.yml) runs migrations, seed, lint, type checks, builds, unit tests, API integration tests and the test case check on every pull request. The Playwright system tests are run locally.

## Using the live demo

Teaching staff receive the demo accounts privately. Open <https://unievent-t07.vercel.app/login> and use the demo account form. University users can choose Microsoft sign-in instead.

Use a separate browser profile for each role, then follow one event through the system:

1. **Organiser:** create an event proposal and submit it.
2. **Approver:** open the review queue and approve the proposal.
3. **Organiser:** add ticket types before their sales start, then publish the event.
4. **Attendee:** open the event, reserve a ticket, and find its QR code in My Tickets.
5. **Checker:** open the scanner, choose the event and scan the QR code. A second check-in of the same ticket is rejected.
6. **Organiser:** open the event dashboard and export the attendee list as CSV.

An Administrator can restore the demo data. This starts a new demo run for everyone, so earlier tickets and links stop working and other users need to reload. Accounts and passwords stay the same.

Paid demo tickets use the SePay sandbox and need the team's payment relay to be running. Free tickets always work.

More detail (Vietnamese): [demo accounts and reset](docs/guides/demo-accounts.md), [demo handoff](docs/guides/demo-handoff.md).

## Deployment

The web app is deployed on Vercel, the API on Render, and the database and authentication on Supabase. Vercel needs `API_ORIGIN` set to the Render origin. On Render, start the API from the repository root so that pending migrations run first:

```bash
npm run start:prod --workspace @unievent/api
```

Operator guides (Vietnamese): [sign-in setup](docs/guides/e1-auth-setup.md), [database role and row-level security](docs/guides/pa5-defects-23-24.md).

## Team

| Member | GitHub | Main role | Features |
| --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | `KoKoNutKing` | Team lead, developer | F01, F08, shared setup |
| Thái Quang Huy | `ThaiQuangHuy2906` | Business analyst, developer | F02, F03 |
| Trần Vũ Anh Kiệt | `kite2207` | Architect, developer | F04, F05, F07 scanner |
| Nguyễn Văn Minh | `AIVIETNAM-AIO-Heart208` | Tester, developer | F06, F07 device testing |

## Ways of working

- Every change to `main` goes through a pull request with a review and passing CI.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).
- Tasks are GitHub issues on the [Team Management](https://github.com/orgs/UniEvent-T07/projects/1) board. New and newly assigned tasks are posted to Discord ([details](docs/devops/task-notifications.md)).
- Team guides (Vietnamese): [Discord](docs/guides/discord.md), [GitHub Project](docs/guides/github-project.md).
- Weekly status reports are in [docs/management/weekly](docs/management/weekly/README.md).
