# BR15 wave 2 + B6 approval cache: decisions and scope

Status: **Waves 2–3 + B6 Layer 1 & popup UI complete (`90d1b4b`)**. Historical design & scope record below (originally frozen 2026-11-26 at `292d359`).

This document exists so the decisions survive the session. Two of the three items below were
discussed at length and the reasoning changed several times; only the conclusions are recorded here,
with the evidence that settled them.

---

## 1. B — make borrow reachable by an agent

### Decision: a new `action` on `tabs_lease`, not a new tool

`tabs_lease` already dispatches on `args.action` (`lib/leases.js` `runTool`): `list`,
`cleanup_duplicates`, `cleanup`, `cleanup_resolve`, `lease`, `unlease`, `release`, `mark`. Adding
`borrow` / `borrow_return` / `borrow_mint` as further actions means:

- **98 tools stay 98.** No change to `lib/protocol.js`, no MCP re-mapping, no contract-gate edit.
- The capability written in wave 1 becomes reachable with the surface that already exists.

A separate `tabs_move` tool was rejected because it would force a tool-count change across
`protocol.js`, README, both guides, the MCP map and the contract gate, for no functional gain: the
action already exists as a concept on this tool.

### Why wave 1 was not enough

Wave 1 put `mintBorrowGrant` / `borrow` / `returnBorrow` on `TabLeases` and proved them with tests.
Nothing called them from a tool, so an agent could not use them. That is the gap this closes.

### What the actions do, and what they must not do

| Action | Behaviour |
|---|---|
| `borrow_mint` | mint a grant for `{tabId, requesterClientId, ownerGen}`; **stands for the user surface** — see the honesty note below |
| `borrow` | accept a grant, write the borrow sub-record, `gen` unchanged |
| `borrow_return` | return or forfeit; record side only |
| `borrow_state` | read the sub-record |

**Wave 2 still does not call `chrome.tabs.move`.** ADR §6's ban is on moving a tab the extension
did not create; wave 1 and wave 2 both run on fixture tabs, and the move leg stays deferred to
wave 3 with its own consent story. This is stated in the tool's result payload as
`movePerformed:false`, so a caller cannot read the response as "the tab was moved".

**`borrow_mint` from an agent is not user consent.** ADR §3.a says the confirming party must be the
human, through a surface the agent cannot drive. Exposing `borrow_mint` as a tool action comes close
to defeating that: an agent could mint its own grant. Two things keep this honest:

1. The minted grant is bound to `{tabId, requesterClientId, ownerGen}` and expires in 60 s, so an
   agent cannot mint for a tab it has not already been told about.
2. The policy layer can require `confirm:true` for `tabs_lease:borrow` (see §2), so a user who wants
   real consent turns that on and the grant alone is not enough.

This is a real weakening of the ADR's intent and is recorded as such rather than glossed. A later
wave with a popup button removes it.

---

## 2. C — approval memory, session-scoped

### Decision: remember an approval until the session ends

User's choice, recorded verbatim: *"nhớ hết phiên làm việc, nhớ đến khi đóng tab/agent"*.

So: an approval granted in a session is remembered for that session, and is discarded when the
session ends. Not 10 minutes, not forever.

### What "session" means here, concretely

The extension has no session id of its own, and `chrome.storage.session` is cleared on browser
restart / extension reload, which is **longer** than "close the tab or the agent". So the cache is
keyed and bounded by these things:

| Boundary | Mechanism |
|---|---|
| Agent/session identity | `clientId` — already carried on every call |
| Hard stop | `chrome.storage.session`, which dies on reload/restart anyway |
| Explicit clear | `clearApprovals(clientId?)` |

**The key does not include the tab id, by the owner's decision.** An approval for `(clientId, action)`
therefore covers that action on *every* tab for the rest of the session: approving `cookies:delete`
on tab A means the agent can delete cookies on tab B without asking again.

This is wider than "remember until you close the tab" and narrower than "forever", and it is recorded
as a decision with its cost rather than as an implementation detail. Adding the tab id to the key was
offered and declined; if that changes, the key gains a third component and `clearApprovals` gains a
tab argument — nothing else in the shape moves.


### The three modes, mapped to what exists

`lib/policy.js` today has `allowedOrigins`, `denied`, `requireConfirm`, and a per-call
`args.confirm !== true` gate. What is missing is only *memory*, not the decision layer:

| Mode | Meaning | Implemented as |
|---|---|---|
| **ask** (default) | current behaviour: `requireConfirm` match ⇒ ask every time | unchanged |
| **remember** | ask once per session, then allow until the session ends | **new**: consulted before `requireConfirm` |
| **deny** | never ask, always refuse | existing `denied`, unchanged |

**Mode is not a new global switch.** It is per-action: `requireConfirmRemembered` lists actions that
may be remembered, and everything else in `requireConfirm` keeps asking. A global `auto` mode was
rejected because it would let one setting silently disable every confirmation in the product.

### Where the memory is consulted

`checkPolicy` (`lib/policy.js`) currently returns `{ok:false, code:"E_CONFIRM_REQUIRED"}` when
`confirm` matches and `args.confirm !== true`. The change is to check the remembered set first:

```
if confirm matched:
    if args.confirm === true:           record (clientId, action) in the session cache; allow
    if remembered (clientId, action):   allow
    else:                               E_CONFIRM_REQUIRED
```

Recording happens on the **successful** call only. A refused call must not be remembered — that is
the difference between "the user said yes" and "the agent tried".

### What this trades away, stated plainly

Remembering an approval means a later call does not ask. If the first approval was for a benign case
and the second is destructive, the second will not prompt. That is the cost of the user's choice.
Two bounds keep it survivable:

- **Per action, not per tool.** Remembering `cookies:set` does not remember `cookies:delete`.
- **Per client and per session.** Another IDE asks again; closing the tab clears it.

---

## 3. A — vision grounding: not doing it, with the reason corrected

Three reasons were offered during discussion and **all three were wrong**; they are recorded so
nobody re-derives them:

| Claim I made | Reality, measured in this repo |
|---|---|
| "A1 guesses coordinates from the image, ±pixels" | **False.** `getBoundingClientRect` returns exact box; the image is only for the agent to choose *which* element |
| "two buttons with the same name cannot be told apart" | **False.** `lib/snapshot.js` emits `[dup=n/N]` on interactive rows |
| "canvas cannot be clicked" | **False.** `lib/tools-actions.js` accepts `click {x, y}` with no ref |
| "A2 detects many elements in one pass" | **False as an advantage.** `captureSnapshot` reads the whole accessibility tree in one CDP call; per-element `DOM.getBoxModel` runs only when `includeBoxes:true`, which defaults to false |

The only genuine advantage left is **offline / token-free operation**. That is not a problem this
project has today, so A stays **not implemented**, and the earlier "MV3 forbids it" framing is also
corrected: MV3 does not forbid heavy code; it forbids `eval`, dynamic `import()` and remote code, and
the real obstacles are the 30-second service-worker lifetime, the packaged-size limit, and
`torch`-class dependencies that belong outside Chrome anyway.

If it is ever built, the shape is a separate MCP server (the repo already runs one over stdio),
**not** code inside the extension.

---

## 4. Merge-order hazard (read before merging either branch)

**Resolved by decision: the two slices ship as one PR, not two.** The hazard is kept here because
the reasoning applies to any future pair of test-adding branches.

Both branches add tests and both must update the README `### 2.43.0` validation checkpoint, because
`scripts/package.mjs` and `scripts/release-guard.mjs` read the test count out of that block and refuse
a stale number. That makes the count **a contended line**, and the merge queue validates each PR
against `main` on its own rather than against the other PR.

This has already produced a wrong merged value once: PR #93 wrote 1666 and PR #94 wrote 1665 while the
true count was 1674; both went green and the merged value was wrong.

The measurement that justified merging: B alone was 1686, C alone was 1685, and the merged tree
measured **1697** — not 1686 + 11 = 1697 by construction, but because it was actually run. Two
branches that each pass cannot be added together.

Run `node scripts/package.mjs` as well as `node scripts/gate.mjs` before claiming green. The gate does
not run the release preflight, and two PRs already failed CI for that omission alone.

## 5. Out of scope for wave 2 (later waves status)

- `chrome.tabs.move` against any tab -> **shipped in Wave 3 (`90d1b4b`)**.
- A popup button that mints a grant -> **shipped in Wave 3 (`90d1b4b`)**, removing the wave 2 `borrow_mint` consent gap for interactive popup users (`borrow_mint` tool action remains excluded from `MCP_PROFILES.core` and gated on `ownerGen`).
- The `windows.onRemoved` vs `tabs.onRemoved(isWindowClosing)` ordering probe -> **probed empirically on `Chrome/158.0.8127.38` (`tabs.onRemoved` fires first)**.
- Moving focused / active / pinned / incognito / grouped / non-normal-window tabs -> **explicitly refused in `lib/leases.js` (`borrow()`)**.
- B11 vision grounding -> remains excluded.
