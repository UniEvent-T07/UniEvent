# Semantic Traceability Matrix (supplement)

This matrix supplements the ID-level `TRACEABILITY.md`. It maps each requirement branch to the decision-table rule or partition that exercises it, the test case and variant, and the oracle that decides the verdict. It covers a priority subset only. It does not add requirements and does not split or renumber test cases.

**Baseline.** Branch `docs/pa4-sync-docs-f05-f06` (PR #133, commit `47e29d5`), which syncs the consolidated PA4 Docs design into `docs/test/F05.md` and `docs/test/F06.md` on top of `main` at `6e45d1d` and applies Minh's PR #133 reviews (decision D1 and its scope, TC-F06-03 step 8, DT-F06-01 R3–R9 criteria confirmed with clarifications). Rule numbers such as DT-F06-01 R1–R11 refer to that commit.

**Scope.** FR-F06-01, FR-F06-05, FR-F06-07; BR-17, BR-19, BR-20, BR-22; FR-F05-01, FR-F05-02, FR-F05-03; access control (FR-F01-04, NFR-02); audit (FR-F01-12, BR-11).

## How to read this matrix

- **Source** names the Markdown text that defines the oracle. `SPEC Fxx` is the Fxx section of [UNIEVENT-SPEC.md](../requirements/UNIEVENT-SPEC.md). `Fxx §n` is section n of `docs/test/Fxx.md`. `Docs RTM` is the NFR traceability table of the consolidated PA4 Google Doc, which has no repository copy. `PA2` is the submitted SRS `pa/PA2/T07-PA2.docx` (§5.3 business rules, §5.4 acceptance criteria, §7 use cases). `PA3` is `pa/PA3/T07-PA3.docx`. Both were read from the `.docx` files; no PDF was used.
- **AC, UC and BR IDs** were checked against the PA2 wording on 9 December 2026. Where a row lists several cases, an AC in the row belongs to the case that exercises that branch, not to every case in the row. Case Req. columns were aligned where a case was missing an AC that defines its own branch. See [Source verification](#source-verification).
- **Status** is the design status only:
  - **Designed**: the case, variant and oracle are written and trace to a Markdown rule.
  - **Designed, oracle pending**: the case exists, but part of the verdict waits for an open team decision or for timing evidence. That part is not scored.
  - **Designed, Docs only**: the case exists in the consolidated Docs but not in repository Markdown.
  - **Partial**: a PA2 branch is only partly exercised by the existing case; the missing variant is named.
  - **Not Applicable** and **Infeasible** rows are listed separately with reasons.
- **PA5 execution** is not part of the status column. See [Design coverage and PA5 results](#design-coverage-and-pa5-results).

## 1. FR-F06-01 and BR-17: authenticate and reconcile Payment Notifications

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-01 | FR-F06-01 | BR-17 authentication; AC-F06-01.3; UC-17 | DT-F06-01 R1; EP "IPN authentication" (invalid partition) | TC-F06-02 | Missing credential, wrong credential, checkout signature alone, browser return or screenshot alone | Rejected; no trusted Payment Receipt, confirmation, Ticket or Gross Confirmed Revenue change | SPEC F06; F06 §2, §3 | Designed |
| M-02 | FR-F06-01 | BR-17 idempotency; AC-F06-01.2; NFR-08 | DT-F06-01 R2; DT-F06-02 R6 | TC-F06-01 | Sequential and concurrent redelivery of the same authenticated IPN, before, exactly at and after the original expiry | One Payment Receipt and one confirming link; no additional Ticket or gross | F06 §3, §5 TC-F06-01 | Designed; exact-boundary run Pending timing evidence when precision cannot separate it |
| M-03 | FR-F06-01 | BR-17 "persist each unique provider transaction once"; AC-F06-01.2 (derived: the AC covers identical redelivery, not a conflicting one) | DT-F06-01 R3 | TC-F06-02 | Recorded identity with one immutable business field changed at a time | Original receipt and link preserved; conflict evidence retained; no new entitlement, Ticket or gross | F06 §3, §5 TC-F06-02 | Designed; immutable-field criteria confirmed by Minh; transaction-time stability on the SePay sandbox to verify (Minh); response codes not scored |
| M-04 | FR-F06-01 | BR-17 unique transaction; AC-F06-01.4, AC-F06-01.5 (credible discrepancy retained for review) | DT-F06-01 R4, R5; EP "Provider transaction identity" (invalid) | TC-F06-02 | Identity missing, with and without credible received-money evidence, across known/unknown invoice and matching/nonmatching fields | R4 retains incomplete evidence for review; R5 rejects; neither creates a matched receipt, Reservation, Ticket or gross | F06 §2, §3 | Designed; credible-evidence criteria confirmed by Minh; evidence-deduplication key for missing identity Pending Implementation (Minh) |
| M-05 | FR-F06-01 | BR-17 invoice; AC-F06-01.4 (unknown invoice) | DT-F06-01 R6, R7; EP "Invoice, channel and method" | TC-F06-02 | New identity with unknown invoice, with and without credible received-money evidence | R6 retains unmatched evidence without a fabricated Reservation; R7 rejects | F06 §2, §3 | Designed |
| M-06 | FR-F06-01 | BR-17 channel, method, success fields, VND, amounts; AC-F06-01.4 (nonmatching amount), AC-F06-01.5 (status, type, method, currency) | DT-F06-01 R8, R9; EP "Provider fields", "Currency and amounts"; BVA 49,999 / 50,000 / 50,001 VND per amount | TC-F06-02, TC-F06-05 | Each field absent or unequal, varied independently; known invoice | R8 retains the discrepancy and preserves any Confirming Receipt; R9 rejects; 50,000 VND on both amounts is the only matching value | SPEC F06; PA2 BR-17; F06 §2, §3 | Designed |
| M-07 | FR-F06-01 | BR-17 extra transfer; AC-F06-01.2, AC-F06-01.4 | DT-F06-01 R10 | TC-F06-09 | Different provider reference, all checks match, Reservation already has a Confirming Receipt | One extra Payment Receipt and one Payment Exception; original confirming link, Ticket count and gross unchanged | SPEC F06; F06 §3 | Designed |
| M-08 | FR-F06-01 | BR-17 all checks pass, first confirmation | DT-F06-01 R11 → DT-F06-02 | TC-F06-05 | Authenticated, matched first confirmation | Hand-off to BR-20 (rows M-09 to M-15) | F06 §3 | Designed |

## 2. BR-20: first confirmation must commit before expiry (FR-F06-01, FR-F06-05, FR-F05-02)

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-09 | FR-F06-01, FR-F06-02 | BR-20 timely commit; AC-F06-01.1, AC-F06-02.1 | DT-F06-02 R1; BVA `t − δ` | TC-F06-05 | TX-A commit placed one tick before `t`; TX-B succeeds | Commit-time verdict passes only if the upper bound of the commit interval is strictly earlier than `t`; one immutable confirming link, one signed Ticket, converted Allocation, gross +50,000 VND | SPEC F06; F06 §2 commit-time verdict | Designed; needs commit-time instrumentation (Kiệt, Minh) |
| M-10 | FR-F06-05 | BR-20 at expiry; AC-F06-05.2 | DT-F06-02 R3; BVA `t` | TC-F06-06 | Attempted completion placed exactly at `t` by a controlled barrier | No eligible confirmation survives; durable late Payment Exception; an interval that contains `t` stays Pending commit-time evidence | F06 §2 | Designed, oracle pending (timing evidence) |
| M-11 | FR-F06-05 | BR-20 after expiry; AC-F06-05.2 | DT-F06-02 R4; BVA `t + δ` | TC-F06-07 | Attempted completion one tick after `t` | Same as M-10; a surviving confirmation whose whole interval is at or after `t` is a Fail | F06 §2 | Designed |
| M-12 | FR-F06-05, FR-F05-02 | BR-20 Allocation retained; NFR-08 | DT-F06-02 R5; DT-F05-02 R2/R3 | TC-F06-08, TC-F06-02, TC-F05-02 | TX-A and the expiry worker contend for the same Reservation | Exactly one outcome: either confirmed with the Allocation retained, or expired with one release and a late exception; never both | F05 §3; F06 §3 | Designed |
| M-13 | FR-F06-02, FR-F06-05 | AC-F06-05.1; UC-19 | DT-F06-02 R2 | TC-F06-03 | TX-B fails after a durable TX-A | Payment Receipt and Allocation retained; Open issuance-failure exception; Administrator retry issues one Ticket | SPEC F06; F06 §3 | Designed |
| M-14 | FR-F06-01, FR-F06-05 | BR-20 replay without Ticket; AC-F06-01.2, AC-F06-05.1; UC-17 A1, E3; UC-19 step 3 | DT-F06-02 R7 | TC-F06-19 (retry in TC-F06-03) | Lost commit response after a timely TX-A; no Ticket exists | Redelivery starts no TX-B and creates no Ticket; confirming link and retained Allocation preserved; issuance-failure exception stays Open until the Administrator retry; no new receipt or gross | F06 §3, §4 scenario TC-F06-19; ADR-003 | Designed (D1 agreed by Huy and Minh on PR #133; applies only to a durably processed transaction, a fully rolled-back TX-A falls under M-15) |
| M-15 | FR-F06-01, FR-F06-05 | BR-20 TX-A rollback | DT-F06-02 (first-confirmation rules) | TC-F06-19 | TX-A rolls back before commit; third variant where a timely commit cannot be established | Rollback exposes no confirming link, Ticket or gross; unproven timely commit keeps evidence for review and withholds automatic issuance | F06 §4 scenario TC-F06-19 | Designed |

## 3. FR-F06-05: retain Payment Exceptions and evidence

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-16 | FR-F06-05 | Paid but unissued; AC-F06-05.1 | DT-F06-02 R2 | TC-F06-03 | See M-13 | Exception and evidence retained; no speculative Ticket | SPEC F06 | Designed |
| M-17 | FR-F06-05 | Late or unclear; AC-F06-05.2 | DT-F06-02 R3–R5 | TC-F06-02, TC-F06-06, TC-F06-07, TC-F06-08 | See M-10 to M-12 | Late exception durable; no Ticket | SPEC F06 | Designed |
| M-18 | FR-F06-05 | Unmatched or mismatched | DT-F06-01 R4, R6, R8 | TC-F06-02 | See M-04 to M-06 | Evidence retained for review without fabricated linked data | SPEC F06 | Designed |
| M-19 | FR-F06-05 | Extra transfer | DT-F06-01 R10 | TC-F06-09 | See M-07 | One extra receipt and exception | SPEC F06 | Designed |
| M-20 | FR-F06-05 | Reported paid without IPN; AC-F06-05.3; UC-19 | EP "IPN authentication" (return or screenshot alone) | TC-F06-13 | Return parameters or screenshot as only evidence; then provider redelivery, unresolved and verified variants | Anomaly visible to the authorised operator without confirming link, Ticket or gross; only a later authenticated IPN enters BR-17 and BR-20 | SPEC F06; F06 §4 scenario TC-F06-13 | Designed |

## 4. FR-F06-07 and BR-19: Administrator retry and External Refund

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-21 | FR-F06-07 | Safe issuance retry; AC-F06-07.1; UC-19 step 3, A1 | DT-F06-02 R2 | TC-F06-03 | Retry after a failed TX-B; two contending retries; retry after a successful issue | At most one Ticket; a retry after success returns the same Ticket; exactly one successful issuance-resolution Audit Entry | SPEC F06; PA2 AC-F06-07.1, UC-19; F06 §5 TC-F06-03 | Designed |
| M-22 | FR-F06-07 | BR-19 selected Confirming Receipt, Allocation retained; AC-F06-07.2 | DT-F06-03 R1 | TC-F06-04 steps 3–4 | Full 100,000 VND refund with complete evidence | One External Refund, one resolution, one Audit Entry and one Allocation release, in one transaction; gross unchanged | SPEC F06; F06 §3 | Designed |
| M-23 | FR-F06-07 | BR-19 unmatched receipt or expired Reservation | DT-F06-03 R2 | TC-F06-15 | Positive unmatched and expired variants | One refund and one success Audit Entry; zero Allocation releases; no Reservation or Ticket created for unmatched | SPEC F06; F06 §3, §4 | Designed |
| M-24 | FR-F06-07 | Missing evidence; AC-F06-07.3 | DT-F06-03 R3 | TC-F06-04 step 2 | Each required evidence field omitted separately | Closure rejected; prior persisted state preserved | F06 §3 | Designed |
| M-25 | FR-F06-07 | Repeat after resolution; AC-F06-07.3 | DT-F06-03 R4 | TC-F06-04 step 5 | Exception no longer Open | Rejected; no second refund or release | F06 §3 | Designed |
| M-26 | FR-F06-07 | Duplicate reference or proof; AC-F06-07.3 | DT-F06-03 R5 | TC-F06-04 step 6, TC-F06-15 | Reused transfer reference or proof | Rejected; prior state preserved | F06 §3 | Designed |
| M-27 | FR-F06-07 | Authority; UC-19 | DT-F06-03 R7 | TC-F06-15 | Attendee direct request; original session after lock (A) or role revocation (B) | Denied; exception Open, no refund, Allocation retained, no Ticket, gross and success-audit count at baseline; no outgoing transfer and no private data returned | F06 §4 scenario TC-F06-15 | Designed |
| M-28 | FR-F06-07 | BR-19 extra receipt only | DT-F06-03 R8; DT-F06-02 R9 | TC-F06-20 | Full refund of an extra receipt of a confirmed-unissued Reservation, then replay of the refund and both notifications | Selected receipt keeps issuance eligibility; Allocation retained; replay changes no counts | SPEC F06; F06 §3 | Designed |
| M-29 | FR-F06-07 | BR-19 full amount only; AC-F06-07.3 (excess), AC-F06-07.4 (partial, split) | EP/BVA "External Refund" 99,999 / 100,000 / 100,001 VND | TC-F06-15, TC-F06-04 | Below, equal to and above the received amount; split transfer | Only 100,000 VND closes; others are rejected or kept for manual review without closure | SPEC F06; F06 §2 | Designed |
| M-30 | FR-F06-07 | BR-19 gates: authenticated receipt, no earlier recognised refund; AC-F06-07.2, AC-F06-07.4 | Eligibility gates before DT-F06-03 | TC-F06-15 | Unauthenticated receipt; earlier recognised refund with fresh evidence | Rejected; no closure or financial change | F06 §3 DT-F06-03 intro | Designed |
| M-31 | FR-F06-07 | Issued or used Ticket; AC-F06-07.5 | Eligibility gate before DT-F06-03 | TC-F06-16 | Completed External Refund refers to an issued or used Ticket | Marked for manual policy review; Ticket and entry rights unchanged; no automatic resolution | SPEC F06; F06 §3 | Designed |
| M-32 | FR-F06-07, FR-F06-02 | BR-19 serialization with TX-B; NFR-08 | DT-F06-04 refund-first, issuance-first | TC-F06-21 | Refund and TX-B overlap on the same Reservation and Allocation | Refund first: no Ticket. Issuance first: no automatic refund resolution or release; evidence kept for policy. Never both issue and release | SPEC F06; F06 §3 | Designed |
| M-33 | FR-F06-07 | BR-19 replay after selected-receipt refund | DT-F06-02 R8 | TC-F06-15 | Issuance retry and IPN replay after a valid closure released the Allocation | No Ticket, no restored Allocation or entitlement, no second release; refund, audit and gross unchanged | F06 §3, §4 | Designed |
| M-64 | FR-F06-07, FR-F01-12 | UC-19 E2 for step 3: audit-write failure during issuance retry; BR-11 | DT-F06-02 R2 (retry path) | TC-F06-03 step 8 | Separate reset with the TX-B fault removed; the issuance-resolution audit write fails during one Administrator retry | Retry reports failure; no Ticket, Allocation conversion, email or resolution; exception Open; Allocation retained; gross and success-audit count at baseline | PA2 UC-19 E2, BR-11; F06 §5 TC-F06-03 | Designed |

## 5. BR-22: Gross Confirmed Revenue

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-34 | FR-F06-01, FR-F06-02, FR-F06-05, FR-F06-07 | BR-22 gross: matched confirmed receipts including paid-but-unissued, excluding unmatched and free; manual returns do not reduce gross | EP over receipt, fulfilment and refund states | TC-F06-17 | Three eligible 50,000 VND Confirming Receipts (issued, confirmed-unissued, confirmed-refunded) plus zero-price, late, mismatch, unmatched, extra and other-Event receipts | Exactly 150,000 VND for the dedicated Event; unchanged after replay, issuance retry and permitted External Refund | PA2 BR-22; F06 §4 scenario TC-F06-17 | Designed; F08 snapshot read needs F06–F08 integration |
| M-35 | FR-F06-07 | BR-22 invariant under refund; AC-F06-07.2 | DT-F06-03 R1, R8 | TC-F06-04, TC-F06-20 | Selected and extra receipt refunds | Gross unchanged by every refund branch | SPEC F06 ("Mọi nhánh giữ nguyên doanh thu gộp BR-22") | Designed |

## 6. FR-F05-01, FR-F05-02, FR-F05-03: Reservation

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-36 | FR-F05-01 | Eligible account; AC-F05-01.4; NFR-02 | EP "Account authentication and status" | TC-F05-07 (a)–(c) | Guest, unverified account, locked account with a stale session | HTTP 401; no Reservation or Allocation change | SPEC F05; F05 §2, §4 | Designed; variant (c) marked Pending PA5 in F05 |
| M-37 | FR-F05-01 | Published Event, active Club | EP "Event and Sales Window state" (invalid) | TC-F05-07 (d), (e) | Unpublished Event; `org_club_disabled` | Rejected without database change | F05 §2 | Designed; variant (e) marked Pending PA5 in F05; exact business-error codes open (Huy, F01/F05 owners) |
| M-38 | FR-F05-01 | BR-13 Sales Window | BVA `sales_start − δ`, `sales_start`, `sales_end − δ`, `sales_end` | TC-F05-05 (positive), TC-F05-07 (f) (negative) | Separate clean fixtures per boundary | Accepted at `sales_start` and `sales_end − δ`; rejected at `sales_start − δ` and `sales_end` | F05 §2, §4 | Designed |
| M-39 | FR-F05-01 | BR-18 quantity 1 | EP/BVA quantity `0`, `−1`, `1`, `2`, `1.5` | TC-F05-07 (g), TC-F05-05 | Invalid quantities; quantity 1 as positive control | Only 1 accepted; others rejected without database change | F05 §2, §4 | Designed |
| M-40 | FR-F05-01 | BR-14 capacity; AC-F05-01.3; NFR-08 | DT-F05-01 R3; BVA 0 / 1 remaining under 20 concurrent requests | TC-F05-01 | Last Allocation contention | Exactly one success; no oversell | F05 §2, §3 | Designed |
| M-41 | FR-F05-01 | BR-15 per-account limit | DT-F05-01 R4; BVA `L − 1`, `L` | TC-F05-01, TC-F05-08 | At the limit; back to `L − 1` after unpaid expiry | Rejected at `L`; allowed again after expiry | F05 §2, §3 | Designed |
| M-42 | FR-F05-01 | Idempotency; AC-F05-01.2 | DT-F05-01 R1, R2 | TC-F05-06 | Identical retry; conflicting reuse of `request_code` | Original Reservation returned; conflicting reuse rejected without change | F05 §3 | Designed |
| M-43 | FR-F05-01 | BR-16 paid hold; AC-F05-01.1 | DT-F05-01 R7 | TC-F05-05 | Paid Ticket Type, also past Sales Window close or Event start | `HOLDING` with fixed `price_vnd`, unique `invoice_code`, Allocation and `expires_at = created_at + 15 min` | F05 §3 | Designed |
| M-44 | FR-F05-02 | Expiry at server time `t`; AC-F05-02.1 | DT-F05-02 R2; BVA `t − δ`, `t`, `t + δ` | TC-F05-02, TC-F05-08 | Unpaid `HOLDING` across the boundary | `EXPIRED` at or after `t`; Allocation released exactly once | F05 §2, §3 | Designed |
| M-45 | FR-F05-02 | Keep confirmation committed before `t`; AC-F05-02.2, AC-F05-02.3; BR-20 | DT-F05-02 R3 | TC-F05-02 | Confirmation committed before `t`, expiry worker runs after `t` | `CONFIRMED` kept with Allocation retained | F05 §3 | Designed; shares the commit-time verdict of M-09 |
| M-46 | FR-F05-03 | Free atomic issuance; AC-F05-03.1 | DT-F05-01 R5 | TC-F05-03 | 0 VND Ticket Type | One commit of `ISSUED` Reservation, converted Allocation and one signed Ticket; no SePay | F05 §3 | Designed |
| M-47 | FR-F05-03 | Pre-commit failure; AC-F05-03.2 | DT-F05-01 R6 | TC-F05-03 | Fault before commit | Full rollback; no Reservation, Ticket or consumed Allocation | F05 §3 | Designed |
| M-48 | FR-F05-03 | Retry with the same request code | DT-F05-01 R1 | TC-F05-03, TC-F06-10 | Retry after commit; overlapping free requests | Same Reservation and Ticket returned; no second Allocation | F05 §3; F06 §4 | Designed |

## 7. Access control: FR-F01-04 and NFR-02

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-49 | FR-F01-04 | No valid session; NFR-02 | DT-F01-01 R1 | TC-F01-21 | Guest on protected API and UI | HTTP 401, no data change, UI sends the user to sign-in | F01 §3 | Designed |
| M-50 | FR-F01-04 | Inactive account | DT-F01-01 R2 | TC-F01-14, TC-F01-04 | Locked account at the next request; unverified account | HTTP 401, no data change | F01 §3 | Designed |
| M-51 | FR-F01-04 | Missing role | DT-F01-01 R3 | TC-F01-14 | Role revoked, next request | HTTP 403, no data change | F01 §3 | Designed |
| M-52 | FR-F01-04 | Scope mismatch and in-scope success | DT-F01-01 R4, R5 | TC-F01-10 | Other Club, Approval Unit or Event; own scope | 403 outside scope; request processed inside scope | F01 §3 | Designed |
| M-53 | FR-F01-04 | Role and scope matrix | DT-F01-02 R1–R11 | TC-F01-10, TC-F01-12, TC-F01-14, TC-F01-15, TC-F01-16, TC-F01-21 | One fixture actor per column | Only the actions marked for that column succeed; every blank cell is rejected with no change | F01 §3 | Designed |
| M-54 | FR-F01-04 | Several Role Assignments | DT-F01-02 note (union) | TC-F01-11 | Organiser and Approver, one revoked | The other role keeps working | F01 §3 | Designed |
| M-55 | FR-F01-04 | Feature-level protected requests; NFR-02 | Feature EP partitions | TC-F04-06, TC-F05-07, TC-F05-11, TC-F06-14, TC-F06-15 | Out-of-role, other-owner and stale-session requests per feature | Denied with unchanged state; no private data leaked | F04, F05, F06 §2, §4 | Designed |
| M-56 | NFR-02 | Fail-closed routes and protected WSS | Route inventory against access-policy list | TC-NFR-01, TC-NFR-02 | Test-only route without a policy; missing, expired or out-of-scope dashboard token | Route denied; protected WSS updates denied | Docs RTM | Designed, Docs only |

## 8. Audit: FR-F01-12 and BR-11

| # | FR | AC/BR/UC branch | DT rule or EP/BVA | TC-ID | Variant | Oracle | Source | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M-57 | FR-F01-12 | BR-11 record content; AC-F01-12.1 | Use case (success path) | TC-F01-12, TC-F01-15, TC-F01-16, TC-F01-20 | Role grant and revocation, lock and unlock, Checker assignment, Organisation deactivation | One Audit Entry with actor, time, action, target or scope and outcome | SPEC F01 (FR-F01-12, BR-11) | Designed |
| M-58 | FR-F01-12 | BR-11 atomicity; AC-F01-12.2 | Decision table (business write fails, audit write fails) | TC-F01-25 | Each F01 BR-11 action in its own fixture | Business change and Audit Entry commit together or roll back together | SPEC F01 | Designed |
| M-59 | FR-F06-07 | BR-11 payment exception resolution | DT-F06-03 R6, R9, R10 | TC-F06-04 step 7, TC-F06-15, TC-F06-20 | Audit write fails for selected, unmatched/expired and extra-receipt refunds | No refund or closure; exception Open; Allocation delta 0; evidence retrievable | SPEC F06; F06 §3 | Designed |
| M-60 | FR-F06-07 | BR-11 with refund and TX-B race | DT-F06-04 | TC-F06-21 | See M-32 | Audit consistent with the single committed outcome | F06 §3 | Designed |
| M-61 | FR-F08-03, FR-F01-12 | BR-11 CSV export | DT-F08-03 | TC-F08-02, TC-F08-10, TC-F08-15, TC-F08-16 | Normal, header-only, generation failure, audit-write failure | File released only after the Audit Entry commits; no partial or complete file on failure | SPEC F08; F08 §3 | Designed |
| M-62 | FR-F01-12 | BR-11 proposal create, submit, resubmit | F02 decision tables | TC-F02-01, TC-F02-08, TC-F02-10, TC-F02-20 | As specified in F02 | Audit committed with the proposal change or both rolled back | SPEC F02; Docs trace lines | Designed (IDs only; see U-06) |
| M-63 | FR-F01-12 | BR-11 Review Decision | F03 decision tables | TC-F03-05, TC-F03-06, TC-F03-07, TC-F03-12, TC-F03-16 | As specified in F03 | Decision, Event state and Audit Entry commit together | SPEC F03; Docs trace lines | Designed (IDs only; see U-06) |

## Not Applicable and infeasible rules

| Item | Classification | Reason |
| --- | --- | --- |
| BR-20 mechanism that prevents a commit at or after `t` | Not Applicable as a test oracle | F06 §2 verifies the BR-20 outcome only. ADR-003 keeps the mechanism open (decision D2, Kiệt and Minh). Minh's PR #133 review notes that the PA3 §8 proposal alone does not guarantee the commit-time boundary and needs a formally approved requirement change. |
| Exact response and error codes (DT-F06-01 R3–R9, F05 business errors) | Not scored until decided | Open for Huy and Minh (F06) and Kiệt (F05). Cases assert state, not codes. The DT-F06-01 immutable-field, credible-evidence and overlap criteria are written in F06 §3. |
| Partial refund, several transfers or refund of an already refunded receipt closing an exception | Not Applicable (out of baseline) | The specification routes these to manual review and never auto-closes. F10 refund policy is outside the F01–F08 baseline. TC-F06-15 checks only that they do not close. |
| Refund for an issued or used Ticket resolving automatically | Not Applicable | Goes to manual policy review (AC-F06-07.5, TC-F06-16). |
| Proving that UniEvent never sends money | Infeasible to prove exhaustively | TC-F06-15 checks that denied requests start no outgoing transfer. The absence of any transfer path is a design and code-review property, not a test verdict. |
| Exact-boundary runs where clock precision cannot separate `t` from `t ± δ` | Infeasible on some runs | Marked **Pending commit-time evidence** or **Pending timing evidence**, never Pass or Fail. |
| Audit for registration, email verification, Organisation creation and rename | Not Applicable | The specification excludes them from the shared BR-11 list (SPEC F01, note under FR-F01-12). |
| Don't-care cells ("—", "Any") in decision tables | Not enumerated | They are collapsed by design. Only the variants named in the case are run. |

## Design coverage and PA5 results

**Design coverage.** 64 rows. 52 are Designed without a qualifier, including M-14 (decision D1 agreed) and M-64 (TC-F06-03 step 8). 9 are Designed with a qualifier: confirmed DT-F06-01 criteria with a sandbox check or implementation item left (M-03, M-04), open business-error codes and a variant pending PA5 (M-37), timing or commit-time evidence still to collect (M-02, M-09, M-10, M-45), a variant pending PA5 (M-36) or an integration dependency (M-34). 1 is Designed in the Docs only (M-56), and 2 were checked at case level only (M-62, M-63). No row is Partial. These counts describe this priority subset. They do not mean that every requirement branch in F01–F08 is covered, and the matrix is not a 100% coverage claim.

**PA5 results.** At the baseline commit, the repository holds no PA5 execution evidence for the cases in this matrix. A pass rate is therefore not reported here. When PA5 runs, record results per case and variant in the PA5 results file, not in the status column above.

## Source verification

Huy checked the open cells against PA2 and PA3 on 9 December 2026.

| ID | Cells | Result | Evidence | Status |
| --- | --- | --- | --- | --- |
| U-01 | AC IDs in the "AC/BR/UC branch" column | Four rows cited the wrong AC and are corrected: M-03 (AC-F06-01.2, derived), M-05 (AC-F06-01.4, not 01.5), M-06 (adds 01.4 and 01.5), M-29/M-30 (add AC-F06-07.3/07.4). The other AC IDs match the PA2 wording. A script compared every (case, AC) pair in the matrix with the case Req. columns. TC-F06-19 now cites AC-F06-01.2 and AC-F06-05.1, and TC-F06-03 cites UC-19 E2 and BR-11. The other differences are intentional: the AC belongs to another case in the same row (M-06 TC-F06-05, M-14 TC-F06-03, M-29 TC-F06-04); M-03 is a derived reading of AC-F06-01.2, so TC-F06-02 does not cite it; and F01 cites AC-F01-12.1/12.2 in its scenario notes (M-57, M-58). | PA2 §5.4; F06 §4 | Resolved |
| U-02 | UC step references | UC-17 (A1, E1–E4) and UC-19 (steps 1–5, A1, A2, E1, E2) match the rows that cite them. UC-15 and UC-16 steps were not re-read. | PA2 §7.17, §7.19 | Partly resolved |
| U-03 | BR-22 oracle in M-34, M-35 | PA2 BR-22 defines gross as the sum of distinct matched confirmed receipts, including paid-but-unissued and excluding unmatched and free payments; manual returns do not reduce it. TC-F06-17 (150,000 VND with a confirmed-refunded receipt) agrees. | PA2 BR-22 | Resolved |
| U-04 | BR-17 field paths in M-06 | PA2 BR-17 names `order.order_status`, `transaction.transaction_status`, `transaction.transaction_type`, `transaction.payment_method` and `order.order_invoice_number`. | PA2 BR-17 | Resolved |
| U-05 | M-56 (TC-NFR-01, TC-NFR-02) | These cases exist only in the consolidated PA4 Docs. | Docs RTM | Open (Học) |
| U-06 | M-62, M-63 (F02, F03 audit) | TC-F02-20 and TC-F03-16 inject the audit-write failure for create, submit, resubmit and each decision, with successful controls from TC-F02-01/08/10 and TC-F03-05/06/07/12. | F02 §4–§5, F03 §4–§5 | Resolved at case level |
| U-07 | PA3 §5.3 and §8 references | The selected-receipt release rule is in PA3 §4.3.5, §4.4.3 (SEQ-03), §4.5.2 (SM-02) and the §5.3.3 constraints. PA3 states that BR-20 needs TX-A and the expiry worker serialised on the same Reservation lock, and that a verified commit-boundary mechanism is still needed. The exact section labels "§5.3" and "§8" used by the specification were not matched to one paragraph. | PA3 | Partly resolved |
| U-08 | The value of `δ` | Set from the precision that PA5 can demonstrate. | — | Open (Kiệt, Minh) |
| U-09 | Audit of the Administrator issuance retry | AC-F06-07.1 and UC-19 step 3 require the retry outcome to be audited. TC-F06-03 step 5 asserts exactly one successful issuance-resolution Audit Entry, and step 8 covers the audit-write failure (UC-19 E2, M-64). | PA2 AC-F06-07.1, UC-19 E2 | Resolved |
