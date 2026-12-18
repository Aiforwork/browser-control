# Browser Next - remaining completion work

Updated 2026-11-26 against `main` at `07f749c`. This is the remaining-work index, not a new product
PASS or a rewrite of historical evidence. See PLAN-BROWSER-NEXT.md and PROJECT-STATUS.md for accepted
delivery checkpoints.

## Status refresh, 2026-11-26

The 2026-11-12 table below was stale for seven of its nine rows: those tasks were completed and
merged in PR #85, #86, #87 and #88 between 2026-11-24 and 2026-11-26. Each refreshed status below
was verified against the merged tree by checking the named file or test exists and, where the row
makes a behavioural claim, by reading the assertion rather than the test's name. A stale
remaining-work index is worse than none: it invites redoing finished work.

| Task | Status on `main` @ `07f749c` | Verification |
|---|---|---|
| BR10 | **CLOSED** (scoped) | `docs/DESIGN-BR10-FRAME-CLIENT-IDENTITY.md`, `test/unit/action-frame-client-identity.test.mjs` |
| BR11 | **CLOSED** (scoped) | `docs/DESIGN-BR11-TYPE-IDENTITY.md`, `test/unit/type-pipeline-identity.test.mjs` |
| BR12 | **CLOSED** | `docs/DESIGN-NX04-ACCEPTANCE-MAP.md` has 0 OPEN rows (48 COVERED, 2 EXCLUDED, 58 rows); three test files back it |
| BR13 | **CLOSED** | `mcp/test/observation-controller.test.mjs:88-94` does all four required steps in one test: two owners, B refused A's observation, A revokes, **B still reads its own** (`ok: true`). `mcp/test/obs-historical.test.mjs:217` covers a real minted cursor refused after revoke |
| BR14 | **CLOSED** | `test/integration/lease-restart-recovery.test.mjs`; ledger records GAP-BR14-01/02/03 closed |
| BR15 | **NOT IMPLEMENTED - design only** | `docs/ADR-G1B-BORROW-MOVE.md` states "DESIGN ONLY. NOT ACCEPTED, NOT IMPLEMENTED". Verified in code: `lib/leases.js` has no `borrow` / `transferOwnership` / `moveTab`; the only `handoff` is a lease-mark value in `MARKS`, not a borrow capability |
| BR16 | **CLOSED** (report) | `docs/RELEASE-BR16-RECONCILIATION.md` (Stage A + A.2). It prepared merge/tag/sign/publish for human review and performed none of them, as the task required |
| BR17 | **CLOSED** (measurement) | `docs/BR17-CACHE-FRESHNESS-MEASUREMENT.md` + `test/unit/br17-cache-freshness.test.mjs`. Measured result: a cache hit still costs 1 capture, so the saving is **0 CDP calls**; the decision was to keep fail-closed and not optimise |
| BR18 | **CLOSED** (scoped) | `docs/BR18-REF-ACTION-INVENTORY.md`; 31 of 36 ref-bearing consumers fenced, 5 EXCLUDED each with an enforcing test (`test/unit/d04-excluded-readonly-guard.test.mjs`) |

**What remains genuinely open:** BR15 implementation. Full D04 stays OPEN as a product-level claim -
the 5 EXCLUDED rows are excluded for a stated reason and their guard tests fail the moment one of
those tools gains a write path.

The rows below are the original 2026-11-12 text, kept verbatim as the record of what was asked. Read
them for scope, not for status.

## Delivered baseline

BR01-BR09 are scoped completed tasks. Native select, public observation read/cite/forget, bounded public crawl and advisory controlSummary are implemented with their own recorded evidence. The v2.43 b2ec5b2 artifact was installed and exercised; 30c3cf1 has scoped paired public-crawl evidence. BR09 specifically has packaged-core host-adapter evidence, not installed-extension or public-relay acceptance. Do not generalize the limits of one run to every earlier run.

Task-registry completion does not close all Browser Next dimensions. A COVERED row in one bounded error family does not close an OPEN row in another family. Full D04 remains OPEN.

## Registered remaining work

| Task | Current scope | Completion evidence still required |
|---|---|---|
| BR10 | Captured click identity in child frames and distinct client stores | ~~BLOCKED: discovery corrected,41 focused and gate13/core1381 green. New packaged run executes5cases:2pass3fail; interleave seams not reached, fixture diagnosis pending. Exact owned settlement verified; no product fence verdict or full D04 closure.~~ CLOSED 2026-11-26, see the refresh table above. |
| BR11 | Captured type identity across awaited preparation | ~~BLOCKED candidate in separate worktree: baseline5P/9F then14/14 targeted, core1354/MCP365/memory434/gate13 pass. All-branch independent review and owned browser proof remain pending; worker service reports Organization paused.~~ CLOSED 2026-11-26, see the refresh table above. |
| BR12 | NX04 canonical acceptance and relay isolation | ~~Map each current design predicate to actual unit, registered, public and browser evidence; add missing checks and safe fixtures. Do not map by matching case names alone.~~ CLOSED 2026-11-26: map has 0 OPEN rows. |
| BR13 | Public observation cursor revocation | ~~Mint a real nextCursor first; revoke and prove old cursor read/cite refusal, with a different trusted owner still readable. Existing live run minted no cursor.~~ CLOSED 2026-11-26: `observation-controller.test.mjs:88-94` does all four steps in one test. |
| BR14 | Selected worker-restart recovery guarantees | ~~Freeze bounded guarantees, then prove real restart/rehydration without ownership stealing or pretending an in-flight effect was cancelled. Existing persistence code is not itself a restart proof.~~ CLOSED 2026-11-26; GAP-BR14-01/02/03 recorded closed in the ledger. |
| BR15 | G1b explicit borrow/move/return | Ownership ADR before implementation: one confirmation, generation, user-move check, vanished-window fallback preserving the existing tab. No moving user tabs in this first verification wave. **Still open:** the ADR exists and is not accepted; no borrow capability in `lib/leases.js`. |
| BR16 | Final release verification and delivery | ~~Reconcile reviewed branches, final clean source/artifact and observed CI; prepare concrete merge/tag/sign/publish operations for final review. No silent auto-merge, signing or publication.~~ CLOSED as a report 2026-11-26; merge/tag/sign/publish were prepared, not performed. |
| BR17 | Measured cache browser-call savings | ~~Current public cache hit is a completed lookup after capture, not CDP-call savings (ER-DELIVERY-02). Measure freshness cost before a safe optimization; unknown freshness remains a miss.~~ CLOSED 2026-11-26: measured 0 CDP saving per hit; decision was to keep fail-closed and not optimise. |
| BR18 | Remaining ref-bearing action inventory and decomposition | ~~Audit registered consumers after BR11; distinguish existing fences from actual gaps, then split each action family into its own acceptance and evidence. No blanket bug or full-D04 claim.~~ CLOSED 2026-11-26: 31/36 fenced, 5 EXCLUDED each guarded by a test. |

## D04 boundaries after BR09

BR09 covers registered ref/index click preparation and the check after pointer movement before a press, including both DOM fallbacks and replacement-heal refusal. BR10 extends verification to child/client dimensions. Neither closes other ref-bearing actions, later multi-click effects, continuous human-pointer movement, or all renderer-event interleavings.

Other action families need a source audit and separately frozen acceptance before a bug is claimed: checkbox, separate ime, set_value/fill_form/upload and drag. Native select already has matched-option and document fences; do not call it unimplemented or assume its existing protection is absent. press_key has no captured ref/selector and is outside this ref-identity requirement. Selector/heal paths without a captured snapshot do not acquire a new identity lease from BR09.

## NX04 evidence reconciliation for BR12

The frozen control-observation design has 42 acceptance rows in section 3 and the separate public-projection cases J1-J8 in section 11. Section 0 platform traits E1-E12 are observations about a Chrome fixture, not additional section-3 acceptance cases.

The BR08 harness explicitly declares these 26 design cases unexecuted: B1-B4, C2, C4, C6, C7, D2-D4, F1-F4, G2, G3, I1-I9. Preserve that recorded scope exactly. It is not an exhaustive current-design coverage calculation: B6/B7 and any other unlisted predicates must still be reconciled explicitly.

Case-name equality does not establish acceptance. For example the live C1-sum-changed proof renames a label, while design C1 specifies single-to-none selection; X-C2-label-diff is not design C2 single-to-multiple. Do not subtract raw harness IDs from design IDs, count platform traits as tests, or claim an aggregate unit/live coverage total without predicate-level evidence.

Existing control-observation unit tests include cap, UTF-8 budget, ownership-damage, menu-role, treeitem and tri-state controls. BR12 must identify exact assertions and missing positive/negative branches, rather than label every unexecuted live case unimplemented. Labels/serialization, non-boolean selection, nested ownership, relation targets, active-descendant exclusion and exact-token collision independence are priority predicates to verify, not newly confirmed product defects.

## Boundaries and release posture

A full network sandbox beyond the Document-origin allowlist is outside the accepted crawl v0. It needs a new contract if pursued; the current scoped crawl PASS is not revoked by that boundary. Worker restart and relay isolation require their own proofs. Main-tree evidence is not OOPIF/shadow evidence, and a host adapter with two logical clients is not real MCP relay-owner isolation.

Candidates remain unsigned, untagged and unpublished unless a later dated release record says otherwise. Prior v2.43 installation and paired public runs remain valid for their exact sources. No future CI result or artifact hash is predicted here.

## Execution rules

Each runtime slice gets its own branch/worktree and acceptance before edits. Reproduce business failures first; green regression controls do not invent a bug. Root owns test, live, package and Git execution; workers have no Chrome budget. Keep 97 tools, six permissions and unchanged strict 245760/491520-byte gzip caps (240/480 KiB, user-approved 2026-11-24; supersedes the earlier 204800/409600 figures). Required component suites, full gate, independent review and scoped browser evidence precede done. Unknown and excluded dimensions remain explicit.
