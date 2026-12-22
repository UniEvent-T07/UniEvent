# UniEvent API

NestJS modular monolith that holds all UniEvent business rules. The [web app](../web/README.md) and SePay payment notifications are its only clients.

Install and run it from the repository root, as described in the [main README](../../README.md#run-locally). To start only the API:

```bash
npm run dev:api
```

The API listens on port 4000 with the prefix `/api`. Check it with `GET http://localhost:4000/api/health`.

## Modules

| Folder in `src` | Responsibility | Main endpoints under `/api` |
| --- | --- | --- |
| `auth` | F01: sign-in, sessions, roles, organisations, accounts and audit log | `/auth`, `/admin/*` |
| `proposals` | F02: event proposals, submission and publishing; public event list | `/proposals`, `/events` |
| `approvals` | F03: review queue, decisions and history | `/reviews` |
| `ticket-types` | F04: ticket types and the configuration lock | `/organiser/events/*` |
| `reservations` | F05: ticket holds, expiry and checkout | `/reservations` |
| `payments` | F06: SePay notifications, payment exceptions and refund records | `/payments/sepay`, `/payment-exceptions` |
| `tickets` | F06: ticket issuing, signed QR codes and My Tickets | `/my-tickets` |
| `attendance` | F07: check-in and check-out | `/attendance` |
| `reports` | F08: dashboard figures and CSV export | `/reports` |
| `demo` | Isolated demo runs and reset ([ADR-005](../../docs/design/adr/005-shared-demo-runs.md)) | `/demo` |

Endpoint and data contracts between features are in [contracts.md](../../docs/design/contracts.md).

## Configuration

Copy `.env.example` to `.env`. The defaults are enough for local development.

| Variable | Needed for | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Always | PostgreSQL connection used by the API |
| `DIRECT_URL` | Always | Direct PostgreSQL connection used by migrations |
| `WEB_ORIGIN` | Always | Web origin allowed to send state-changing requests |
| `SESSION_SECRET` | Always | Session secret, different in every environment |
| `PORT` | Optional | Listening port, 4000 by default |
| `DEV_LOGIN_ENABLED` | Local only | Enables the development login. Set it to `false` on every deployed environment. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `AZURE_TENANT_ID` | Real sign-in | Supabase Auth and the university's Microsoft tenant |
| `LOGIN_ATTEMPT_LIMIT`, `LOGIN_WINDOW_SECONDS` | Optional | Password sign-in rate limit |
| `TICKET_QR_SECRET` | Production | Signs ticket QR codes. Local development falls back to `SESSION_SECRET`. |
| `PAYMENT_PROVIDER_MODE` | Optional | `mock` or `live`. When empty in development, `live` is used only if SePay credentials are set. Production rejects `mock`. |
| `SEPAY_MERCHANT_ID`, `SEPAY_SECRET_KEY` | Paid tickets in production | SePay merchant credentials |
| `SEPAY_IPN_MODE`, `SEPAY_IPN_SECRET_KEY` | Paid tickets in production | Authentication of SePay payment notifications |
| `SEPAY_CHECKOUT_URL` | Optional | SePay checkout address, the sandbox by default |
| `DEMO_*` | Live demo | Demo runs and their own SePay sandbox merchant. See the [demo guide](../../docs/guides/demo-accounts.md). |

Never commit real values. The Supabase service-role key is used only by the demo provisioning command and must not be set on the running API.

## Database

`prisma/schema.prisma` defines the models, and `prisma/migrations` holds the forward migrations, including check constraints, triggers and row-level security.

| Command, from the repository root | Effect |
| --- | --- |
| `npm run db:migrate` | Applies migrations and generates the Prisma client |
| `npm run db:seed` | Loads the test users, events and tickets |
| `npm run db:reset` | Clears and reloads a local database |

Seed and reset run only against `unievent_dev` or `unievent_test` on the local machine.

## Tests

```bash
npm test --workspace @unievent/api
npm run test:cov --workspace @unievent/api
npm run test:e2e --workspace @unievent/api
```

Unit tests sit next to the code as `*.spec.ts` and need no database. Integration tests in `test` need the `unievent_test` database, set up as described in the [main README](../../README.md#api-integration-and-system-tests).

## Production

```bash
npm run build --workspace @unievent/api
npm run start:prod --workspace @unievent/api
```

`start:prod` first applies pending migrations with `DIRECT_URL` and stops if one fails. The deployed API connects with a restricted database role, described in the [database role guide](../../docs/guides/pa5-defects-23-24.md).
