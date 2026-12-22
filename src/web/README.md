# UniEvent web

Next.js App Router application for all UniEvent roles. It contains no business rules: every action goes to the [API](../api/README.md), which checks the session, role and scope.

Install and run it from the repository root, as described in the [main README](../../README.md#run-locally). To start only the web app, with the API already running:

```bash
npm run dev:web
```

The app opens at <http://localhost:3000>.

## Configuration

| Variable | Purpose |
| --- | --- |
| `API_ORIGIN` | Origin of the API, without `/api`. Defaults to `http://localhost:4000`. |

`next.config.ts` rewrites `/api/*` to `API_ORIGIN`, so the browser only talks to the web origin and the session cookie stays first-party. The value is read at build time, so rebuild after changing it.

## Pages

| Path | Users | Feature |
| --- | --- | --- |
| `/`, `/events/[eventId]` | Everyone | Published events |
| `/login`, `/register`, `/me` | Everyone | F01 sign-in and account |
| `/admin/*` | Administrator | F01 organisations, roles, accounts and audit log |
| `/proposals/*` | Organiser | F02 proposals |
| `/reviews/*` | Approver | F03 review queue and history |
| `/organiser/events/[eventId]/ticket-types` | Organiser | F04 ticket types |
| `/organiser/events/[eventId]/checkers` | Organiser | F01 Checker assignment |
| `/events/[eventId]/tickets`, `/orders/[reservationId]` | Attendee | F05 reservation and checkout |
| `/my-tickets/*` | Attendee | F06 tickets and QR codes |
| `/payment-exceptions/*` | Administrator | F06 payment exceptions |
| `/scanner` | Checker | F07 check-in and check-out |
| `/workspace/reports` | Organiser | F08 dashboard and CSV export |
| `/dev-login` | Developers | Local sign-in, disabled in production |

## Code layout

| Folder | Content |
| --- | --- |
| `src/app` | Routes and page components |
| `src/components` | Shared components |
| `src/lib` | API client and helpers |

## Checks

```bash
npm run lint --workspace @unievent/web
npm run typecheck --workspace @unievent/web
npm test --workspace @unievent/web
npm run build --workspace @unievent/web
```

Browser tests that cover the web app and the API together are in [`e2e`](../../e2e) and are described in the [main README](../../README.md#api-integration-and-system-tests).
