# Weekly Status Report – W04

## 1. Submission

- Consolidated on 14 December 2026. [Original report](../W4-status.md).
- Reporting period: 26 October–1 November 2026 (GMT+7).
- Report due: 1 November at 22:00. Repository figures cover the full week through 23:59.

## 2. Report Information

| Item | Value |
| --- | --- |
| Team | T07 – UniEvent |
| Week | W04 (26 October–1 November 2026) |
| Date of meeting | 26 October (kickoff) and 31 October (progress review), 2026 |
| Current phase / PA | PA2 requirements and use case design |
| Prepared by | Lê Nguyễn Quốc Học (team lead) |
| Overall status | Amber — All 15 work items had owners. The team still needed to verify the drafts before integration. |

### 2.1. Task Status

The team opened 15 GitHub issues on 28 October. R1–R6 organize the work by deliverable and retain the eight features from PA1. The board confirms all 15 assignments. Individual draft completion percentages at 1 November were not recorded.

| WBS / task | Owner | Planned finish | Status | % done | Notes |
| --- | --- | --- | --- | --- | --- |
| R1.1, R2.1, R3.1, R6.1 and R6.3 | Học | 29–31 Oct | Assigned | — | Scope, glossary, F01/F08, measurable quality requirements and SRS integration (#35, #37, #41, #47, #49). |
| R1.2, R2.2, R3.2, R4.1, R5.1 and R6.2 | Huy | 29–31 Oct | Assigned | — | Stakeholders, F02/F03, business rules, use case register, traceability and AI log (#36, #38, #42, #43, #45, #48). |
| R2.3 and R4.2 | Kiệt | 30–31 Oct | Assigned | — | F04/F07 requirements, screen inventory and mockups (#39, #44). |
| R2.4 and R5.2 | Minh | 30–31 Oct | Assigned | — | F05/F06 requirements, review checklist and findings (#40, #46). |

### 2.2. Plan for Next Week

| WBS / task | Owner | Planned finish |
| --- | --- | --- |
| Reconcile functional requirements, acceptance criteria and quality targets. | Học | 7 Nov |
| Check actors, business rules and use case coverage. | Huy | 7 Nov |
| Match the main and exception flows to the prototype. | Kiệt, Minh | 7 Nov |
| Complete traceability and resolve review findings. | Huy, Minh | 8 Nov |
| Integrate the SRS, contribution records and AI log. | Học | 8 Nov |

### 2.3. Issues and Risks

| ID | Description | Impact | Action | Owner | Due |
| --- | --- | --- | --- | --- | --- |
| W04-R1 | Different identifiers across features may leave gaps in the matrix. | Missing links between requirements and screens | Check each feature against the shared use case register. | Huy, Kiệt | 2 Nov |
| W04-R2 | Reservation expiry can overlap payment confirmation. | Ambiguous exception flows | Check both use cases against the same expiry rule and log discrepancies. | Minh | 2 Nov |

### 2.4. Meeting Minutes

All four members attended both meetings. The kickoff covered PA2 ownership. The review focused on the requirements, use cases and prototype. The next step was to reconcile the feature drafts before integrating the SRS.

| Member | Present | Done since last meeting | Next | Blockers |
| --- | --- | --- | --- | --- |
| Lê Nguyễn Quốc Học | Yes, both | PA1 project plan (#31) | Integrate the PA2 sections and check F01/F08. | None recorded |
| Thái Quang Huy | Yes, both | PA1 vision and scope (#29) | Reconcile use cases and the traceability matrix. | None recorded |
| Trần Vũ Anh Kiệt | Yes, both | PA1 proposed solution (#30) | Match F04/F07 flows to the prototype. | None recorded |
| Nguyễn Văn Minh | Yes, both | PA1 risk and collaboration sections (#32) | Review payment exceptions and record findings. | None recorded |

### 2.5. Metrics

| Metric | This week | Total |
| --- | --- | --- |
| Tasks completed (GitHub issues closed) | 0 | 6 |
| Commits on main | 0 | 40 |
| Pull requests merged / reviewed | 0 / 1 | 11 / 9 |
| Open defects (PA5) | N/A | N/A |

[PR #50](https://github.com/UniEvent-T07/UniEvent/pull/50) received a review on 28 October and merged on 2 November. The first PA2 issue closures also occurred on 2 November.
