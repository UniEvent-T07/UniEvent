# Weekly Status Report – W09

## 1. Submission

- Reporting period: 30 November–6 December 2026 (GMT+7). Repository deadline: 6 December, 22:00.
- Prepared retrospectively on 14 December. Figures include activity through Sunday at 23:59, including work after the deadline. [End-of-week main](https://github.com/UniEvent-T07/UniEvent/commit/6e45d1d).
- On 14 December, the team lead confirmed that PA4 had been submitted on Moodle. The exact submission date was unavailable.

## 2. Report Information

| Item | Value |
| --- | --- |
| Team | T07 – UniEvent |
| Week | W09 (30 November–6 December 2026) |
| Date of meeting | 5 December 2026 |
| Current phase / PA | PA4 test design and PA5 implementation |
| Prepared by | Lê Nguyễn Quốc Học (team lead) |
| Overall status | **Red (late).** The team consolidated the PA4 tests. Both staging milestones in the W08 plan slipped. |

### 2.1. Task Status

Dates are in December, GMT+7. A dash means the available evidence does not support a percentage. Links point to work tracked on the [team board](https://github.com/orgs/UniEvent-T07/projects/1).

| WBS / task | Owner | Planned finish | Status | % done | Notes |
| --- | --- | --- | --- | --- | --- |
| Setup v0 | Học | 29 Nov | Merged 1 Dec | 100% | [#79](https://github.com/UniEvent-T07/UniEvent/pull/79) supplied the shared application and database setup. |
| PA4 feature test design | All | 2 Dec | Consolidated 5 Dec | 100% | [#81](https://github.com/UniEvent-T07/UniEvent/pull/81), [#82](https://github.com/UniEvent-T07/UniEvent/pull/82), [#123](https://github.com/UniEvent-T07/UniEvent/pull/123), [#124](https://github.com/UniEvent-T07/UniEvent/pull/124) and [#130](https://github.com/UniEvent-T07/UniEvent/pull/130) cover the feature work. The checker recorded 47/47 requirements, 148 cases and 20/20 detailed specifications in [#116](https://github.com/UniEvent-T07/UniEvent/issues/116). |
| Setup v1 | Học | 4 Dec | In progress | — | Complete the environment checks in [#113](https://github.com/UniEvent-T07/UniEvent/issues/113). |
| PA5.1 event flow | Học, Huy, Kiệt | 3 Dec | In progress | — | Học opened the web draft [#127](https://github.com/UniEvent-T07/UniEvent/pull/127). Huy opened [#128](https://github.com/UniEvent-T07/UniEvent/pull/128) for proposals and approvals. Kiệt opened [#131](https://github.com/UniEvent-T07/UniEvent/pull/131) for ticket types. No integrated E1 run was recorded. |
| PA5.2 ticket and attendance flow | All | 6 Dec | Late | — | [#118](https://github.com/UniEvent-T07/UniEvent/issues/118) still needs a reservation, payment, ticket, scan and report from one staging run. |

### 2.2. Plan for Next Week

The following recovery dates reflect the revised schedule documented in W10 ([#135](https://github.com/UniEvent-T07/UniEvent/pull/135)).

| WBS / task | Owner | Planned finish |
| --- | --- | --- |
| Publish the E1 URL and build ID. Run the login-to-publication flow with Huy and Kiệt ([#117](https://github.com/UniEvent-T07/UniEvent/issues/117)). | Học | 10 Dec |
| Verify the F02/F03 approval rules and hand off an approved event to Kiệt ([#104](https://github.com/UniEvent-T07/UniEvent/issues/104), [#105](https://github.com/UniEvent-T07/UniEvent/issues/105)). | Huy | 10 Dec |
| Finish ticket configuration and pass the reservation ID and amount to Minh ([#107](https://github.com/UniEvent-T07/UniEvent/issues/107)). | Kiệt | 11 Dec |
| Confirm sandbox payments and issue signed tickets for scanner testing ([#108](https://github.com/UniEvent-T07/UniEvent/issues/108)). | Minh | 11 Dec |
| Connect scanning, dashboard and CSV to the same ticket ([#118](https://github.com/UniEvent-T07/UniEvent/issues/118)). | Kiệt, Minh, Học | 13 Dec |

### 2.3. Issues and Risks

| ID | Description | Impact | Action | Owner | Due |
| --- | --- | --- | --- | --- | --- |
| W09-R1 | Setup v1 still needs verification on a clean machine. | Members may get different test results. | Check installation and lint on Windows and update the setup instructions. | Học | 10 Dec |
| W09-R2 | The concurrent ticket edit test timed out in [#131](https://github.com/UniEvent-T07/UniEvent/pull/131). | Ticket configuration could delay publication. | Reproduce TC-F04-09 and rerun the API tests. | Kiệt | 10 Dec |
| W09-R3 | No shared staging run was recorded. | Feature owners cannot verify handoffs. | Publish E1 access instructions and a test event in [#112](https://github.com/UniEvent-T07/UniEvent/issues/112). | Học | 10 Dec |

### 2.4. Meeting Minutes

All four members attended the progress review. The follow-up priorities were to finish the PA4 handoff and connect the event and ticket workflows. The table includes repository updates through 6 December, including work after the meeting.

| Member | Present | Done since last meeting | Next | Blockers |
| --- | --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Yes | Merged Setup v0 and consolidated PA4. | Complete Setup v1 and publish E1. | Staging handoff pending. |
| Thái Quang Huy | Yes | Reviewed traceability in [#116](https://github.com/UniEvent-T07/UniEvent/issues/116) and opened [#128](https://github.com/UniEvent-T07/UniEvent/pull/128). | Check publication with Kiệt. | Needs a configured ticket type. |
| Trần Vũ Anh Kiệt | Yes | Delivered the F04/F05 test design and opened [#131](https://github.com/UniEvent-T07/UniEvent/pull/131). | Fix the failing test and continue F05. | Concurrent edit timeout. |
| Nguyễn Văn Minh | Yes | Reviewed the Test Plan and added concurrency evidence in [#129](https://github.com/UniEvent-T07/UniEvent/pull/129). | Prepare payment and QR tests. | Needs reservation data from F05. |

### 2.5. Metrics

| Metric | This week | Total |
| --- | --- | --- |
| Tasks completed | 10 | 44 |
| Commits | 41 | 112 |
| Pull requests merged / reviewed | 8 / 11 | 30 / 30 |
| Open defects (PA5) | 0 labeled issues | 0 labeled issues |

Counts use GitHub issue closures, commits newly reachable from main including merges, and distinct PRs with a submitted review in each period. A PR reviewed in both weeks counts once in the project total. Defects include only issues labeled bug or defect.
