# HANDOFF - Browser Next (v2.43 candidate)

> Latest scoped checkpoint: BR09 click identity, 2026-11-12; full D04 remains OPEN.

Companion to [PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md). This is the operational handoff for
whoever picks up implementation after the coordinator contract review.

Current delivery (page updated 2026-11-11; baseline runs dated 2026-11-09, candidate runs dated
2026-11-10, public PASS dated 2026-11-11): use
[PROJECT-STATUS.md](PROJECT-STATUS.md) for delivered source, local test evidence, artifact provenance
and remaining work. Public snapshot observation, owner-wide forget and native select are implemented.
Public crawl is now **READY and PASS in a scoped packaged run**: source `d7dc621` + metadata `30c3cf1`,
root overall **PASS** with `statusReasons: []`, all seven guard cases green and one retained page. That
PASS is scoped to a Document-origin allowlist and bounded crawl; it is not a full network sandbox, not a
service-worker-restart guarantee, and not signed or published. Release was accepted at clean `b2ec5b2`:
the 144-file / 640182 B ZIP was installed and exercised by the root with every check true and cleanup
exit 0.

The earlier **guarded-crawl candidate** (`319cee1`, budget constants `48424b0`, counts `087e542`) is kept
as the dated NOT-READY history that preceded that PASS: gate 13/13 with core 1296 at
`2026-11-10T14:03:58.342Z`, ZIP 146 files / 667129 B, published as draft
[PR 82](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/82) stacked on PR 81, with its
own run [42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812)
**SUCCESS** for that head and ZIP only. That result says nothing about the current `30c3cf1` / 667592 B
artifact, whose **own runtime CI is observed SUCCESS** in run
[42918645369](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369) with a
byte-identical artifact — the canonical row is in [PROJECT-STATUS.md](PROJECT-STATUS.md). No CI result is
claimed for a later docs-only head, and no future hash or run is predicted here. This handoff's numbered
sections below are the dated pre-implementation contract, not a current runtime capability inventory.

Original planning status: **IN_PROGRESS — NX02a internally verified; public runtime not wired.** The independent design
review PASS applies to these **documents**, not to shipped runtime. Both designs are final and both
coordinator correction rounds are applied. Public action names stay **proposals, not existing runtime**,
until the contract slice is approved. No further user confirmation is required. Root writes no code and
forwards this to implementation owners. Verified progress, commit refs and the root-locked NX02b
internal contract are recorded in [PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md) §9.

## 1. Exact scope

### Authorised now (this document set)
- `docs/PLAN-BROWSER-NEXT.md`
- `docs/HANDOFF-BROWSER-NEXT.md`

### Not authorised by this handoff
- `lib/**`, `mcp/**`, `memory/**`, `test/**`, `agents/tasks.json`, `graphify-out/**`, `dist/**`
- any shipped file (`README.md`, `CHANGELOG.md`, `docs/PERF-TRACE.md`, `docs/MCP-CONNECT.md`)
- any change to v2.42 evidence documents (`REPORT-BROWSER-UPGRADES-CHECKPOINT.md`,
  `PLAN-BROWSER-UPGRADES.md`, `REPO-FEATURE-BACKLOG.md`, `ATTRIBUTION.md`)

## 2. Worktree and base

```
worktree : C:\Users\Admin\.paseo\worktrees\1oph1ija\browser-next-plan-20261106
branch   : docs/browser-next-plan-20261106
base     : bca775e9e6f0edbbf03835d67468348254ac1bf9
```

The main checkout is on another session's branch (`feat/tiktok-follow-batch`, `a1c2…`) which protects
that work. **Do not merge `main` locally**; this planning worktree stays isolated.

Rules: no force-push, no direct `main`, no mirror sync, no user Chrome reload. Other agents are
working in parallel; preserve their edits and never revert/reset/stash/clean files you do not own.

## 3. Input contract

Treat these as the only authoritative inputs:

| Input | What it gives you |
|---|---|
| `docs/PLAN-BROWSER-NEXT.md` | tracks, phases, constraints, quotas, budgets |
| v2.42 `REPORT-BROWSER-UPGRADES-CHECKPOINT.md` | what already shipped, measured baseline |
| v2.42 `PLAN-BROWSER-UPGRADES.md` §13 | per-slice final state |
| `REPO-FEATURE-BACKLOG.md` §11 | historical B1-B11; **partly superseded, do not implement blindly** |
| `AGENTS.md` | invariants, roles, DoD, anti-patterns |
| `agents/WORKTREES.md` | commit/push/worktree convention |
| Coordinator-locked MCP rules (PLAN §2.1) | binding design constraints |

### Verified export surface (do not assume more)

- `memory/src/capture.mjs` exports **only** `CaptureError` and `createCaptureSession`.
- `mcp/src/perf-insights-controller.js` exports **only** `runPerfInsights`; helpers are private.
- `lib/tools.js:37` enforces leases for `requireTab` tools via `leases.assertAccess`.
- `lib/tools.js` `release` calls `M.detachAll()`, which iterates **all** sessions - the UNREPRODUCED
  candidate bypass.
- `lib/cdp.js` has exactly **one** `Fetch.enable` site; `handleFetchPaused` is the HAR/mock owner.
- Consequence: new MCP work uses a **new pure** `mcp/src/obs-primitives.mjs`, no `memory/**` import.

### Locked MCP quotas (initial conservative defaults, not measured performance)

64 observations / 64 blobs per owner; 2 MiB total retained serialized UTF-8 payload; 256 KiB per entry;
TTL 5 min default / 15 min max; `E_OBS_QUOTA` when a single entry cannot fit; revocation registry
<= 64, no unbounded tombstones. Cursor: versioned base64url + HMAC-SHA256 per-owner secret,
<= 4096 B, MAC/keys/bounds verified before lookup; `maxChars` default 8192, range 1024..32768 over the
full JSON.

## 4. Planned files (provisional)

Initial three MCP tasks (owner 08, ready for implementation **after** review + plan pass):

```
(A) mcp/src/obs-contract.mjs        proposed action shapes, not wire
    mcp/src/obs-owner.mjs           owner minted in service closure per MCP session
(B) mcp/src/observation-store.mjs   2 immutable obs IDs + 1 private blob per owner
    mcp/src/observation-cursor.mjs  opaque, bounded, MAC-verified
(C) mcp/src/observation-view.mjs    offline historical, 0 browser calls

plus   mcp/src/obs-primitives.mjs     pure helpers, no memory coupling
       mcp/src/extraction-cache.mjs   NX03 fresh-input cache
       mcp/src/citation.mjs           independent citation slice
       mcp/src/crawl-controller.mjs   planned, NOT_READY
```

First handoffs (independent worktrees, base = the plan commit once root creates them):

| Handoff | Owner | Scope |
|---|---|---|
| NX02a pure MCP slice | `08d0e4a8-…` | `obs-contract.mjs`, `obs-owner.mjs`, `obs-primitives.mjs` + `mcp/test/obs-*.test.mjs`; inject trusted context, no NX01 dependency |
| NX01a tests-only | `efa3b001-…` | `test/unit/lease-boundaries.test.mjs` only (+ harness if necessary); no product fix until the fixture fails |

Extension-side files (`lib/cdp.js`, `lib/refs.js`, `lib/ax.js`, `lib/snapshot.js`,
`lib/tools/inspect.js`) stay with the extension architect. Cursor, citation and crawl are **MCP-owned**.

Tests: all MCP unit tests live in `mcp/test/` (`obs-owner`, `obs-contract`, `obs-primitives`,
`obs-store`, `obs-cursor`, `obs-historical`, `citation`, `crawl-controller`, `crawl-guard`,
`extraction-cache`, `cache-eligibility`), plus `test/integration/observation-mcp.test.mjs` for the real
stdio public surface. Never `test/unit/`.

These names are **not locked**. They are the planning shape; the coordinator contract review may
rename or split them. No `agents/tasks.json` entry exists yet.

### 4.1 MCP error contract

- **Retained and unexpired only** counts as historical (TTL 5 min default / 15 min max).
- **Expired, revoked, evicted, foreign and unknown reads all return the same public static
  `E_OBS_UNAVAILABLE`.** Root chose UNIFY specifically to avoid an existence oracle; the earlier
  own-`E_OBS_REVOKED` exception is **dropped**.
- Internal owner-scoped miss metrics may reason about the cause, but must not leak payload.
- No new citation from an expired/revoked source and no partial text. Already-emitted text cannot be
  recalled; do not claim client logs were purged.

### 4.2 Annotation contract

| Action | readOnlyHint | idempotent | Notes |
|---|---|---|---|
| `crawl` | **false** | — | navigation mutates state even with no form submit |
| `observe_revoke` | **false** | **true** | host RAM mutation, own store only |
| `observe` / `observe_read` | read-only extractors only | — | never a generic write `evaluate` |

No confirmation cache is introduced anywhere in this phase.

## 5. Output tests

Required evidence per slice, in this order:

1. **Business RED** that fails for a real behavioural reason - a missing-module failure is not proof.
2. Focused unit tests for that slice.
3. Integration through the real dispatch/stdio path where the feature is user-facing.
4. Core suite, memory suite and MCP suite as **separate** runs.
5. `node scripts/gate.mjs` - target 13/13, not a claim until run.
6. API check - 111 modules / 863 exports is the baseline; any drift must be intentional.
7. Owned-Chrome live pass, scratch tab only, for any browser-touching behaviour.

**Never sum counts across scopes.** A "total tests" number combining core + memory + focused is
wrong and must not be reported. Source and test counts remain the **prior v2.42 baseline** until new
tests actually run; no new-test claim before that.

### 5.1 Mandatory negative tests

- **Two clients, two tabs**: lease held by A, non-owner B denied on read **and** write.
- `cleanup_duplicates` as A: **only A-owned tabs close**; B-leased tabs **and unleased user tabs stay
  open**. Asserted directly against the actual registered dispatcher, not by checking that
  `assertAccess` exists.
- `release` as A: **only A's sessions detach**; B's sessions untouched.
- Cursor: MAC tamper, replay across owner, `maxChars` bounds, escaped Unicode/surrogates, terminal EOF.
- Store: quota (`E_OBS_QUOTA`); expired/revoked/evicted/foreign/unknown reads all return the same
  public `E_OBS_UNAVAILABLE`.

No behavioural proof exists until these actually run.

### 5.2 Owned-Chrome acceptance

Live pass on a scratch tab for anything browser-touching. Crawl additionally needs live proof of the
pre-hop redirect guard. No runtime behaviour may be claimed as observed until it is.

### 5.3 MCP test placement and CI

All MCP unit tests live under **`mcp/test/`**, never `test/unit/`:

```
mcp/test/obs-owner.test.mjs      mcp/test/obs-contract.test.mjs
mcp/test/obs-primitives.test.mjs mcp/test/obs-store.test.mjs
mcp/test/obs-cursor.test.mjs     mcp/test/obs-historical.test.mjs
mcp/test/citation.test.mjs       mcp/test/crawl-controller.test.mjs
mcp/test/crawl-guard.test.mjs    mcp/test/extraction-cache.test.mjs
mcp/test/cache-eligibility.test.mjs
test/integration/observation-mcp.test.mjs   <- real stdio, public surface
```

**NX07 must wire `mcp/test/*.test.mjs` into CI.** The existing CI covers root core tests only and does
not prove future MCP tests run. As of 2026-11-10 the wiring exists (`21acb91`, both workflows install
and run core, MCP and memory) and runner availability is resolved: org group `3` (`gpu-windows`)
includes this repository with `drawsi-gpu-01` online on `[self-hosted, Windows, X64, chrome]`, and
group `5` (`ocChrome`) is allowed but offline. There is no registration or backend blocker; a run
still requires an actual PR, so none is recorded for this source. Wiring a workflow is not evidence
that it executed, and an ancestor PR (79) green CI does not carry over to this code.

## 6. Stop conditions

Stop and return to the coordinator, without working around it, if any of these happen:

1. **Size overflow.** These are the **original** planning caps: stop if legacy **>= 190464 B** or total
   **>= 378880 B**, strict `<`, so equality fails. This item is kept as dated history. The binding
   envelope is now the user-approved **240 KiB legacy / 480 KiB total** (raised 2026-11-24 from the
   intermediate 200/400 figure), with both raw limits still applied independently; current numbers live
   in [PROJECT-STATUS.md](PROJECT-STATUS.md) and `scripts/gate.mjs` is authoritative. Caps are
   never silently raised — each increase was an explicit user approval (`86bd62d` / `c95c07c` for the
   400 KiB total, the separately reviewed constants chore `48424b0` for legacy 190 → 200 KiB, and the
   2026-11-24 amendment for 240/480).
2. **Permission creep.** Any need for a seventh permission, or `host_permissions`.
3. **Invariant conflict.** Any design that would need global cross-client dedup, caller-supplied
   owner identity, or refs stable across navigation.
4. **Unproven upstream reuse.** If a design only works by importing a private helper or copying
   upstream code without byte-level evidence.
5. **Crawl without a redirect guard.** No crawl ships before the pre-hop guard and lease exist.
6. **Missing ADR.** Ownership/borrow or resource-type coexistence cannot proceed without its ADR.
7. **Broken environment.** If tooling itself fails (shell helper errors, quota blocks), report it and
   stop; do not attempt repairs or bypasses.

## 7. What must never be reintroduced

- desktop/OS control, OmniParser-style vision, OCR weights
- omniget-style multi-site download engine or cross-process handoff
- approval cache - `confirm:true` stays exactly as it is
- embedded LLM / agent loop / cloud parity claims
- silent ingest into `memory/**`, or persistence on by default
- global cross-client blob dedup
- caller-supplied owner or session identity
- "side-effect-free crawl" (GET/HEAD can mutate)
- refs claimed stable across navigation
- query sort / fragment drop for dedup without proven semantics
- suffix-wildcard origin allowlists
- caller-supplied `owner` / `ownerSession` args
- a generic write `evaluate` used as a capture extractor
- an `E_OBS_*` error that reveals cross-owner existence
- a `readOnlyHint: true` on `crawl` or `observe_revoke`
- presenting proposed action names as if they were already on the wire
- a second `Fetch.enable` controller
- treating a stylesheet block as in-scope before its ADR
- any `HEAD` preflight as a redirect guard
- blending `maxChars`/quota counts into JS heap claims
- calling a RAM-only lease store, or an automatic lease steal
- releasing or reassigning a lease while CDP work is in flight
- blocking `stylesheet` optimization before its ADR
- treating the reported 952/502 as spendable (usable is 951/501)
- an `E_OBS_REVOKED` path that distinguishes a handle's existence

## 8. Honest limitations to carry forward

- Live strict new-server resource collection was **never observed** in v2.42 (legacy 18760 bridge,
  bounded deadline, `resources: unavailable`, no downgrade). A future slice must not inherit a
  "verified" claim it did not earn.
- `cdp` cannot cancel a trace/stream whose handle was already lost.
- The 14-repo source matrix is **partial and static**, not a parity table.
- v2.42 numbers (97 tools, 1121 core, 434 memory, 57 focused, 13/13, 9/9 smoke, 603973 B package)
  are **previously measured**. They are baselines, not validation of this new phase.

## 9. Reporting format for the next implementer

```
Task: NX0x
Da lam: <3 dong>
Bang chung: <test/so do/truoc-sau, exact counts per scope>
Rui ro con lai: <...>
Task tiep theo de xuat: <id | khong>
```

Include: exact files touched, worktree/branch, base commit, diffstat, and explicit "no push" unless
the coordinator authorises it. Report the diff; do not push.

### 9.1 Current readiness

> Current summaries below incorporate later delivered scopes. Earlier dated measurements remain evidence for their own source. Remaining work is tracked in [PLAN-BROWSER-COMPLETION.md](PLAN-BROWSER-COMPLETION.md); full D04 is still OPEN.

| Item | State |
|---|---|
| MCP design `08d0e4a8-…` | **final**, no unresolved architecture decisions |
| Extension design `efa3b001-…` | **final**, incorporated |
| Coordinator review corrections | **applied** |
| Reviewer `497e7053-…` | **PASS** on the documents - document review, not runtime validation |
| Plan status | Scoped features delivered; broader acceptance remains open in PLAN-BROWSER-COMPLETION.md. BR10 child/client verification and BR11 type work are in progress. |
| Latest integration | BR09 e0840fc is the completed base. BR10 is a separate verification worktree; no full D04 or new browser PASS is claimed by this table. |
| NX02a owner/contract | source `ad4ace4`, 6 files, 55 focused, reviewer PASS |
| NX01a lease boundaries | source `6d22916`, 4 files, focused 51/51, core 1137, gate 13/13 |
| NX01a graph | graph-only commit `d1e864f`, 3963 nodes / 10561 edges / 139 communities, `built_at_source 6d22916` |
| NX01b document identity | **VERIFIED scoped + integrated**: source `5f27445` / `b0d5c38`, independent PRODUCT PASS `6d7ba98e` (43/43), exact gzip **193743/382602**. Separate constants `c60a796` / `e21be00` set **190/374 KiB**; root final FULL MCP **301/301** and gate **13/13**, core **1193**. Live/adapter scopes remain OPEN |
| NX02b store + cursor | **PASS** - source `bdb3dac`, corrected test `fab1ea17…` |
| NX02c historical view | **product PASS** - source `625540a`, view 8431 B `7fe56917…`, test `b800c21e…`; 33 meaningful tests |
| NX03 extraction cache | Private primitive integrated at 533542c/f70f266; public capture/cache wiring has scoped packaged evidence at 30c3cf1. ER-DELIVERY-02: a cache hit is a completed lookup after capture, not CDP-call savings. BR17 owns separate savings measurement. |
| Citation (NX06 first part) | Private primitive plus public historical read/cite exercised in the scoped packaged run at 30c3cf1. No cursor was minted, so cursor-revocation live proof remains BR13; public fixture identity was unobservable. |
| Live capture / cache / public observation wiring | **VERIFIED live** for the packaged path at `30c3cf1`: capture, historical read, cite and owner-wide forget all pass in the root run |
| Autonomous crawl | **READY, scoped packaged PASS** at `30c3cf1`: all P1–P7 guard cases green, public crawl `complete` with 1 retained page, cleanup closed. This row's older `NOT_READY` wording is dated history |
| NX04 typed controls | Native select is implemented with matched-option/document fences (PROJECT-STATUS current delivery). BR08 advisory controlSummary has scoped live PASS: 35/35, offline238, public7/7. Full D04 and the predicate-level NX04 acceptance reconciliation remain open; see BR10-BR12. |
| NX task registry | owned by root; no task marked done here |

### 9.2 Earlier integration and artifact history

The paragraphs below retain earlier integration and artifact checkpoints, not one pre-package snapshot. Current delivery is the table above and PROJECT-STATUS.md; these paragraphs do not deny later v2.43 packages, installation or public live evidence.

**Earlier integrated source** is `d7dc621` + metadata `30c3cf1`: gate **13/13**, core **1297**, full MCP
**365/365** in 14138.9796 ms. Memory **434/434** remains prior evidence and was not re-run; scopes are
**not summed**. The current enforced budget is **240 KiB legacy / 480 KiB total** (user-approved
2026-11-24, raising the earlier 200/400 to fund the remaining Browser Next slices; see the amendment in
[ADR-DELIVERY-TOTAL-BUDGET.md](ADR-DELIVERY-TOTAL-BUDGET.md)). `scripts/gate.mjs` is authoritative.

AST graph-only commit **4e63a86** indexes `e21be00`: **4249 nodes / 11218 links**,
**43 added / 0 removed IDs**, with 16 source hashes unchanged. Communities156 is worker-reported.
SQL extraction, unsupported files and label drift remain limits, not absence or completeness proof.
No tests were repeated for this graph-only update. See the registry for provenance.

The v2.42 artifact e3f7f13d / 603973 B belongs to the older pre-NX baseline. Later v2.43 source b2ec5b2 was installed and exercised, and 30c3cf1 has scoped packaged public observation/crawl evidence. These are separate checkpoints and artifacts; see PROJECT-STATUS.md for each exact scope.

Parallel work is allowed **only** in separate worktrees with **no shared runtime file editing**.

## 10. Sequence reminder

```
NX00 preconditions/ADR/budget/fixtures
  -> NX01 document identity + lease coverage audit
       (lease already enforced for requireTab tools; audit the non-uniform dispatch coverage)
  -> NX02a owner + contract        READY, no NX01 dependency (injected trusted context)
  -> NX02b store + cursor          READY after 02a
  -> NX02c offline historical view READY after 02b
  -> NX03 fresh-input cache + miss metrics      (needs authoritative identity)
  -> NX04 typed controls + ref invalidation     (parallel to NX03)
  -> NX05 resource-type policy + redirect guards (needs ADR + measurement)
  -> NX06 citations (ready), then crawl         (crawl needs NX01 + NX05)
  -> NX07 integration/eval/live/release
```

The pure MCP slice (NX02a -> 02b -> 02c) can start **immediately after coordinator plan review** and
must not be blocked on the extension identity contract.

G1a (lease coverage + reservation) and G1b (moving borrow) are **separate**: G1a can start earlier,
G1b waits for the ownership ADR.

Autonomous crawl status was **`PLANNED_NOT_READY`** until the browser redirect guard, lease and live
proof existed; all three now exist and the scoped packaged PASS at `30c3cf1` is recorded in
[PROJECT-STATUS.md](PROJECT-STATUS.md). Citation remains independent and was ready earlier.

## 11. Verified progress and open dependency

Current verified state, exact commit refs and the root-locked NX02b internal contract are recorded in
[PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md) §9. Summary:

- NX02a is internally verified (source `ad4ace4`, 6 private pure files, 55 focused tests, reviewer
  PASS). It is **not** public runtime.
- NX01a lease boundaries passed (source `6d22916`, focused 51/51, core 1137, gate 13/13) on its own
  branch, **separate** from the MCP branch. Its graph refresh is a **graph-only commit `d1e864f`**
  measured at 3963 nodes / 10561 edges / 139 communities, `built_at_source 6d22916`; source hashes
  unchanged.
- **NX01b implementation had not started at this checkpoint**; `efa` was on DESIGN ONLY for
  authoritative document identity plus a measured budget allocation against the usable **110 B** total
  headroom, with no caps raised. NX01 is **not** complete. See §9.1 for the current state: correction
  **STOPPED on the size envelope**, product **NOT PASS**.
- NX02b is **candidate implemented with 102 focused green**, but **root and the independent reviewer
  both returned NO PASS**. Four blockers are open and correction is active with MCP08: residual URL
  encoding beyond the 3-decode bound accepted, eviction not true LRU, put path missing a tomb cap, and
  an expired payload not purged on access. Store trusted-owner exceptions and clock validation are
  defensive follow-ups with **no live exploit claim**.
- All commits are **local-only**, not pushed or merged. No NX package exists; the v2.42 ZIP remains the
  previous release, not an NX artifact.
- **Current state (2026-11-11, later than the dated lines above):** the NX04b bounded control
  observation slice has a **scoped live PASS** — clean unsigned v2.43.0 candidate (146 files /
  674157 B, SHA-256 `51872dbc…4835b5`, source `375d7ac`, `dirty:false`), root proof
  `dist/br08-acc-2026-11-11T11-19-33-546Z-b1bdad.json` with **35/35** live, **238/238** offline and
  **7/7** public coverage, cleanup true and natural exit 0. This is scoped to one Chrome 157 build,
  the main AX tree and the named public text surface. **26 design cases remain unexecuted, D04 remains
  open, and no family or dimension row is closed.** See [PROJECT-STATUS.md](PROJECT-STATUS.md).

**Inherited dependency review (not introduced or fixed by NX02a):** pinned MCP dependency audit reports
`body-parser` **GHSA-27r3-jxmh-p828** and `zod` **GHSA-mrhx-c7xc-m3w5** (high). This is a backlog item
with **no runtime-reachability claim**; no automatic fix or version change is authorised here. The
memory package reported 0 after hydration.

## BR09 handoff (2026-11-12)

Current narrow checkpoint: [click identity contract](DESIGN-BR09-CLICK-IDENTITY.md), scoped PASS.
Source `f79d41f`; 11 targeted / 1340 core / 365 MCP / 434 memory pass; gate 13/13.
Gzip is 202470 legacy / 400172 total B under strict 204800/409600 caps
(2329/9427 B usable). Graph update: 4866 nodes / 12850 edges; SQL extraction remains unavailable.
The exact unsigned 674539 B ZIP `8a30a042...e7743c86` passed the four-case owned Chrome 157
host-adapter probe. Root corroborated the allocated PID/path settlement; no broad sweep.
See `test/live-results.md` for the pinned raw/meta/settlement receipts. Retain the raw files,
ledger and `dist/br09-live-tested-8a30a042.zip` together. Full D04 and excluded scopes remain open;
no installed-extension, bridge, MCP live or release claim follows from this checkpoint.
