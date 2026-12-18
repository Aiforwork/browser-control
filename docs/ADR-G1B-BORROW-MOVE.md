# ADR - G1b explicit borrow / move / return (BR15)

> **Implementation status update (2026-11-26, `org/main` @ `90d1b4b`):** Waves 1–3 of this ADR are now **ACCEPTED and IMPLEMENTED** across `lib/leases.js` (`LEASE_SCHEMA_VERSION = 2`), `background.js`, `lib/dispatch.js`, `lib/tools.js`, `lib/tools/tabs.js`, `lib/tools/navigation.js`, `popup.html`, `popup.js`, `lib/popup-helpers.js`, and `mcp/src/index.js`, and verified against live Chrome (`Chrome/158.0.8127.38`). The ADR text below retains its original pre-implementation baseline citations (`861572c`) for architectural traceability.
>
> *(Original ADR header: Status: DESIGN ONLY at baseline `861572c`.)* This record answers the BR15
> requirement, which asks for an ownership ADR **before** implementation
> ([PLAN-BROWSER-COMPLETION.md](PLAN-BROWSER-COMPLETION.md) L20). No runtime file was changed for
> this document, no test was added, no Chrome was started, and no borrow capability exists in the
> product today. Every statement about current code below carries a `file:line`; anything I could not
> establish is written as **chua xac dinh** instead of guessed.
>
> Repository: worktree `br15-g1b-borrow-adr-20261124`, branch
> `feat/br15-g1b-borrow-adr-20261124`, HEAD `861572c`.
> Companion plan: [PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md) G1 (L166-205).
> Error ledger: [ERROR-REGISTRY.md](ERROR-REGISTRY.md), BR15 ADR-stage entry.

## 1. The problem

### 1.1 What exists today

A tab has exactly **one** owner. The owner is a `clientId` string stored on the lease record, and
every lease is persisted as `{v:1, leases}` under `LEASE_STORAGE_KEY`
(`lib/leases.js:2`, `lib/leases.js:4`). The record is
`{tabId, clientId, createdAt, renewedAt, expiresAt, ttlMs, mark, gen, closing}`
(`lib/leases.js:16`), where `mark` is one of `deliverable | handoff | ephemeral`
(`lib/leases.js:1`).

Enforcement is real, not advisory: the shared `o()` guard resolves the tab, awaits hydration, then
calls `assertAccess(id, clientId)` and every `requireTab` tool goes through it
(`lib/tools.js:39`; that `o()` body contains `await leases.ensureLoaded?.();leases.assertAccess(...)`).
`assertAccess` throws `E_TAB_LEASED` with `details.owner` when the caller is not the owner
(`lib/leases.js:19`, message built at `lib/leases.js:58`).

There is **no** borrow concept anywhere in the source. There is also no move primitive: `git grep`
for `tabs.move`, `onMoved`, `onAttached`, `onDetached`, `windows.onRemoved` in shipped `*.js`
returns **zero** matches. The only **tab/window** lifecycle listener is `chrome.tabs.onRemoved`
(`background.js:270`); the other listeners in the tree are unrelated
(`chrome.debugger.onDetach` at `lib/cdp.js:3`, `chrome.storage.onChanged` at `lib/config.js:6`,
plus runtime/alarm listeners at `background.js:254`, `background.js:257`, `background.js:260`,
`background.js:688`).

### 1.2 Why a second client would want it

The honest answer is that **this ADR is requirement-driven, not demand-driven.** I found no observed
user request, no bug report and no support log in this repository asking for borrow. What I found is:

- BR15 itself, which names the four conditions up front
  ([PLAN-BROWSER-COMPLETION.md](PLAN-BROWSER-COMPLETION.md) L20).
- A prior decision that G1b is a **separate ADR** and that it "moves the user's tab"
  ([PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md) L203-205).
- A feature-parity root: `TabScope` / `TabBorrowParams` / `TabReturnResult` were written down against
  Tencent/BrowserSkill, together with the warning that today's lease is a TTL+mark lock with no user
  confirmation and no index restoration, and must not be described as borrow/return
  ([REPO-FEATURE-BACKLOG.md](REPO-FEATURE-BACKLOG.md) L162, L199-202, L639-649).

So the use case this ADR designs for is the one implied by those documents: **a client needs to act
on a tab whose live state it cannot recreate** - logged in, half-filled form, a scroll position the
user is looking at - and the only alternative today is to ask the user to open an equivalent tab
manually. Borrow means: take control of *that existing tab* for a bounded window, then give it back
where it was.

There is a partial, dangerous imitation of this already shipped. `tabs_open` can "reuse" a tab by
navigating it (`lib/tools/navigation.js:4`, the `_S` / `_U` branch, guarded by
`leases.assertAccess(rId,_O)` in the same line). That path keeps the tab but destroys the document,
and it is a different operation with a different cost. Borrow must not be confused with reuse.

### 1.3 Why `release` + `lease` is not a substitute

`release(tabId, clientId)` deletes the record and returns `{released:true}`
(`lib/leases.js:20`). Then `lease()` would mint a **new** record. What is lost:

- **`gen`.** A fresh record rotates the generation. `gen` is the fence token consumed by
  `reserve`/`reserveDurable` (`lib/leases.js:20`, `lib/leases.js:24`) and by
  `tabs_close`'s `expectedGen` branch (`lib/tools/tabs.js:19-20`). `cleanup` additionally hands
  `gen` to its `closeTab` callback and gates that callback on `stillOwned`/`owns`, which compares
  record identity, `clientId` and expiry - not `gen` itself (`lib/leases.js:18-19`). Rotate the
  generation and every in-flight operation of the original owner becomes `lease_replaced` /
  `stale_reservation` - a silent denial in the middle of a close.
- **snapshot state.** `SnapshotStore` entries are keyed per `clientId`+`tabId` with their own TTL
  (`lib/refs.js:8`). The `release` tool path drops them wholesale with
  `store.invalidateClient(owner)` (`lib/tools.js:41`, implementation at `lib/refs.js:8`), while
  `cleanup` keeps the tab for `deliverable`/`handoff` marks and closes or drops only
  `ephemeral` ones (`lib/leases.js:19`). A release+lease round trip therefore destroys every
  snapshot that client held, not just the borrowed tab's.
- **`createdAt` and the closing marker.** `createdAt` is carried only while the record survives
  (`lib/leases.js:16` uses `cur?.createdAt??now`), and a `closing` marker plus its `unresolvedAt`
  quarantine exist only on a live record (`lib/leases.js:24`, `lib/leases.js:44`). Deleting the
  record destroys both.

That is exactly the class of defect BR14 froze as `GAP-BR14-01`: a cold `lease()` overwriting a
durable owner and rotating its generation was measured as a real theft
(ERROR-REGISTRY.md, GAP-BR14-01 entry and its closure note). Borrow must not re-create that shape
under a nicer name.

### 1.4 The risk if this is designed badly

Two clients driving one tab is the highest-cost failure this product can produce, and it is a
correctness failure, not a policy one:

- Both clients hold a snapshot of the same document. `ref = e<backendNodeId>` resolution is per
  `clientId` (`lib/refs.js:8`), so client B can resolve a ref B captured while client A is
  mid-navigation. The ref identity checks (`assertRefIdentity` in `lib/tools.js:39`) compare document
  identity per *snapshot*, not per *operator*, so a still-valid identity does not prove the two
  operators intended the same thing.
- Both clients can reach pointer and keyboard tools on the same tab. Interleaved `click` + `type`
  produce a page state that neither client's post-condition describes.
- Focus. `tabs_activate` calls `chrome.windows.update(info.windowId,{focused:true})`
  (`lib/tools/tabs.js:6`) and `tabs_open` can create a whole separate window
  (`lib/tools/navigation.js:4`, the `agentWindowIsolation` / `iso` path with
  `chrome.windows.create`). A borrow that activates the borrowed tab can steal focus from the user
  while the user is typing somewhere else.

So the design target is not "allow two owners", it is "**transfer the right to dispatch, for a
bounded window, with exactly one dispatcher at a time**".

## 2. Baseline facts this design is built on

| Fact | Evidence |
|---|---|
| `gen` is a random hex id, minted per record | `lib/leases.js:3` (`crypto.randomUUID().replace(/-/g,"")`) |
| `gen` rotates on owner change **or mark change**, else it is preserved | `lib/leases.js:16` (`const rotate=!cur\|\|cur.clientId!==String(clientId\|\|"default")\|\|mark!==cur.mark;` then `gen:rotate\|\|!cur?.gen?gen():cur.gen`) |
| A foreign owner is refused at `lease()` before any write | `lib/leases.js:16` (`if(cur&&cur.clientId!==clientId)throw this.conflict(cur,now);`) |
| Same-owner renewal keeps `gen` | `lib/leases.js:16` (rotate is false) |
| Ownership is enforced on every `requireTab` tool | `lib/tools.js:39` (`o()` → `ensureLoaded` → `assertAccess`) |
| `release` refuses a non-owner without writing | `lib/leases.js:20` (`reason:"not_owner"`) |
| `cleanup` branches on `mark==="ephemeral"` to close vs release | `lib/leases.js:18-19` (`const owns=()` at 18, `if(l.mark==="ephemeral")` at 19) |
| `tabs_close` with `expectedGen` also requires `mark==="ephemeral"` | `lib/tools/tabs.js:19` |
| `reserve` / `reserveDurable` are **owner-blind** (no `clientId` parameter) | `lib/leases.js:20`, `lib/leases.js:24` (GAP-BR14-02, still OPEN) |
| Persistence serialises the whole record | `lib/leases.js:4` (`_snapshot`: `leases[k]={...l}`) |
| Hydration rebuilds the record **field by field, whitelist only** | `lib/leases.js:4` (`ensureLoaded` → `this.map.set(key,{tabId,clientId,createdAt,renewedAt,expiresAt,ttlMs,mark,gen,closing})`) |
| Absence has exactly one authoritative path, and it defers before hydration | `lib/leases.js:29` (`_absence`), `lib/leases.js:35` (`onTabRemoved`), `lib/leases.js:10` (`_deferrable`) |
| Only `tabs.onRemoved` is subscribed today | `background.js:270` |
| Tab identity is `tabId`; `windowId` is read but never stored on a lease, and `leases.js` has no `index` or `windowId` at all | `lib/tools/tabs.js:3` (`tabs_list` returns `windowId`); `lib/leases.js` contains no `index`/`windowId` token (grep: 0 hits); the only `index` in `lib/refs.js` is the snapshot entry ordinal (`lib/refs.js:6`, `lib/refs.js:8`) |
| `confirm:true` as a consent mechanism is **caller-supplied** | `lib/policy.js:2` + `lib/policy.js:20` (`args.confirm!==true`); same pattern at `lib/tools/device.js:121-122` |
| Caps are 240 / 480 KiB | `scripts/gate.mjs:328-329` |
| Chrome needs no extra permission for `tabs.move` / `chrome.windows.*`; the `"tabs"` permission only unlocks `url`/`pendingUrl`/`title`/`favIconUrl` | Chrome Tabs API reference (Permissions section) and Windows API reference (Permissions section); repo already declares `tabs` at `manifest.json:7-14` |
| `chrome.storage.session` is in-memory and is **cleared** when the extension is disabled, reloaded, updated, or the browser restarts | Chrome Storage API reference (Session section) |
| `tabs.onMoved` fires for a move **within** a window and is **not** fired for a cross-window move | Chrome Tabs API reference (`onMoved`) |
| Cross-window moves surface as `onDetached(tabId,{oldWindowId,oldPosition})` then `onAttached(tabId,{newWindowId,newPosition})` | Chrome Tabs API reference (`onDetached`, `onAttached`) |
| A window close reports per-tab `onRemoved(tabId,{isWindowClosing:true,windowId})`, and `windows.onRemoved(windowId)` fires for the window | Chrome Tabs / Windows API reference |

Two baseline facts decide several sections below, so I separate them:

**(i) A new record field survives `_persist` but is silently dropped by hydration.** `_snapshot`
spreads the record (`lib/leases.js:4`), but `ensureLoaded` reconstructs a fixed field list
(`lib/leases.js:4`). Any borrow metadata added to the record is therefore durable in one direction
only, and would vanish on the first service-worker restart **without any error**. This is not a bug
today; it is the trap this design has to avoid.

**(ii) "Persisted" here means across a service-worker restart, not across a browser restart.**
The backing area is `chrome.storage.session` (`lib/leases.js:4` `_storageArea()` uses
`globalThis.chrome?.storage?.session`), and that area is dropped on browser restart, extension reload
and update. BR14's restart fixture is explicitly a fresh instance over already-durable bytes, with no
real service-worker termination claimed (ERROR-REGISTRY.md, BR14 restart section, "the restart fixture
is a fresh `TabLeases` ... constructed after the durable payload already exists").

## 3. The four mandatory conditions

### 3.a One confirmation

**Decision: the confirming party is the human user, through an extension-page capability, and the
agent cannot manufacture it.**

Rationale, from this repository's own precedent: every existing "confirm" in the product is a
boolean the *caller* supplies - `args.confirm!==true` at `lib/policy.js:20`, the same shape at
`lib/tools/device.js:121-122` for a destructive window close, and `session_import` before it writes
cookies (`lib/tools-session.js:3`). For a destructive in-page action that boolean is a usable
speed bump. For **moving the user's tab** it is worthless as consent: the agent that wants the tab is
the party that would set the flag. BR15 says "one confirmation", not "one boolean"; I read it as one
**user** confirmation, once per borrow, not once per resume.

Mechanism:

1. A user-facing surface (the popup, an extension page) mints a **borrow grant**: a random
   single-use token stored in the same session area as the leases, bound to
   `{grantId, tabId, requesterClientId, ownerClientId, ownerGen|null, expiresAt, usedAt:null}`.
   `ownerGen` is `null` when the tab is unleased.
2. The agent must present `borrowGrant` on the borrow call. The borrow handler compares the grant to
   the record **as it is at that moment** and marks `usedAt` before any move, so a replayed token
   cannot borrow twice and a grant minted for `ownerGen` X cannot borrow a record that has since
   rotated to Y.
3. Grant TTL is short and bounded. I set **60 s** as the planning default because the only prior art
   in the repo's research is a 60 s `confirmation_timeout_ms`
   ([REPO-FEATURE-BACKLOG.md](REPO-FEATURE-BACKLOG.md) L174); the exact constant is an implementation
   parameter, not an architecture decision.
4. Refusal is `E_CONFIRM_REQUIRED` (already defined at `lib/errors.js:1`, already mapped to a popup
   badge at `lib/popup-helpers.js:15`) with
   `details.reason:"borrow_confirmation_required"`, `details.tabId`, `details.owner`,
   `details.grantRequired:true`. **No new error code is introduced by this ADR.** The refusal
   performs **zero** record writes, zero `chrome.tabs.move`, zero facade change.

Why a grant token rather than a confirm argument: the token is minted in a context the agent cannot
drive (an extension page acting on a click), it is bound to a specific tab **and** a specific
generation, and it is single-use. A boolean satisfies none of those three.

Corollary, and a real consequence of "one confirmation": there is **no** second confirmation on
resume, on retry, or on the return leg. If the tab is still borrowed and the caller asks for
permission twice, the second call is satisfied by the same live grant (idempotent while unused, and
a distinct `borrowId` while borrowed). Anything that would require asking the user a second time is
out of scope for this design and belongs to whichever later slice changes the state machine.

### 3.b Generation

**Decision: borrow does NOT rotate `gen`. The record keeps the owner's `gen` for the whole borrow
cycle, and the borrower is distinguished by a separate, expiring `borrow` sub-record.**

The reasons are specific to this codebase:

- `gen` is not an "access token", it is the **record's identity across a replace**. Rotation at
  `lib/leases.js:16` is the same expression that encodes "owner changed or mark changed". Making
  borrow rotate `gen` would make the code say the owner changed - the exact semantics GAP-BR14-01 was
  raised and fixed for. A borrower is not a new owner.
- `gen` is consumed as a fence by `reserveDurable`, `confirmClose`, `cleanupResolve`
  (`lib/leases.js:24`, `lib/leases.js:44`, `lib/leases.js:52`) and by `tabs_close`'s crawl branch
  (`lib/tools/tabs.js:19-20`). Rotate mid-borrow and every one of those in the original owner's hand
  turns into `lease_replaced` or `stale_reservation` — an in-flight close becomes a quarantine that
  nobody asked for.
- If `gen` were rotated, "the old owner loses access immediately" would be true - and that is
  precisely **not** the intent. The intent is a *time-bounded, reversible* hand-off. A rotation is
  irreversible without the user acting again.

So, with `gen` unchanged, how are two operators distinguished? Three keys, all mine to state:

1. **`borrow.token`** - a fresh random value, minted at grant acceptance, never equal to `gen`, never
   derived from it. Every operation performed under borrow must present it. It is a *capability for a
   dispatch window*, not an ownership claim.
2. **`borrow.expiresAt`** - a hard TTL, independent of the lease TTL. A borrow cannot outlive it, and
   cannot be extended by renewing the lease.
3. **Single-borrower exclusivity** - the record accepts at most one active `borrow` object. A second
   borrower is refused with `E_TAB_LEASED` / `reason:"already_borrowed"`. There is no queue and no
   preemption; a refused client retries later or asks the user again.

Additionally, and this is the part that protects "khong lam sai":

- While `borrow` is active, **the owner keeps read and loses new dispatch**. Any *new* mutating
  operation from the owner is refused with `E_TAB_LEASED` / `reason:"borrowed"`. The fence is applied
  **before** dispatch, per the established rule that an already-issued CDP command cannot be
  cancelled and must be reported as unknown rather than assumed not to have happened
  ([PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md) L195-197; the same doctrine as BR14 guarantee G6).
  This ADR does not claim a in-flight owner command is recalled — it claims no *new* one starts.
- `borrow` must never expose `gen` to the borrower and must never accept a borrower-supplied `gen`.
  See §5 for why this is load-bearing given GAP-BR14-02.

### 3.c User-move check

Chrome gives us the events we need, and the repository subscribes to none of them today.

| Event | Fires when | Repo today |
|---|---|---|
| `chrome.tabs.onMoved(tabId,{fromIndex,toIndex,windowId})` | moved **within** a window; not fired for cross-window moves (per Tabs API reference) | not subscribed |
| `chrome.tabs.onDetached(tabId,{oldWindowId,oldPosition})` | tab leaves a window | not subscribed |
| `chrome.tabs.onAttached(tabId,{newWindowId,newPosition})` | tab arrives in a window | not subscribed |
| `chrome.tabs.onRemoved(tabId,{isWindowClosing,windowId})` | tab closed; `isWindowClosing` true when the window closed | subscribed, `background.js:270` |
| `chrome.windows.onRemoved(windowId)` | window closed | not subscribed |

**Decision: a user-move is authoritative and is never undone. The borrow is `forfeited` with the
restore right void.**

At grant, the borrow records the restore target:
`original = {windowId, index, prevTabId, nextTabId}`. The neighbour ids exist because a bare index is
not a position: closing an unrelated tab earlier in the strip shifts every index by one, which is not
a user move and must not void a restore.

Rules:

- `onMoved` for the borrowed tab, or `onDetached`/`onAttached` for it, before return ⇒ mark
  `movedObserved:true` and transition to `forfeited` with `reason:"user_moved"`. Return then reports
  `returned:false, movedByUser:true`, performs **no** move, and does not close the tab.
- `onRemoved` for a *different* tab in the same window between grant and return ⇒ the expected index
  shift. Restore is still allowed, and must be computed against the recorded neighbour ids, not the
  raw index. If neither neighbour can be found (both gone), restore is **not** attempted and the
  borrow reports `returned:false, reason:"position_unknown"` — an honest unknown, not a guess.
- `onRemoved` for the borrowed tab ⇒ this is absence, not a move. It goes through the single
  authoritative path (`lib/leases.js:35` → `_absence`, `lib/leases.js:29`) and the borrow simply
  disappears with the record. No separate cleanup path may be invented for borrow.
- Chrome itself refuses a move while the user is dragging a tab ("Tabs cannot be edited right now
  (user may be dragging a tab)"). The Tabs API reference demonstrates this as an expected, retryable
  condition. This ADR's rule: a move refused that way is a **user-move signal**, so the borrow is
  `forfeited` with `reason:"move_refused_by_browser"` and is **not** retried in a loop. Retrying a
  move the browser refused is how a tool ends up fighting a dragging human.

Focus: a borrow must not activate the tab as a side effect. `tabs_activate` currently calls
`chrome.windows.update(...,{focused:true})` (`lib/tools/tabs.js:6`), and `tabs_open` gates activation
on `preventFocusSteal` (`lib/tools/navigation.js:4`). Borrow inherits that gate and adds nothing;
it must never focus a window on the user's behalf.

### 3.d Vanished-window fallback that keeps the existing tab

Two cases must be separated, because only one of them can keep a tab.

**Case 1 - the window is gone but the tab still exists.** This is why the requirement says "preserving
the existing tab": the tab is a live object with an id, a document, and possibly an attached debugger.
It has left the original window (typically via `onDetached`, so the user dragged it out, or the tab was
reattached elsewhere). Fallback rule:

1. `chrome.windows.get(original.windowId)` fails ⇒ set `windowGone:true`.
2. `chrome.tabs.get(tabId)` **succeeds** ⇒ the tab is preserved **where it is**.
   `windowId`/`index` in the report are the *current* ones from Chrome, not the recorded ones.
3. Report `fallback:true, windowGone:true, createdReplacement:false, returned:false`.
4. **Never** `chrome.tabs.create` a replacement, **never** `chrome.tabs.remove` the survivor, and
   **never** move it into a guessed window. There is no "best" window to choose, and choosing one is
   a user-visible side effect nobody consented to.
5. Preserve state: the lease record (`clientId`, `gen`, `mark`), the `SnapshotStore` entries for that
   `clientId`/`tabId` (`lib/refs.js:8`), and the CDP attachment/session generation. Concretely, the
   fallback must not call `clearTab` (`lib/leases.js:57`), must not call `store.forgetTab`, and must
   not call `M.disposeTab` — all three are what `tabs_close` uses when a tab really is gone
   (`lib/tools/tabs.js:29`, `lib/tools/tabs.js:36`), and all three are exactly wrong here.

**Case 2 - the tab is gone with the window.** `onRemoved` with `isWindowClosing:true` means the tab
died with its window. There is nothing to preserve, and "fallback" must not become resurrection.
The existing absence path already handles it (`background.js:270` → `ensureLoaded` →
`leases.onTabRemoved` → `_absence`). The borrow reports `tabGone:true, createdReplacement:false`.
Recreating the tab, reloading its URL, or restoring its session is **out of scope** and would be a
different feature with a different consent story.

Ordering between `tabs.onRemoved(isWindowClosing:true)` and `windows.onRemoved` is **chua xac dinh**:
the reference documents both events but not their relative order, and this repository has never
observed either. The design therefore must not depend on which lands first — the borrow falls back to
"ask Chrome for the current truth" (`chrome.windows.get`, `chrome.tabs.get`) instead of inferring from
event order. Wave 1 must probe the real order before any code relies on it (§6).

## 4. State machine

Per lease record. `owned` is the only state that exists in the product today.

```
   owned ──request──► borrow-requested ──accept──► borrowed ──return──► returned
                              │                       │                    │
                              │                       │                    ▼
                              ▼                       ▼                  owned
                           refused                forfeited
                         (no write)          (no move back; the
                                              record stays owned)
```

`returned` is a **transient result state**, not a resting state: the record is `owned` again the
moment the return is reported. `borrow-requested` is likewise transient and is never persisted.
`forfeited` is terminal for that borrow cycle (the restore right is gone), not for the record. The
record can leave `owned` only by `release`/`cleanup` or by confirmed absence; neither is a borrow
transition.

| Transition | Preconditions | Writes | Terminal state |
|---|---|---|---|
| `owned → borrow-requested` | caller authenticated as a `clientId`; grant token presented; tab exists (`chrome.tabs.get`); record hydrated (`ensureLoaded`) | none | transient, in-memory only |
| `borrow-requested → borrowed` | grant matches `{tabId, requesterClientId, ownerClientId, ownerGen-or-null, unused, unexpired}`; record's `gen` equals `ownerGen` (or `null` for an unleased tab); no `closing`; no active guard; no existing `borrow` | `borrow:{token, clientId, grantId, startedAt, expiresAt, original:{windowId,index,prevTabId,nextTabId}, movedObserved:false}`; mark grant `usedAt`; **`gen` unchanged** | `borrowed` |
| `borrow-requested → refused` | any precondition fails | **none** | `owned` / `refused`; `E_CONFIRM_REQUIRED` or `E_TAB_LEASED` |
| `borrowed → owned` (returned) | `borrow.token` presented; borrow not expired; `movedObserved===false`; `chrome.tabs.get` succeeds; recorded neighbours still anchor the position, or the tab is already at `original.index` | clears `borrow`; restore move if needed; `gen` unchanged | `owned`, owner unchanged |
| `borrowed → owned` (returned, no move needed) | as above and the tab is already at `original.windowId`/`index` | clears `borrow` only | `owned` |
| `borrowed → forfeited` | `onMoved` / `onDetached` / `onAttached` for the tab; or borrow deadline; or browser refused the move; or the owner revoked the lease; or **restart with an unverifiable borrow** | clears `borrow`; writes `forfeited:{reason,at}` (reason in-memory or in a bounded list) | `owned` (if the record survives) with no restore right |
| `borrowed → (record deleted)` | `onRemoved` confirmed absence | none by the borrow path; `_absence` owns it (`lib/leases.js:29`) | tab gone |
| any → `refused`, no record | `guardActive` true (`lib/leases.js:4`), or `closing` set (`lib/leases.js:24`) | **none** | unchanged |

Extra invariants:

- `borrow` is impossible while `closing` is set, and impossible on a guard-active tab. The guard's
  purpose is that the tab must end by observed absence first (`lib/leases.js:4` guard comment,
  `lib/leases.js:14-16`). A borrow would be a third party writing to a tab in that state.
- `borrow` is impossible on a `mark==="ephemeral"` tab that is crawl-owned: `tabs_close`'s
  `expectedGen` path requires that mark (`lib/tools/tabs.js:19`), and a borrow that changed it would
  silently convert a crawl tab into something the crawl's cleanup will not close.
- Return is **best effort and always reports the truth**. `returned:true` only when the tab is
  observably back at the recorded position. Otherwise `returned:false` with a reason. No "success"
  is reported for a move that was skipped.

### Persistence: what survives, what does not

| State | Persisted? | Where | Survives SW restart? | Survives browser restart? |
|---|---|---|---|---|
| `owned` record | yes | `chrome.storage.session`, key `oc:leases:v1` (`lib/leases.js:2`, `lib/leases.js:4`) | yes (hydration) | **no** — session area is cleared |
| `borrow` object | **only if hydration is extended** | same payload | yes, *if and only if* the hydrate whitelist at `lib/leases.js:4` learns the field | **no** |
| `borrow.token` value | same as above | same payload | same | no |
| `forfeited` reason | implementation choice; must not grow without bound | — | — | no |
| `borrow-requested` | **no, never** | in-memory only | no | no |
| in-flight restore / pending move | no | in-memory only | no | no |
| tombstones (`this.closed`) | no, capped at 64 (`lib/leases.js:30`) | in-memory | no — BR14 G7 proves a replayed close is `quarantined`, never `closed` | no |

The load-bearing consequence: **a borrow that cannot be re-verified after a restart must be
forfeited, never re-applied.** `gen` is restored from durable bytes (BR14 G1), but `windowId`,
`index` and neighbour identity are browser-session facts. Rehydrating a borrow and moving a tab on
that basis would move a tab the user may have moved themselves while the worker was asleep. This is
the borrow-specific form of the rule already written for G1b: "restart rehydrates and never steals"
([PLAN-BROWSER-NEXT.md](PLAN-BROWSER-NEXT.md) L544).

## 5. Dependency on the BR14 gaps

This section exists because borrow's safety is entangled with two gaps that are **not closed in this
tree**.

**GAP-BR14-01 - `lease()` had no defer fence.** Status today: **fixed on
`feat/br14-restart-recovery-20261124`, commit `9b30403`, not present at HEAD `861572c`.** Verified
mechanically: `git merge-base --is-ancestor 9b30403 HEAD` returns exit 1 in this worktree, and in
`lib/leases.js` here `_loadedOnce` appears only at lines 4 and 10 and `_deferrable` only at 10 and 35,
while the `lease()` body is lines 13-16 with no reference to either. The gap text lives
in the BR14 copy of the ledger (GAP-BR14-01 entry), not in this worktree's copy (`git grep GAP-BR14`
matches nothing here).

Impact on this ADR: the borrow accept step **must** hydrate before reading the record, exactly like
`o()` already does (`lib/tools.js:39`) and like `runTool` does (`lib/leases.js:57`). A borrow handler
that reads `this.map` cold would compare a grant against `undefined`, decide "unleased", and adopt a
tab that is durably owned — GAP-BR14-01 with a move attached, which is strictly worse than the
original gap because it relocates the tab as well. **Therefore: borrow must not be enabled before the
GAP-BR14-01 fix is merged, or it must re-implement the same fence locally.** I do not want two
implementations of the fence, so the merge-order requirement is the decision.

**GAP-BR14-02 - `reserveDurable` / `reserve` are owner-blind.** Status: **OPEN, in both trees.**
Both take `(tabId, expectedGen, kind)` with no `clientId` (`lib/leases.js:20`, `lib/leases.js:24`), so
a caller who knows `gen` can stamp a `closing` marker onto someone else's record. The measured impact
is denial, not transfer: the marker blocks `release` and blocks re-lease with `cleanup_in_progress`
until a positive absence resolves it. Reachability today is caller-side discipline: the only
production caller is `lib/tools/tabs.js:20`, reached after `o()` asserted access.

Impact on this ADR, stated plainly:

- If borrow used `reserveDurable` as its "take control" step, then **any borrower who learns the
  owner's `gen` could quarantine the owner's tab**. And the design in §3.b hands the borrower a
  `token`, which is emphatically *not* `gen` — that separation is what keeps this design out of
  GAP-BR14-02's blast radius.
- Two rules follow and are binding: (1) borrow performs its record mutation through an
  owner-and-token-checked path, and **never** through `reserve`/`reserveDurable`; (2) borrow result
  payloads must not contain `gen`. The existing `tabs_lease` lease result does return `gen`
  (`leaseGen`, `lib/leases.js:16`), so a borrow response must be a distinct shape rather than a
  re-used one — otherwise the token model is defeated by a field copy.
- If a later slice decides borrow *does* need `reserveDurable`-style fencing (for example to fence a
  close during borrow), then **GAP-BR14-02 must be fixed first** by threading `clientId` through the
  reservation, which is a public-signature change and outside any docs-only slice.

**GAP-BR14-03** (`status` reports `leases: []` before hydration, ledger BR14 entry) does not affect
borrow's safety; it affects only whether an operator can see a borrow exists before any hydrating
door is called. A borrow that is invisible in `status` right after a restart is a truthfulness
problem, not an ownership one, and is recorded as a dependency rather than a blocker.

## 6. Boundary of the first verification wave

The requirement is explicit: **"No moving user tabs in this first verification wave."** I read that as
a hard prohibition on the observable side effect, not merely on intent.

**Allowed in wave 1**

1. The borrow **state machine and every refusal path**, exercised against a tab **the test itself
   created**. The harness already has `chrome.tabs.create` returning a new id
   (`test/harness.mjs:185`), so a fixture tab is available without touching anything of the user's.
2. Refusals: missing grant, expired grant, replayed grant, wrong requester, `ownerGen` mismatch,
   `already_borrowed`, `guard_active`, `closing`. Each must be proven to write **nothing** — the
   existing convention is to assert the write count, not just the return value (BR14 GAP-01 closure
   asserts `setCalls 0`).
3. `borrow → return` on that fixture tab, including a return that needs no move (already at the
   recorded position) and a return whose restore is **refused** because the simulated move event
   arrived first.
4. Simulated lifecycle events. The mock has only `onRemoved` today (`test/harness.mjs:204`), so
   `onMoved` / `onDetached` / `onAttached` / `windows.onRemoved` listeners must be addable to the
   fixture before these cases can exist. That is test-harness work owned by QA, not by this ADR.
5. Vanished-window fallback with a **fabricated** window id that no longer resolves, on a tab that
   still resolves. The assertion is `fallback:true`, `createdReplacement:false`, `chrome.tabs.create`
   call count 0, and `chrome.tabs.remove` call count 0.
6. `gen` invariance: borrow a record, return it, and prove the record's `gen` is byte-identical to
   the pre-borrow value (the same shape as BR14's G1 evidence).

**Forbidden in wave 1**

1. Any `chrome.tabs.move` whose target tab was not created by the extension or the test. No user tab
   is a valid target, with or without a grant.
2. Any popup-driven grant path that could reach a real tab. The grant mechanism itself may be tested
   with an injected mint; it may not be wired to a button that moves a real tab in this wave.
3. Any real Chrome run that moves, activates or focuses a user window. Note this is stricter than the
   repo's usual live policy, which allows a scratch tab (`AGENTS.md` §8); the requirement overrides it
   for this wave.
4. Any window creation, close or focus as part of borrow. `chrome.windows.create` exists in
   `tabs_open`'s isolation path (`lib/tools/navigation.js:4`) and is not to be borrowed for this.

**Deferred to a later wave**

- Real user-tab move and real cross-window restore, with an owned Chrome and a recorded receipt.
- The `chrome.windows.onRemoved` vs `tabs.onRemoved(isWindowClosing)` ordering probe (§3.d).
- Popup UX (copy, layout, the actual click that mints a grant).
- The `tabs_move`/borrow public tool surface, its argument schema, its tool count in the contract gate
  (`scripts/gate.mjs:216-258` checks documented tool counts), and its MCP mapping.
- Any move of a tab that is currently focused, pinned, incognito, or inside a tab group: not designed
  here at all.
- Restore across a browser restart. Not possible with the session area and explicitly out of scope.

## 7. What would make this ADR wrong

Each assumption below invalidates a named section if it turns out false.

| # | Assumption | If false |
|---|---|---|
| A1 | The real need is "act on a tab whose live state cannot be recreated", not something narrower | §1.2 is rewritten; if the need is only "recover after the agent window closes", the borrow half is unnecessary and only §3.d survives |
| A2 | The human user is the correct confirming party, and a caller-supplied boolean is unacceptable as consent | §3.a is rewritten; if an owner-agent confirmation is acceptable, the grant becomes an owner-issued token and the popup is not required |
| A3 | `gen` must keep meaning "record identity", so borrow must not rotate it | §3.b, §4 and the `gen`-invariance case in §6 are all rewritten, and the GAP-BR14-02 analysis in §5 changes shape |
| A4 | One borrower at a time is sufficient, with no queue | §3.b exclusivity and the `already_borrowed` refusal are replaced by a scheduler, which is a different (and much larger) design |
| A5 | Refusing the owner's **new** dispatch during a borrow is acceptable | §3.b's fence is rewritten; if the owner must keep dispatching, the design needs real mutual exclusion at the action layer, not a record field |
| A6 | `chrome.storage.session` is the right durability tier, so borrow survives a SW restart but not a browser restart | §4's persistence table is rewritten; cross-browser-restart borrow needs `storage.local` and a much stronger re-verification story |
| A7 | Adding a record field requires extending the hydrate whitelist at `lib/leases.js:4` | If a later refactor switches hydration to a spread, §4's "silently dropped" warning is stale and the schema-version question in §8 changes |
| A8 | No new manifest permission is needed for `tabs.move` and `chrome.windows.*` | §3.c/§3.d gain a manifest change and the least-privilege gate (`scripts/gate.mjs`, manifest check) becomes part of the slice |
| A9 | `onMoved` never fires for a cross-window move, so detached/attached must be handled separately | §3.c's event table simplifies; if it *does* fire, handling both becomes redundant but not wrong |
| A10 | The `onRemoved(isWindowClosing)` vs `windows.onRemoved` order is not needed by the design | If a future slice wants to distinguish "window closed" from "tab dragged out" purely from events, the ordering probe becomes a blocker instead of a §6 deferral |
| A11 | BR14's GAP-01 fix lands before borrow is enabled | §5's merge-order requirement stands and borrow is blocked; a local re-implementation of the fence becomes necessary, which I explicitly do not want |
| A12 | The tab's `tabId` is stable for the lifetime of the borrow | Chrome documents tab ids as unique within a browser session; if an id can be recycled inside one session for a borrow's lifetime, the whole restore model needs a stronger identity than `tabId` |

## 8. What this ADR does not decide

- **Tool surface.** Whether borrow is a new `action` on `tabs_lease` (which today dispatches
  `list | cleanup_duplicates | cleanup | cleanup_resolve` at `lib/leases.js:57` and
  `lease | unlease | release | mark` at `lib/leases.js:58`) or
  a new tool. That changes the tool count, `lib/protocol.js`, the MCP mapping and the contract gate
  (`scripts/gate.mjs:216-258`). Not decided here.
- **Argument schema and result shape**, including field names for `borrowId`, `fallback`, `returned`,
  `movedByUser`, `windowGone`. §5 only constrains one thing: `gen` must not appear in a borrow result.
- **Storage schema version.** `LEASE_STORAGE_KEY` is versioned `v:1` (`lib/leases.js:2`) and
  `ensureLoaded` gates on `rec?.v===1` (`lib/leases.js:4`). Whether a borrow record forces `v:2`, and
  what a `v:2` reader does with a `v:1` payload, is a migration decision.
- **Error codes.** This ADR reuses `E_CONFIRM_REQUIRED` and `E_TAB_LEASED` and introduces none. Any
  new code is a later decision with its own hint text and popup badge mapping.
- **The exact TTL constants** (grant TTL, borrow TTL, restore deadline) beyond "short and bounded".
- **Popup UX**: copy, layout, which control mints the grant, whether a grant can be minted for a tab
  the user is not looking at.
- **Byte budget.** Caps are 240/480 KiB (`scripts/gate.mjs:328-329`) with measured
  198.1/240 and 391.1/480 KiB at `861572c`. This ADR costs 0 bytes. No implementation-size estimate is
  made and none should be inferred from this document.
- **Test files, test counts, fixture shape.** §6 names what must be provable; it does not name the
  tests.
- **Whether the owner may read during a borrow.** §3.b decides only that the owner loses *new
  dispatch*. The read question is left open and is a real one: refusing reads could break a
  monitoring loop that is harmless.
- **Pinned, grouped, incognito and split-view tabs.** Explicitly undecided and out of scope.
- **Anything about `tabs_open`'s existing reuse path** (`lib/tools/navigation.js:4`). This ADR does
  not change it, does not bless it, and does not claim borrow replaces it.

## 9. Design-stage dimension matrix

Scope: this ADR's design only, at base `861572c`. These rows describe **design completeness**, not
product coverage; the authoritative runtime matrix for BR15 stays OPEN in
[ERROR-REGISTRY.md](ERROR-REGISTRY.md) until code and tests exist. "OPEN (design)" means the design
names the invariant but nothing has been proven to satisfy it.

| Dim | Selected invariant / case | Status | Basis |
|---|---|---|---|
| D01 | grant and borrow record shapes; single-use; boundary between a caller boolean and a user grant | OPEN (design) | §3.a; existing caller-supplied `confirm` at `lib/policy.js:20` is named as insufficient |
| D02 | TTL boundaries: grant expiry, borrow expiry, expiry exactly at return; borrow cannot extend lease TTL | OPEN (design) | §3.b, §4; independent TTLs, no shared arithmetic claimed |
| D03 | authority: requester vs owner vs user; `gen` never a borrower capability; owner new dispatch refused | OPEN (design) | §3.b, §5; `reserve`/`reserveDurable` owner-blindness is the named hazard |
| D04 | identity/freshness: `ownerGen` binding at grant, `gen` invariance across the cycle, hydrate-before-read | OPEN (design) | §3.b, §5; GAP-BR14-01 merge order is a precondition |
| D05 | lifecycle: borrowed → returned / forfeited / record-deleted; absence goes through `_absence` only | OPEN (design) | §3.c, §4; no second cleanup path is permitted |
| D06 | concurrency: one borrower, no queue, refusal instead of preemption; restore refused when a move event arrived first | OPEN (design) | §3.b, §4 |
| D07 | time/deadline: borrow deadline forfeits rather than extends; browser-refused move is not retried | OPEN (design) | §3.c; the Tabs API "user may be dragging" condition is treated as terminal for the borrow |
| D08 | truthfulness: `returned:false` with a reason instead of a false success; `fallback:true` with `createdReplacement:false` | OPEN (design) | §3.d, §4 invariants |
| D09 | output/resource budget: this ADR adds 0 bytes; caps 240/480 KiB binding | COVERED (ADR only) | docs-only change; gate 13/13 at `861572c` with 198.1/240 and 391.1/480 KiB |
| D10 | evidence validity: fixture tab only in wave 1, write-count assertions for refusals, `gen`-invariance control, no user tab | OPEN (design) | §6 |

D09 is the only row this slice can honestly close, because this slice ships no runtime.
