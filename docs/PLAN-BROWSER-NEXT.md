# PLAN - Browser Next (v2.43 candidate)

Current delivery checkpoint (page updated 2026-11-10; runs dated 2026-11-09): public snapshot
observation, coordinated owner forget and native select are implemented in the delivery branch;
source and current test evidence are listed in [PROJECT-STATUS.md](PROJECT-STATUS.md). The implemented
observation API is documented in [OBSERVATION.md](OBSERVATION.md). NX05 now has a committed coexistence
ADR (`ac111bd`) **and** committed arbiter source (`63cc7c9`) with a 95/95 focused suite and one
top-level live Fetch proof; extension pairing, OOPIF and crawl acceptance remain separate and
unproven. Release is accepted at clean source `b2ec5b2`: the 640182 B ZIP with 144 files was installed
and exercised by the root, with the same code bytes as the Fetch source. The dated design and
checkpoints below preserve their original scope and are not a current capability inventory.

Original planning status: **IN_PROGRESS — NX02a internally verified; public runtime not wired.** The independent design
review PASS applies to the **documents**, and is separate from the source reviews recorded in §9. Both
architecture inputs are in: the extension design (`efa3b001`) and the MCP design (`08d0e4a8`) are
final, and both rounds of coordinator review corrections are applied.

The candidate public schema in this plan is a **proposal, not existing runtime**. Action names stay
proposals until the contract slice is approved. Everything marked *provisional* is a planning shape,
not a locked API.
No user re-confirmation is required to begin staged work.

- Base commit: `bca775e9e6f0edbbf03835d67468348254ac1bf9` (v2.42.0 docs closure).
- Planning worktree: `C:\Users\Admin\.paseo\worktrees\1oph1ija\browser-next-plan-20261106`.
- Branch: `docs/browser-next-plan-20261106`.
- Scope of this phase: **planning documents only**. No source, test, `agents/tasks.json`, graph,
  `dist/` or shipped-file change is authorised by this plan alone.

## 0. Relationship to earlier documents

`docs/REPO-FEATURE-BACKLOG.md` §11 (B1-B11) is now **historical and partly superseded**. It predates
the v2.42 release and still lists work that has since shipped.

| Backlog item | Backlog claim (`REPO-FEATURE-BACKLOG.md`) | Actual state after v2.42 | Verdict |
|---|---|---|---|
| B1 duplicate role/name | §11 B1 L509-520 `missing` | shipped as `[dup=n/N]` | **SUPERSEDED - done** |
| B2 extraction scope labels | L522-542 `missing` | shipped as `contentScope`/`scanExhaustive` | **SUPERSEDED - done** |
| B3 `read_text mode:"fit"` | L544-553 not implemented | shipped as bounded fit heuristic | **SUPERSEDED - done** |
| B5 `effect_state` | L583-594 `missing` | shipped as `details.effectState` | **SUPERSEDED - done** |
| B7 observation reuse | L618-628 `missing` | shipped as exact-predecessor reuse | **SUPERSEDED - done** |
| B8 unified diff | L630-637 `missing` | shipped as bounded `unifiedDiff` | **SUPERSEDED - done** |
| B4 resource-type blocking | L555-581 "not a small slice" | still absent | **CARRIED FORWARD to NX05** |
| B9 tab scope + borrow/return | L639-649 needs ADR | ADR `docs/ADR-G1B-BORROW-MOVE.md` written; Waves 1–3 (`lib/leases.js`, `background.js`, `popup.html`/`popup.js`, `lib/dispatch.js`, `lib/tools.js`, `mcp/src/index.js`) shipped through `90d1b4b` with real `chrome.tabs.move`, listener fencing, popup `borrow_mint`, and live Chrome verification | **SHIPPED (Waves 1–3)** |
| B10 content-addressed cache | L651-659 blocked on memory | still absent | **CARRIED FORWARD to NX03** |
| B6 approval cache | L596-616 **deferred, needs ADR** | session-scoped `APPROVAL_KEY` + Layer 1 `DEFAULT_NEVER_REMEMBER` & `DEFAULT_REQUIRE_CONFIRM` (PR #97 + #109) + popup UI | **SHIPPED — session-scoped with Layer 1 non-rememberable payment/submit guards** |
| B11 vision grounding | L661-665 **rejected for MV3** | still absent | **STAYS EXCLUDED — reason corrected, see below** |

The backlog is **not edited** by this phase. Where the backlog and this plan disagree, this plan plus
the v2.42 evidence documents are authoritative for the next phase, and the backlog stays as history.

### 0.0 Reversals on 2026-11-26 (read this before trusting the table above)

Two rows above changed verdict after a discussion with the repo owner. The superseded wording is kept
struck through rather than deleted, so the reversal is visible.

**B6 approval cache — reopened, but only as a session-scoped memory.**~~STAYS EXCLUDED~~
The original exclusion was correct for a *durable* approval cache: one setting that silently disables
every confirmation in the product is a real security regression. What the owner asked for is narrower
and does not have that property: an approval is remembered **until the session ends** (until the tab or
the agent goes away), keyed by `(clientId, action)`, and only for actions explicitly listed in a new
`requireConfirmRemembered` policy list whose default is **empty**. Consequences that make this materially
weaker than the excluded design: no global bypass mode exists, remembering `cookies:set` does not
remember `cookies:delete`, a second `clientId` must ask again, and a refused call records nothing.
The trade-off that remains is stated plainly in
[PLAN-BR15-WAVE2-AND-B6-APPROVAL.md](PLAN-BR15-WAVE2-AND-B6-APPROVAL.md) §2: once a benign call is
approved, a later destructive call for the *same* action will not prompt.

Because of that reversal, §0.1's line `approval cache (B6) - the existing confirm:true boundary stays
as-is` below is **stale** and describes the pre-2026-11-26 position only.

**B11 vision grounding — still not implemented, but the four reasons previously given were wrong.**~~STAYS EXCLUDED for MV3~~
Measured against this repo, not assumed:

| Reason previously given | What the code actually does |
|---|---|
| "A1 guesses coordinates from the image, ±a few pixels" | **False.** `lib/dom.js` `getViewportBox` uses `el.getBoundingClientRect()`; coordinates never pass through a model. The image only tells the agent *which* element to name. |
| "two controls with the same role+name cannot be told apart" | **False.** `lib/snapshot.js` `lineOf` appends `[dup=n/N]` to interactive rows whose `(role, name)` repeats. |
| "canvas / closed shadow DOM cannot be clicked" | **False.** `lib/tools-actions.js` accepts `click {x, y}` with no `ref`, which is the same evidence a vision model would have. |
| "A2 detects many elements in one pass, A1 does not" | **False as an advantage.** `captureSnapshot` reads the whole accessibility tree in one CDP call; the per-element `DOM.getBoxModel` fan-out in `lib/ax.js` `boxesFor` runs only when `includeBoxes:true`, which defaults to `false`. |

Also corrected: MV3 does not forbid heavy code. It forbids `eval`, dynamic `import()` and remote code;
the real obstacles are the 30-second service-worker lifetime, the packaged-size limit, and
`torch`-class dependencies that do not belong inside Chrome at all.

The only advantage that survives measurement is **offline / token-free operation**, which is not a
problem this project has today. If it is ever built, the shape is a separate MCP server — the repo
already runs one over stdio — **not** code inside the extension.


Evidence for the shipped rows: `docs/REPORT-BROWSER-UPGRADES-CHECKPOINT.md` §1 (BR02 L37-42, BR03
L43-48, BR04 L49-53) and `docs/PLAN-BROWSER-UPGRADES.md` §13.

### 0.1 What this phase is NOT

Explicitly out of scope, and not to be reintroduced by an implementer:

- desktop / OS control, or anything needing `agent-desktop`
- OmniParser-style full-page vision, OCR models, weights
- omniget-style multi-site download engine / cross-process handoff
- approval cache (B6) - the existing `confirm:true` boundary stays as-is — **stale since 2026-11-26;
  see §0.0, which reopens it as a session-scoped memory only**
- any embedded LLM, agent loop or cloud parity claim
- silent ingest into `memory/**`, or persistence on by default

`memory/**` V1 stays an **independent** companion with no silent coupling. The new MCP work lives in
`mcp/**` and must not import `memory/**`.

### 0.2 Open work after 2026-11-26 (the honest remainder)

This is what is genuinely not done, with why each one is not simply "next". Nothing here is a
capability claim; every row is either blocked on something outside this repo or explicitly deferred.

| Item | State | Why it is not done |
|---|---|---|
| BR15 wave 2 — borrow actions on `tabs_lease` | **shipped** in `main` (`34d2a23` + `90d1b4b`) | Wave 1 wrote the state machine; wave 2 added four actions (`borrow_mint`/`borrow`/`borrow_return`/`borrow_state`) on the existing tool, so 98 tools stayed 98; wave 3 (`90d1b4b`) wired real `chrome.tabs.move` (`movePerformed:true` when moved). Four wave 2 defects were found by adversarial review and fixed in PR #97 — see `ERROR-REGISTRY.md`. |
| B6 — session-scoped approval memory + Layer 1 | **shipped** in `main` (`34d2a23` + `2014bb0`) | Session-scoped memory shipped in `34d2a23`; PR #109 (`2014bb0`) expanded `DEFAULT_REQUIRE_CONFIRM` to 8 entries (`click:submit`/`fill_form:submit`/`type:submit`/`submit`/`upload_file`), added `DEFAULT_NEVER_REMEMBER` (9 entries), enforced policy on sub-tools, and added `#policy-confirm-remembered` + `#clear-approvals` popup UI. |
| BR15 wave 3 — a real `chrome.tabs.move` | **shipped** in `main` (`90d1b4b`) | PR #110 (`90d1b4b`) implemented cross-window/same-window move & neighbor-anchored restore in `lib/leases.js`, own-move IPC suppression, vanished-window fallback, runtime borrow dispatch fencing (`lib/dispatch.js`/`lib/tools.js`), and passed off-screen live Chrome verification (`Chrome/158.0.8127.38`). |
| Popup button that mints a grant | **shipped** in `main` (`90d1b4b`) | PR #110 implemented `#lease-borrow-tab`, `#lease-borrow-requester`, `#lease-borrow-mint`, `#lease-borrow-grant`, per-row `Mượn…` controls, and `oc:leases` `borrow_mint` server-side `ownerGen` minting. |
| Borrow across browser restart | **not possible** | `chrome.storage.session` is cleared on reload/restart by design. Any design that claims otherwise is wrong; the correct behaviour is a forfeit, which wave 1 already implements. |
| `windows.onRemoved` vs `tabs.onRemoved(isWindowClosing)` ordering | **probed & wired** in `main` (`90d1b4b`) | Live Chrome probe verified `tabs.onRemoved(isWindowClosing:true)` fires before `windows.onRemoved`; PR #110 wired all tab/window move/remove listeners (`background.js`), while `returnBorrow()` authoritatively checks live `tabs.get`/`windows.get`. |
| B11 vision grounding | **not doing it** | See §0.0. The four advantages previously claimed do not exist in this codebase; only offline operation remains, which is not a current problem. |
| B4 resource-type blocking | **carried forward** | Still a large slice; nothing has changed since the backlog. |

## 1. Baseline (previously measured, not re-validated by this plan)

These are the **v2.42 measured values**. They are inputs and ceilings, not plan results. This plan
does not re-run them, and no new count may be claimed until code exists and is measured.

| Fact | Value | Source |
|---|---|---|
| Browser handlers | **97** internal, five grouped MCP tools | REPORT §1 header L28-33 |
| Permissions | **6** (`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`) | `manifest.json` L7-14 |
| Public API | **111 modules / 863 exports**, no drift | REPORT L115-117 |
| Core suite | **1121** pass | REPORT L111 |
| Memory suite | **434** pass | REPORT L113 |
| Focused strict suite | **57** pass | REPORT L112 |
| Gates | **13/13** | REPORT L106 |
| Owned-Chrome smoke | **9/9** | REPORT §4 |
| Package | `e3f7f13d…`, 603973 B, 133 files, unsigned | REPORT §3 |

**Size budget (hard stop).** At the time this section was written the gate values in
`scripts/gate.mjs` were `GZIP_BUDGET_KB = 186`, `TOTAL_GZIP_BUDGET_KB = 370`,
`MJS_RAW_FILE_BUDGET_KB = 245`, plus 64 KiB raw per `.js`. That 186/370 state is dated history.

Current enforced constants are **240 KiB legacy / 480 KiB total** (`scripts/gate.mjs`), user-approved on
2026-11-24 to fund the remaining Browser Next slices (BR12-BR18); see the amendment in
[ADR-DELIVERY-TOTAL-BUDGET.md](ADR-DELIVERY-TOTAL-BUDGET.md). The earlier 186/370 state above, and the
intermediate 200/400 figure that followed the user-approved wider legacy planning ceiling plus the
separate constants-only chore `48424b0`, are both dated history; see
[ADR-NX05-CHILD-GUARD-CRAWL.md](ADR-NX05-CHILD-GUARD-CRAWL.md) and the candidate checkpoint in
[PROJECT-STATUS.md](PROJECT-STATUS.md). The original measurements below stay as the dated v2.42 picture.
If any number here disagrees with `scripts/gate.mjs`, the gate wins.

Known-good measurement is **sorted-concatenation**: legacy **189512 / 190464 B** and total
**378378 / 378880 B**. The mathematical gaps to the caps are **952 B** and **502 B**, but the gate is
**strict `<`**, so **equality fails**. The **usable** additional bytes are therefore **951 B** legacy
and **501 B** total, and the maximum allowed values are **190463 B** and **378879 B**.

All spendable-headroom references **in this v2.42 subsection** use **501 B**.

> **Historic stop condition (v2.42 caps):** stop if legacy **>= 190464** or total **>= 378880**. Caps
> are **never** silently raised. 501 B is not a working budget for a multi-slice phase; NX00 must
> establish a real, measured allocation before feature bytes land. For current source work the
> enforced stop condition is the **current 240 KiB / 480 KiB cap** (superseded 2026-11-24; the earlier
> 200/400 figure in this quote is dated history), and any cap change is a separate reviewed constants
> chore.

**CI/package note.** PR #79 CI green and package `e3f7f13d…` / 603973 B belong to **v2.42**. They are
**not** an artifact of this phase.

## 2. Non-negotiable constraints

1. No new Chrome permission. Six permissions stay six.
2. No new runtime dependency in the extension bundle.
3. `ref` stays `e<backendNodeId>`; per-`clientId` store isolation is inviolable.
4. No coordinate-based CDP when a `backendNodeId` exists.
5. No silent success: uncertain outcomes throw `ToolError` with `code` + `hint`.
6. No `sleep()` as state waiting; use `lib/wait.js`.
7. Large output must report `truncated` / `totalChars` / `nextOffset`.
8. No imported upstream code is claimed unless there is byte-level evidence.

### 2.1 Coordinator-locked MCP rules (recorded, not invented here)

These are binding for NX02-NX06:

- **No global cross-client blob dedup in v0.** Store instances are per owner.
- **Trusted owner scope is mandatory.** The owner is an opaque cryptographic owner session created
  per logical MCP session (constructor/closure), **not** taken from caller args and **not** a shared
  host-bridge constant.
- **No invented memory grant.** MCP has no memory grant by default; grant/policy applies only if an
  explicit auth adapter exists.
- **Offline historical view is separate from live cache validation.** It must not call the browser
  per page. Historical data never authorises an action.
- **Unknown freshness = cache miss.** Never trust a caller-supplied hash.
- **Cursor is bounded and is not authority.**
- **Exact origin allowlist only** - no suffix wildcard.
- **No query sort or fragment drop for dedup** unless semantics are proven.
- **GET/HEAD can still mutate**: never claim a side-effect-free crawl.
- **Explicit seeds + agent-owned tab + redirect guard before each hop.** No `HEAD` preflight: that
  introduces a TOCTOU race.
- **Whole-JSON budget** covers metadata, cursor and `untrusted` too; must be UTF-16 safe and satisfy
  `usedChars == serialize(payload).length`.
- **Public schema reuses existing grouped tools** after contract review; real stdio acceptance is
  required so the feature is actually usable.
- **Only reuse actual existing public exports.** Private helpers are not importable.

### 2.2 Verified public-export reality (checked in this worktree)

| Claimed source | Actual export surface | Consequence |
|---|---|---|
| `memory/src/capture.mjs` | `CaptureError`, `createCaptureSession` only (L79, L522) | No other helper may be imported. |
| `mcp/src/perf-insights-controller.js` | `runPerfInsights` only (L94) | `safeUrl`, `safeText`, `redactTokens`, `serialize`, `codeOf` are **private** and must not be imported. |

Therefore the new MCP observation primitives live in a **new pure module**
`mcp/src/obs-primitives.mjs` with **no coupling to `memory/**`**, re-implementing whatever
redaction/budget helpers are actually needed rather than reaching into private internals.

## 3. Six group tracks

Provisional track names, not `agents/tasks.json` ids.

### G1 - Trusted tab ownership, borrow/return

**Correction to earlier wording in this plan and in the backlog:** leases are **partially enforced**,
not merely advisory. `lib/tools.js:37` runs
`await leases.ensureLoaded?.(); leases.assertAccess(id, N(args))` inside `requireTab`, so lease
enforcement is real for **every `requireTab` tool**. `direct tabs_close` is already `requireTab`-
protected and needs no rebuild. The gap is **non-uniform dispatch coverage**, not a missing mechanism.

Two candidate bypasses were identified by review but are **UNREPRODUCED**; neither is a confirmed
vulnerability and neither may be described as one:

1. `cleanup_duplicates` / `clean_tabs` reportedly queries all tabs and removes without an owner filter.
2. `release` at `lib/tools.js:37` calls `cdp.detachAll()` across **all** sessions (verified present:
   `detachAll()` iterates `this.sessions.keys()`), then `store.clear()` and `leases.releaseClient(...)`.

Both stay **candidate findings** until a real dispatcher fixture fails.

**Root-locked policy for the fix:**
- Deny **all** foreign leased read/write by default. No policy relaxation.
- `cleanup` / `release` must affect **only the calling owner's** tabs and must preserve foreign and
  unleased user tabs.
- Minimal scope: `lib/leases.js`, `lib/tools.js`, `lib/dispatch.js`, `background.js` **only as
  reproduction justifies**. No blanket refactor.

**Persistence:** leases persist to `chrome.storage.session` (`lib/leases.js` L3
`_persist`/`ensureLoaded`/`hydrate`). A service-worker restart must **rehydrate and validate** that the
tab still exists and the owner is still current. There is **no RAM-only lease claim**, and **no
automatic steal**.

**In-flight CDP cannot be cancelled.** Do not blindly free or reassign a lease on `client.gone` or TTL
expiry while an operation is in flight. Fence **before new dispatch**, and mark any already-issued
side effect as **unknown** rather than assuming it did not happen.

Separate the two concerns:

- **G1a lease boundary audit + reservation enforcement** (no moving): tests first, then a minimal fix
  only if the fixture fails.
- **G1b real borrow/move** (moves the user's tab): separate ADR, confirmation **once**, owner
  generation, user-move check. If the original window is gone, fall back and **leave the existing
  tab**; never silently recreate. **No moves in the first wave.**

### G2 - Typed DOM controls + document-identity ref invalidation

Two separate seams.

**NX01b document identity** (proposed; `lib/cdp.js` + `lib/refs.js` + `lib/ax.js` + snapshot-cache
tests). Per-frame identity is the tuple `{loaderId, session | known root-target sentinel, epoch,
attachEpoch}`.

- **No ref format break.**
- A missing root-CDP flat `sessionId` is **not** automatically "unknown"; it has a known sentinel.
- A **known loader change must invalidate legacy epoch refs.**
- **Unknown identity = live-cache miss.**
- Same-document navigation may **preserve** correct refs.
- Identity-source changes **cost bytes** (`lib/` delta), so they are **not** test-only or net-zero.

**NX04 typed controls** (advisory-only; `lib/snapshot.js` + `lib/tools/inspect.js`). Bounded in **one**
AX/evaluate pass. Select/combobox report expanded/selected/`optionsCount` and visible option names.
**No synthetic clickable IDs** and **no N×`getBoxModel`** fan-out.

Raw CDP `evaluate` remains a **trusted open-world escape**, policy-gated. Do not claim "all URLs
blocked".

**No claim** that a ref is stable across navigation.

### G3 - MCP owner-scoped read-only cache
Owner-scoped, read-only, RAM-only by default. Freshness requires authoritative current
document/DOM generation, options and extractor version; unknown means miss.

### G4 - Observation artifact, cursor, offline historical view
Opaque, immutable capture ID with nonce/sequence/trusted generation, distinct from the private blob
hash. Repeated capture does not overwrite an older `observedAt`; sequence/nonce stay unique even if
clock values are equal. Offline view performs **0 browser calls** and reports `historical:true`,
`currentState:unknown`, `untrusted:true`, `liveActionRefs:[]`. Revocation and TTL are re-checked on
every read, and cross-owner handles are indistinguishable from unknown ones.

### G5 - Citation, then bounded opt-in crawl
Citation first, from already-captured pages, as an independent slice. Claims express **observed span
support**, not answer truth.

Crawl is separate and **autonomous crawl was `PLANNED_NOT_READY`** until the browser redirect guard,
lease and live proof existed. That was a deferral, not a permanent omission. As of 2026-11-11 the
packaged paired run at `30c3cf1` is a scoped **PASS** (Document-origin allowlist, bounded crawl);
the `PLANNED_NOT_READY` wording above is dated history.

Two annotation facts are fixed now:

- `crawl` MUST carry `readOnlyHint: false` - browser navigation mutates state even with no form
  submit.
- `observe_revoke` mutates host RAM: `readOnlyHint: false`, but `idempotent: true`, and its scope is
  only the caller's own store. No confirmation cache is involved.

Capture must use **strictly allowlisted read-only extractors**, never a generic write `evaluate`.

### G6 - Resource-type interception + explicit `file://` policy
Real `Fetch`-based `resourceType` policy, not file-extension patterns. Redirect/navigation guards.
`file://` policy is explicit, not incidental. Coexistence with existing URL-pattern blocking needs a
measurement + ADR.

## 4. Phases

### NX00 - Preconditions, ADR, budget, fixtures
- Stand up the phase budget allocation against the **501 B** usable total headroom.
- ADRs required before any dependent code: ownership/borrow (G1b), resource-type coexistence (G6).
- Fixtures for every slice; business-RED tests defined before code.
- **Exit:** approved budget + ADRs + fixture inventory. No product bytes.

### NX01 - Authoritative document/context + lease coverage foundation

**NX01a - lease boundary tests first (extension, smallest slice)**
- New `test/unit/lease-boundaries.test.mjs`; touch `test/harness.mjs` **only if necessary**.
- Must use the **actual registered dispatcher fixture**, not a standalone helper.
- Fixture: **2 clients, 2 tabs**, lease held by A, non-owner B attempts read/write.
- **Acceptance must directly assert behaviour**, not merely that `requireTab`/`assertAccess` exists:
  - `cleanup_duplicates` called as client A **closes only A-owned tabs**, and **keeps both**
    **B-leased tabs and unleased user tabs**.
  - `release` called as client A **detaches only A's sessions**; **B's sessions stay untouched**.
- Root-locked policy: **deny all foreign leased read/write by default**, no policy relaxation.
- These two candidate bypasses remain **UNREPRODUCED** until this fixture actually fails. No fix and
  no vulnerability claim before then.
- Minimal fix scope if it fails: `lib/leases.js`, `lib/tools.js`, `lib/dispatch.js`, `background.js` -
  only as the reproduction justifies.

**NX01b - document identity seam (proposed)**
- `lib/cdp.js` + `lib/refs.js` + `lib/ax.js` + snapshot-cache tests.
- Per-frame identity tuple `{loaderId, session | known root-target sentinel, epoch, attachEpoch}`.
- No ref format break; a missing root-CDP flat `sessionId` is **not** automatically unknown.
- Known loader change **must** invalidate legacy epoch refs. Unknown identity = live-cache miss.
  Same-document navigation may preserve correct refs.
- Identity source changes **cost bytes**; they are not test-only or net-zero.

**Restart safety:** explicitly rehydrate from `chrome.storage.session`, validate lease ownership and
tab existence, fence before new dispatch, and never automatically steal.

- **Depends on:** NX00. **Blocks:** live capture/cache/wiring in NX02-NX03, and the
  **autonomous-crawl portion** of NX06. The **citation** portion of NX06 is independent and ready
  earlier.

### NX02 - MCP RAM observation store + opaque cursor + offline view

Split into three implementable tasks (MCP design confirmed final, no other unresolved
architecture decisions). Sources: Deep MCP designer `08d0e4a8-8eae-4feb-a804-744076bed713`.

**NX02a - owner + contract (proposed action shapes, not wire)**
- `mcp/src/obs-contract.mjs` + `mcp/src/obs-owner.mjs`.
- Owner is minted with `crypto.randomUUID()` **inside a service closure per logical MCP session**.
- `args.owner` and `args.ownerSession` are **rejected** if supplied by a caller.
- Action shapes are proposed only; nothing goes on the wire until contract approval.
- Tests: `mcp/test/obs-owner.test.mjs`.

**NX02b - store + cursor**

`mcp/src/observation-store.mjs` + `mcp/src/observation-cursor.mjs` (MCP-owned).

Within one owner: **two immutable obs IDs per private blob**; sequence/nonce stay unique **even when
`observedAt` clock values are equal**. A repeated capture **must not overwrite** earlier capture
metadata. Blobs dedup **owner-scope only**, never globally. The private content digest is **not** a
public handle.

**Locked quotas** (initial conservative defaults, **not** measured performance):

| Quota | Default |
|---|---|
| Observations per owner | **64** |
| Blobs per owner | **64** |
| Total retained serialized UTF-8 payload | **2 MiB** |
| Per entry | **256 KiB** |
| TTL | **5 min default**, **15 min max** |

Counts and metadata quotas include the **actual retained JSON**, and must **not** be described as a JS
heap cap. Eviction order: LRU-expired first, then oldest **unreferenced** blob, respecting immutable-obs
refcounts. If a single entry cannot fit, fail with **`E_OBS_QUOTA`**.

Revocation registry is **bounded: <= 64** entries, retained only until the artifact TTL expires and
then treated as unknown. **No unbounded tombstones.**

**Cursor contract** (locked):

- Versioned **base64url** payload + **HMAC-SHA256** with a per-owner secret minted via Node `crypto`.
- Encoded token **<= 4096 B**, opaque.
- Verify MAC + exact keys + bounds **before** lookup.
- An unsigned digest must **never** be described as tamper-evident.
- The owner context is a **sealed closure**, not args. HMAC is **not** authorization: owner/TTL/revoke
  are still checked.
- Payload binds `obsId + offset + version` (plus bound view version / options digest if needed). No
  URL, secrets or `clientId` in plaintext unless genuinely necessary.
- Cursor output honours the per-read `maxChars`, so it may vary; `offset` is the **UTF-16** resume point.

Tests: `mcp/test/obs-store.test.mjs`, `mcp/test/obs-cursor.test.mjs`, plus cursor coverage for **MAC
tamper**, **replay across owner**,
**maxChars bounds**, **escaped Unicode/surrogates**, **terminal EOF**, and **quota**.

**NX02c - offline historical view**

`mcp/src/observation-view.mjs`.

After a tab closes or navigates, the view performs **0 browser calls** and reports `historical:true`,
`currentState:unknown`, `untrusted:true`, `liveActionRefs:[]`. Per-read auth, revocation and TTL are
checked every time.

**Public output budget:** `maxChars` default **8192**, range **1024..32768**, measured over the **full
JSON** including metadata, cursor and `untrusted`. Must be UTF-16 safe with
`usedChars == serialize(payload).length`. If fixed metadata plus one code point cannot fit →
`E_OUTPUT_TOO_SMALL`. Terminal EOF with empty `complete` content is allowed; any other state must
report `progress`.

Tests: `mcp/test/obs-historical.test.mjs`, including terminal-EOF and quota cases.

**Independence and readiness.** NX02a/02b/02c are **pure** owner/store/view modules and can be
implemented and tested **independently of NX01**, using a working injected trusted context. Only
**live capture**, **cache eligibility** and **public wiring** wait for authoritative document
identity. Do not block the pure slice on the NX01 contract.

| Task | Readiness | Blocker |
|---|---|---|
| NX02a owner+contract | **READY** after coordinator plan review | none (injected trusted context) |
| NX02b store+cursor | **READY** after NX02a | none |
| NX02c offline view | **READY** after NX02b | none |
| live capture / cache / wiring | BLOCKED | authoritative document identity (NX01) |

**Error contract (root chose UNIFY to avoid an existence oracle).** Retained **and** unexpired only
constitutes "historical". Expired, revoked, evicted, foreign and unknown reads **all** return the
**same public static `E_OBS_UNAVAILABLE`**. The earlier own-`E_OBS_REVOKED` exception is **DROPPED**.

Internal owner-scoped miss metrics may reason about the cause, but **no payload leaks** and no
distinguishing error reaches the caller.

**Citation boundary:** no new citation may be produced from an expired or revoked source, and no
partial text may be emitted. Already-emitted text **cannot be recalled**; do not claim the client's
logs were purged.

### NX03 - Fresh-input deterministic cache + miss metrics
- Files: `mcp/src/extraction-cache.mjs`; tests `mcp/test/extraction-cache.test.mjs` +
  `mcp/test/cache-eligibility.test.mjs` (**MCP-owned**, not `test/unit`).
- Cache keyed on authoritative fresh inputs only; **read-only for cache writes** in the sense that it
  must not become a persistence or ingest path.
- Miss taxonomy + metrics. Unknown freshness = miss.
- **Blocked on** authoritative document identity (NX01b) for live eligibility.

### NX04 - Native/ARIA select+combobox bounded observation (advisory only)
- Files: `lib/snapshot.js`, `lib/tools/inspect.js`.
- Bounded in **one** AX/evaluate pass. Report expanded/selected/`optionsCount` plus visible option
  names.
- **No synthetic clickable IDs.** **No N×`getBoxModel`** fan-out (known 2.4 s anti-pattern).
- Raw CDP `evaluate` stays a **trusted open-world escape**, policy-gated. No "all URLs blocked" claim.
- Refs are **invalidated** on document identity change; no stability-across-navigation claim.
- **Depends on:** NX01b identity for invalidation. Independent of MCP cache.

### NX05 - Real resource-type policy + redirect/navigation guards
- **Current status 2026-11-11: IMPLEMENTED, READY and scoped paired PASS.** Source `d7dc621` flips
  `ACTION_SPECS.crawl.ready` to `true` after the paired guard acceptance; metadata/counts `30c3cf1`.
  The root packaged run returned overall **PASS** (`statusReasons: []`), all seven guard cases green,
  public crawl `ok:true complete` with one retained page, and cleanup closed. Full evidence lives in
  [PROJECT-STATUS.md](PROJECT-STATUS.md). Scope is a Document-origin allowlist with bounded crawl; it
  is not a full network sandbox, not a service-worker-restart guarantee, and not signed or published.
  Remote CI for the runtime head is **observed SUCCESS** (run 42918645369, byte-identical artifact);
  the canonical status line is in [PROJECT-STATUS.md](PROJECT-STATUS.md), and the `087e542` run
  42834745812 stays its own dated record.
- **Status 2026-11-10 (dated history):** coexistence ADR committed before code (`ac111bd`); arbiter source committed
  as `63cc7c942a68118701d5d5ed361fcd0b3858996a`. Root-measured: focused suite **95/95** in
  3229.2718 ms; extension bytes 193881 / 385437 B against the **then-enforced** 194560 / 409600 B
  strict cap, usable 678 / 24162 B (that cap is dated history; the enforced cap is now 240/480 KiB);
  public API snapshot gained exactly the `fetchArbiter` export. One
  live run in isolated Chrome 156 (top-level direct CDP) denied redirect, JS and meta navigation with 0
  destination requests each, `Fetch.enable` 1 / disable 1, empty `pausefailures`. That is not
  extension pairing, not OOPIF and **not crawl**; at that date public crawl stayed `NOT_READY` until the
  child-issuing transport guard, lease change and cleanup were proven - they since were, at `30c3cf1`.
- **Candidate 2026-11-10 (dated history, superseded by the PASS above):** guarded crawl source is
  committed at `319cee1`, budget constants at
  `48424b0` (legacy 190 → 200 KiB, total unchanged), counts at `087e542`; every new crawl path is
  behind a guard and `crawl.ready` stays `false`. See the candidate checkpoint in
  [PROJECT-STATUS.md](PROJECT-STATUS.md) for gate/suite/size evidence. That evidence is offline plus
  root-reviewed source, not a crawl PASS. `087e542` is pushed and draft
  [PR 82](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/82) is open against
  `feat/browser-next-delivery-20261108` (stacked on PR 81); remote CI run
  [42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812)
  completed **SUCCESS** on that head and reproduced the local ZIP byte-for-byte (same SHA-256, same tree,
  1296 tests, 97 tools) — a CI/packaging PASS, never a crawl PASS. The paired P1–P7 attempt returned
  INCONCLUSIVE (`extension_not_paired` / `cleanup_unconfirmed`, no case executed), so the guard is
  unproven rather than failed. The second independent `mcp/live-install.mjs` exit 1 was a worker
  discovery step that **did not establish identity** even though `Target.getTargets` does list the
  extension's own service worker — **not** a confirmed product startup failure, and no claim that all
  worker startup succeeded. The later `020` diagnostic located the actual first-worker error:
  `Runtime.evaluate` `ReferenceError: chrome is not defined` in a transient context (target present), and
  the raw-CDP identity-envelope helper also needs `result.value`; fix under review, no new live case yet.
- **Release acceptance at `b2ec5b2`:** clean build, `dirty: false`; ZIP 144 files / 640182 B, SHA-256
  `4dedf16c…a9e38c`; manifest `testCount` 1232, `toolCount` 97. The root installed this ZIP with the
  final harness and every check returned true, with cleanup exit 0. The `b2ec5b2` commit is graph +
  docs; the release-accepted code bytes are unchanged from `63cc7c9`.
- **Scope: image / media / FONT only.** `Stylesheet` optimization is **deferred to its own ADR**.
  Document / Script / XHR are **not** optimization block scope.
- **Navigation guard is separated** from resource blocking, and **DENY comes first**.
- `lib/cdp.js` `handleFetchPaused` is already the **HAR/mock owner**; there must be **no second**
  `Fetch.enable` controller (verified: exactly one `Fetch.enable` site).
- Shared arbiter: strict-HAR no-live behaviour preserved; mock/resource precedence **explicit and
  tested**.
- Reset **disables only when all owners have released**; a foreign owner's hook is never disabled.
- **`file://` guard** applies on structured `navigate` / `tabs_open` plus the raw `Page.navigate`
  structured-intent path. It **cannot** contain arbitrary `evaluate`.
- Crawl requires a **browser-level redirect/requestPaused/js/meta guard before each hop**, with live
  proof. Never a `HEAD` preflight (TOCTOU).
- Coexistence ADR + measurement before code.
- **Depends on:** NX00 ADR + measurement. Pairs with crawl guards in NX06.

### NX06 - Citations, then multi-page crawl
- Citation slice first (independent), from already-captured pages; claims express **observed span
  support**, not answer truth.
- Then crawl: explicit seeds, path limits, agent-owned tab, no forms/actions, no new-host fetch,
  redirect guard before each hop, no side-effect-free claim (`readOnlyHint:false`).
- **Depends on:** NX01a ownership + NX05 redirect guard. Crawl must not ship before both.
- **Status 2026-11-11:** both dependencies are in place and the packaged paired run at `30c3cf1`
  passed with one retained page. The earlier `PLANNED_NOT_READY` marker is **dated history**.

### NX07 - Integration, eval, live, release
- Integration across tracks, evaluation, owned-Chrome live pass, release packaging.
- **CI wiring is part of NX07**: `mcp/test/*.test.mjs` must be wired into CI. The current CI runs root
  core tests only, which does **not** prove future MCP tests ever run. Wiring is in place (`21acb91`)
  and runner **availability** is resolved: org group `3` (`gpu-windows`) includes this repository and
  `drawsi-gpu-01` is online on `[self-hosted, Windows, X64, chrome]`; group `5` (`ocChrome`) is
  allowed but offline. There is no registration/backend blocker. A run for this source still needs an
  actual PR, so no remote run is recorded yet; an ancestor PR (79) green CI is not evidence here.
- **Depends on:** all prior.

## 5. Ownership map

Roles are repo roles; concrete agent ids only where the coordinator named them.

| Area | Owner role | Files (provisional) |
|---|---|---|
| Plan + handoff docs | Balanced writer (this agent) | `docs/PLAN-BROWSER-NEXT.md`, `docs/HANDOFF-BROWSER-NEXT.md` |
| MCP cache/cursor/citation/crawl design | Deep MCP designer `08d0e4a8-8eae-4feb-a804-744076bed713` | ADR + design notes |
| Extension lease/forms/network design | Deep extension designer `efa3b001-aa42-45b5-99e8-0402eb3e1b4e` | ADR + design notes |
| Independent review | Reviewer `497e7053-3c49-49ce-9e5f-16188db95274` | review report |
| Gate / verification / coordination | root coordinator | — |

Exact file owners once implementation starts:

| Slice | Files | Side |
|---|---|---|
| NX01a | `test/unit/lease-boundaries.test.mjs` (+ `test/harness.mjs` only if necessary); `lib/leases.js`, `lib/tools.js`, `lib/dispatch.js`, `background.js` only as repro justifies | extension |
| NX01b | `lib/cdp.js`, `lib/refs.js`, `lib/ax.js`, snapshot-cache tests | extension |
| NX02 | `mcp/src/obs-contract.mjs`, `obs-owner.mjs`, `obs-primitives.mjs`, `observation-store.mjs`, `observation-cursor.mjs`, `observation-view.mjs` + `mcp/test/obs-*.test.mjs` | **MCP** |
| NX03 | `mcp/src/extraction-cache.mjs` + `mcp/test/extraction-cache.test.mjs`, `mcp/test/cache-eligibility.test.mjs` | **MCP** |
| NX04 | `lib/snapshot.js`, `lib/tools/inspect.js` | extension |
| NX05 | `lib/cdp.js` (arbiter), navigation/scheme guard paths | extension |
| NX06 | `mcp/src/citation.mjs`, `mcp/src/crawl-controller.mjs` + `mcp/test/citation.test.mjs`, `mcp/test/crawl-controller.test.mjs`, `mcp/test/crawl-guard.test.mjs` | **MCP** |

**All MCP unit tests live under `mcp/test/`, never `test/unit/`.** The exact test map:

```
mcp/test/obs-owner.test.mjs
mcp/test/obs-contract.test.mjs
mcp/test/obs-primitives.test.mjs
mcp/test/obs-store.test.mjs
mcp/test/obs-cursor.test.mjs
mcp/test/obs-historical.test.mjs
mcp/test/citation.test.mjs
mcp/test/crawl-controller.test.mjs
mcp/test/crawl-guard.test.mjs
mcp/test/extraction-cache.test.mjs
mcp/test/cache-eligibility.test.mjs
test/integration/observation-mcp.test.mjs   <- real stdio, public surface
```

Cursor/citation/crawl are **MCP-owned**, not extension-architect files. Filenames are proposals until
a task is assigned, but each has an owner, scope and command.

The MCP pure slice and the extension business-repro slice can run in **parallel worktrees**, provided
they never edit the same runtime file. Any file outside a slice's boundary needs an explicit reason in
the PR and coordinator notice.

## 6. Acceptance and rollback per track

Business-RED first. A test that only fails because a module is missing is **not** acceptance proof.

| Track | Acceptance shape | Rollback |
|---|---|---|
| G1a lease | `cleanup_duplicates` as A closes only A-owned tabs, keeps B-leased **and** unleased user tabs; `release` as A detaches only A sessions, B untouched; asserted directly, not via `assertAccess` existence | revert slice |
| G1b borrow | confirmed move returns to original index; closed-window fallback; timeout never moves; restart rehydrates and never steals | revert; no state migration |
| G2 controls | select/combobox observed bounded; ref invalid after navigation; no stability claim | revert |
| G3 cache | same fresh inputs hit; changed content miss; unknown version miss; cross-owner miss | revert; RAM only |
| G4 store/cursor | opaque id immutable; repeat capture keeps older `observedAt`; sequence/nonce unique at equal clock; offline view 0 browser calls; `liveActionRefs:[]`; foreign == unknown error; MAC tamper/replay rejected; quota enforced | revert |
| G5 citation | observed span cited; no answer-truth claim; budget exact | revert |
| G5 crawl | seeds/path limits honoured; redirect guard pre-hop; no form/action; `readOnlyHint:false` | revert; opt-in only |
| G6 resource policy | image/media/**font** blocked by type incl. extension-less URLs; `stylesheet` optimization **deferred/not in scope**; navigation guard separate with DENY first; reset restores; foreign owner hook never disabled; coexistence with URL block measured | revert; per-tab only |

## 7. Verification protocol

- `node --check` on changed files; then focused unit; then core; then memory; then MCP suite; then
  gate; then API check; then bundle/runtime registry.
- **Counts are never summed across scopes.** Core, memory, focused and MCP suites are separate.
- Independent review of the diff, then owned-Chrome live only for browser-touching behaviour.
- Every output stays byte/quota bounded; a large host must not be treated as unlimited.
- Exact budgets: `usedChars == serialize(payload).length`, UTF-16 safe, metadata/cursor included.

## 8. Implementation contracts by owner

These are the remaining per-slice contracts, each with a named owner. They are **not** open
architecture questions: the designs are final, and these are implementation details to settle inside
the owning slice.

| Contract | Owner | Landed in |
|---|---|---|
| Observation identity fields and generation source (per-frame `{loaderId, session sentinel, epoch, attachEpoch}`; invalidation rules; unknown = cache miss) | extension designer `efa3b001` | NX01b |
| **Live cache eligibility service** - separate from `observe_read`, keyed on authoritative epoch/DOM generation | extension designer `efa3b001` | NX01b -> NX03 |
| Redirect-guard enforcement point and its dependency on the Fetch arbiter (pre-hop, no `HEAD`) | extension designer `efa3b001` | NX05 -> NX06 crawl |
| Borrow/return restoration contract and failure modes (confirmation once, owner generation, user-move check, closed-window fallback) | extension designer `efa3b001` | G1b (separate ADR) |
| **Citation span schema** | **MCP-owned**, settled in a later contract slice | NX06 citation |
| Extension-side wiring for the proposed actions + real stdio acceptance | MCP/extension integration owners | NX07 |

Cursor encoding and bounds are **already locked** (versioned base64url + HMAC-SHA256 per-owner secret,
<= 4096 B, MAC/keys/bounds verified before lookup) and are therefore **not** an open item.

Provisional public surface (confirmed as *not* current names, pending contract approval + wiring +
real stdio usability): `chrome_page` actions `observe`, `observe_read`, `observe_revoke`, `crawl`.
`observe_read` is **historical only**; live cache eligibility is a separate service. These are API
seam proposals, not runtime claims.

**Budget reality:** all heavy host code will have **0 `lib/` delta** in the three MCP tasks. The full
phase will still need extension changes and therefore a budget + gate decision at NX05/NX07.

The public action names above remain **proposals and are not wired**; the internal owner contracts are
locked per slice. See §8 for the owner-by-owner contract map.

## 9. Progress checkpoint (verified 2026-11-06)

Status: **IN_PROGRESS.** NX02a is internally verified; the public runtime is **not wired**, no new
extension handler exists, and NX01 is **not** complete. Everything below is root-verified or
independently reviewed, all commits are **local-only and not pushed or merged**, and this section adds
no new feature contract.

The design review PASS recorded in the status block is a **document** review. It is separate from, and
does not substitute for, the **source** reviews listed here.

### 9.1 Verified commits and evidence

| Slice | Commit | Content | Independent evidence |
|---|---|---|---|
| Plan | `c93f02ffca82609d7b46aafeac4f7fec5ee58cd3` | this planning pair | — |
| NX02a owner/contract | `ad4ace465f3f478e79cb0fcb7334a50c9e5095b0` | 6 files, private pure modules | 55 focused tests; reviewer PASS |
| Graph follow-up | `f36c8a7` | graph refresh, `built_at_source ad4ace4` | 4010 nodes / 10609 edges / 144 communities |
| NX01a lease boundaries | `6d22916` | 4 files, separate branch `test/browser-lease-boundaries-20261106` | focused 51/51; core 1137; gate 13/13; reviewer PASS after 4 cycles |

Repositories are the **same repository**. Observation-owner (MCP) and lease-boundaries (extension) are
**separate worktrees/branches** within it, and their source slices are **not integrated together yet**.

Root re-ran after the fixture-hygiene correction: **MCP 79/79**, **core 1121** via **gate 13/13**,
**memory 434/434 with zero skip**. These scopes **overlap and must not be summed**.

The v2.42 artifact remains the old verified `e3f7f13d…` / **603973 B**. It is **not** a package of any
NX feature branch; no NX slice has been released or packaged.

### 9.2 NX01a scope that passed

Independently reviewed PASS (4 review cycles), source `6d22916`:

- caller-owned `cleanup` / `release` protection
- record + TTL re-checked **before** a new remove
- truthful callback outcome
- popup administrative release is **trusted local-only**

Measured size on that source: legacy **189902 / 190464 B**, total **378769 / 378880 B** (strict `<`).
Mathematical gaps are 562/111 B; **usable** additional bytes are **561 / 110 B**. No cap was changed.

Limitations held honestly:

- in-flight `detach` / `remove` **cannot be cancelled**
- there is **no live Chrome evidence** in this slice

Graph update for NX01a is now **verified**: root measured **3963 nodes / 10561 edges / 139 communities**
with `built_at_source 6d22916`. The NX01a source hashes are unchanged and that refresh is a **graph-only
commit `d1e864f`**.

**NX01b (authoritative document identity) has not started implementation.** NX01 as a whole is therefore
**not** complete, and private unit acceptance is not shipped-runtime evidence. `efa` is now on **DESIGN
ONLY** for authoritative document identity plus a **measured budget allocation** against the usable
**110 B** total headroom, with **no caps raised**.

### 9.3 Active and blocked work

- **NX02b** is assigned to MCP08 in worktree `browser-observation-store-20261106`, branch
  `feat/browser-observation-store-20261106`, base `ad4ace4`, exactly 4 new files. It is now
  **candidate implemented with 102 focused tests green**, but **root and the independent reviewer both
  returned NO PASS**. Correction work is active with MCP08. See §9.3.1.
- NX02b remains a **pure** slice, independent of NX01.
- **Live capture, cache eligibility and public observation wiring remain blocked on authoritative
  NX01 identity.** **Autonomous crawl additionally** needs the browser-side redirect guard. The redirect
  guard is **not** a dependency of pure observation wiring or citation.
- Read-only extractors and crawl were planned; **crawl was `NOT_READY` at that checkpoint** and is now
  covered by the scoped packaged PASS recorded in [PROJECT-STATUS.md](PROJECT-STATUS.md).
- Desktop, full vision and approval-cache exclusions are **unchanged**.

#### 9.3.1 NX02b review blockers (open, not fixed here)

Four confirmed blockers, each of which must be closed before NX02b can pass:

1. **Residual URL encoding beyond the 3-decode bound is accepted.** Content that still carries deeper
   encoding is not rejected, so the validator's bound is not actually enforced as a rejection rule.
2. **Eviction is not true LRU.** The private ordering must reflect real least-recent use.
3. **Put admission has no tomb cap.** Tombstone growth on the put path is unbounded.
4. **An expired payload is not purged on access.** Expiry currently gates the read but does not remove
   the retained blob.

Defensive follow-up items (**no live exploit claim** is made for any of them):

- **store trusted-owner exceptions** - the store should not rely on an implicitly trusted owner path
  without an explicit exception boundary
- **clock validation** - reject an invalid, out-of-range or throwing injected clock before it drives
  expiry

Three locks that must hold while these are fixed:

- **Expiry purge needs no tomb.** Purging an expired entry is not a revocation and must not create a
  tombstone.
- **Put admission, purge and eviction simulate first, then commit atomically.** A failed put leaves
  stats and state unchanged.
- **LRU private ordering must not renew TTL** and must not mutate immutable capture metadata.

No NX02b feature is done and no public runtime is available.

### 9.4 NX02b internal contract clarifications (root-locked, no new features)

These refine the internal contract for the active NX02b slice. They add no capability and do not
invent a public API. Signatures below refer to modules that already exist in NX02a.

**Trust and identity**
- The store receives a **trusted injected `ownerService`**; it never mints or accepts caller owner
  material.
- The capability is **closure-only** and **separate from the observation id**.
- **Current auth is checked on every data operation**, not just at issuance.

**Put shape**
- Strict keys: `{extractor, mode?, url?, title?, tabId?, text}`. Anything else is rejected.
- Opaque observation id is `o1.` + a 22-character suffix = **25 characters total**.

**Get shape**
- Returns a **full frozen clone**. No action refs, no private ids.
- Nonce uniqueness holds **even when clock values are equal**.

**Text handling - actual existing signature**
- `redactText(value, maximum)` is the real signature in `obs-primitives.mjs`; it takes a **numeric**
  `maximum`.
- Use numeric `Infinity` **only after** the raw byte input is already bounded.
- There is **no** `{max: ...}` object form and **no** silent 8192 truncation in that path.
- **Malformed UTF-16 input is rejected before** UTF-8 content hashing.

**Retained shapes**
- entry `{id, ts, ext, mode, origin, url, title, tabId, chars, bytes, blobId, exp}`
- blob `{id, text, bytes}`
- tomb `{id, exp}`
- `title` and `tabId` **must be accounted** in cost.

**Cost accounting**
- Per logical entry the max cost is **shell JSON bytes + full blob JSON bytes, even when deduplicated**.
- Total counts **unique blobs + all metadata + tombs**.
- This is **not** a JS heap guarantee.

**Quota and eviction**
- Capacities: **64 / 64 / 2 MiB / 256 KiB**; TTL default **5 min**, `1 ms .. 15 min`, hard limits
  **inclusive**.
- A single intrinsic oversize **fails atomically** before purge, stats or eviction.
- Plan LRUs first, then commit **only if it fits**.
- Count pressure **may evict**; it does **not** automatically fail the 65th put.

**Revocation and reads**
- Revoked and unknown reads return the **static unavailable** error.
- Revoking a **valid unknown id** is idempotent and reports `0`.

**URL validation is separate from display redaction**
- A dedicated validator, **not** `redactText`/display `redactUrl`.
- **Never** use `redactUrl(raw) === raw` as an eligibility or identity test.
- Preserve benign exact URL, query order and fragment; derive origin separately.
- Reject known secret patterns, malformed input, and residual deep encoding **after the 3-decode
  bound**.
- No comprehensive-scrub claim is made.

**Cursor codec**
- Canonical exact JSON `{v, o, f}`; canonical **b64url with no padding**, no extra or duplicate keys.
- Domain-separated HMAC; **MAC is verified before** fatal UTF-8/JSON/lookup.
- **4096 B** maximum.
- Export surface is **only** `createCursorCodec`; keygen is local to the store, with **no getter and no
  test hooks**.
- A **new store key rejects old cursors**.
- Full text is available through an internal get; **page fitting is NX02c, later**.

### 9.5 Known dependency review (inherited, not introduced here)

Audit of the **pinned** MCP `package.json` / lock, untouched by `npm ci --ignore-scripts`:

- `body-parser` - **GHSA-27r3-jxmh-p828**
- `zod` - **GHSA-mrhx-c7xc-m3w5** (high)

This is recorded as an **inherited unresolved DEPENDENCY REVIEW backlog item**. It was **not**
introduced by NX02a, is **not** fixed here, and carries **no runtime-reachability or exploit claim**.
No automatic audit fix or version change is authorised in this phase. The memory package reported
**0** after hydration. Future remediation needs its own scoped compatibility/security task and does
not block an honest record of the pure-module PASS.

### 9.6 What this checkpoint does not claim

- NX02a internal PASS is **not** public runtime availability.
- No NX task is marked `done` here; `agents/tasks.json` and the registry are owned by root.
- No package, release or artifact exists for any NX slice.
- Source links in these documents are **checkout-only**.

### 9.7 NX01b budget ADR and integration state

NX01b has a dedicated cap ADR: [ADR-BROWSER-IDENTITY-BUDGET.md](ADR-BROWSER-IDENTITY-BUDGET.md). Its
status is now **ACCEPTED (provisional envelope; cap constants unchanged)** after independent design
review **PASS**; actual implementation measurement is still **PENDING**. It accepts a planning bound
for NX01b only: **+1024 B legacy to 191488 B (187 KiB)** and **+2048 B total to 380928 B (372 KiB)**.
The **live gate constants remain 190464 / 378880 B (186 / 370 KiB)**. The 64 KiB `.js` and 245 KiB
`.mjs` raw limits are unchanged.

Accepting the planning bound is **not** a cap change. The staged workflow in the ADR governs what
happens next: an isolated candidate may show an expected size RED under the old caps (every other gate
green), the real sorted gzip measurement decides, and **>= 191488 legacy or >= 380928 total means
stop/redesign** - never a bump. Any actual cap change is a separate chore PR touching only the
constants, and **no task is marked done while an expected size RED is outstanding**.

**Current candidate:** `efa` is active on **NX01b implementation** in worktree
`browser-document-identity-20261106`, branch `feat/browser-document-identity-20261106`, base
`9fc2a0d`. Earlier "not started" wording in §9.2 was accurate at its checkpoint timestamp; NX01b is now
an **active candidate**, which is not a done claim. Caps remain unchanged; the accepted bound is
planning only. No implementation bytes or counts are invented here.

**Historical integration measurement (earlier):** branch `1d5ee9b` combined **only NX01a + NX02a**,
gate **13/13**, core **1137**, MCP **79/79**, no NX02b. Kept as the earlier checkpoint, not the current
state.

**Latest root integration state:** branch **`6d5d51b`** now combines **NX01a + NX02a + NX02b**, with
root gate **13/13**, core **1137**, MCP **147/147**, and memory **434/434 zero skip** at **8124.5 ms**
(measured as 8124.5119 ms). The scopes overlap and are **not** summed across suites. This is a scope
record, **not** a done marker, and **no NX package exists**.

**NX02b status update:** product review is now **PASS** on the corrected test evidence; the earlier
**102-focused NO PASS** entry in §9.3.1 remains as the prior state. Source commit **`bdb3dac`**
(`bdb3dac364642fa7be6c530f04db7700c0d05b50`). Root verified an **EOF-only store trim**: old
`7242951a…` (18768 B) → new `19f85c63…` (18767 B), exactly the old content minus one trailing LF, with
product PASS retained. Corrected test file `fab1ea17…` is **32391 B**.

**NX02c status:** agent `08` has returned a **candidate with 24 new tests**, which is **not** root
reviewed and **not** PASS yet. No source hashes or counts are invented for it here.

### 9.8 Checkpoint - NX02c PASS, NX01b candidate correction, citation design

Appended current state. Earlier measurements in §9.2-§9.7 stay as historical record and are not
rewritten.

**NX02c (historical view) - product PASS.** Source commit **`625540a`**, final view **8431 B**,
SHA-256 `7fe5691713035f7e6f56079ad7adaa3e0d9a374e205b8fd594d3c1d55609696d`. Historical test **21442 B**,
SHA-256 `b800c21e3b288117e55bc00b96737cb64b2545e2a7c0371060ffa9570a3f5975`.

Root and reviewer `497e7053` both returned **product PASS** after genuine candidate paging regressions
were fixed: complete-first ordering and valid-codepoint boundary search in the **source** heuristic loop
and its boundary probes. **No tests were removed.** The suite keeps **33 meaningful historical tests**;
root ran **24 cases over 40 pages** and **60 boundary probes** green.

Integration source was cherry-picked as **`8d0ed87`**. The branch now holds **NX01a + NX02a + NX02b +
NX02c + ADR docs**. Root **FULL MCP 180/180 at 4740.8753 ms**, gate **13/13**, core **1137**, tools
**97** and permissions **6** unchanged. Source gzip is still **189902 / 378769 B** under the **old
186 / 370 caps unchanged**. Memory remains the **last prior measurement of 434/434 at 8124.5119 ms** -
not a fresh read after this integration; scopes overlap and are **not summed**.

No NX package exists. There is **no public `observe_*` wiring, no crawl wiring, and no live-browser
claim**. AST integration graph is **verified**: **4105 nodes / 10854 edges / 135 communities**, built at
commit `8d0ed87a1b4a0790c2d44800740350bfa2dd86b5`, AST-only with LLM source unchanged, committed
graph-only as **`9fcf880`** (7 files, normal hook PASS; root compared all 16 accepted source/test files
raw bytes against HEAD with **0 differences**, so no gate rerun was needed). Known gaps: SQL missing, 30
symbol-less nodes, and label drift 42/135 - recorded as limits, **not** an absence claim.

**NX01b candidate - correction ACTIVE, not PASS.** Candidate **`2576e1a1…`** received **NO PASS** from
independent review `210` despite **64 focused**, core **1147**, API **111/863** and gate 12 with a
size-only RED. Real blockers recorded:

- unknown child falls back to the root loader, producing a cache hit
- bootstrap has no callers
- same-document reuse is broken
- wrong `parentFrameId` vs `parentId`
- an absent loader retains the old known value
- child action stale-ref guard is unreachable without `current`
- first-child topology invalidation is missing
- stale alias/session state
- incomplete bootstrap race and session fence
- the new candidate tests did not exercise the advertised real-manager / registered-action behaviour

Root expanded the `efa`-owned file set to include the `tools.js` identity helper plus a new
`test/integration/document-identity.test.mjs`, in addition to the 8 candidate files. Leases and the
`tools` release path are preserved and **all public API stays frozen**. Last actual candidate size was
**191013 / 379876 B**, which fits the provisional **191488 / 380928 B** bound, but the **contract is
incomplete**: current caps are **unchanged**, there is **no budget chore** until a correct product and
a real measurement exist, and the source is **not integrated**. The inherited `frameOffset`/`targetId`
advisory scope bound remains advisory, with **no exploit or live claim**.

**Citation - DESIGN PASS at this checkpoint (implementation was not started then).** Reviewer `497e7053`
returned **design PASS** (notification `3dae1d52`). See §9.8.1: implementation is now **ACTIVE** with
`08` under the same contract. Earlier trimming/pagination proposals are **superseded**: the accepted
contract is **all spans fit or `E_OUTPUT_TOO_SMALL`**.

Bounded contract summary (design only - not runtime, not done):

- Two new internal files: `mcp/src/citation.mjs` and `mcp/test/citation.test.mjs`.
- `createCitationReader({ store })` returns a **frozen `{ cite }`**.
- Input exactly `{ obsId, spans: 1..8 of {start,end}, maxChars? }`; plain own keys, local id regex,
  validated **before** the single `get`.
- Malformed input → `E_OBS_BAD_ARGS`; valid-but-unavailable (expired, revoked, evicted, foreign,
  unknown) → **all static** `E_OBS_UNAVAILABLE`.
- Both span ends must be valid UTF-16 safe-integer boundaries; requested order, overlaps and duplicates
  are **preserved**.
- Quote is exactly `retainedText.slice(start,end)` - no DOM refs, no truth claim.
- Single `get` gives auth/TTL/revoke linearization; assembly is synchronous.
- **All** spans must fit the whole JSON, otherwise `E_OUTPUT_TOO_SMALL` with **no** `quote`,
  `citations` or `usedChars`. **No trimming, no pagination, no cursor.**
- Budgets read from frozen `getActionSpec('observe_read').input.maxChars`: 8192 / 1024 / 32768.
- Success has **exactly 12 keys**: `ok`, `obsId`, `historical`, `untrusted`, `currentState`,
  `liveActionRefs`, `urlObserved`, `originObserved`, `observedAt`, `extractor`, `citations`,
  `usedChars`.
- Each citation row: `index`, `start`, `end`, `quote`, `quoteChars`, frozen.
- `spans` is **mandatory** (the reviewer diagram's `spans?` is a typo); `mode`/`title`/`tabId` are
  **intentionally absent** from the 12 success keys.
- No action, no public schema, no new error, no dependencies, no `memory/**`, no content hash, no
  browser.

A missing-module RED is a **scaffold only**; meaningful candidate regressions must be classified
honestly. Review clarification is now **resolved**: `497e7053` **clarified the DESIGN PASS**
(`3dae1d52`) with no runtime claim attached.

### 9.8.1 Latest state (appended 2026-11-07)

Appended after the §9.8 checkpoint; earlier measurements above remain unchanged.

**Citation - implementation ACTIVE.** Agent `08` now **implements** citation in worktree
`browser-citation-20261106` at base `8d0ed87`. The **same DESIGN PASS contract** applies unchanged -
12-key success shape, all-spans-or-`E_OUTPUT_TOO_SMALL`, no trimming/pagination/cursor. **No runtime
claim** is made; nothing is integrated.

**NX01b correction - STOPPED on the size envelope.** The correction returned **STOPPED**: the worker
reported focused **71**, core **1154**, API **111/863**, and gate **12** with a size-only RED. These are
**worker-reported, not root-fresh-validated**. Source hashes reported: `cdp` `0ad5b5fb…`, `tools`
`e3f78703…`, new registered test `c667607c…`.

Measured size **legacy 191934 B** against the planning strict bound **191488 B** - **446 B above the
boundary, needing a 447 B reduction**. Total **380799 B** against **380928 B**, leaving **128 B** usable.

The **old caps remain unchanged**, there is **no integration, no done marker and no public/live claim**.
Root's independent reviewer `210` is running a **read-only recheck, ACTIVE**; the product is **not yet
PASS**. Do **not** change caps, the ADR, or the provisional bound, and do **not** describe all blockers
as closed before that independent review. Root must review the actual contract and measurement before
any ADR revisit; source is **frozen**.

Root's **new source inspection** adds one confirmed finding, flagged to the active `210` recheck:
**`SnapshotStore.set` drops the passed `frameDocs`** (the field is not stored) even though the `tools`
helper reads it. This is recorded alongside the earlier blockers and does **not** by itself close or
reopen any of them. The historical 10-blocker list above is preserved as-is.

**Graph phase-J warning - not a defect.** A worker compared a Git blob hash against a SHA-256 and
raised a missing-file warning. Root confirmed the file is present: actual **6292 B**, SHA-256
`43a24bf7cfc77191578c9c58d3b76732c2750f5f8f063e0c918ac66e829449de`, and the HEAD bytes are equal. The
missing-file claim must **not** be propagated.

### 9.8.2 Checkpoint - NX03 design accepted and implementation assigned (2026-11-07)

Compact current state. Earlier checkpoints above keep their historical status and are not rewritten.

**Planning/integration.** Root committed the ledger plus precision acceptance as planning **`2361df7`**,
cherry-picked into integration **`e0adb71`** - **docs only**, no source change. The earlier **218 MCP /
1137 core** results remain **prior** results, not fresh measurements.

**NX03 design accepted.** Final design `docs/DESIGN-NX03-CACHE.md` is **27777 B**, SHA-256
`c566d5eb…`, now **tracked and linkable**. Independent DESIGN PASS `e99dc921`; root verified the three
narrow wording fixes plus the external-caller `put` clarification.

**NX03 implementation ACTIVE** under assignment `df1ee669`: new worktree
`browser-extraction-cache-20261107`, branch `feat/browser-extraction-cache-20261107`, base `e0adb71`.
`08` owns exactly `extraction-cache.mjs` plus its two test files under `mcp/src` and `mcp/test`, as an
**isolated pure cache with a fake provider only**. No new source hash, test result or PASS yet.

**Design PASS is not product.** The actual identity adapter, public wiring and owner-wide forget wiring
are **still not accepted**; product **D01-D10 remain OPEN** until evidence exists.

**NX01b worker freeze `be75d886` - 210 returned independent NO PASS (`4482462f`).** Reported `cdp
f3608cad`, `refs 59b5edbd`, `tools c9b76ae0`; focused **159**, gate **12/13 size-only RED**, core
**1177**, API **111/863**. Sizes **193267 / 382127** are **independently verified** to fit R2 with
**268 / 848 usable**; old **186/370** constants unchanged. There is **no source integration and no cap
chore**.

Overall **PRODUCT NO PASS** - not an invalid/partial pass - with these rows **OPEN**:
`R2-05` blocker (child alias bound to root MAIN; session event can overwrite MAIN proof; needs guards on
both tree and event ownership plus a registered test), `R2-06` medium (`onDetach` event path leaves
`frameDocs`/`mainFrameIds`; needs actual `emitDetach` proof plus reattach control), `R2-07` medium
(`frameDetached` leaves `sessionOwned` ids; needs subtree/index cleanup). `R2-08` is a **control/wording
nuance, not a product bug** (120 ms hung read returned false at 123 ms; prior valid proof retained, no
new proof committed; unknown/no-prior-proof scope still unknown).

Reviewer reports prior `R2-01..04` fixed, but its `-03` evidence text describes **child-loader metadata
isolation** rather than **recursive freeze**, so it is **not** freeze proof; the actual root prior repro
is retained. Root then checked refs `59b5edbd` with unchanged before/after hash: nested proof frozen, retained write rejected, caller mutation isolated. This is scoped fix evidence, not source integration/PASS. `D02` is boundary/proof semantics, not bytes;
bytes are `D09`. No new test count is invented.

**Root authorized the `efa` combined P1-P3 family correction**, source **ACTIVE** with no frozen new hash
or PASS. `NX03` assignment `df1ee669` is unchanged and ACTIVE (fake provider, 3 new files) with **no
results yet**.

**Scopes stay separate and are not summed. No runtime, done or release claim is made.**

### 9.8.3 R2 correction frozen at size STOP (2026-11-07)

Worker report `35f2d602`: legacy/total 193603/382477 (independent remeasurement pending).
R2 legacy boundary exceeded by 67 B; strict <193536 requires 68 B reduction. Total has 498 B usable.
Source frozen at cdp `bc270695`; worker 167 focused / core 1185 / gate 12 size-only RED is not root PASS.
Root assigned independent read-only product review and a read-only budget-options analysis.
No source resume, R3 acceptance, cap chore or source integration. See the shared error registry.
NX03 isolated fake-provider implementation continues independently; no results claimed here.

### 9.8.4 Checkpoint - identity STOP and cache correction (2026-11-07)

Identity remains **PRODUCT NO PASS and R2 size STOP**. Independent review `d4aad666`
ran 102 targeted tests and about 32 probes, not the full gate/core/MCP suite. It measured
193603/382477: legacy is 67 B above the boundary and needs 68 B reduction; total has 498 B
usable. Old 186/370 caps remain unchanged. Prior attribution/lifecycle fixes were verified,
but `ER-NX01B-R2-09` still permits missing child captured proof to fall back to MAIN.
Source is frozen; budget options are proposals only. No R3 or source resume is authorized.

NX03 reviewed candidate `8e42a944` is **NO PASS** after independent review `4001ce51`.
The worker's 61 tests are the earlier baseline, not fresh root verification.
Root authorized `08` to correct the same three private MCP files as one batch:
outer-return fencing, byte-pressure family eviction, family LRU, retained-result truthfulness
and expiry at return. See `ER-NX03-R1..R5` in the [shared error registry](ERROR-REGISTRY.md).
Correction is active; there is no new frozen hash, product PASS or source integration.

The registry holds detailed probes, classifications and conditional budget projections.
All product dimensions remain OPEN until scoped evidence is accepted. Fake-provider cache work
does not establish the live adapter, public wiring or owner-wide forget behavior.

### 9.8.5 Review history (2026-11-07)

The cache expiry and identity proof reviews are preserved in the [shared error registry](ERROR-REGISTRY.md).
Earlier cache NO PASS checkpoints were superseded by the scoped integration below. Identity proposals
`5e5398ed`, `bf653425` and `27371bba` are withdrawn or superseded; none authorized source changes.

### 9.8.6 Verified integration - cache private primitive (2026-11-07)

Cache source `533542c` was integrated as `f70f266`; reviewed hashes `7768e4d` / `32f579f3` /
`0aa53227` match exactly. The private primitive is **VERIFIED scoped**.

| Check | Root-observed result |
|---|---|
| FULL MCP, all 11 files | **301/301**, no fail/cancel/skip/todo, **4950.189 ms**, exit 0 |
| Gate, one run at `2026-11-07T07:15:37.552Z` | **13/13**, core **1137**, contract **97 tools / 3 views**, API and real bridge rejection PASS |
| Actual caps | **186/370 unchanged**; gate gzip **185.5/369.9 KiB**; exact 189902/378769 B inherited from unchanged lib |

Graph-only `e2cf187` indexes source `f70f266`: **4206 nodes / 11091 edges / 144 communities**.
Root verified 68 added / 0 removed node IDs and unchanged cache hashes. SQL, unsupported-file and label
limitations remain in the registry; node preservation does not prove graph completeness. No broad tests
were repeated for graph or docs. Memory 434/434 remains prior evidence; scopes are not summed.

At this earlier cache checkpoint, identity source remained **STOPPED / PRODUCT NO PASS** at **193603/382477 B** with
`R2-09/R2-10` unresolved in source. Independent `5a7e64e1` gives **CONTRACT PASS** for the
byte-exact `4ca54581` variant, projected **193743/382602 B**. Root accepted **R3 planning only**:
strict bounds **194560/382976 B**, **816/373 usable B** at that projection. The ADR amendment received independent DOC PASS `bc216d30` at `796195b7`;
source resume requires a separate prompt after the docs commit. Actual **186/370** cap
constants remain unchanged; an eventual **190/374** chore requires product PASS, frozen actual
measurement and independent review. Module probes used an isolated temporary copy with mocked CDP,
not a live browser; the no-temp procedure violation is recorded separately in the registry.

Actual identity adapter, browser evidence, owner-wide forget, public wiring and release remain separate
**OPEN** scopes. NX04 investigation `2327d982` received DESIGN NO PASS (`9c3a4b9c`). Native-only NX04a contract `f5bd9c12` received conditional DESIGN PASS `8db7fcec`.
The written design `docs/DESIGN-NX04-NATIVE-SELECT.md` is accepted at **20300 B / `375a9484`**
after root verified the four narrow wording corrections from `c41b76c4`. No acceptance case was
executed. ARIA and snapshot option-count changes are deferred. No source,
tool, API or implementation permission is granted; native actions still depend on identity and budget.

### 9.8.7 Verified identity integration (2026-11-07)

The exact own-alias captured-proof correction received independent scoped PRODUCT PASS `6d7ba98e`
(**43/43** focused tests and independent gzip measurement). Source `5f27445` was integrated as
`b0d5c38`; a separate constants-only chore `c60a796` was integrated as `e21be00`. R2-09 and R2-10
are resolved in this accepted harness/unit scope. Main/child, ref/index, legacy/no-current and
zero-dispatch refusal controls remain covered; the registry contains the ten scoped dimension rows.

| Final frozen check at e21be00 | Root-observed result |
|---|---|
| FULL MCP, all 11 test files | **301/301**, no fail/cancel/skip/todo; **5271.3933 ms** |
| Gate at 2026-11-07T14:44:44.032Z | **13/13**, core **1193**, API stable, real bridge rejection PASS |
| Actual gzip | **193743/382602 B**, strict caps **194560/382976 B (190/374 KiB)** |
| Strict usable | **816/373 B**; raw caps and all other gate semantics unchanged |

The two constants changed only after product PASS, frozen measurement and independent review.
Memory **434/434** remains prior evidence; test scopes overlap and are not summed. Graph-only commit `4e63a86` refreshes AST for `e21be00`: **4249 nodes / 11218 links**,
**43 added / 0 removed IDs**; 16 source hashes unchanged. Extractor/label gaps remain in the registry.
No broad suites were repeated for graph or docs.
Live browser/OOPIF evidence, the actual private MCP identity adapter, owner-wide forget, public
observation/crawl wiring and release remain separate OPEN scopes. Native select has an accepted
design only; its own identity wiring and measured budget remain OPEN, with no implementation prompt.

### 9.8.8 Checkpoint - NX04b control observation scoped live PASS (2026-11-11)

Additive checkpoint. No family closure, no dimension conversion and no D04 waiver. Details are in
[PROJECT-STATUS.md](PROJECT-STATUS.md) under **BR08 control-summary candidate — 2026-11-11**.

- Implementation `5c4f9a6` (runtime) and the MCP public projection were reviewed PASS before this run.
- Clean unsigned artifact: 146 files / 674157 B, SHA-256 `51872dbc…4835b5`, tree `801af7e7…be715`,
  source `375d7ac`, `dirty:false`. Runtime bytes unchanged from the pre-live candidate.
- Root final proof `dist/br08-acc-2026-11-11T11-19-33-546Z-b1bdad.json`:
  **`LIVE_ACCEPTANCE_PASS_SCOPED`**, `productPass:true`, **35/35** live, **238/238** offline, **7/7**
  public coverage with `positiveProven:true` and `unbackedNegatives:[]`; cleanup true, one startup,
  natural exit 0. Harness `18580f3…06a5`, unchanged, committed at `d9df980`.
- Two earlier root runs (`27/32`, `31/34`) remain **NOT PASS** as their own dated records. The earlier
  unauthorized stale-artifact startup stays separate and is not retro-approved.
- **Still OPEN:** 26 unexecuted design cases, D04 identity, relay isolation, and any claim beyond one
  Chrome 157 build with the main AX tree and the named public text surface. Remote CI for this head is
  reported through PR checks, not predicted here.

## BR09 - awaited click identity (2026-11-12, scoped PASS)

Implemented the [bounded click contract](DESIGN-BR09-CLICK-IDENTITY.md): retain the original
ref/index proof, recheck after awaited preparation and before press/DOM dispatch, and prevent
mid-flight identity errors from healing into a replacement click. Existing retry policy is unchanged.
Root verification: 11/11 registered tests; gate 13/13, core 1340, MCP 365 and memory 434.
Packaged core through a host adapter passed 4/4 on Chrome 157; source `f79d41f`, artifact
`8a30a042...e7743c86`. This is not installed-extension, bridge or MCP live acceptance.
Full D04 stays OPEN: child-frame and distinct-client interleavings, other actions and later
multi-click effects remain outside this slice. No dimension row or error family is closed.
