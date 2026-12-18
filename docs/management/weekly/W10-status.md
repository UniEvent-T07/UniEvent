# Weekly Status Report – W10

## 1. Submission

- Reporting period: 7–13 December 2026 (GMT+7). Repository deadline: 13 December, 22:00.
- Prepared retrospectively on 14 December. Figures include activity through Sunday at 23:59, including work after the deadline. [End-of-week main](https://github.com/UniEvent-T07/UniEvent/commit/d22a2bd).
- On 14 December, the team lead confirmed that PA4 had been submitted on Moodle. The exact submission date was unavailable.

## 2. Report Information

| Item | Value |
| --- | --- |
| Team | T07 – UniEvent |
| Week | W10 (7–13 December 2026) |
| Date of meeting | 14 December 2026 (follow-up after the reporting period) |
| Current phase / PA | PA4 closeout and PA5 integration |
| Prepared by | Lê Nguyễn Quốc Học (team lead) |
| Overall status | **Red (late).** The web interface and F02–F04 reached main on 13 December. The team missed the 13 December PA5 integration deadline. Neither staging milestone had a recorded end-to-end result by Sunday night. |

### 2.1. Task Status

Dates are in December, GMT+7. A dash means the available evidence does not support a percentage. Links point to work tracked on the [team board](https://github.com/orgs/UniEvent-T07/projects/1).

| WBS / task | Owner | Planned finish | Status | % done | Notes |
| --- | --- | --- | --- | --- | --- |
| PA4 revisions and package | Học, Huy, Kiệt, Minh | 4 Dec | Package merged | — | [#133](https://github.com/UniEvent-T07/UniEvent/pull/133) and [#134](https://github.com/UniEvent-T07/UniEvent/pull/134) updated test design and traceability. [#137](https://github.com/UniEvent-T07/UniEvent/pull/137) added the submission files. The team tracked the handoff in [#116](https://github.com/UniEvent-T07/UniEvent/issues/116). |
| Shared web interface | Học | 10 Dec | Merged 13 Dec | 100% | [#127](https://github.com/UniEvent-T07/UniEvent/pull/127) covers 22 screen codes. Some screens still use sample data. |
| F02–F04 implementation | Huy, Kiệt | 8–10 Dec | Merged 13 Dec | — | [#128](https://github.com/UniEvent-T07/UniEvent/pull/128) and [#131](https://github.com/UniEvent-T07/UniEvent/pull/131) reached main after the 22:00 report deadline. [#136](https://github.com/UniEvent-T07/UniEvent/pull/136) lists 47 F02/F03 cases awaiting E1 verification. |
| PA5.1 staging | Học, Huy, Kiệt | 10 Dec | Late | — | [#112](https://github.com/UniEvent-T07/UniEvent/issues/112) and [#117](https://github.com/UniEvent-T07/UniEvent/issues/117) need a build URL and evidence from sign-in through publication. |
| PA5.2 staging | All | 13 Dec | Unverified | — | [#118](https://github.com/UniEvent-T07/UniEvent/issues/118) needs a complete run from reservation through QR scanning and CSV export. |

### 2.2. Plan for Next Week

| WBS / task | Owner | Planned finish |
| --- | --- | --- |
| Share E1 build, test account setup instructions and event ID. Confirm F01 access and checker assignment ([#112](https://github.com/UniEvent-T07/UniEvent/issues/112), [#117](https://github.com/UniEvent-T07/UniEvent/issues/117)). | Học | 14 Dec |
| Hand off a scanner build and test valid, invalid and repeated scans on Android Chrome and iPhone Safari ([#110](https://github.com/UniEvent-T07/UniEvent/issues/110)). | Kiệt, Minh | 14 Dec |
| Record F02/F03 results, including resubmission and concurrent decisions ([#119](https://github.com/UniEvent-T07/UniEvent/issues/119)). | Huy | 15 Dec, 22:00 |
| Verify capacity, seat release and scan order. Link fixes and reruns ([#120](https://github.com/UniEvent-T07/UniEvent/issues/120)). | Kiệt | 15 Dec, 22:00 |
| Verify sandbox payment, ticket issuance and device evidence ([#121](https://github.com/UniEvent-T07/UniEvent/issues/121)). | Minh | 15 Dec, 22:00 |
| Test F01/F08 and the full flow. Collect results and outstanding defects in [#122](https://github.com/UniEvent-T07/UniEvent/issues/122). | Học | 15 Dec, 22:00 |

### 2.3. Issues and Risks

| ID | Description | Impact | Action | Owner | Due |
| --- | --- | --- | --- | --- | --- |
| W10-R1 | The staging build is unverified. | Browser and phone results may be delayed. | Post URL, build SHA and any missing configuration in [#112](https://github.com/UniEvent-T07/UniEvent/issues/112). | Học | 14 Dec |
| W10-R2 | Mock data can hide mismatched ticket states. | A scan may disagree with the dashboard. | Trace one order through payment, QR, attendance and CSV in [#118](https://github.com/UniEvent-T07/UniEvent/issues/118). | Kiệt, Minh, Học | 15 Dec |
| W10-R3 | [#122](https://github.com/UniEvent-T07/UniEvent/issues/122) mentions 16 Dec while [#135](https://github.com/UniEvent-T07/UniEvent/pull/135) targets internal completion before 23 Dec. | The team could plan against the wrong deadline. | Confirm the course deadline and update the issue. Keep the 15 Dec test checkpoint. | Học | 14 Dec |

### 2.4. Meeting Minutes

All four members attended the 14 December review. The PA5 integration deadline had passed. The immediate priorities were to share a working E1 build, test the complete ticket flow and record results and blockers for the 15 December checkpoint. The table covers work through 13 December.

| Member | Present | Done since last meeting | Next | Blockers |
| --- | --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Yes | Integrated the web interface and PA4 package. | Publish E1 and coordinate the full test run. | Deployment evidence pending. |
| Thái Quang Huy | Yes | F02/F03 and their test evidence reached main. | Run the 47 cases on E1 and attach results. | Needs E1 and a ticketed event. |
| Trần Vũ Anh Kiệt | Yes | F04 reached main and [#106](https://github.com/UniEvent-T07/UniEvent/issues/106) closed. | Share F05 and scanner build status with Minh. | Needs a shared order and signed QR. |
| Nguyễn Văn Minh | Yes | No F06 implementation PR verified this week. Prior review recorded in [#115](https://github.com/UniEvent-T07/UniEvent/issues/115). | Share F06 status and record phone results. | Needs a working scanner and E1. |

### 2.5. Metrics

| Metric | This week | Total |
| --- | --- | --- |
| Tasks completed | 2 ([#106](https://github.com/UniEvent-T07/UniEvent/issues/106), [#114](https://github.com/UniEvent-T07/UniEvent/issues/114)) | 46 |
| Commits | 35 | 147 |
| Pull requests merged / reviewed | 8 / 8 | 38 / 37 |
| Open defects (PA5) | 0 labeled issues | 0 labeled issues |

Counts use GitHub issue closures, commits newly reachable from main including merges, and distinct PRs with a submitted review in each period. A PR reviewed in both weeks counts once in the project total. Defects include only issues labeled bug or defect.
