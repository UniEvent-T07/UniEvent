# Weekly Status Report – W11

## 1. Submission

- Reporting period: 14–20 December 2026 (GMT+7). Repository deadline: 20 December, 22:00.
- Prepared retrospectively on 23 December, after the deadline. Figures include activity through Sunday at 23:59. [End-of-week main](https://github.com/UniEvent-T07/UniEvent/commit/5733f46).
- The course requires reports for weeks 2–10. The team added this report to follow up the W10 plan and risks.

## 2. Report Information

| Item | Value |
| --- | --- |
| Team | T07 – UniEvent |
| Week | W11 (14–20 December 2026) |
| Date of meeting | 22 December 2026, 20:00 (follow-up after the reporting period) |
| Current phase / PA | PA5 implementation and testing |
| Prepared by | Lê Nguyễn Quốc Học (team lead) |
| Overall status | **Red (late).** All eight Must-have features reached main and E1 by Sunday night. The 15 December test checkpoint was missed, and paid checkout, phone and several E1 checks were still open. |

### 2.1. Task Status

Dates are in December, GMT+7. A dash means the available evidence does not support a percentage. Links point to work tracked on the [team board](https://github.com/orgs/UniEvent-T07/projects/1).

| WBS / task | Owner | Planned finish | Status | % done | Notes |
| --- | --- | --- | --- | --- | --- |
| F01 sign-in, roles and administration | Học | 10 Dec | Merged 17–19 Dec | 100% | [#141](https://github.com/UniEvent-T07/UniEvent/pull/141), [#144](https://github.com/UniEvent-T07/UniEvent/pull/144) and [#145](https://github.com/UniEvent-T07/UniEvent/pull/145). |
| F05 reservations and checkout | Kiệt | 13 Dec | Merged 17 Dec | 100% | [#139](https://github.com/UniEvent-T07/UniEvent/pull/139). |
| F06 payment and ticket issuing | Minh | 13 Dec | Merged 19 Dec | 100% | [#142](https://github.com/UniEvent-T07/UniEvent/pull/142). |
| F07 scanner | Kiệt | 13 Dec | Merged 19 Dec | 100% | [#148](https://github.com/UniEvent-T07/UniEvent/pull/148). Phone testing remained open in [#110](https://github.com/UniEvent-T07/UniEvent/issues/110). |
| F08 dashboard and CSV | Học | 13 Dec | Merged 19 Dec | 100% | [#151](https://github.com/UniEvent-T07/UniEvent/pull/151) and [#152](https://github.com/UniEvent-T07/UniEvent/pull/152). |
| E1 deployment and demo accounts | Học | 14 Dec | Live 20 Dec | — | [#161](https://github.com/UniEvent-T07/UniEvent/pull/161). The demo smoke check passed 8 of 8 groups after [#162](https://github.com/UniEvent-T07/UniEvent/pull/162). |
| F02/F03 test results and fixes | Huy | 15 Dec | In progress | — | [#155](https://github.com/UniEvent-T07/UniEvent/pull/155) and [#158](https://github.com/UniEvent-T07/UniEvent/pull/158). Nine F02 cases had passed on E1. Approver cases remained open in [#119](https://github.com/UniEvent-T07/UniEvent/issues/119). |
| F04, F05 and F07 test results and fixes | Kiệt | 15 Dec | In progress | — | [#150](https://github.com/UniEvent-T07/UniEvent/pull/150) and [#162](https://github.com/UniEvent-T07/UniEvent/pull/162). Tracked in [#120](https://github.com/UniEvent-T07/UniEvent/issues/120). |
| F06 results and F07 measurement tools | Minh | 15 Dec | In progress | — | [#143](https://github.com/UniEvent-T07/UniEvent/pull/143). Sandbox payment and phone results remained open in [#121](https://github.com/UniEvent-T07/UniEvent/issues/121). |

### 2.2. Plan for Next Week

The plan lists the work still open on 20 December.

| WBS / task | Owner | Planned finish |
| --- | --- | --- |
| Complete the F02/F03 results and the PA5 report sections ([#119](https://github.com/UniEvent-T07/UniEvent/issues/119)). | Huy | 22 Dec |
| Complete the F04, F05 and F07 results ([#120](https://github.com/UniEvent-T07/UniEvent/issues/120)). | Kiệt | 22 Dec |
| Test sandbox payment and iPhone scanning, and retest My Tickets ([#121](https://github.com/UniEvent-T07/UniEvent/issues/121), [#156](https://github.com/UniEvent-T07/UniEvent/issues/156)). | Minh | 22 Dec |
| Enable row-level security and consolidate the report ([#122](https://github.com/UniEvent-T07/UniEvent/issues/122), [#160](https://github.com/UniEvent-T07/UniEvent/issues/160)). | Học | 22 Dec |

### 2.3. Issues and Risks

The first three rows follow up the W10 risks. The last column gives the position on 23 December.

| ID | Description | Impact | Action | Owner | Position on 23 December |
| --- | --- | --- | --- | --- | --- |
| W10-R1 | The staging build was unverified. | Browser and phone results were delayed. | Deploy E1 and record the URL and build. | Học | Closed. E1 was live on 20 December, and [v1.0.1-pa5](https://github.com/UniEvent-T07/UniEvent/releases/tag/v1.0.1-pa5) is the submission release. |
| W10-R2 | Mock data could hide mismatched ticket states. | A scan could disagree with the dashboard. | Trace one order through payment, QR, attendance and CSV. | Kiệt, Minh, Học | Closed for the demo environment. The demo video follows one event through SePay sandbox payment, check-in, dashboard and CSV on the live site. |
| W10-R3 | [#122](https://github.com/UniEvent-T07/UniEvent/issues/122) mentioned 16 December, while [#135](https://github.com/UniEvent-T07/UniEvent/pull/135) set an internal target before 23 December. | The team could plan against the wrong deadline. | Confirm the course deadline and update the issue. | Học | The issue was not updated with a confirmed course date before it was closed. |
| W11-R1 | My Tickets returned HTTP 500 for an ordinary Microsoft account on 20 December ([#156](https://github.com/UniEvent-T07/UniEvent/issues/156)). | An Attendee could not open the ticket list. | Retest and find the cause. | Minh, Học | Closed. On 23 December, an ordinary Microsoft account opened My Tickets with an issued ticket, and a second account was refused access to it. The cause of the error was not confirmed. |
| W11-R2 | Twenty application tables had no row-level security ([#160](https://github.com/UniEvent-T07/UniEvent/issues/160)). | Data could be exposed through the Supabase API. | Add the migration and a restricted API role. | Học | Closed by [#175](https://github.com/UniEvent-T07/UniEvent/pull/175). The role change broke demo sign-in, which [#177](https://github.com/UniEvent-T07/UniEvent/pull/177) fixed. |
| W11-R3 | Phone scanning had no timing results. | The 2-second target could be missed. | Measure 100 scans on a phone. | Minh, Kiệt | Accepted with deviation. iPhone reached 85 of 100 samples within 2 seconds, against a target of 95. Android was not measured. |

### 2.4. Meeting Minutes

The team met on 22 December at 20:00. The goal was to complete the remaining parts of the PA5 submission. Attendance was not recorded. The table uses pull requests and issues as evidence of work through 20 December.

| Member | Present | Done since last meeting | Next | Blockers |
| --- | --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Not recorded | Merged F01, F08, E1 demo accounts and data reset. | Fix the remaining E1 defects and consolidate PA5. | Row-level security and E1 test access. |
| Thái Quang Huy | Not recorded | Fixed F02/F03 defects, recorded E1 results and drafted PA5 sections. | Finish the remaining F02/F03 cases. | Needed an Approver session on E1. |
| Trần Vũ Anh Kiệt | Not recorded | Merged F05 and the F07 scanner, and fixed the audit findings. | Finish the F04, F05 and F07 results. | Phone results. |
| Nguyễn Văn Minh | Not recorded | Merged F06 and the F07 measurement tools. | Test sandbox payment and iPhone scanning. | E1 build for phone tests. |

### 2.5. Metrics

| Metric | This week | Total |
| --- | --- | --- |
| Tasks completed | 14 | 60 |
| Commits | 82 | 229 |
| Pull requests merged / reviewed | 23 / 23 | 61 / 60 |
| Open defects (PA5) | 2 opened | 2 open ([#156](https://github.com/UniEvent-T07/UniEvent/issues/156), [#160](https://github.com/UniEvent-T07/UniEvent/issues/160)) |

Counts use the same method as W10: GitHub issue closures, commits newly reachable from main including merges, and distinct PRs with a submitted review. Defects include only issues labeled bug or defect.
