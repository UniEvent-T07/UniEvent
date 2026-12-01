# AI usage log – PA4

| Member | Tool | Task or purpose | Verification |
| --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Claude Code (Anthropic) | 25 November 2026, issue #69. Wrote the test-case template `docs/test/TEMPLATE-Fxx.md` and its usage note in `docs/test/README.md`. Reviewed and corrected the Codex draft of `docs/design/contracts.md`. | Checked column headings against issue #69, names against `GLOSSARY.md`, states against ADR-002/003, and every `FR-Fxx-NN` code in both files against the FR ranges in `UNIEVENT-SPEC.md`. Checked relative links resolve. Kiệt reviews `contracts.md`, Minh reviews the template. |
| Lê Nguyễn Quốc Học | Codex (OpenAI) | 25 November 2026, issue #69. Drafted `docs/design/contracts.md` (state machines, interface table, seed fixtures, open questions) from `GLOSSARY.md`, `UNIEVENT-SPEC.md` and ADR-001–004. | Claude Code reviewed the draft line by line and fixed names and states. Rules the sources do not state were moved to the open-questions section for Huy and Kiệt. |
| Nguyễn Văn Minh | Codex (OpenAI) | 29 November 2026, issue #74. Minh is responsible for the F06/F07 test documentation and the E1 phone test procedure. Codex assisted with the draft and checked it against PA2 and the repository template. Thái Quang Huy contributed the BR-19 test scenario in issue #72. | The repository validator reported 0 errors and 12 warnings. Strict mode reported 12 errors for missing files and coverage outside F06/F07. Minh's review against the course template, BR-20 commit evidence and PA5 staging runs remain pending. |

## PA4.1 Setup v0 (issue #70)

| Member | Tool | Task or purpose | Verification |
| --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Claude Code (Anthropic) | Reviewed and corrected the feature contracts for issue #69. Those contracts supplied the states and fixture IDs used in Setup v0. | The issue #69 entry records the terminology and state checks against the glossary and ADR-002/003. |
| Lê Nguyễn Quốc Học | Codex (OpenAI) | Completed the shared scaffold, database setup, CI, and local instructions. Implemented and integrated the API session, role and scope guards, AuditLog writer, and Web pages. | On 27 November 2026, ran `npm run db:up`, Prisma validate, `npm run db:migrate`, two runs of `npm run db:seed`, `npm run lint`, `npm run typecheck`, `npm test` (3 tests), and `npm run test:cases` (0 errors, 16 warnings for feature drafts on separate branches). `npm run test:e2e -w @unievent/api` passed 10 tests on `unievent_api`. Chrome at 360 × 800 verified loading, a 503 error, visible keyboard focus, sign-in as `usr_organiser_club_a`, scope `org_club_a` for `ORGANISER`, and logout followed by 401 from `/api/auth/me`. |

Codex checked all 68 fixed fixture IDs against the seed source. After the initial migration and two seed runs on `unievent_schema`, a database query confirmed 3 issued paid Tickets, 2 ever checked in, and 250,000 VND in Gross Confirmed Revenue.

Node 22.23.5 completed `npm ci` on `chore/setup-v0` before the API and Web merges. The package manifests and lockfile kept the same contents across those merges. The repeat local install was interrupted. GitHub CI runs `npm ci` from the final checkout before the database and test steps.

## PR #79 review follow-up (30 November 2026)

| Member | Tool | Task or purpose | Verification |
| --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Codex (OpenAI) | Applied review fixes for confirming receipts, payment exceptions, reconciliation, repeatable seed and locked sessions. Documented the differences from PA3 and the remaining work for F01, F04, F06, F07 and staging. | Prisma validation, migrations, two seed runs and all 24 API E2E cases passed on a fresh PostgreSQL 17 test database. The same 24 cases passed after migration and two seed runs on a copy modeled on the previous schema, including an empty attendance row and a refund timestamp shifted past its audit. Prisma found no schema drift. The fixture retained 250,000 VND gross confirmed revenue, three issued paid tickets and two paid tickets ever checked in. |

Lint and type checking passed. All three unit tests passed on retry with one Vitest thread worker after a local fork worker timed out. The PA4 case checker returned 0 errors and 12 warnings. Local Next.js returned HTTP 200 for the fixture poster. The Compose config binds PostgreSQL to `127.0.0.1`.

## Minh PA4.2 (1 December 2026)

| Member | Tool | Task or purpose | Verification |
| --- | --- | --- | --- |
| Nguyễn Văn Minh | Codex (OpenAI) | Assisted with issues #95/#97 by checking the submitted PA2 and PA3 Word sources, the PR #81 diff at `364e536`, and the Setup v0 schema, fixtures and test sources. Helped refine refund and issuance evidence, the F07 first-check-in lifecycle and concurrency checks, and the mobile measurement protocol. Huy authored the BR-19 contribution and the additional TC-F06-20/21 cases in PR #81. | Reconciled F06/F07 case IDs and acceptance criteria and ran the documentation checker on the local edits based on `37269f6`. It reported 0 errors and 8 warnings. Strict mode reported 8 errors for missing F02–F05 files and their coverage. PR #81 integration, remaining contract decisions and PA5 application and device verification have separate evidence. The course DOCX template was unavailable. |
