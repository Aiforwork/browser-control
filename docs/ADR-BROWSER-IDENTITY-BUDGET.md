# ADR - Browser identity budget for NX01b

> **Execution checkpoint (2026-11-07):** the scoped identity source is accepted and integrated
> (`5f27445` -> `b0d5c38`). After independent PRODUCT PASS and actual measurement, the separate
> constants chore (`c60a796` -> `e21be00`) applied **190/374 KiB**, strict **194560/382976 B**.
> Root final FULL MCP **301/301** and gate **13/13**, core **1193**, passed at `e21be00`.
> Frozen-source/no-permission and 186/370 statements below are retained planning-stage records
> from before that separately authorized chore. They do not describe the current executable caps.
> No live-browser, public adapter or release acceptance follows.

Planning decision status: **R3 ACCEPTED (provisional NX01b candidate planning envelope; actual cap constants
unchanged).** Root accepted the R3 envelope on **2026-11-07** after independent contract PASS and
bounded planning PASS on the exact candidate `tools 9283ef93…` / `refs 1068bf23…`, whose paired
projection **193743 / 382602** was verified byte-exact by an independent reviewer. R1 (`187 / 372 KiB`)
and R2 (`189 / 374 KiB`) are retained as the **previous accepted** records; R3 (`190 / 374 KiB`) is now
the current planning envelope.

Acceptance is **planning only**: the live gate limits remain **186 / 370 KiB** (190464 / 378880 B), no
cap constant has changed, no cap chore is authorised, no source is committed, and there is **no product
PASS, done marker or release authorisation**. Source stays **STOPPED** at `9fc2a0d` (11 dirty files)
until root resumes it separately.

- Repository: this planning worktree, branch `docs/browser-next-plan-20261106`.
- Scope: NX01b (authoritative document identity) **only**.
- Companion plan: [PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md).
- Error ledger (authoritative runtime matrix): [ERROR-REGISTRY.md](ERROR-REGISTRY.md)
  ER-NX01B family.
- §2 and §3.1 are the **previous accepted** R1 record, kept intact with its original numbers. §8 and §9
  are the **previous accepted** R2 envelope and workflow, also kept intact. **§14 is the current
  accepted R3 amendment** and supersedes §8/§9 wherever they differ.

## 1. Context

The gate enforces two gzip caps plus two raw per-file caps (`scripts/gate.mjs`):

| Limit | Value at the original planning baseline |
|---|---|
| `GZIP_BUDGET_KB` (legacy `lib/**/*.js`) | **186 KiB** = 190464 B |
| `TOTAL_GZIP_BUDGET_KB` (all `lib/**/*.js|mjs`) | **370 KiB** = 378880 B |
| Raw per `.js` file | **64 KiB** |
| `MJS_RAW_FILE_BUDGET_KB` (raw per `.mjs` file) | **245 KiB** |

Measured after the NX01a slice (`6d22916`), and unchanged by every envelope accepted since (R1/R2/R3
are planning bounds only, not cap edits):

| Scope | Measured | Cap | Mathematical gap | **Usable** (strict `<`) |
|---|---:|---:|---:|---:|
| Legacy | 189902 B | 190464 B | 562 B | **561 B** |
| Total | 378769 B | 378880 B | 111 B | **110 B** |

The gate compares with **strict `<`**, so equality fails. The usable figures above are the real
spendable amounts; the mathematical gaps are not spendable.

NX01b is the first slice that must add identity state (frame identity, loader/session binding,
revisions, race fences) to the **shipped** extension, so it cannot be done inside the remaining
110 B total.

## 2. Proposal (R1 - previous accepted record, violated)

> **Previous accepted envelope.** R3 (§14) is now the current accepted planning envelope; R2 (§8) is
> the previous one. This section is retained unchanged with its original numbers as the R1 history.

A **provisional envelope for NX01b only**, **accepted** by independent design review:

| Limit | Current (live) | Accepted planning bound | Delta |
|---|---:|---:|---:|
| Legacy gzip | 190464 B (186 KiB) | **191488 B (187 KiB)** | +1024 B |
| Total gzip | 378880 B (370 KiB) | **380928 B (372 KiB)** | +2048 B |

The **live gate constants are still 190464 / 378880 B**. The right-hand column is the accepted
**planning bound** that a measured candidate may justify; it is not the current cap.

Under this envelope, legacy headroom would become 191487 − 189902 = **1585 B** and total headroom
380927 − 378769 = **2158 B**, again strict `<`.

Unchanged by this accepted envelope:

- **64 KiB** raw per `.js` file
- **245 KiB** raw per `.mjs` file

Why the numbers look small: the existing representative-snippet estimate plus **706 B** total is an
**estimate, not executable proof**. The latest corrected identity design may well cost more. The real
feature measurement must fit the granted envelope, or the work **stops** and this ADR is revisited.

## 3. Explicitly not authorised by this ADR

- Moving modules or files to make a scope look smaller.
- Any gate escape, threshold relaxation or "temporary" cap bypass.
- Pruning public exports to buy bytes.
- Deleting duplicate lines or tests for size.
- **Weakening extension security or identity semantics to pass a size check.** If the correct design
  does not fit, the answer is to revisit this ADR, not to degrade the design.

Actual budget chores are authorised by root **separately**, only after a real measured candidate exists.
R3 (§14) is now the current accepted planning envelope.

## 3.1 Staged workflow (R1 - previous accepted record)

> **Previous accepted workflow.** §14.4 is the current accepted R3 workflow; §9 is the previous R2
> sequence. This R1 sequence is retained as history.

The envelope unlocks a specific, gated sequence. It does not authorise a cap change by itself.

1. **Root authorises an isolated candidate branch/worktree** with the feature and its tests.
2. In that candidate, an **expected size RED under the old caps is allowed** - but **only** in the
   unpublished candidate. **Every other gate must be green.**
3. Measure the **actual sorted gzip** with the level-9 concatenated method, plus the delta.
4. **Hard stop:** if real bytes are **>= 191488 B legacy** or **>= 380928 B total**, stop - redesign or
   revisit this ADR. **This is not a cap increase.**
5. If the measurement fits the envelope, a **dedicated budget chore in a separate PR** changes **only**
   the cap constants, with the real measurement and independent review attached.
6. The **feature PR never edits caps.** The candidate then rebases and re-runs **all** gates green
   before push, done or release.
7. **No task may be marked done while an EXPECTED_SIZE_RED is outstanding.**

## 4. NX01b contract summary (reviewed)

This section records the corrected identity contract that independent design review **PASSED**. It is a
**summary of a reviewed internal contract**, not a new public API. An isolated candidate is authorised
**only under the current accepted R3 envelope and workflow (§14)**; **a cap change is not authorised**
by this ADR.

**Identity source**

- Frame identity and loader come from **`Page.frameNavigated`**, or from a session-scoped
  **`Page.getFrameTree`**.
- **Never** from history, DOM inspection, or a locally guessed frame inside `TargetInfo`.

**Identity domains are distinct**

- `Frame.id`, `targetId`, the internal `fN` alias, and the CDP `session` are **different identifiers**
  and must not be conflated: **never infer `Frame.id` from `targetId`; equality alone is not evidence.**
- A same-process iframe keeps its **transport parent**; transport ownership does not follow frame
  identity automatically.

**Invalidation rules**

- A **child navigation invalidates the parent aggregate observation**, because the cached AX aggregate
  now contains stale child data. This is about observation reuse, not identity proofs: the main-frame and
  unrelated sibling proofs are preserved (see D8).
- A **same-document URL change forces an observation miss** but **may preserve action refs**, since the
  document itself did not change.
- **Unknown identity** allows only a **bounded, recoverable read** - never a silent trust.
- A fence covers **attach revision, session revision, navigation revision and the DOM race**.

**Optional ordering**

- `Page.frameStartedNavigating` is **experimental** and may be used only as an **optional early
  invalidation** hint, never as the authoritative source.

**Observation key**

- The **local** observation key is built from the per-frame proof collected during capture and
  **can be non-empty** when children exist. It must not be described as always empty.

**Title**

- Title is **optional metadata** obtained via `chrome.tabs.get` or `TargetInfo.title`. It is **not**
  part of loader identity and must not be used to infer it.

**Protocol references**

- Official published protocol pages for the two domains involved:
  `https://chromedevtools.github.io/devtools-protocol/tot/Page/` and
  `https://chromedevtools.github.io/devtools-protocol/tot/Target/`.
  The normative schema files behind those pages are `Page.pdl` and `Target.pdl`.
- These citations are the official references supplied for this ADR. They are **not** a claim of full
  live coverage, and no upstream file was executed for this document.

## 5. Consequences (R1 era, superseded by R2 and then R3)

> This section describes what followed **while R1 was the accepted envelope**. It is retained as
> history and is not the current consequence set; see §14 for R3 (R2 in §8-§9 is also history).

- If the measured candidate fits inside the **accepted R1 envelope**, the caps move once in their own
  dedicated chore PR and remain documented here with the real measurement.
- If it does not fit, implementation **stops**, the measurement is recorded, and this ADR is revisited
  with evidence rather than a silent bump. **That is what happened**: the candidate was stopped, and R2
  was accepted as the successor planning envelope.
- Until any separate cap chore lands, the **current 186 / 370 KiB caps remain authoritative** for every gate.

## 6. What this ADR does not claim

- Not a measurement of any implementation; the R3 figures in §14.2 are a labelled **projection**.
- Not a change to any constant in `scripts/gate.mjs`.
- Not a public runtime or release claim.
- Not a feature-complete or done marker for NX01b.


## 7. R1 boundary record (previous accepted; violated by the measured candidate)

R1 was the accepted planning envelope: legacy **191488 B (187 KiB)** and total
**380928 B (372 KiB)**, strict `<`, live caps **186 / 370** unchanged. It is retained as the previous
bound, and its original measurement facts are preserved below.

The measured NX01b candidate (`cdp 0ad5b5fb…`, `tools e3f78703…`) against R1:

| Scope | R1 bound | Measured | Result | Shortfall |
|---|---:|---:|---|---:|
| Legacy gzip | 191488 B | **191934 B** | **VIOLATED** | **446 B over; 447 B reduction needed** under strict `<` |
| Total gzip | 380928 B | **380799 B** | inside | **128 B usable** |

Baseline (post-NX01a, `6d22916`): **189902 B** legacy / **378769 B** total. Candidate delta:
**+2032 B legacy / +2030 B total**.

Because the candidate also fails identity correctness, reducing bytes cannot satisfy R1. That is why
R2 was accepted in §8 as the successor planning envelope (itself later superseded by R3 in §14). R1's
original numbers and measurements above are preserved; R1 is not deleted or rewritten.

## 8. R2 amendment - accepted planning envelope (superseded by R3)

> Status: **R2 ACCEPTED (provisional planning envelope), 2026-11-07** - **superseded by R3 (§14) on
> 2026-11-07**. Retained unchanged with its original numbers as the R2 history. Independent document
> review returned **PASS** and root accepted the envelope. This was **not** a cap change, **not** an
> authorisation to edit `scripts/gate.mjs`, and **not** a product pass.

### 8.1 Why R1 is not met

R1 is the **previous accepted** bound. The measured NX01b candidate at source `cdp 0ad5b5fb…` /
`tools e3f78703…` did not meet it on legacy. The detail is recorded in §7; it is not repeated here.

The shortfall is not a rounding artifact and not a candidate-trim opportunity: the product is also
**NOT PASS** on identity correctness (see §10), so reducing bytes cannot be the response.

### 8.2 Accepted R2 envelope (NX01b only)

| Limit | Live cap (unchanged) | R1 (previous) | **R2 accepted** |
|---|---:|---:|---:|
| Legacy gzip | 190464 B (186 KiB) | 191488 B (187 KiB) | **193536 B (189 KiB)** |
| Total gzip | 378880 B (370 KiB) | 380928 B (372 KiB) | **382976 B (374 KiB)** |
| Raw per `.js` | 64 KiB | 64 KiB | **64 KiB (unchanged)** |
| Raw per `.mjs` | 245 KiB | 245 KiB | **245 KiB (unchanged)** |

Both scopes are **distinct numbers**. `193536 B` is **legacy only**; `382976 B` is **total only**.
The two scopes must **not** be written as the same `193536` value.

Under R2, from the measured candidate:

| Scope | Candidate | R2 bound | Strict usable remaining |
|---|---:|---:|---:|
| Legacy | 191934 B | 193536 B | **1601 B** |
| Total | 380799 B | 382976 B | **2176 B** |

Strict comparison means the maximum allowed values are **193535 B** and **382975 B**.

**Hard stop:** if real legacy bytes are **>= 193536 B** or real total bytes are **>= 382976 B**,
implementation stops again; no cap change, no trimming, no redesign-in-place.

### 8.3 Honest cost estimate for the remaining correction

The remaining work must close the identity defects in §10 (proof persistence for both producers,
capture-stability authorization, session-scoped bootstrap merge, unknown-child locality, lifecycle
clearing, reattach fencing, and the child-aware action comparison). Estimated **+350 to +700 gzip
bytes** across both scopes. This is an **estimate from reading the code, not a measurement and not
proof**.

Projection against R2:

| Assumed change | Legacy | Total | Fits R2? |
|---|---:|---:|---|
| +350 B | 192284 B | 381149 B | yes (1251 / 1826 B left) |
| +700 B | 192634 B | 381499 B | yes (901 / 1476 B left) |

Because the estimate is bounded and both projections sit inside R2, a **one-step** envelope is
preferable to a third round at 188/373. A tighter bound would risk a third STOP without buying safety.

### 8.4 Not authorised by R2

Unchanged from §3 and restated because R2 is larger: no module moves, no export pruning, no test
deletion, no duplicate-line consolidation, no security or identity weakening, no gate escape, and no
"temporary" cap bypass. The feature PR never edits caps. A **constants-only chore** happens only after
product PASS, a real sorted level-9 measurement, and independent review.

## 9. R2 staged workflow (superseded by R3)

> Applies to the R2 era only; **superseded by §14.4** once R3 was accepted. The R1 sequence in §3.1 is
> retained as history.

1. Root authorises a candidate under R2 **after** this ADR is reviewed.
2. Candidate may show an **expected size RED against the live 186/370 caps only**. Every other gate
   must be green; no other RED is acceptable.
3. Measure the real sorted concatenated gzip, level 9, with exact before/after deltas.
4. **Hard stop** at legacy **>= 193536 B** or total **>= 382976 B**.
5. On fit plus product PASS plus independent review, a **separate constants-only chore** raises only
   the two gzip constants; raw per-file caps stay.
6. Feature PR never edits caps; after rebase all gates must be green.
7. No task is `done` while an EXPECTED_SIZE_RED is outstanding.

## 10. Revised identity contract (R2, pinned from review)

These are the binding deltas the next candidate must satisfy. They are corrections to §4, which is
retained as the R1 summary.

### D1 - Explicit trusted legacy opt-in only
A snapshot may be treated as `legacy` (action-authorisable without loader proof) **only** when the
manager exposes no identity capability at all (manual `SnapshotStore.set`, older records). Runtime
producers (`captureSnapshot`, and now `lib/tools-find.js`) **must** persist proof; there is **no**
absent-proof fallback for them. An identity-capable manager with missing proof yields
`reason:"identity_unknown"` and an action denial, never silent legacy.

### D2 - Both producers persist capture proof
`captureSnapshot` **and** `lib/tools-find.js` must write the same proof object with the snapshot:
mode (`legacy|proven|unstable`), whole-capture revision, main proof, and per-frame proof. `find` is a
runtime producer today and currently writes none (ER-NX01B-06). Adding `lib/tools-find.js` to the
candidate scope is part of R2.

### D3 - Whole-capture revision, before all AX reads and after the last
Capture records the revision before the **first** AX read and re-reads it after the **last** one,
including every child read and the frame enumeration. Any difference, any mid-read detach, or any
unknown identity makes the capture `unstable`.

### D4 - Raced/unknown captures are display-only
`unstable` snapshot data may be shown to the agent but must **authorize zero** action. A refused
action performs **no new CDP dispatch**. `unstable` is not a degraded `proven`; it is non-actionable.

### D5 - Child comparison uses child identity, not main
Action gating compares the **entry's own frame** proof: `loaderId` **and** `attachEpoch` **and** live
session generation. A child loader is never compared against the main loader. A missing entry for the
alias denies; it never falls back to main. A reattach with the same loader still refuses old refs
because `attachEpoch`/session changed.

### D6 - Persist proof with the snapshot, frozen
`SnapshotStore.set` persists the proof and `frameDocs` as frozen clones so a later mutation cannot
rewrite history. Legacy records without proof remain readable and keep their existing semantics; a
record with `mode:"proven"` but no proof is invalid, not legacy.

### D7 - Session-scoped OOPIF bootstrap with subtree merge

The real consumer asks for a session bootstrap **before** the first child AX read. If the per-tab slot
is busy (§D8), the child stays **unknown**: display-only, cache miss, and **never** root fallback or
action authority.

The reply is merged into the existing tab map: only the frames inside that session's proven subtree
are updated or pruned. `mainFrameIds` is written **only** by the root transport. Main, siblings and
other transports are preserved. An unknown or ambiguous subtree root changes nothing and stays
unknown.

**Unknown child capture metadata (pins ER-NX01B-04).** When an alias has no proven `Frame.id`
(`frameIdFor === null`), the capture records that child as **unknown**. It must **not** call
`docIdentity(tab, null)` and accept the root document as if it were the child's proof. The rule is on
the **local** per-frame metadata collected during capture, so a null frame id can never become root
metadata and can never satisfy a child action gate.

### D8 - Lifecycle invalidation and bounded fences

**Main-frame navigation** (the root document) may clear **all** descendant proofs, session bindings and
aliases for that tab. A **nested-parent or child navigation** clears **only the descendants/subtree of
that navigated frame**, preserving the main-frame proof, unrelated siblings and other transports.
`frameDetached`, `Target.detachedFromTarget`, debugger detach and reattach invalidate the corresponding
proof so a stale alias cannot resurrect.

**Single in-flight bootstrap per tab (root decision).** At most **one** identity bootstrap read may be
in flight per tab, matching the originally accepted bound. The slot is keyed by **tab**, not by
`tab:session`.

- Same session **and** same requesting attach/session generation and navigation revision may **join**
  the existing read.
- A **different session**, or an incompatible generation/revision, **must not join** another session's
  proof and **must not start a concurrent read**. It returns **unknown/miss** immediately.
- A **later, new explicit consumer request** after the slot is free may start its own bounded
  session-scoped read. There is **no automatic retry, background queue or timer-driven re-arm**.
- The request records the issuing attach/session generation and discards any reply whose generation or
  revision changed. A late timed-out reply **must not overwrite** newer committed proof.
- Tabs are independent: a busy slot on tab A does not block tab B.

**Timeout is bounded and real (D07).** Bootstrap goes through the normal `send` →
`withTimeout` path with the configured bounded timeout (current default **30000 ms**). A hung
`Page.getFrameTree` therefore yields **unavailable proof → unknown → forced cache miss → no new action
dispatch**. It is not an unbounded wait and not a silent success.

**Honest fence limits to record, not paper over:** events delivered on the root transport cannot be
attributed to the specific session that caused them, and an **already-issued** CDP command cannot be
cancelled or recalled. The acceptance claims are limited to refusing **new** dispatch after a failed,
timed-out or raced proof.

**Unchanged from §4:** never infer `Frame.id` from `targetId` (equality alone is not evidence); title is
metadata only; no correctness dependency on the experimental `frameStartedNavigating` event; the local
observation key can be non-empty and must not be described as always empty.

## 11. Candidate scope and acceptance (R2, superseded by §14)

**Candidate source files (proposed):**
```
lib/cdp.js        session-scoped merge, lifecycle clearing, per-tab single bootstrap slot
lib/refs.js       persist proof + frozen frameDocs, legacy discriminator
lib/ax.js         whole-capture revision, local frame proof, no root fallback
lib/axcache.js    key includes frame loader + attach/session generation
lib/tools.js      child-aware action gate, mode gate
lib/tools-find.js producer proof persistence (new to scope)
```
**Tests:**
```
test/harness.mjs
test/unit/cdp.test.mjs
test/unit/refs.test.mjs
test/unit/snapshot-cache.test.mjs
test/integration/document-identity.test.mjs
```
`lib/leases.js` stays frozen at `e69670fc…`; the owner-scoped release path is untouched.

**Acceptance cases (real manager plus registered dispatcher):**
1. child loader `LC1 -> LC2`: old ref is `E_STALE_REF` with **zero** action dispatch
2. capture straddling a soft nav or child nav is `unstable` and cannot act
3. `find`-produced snapshot persists proof; a stale child ref from `find` is refused
4. unknown child with `force:false` is a cache **miss**; the known-child same-context control is a
   **hit** (the `force:true` variant must not be the only evidence)
5. session bootstrap preserves main and siblings, changes only its own subtree, and does not reassign
   `mainFrameIds`
6. late dead-session reply and main navigation clear the alias; reattach cannot resurrect it
7. reattach with the same loader refuses old refs
8. same-document navigation with the same caller URL produces `reused:false`
9. stable same-document refs still dispatch (positive control)
10. **unknown child capture metadata**: an alias with `frameIdFor === null` is recorded as unknown in
    the **local** per-frame metadata and never inherits root proof; a child action on it is refused
    (pins ER-NX01B-04)
11. **single bootstrap slot per tab**: simultaneous ROOT, S1 and S2 bootstrap requests on one tab
    produce **`Page.getFrameTree` calls <= 1**; the non-joining callers return **unknown/miss**; after
    completion a **new explicit** S2 request may recover. Distinct tabs stay independent.
12. **bounded timeout**: a hung `getFrameTree` ends at the configured bounded timeout
    (default 30000 ms) as **unknown/miss** with **zero new action dispatch**, and the late reply does
    not overwrite newer committed proof

Existing assertions are preserved, not replaced by counts.

## 12. Dimension matrix for this ADR's scope (R2 design, superseded by §14; R3 delta in §14.7)

Scope: identity contract as designed for NX01b, base `9fc2a0d`, candidate source `cdp 0ad5b5fb…` /
`tools e3f78703…`. This is a **design-stage** matrix; the runtime matrix in the ER-NX01B family of
[ERROR-REGISTRY.md](ERROR-REGISTRY.md) remains
authoritative for the product and stays OPEN.

| Dim | Selected invariant / cases for the R2 design | Status | Evidence / reason |
|---|---|---|---|
| D01 | mode discriminator; legacy only without an identity-capable manager; proof shape; no absent-proof fallback | COVERED | design D1/D2 + source proof that `tools-find` writes no proof |
| D02 | **proof/input boundary invariants**: captured proof absent vs present for a child; captured alias/`frameId` vs live equality; `ref` and `element_index` boundaries | COVERED | design D1/D2 + the reviewed child-proof guard; no byte arithmetic here |
| D03 | session/transport ownership; root-only `mainFrameIds`; OOPIF subtree scope | COVERED | D7 plus the verified P3 hijack at source |
| D04 | child loader + attachEpoch + live session generation; no main-loader comparison; reattach | COVERED | D5; ER-NX01B-01/-07 mapped |
| D05 | main-frame nav may clear all tab descendants; nested-parent/child nav clears only that frame's subtree, preserving main/siblings/other transports; detach/reattach; alias resurrection | COVERED | D8; B8 resurrection reproduced at source; existing test preserves main/siblings |
| D06 | one in-flight bootstrap **per tab**; same-session+generation may join; differing session/generation returns unknown without a concurrent read; explicit later request may recover; no auto retry/queue | COVERED | D8; root decision; test: simultaneous ROOT/S1/S2 on one tab ⇒ `getFrameTree` calls <= 1, others unknown, then a new explicit S2 after completion recovers; distinct tabs independent |
| D07 | bounded `withTimeout` on `Page.getFrameTree` (default 30000 ms) ⇒ hung read yields unavailable proof ⇒ unknown ⇒ forced cache miss ⇒ no new action dispatch; late timed-out reply never overwrites committed proof | COVERED (design) / PRODUCT OPEN | D8; product stays OPEN until a meaningful timeout + late-reply test exists. **EXCLUDED only:** cancellation/recall of an already-issued CDP command - not the timer dimension. |
| D08 | unknown/raced capture is display-only; refusal before any new CDP; no false success | COVERED | D3/D4; P2 verified actionable at source |
| D09 | **byte budgets only**: R2 envelopes; measured candidate 191934/380799; corrected estimate; no unsafe reduction | COVERED | §8.1-8.3 measurements; R3 numbers in §14.1-14.2 |
| D10 | `force:true` test vacuity named; `find` producer gap named; reviewed claims corrected | COVERED | §11 acceptance list; the `observationKey` rule is stated directly in §4/§10 (the rejected absolute claim is not repeated) |

Design-stage COVERED means the contract names the case and its acceptance; it does **not** mean the
product passes. Product dimensions stay **OPEN** in the ER-NX01B family of that registry until tests
actually pass.

## 13. What R2 does not claim

- Not a cap change, cap chore, or product pass; status is **R2 ACCEPTED planning envelope only**.
  R2 itself is superseded by R3 (§14).
- Not a measurement of any future implementation.
- Not a change to `scripts/gate.mjs`.
- Not a done marker or release claim.
- Not a replacement for the ERROR-REGISTRY runtime matrix.

## 14. R3 amendment - accepted planning envelope

> Status: **R3 ACCEPTED (provisional planning envelope), 2026-11-07.** Root accepted this envelope after
> independent contract PASS and bounded planning PASS on the exact candidate
> `tools 9283ef93…` / `refs 1068bf23…`, with the paired projection **193743 / 382602** verified
> byte-exact by an independent reviewer. R3 supersedes §8/§9. It is **not** a cap change, **not** an
> authorisation to edit `scripts/gate.mjs`, and **not** a product pass.

### 14.1 Accepted R3 envelope (NX01b only)

| Limit | Live cap (unchanged) | R2 (previous) | **R3 accepted** |
|---|---:|---:|---:|
| Legacy gzip | 190464 B (186 KiB) | 193536 B (189 KiB) | **194560 B (190 KiB)** |
| Total gzip | 378880 B (370 KiB) | 382976 B (374 KiB) | **382976 B (374 KiB) - unchanged** |
| Raw per `.js` | 64 KiB | 64 KiB | **64 KiB (unchanged)** |
| Raw per `.mjs` | 245 KiB | 245 KiB | **245 KiB (unchanged)** |

**Only the legacy bound moved.** The total planning bound is **not** raised and stays at
**382976 B (374 KiB)**; a 375 KiB total was explicitly rejected because no measured need exists.
The two scopes remain **distinct numbers** and must never be written as one value.

Strict comparison (`<`) means the maximum allowed values are **194559 B** and **382975 B**.
Equality fails.

**Hard stop:** if real legacy bytes are **>= 194560 B** or real total bytes are **>= 382976 B**,
implementation stops again; no cap change, no trimming, no redesign-in-place.

### 14.2 Arithmetic at the accepted candidate

Measured candidate `tools 9283ef93…` / `refs 1068bf23…`, paired projection from the frozen base
`9fc2a0d` (**193603 / 382477**):

| Scope | Projected | Bound | Above bound | Reduction needed | **Strict usable** |
|---|---:|---:|---:|---:|---:|
| Legacy | 193743 B | 194560 B | -817 B | none | **816 B** |
| Total | 382602 B | 382976 B | -374 B | none | **373 B** |

Frozen actual bytes remain **193603 / 382477** at `9fc2a0d`. Two different comparisons must not be
conflated:

| Comparison | Baseline | Against R2 legacy bound 193536 B | Meaning |
|---|---:|---|---|
| **Projection** vs R2 boundary | 193743 B (projected) | **207 B above** | would need **208 B** of reduction |
| **Frozen actual** vs R2 boundary | 193603 B (actual) | **67 B above** | would need **68 B** of reduction |

The **projection-to-actual delta is 140 B** (193743 − 193603), not 67 B. The 67 B figure describes the
**frozen actual** against the R2 boundary only; it is not the cost of the fix. R3 exists precisely
because the R2 legacy bound was binding and too tight, not because the total needed room.

The minimal legacy bound **193744 B** has **zero usable bytes** and is **not accepted**.

### 14.3 Candidate scope and contract (R3)

The accepted correction is bounded to the **known exact defect** in **two** source files, plus the
targeted tests below when later authorised. No other candidate bytes are in scope.

- `lib/tools.js` - captured-alias binding in `assertRefIdentity`.
- `lib/refs.js` - the same binding check in `resolve`, performed **after** the real entry is resolved and
  **immediately before both** the `ref` and `element_index` return sites.
- Targeted tests (later authorisation): `test/unit/refs.test.mjs` and
  `test/integration/document-identity.test.mjs`.

**Binding rule (both seams).** For a child entry, the gate must:

1. locate **this** `entry.frame` alias's own captured `frameDocs` record;
2. require that record **and** `proof.frames[capturedFrameId]`;
3. require `capturedFrameId === live frameId` **before** any attach-epoch or loader comparison.

Only a main entry (`entry.frame == null`) may use `proof.main`. The captured `Frame.id` must come from
**this alias**, never from the caller's role and never from another alias's or another snapshot's proof
entry. A **live-membership shortcut** (keying the proof by the caller's live frame id) is **rejected**:
it borrows another alias's captured proof and accepts a stale entry.

**Preserved:** legacy-only managers without identity capability; `no-current` refs compatibility; and
the existing error precedence (`capture_unstable` and `identity_unknown` still precede ref lookup).
`reason:"identity_unknown"` may cover **both** a missing captured proof and a captured/live frame
binding mismatch, under the existing `E_STALE_REF`; **no new reason code is required**.

**Defect ids for this scope.** `R2-09` is the **missing captured child proof** case (probe P5).
`R2-10` covers **same-session `FC -> FG` rebind** (probe P2) **and** the **cross-alias detach/rebind**
variant that borrows another alias's proof (probe P1). Session equality is **optional defence-in-depth**
and is **not** the binding mechanism; it must not be described as equivalent to the captured-alias
binding.

### 14.4 R3 staged workflow (accepted)

1. Root authorises the candidate under R3 **separately** after this document is reviewed and committed.
2. Candidate may show an **expected size RED against the live 186/370 caps only**. Every other gate must
   be green; no other RED is acceptable.
3. Measure the real sorted concatenated gzip, level 9, with exact before/after deltas.
4. **Hard stop** at legacy **>= 194560 B** or total **>= 382976 B**.
5. On fit plus product PASS plus frozen **actual** measurement plus independent review, a **separate
   constants-only chore** may set the live gzip constants to **190 / 374**. Raw per-file caps stay.
6. Feature PR never edits caps; after rebase all gates must be green.
7. No task is `done` while an expected size RED is outstanding.

### 14.5 Not authorised by R3

Unchanged from §3 and §8.4: no module moves, no new modules or exports, no export pruning, no test
deletion, no duplicate-line consolidation, no new dependencies, permissions, tools or schema changes,
no security or identity weakening, no gate escape, and no "temporary" cap bypass. Raw limits, API
surface, permissions and security posture are all **unchanged**. Editing `scripts/gate.mjs` is **not**
authorised and no cap permission is implied.

### 14.6 What R3 does not claim

- Not a cap change, cap chore, or product pass; status is **R3 ACCEPTED planning envelope only**.
- Not a fresh measurement and not a measurement of any future implementation; the 193743 / 382602
  figures are a labelled **projection**.
- Not a change to `scripts/gate.mjs`.
- Not a done marker or release claim.
- Not a replacement for the ERROR-REGISTRY runtime matrix.

### 14.7 Dimension delta for R3

This records **only** what R3 changes relative to the R2 matrix in §12. It does not restate the whole
matrix, and it does not upgrade any product dimension.

| Dim | R3 change | Status | Basis |
|---|---|---|---|
| D02 | **proof/input boundary invariants**: a child's own captured record absent vs present; captured alias/`frameId` vs live equality mismatch; the `ref` and `element_index` boundaries both resolve a real entry before the check | COVERED (design) | §14.3; statically reviewed guards |
| D04 | child action gate additionally requires the **captured alias `frameId` to equal the live `frameId`**, checked before attach/loader; captured proof must belong to this alias | COVERED (design) | R2-09 / R2-10 contract; §14.3 |
| D08 | a stale-capture entry is refused **before** any new CDP dispatch, including the cross-alias borrow case | COVERED (design) | §14.3; probe matrix |
| D09 | **byte budgets only**: R3 envelope **194560 / 382976**; strict max **194559 / 382975**; legacy **193536 -> 194560**, total **unchanged**; projection 193743/382602; usable 816/373 | COVERED (planning) | §14.1-14.2 |

D01, D03, D05, D06 and D10 are **unchanged** from §12.

**D07.** The bounded `withTimeout` behaviour is **unit-covered** by its scoped timer test; R3 does not
change it and **does not add a live-browser gate**. The **live scope remains OPEN separately** and is
not a dimension of this ADR's design matrix.

Design-stage COVERED is a **design** statement only. It is **not product coverage**, and it does not
close any dimension in the ER-NX01B runtime matrix.

### 14.8 Acceptance cases to preserve on resume

These cases must hold when source work resumes. They are recorded so the contract is not narrowed by
convenience; they are not a claim that any of them has run.

1. Missing child proof, child later known with the **same loader** - `ref` **and** `element_index` both
   **DENY** with **zero** dispatch (R2-09 / P5).
2. Same-session `FC -> FG` rebind under S1 - **DENY** (R2-10 / P2).
3. Captured `f1->FC` plus `f2->FG`; detach `FG`; S1 rebinds `f1` to `FG` - **DENY**, no borrowing of
   `f2`'s proof (R2-10 / P1 cross-alias).
4. Positives: **MAIN**, known **CHILD**, and **both** children dispatch.
5. A **new capture after a rebind** dispatches.
6. Stale attach epoch and stale loader still **DENY** with their existing reasons.
7. `unstable` capture still **DENY** with `capture_unstable`.
8. `no-current` refs and legacy-only-manager compatibility preserved.
9. Existing controls preserved: frozen proof, unknown cache **miss** / known **hit**, single bootstrap
   slot per tab, and the bounded timeout.

No arbitrary fault quota applies to these cases; each names a specific invariant.
