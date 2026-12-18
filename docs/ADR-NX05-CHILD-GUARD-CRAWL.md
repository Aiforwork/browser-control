# NX05B: child-guarded public crawl over the private Fetch arbiter

> **Current checkpoint (2026-11-11).** Design accepted at `94003e1`; implementation
> is now **IMPLEMENTED, READY and scoped paired PASS**. Source `d7dc621` (readiness,
> harness, AST; metadata `30c3cf1` for counts/cap) sets `ACTION_SPECS.crawl.ready`
> to `true`, and the root's packaged paired run at `30c3cf1` returned overall **PASS**
> (`statusReasons: []`) with all seven guard cases green and public crawl
> `ok:true complete` on one retained page. That PASS is **Document-origin-allowlisted
> and bounded-crawl scoped**; it is not a full network sandbox, not a service-worker
> restart guarantee, and not signed/published.
>
> **Budget history (dated).** The user approved **200 KiB legacy / 400 KiB total** on
> 2026-11-10 (§16), and the separately reviewed constants chore has since landed, so
> the enforced gate is **200/400 KiB**. Every earlier "actual gate stays **190/400
> KiB**" statement in this document - including the banner wording above and sections
> 11 and 16 - is **dated history** and no longer describes the shipped gate. The
> original 190 KiB planning figures, the 200 KiB approval, and the audit-field freeze
> remain unchanged as history; no architecture, cap, contract or acceptance clause is
> rewritten by this note.
>
> **SUPERSEDED AGAIN 2026-11-24: the current enforced gate is 240/480 KiB**
> (legacy 245760 B / total 491520 B), user-approved to fund BR12-BR18. The 200/400
> figure in the paragraph above is now also dated history. Only **240/480 KiB** is
> binding; see `docs/ADR-DELIVERY-TOTAL-BUDGET.md`. A worker who reads 190, 200 or
> 400 KiB anywhere in this document must treat it as superseded and check
> `scripts/gate.mjs` instead.

**Historical proposal header (original freeze-time status; not current status).**
The block immediately below is retained verbatim as the original proposal status
and must not be read as the current status of this design.

Date: 2026-11-10. Status: **PROPOSED, NOT IMPLEMENTED**. This ADR authorizes no
code by itself. Public crawl stays `NOT_READY` and `ACTION_SPECS.crawl.ready`
stays `false` until every acceptance item in sections 13-14 has actually run
and passed. No permission, cap, timeout or safety relaxation is requested or
implied.

Baseline: `a95955e9e28edf68161aa02ae254945ab47bb3f4`; observed HEAD while
freezing is `cb66a90` (QA-only probe + `test/live-results.md`). No runtime code
differs between those two commits, so the contract baseline remains
`a95955e`. Companion decisions:
[ADR-NX05-FETCH-COEXISTENCE.md](ADR-NX05-FETCH-COEXISTENCE.md),
[ADR-DELIVERY-TOTAL-BUDGET.md](ADR-DELIVERY-TOTAL-BUDGET.md),
[PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md).

This revision corrects only the proposed contract. Two independent reviews
returned NO PASS: `0f34f10e` on 41590 B, SHA-256
`b0654bdbef3ecad6c193861d927edf5ebb429bf3e57aa2db015fa850fb40b08d`, and a
second review on 51872 B, SHA-256
`2818da0defaadc6eee8a557219fe0db50ea6521de1c6b76d662867b633ea4491`.

This revision removes the guard-ended `settled-rejection` path, collapses the
cleanup result to `closed|quarantined`, makes `guard_end` absence-only behind a
bounded closed journal, keeps TTL from ending live enforcement, and binds link
collection and store admission to exact server-captured values instead of
caller-side estimates. Nothing in this document is a claim that shipped code is
defective, and no future artifact hash is asserted.

## 1. Problem and scope

The accepted NX05 arbiter proves a per-transport Fetch subscription, ordered
denial (Document origin, then Image/Media/Font, then mock/HAR), fail-closed
strict HAR and one terminal command per pause. Its accepted live evidence is a
**top-level direct-CDP** run: redirect, script navigation and meta refresh were
denied with zero requests at the denied origin. That run does not pair the
extension, does not attach a child target and is not crawl.

Public crawl is additionally blocked because:

- `mcp/src/obs-contract.mjs` only carries a placeholder `ACTION_SPECS.crawl`
  with `ready: false`; there is no controller, no wire action and no test.
- A child target attached by `Target.setAutoAttach` can be resumed by
  `Runtime.runIfWaitingForDebugger` before any Fetch guard exists on its
  session. `Fetch.enable` is per session, so a parent guard does not cover it.
- An unknown or unguarded child pause throws `E_UNSUPPORTED` inside the arbiter
  but the CDP event listener only logs it; the request stays paused. That is
  fail-closed in the sense of "no continue" but it is not a bounded, reported
  crawl denial.
- Lease records are keyed by tab and owned by `clientId`; a cleanup that
  compares only the owner string cannot distinguish the record it started from
  a replacement, and a timeout of an already-issued removal cannot be treated
  as settlement.

This ADR fixes the contract for those gaps and defines the public crawl
surface on top of them. It does not redesign observation, native select,
citation or the existing mock/HAR semantics.

## 2. Decision

1. Crawl is **MCP-owned**: the host process holds the frontier, budgets,
   capture validation and retained results. The extension holds the tab, the
   lease and the network guard. The MCP controller never holds CDP authority.
2. A crawl run uses **1-3 agent-created ephemeral tabs**, one exact-origin
   Document allowlist, and one private guard record per tab. The run stops
   issuing work when it finishes, aborts or expires, but the guard's lifetime is
   bounded by the **tab's confirmed destruction**, not by the run: a run that
   ends while its tab survives leaves that tab guarded and quarantined
   (sections 4.4, 4.7, 5.2).
3. Every issuing session that can produce a Document request is guarded
   **before it is resumed**: the tab session first, then each auto-attached
   child, recursively, in a serialized per-tab handshake. A child that cannot
   be guarded is never resumed; the run aborts unavailable.
4. Cleanup is serialized by a **per-tab lease reservation** acquired before
   the first irreversible command. While it is held, no new lease, mark or
   claim for that tab is accepted. The reservation's persisted `closing`
   marker survives a timeout or worker restart. A present tab after any removal
   outcome stays quarantined and non-leaseable. Only observed absence ends it.
   There is no force-release path and no expiry escape.
5. Guard state, child memberships and paused auto-attach are kept until the
   owned tab is confirmed destroyed. `chrome.tabs.remove` is issued first. Only
   an observed absence (tab-gone or `onRemoved`) ends enforcement: it drops the
   guard record/child bookkeeping and writes a bounded closed journal entry.
   `guard_end` is a post-absence verification call only. Every non-absence
   removal outcome - rejection, throw, timeout, disconnect or unknown - keeps
   the live guard, the paused children and the `closing` marker.
6. Page text is captured through the existing trusted snapshot facade with
   proven document identity and a navigation-revision fence. Link collection is
   a second identity-fenced read bound to the **same captured revision**.
   `read_text` is not treated as a trusted extractor provider.
7. The guard is a **navigation Document allowlist**, not a network sandbox. It
   does not block cross-origin scripts, XHR, fetch, workers or stylesheets, and
   this ADR claims no such containment.
8. Public crawl returns historical, untrusted text identifiers only, never
   actionable element refs. It is `readOnlyHint:false` because navigation
   mutates state.

## 3. Baseline that this contract builds on

Read directly at the baseline; the D-checkout knowledge index is stale for
this worktree.

| Seam | Current fact | Consequence |
|---|---|---|
| `lib/fetch-arbiter.mjs` | `fetchArbiter(manager)`; state keyed by `(tab, session)`; `acquire(tab,{owner,origins?,resources?,sessionId?})`; exact `http(s)` origins, no credentials, max 32; resources Image/Media/Font; 64 members per state | Reused as the enforcement point |
| `lib/fetch-arbiter.mjs` | `Fetch.enable` patterns `*` at Request stage; denial before mock/HAR; strict-HAR miss fails closed; one terminal command via the issuing session; `valid()` requires live attach, matching epoch and existing child session | Guard reuses this pause path |
| `lib/cdp.js` | `enableAutoAttach` uses `waitForDebuggerOnStart:false`; `onTargetAttached` resumes immediately; `attachOnce` invalidates the transport and bumps the attach sequence | Crawl adds a per-tab branch, never changes the default |
| `lib/cdp.js` | `handleFetchPaused` rejects unknown sessions; the listener catches and logs | The handshake must make that state unreachable, and report it when it is not |
| `lib/leases.js` | records `{tabId,clientId,createdAt,renewedAt,expiresAt,ttlMs,mark}`, persisted to `chrome.storage.session` under `oc:leases:v1`, merged by `renewedAt`; `assertAccess(tabId, clientId)` returns `null` for an unleased tab | Needs `gen`; `assertAccess` alone cannot authorize guard_begin |
| `lib/tools/tabs.js` | `tabs_close` detaches, removes, disposes and clears the lease after an owner check | Needs an opt-in generation path with removal before teardown |
| `lib/tools.js` | dispatcher injects `__clientId`; policy check runs before the tool; `network` handler already exists | Guard actions ride `network` |
| `lib/tools/inspect.js` | `registerSnapshot` reads `const revision = M.navRevision?.(id)` **before** the `O()`/capture awaits, then returns `observation.identity` only when that `revision` still equals `M.navRevision?.(id)` after capture, plus `epoch:_c.epoch`; the stable revision already lives at `_c.identity.revision`, and `_c` has no `navRevision` field. `read_text` returns text/links/tables without identity | The trusted capture facade is snapshot; `observation.revision` is emitted from the same stable local token. `read_text` needs a cached-capture revision fence for links |
| `lib/policy.js` | `targetOrigins` covers navigation/cookies/downloads/cdp_raw/session; action globs are enforced before the tool | Guard origins and actions must join this check |
| `scripts/gate.mjs` | contract gate requires runtime `TOOLS` == `lib/protocol.js` == MCP mappings; docs gate counts tools in four files | No new tool name keeps all three intact |
| `mcp/src/obs-contract.mjs` | crawl inputs: 16 seeds, 16 origins, pages 1..50, depth 0..3, time 1s..300s, bytes 64KiB..16MiB, rate 1..5, concurrency 1..3; `ready:false`; output includes `complete` | Limits kept; output must actually emit `complete` |
| `mcp/src/observation-controller.mjs` | per-session owner service with minted capability; rejects caller `owner*`; `capture()` uses `bridge.callToolExact("snapshot", {observation:true,...})` and requires proven identity; `targets` map keyed by `browserId/tabId/maxNodes`, hard cap 16, no per-target disposal until `clear()`; `clear()` is owner-wide forget | Crawl reuses the capture validation and the same owner service, not the target map; it owns its own bounded slots |
| `mcp/src/observation-store.mjs` | `put` validates `READ_ONLY_EXTRACTORS`; quota path evicts oldest entries inside a simulated state and then commits; `stats()` exposes `observations`, `blobs`, `tombs`, `bytes`, `evicted`, `closed` and `limits` | Admission needs an atomic non-evicting mode inside the same simulation; normal `put` is unchanged |
| `mcp/src/bridge.js` | `clientId` assigned per relay connection or carried from `tool.call.exact`; `MAX_CALL_TIMEOUT_MS = 90000`; no fallback for exact routing | Per-process isolation, not cryptographic authentication |

### 3.1 Dated platform probe evidence (feasibility only)

QA's committed `test/live/crawl-child-guard-probe.mjs` and
`test/live-results.md` record three separately dated raw-CDP runs. These are
platform evidence, not product readiness and not extension pairing. Dates and
hashes below are from the committed results page; this author did not re-run
any of them.

| Run | Probe hash | Runtime | Outcome |
|---|---|---|---|
| Root, `a95955e`, Chrome 156.0.8078.74 | `8aa3c68f...dd39e` | 21857 ms | exit 0; all 7 cases `ok:true`; real OOPIF true; G1-G4 true; 14 pauses / 14 terminals; 0 unexpected/double/unhandled; cleanup exit 0, profile gone, servers closed |
| Root, same source, final harness | `aa0e86df...648a11` | 17443 ms | exit 0; all 7 cases `ok:true`; 10/10 checks true; real OOPIF true; 14 pauses / 14 terminal ack; 1 expected enable failure; denied destinations 0 requests in A, A2, C, N; B and D leak by design; cleanup 0 processes, profile gone, servers closed |
| QA, same final harness | `aa0e86df...648a11` | ~15802 ms | `status=PASS`, `statusReasons=[]`, `failingGuarantees=[]`; same case/integrity counts; cleanup `chromeExited=true`, `profileRemoved=true`, `serversClosed=true` |

The committed page records that parent guards before the first child document,
child and nested guard before resume, and that `waitForDebugger` alone and a
late-Fetch window both leak. It also records explicit limits: no HTTPS/HTTP2,
service worker, sandboxed/fenced frame, simultaneous multiple children, other
Chrome version, or renderer-PID isolation claim; case A's zero requests come
from no child target being created; and `resetRoot` teardown is not evidence of
product teardown safety.

That evidence supports **feasibility of the ordering**. It is not extension
pairing, not production cleanup, not crawl readiness, and not a claim that the
packaged extension behaves the same. No future hash is asserted here.

## 4. Guard architecture

### 4.1 Guard control route

Guard control is three new actions on the **existing registered `network`
tool**, already in `TOOLS`, `lib/protocol.js` and the MCP mapping:

```
network action=guard_begin  {tabId, leaseGen, runId, origins, ttlMs?}
network action=guard_status {tabId, guardId}
network action=guard_end    {tabId, guardId, leaseGen, closeId}
```

No new tool name is added, so the runtime registry, protocol list and
documented tool count stay at 97. The actions run in the same `network`
handler and are mapped in `policy.js` as `network:guard_begin`,
`network:guard_status` and `network:guard_end` so an operator can deny them.
The controller calls them with `bridge.callToolExact("network", ...)`; no public
`chrome_page` action exposes them.

**Two authorization routes, chosen by lifecycle.** `guard_begin` is a live-tab
action and uses the normal `requireTab` path (`chrome.tabs.get` plus
`leases.assertAccess`). `guard_status` verifies the stored record binding first
and then checks liveness with a direct `chrome.tabs.get`, **not** the throwing
`requireTab` wrapper, because a gone tab is a valid guard outcome rather than an
error. `guard_end` is a post-destruction action: after confirmed absence
`chrome.tabs.get` throws `E_TAB_CLOSED`, so `guard_end` MUST NOT call
`requireTab`, `tabInfo` or any live lookup. It uses the absence-aware
authorized route:

- it is reachable only with the stored record's `clientId` (the
  dispatcher-injected `__clientId`), the exact `guardId`, the exact `leaseGen`
  and the `closeId` the extension minted when it journalled the closed tab;
- the extension verifies that a closed journal entry exists for that tuple
  (section 4.7) and that all four bindings match; it never performs a
  live-tab lookup and never touches a tab id that may have been reused. Absence
  was verified **at journal-write time** (`chrome.tabs.get` rejects as tab-gone,
  or `chrome.tabs.onRemoved` fires); `guard_end` does not re-probe the id;
- the guard record, paused children and member bookkeeping were **already
  dropped when the journal entry was written**. `guard_end` only verifies the
  survivor and marks the journal entry `released` so a repeat can return
  `closed`. It does not send `Fetch.disable`,
  `Runtime.runIfWaitingForDebugger`, `Target.setAutoAttach` or any other CDP
  command, because the transport is already destroyed and cannot acknowledge
  one. The `Fetch` subscription on that target ended with the target; no disable
  acknowledgement is claimed or required;
- if the controller never calls `guard_end` (stdio close, host death), the tab
  is still correctly released locally: the guard record is gone at journal
  write, so no live guard record leaks past confirmed absence. Only the bounded
  idempotency/reporting entry remains and it expires by TTL/cap;
- owner, `guardId`, `leaseGen` and `closeId` are all load-bearing. The exact
  result for every case is enumerated immediately below; there is no
  success-by-default and no success for a tab the extension cannot prove
  closed.

`guard_end` result enum, exact. Evaluation order is fixed. Absence handling is
atomic within the service worker: either the live guard record still exists (no
absence observed yet) or the record has been dropped and a journal entry exists.
`guard_end` never observes an intermediate state.

1. If a **live guard record** exists for `tabId`:
   - owner (`__clientId`), `guardId`, `leaseGen` and `attachEpoch` all match ->
     `{ok:false, status:"changed", reason:"tab_present"}`; the tab was not
     observed absent, so there is nothing to bookkeep and nothing is released;
   - any of those mismatch -> `{ok:false, status:"changed"}` with no side effect.
2. Otherwise, if a **closed journal entry** matches
   `tabId`+`clientId`+`guardId`+`leaseGen`+`closeId` exactly ->
   `{ok:true, status:"closed", tabId, guardId}` and the entry is marked
   `released`. Repeating the identical call returns the same `closed` value
   while the bounded entry exists.
3. Otherwise -> `{ok:false, status:"unavailable", reason:"journal_missing"}`.
   This is the result for an absent tab the extension cannot bind, after a
   worker restart, and after a bounded entry was dropped by the 32-entry cap or
   the released-entry TTL. The extension does not distinguish "never existed"
   from "dropped", and never reports a close it cannot prove.

There is no fourth result. In particular, a present tab can never produce
`closed`, and a destroyed target is never asked to acknowledge a command.

Authorization and outcomes for all three actions:

- `guard_begin` returns
  `{ok:true, guardId, tabId, leaseGen, attachEpoch, expiresAt}` on success. It
  requires an **actual lease record** for `tabId` whose
  `clientId` equals the dispatcher-injected `__clientId`, whose `mark` is
  `ephemeral`, and whose `gen` equals the caller's `leaseGen`. An unleased user
  tab, a foreign lease, a non-ephemeral mark or a stale generation is refused
  `E_TAB_LEASED` and installs nothing. `assertAccess` returning `null` is
  never sufficient.
- `guard_begin` records the server-side `attachEpoch`, `clientId`, `tabId`,
  `leaseGen`, normalized origins and a fresh 128-bit `guardId` in a
  module-private map. The token is bound to those values; it is not a bearer
  capability for any other tab, owner, epoch or lease generation. The
  controller passes the run context's own `allowedOrigins` as `origins`; it
  never passes a narrower or wider set for the same run, so the allowlist it
  navigates under is the allowlist the extension enforces.
- `guard_status` returns exactly one of:
  - `{ok:true, status:"active", tabId, guardId, leaseGen, attachEpoch,
    ttlRemainingMs, childSessions, denied}` while the record is live, TTL has not
    passed, and owner/`guardId`/`attachEpoch`/live attachment all still match;
  - `{ok:false, status:"unavailable", reason:"detached"}` when the record
    exists but `M.sessions.get(tabId)?.attached` is no longer true (a real
    debugger detach; enforcement is out of scope there, section 4.4);
  - `{ok:false, status:"changed"}` when the record exists, the tab is attached,
    but owner, `guardId`, tab id or `attachEpoch` no longer match;
  - `{ok:false, status:"unavailable", reason:"ttl_expired"}` when the record's
    TTL passed. This stops new work; the record and its Fetch enforcement stay
    installed until confirmed absence (section 4.4);
  - `{ok:false, status:"unavailable", reason:"missing"}` when no record exists
    (including after a worker restart).
  - `{ok:true, status:"active", ...}` also carries the bounded `audit` array
    described below.
- `guard_begin` uses `requireTab` (live-tab authorization). `guard_status` uses
  its stored record binding plus a direct `chrome.tabs.get`: if that lookup
  reports the tab is gone, the controller treats it as **absence**, not as
  `changed`; no guard call can succeed on a dead tab, and it proceeds to
  cleanup, where the absence path writes the closed journal entry from the
  stored guard record. `guard_end` while the tab is live returns `changed` (a
  live guard record exists) or `journal_missing` (no guard record), never
  `closed`; a `closing` marker alone never authorizes it. Only confirmed
  absence creates the closed journal entry that makes it succeed (sections 5.2
  and 4.7).

**Bounded ordering observable.** `guard_status` `status:"active"` additionally
returns `audit: [...] | null`, a private, owner-bound, append-only order record
owned by `lib/crawl-guard.mjs` (no new module, export or FSM). It exists only so
the packaged probe can prove ordering; it never drives control flow and no
decision reads it.

| Field | Meaning |
|---|---|
| `seq` | monotonic integer per guard record, starting at 1 |
| `phase` | one of `root_enable_ack`, `child_autoattach_ack`, `child_enable_ack`, `child_resume_ack`, `document_deny` |
| `sessionId` | the actual full Chrome child session id, or an explicit `null` for root transport, where Chrome supplies no child session id; a missing or undefined value is not root evidence and never substitutes for a root alias |
| `parentSessionId` | the real debugger session id that emitted the `Target.attachedToTarget` event for this child (the outer event `sessionId`, i.e. the actual parent transport); `null` for `root_enable_ack` and any root-level record. It is never inferred from a session name, target name, frame URL, alias or ordinal |
| `frameId`, `targetId`, `parentId` | full ids when Chrome supplies them, else `null`; `parentId` stays `null` when `Target.TargetInfo` carries no parent target id and is never derived from `parentSessionId` |
| `attachEpoch` | attach epoch at record time |

Bounds and safety, hard and not caller-controlled: the last **64** records only,
a fixed per-record byte bound with a hard total byte bound for the array, and
`truncated:boolean` set when older records were dropped. A record is appended
only **after** the corresponding CDP command **acknowledges** (including
`document_deny`, which is recorded after the terminal command acknowledges
successfully) - never optimistically before an await. `phase` values describe
observed acks, not intent. The array carries **no** URL, path, query, text,
title, header, token, cookie or page artifact data, and no request id is needed:
`seq` + `sessionId` + phase are the correlation. Records hold opaque ids only,
at full exact length, never truncated prefixes. `parentSessionId` is the eighth
observable field and exists only so P5 can prove the nested parent edge; the
five phases and every other bound in this section are unchanged. The observable
is dropped with the guard record on absence; the probe reads it before closing
and stores evidence externally, so no page data enters the closed journal. If
the array is `null` or `truncated:true` for a probe fixture small enough to fit
64 records, that probe is **INCONCLUSIVE**, not a pass.

This is not a secrecy boundary. Any authenticated bridge client that already
has a matching ephemeral lease on a tab can begin a guard on that tab, exactly
as it can already call `network replay`, `emulate` or `evaluate`. The bridge
authenticates extensions by Origin and pairing token; relay clients are
identified by `clientId` but are not cryptographically authenticated, so this
ADR does not claim protection from a hostile local process (section 4.6).

The guard is not a proof token that authorizes navigation. The controller
navigates only while its own guard record is `active`, and the extension
independently denies out-of-allowlist Document requests.

Crawl never creates a tab inside `guard_begin`. The controller uses the
existing `tabs_open` (to `about:blank`), `tabs_lease {mark:"ephemeral"}` and
`navigate` calls, so the existing origin/scheme policy checks apply unchanged.
`guard_begin` adds its `origins` to `targetOrigins`. There is no combined
lease-plus-create mode and no policy widening. Because `guard_begin` installs
the exact-origin Document allowlist on the **root** session, it must call the
arbiter's `acquire(tabId, {owner, origins})` on that session rather than only
`Fetch.enable`; otherwise the root Document guard would be a non-arbiter
subscription that `fetchArbiter` does not know about and its member accounting
would be inconsistent. `guard_begin` enforces the lease, mark and generation;
it cannot prove the tab was agent-created, and does not claim to.

`crawl.ready:false` does not gate `guard_begin`. Candidate implementation and
its tests may exercise the guard while crawl stays unavailable; readiness is a
separate output claim.

### 4.2 Ordering: guard before resume, recursively

Crawl mode changes auto-attach only for a tab with an active guard record. All
other tabs and non-crawl clients keep the current
`waitForDebuggerOnStart:false` path and see no added delay.

For a guarded tab:

1. `guard_begin` first acquires the **root (tab) session** guard through
   `fetchArbiter.acquire(tabId, {owner, origins})` (no `sessionId`, i.e. the
   root transport), which sends `Fetch.enable` with the exact-origin Document
   allowlist and awaits its acknowledgement. That acknowledgement MUST precede
   the first navigation issued by crawl; `Page.navigate` is not sent until it
   resolves. Only then does `guard_begin` send `Target.setAutoAttach
   {autoAttach:true, waitForDebuggerOnStart:true, flatten:true,
   filter:[{type:"iframe", exclude:false}]}` on the tab session and wait for its
   acknowledgement. This replaces the earlier non-paused setting for that tab
   only.
2. A `Target.attachedToTarget` event for a child arrives with
   `waitingForDebugger:true`. The event goes on a per-tab serial chain and is
   not resumed by `onTargetAttached`.
3. For that child session, in order and each awaiting acknowledgement:
   a. `Target.setAutoAttach` on the **child** session with the same paused
      settings, so a nested frame is paused before it runs;
   b. `fetchArbiter.acquire(tabId, {owner: guardOwner, origins, sessionId})`,
      which sends `Fetch.enable` on that child session;
   c. only then `Runtime.runIfWaitingForDebugger` on that child session.
4. A grandchild repeats steps 2-3 on its own session. The protocol states
   `setAutoAttach` manages directly related targets and may need recursive
   calls; a root call alone is not coverage.
5. A child joins the guard record only after step 3b succeeds. Until then it is
   `unguarded_child` and cannot be resumed by this extension.

A paused child cannot run script, so it cannot create a grandchild before its
own guard acknowledgement. The per-tab serial chain prevents two siblings from
interleaving enable and resume.

Child cap: **32 concurrent child sessions per guard** (the current member set,
not a lifetime churn counter). A child that detaches frees its slot immediately
through `fetchArbiter.invalidate` / `removeFrameBySession`, so a long run with
churning iframes does not abort merely because 32 sessions were guarded over
its lifetime. Exceeding 32 concurrent members aborts the run.

### 4.3 Failure of a child enable

If `Fetch.enable` fails on a child:

- the child is **not** resumed;
- the guard's run availability moves to `unavailable` with
  `reason:"child_guard_failed"` and the failing session id. Existing root and
  child Fetch enforcement stays installed; availability is not enforcement;
- the run aborts before its next navigation;
- cleanup follows section 8: reservation, `chrome.tabs.remove` first while
  guards stay installed, then absence confirmation and journal write. If
  removal is not observed absent (rejection, throw, timeout or unknown), the
  tab stays `closing`/quarantined with its guard installed and the run reports
  `cleanup:"quarantined"`.

The page is never counted as a crawled page.

### 4.4 Detach, re-attach, expiry, worker restart

- The shipped `CdpManager` does **not** bump `attachEpoch` on detach:
  `chrome.debugger.onDetach` deletes `sessions`, frame docs and mock transport,
  while `attachSeqs` is incremented in `attachOnce` when a new transport
  attaches. So `guard_status` checks two separate facts: live attachment
  (`M.sessions.get(tabId)?.attached === true`, which the arbiter's `valid()`
  also requires) and the stored `attachEpoch`. Detach means `unavailable`
  `reason:"detached"`; a later re-attach bumps the epoch and yields `changed`.
  Either way the run aborts before the next hop.
- Re-attach does not restore the guard. The controller must not re-install
  mid-run; a run is never resumed across a re-attach.
- Guard records carry a TTL (default 120 s, renewed only by an `active`
  `guard_status` from the controller, hard maximum 10 min). **TTL invalidates
  run availability only.** When the TTL passes, the next `guard_status` returns
  `unavailable` with `reason:"ttl_expired"` and the controller stops issuing new
  work; it never removes the live guard record, never disables the tab or child
  `Fetch` subscriptions, never resumes a paused child, and never clears a
  `closing` marker or quarantine. Enforcement stays installed until confirmed
  tab destruction (section 4.7). Expiry is not a cleanup boundary and is not
  reported as `closed`.
- A **real debugger detach or service-worker crash is explicitly out of scope
  of the network guarantee.** Once the extension process or its debugger
  transport is gone, no code in this design can keep sending denials; this ADR
  promises no containment there. What survives is (a) the static UI/tool
  denial and data fences in sections 4.5/4.6, and (b) persisted lease state:
  the lease `gen` and the `closing` marker, so a restarted worker can keep the
  tab quarantined and refuse to reuse it. The in-memory guard record and the
  closed journal do **not** survive (section 4.7). It must not claim that a tab
  whose debugger detached is still guarded.
- Service-worker restart loses the in-memory guard record. The next controller
  call gets `unavailable`; the run aborts and is not recovered. The persisted
  lease `closing` marker survives and keeps the tab quarantined.

### 4.5 What the guard does not cover

- Cross-origin **subresources** are not blocked: scripts, stylesheets, XHR,
  fetch, images, media, fonts, workers and service workers may reach
  third-party origins from an allowed page. A Document allowlist is not a
  network sandbox and no "no cross-host fetch" claim is made.
- `evaluate`, `cdp_raw`, other browser clients and the user's manual browsing
  are outside the guard. `cdp_raw` can enable its own Fetch or navigate
  directly; that is pre-existing and unchanged.
- Worker targets are not auto-attached. Their network activity is not
  contained.
- A page already loaded before the guard begins is not retroactively cleaned.
  The guard applies to requests issued after `Fetch.enable` acknowledgement.
- GET/HEAD can still cause server-side effects. Crawl is not read-only.

**Session attribution is an acceptance question.** The protocol does not state
on which session the initial cross-process iframe Document request is emitted.
The packaged probe must record the session that emits each denied child
navigation. If any denied child navigation is not observed on a guarded
session, the guard is incomplete for that case, the probe fails, and crawl
stays unavailable. Coverage is claimed for guarded sessions only.

### 4.6 Trust boundary

The extension is the enforcement point; the MCP host is trusted to coordinate.
The loopback bridge authenticates extensions with the pairing token and rejects
disallowed Origins. MCP relay clients are identified by a bridge-assigned
`clientId` but are not cryptographically authenticated. `clientId` plus
`leaseGen` plus `guardId` provide cross-owner separation and audit, not a
security boundary against a hostile local process. No new authentication is
added.

### 4.7 Closed journal (absence-only `guard_end`)

The extension keeps a bounded, in-memory closed journal for the absence-aware
`guard_end` route of section 4.1. It is not a second guard and installs
nothing.

- An entry is created **only** after confirmed absence of a tab that still has
  a live guard record: `tabs.get` rejects with tab-gone, or
  `chrome.tabs.onRemoved` fires. If a `closing` marker exists, its `gen` must
  still match the guard's `leaseGen`; if no reservation was active (for example
  the user closed the tab during normal navigation), the entry is still written
  from the guard record's own `leaseGen` - user closure is a valid absence, not
  a cleanup shortcut. At the same moment the guard record, paused children and
  member bookkeeping for that tab are dropped locally. The journal entry stores
  `{tabId, clientId, guardId, leaseGen, closeId, closedAt, released,
  originCount, childSessionCount}` only - no page data. `closeId` is a fresh
  128-bit value minted by the extension at that moment and returned to the
  controller in the cleanup result when a cleanup call is in flight.
- `guard_end` does not re-verify absence. It verifies the journal entry that
  absence already produced, so it can run after `chrome.tabs.get` would throw
  `E_TAB_CLOSED` without ever calling it.
- The journal is owned by `lib/crawl-guard.mjs`, not by `lib/leases.js`. Lease
  code observes absence and calls one injected guard hook
  (`onConfirmedAbsence({tabId, leaseGen, reason})`) which performs the atomic
  "drop record + write journal" step and returns the `closeId`. If no guard
  record exists the hook is a no-op. This keeps lease storage free of guard
  semantics and makes the single atomic step testable.
- The journal is capped at **32 entries** and each released entry has a **5 min
  TTL** (both hard, not caller-controlled). Inserting a 33rd entry drops the
  oldest **released** entry; if every entry is unreleased it drops the oldest
  unreleased entry, which is safe because its guard record and child
  bookkeeping were already removed at journal-write time. Either way the
  dropped tuple later returns `unavailable` `reason:"journal_missing"`; it
  never returns `closed` for an entry the extension can no longer show.
- A TTL drop applies only to `released` entries. Entries are therefore bounded
  by the 32-entry cap, and memory cannot grow with run count.
- Dropping never revives a guard and never reports `closed`.
- A journal entry persists only the bookkeeping needed for idempotent
  `guard_end`. It never keeps capture text, page title, link hrefs or any
  artifact metadata.
- The journal does not survive a worker restart. After a restart, the live
  guard record is also gone, so there is nothing left to release locally; a
  later `guard_end` for that tab returns `unavailable` `reason:"journal_missing"`.
  The persisted lease record and `closing` marker are still cleared by the
  normal absence path, so this is a reporting limitation, not a leak.
- `guard_end` matching an entry verifies the four bindings and marks the entry
  `released`. Nothing else is deleted at this point because the guard record and
  child bookkeeping were already removed at journal-write time. This makes
  `guard_end` a pure verification/idempotency step with no CDP and no state
  change that could resurrect enforcement.
- The journal entry is also the only thing that lets `guard_end` name a
  `tabId` after the tab is gone. Because matching is by
  `clientId`+`guardId`+`leaseGen`+`closeId`, a reused numeric `tabId` cannot be
  addressed by an old `guard_end`.

## 5. Lease provenance and reservation

### 5.1 Record generation

Each lease record gains a persisted, opaque `gen` (16 random bytes, hex). `gen`
changes when the record is created, when its owner changes, and when its
`mark` changes. TTL renewal keeps `gen`. `gen` is returned as `leaseGen` to the
client that acquired the record; it is a binding value, not a secret. A forged
value fails comparison.

### 5.2 Reservation and linearization point

Add `reserve(tabId, expectedGen, kind)` and
`finishReservation(token, outcome)` where `outcome` is exactly `closed` or
`quarantined`. `finishReservation` cannot express a guard-ended surviving tab;
there is no third outcome. Entering the reservation is the linearization point:

| Step | State | Effect |
|---|---|---|
| 1 | record `R(gen G)` read | no record or `G` mismatch: no side effect, `E_TAB_LEASED` `reason:"lease_replaced"` |
| 2 | reservation granted; persisted `closing` marker `{gen:G, kind, token, startedAt}` | record marked `closing`; in-memory reservation token held |
| 3 | closing | any `lease`/`claim`/`mark` for that tab, including the same owner, fails `E_TAB_LEASED` `reason:"cleanup_in_progress"` |
| 4 | closing, re-check `gen==G` and marker token | mismatch: clear marker only if it is still this token, no CDP call |
| 5 | closing | `chrome.tabs.remove` issued first (irreversible) |
| 6 | closing | confirm absence (`tabs.get` rejects or `onRemoved` fires) |
| 7 | confirmed absent | write the closed journal entry (section 4.7) and drop the guard record/child bookkeeping at that moment, clear marker and record, then call `guard_end` on the absence route as a **verification/idempotency** step (local only, no CDP; if this call is lost the tab is already released). The cleanup result carries `{status:"closed", tabId, closeId}` and reports `closed` |
| `removal rejected` | `chrome.tabs.remove` rejects, throws, times out, the port disconnects or the outcome is otherwise not "observed absence" | marker **stays** `closing`; guards, child memberships and paused children stay installed; the record stays non-leaseable by anyone, including the same owner; report `quarantined`. No `guard_end`, no detach, no `Fetch.disable`, and no guard-free result |
| `unknown` | any other path without a confirmed absence observation | identical to `removal rejected`: quarantine with the guard live |

There is **no** path in this design that ends a guard or clears a `closing`
marker on a tab that has not been observed absent. A rejected or timed-out
`chrome.tabs.remove` is not evidence of absence: the browser may have accepted
the request and be completing it, the port may have dropped after acceptance,
and the worker may die mid-call. The ADR therefore does not distinguish
"definitively rejected" from "unknown" - both keep the tab live-guarded and
quarantined, and the run reports `cleanup:"quarantined"`. No result names the
tab as released, reusable or unguarded.

Cleanup is one attempt. There is no retry loop, no second `chrome.tabs.remove`
inside `cleanup_resolve`, and no rollback promise. A later `cleanup_resolve`
only observes state; it never re-issues removal.

Absence can also be observed before cleanup starts (the user closes the tab, or
the tab vanishes during navigation). The journal write is keyed by `guardId`
and is idempotent: a cleanup that then runs finds the existing entry and
returns its `closeId` instead of writing a second entry, and the run reports
`cleanup:"closed"` for that tab. It does not require the controller to have
called `chrome.tabs.remove` itself.

Once step 2 succeeds, a replacement lease cannot be granted while the marker
holds. A same-owner mark or reacquire during that window is rejected, so an
older cleanup already in flight cannot close a record that was changed to
"keep" after the cleanup started. Before the reservation, a same-owner mark
change bumps `gen`, so the cleanup's `expectedGen` check fails and it performs
no side effect. A comparison after an await is only a defensive re-check; the
linearization point is step 2.

### 5.3 Quarantine after any non-absence removal outcome

A timeout is not settlement. If `chrome.tabs.remove` was issued and the wrapper
times out, the operation may still complete later. The same holds for a
rejection whose cause is not "tab is gone", a disconnect during the call, and a
worker restart mid-call.

1. The persisted marker stays `closing` with `unresolvedAt`. The tab is not
   leaseable, markable, claimable or closeable by another cleanup, including by
   the same owner. The live guard, child memberships and paused children stay
   installed.
2. `tabs_lease action=cleanup_resolve {tabId, expectedGen}` re-checks the tab:
   - **absent** -> write the closed journal entry, drop the guard
     record/child bookkeeping, clear marker and record, report `closed`;
   - **present** -> keep the marker, the guard and the quarantine, report
     `quarantined`. Cleanup also re-issues no removal in this call; it is a
     status check, not a retry loop.
   A present tab is never released by resolution, because a late removal may
   still be in flight.
3. Only observed absence ends quarantine. There is no force-release,
   timeout-expiry escape, "present so assume safe" path, or guard-ended
   fallback.
4. If the worker restarts, the persisted marker is hydrated. A replacement
   lease is not granted merely because the in-memory reservation vanished;
   the same resolve-before-grant rule applies.
5. A user manually closing the tab fires `onRemoved`; absence is observed
   directly and the journal/record path runs from the stored guard record, even
   if no cleanup call is in flight.

Quarantine is per tab. It does not block reads, actions or leases on other
tabs, and it is not a global mutation lock.

### 5.4 Same-owner renewal, mark, reacquire, expiry, force claim

- **Renewal while not closing**: allowed; updates `renewedAt`/`expiresAt`,
  keeps `gen`. A cleanup started against `G` remains valid only if `G` is
  unchanged.
- **Mark change while not closing**: allowed and bumps `gen`. A cleanup or
  guard holding the old `gen` fails its next check and performs no side effect;
  a crawl run whose guard bound the old `leaseGen` aborts.
- **Mark/lease while closing**: rejected `cleanup_in_progress`.
- **Reacquire after delete**: creates a new `gen`.
- **Different-owner claim**: fails while an unexpired record exists **and**
  also while the tab is guard-active even if its lease has expired. A
  guard-active tab is not claimable, not leaseable and not markable by anyone
  until the guard ends by observed absence (or the record transitions to the
  existing quarantine path). No force-claim path is added.
- **Expiry**: `purge` removes an expired record only when it has **neither** a
  `closing` marker **nor** an active guard. A closing record survives expiry
  until resolution. A guard-active record also survives expiry: it stays
  persisted, keeps its `gen`, and remains non-leaseable, non-claimable and
  non-markable until the tab is confirmed absent. Expiry never touches guard
  state and never makes a guarded tab available to a new owner.
- **Guard-state hook**: `lease`/`claim`/`mark`/`purge`/`releaseClient` consult
  the guard's own state through one injected read-only hook owned by the same
  module that owns the guard records (`lib/crawl-guard.mjs`), e.g.
  `isGuardActive(tabId)`. This is not a second state machine and not a copy of
  guard state into lease storage; `lib/leases.js` only asks the existing owner.
  In the shipped extension the guard module is always constructed and its hook
  is always injected, so production `TabLeases` is always guard-aware. The
  no-hook fallback exists only for isolated unit construction of `TabLeases`
  and may not be used to ship a lease manager without guard awareness.
- **Ordinary unguarded expired records** keep today's behaviour: `purge`
  removes them and a new owner can claim the tab.
- **Exceptional cleanup**: if `tabs.get` says the tab no longer exists and the
  marker token still matches, write the closed journal entry, drop the guard
  record/child bookkeeping, clear the marker and record and report `closed`.
  Never report a close that did not happen.
- **Worker restart**: persisted `gen` and `closing` marker decide. A later
  cleanup compares `gen`; a replacement `G2` is never detached, closed or
  deleted. No automatic recovery or replay is promised.

### 5.5 Operations that must use the reservation

- `tabs_lease action=cleanup` (ephemeral close path)
- `tabs_lease action=cleanup_resolve` (quarantine resolution)
- `tabs_close` when `expectedGen` is supplied
- `release` for each owned tab it intends to detach: skip tabs with an active
  guard or a `closing` marker, list them in the existing `kept` array (meaning
  **not detached**; their guard and quarantine stay installed), and do not fail
  the whole release. `kept` here is never `closed` and never ends a guard.
  Release never detaches a crawl worker tab, because that would invalidate its
  guard while the tab survives. **`release`'s existing `releaseClient`**
  must also stop deleting a `closing` record: today it removes every record for
  the owner unconditionally, which would erase the quarantine marker and make
  the tab leaseable again. The guard-active / `closing` skip therefore applies
  to `releaseClient` as well as to the per-tab detach loop.
- `guard_end` is refused unless a matching closed journal entry exists, and
  such an entry is created only on observed absence (section 4.7). It is never
  authorized by a `closing` marker, a rejection, a timeout, or a present tab.

`tabs_close` without `expectedGen` keeps today's owner-check-only behaviour for
ordinary tabs, so non-crawl clients are not silently changed. It is **not**
allowed to detach a guarded or `closing` tab on that default path: if the tab
has an active guard record or a `closing` marker, `tabs_close` refuses with
`E_TAB_LEASED` (`reason:"guard_active"` or `reason:"cleanup_in_progress"`) and
detaches nothing, because a detach-first close would destroy the guard
transport while the tab survives. Crawl cleanup uses the `expectedGen` path.

## 6. Capture, links and retention

### 6.1 Trusted page capture

Crawl reuses the existing trusted snapshot facade, not the `read_text` enum.
For each page the controller calls, exactly as
`mcp/src/observation-controller.mjs:capture()` does:

```
bridge.callToolExact("snapshot", {
  tabId, observation:true, force:true, frames:false, diff:false,
  maxNodes, offset:0, depth:20, includeText:true, includeBoxes:false,
  maxChars:262144,
}, browserId, 5000)
```

It accepts the result only if all hold: `data.browserId` and `data.tabId` match
the target; `observation.identity.mode === "proven"`;
`observation.revision` and `observation.identity.revision` are non-empty strings
and equal; `main.frameId`, `main.session` and `main.loaderId` are non-empty
strings; `attachEpoch` and `epoch` are safe integers; `text` is a string within
the byte cap; `data.truncated !== true`; `data.url` is `http(s)`.

The controller keeps `{revision, identity, epoch}` in the worker slot as the
**capture revision** for that page. Nothing is re-derived at MCP from a later
clock read: the value used for the link comparison is the one the extension
returned with this exact capture.

Source precision for the extension side, verified at this baseline:

- `registerSnapshot` starts with `const revision = M.navRevision?.(id)` and runs
  it **before** the `O(id)`/`captureSnapshot` awaits.
- `captureSnapshot` reads its own `revStart`/`revEnd` around the AX read and
  stores `identity = {mode:"proven", revision:revEnd, main, frames}` when
  stable. So the record (`_c`) has **no** `navRevision` field; the stable
  revision already lives at `_c.identity.revision`. Older wording about
  "_c revision" was imprecise.
- `registerSnapshot` emits `observation.identity` only when its own
  `revision === M.navRevision?.(id)` after the capture. To give link collection
  one unambiguous token, it also emits `observation.revision` in that same
  stable case, equal to `revision`. When unstable, identity is `null` and
  revision is `null`.
- No new store API or record field is introduced by this; `observation.revision`
  is a response field derived from the existing local `revision`, and
  `_c.identity.revision` already exists.

Crawl does **not** call `observations.handle("observe", ...)`. That handler owns a
process-wide `targets` map keyed by `browserId/tabId/maxNodes` with a hard cap of
16 and no per-target disposal until an owner-wide `clear()`. A 50-page,
3-concurrent crawl routed through it would exhaust that cap and would entangle
crawl memory with ordinary `observe`. Crawl owns its own bounded capture path
and cache lifetime (section 6.5).

### 6.2 Link collection seam

Links are not read through `evaluate`. The extension `read_text` handler in
`lib/tools/inspect.js` gains an `observation:true` argument. Before the
evaluate it captures, from extension state and not from the caller:

- `cached = store.get(clientId, tabId)`;
- `cachedRevision = cached?.identity?.revision ?? null`;
- `pre = M.navRevision?.(id)`.

`registerReadText` does not currently receive `store` or the client-id helper
(`N`); the implementation slice must wire both into it from `tools.js`, just as
`registerSnapshot` already receives them. No new store method is needed.

After the evaluate it reads `post = M.navRevision?.(id)` and returns
`observation:{identity: cached.identity, revision: cachedRevision,
epoch: cached.epoch}` **only** when all of these hold:

1. `cached.identity?.mode === "proven" && cachedRevision !== null`;
2. `cachedRevision === pre && pre === post`;
3. `cached.epoch === M.pageEpoch?.(id)`.

Otherwise `observation` is `null` and the result is not usable for crawl. There
is no caller-supplied revision, proof or identity parameter, and the caller
cannot skip the check.

The controller then requires, at MCP, before enqueueing any `href`:

- `link.observation.revision === page.capture.revision` - the link read is
  bound to the **same snapshot revision** as the page capture, not merely to a
  self-consistent pre/post pair;
- full equality with the page capture identity:
  `main.frameId`, `main.session`, `main.loaderId`, `main.attachEpoch`,
  `observation.epoch` and `identity.revision`.

Both values come from the same extension-side token and therefore compare
directly. The three reads are ordered:
`R1 = registerSnapshot.revision` -> `R2 = captureSnapshot.revStart` ->
`R3 = captureSnapshot.revEnd` -> `R4 = registerSnapshot` post-check. While the
same tab exists, every component of `M.navRevision` (`pageEpoch`, `domSeq`,
`softSeq`, `attachEpoch`) is only incremented; they are reset only by
`disposeTab` when the tab itself is removed, which also ends the crawl worker.
The componentwise order is therefore non-decreasing, so a string equality
between an earlier and a later read forces equality of every component across
the interval. `captureSnapshot` emits `identity` only when `R2 === R3` and
`loaderId` is unchanged; `registerSnapshot` emits the observation only when
`R1 === R4`. Because R1 <= R2 = R3 <= R4 componentwise, `R1 === R4` forces
`R1 = R2 = R3 = R4`: one single revision string for the pre-read, the capture
and the post-read. The MCP side never compares a revision it minted itself; it
only compares the capture token with the link-read token.

Same-document navigation must fail. `M.navRevision` is
`pageEpoch:domSeq:softSeq:attachEpoch`, and `Page.navigatedWithinDocument`
bumps `softSeq`; a same-document navigation that happens **before** link
collection starts therefore makes `cachedRevision !== pre`, and one that happens
during the await makes `pre !== post`. A navigation that happens before links
start but after the page capture is exactly the case that `pre === post` alone
misses; the cached capture revision anchor is what rejects it.

The existing `mode=links` result shape is unchanged
(`{url,title,count,links:[{text,href,external,id}],text}`); only the additional
`observation` object is added when requested. `href` values are parsed with
`URL`; non-`http(s)`, credentialed, or out-of-allowlist origins are not
enqueued. Link text is discarded and never returned to the model or retained.

The `read_text` enumerator remains a page-reading capability; it is not a
trust provider. Trust comes from the extension-held cached capture revision and
the three-way equality above, not from a caller assertion.

### 6.3 Admission and budget accounting

The shared owner store evicts oldest entries when quota is exceeded. Crawl must
not create a candidate and then let eviction remove an earlier valid entry, and
it must not guess at entry cost from `candidateBytes + metadataMargin`.

Admission is one **atomic, non-evicting store operation**. The owner store's
internal `put` gains a second, trusted option:

```
store.put(input, { evict: false, maxAddedBytes })
  -> { ok: true, obsId, observedAt, bytes }                // exact added cost
  -> { ok: false, error: { code: "E_OBS_QUOTA", message } } // identical to normal quota error
```

`maxAddedBytes` is optional; when present it is the run's exact remaining
`bytesBudget - retainedBytes`. The store computes the real entry+blob cost and
refuses **before mutating anything** if that cost exceeds `maxAddedBytes`, so
the run budget is enforced inside the same atomic step rather than by a
post-commit accounting adjustment. The refusal object is the store's existing
`E_OBS_QUOTA` object, unchanged in shape. Omitting `maxAddedBytes` means
`Infinity` (store limits only).

Exact semantics:

- The option is internal to the store and is not plumbed to any public tool,
  `observe`, `crawl` caller argument or bridge message. Only the crawl
  controller, through the same owner's store, may pass it.
- The store runs its existing quota simulation, including the expiry purge,
  tombstone trim and the same redaction that normal `put` performs. The entry
  and blob byte cost are the actual serialized bytes computed inside the store,
  not an estimate from the caller.
- If, after that purge, admitting the entry would evict any prior valid entry,
  exceed `maxObservations`, exceed `maxBlobs`, exceed `maxTotalBytes`, or exceed
  the supplied `maxAddedBytes`, the store returns its existing `E_OBS_QUOTA`
  object and commits nothing: entries, blobs, blob references, tombstones and
  `evicted` counters are unchanged. The refusal shape does not say which limit
  was hit, so the controller must not claim to attribute it: the page is
  reported `reason:"quota"` for any refusal it did not pre-empt.
- Otherwise it commits exactly as normal `put` does and returns
  `{ok:true, obsId, observedAt, bytes}`. `bytes` is the exact redacted entry+blob
  cost the store just added, so the controller can add it to
  `budgetUsed.retainedBytes` without re-deriving or estimating it.
- Admission and commit happen inside one synchronous `put` call. There is no
  `await`, no caller-visible intermediate state, and no second lookup between
  the decision and the commit.
- Normal `put(input)` keeps today's behaviour exactly: same validation, same
  eviction, same `{ok:true, obsId, observedAt}` shape (no `bytes` key), same
  counters. No existing test expectation changes.

The crawl controller calls `put(input, {evict:false, maxAddedBytes})` on the
**current** store resolved through the owner facade at call time (section 6.4),
never on a `stats()` snapshot and never on a store captured before an
owner-wide forget. `stats()` remains informational; it is not used to decide
admission.

If admission returns `E_OBS_QUOTA`, the page is reported `retained:false` with
`reason:"quota"` and no artifact is created. A pre-call `bytes` skip is a
separate controller decision and is reported `reason:"bytes"`. After a
successful commit the controller adds the returned `bytes` to `retainedBytes`,
so `budgetUsed.retainedBytes` equals exact store-added bytes, not an estimate.
A page is never stored and then removed solely to satisfy output size, and crawl
never evicts a prior entry to make room.

### 6.4 Immutable run context and fences

At run start the controller freezes one context object:
`{runId, crawlId, ownerClientId, browserId, allowedOrigins, seeds, limits,
startedAt, generation}`. No later caller argument mutates it.

There are **three distinct fence sets**, not one. A single "check everything
everywhere" rule would make cleanup impossible (the guard and lease are expected
to be unavailable after a cancel, an abort or an owner-wide forget) and would
make the historical return impossible (its tab is gone by design). Each phase
is fenced only by what it actually needs.

1. **Work fence** - evaluated before and after every work await and before the
   page is admitted. Requirements: authenticated owner, `generation` unchanged,
   abort flag clear, `guard_status` `active`, `leaseGen` current, tab id
   unchanged, work deadline not passed, and the page's
   `observation.revision`/identity still matching its capture. A failed work
   fence discards the in-flight page, commits no text and aborts or skips per
   section 9.
2. **Cleanup fence** - evaluated during `finishing`, including when the run got
   there via `crawl_cancel`, a crash-equivalent abort, an owner-wide forget or a
   work-fence failure. Requirements: the **reservation token and its `gen` are
   still this cleanup's**, the tab is still bound to the same owner
   (`clientId`) and `guardId`, and the fixed cleanup deadline has not passed.
   It explicitly does **not** require `guard_status` `active`, a live lease, a
   live tab or the work deadline: those are exactly what cleanup is trying to
   settle. Losing the reservation token or the `gen` match ends cleanup with a
   `quarantined` report and no further side effect.
3. **Historical return fence** - evaluated immediately before the tool returns a
   result that contains pages. Requirements: authenticated owner,
   `generation` unchanged, every `obsId` the result would name is still
   readable through the owner store, and `cleanup` reflects the actual observed
   state (`closed` only if every worker tab was confirmed absent, otherwise
   `quarantined`). It explicitly does **not** require a live guard, a live
   lease, a live tab or the work deadline. If any named `obsId` is no longer
   readable (for example an owner-wide forget cleared it), the result must not
   name it: the whole result degrades to the static unavailable rule below.

**Owner-wide forget has absolute priority.** It invalidates the outer
generation before any other final check. A run that races it returns the static
`E_OBS_UNAVAILABLE` with no `obsId`, text, title, URL or artifact metadata, even
if cleanup has already completed and even if the outermost promise would
otherwise resolve after cleanup with a `complete`/`partial` result. The
historical return fence is never allowed to resurrect data the forget removed.

The controller reaches retention, reads and citations only through explicit
crawl callbacks exposed by the **same** observation owner service:
`{putExact, read, cite}` bound to the current store/generation at call time.
Crawl adds no new public caller-supplied owner and no second service. After an
owner-wide forget, the next callback resolves the **new** store/generation; a
crawl still holding a stale reference cannot write into the closed store.

### 6.5 Crawl-owned capture lifecycle

Crawl capture has its own bounded resources and never shares the observation
controller's `targets` map:

- **Worker tabs, not page tabs.** A run creates at most `concurrency` (1-3)
  ephemeral worker tabs in total. Each worker tab keeps its guard for the whole
  run. A page is a navigation in one of those tabs, not a new tab. This is the
  only way `pagesPerRun` up to 50 stays bounded.
- **One cache slot per worker.** The controller holds `concurrency` capture
  slots keyed by `(browserId, tabId)`, each with a single content generation.
  A worker's next page invalidates its own slot after the capture is committed
  or skipped. No global page-keyed map grows with `pagesPerRun`.
- **No shared target eviction.** Because crawl never touches the observation
  controller's `targets`, ordinary `observe` can still use its 16 targets and
  crawl cannot evict or revoke another owner's observe state. Conversely,
  ordinary `observe` cannot evict a crawl capture slot.
- **Disposal.** A worker slot is dropped when the worker tab is confirmed
  destroyed, when the run finishes, or when its guard's run availability
  becomes `unavailable`. Dropping a slot never ends enforcement; the guard
  stays installed until absence. Disposal never calls `observations.close()` or
  owner-wide `clear()`; those remain owner-scoped operations of the observation
  controller.
- **Retained bytes only in the shared store.** Capture text not yet admitted is
  held in the worker slot and dropped on abort; it is never written to the
  shared store before admission. `store.put` remains the single retention
  point, so owner-wide forget clears crawl pages with everything else.
- **Cache is not a correctness shortcut.** No page result is reused across
  navigations; a new navigation always produces a new capture with a new
  identity. There is no content-addressed reuse for crawl in this slice.
- **Fences.** The identity, `navRevision`, content-generation, admission and
  outer-forget fences of sections 6.1, 6.3 and 6.4 apply to each capture
  regardless of which worker tab produced it.

This design does not change the observation controller's public limits or its
16-target cap. It adds crawl-local state only.

## 7. Public MCP crawl contract

Action: `chrome_page action=crawl`.

```
crawl {
  seeds: string[1..16]              required, exact http(s) URLs
  allowedOrigins: string[1..16]     required, exact normalized origins
  pagesPerRun?: 1..50               default 10
  depth?: 0..3                      default 1
  timeBudgetMs?: 1000..300000       default 60000
  bytesBudget?: 65536..16777216     default 2097152
  ratePerSec?: 1..5                 default 1
  concurrency?: 1..3                default 1
  maxChars?: 1024..32768            default 8192, per retained page
  crawlId?: string                  caller id, 1..64, [A-Za-z0-9_-]
}
```

Rules:

- Every seed must be an exact `http(s)` origin in `allowedOrigins`; credentials,
  another scheme, or an out-of-set origin fails `E_OBS_BAD_ARGS` before any tab
  or guard is created.
- `crawl` rejects `owner`, `ownerSession`, `ownerId`, `ownerHandle`, `guardId`,
  `proof`, `runToken`, `leaseGen` and any unknown key. It never accepts a guard
  handle or lease generation.
- `crawlId` is a correlation id, not authority. A duplicate active `crawlId`
  for the same owner fails `E_OBS_BAD_ARGS` `reason:"duplicate_run_id"`. The
  host mints one if omitted.
- `maxChars` is added to `ACTION_SPECS.crawl.input`; every other field keeps
  its existing accepted bounds and defaults.

### 7.1 Result shape

```
{
  ok: boolean,                       // true only for complete | partial with cleanup "closed"
  complete: boolean,                 // true only for complete
  status: "complete" | "partial" | "cancelled" | "aborted" | "unavailable",
  runId, crawlId,
  pages: [{ url, depth, title, obsId, retained, truncated, bytes }],
  skipped: [{ url, depth, reason }],
  budgetUsed: { pages, depthMax, workElapsedMs, elapsedMs, retainedBytes,
                deniedNavigations },
  guard: { tabs, childSessions, denied, unavailableReason|null },
  cleanup: "closed" | "quarantined",
  untrusted: true,
  liveActionRefs: []
}
```

`guard.unavailableReason` is `null` or one of `child_guard_failed`,
`ttl_expired`, `detached`, `missing`, `transport_lost`. It reports **run
availability**, not enforcement: a non-null value never means the tab's guard
was removed. The per-tab `state` field is the only place that describes the tab
itself. `guard.childSessions` and `denied` are cumulative counters for the run.

`guard.tabs` is an array, one record per worker tab:
`{tabId, state:"guarded"|"closing"|"closed"|"quarantined", guardId,
leaseGen, closeId|null, childSessions, denied}`. `state:"guarded"` means the
tab is still open with its guard installed; `state:"closing"` means removal was
issued but absence is not yet observed, with the guard still installed;
`state:"closed"` means absence was observed and the closed journal entry was
written; `state:"quarantined"` means a non-absence removal outcome left the tab
non-leaseable with its guard installed. `cleanup` at top level is `closed` only
if every worker tab is `closed`; otherwise `quarantined`.

- `complete:true` only when the frontier is exhausted and every discovered page
  was processed or explicitly skipped.
- `ok:true` only for `complete` or `partial`, and only when
  `cleanup:"closed"`. `cancelled`, `aborted` and `unavailable` always return
  `ok:false`; they are not partial success. Any non-closed cleanup forces
  `ok:false` (see the non-closure rule below).
- `unavailable` and `aborted` return `pages: []`, `skipped: []` (or the bounded
  skipped reasons already recorded), no `obsId`, no title and no text.
  `cancelled` may return already-completed pages because the caller initiated
  the stop; those results were committed before the abort.
- `cleanup:"quarantined"` covers **every** non-absence removal outcome:
  rejection, throw, timeout, disconnect and unknown. The affected tab is named
  in `guard.tabs` with `state:"quarantined"`; it is not reported as closed and
  not reported as reusable. `cleanup:"closed"` requires confirmed absence for
  every worker tab. There is no third value.
- Non-closure is never a success claim: if any worker tab is not confirmed
  absent, the result forces `ok:false` and `complete:false`. `status` is
  `cancelled` when the caller's cancel stopped work, otherwise `aborted`; it is
  never `complete` or `partial`. `cleanup` is `"quarantined"` and
  `guard.tabs` carries the exact non-closed records. Already-committed pages are
  listed only for `cancelled`; `aborted` returns `pages: []`. No case reports
  `closed`, drops the guard or presents the tab as reusable or unguarded.
- `reason` in `skipped` is one of `out_of_scope`, `depth`, `pages`, `time`,
  `bytes`, `rate`, `guard_unavailable`, `navigation_failed`,
  `extraction_failed`, `lease_replaced`, `cancelled`.
- `obsId` refers to a retained historical observation. `untrusted:true` and
  `liveActionRefs:[]` are fixed for every page.

### 7.2 Concurrency 1..3

`concurrency` is implemented, not rejected:

- N = `concurrency` worker tabs (1-3 total per run), each created with
  `tabs_open`, leased with `mark:"ephemeral"` and guarded independently. Pages
  navigate in these tabs; they are not new tabs per page (section 6.5).
- One scheduler owns the frontier and hands at most one URL at a time to an
  idle worker. Dedupe covers queued and in-flight URLs.
- Budgets are global: pages, retained bytes, depth, time and rate are shared
  across workers. The rate limiter is one global token bucket.
- Results are committed by the scheduler serially in deterministic discovery
  order, not by workers, so the same frontier yields the same page order.
- Any worker guard failure, lease mismatch or detach aborts the whole run.
  Cleanup covers every worker tab under its own reservation; quarantine is
  tracked per tab and reflected in one `cleanup` value, the worst outcome.
- `concurrency` above the number of remaining frontier URLs simply leaves idle
  workers uncreated.

### 7.3 Deadlines and return bounds

Two separate clocks, no hidden grace:

- **Work deadline** = `startedAt + timeBudgetMs`. It covers validation, tab
  creation, leasing, guarding, navigation unwrap, capture, link extraction and
  admission. All waits use the remaining work time, never a fixed 15 s.
- **Cleanup budget** = fixed 4000 ms, not caller-controlled. It covers
  reservation, removal attempt, absence confirmation, journal write and the
  optional absence-route verification call. It does not extend the work
  deadline.
- **Hard host timer** = `timeBudgetMs + 5000` ms; if the controller has not
  returned by then it returns `status:"aborted"`, `cleanup:"quarantined"` and
  the tab id, and performs no further bridge call.
- `budgetUsed.workElapsedMs` reports work only; `elapsedMs` reports real wall
  time including cleanup. The tool call returns within
  `timeBudgetMs + 5000` ms or reports the bounded abort.

### 7.4 Cancel, stdio close, owner-wide forget

- `chrome_page action=crawl_cancel {crawlId}` is handled in the host
  controller, never forwarded. It is scoped to the caller's owner, sets the
  abort flag, is idempotent, and returns `{cancelled:boolean}`.
- A stdio close aborts the run; no further bridge call is made and no late
  text is committed. In-flight extension calls are abandoned, not retried. If a
  removal was already issued, its outcome is reported as `quarantined` unless
  absence was observed; the abandoned run never reports a guard-free tab.
- `observe_revoke` without `obsId` (owner-wide forget) must first abort every
  active crawl run for that owner, drop every crawl capture slot for that
  owner, then clear the shared store, cache and cursors. After the forget, any
  crawl read or result for that owner returns the static `E_OBS_UNAVAILABLE`
  with no `obsId`, text, title, URL or other artifact metadata (no byte count,
  timestamp, extractor, origin or cursor). A run that races the forget cannot
  return `retained:false` with a dangling artifact: its outer generation is
  invalidated and its whole result is the static unavailable.
- A page committed before the forget may be cleared by it; the run then
  reports unavailable rather than claiming the page survived.

## 8. Controller lifecycle

States: `idle -> validating -> tab -> guarded -> navigating -> capturing ->
admitting -> next | finishing -> done`, plus terminal `cancelled`, `aborted`
and `unavailable`. With N workers, `tab`/`guarded` apply per worker.

| Transition | Precondition | Failure |
|---|---|---|
| `idle -> validating` | arguments valid, one exact browser, owner authenticated | no tab, no guard |
| `validating -> tab` | arguments valid, origin policy admits every seed | `unavailable`, no guard, no tab left behind |
| `tab -> guarded` | ephemeral lease with `leaseGen`, `guard_begin` acknowledged | close tab under reservation, `unavailable` |
| `guarded -> navigating` | guard `active`, `leaseGen` current, deadline left | abort, finish |
| `navigating -> capturing` | navigation returned, URL origin allowed, guard `active` | skip `navigation_failed`, next |
| `capturing -> admitting` | proven identity, revision fence holds | skip `extraction_failed` |
| `admitting -> next` | admission passed | `quota` skip, next; a pre-check `bytes` skip is `reason:"bytes"` |
| any -> `finishing` | frontier done, budget hit, cancel, guard changed, forget | close under reservation |
| `finishing -> done` | removal confirmed for every tab | `cleanup:"closed"` |
| `finishing -> done` | removal rejected, thrown, timed out, disconnected or unknown on any tab | `cleanup:"quarantined"`, tab id, guard still installed |

Cleanup order, per tab: stop new work, reserve lease, re-check `gen`, issue
`chrome.tabs.remove` **first** while Fetch guards and paused children stay
installed, then attempt to confirm absence. On confirmed absence the extension
writes the closed journal entry and drops the guard record, paused children and
member bookkeeping at that same moment; the controller's subsequent `guard_end`
is a verification/idempotency call only and sends no CDP command to the dead
target. On every other outcome, guards, paused children and the `closing`
marker stay exactly as they are and the tab is reported `quarantined`. One
attempt only; no retry loop and no rollback promise.

## 9. Failure matrix

| Event | Guard | Run | Result |
|---|---|---|---|
| `guard_begin` without an ephemeral lease or with stale `leaseGen` | not installed | never starts | `E_TAB_LEASED`, no side effect |
| `guard_begin` rejects origins | not installed | never starts | `E_OBS_BAD_ARGS` |
| `guard_begin` transport fails | not installed | never starts | `E_OBS_UNAVAILABLE` `reason:"guard_unavailable"` |
| child `Fetch.enable` fails | run availability `unavailable`; existing enforcement stays | abort | child never resumed; cleanup per section 8 |
| child cap exceeded | run availability `unavailable`; existing enforcement stays | abort | cleanup per section 8 |
| denied Document | unchanged | page skipped | `out_of_scope` |
| cross-origin redirect | unchanged | page skipped | denied at the redirect hop |
| JS/meta navigation | unchanged | page skipped | denied at the new Document |
| detach / re-attach | enforcement transport gone on detach (out of guarantee scope); `guard_status` `unavailable`/`detached`, then `changed` on re-attach | abort | no late commit |
| same-owner mark change before reservation | unaffected | abort if guard-bound | no close, `lease_replaced` |
| same-owner mark/reacquire during closing | unaffected | abort if mid-run | `cleanup_in_progress` |
| removal rejected / thrown / timed out / disconnected / unknown | guards, paused children and `closing` marker stay installed | abort (or `cancelled` if cancel caused the stop); never `complete`/`partial` | `cleanup:"quarantined"`, tab non-leaseable until absent; never `closed` and never a guard-free tab |
| deadline | unchanged | partial | bounded pages, `complete:false` |
| stdio close | guards stay installed until absence | abort | `ok:false`, no late commit; late removal outcome reported as quarantine |
| owner-wide forget | guards stay installed until absence | abort | static unavailable, no artifacts or artifact metadata, no guard-free target |
| service-worker restart | in-memory guard lost with the process; persisted marker survives and quarantines | abort on next call | `unavailable`; no live-containment claim after crash |
| real debugger detach | enforcement transport gone; explicitly outside the network guarantee; static denial and persisted quarantine remain | abort | `unavailable`; must not claim the tab stayed guarded |
| bridge loss | guard and marker stay until absence or detach | abort | `E_OBS_UNAVAILABLE` `reason:"transport_lost"`; no cleanup claim |
| guard TTL expiry | live record, Fetch memberships, paused children and quarantine unchanged | availability stops, new work refused | `unavailable` `reason:"ttl_expired"`; not `closed` |
| closed journal drop (32-entry cap or released TTL) | already closed; unchanged | unaffected | `guard_end` returns `unavailable` `reason:"journal_missing"`; never a false `closed` |

## 10. Contract changes required

Extension:

| File | Change |
|---|---|
| `lib/crawl-guard.mjs` | **new** module: guard records, per-tab paused auto-attach branch, serialized child handshake, TTL that gates availability only, bounded closed journal (section 4.7), the bounded `audit` order observable surfaced on `guard_status` `active` (section 4.1); guard record/child bookkeeping dropped at confirmed absence; `guard_end` verifies the journal only |
| `lib/cdp.js` | one guarded-tab branch in `onTargetAttached`; no change to the default path |
| `lib/leases.js` | persisted `gen`; `reserve`/`finishReservation`; persisted `closing` marker; `cleanup_resolve`; gen-aware cleanup/release that preserves `closing` and guard-active records; `leaseGen` in responses; closed-journal hand-off on confirmed absence |
| `lib/tools/tabs.js` | `tabs_close` optional `expectedGen`; removal first, then detach/dispose; refuse the default path for guarded/`closing` tabs instead of detaching them |
| `lib/tools.js` | `network` guard actions, including the absence-aware `guard_end` route; pass `expectedGen`; pass `store` and `N` into `registerReadText`; no new helper-only call literal |
| `lib/policy.js` | include guard origins in `targetOrigins`; map `network:guard_begin`/`network:guard_status`/`network:guard_end` |
| `lib/capabilities.js` | add per-action entries so `network:guard_begin`, `network:guard_status`, `network:guard_end` and `tabs_lease:cleanup_resolve` are not classified as read-only. `guard_begin`/`guard_status`/`cleanup_resolve` are write and non-idempotent; `guard_end` is write and idempotent only for the same binding tuple. `timeoutEffectState` then reports `effectState:"unknown"` for a timed-out guard action instead of pretending no effect. `tabs_close` unchanged |
| `lib/tools/inspect.js` | `observation.revision` on the snapshot observation (derived from the existing stable local `revision`); `read_text observation:true` with the three-way cached/pre/post fence of section 6.2. No new record field is required because `_c.identity.revision` already exists |
| `lib/protocol.js` | **no change** |
| `manifest.json` | **no change**, no new permission |

MCP:

| File | Change |
|---|---|
| `mcp/src/crawl-controller.mjs` | **new**: immutable run context, N-worker scheduler (N <= concurrency, 1-3), per-worker capture slot, frontier, capture/link three-way revision validation, exact `put(input,{evict:false,maxAddedBytes})` admission, fences, cancel, cleanup |
| `mcp/src/observation-controller.mjs` | route `crawl`/`crawl_cancel`; abort crawl on owner-wide forget; share the owner service through explicit crawl callbacks/facade: the same owner object, the **dynamically current** store/generation for retain/read/cite, no new public caller-supplied owner |
| `mcp/src/observation-store.mjs` | optional trusted `put(input,{evict:false,maxAddedBytes})` mode inside the existing quota simulation; normal `put` unchanged; no eviction, no mutation and existing `E_OBS_QUOTA` on refusal |
| `mcp/src/obs-contract.mjs` | `ready` stays false until acceptance; add `maxChars`; add `crawl_cancel`; extend rejected keys |
| `mcp/src/index.js` | add `crawl` and `crawl_cancel` to `PAGE_ACTIONS` and schema |
| `mcp/src/bridge.js` | **no change** |

Docs and release for the implementation slice:

- Tool count stays **97**; no new tool name. README/GUIDE-EN/GUIDE-VI/AGENTS.md
  action lists need `crawl`, `crawl_cancel` and the `network` guard actions.
- `docs/OBSERVATION.md` must describe the shared owner-wide forget including
  crawl.
- `npm run package` `toolCount` stays 97; `testCount` changes with new tests.

No other public tool, action, permission, error code or cap changes. New error
surfaces reuse `E_OBS_BAD_ARGS`, `E_OBS_UNAVAILABLE`, `E_OBS_QUOTA` and
`E_TAB_LEASED` with `details.reason`.

## 11. Implementation ownership and budget

| Owner | Files |
|---|---|
| extension architect | this ADR only |
| cdp engineer | `lib/crawl-guard.mjs`, `lib/cdp.js` |
| extension implementer | `lib/leases.js`, `lib/tools/tabs.js`, `lib/tools.js`, `lib/tools/inspect.js`, `lib/policy.js`, `lib/capabilities.js` |
| MCP engineer | `mcp/src/crawl-controller.mjs`, `mcp/src/observation-controller.mjs`, `mcp/src/observation-store.mjs`, `mcp/src/obs-contract.mjs`, `mcp/src/index.js` |
| QA | `test/unit/fetch-guard.test.mjs`, `test/unit/lease-boundaries.test.mjs`, `test/unit/read-text-revision.test.mjs`, `test/integration/crawl-mcp.test.mjs`, `mcp/test/crawl-controller.test.mjs`, `mcp/test/crawl-guard.test.mjs`, `mcp/test/obs-store.test.mjs` (focused non-evicting admission cases added to the existing store suite), `test/live/crawl-guard.mjs` |

Strict caps remain legacy **190 KiB = 194560 B** and total **400 KiB =
409600 B**. These are aggregate gzip caps from `scripts/gate.mjs` over
**every** file in `lib/` matching `*.js` (legacy scope) and every `*.js|*.mjs`
under `lib/` (total scope) - not just the files this ADR touches. Measured at
this baseline with the same `gzipSync(Buffer.concat(...), {level:9})` the gate
uses: **193881 B legacy / 56 `.js` files**, **385437 B total / 112 JS+MJS
files**. Strict usable headroom is **678 B legacy** and **24162 B total**,
computed as `cap - measured - 1`. No cap change, raw-file cap change or
accounting substitution is requested.

Any byte added to **any** existing `lib/**/*.js` file consumes the shared
678 B, so the complete changed-file list in the extension table above is the
whole surface this design may touch; no other legacy file is expected to
change. If the change as a whole pushes legacy gzip at or above 194560 B or
total gzip at or above 409600 B, **stop and return for a measured decision**.
*(Superseded 2026-11-24: the binding stop thresholds are **245760 B legacy** and
**491520 B total**. The measured baseline and the 678 B reasoning above are dated
history from the 190 KiB era; re-measure against the current gate.)*
Do not move existing logic into `.mjs` to change accounting, do not delete
guards or tests, and do not raise a cap. New `.mjs` modules are justified by
owned state machines (guard lifecycle, scheduler), not by budget.

This ADR is the whole deliverable of the architecture task. It creates no
runtime file, test or other document; the tables above are proposed future
edits.

> **SUPERSEDED CAP VALUES (2026-11-24).** The budget paragraphs in this ADR are
> treated as **NOT BINDING**. The caps stated above - legacy **190 KiB = 194560 B**
> and total **400 KiB = 409600 B** - and the "stop and return" threshold of
> 194560 B / 409600 B are **no longer the enforced values**.
>
> Binding values are legacy **240 KiB = 245760 B** and total **480 KiB = 491520 B**,
> user-approved on 2026-11-24 to fund the remaining Browser Next slices. See the
> amendment in `docs/ADR-DELIVERY-TOTAL-BUDGET.md`.
>
> **What this means for an NX05 worker reading this ADR:** the measured bytes and
> the changed-file reasoning above remain valid history, but the stop threshold is
> 245760 / 491520 B, not 194560 / 409600 B. Do not stop a compliant change because
> it crosses 194560 B. `scripts/gate.mjs` is authoritative; if it disagrees with any
> number in this document, the gate wins and this document is stale.
>
> Note also that section 15 below records a user approval of 200 KiB legacy, which
> was itself later superseded. Three generations of numbers (190, 200, 240) appear
> in this file; only 240 / 480 is binding.

## 12. Test design (planned, none executed)

Registered extension tests through `RpcServer -> dispatch -> TOOLS`:

1. Guarded tab, paused child: root `Fetch.enable` ack precedes the first
   `Page.navigate`; child `Fetch.enable` precedes its
   `runIfWaitingForDebugger`; a child Document pause is denied.
2. Two siblings: the second is not resumed before its own enable ack.
3. Nested grandchild: paused, configured, guarded, then resumed.
4. Child enable failure: child never resumed; run availability `unavailable`
   with reason `child_guard_failed`; existing root/child enforcement stays
   installed; cleanup per section 8 keeps the guard until confirmed absence.
5. Non-crawl tab: auto-attach remains `waitForDebuggerOnStart:false`; no extra
   command. Control that the default path did not change.
6. Detach/re-attach: after `chrome.debugger.onDetach` clears the session,
   `guard_status` returns `unavailable` `reason:"detached"`; after a re-attach
   bumps the epoch it returns `changed`. Neither navigates. Control: a tab that
   never detached still reports `active`.
7. `guard_end` after confirmed absence: the tab is removed first, absence is
   observed, the journal entry is written and the guard record/child
   bookkeeping are dropped at that moment; `guard_end` then performs only
   verification and idempotency.
   Assert (a) ordering - removal issued before the journal write, and journal
   write before any `guard_end`; (b) **zero CDP commands of any kind are sent
   after absence** (no `Fetch.disable`, no `runIfWaitingForDebugger`, no
   `setAutoAttach`, no attach attempt to a reused tab id); (c) local state is
   correct **before** `guard_end` is called - guard record, paused-child set
   and member tokens are already gone after absence; (d) repeating the
   identical `guard_end` returns `{ok:true,status:"closed"}` and the journal
   entry is `released`; (e) if `guard_end` is never sent, no live guard record
   remains.
   It does **not** assert a dead transport acknowledged `Fetch.disable` or an
   auto-attach restore, because a destroyed target cannot acknowledge anything.
8. `guard_end` while the tab is present is refused: if a live guard record
   exists for the tuple it returns `{ok:false, status:"changed",
   reason:"tab_present"}`, exactly as the section 4.1 enum requires, with no side
   effect. `reason:"journal_missing"` is returned **only** when neither a live
   guard record nor a closed journal entry matches. This includes the
   `closing`-and-present case: the guard is still live during `closing`, so the
   result is `changed`/`tab_present`, never `journal_missing`. In no case is a
   journal entry created, and no guard, child or lease state is modified.
9. `guard_begin` on an unleased user tab, foreign lease, non-ephemeral mark or
   stale `leaseGen` is refused with no guard installed.
10. `guard_begin` on an origin outside the operator allowlist is refused by
    policy before installation.
11. Cleanup with a same-owner mark change before reservation: no detach, no
    remove, `lease_replaced`.
12. Cleanup with a same-owner mark/reacquire during closing: rejected
    `cleanup_in_progress`; no replacement record to close.
13. **Every** non-absence removal outcome - rejection, synchronous throw,
    timeout, disconnect and a synthetic "unknown" - leaves the marker
    `closing`, keeps the guard and paused children installed, refuses a
    same-owner re-lease and reports `quarantined`; no case drops a guard or
    produces a `closed` result.
14. Removal confirmed absent: absence observation writes the journal and
    releases the live guard record/child bookkeeping before any `guard_end`;
    `guard_end` returns `closed`; no revival of the guard.
15. Worker restart: a fresh `TabLeases` hydrated from storage keeps `gen` and
    the `closing` marker; a replacement `G2` is neither granted before
    resolution nor detached later. The in-memory guard record and journal are
    gone, so a later `guard_end` returns `journal_missing`, and that is the only
    reported limitation - no live guard record survives the restart to leak.
16. `release` skips a tab with an active guard or `closing` marker, lists it in
    `kept` with its guard and quarantine intact (never `closed`, never
    detached), and `releaseClient` also leaves the persisted record in place so
    the tab cannot be re-leased. This is required behaviour for `release` and
    `releaseClient` globally, not an implementer option, because deleting the
    record would make a guard-active or quarantined tab leaseable again. Other
    tabs are untouched.
17. An ordinary client on another tab is unaffected during a reservation.
18. `tabs_close` on a guarded tab or a tab with a `closing` marker, without
    `expectedGen`, is refused `E_TAB_LEASED` and does not detach, remove or
    dispose anything; the guard stays installed. Control: the same call on an
    ordinary owned tab still behaves as today.
19. **Expired lease + live guard**: lease TTL passes while the guard is active.
    `purge` keeps the record; a different-owner `lease`/`claim` is denied
    (`E_TAB_LEASED`, unchanged shape) even though the TTL expired; the guard,
    Fetch memberships and paused children are unchanged; no close, detach or
    journal write occurs. Control: an ordinary unguarded expired record is
    still purged and claimable exactly as today.
20. Guard TTL: after expiry `guard_status` returns
    `unavailable` with `reason:"ttl_expired"` and the controller stops new
    work, while the live guard record, root/child Fetch memberships, paused
    children and `closing`/quarantine state are unchanged, and no `closed`
    result is produced.
21. Closed journal bounds: inserting a 33rd absence drops the oldest entry
    (whose guard record/child bookkeeping were already dropped at journal
    write) and a released-entry TTL drop expires an entry. For any dropped
    tuple, `guard_end` returns `unavailable` with `reason:"journal_missing"` -
    never a false `closed`. Owner/`guardId`/`leaseGen`/`closeId` mismatch
    returns `changed` (live record) or `unavailable` (no entry) and releases
    nothing. The journal never retains capture text, title, hrefs or artifact
    metadata.
22. `guard_end` cannot address a replacement tab that reused the old numeric
    `tabId`: with a mismatched `closeId`/`leaseGen` it returns `changed` or
    `unavailable` and sends no command to the new tab.
23. Audit observable: `guard_status` `active` returns monotonic `seq`, only the
    five defined phases, exactly the eight defined fields, full-length ids, and
    `truncated` only after 64 records; a record appears only after the real ack
    (never before an await); the array contains no URL/path/text/title/header/
    token/cookie; a tiny fixture with fewer than 64 records must be untruncated;
    owner mismatch returns no audit data; the audit is absent after absence and
    is never written into the closed journal. `parentSessionId` must equal the
    real emitting debugger session id and be `null` on `root_enable_ack`; any
    value derived from a name, alias, ordinal or URL is a failure, and a missing
    required field is a failure.

MCP tests:

24. Input validation: seeds outside origins, credentials, `file:`, >16 seeds,
    bad budgets, caller `owner`/`guardId`/`leaseGen`.
25. Concurrency 1, 2, 3: exactly N worker tabs (not one per page),
    deterministic commit order, shared global budgets, idle workers not
    created, no growth past N slots across 50 pages.
26. Capture isolation: crawl never reads or mutates the observation
    controller's `targets`; ordinary `observe` still has its 16 targets and is
    unaffected by a crawl, and an owner-wide forget still clears crawl pages.
    The crawl callbacks resolve the **current** store/generation through the
    owner facade after a forget, not a store captured earlier.
27. Frontier: depth, dedupe incl. in-flight, page cap, byte cap, rate,
    `complete:false` on partial.
28. Abort: cancel before navigation, during navigation, during capture; no
    store commit after abort; `ok:false`.
29. Guard tampering: fabricated `guardId`, mismatched `tabId`, stale
    `leaseGen`, stale `attachEpoch`; controller refuses to navigate. A forged
    `active:true` status cannot be produced because the controller only reads
    `guard_status` results; it never sends status to the extension.
30. Link revision boundary, two cases plus control:
    (a) **navigation before links start** - snapshot revision `R`, then a
    same-document navigation bumps `softSeq`, then `read_text observation:true`;
    `cachedRevision !== pre`, observation is `null`, no link is enqueued;
    (b) **navigation during the await** - `pre !== post`, observation is `null`;
    (c) positive control - unchanged revision yields
    `cachedRevision === pre === post === page.observation.revision` and links
    are accepted. Also assert that a `read_text` result whose
    `observation.revision` differs from the page capture revision is rejected at
    MCP even with equal `loaderId`, and that no caller-supplied revision or
    proof parameter exists.
31. Trusted capture: a snapshot result whose `observation.revision` is missing
    or whose identity is not `proven` is rejected; a snapshot whose revision
    changes during capture is rejected.
32. Admission: `put(input,{evict:false,maxAddedBytes})` refuses a candidate that
    would evict any prior entry, returns the store's existing `E_OBS_QUOTA`
    object, and mutates nothing (entries, blobs, refs, tombs, `evicted` counter
    all unchanged); the page is `retained:false` `reason:"quota"` and the prior
    entry is still readable. A candidate refused because its exact cost exceeds
    `maxAddedBytes` is refused by the same unchanged quota object, again with no
    mutation; the controller reports it `reason:"quota"` rather than guessing
    which limit fired, or reports `reason:"bytes"` only when it skipped before
    calling `put`. A successful call returns exact `bytes` equal to the store's
    measured added cost, and `budgetUsed.retainedBytes` equals the sum of those
    values. Normal `put(input)` still returns no `bytes` key and evicts exactly
    as before, and existing store expectations are unchanged.
33. Owner-wide forget aborts the run and returns static unavailable with no
    ids/text/title/url; no dangling artifact and no artifact metadata. A forget
    that lands after cleanup but before the outermost promise resolves still
    returns the static unavailable, never a `complete`/`partial` payload.
34. Two stdio owners: separate controllers, guards, stores; A's `crawlId` is
    not cancellable by B; B's forget does not clear A's results.
35. Time: work deadline excludes cleanup; hard return bound honored; elapsed
    vs workElapsed reported honestly.

Packaged live probe `test/live/crawl-guard.mjs`, scratch profile, packaged
extension, real Chrome, driven through the **production facade**
`startBridge().callToolExact("network"/"chrome_page", ...)` - never a mock:

P1. Denied top-level 302 to a denied origin: zero requests at that origin;
    same-origin redirect control completes.
P2. Denied script navigation and meta refresh: zero each.
P3. Denied iframe `src`: zero requests at the denied origin; the `audit`
    records the `document_deny` with its actual issuing `sessionId`.
P4. Allowed iframe whose script navigates to a denied origin: zero; for that
    child, `child_enable_ack` precedes `child_resume_ack` in `audit` seq order
    (not just "some enable happened").
P5. Nested iframe: zero; two child sessions each show their own
    `child_autoattach_ack` -> `child_enable_ack` -> `child_resume_ack`
    sequence, with a **real** parent linkage joined to actual
    `Page.getFrameTree` data, not to aliases or guesses. The mandatory join is
    `audit.targetId`: for the OOPIF fixture it must equal an **actual observed
    `frame.id`** in that real tree. `audit.frameId` may truthfully be `null`;
    a null `audit.frameId` alone is **not** a P5 failure when the `targetId`
    join is proven, but if `audit.frameId` is non-null it **must** equal that
    same `frame.id`. For the nested edge, `audit.parentSessionId` must resolve
    to the **actual parent audit session record** (a record really emitted for
    that parent session), and that parent record's mandatory `targetId` join
    must equal the child's real `tree.parentId`. When the event was emitted at
    root level, `parentSessionId` is `null` and the edge is taken from the
    actual tree root, never from an invented parent target. Nonempty ids,
    plausible-looking hex, alias mappings or ids copied from a sibling are
    insufficient: any actual mismatch in a required target/session/tree join is
    **NO_PASS**. `parentId` may be `null` (Chrome does not always supply a
    parent target id) and is not itself the proof. If a required
    target/session/tree join is unavailable (`Page.getFrameTree` missing, ids
    not exposed, audit truncated below the needed records), the result is
    **INCONCLUSIVE**, never a pass, and no id may be filled in or guessed to
    make it pass.
P6. Positive control, split into two claims (no child text provider in this
    slice):
    (a) **root page** text is captured through the root-only accepted snapshot
    (`frames:false`) with proven identity and retained;
    (b) the allowed child is **available and positively networked** - it loads,
    its requests are observed, the actual-network positive control succeeds, and
    the guard's `childSessions`/`denied` counters plus the OOPIF linkage match
    the `audit` records. No child page content is read or retained, and no
    claim is made that it could be.
P7. Cleanup: removal confirmed, then `guard_end`; assert the ordering
    (remove -> absence observed -> journal -> `guard_end`) and that **no CDP
    command is sent to the destroyed target after absence**. The probe does not
    assert a dead transport acknowledged disable or auto-attach restore and
    does not claim either. The tab is gone, the lease record is gone and the
    local guard record is gone. The probe reads and stores the `audit` evidence
    **before** closure; it never expects audit data in the closed journal.
P8. Record source SHA, artifact SHA, browser/extension version, per-session
    enable order and observed request logs.

QA's `test/live/crawl-child-guard-probe.mjs` is a platform-feasibility probe,
committed at `cb66a90` with its dated results. It does not replace P1-P7, which
require the packaged extension pairing path.

## 13. Acceptance commands

```
node --test test/unit/fetch-guard.test.mjs
node --test test/unit/lease-boundaries.test.mjs
node --test test/unit/read-text-revision.test.mjs
node --test mcp/test/crawl-controller.test.mjs mcp/test/crawl-guard.test.mjs mcp/test/obs-store.test.mjs
node --test test/integration/crawl-mcp.test.mjs
node test/live/crawl-guard.mjs
node scripts/gate.mjs
npm run package
node scripts/release-verify.mjs
```

Each is a separate scope; counts are never summed. A green gate is not a live
claim. Only the packaged live probe can establish zero denied-origin requests
through the real pairing path.

## 14. Availability gate and fallback

`ACTION_SPECS.crawl.ready` may flip to `true` only when, on the **same recorded
baseline and artifact**, all of the following are actually observed: registered
tests pass, MCP tests pass, packaged live P1-P7 pass, `gate` is 13/13, and
package plus release verify exit 0. If, at the time of that run, any gate is
red for a reason unrelated to this ADR (for example a missing local dependency
in `mcp/node_modules`), the record names the exact failing gate and the run does
**not** count as READY; there is no "green enough" substitution. The record
uses the existing baseline SHA and the produced artifact SHA; it does not name a
future commit and does not create an acceptance cycle that depends on an
unwritten hash. Candidate implementation may be merged and tested while
`ready:false`; only the readiness claim waits for full proof.

If any child probe fails, or the recursive paused handshake cannot be
implemented without changing non-crawl auto-attach behaviour:

- `crawl` stays `ready:false` and returns `E_OBS_UNAVAILABLE`
  `reason:"guard_unavailable"`;
- the `network` guard actions remain available for tests but crawl never
  navigates;
- no claim is made that single-child or no-child pages are safe;
- a top-level-only crawl would need a separate ADR, which this document does
  not authorize.

## 15. Consequences

Positive: one enforcement point for navigation; a child handshake that cannot
resume before its guard; guard and child memberships retained until the owned
tab is confirmed destroyed; per-run lease provenance with a real linearization
point and a quarantine that cannot be defeated by rejection or timeout; a
public crawl that reports `complete:false` and `ok:false` honestly and never
reports a guard-free surviving tab.

Negative: crawl is bounded but still navigates and can cause server-side
effects; workers and non-Document subresources remain uncontained; a dead MCP
host can leave a guarded tab installed until the tab closes or the debugger
detaches (guard TTL stops new run work but never removes enforcement); a
removal that is not observed absent keeps a tab quarantined with its guard
installed until absence is observed; after a real debugger detach or worker
crash the network guarantee is explicitly void, and only static denial plus
persisted quarantine recovery remain; a surviving guarded tab is not reusable
by its owner either, so a repeatedly failing removal can strand ephemeral tabs
until the user closes them; the default auto-attach path gains a branch that
must be covered by a control test; the legacy budget has only 678 strict usable
bytes.

Rejected alternatives: enabling `waitForDebuggerOnStart:true` globally;
comparing owner strings after an await; releasing a reservation on a timeout;
treating a rejected `chrome.tabs.remove` as settled and ending the guard;
clearing `closing` because the tab is present; ending the guard or detaching
before confirming destruction; requiring `requireTab` for a guard action that
must run after the tab is gone; asserting that a destroyed target acknowledged
`Fetch.disable`; expiring a guard record to end live enforcement; treating
`read_text`'s enumerator as a trusted extractor provider; accepting a link read
whose cached capture revision differs from the page capture; estimating
admission with `candidateBytes + metadataMargin` instead of an exact
non-evicting store write; storing a candidate then evicting an earlier entry for
output size; a HEAD preflight; post-navigation URL checks; treating
`waitForDebuggerOnStart` alone as network containment; and any crawl that
navigates before the guard acknowledgement.

## 16. Approved legacy planning amendment (2026-11-10)

On 2026-11-10 the user explicitly approved a wider **planning** ceiling for the
legacy (`lib/**/*.js`) budget while keeping the aggregate total unchanged. The
approval, quoted exactly and in full, is: *"Duyệt legacy 200 KiB, tổng giữ
400 KiB"*. This section is a budget-scope amendment only: it supersedes the
**legacy 190 KiB planning figures** in sections 11 and 15 for future source
work, and it changes **no** behaviour contract anywhere in sections 1-15. The
shipped gate is untouched by this approval - `scripts/gate.mjs` still enforces
legacy 190 KiB / total 400 KiB, and nothing in this ADR authorizes editing those
constants. The numbers in sections 11 and 15 remain valid historical
measurements against the 190 KiB cap and are not rewritten.

| Scope | Planning cap (approved) | Strict maximum | Actual gate today | Status |
|---|---|---|---|---|
| legacy `lib/**/*.js` | 200 KiB = 204800 B | 204799 B | 190 KiB = 194560 B | planning only, gate unchanged |
| aggregate `lib/**/*.js` + `*.mjs` | 400 KiB = 409600 B | 409599 B | 400 KiB = 409600 B | unchanged in both scopes |

Planning source work under 200/400 may continue **only after** root commits this
documentation change and explicitly resumes implementation, and it must still
**stop and return** if legacy gzip reaches or exceeds 204800 B or total gzip
reaches or exceeds 409600 B. The frozen partial candidate, measured at 113 files
/ 56 `.js` files, is **195259 B legacy / 389357 B total**, leaving strict usable
headroom of **9540 B / 20242 B** under the planning caps. Those two figures are
a **partial checkpoint measurement**, not a final candidate, not a release
projection and not a PASS. No claim is made here that the old 190 KiB size gate
is or will be green for this work: it is expected to fail at 195259 B, and that
failure can only be resolved by a separate verified constants chore **after**
the scoped product tests, a frozen final measurement and an independent review
have completed at 200/400 planning; root's full 13-gate run, artifact and live
acceptance follow that chore. This amendment relaxes no guard, lease, owner
authority, fence, rate limit, timeout, raw per-file cap, the 97-tool surface or
the 6 permissions, and it does not flip `crawl.ready` to `true`. No future
artifact or commit hash is asserted; the only SHA named here is the accepted
design commit `94003e1`.

## 17. Audit parent-linkage amendment (2026-11-10)

This section is a **documentation-only contract correction**. It fixes the audit
observable to the eight fields listed in section 4.1 by adding
`parentSessionId`, and it tightens P5 so the nested parent edge is proven from
real Chrome data instead of assumed. It changes no code by itself, no cap, no
timeout, no permission, no owner/lease authority, no fence, and it does **not**
flip `crawl.ready`.

**Field definition.** `parentSessionId` is the real debugger session id that
emitted the `Target.attachedToTarget` event for that child - the outer event
`sessionId` (the parent transport) delivered to the extension event listener. It
is `null` when the event was emitted on the root tab transport, and therefore
`root_enable_ack` always carries `parentSessionId:null`. It is never inferred
from a session name, target name, frame URL, element alias, DOM position or
ordinal, and it is stored at full exact length, never a prefix. `parentId`
remains the parent **target** id and may be `null` when Chrome supplies none; it
must not be synthesized from `parentSessionId`.

**Phase set unchanged.** There are still exactly five public audit phases:
`root_enable_ack`, `child_autoattach_ack`, `child_enable_ack`,
`child_resume_ack`, `document_deny`. No sixth "failure ack" phase is added. A
guard-record failure such as root auto-attach failure may be recorded privately
on the record (the `unavailable` reason), but it is not part of the public
five-phase ack audit and cannot appear as an audit phase.

**Bounding unchanged.** 64 records, the 24 KiB hard byte bound,
`truncated:boolean`, monotonic `seq`, append-only-after-ack, no URLs/paths/
queries/text/titles/headers/tokens/cookies/page artifacts, dropped with the
guard record on absence, and never written into the closed journal - all
exactly as in section 4.1. Capture, dedup, owner, lease, child cap and ACK
ordering rules elsewhere in this document are untouched.

**P5 join protocol.** P5 passes only when the probe reconciles the child audit
records with the **actual** frame tree it observed:

1. Capture `Page.getFrameTree` (or the equivalent real frame/target inventory)
   for the same tab at probe time and retain it as evidence.
2. For each child record, the **mandatory** join is `audit.targetId`: for the
   OOPIF fixture it must equal an actual observed `frame.id` in that real tree.
   `audit.frameId` may truthfully be `null` (the attach event does not always
   carry one); a null `audit.frameId` alone is not a failure when the
   `targetId` join is proven, but if `audit.frameId` is non-null it must equal
   that **same** `frame.id`. No alias-to-frame mapping is allowed as proof.
3. For the nested edge, follow `audit.parentSessionId` to the **actual parent
   audit session record** (a record really emitted for that parent session),
   and require that parent record's mandatory `targetId` join to equal the
   child's real `tree.parentId`. When the event was emitted at root level,
   `parentSessionId` is `null` and the parent edge is taken from the actual
   tree root edge - no invented parent target is accepted.
4. Nonempty ids, plausible-looking hex, or ids copied from a sibling are not
   sufficient. A record whose `parentSessionId` does not resolve to the actual
   emitting parent session, or whose ids do not reconcile with the real tree,
   fails P5.
5. If the linkage cannot be observed (frame tree unavailable, ids not exposed
   by the platform, audit truncated below the needed records), the result is
   **INCONCLUSIVE**, not a pass. No id may be filled in, guessed, or taken from
   a previous run to make P5 pass.

`parentId` may legitimately stay `null` in real Chrome; P5 relies on the joined
`targetId`/`frameId` and the emitting `parentSessionId`, so a `null` `parentId`
is not by itself a P5 failure and a non-`null` one is not by itself a P5 pass.

**Status and history.** The implementation is currently **under correction**;
this amendment records the accepted contract only and claims no PASS, no READY,
no release and no live result. Any earlier field set or P5 wording is retained
as history and is **not** retroactively a pass: a prior implementation carrying
a different field set or an unverified parent edge was never accepted by this
section and must not be reported as one. P5, and every other acceptance item,
still requires a fresh independent review of the concrete diff and a real
packaged live run. No artifact or future commit hash is asserted here.
