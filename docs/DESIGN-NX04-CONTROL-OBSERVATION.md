# DESIGN - NX04b bounded control observation (advisory only)

**REVISION 2 - PROPOSED FOR ROOT REVIEW. NOT ACCEPTED, NOT IMPLEMENTED, NOT A RUNTIME PASS.**
This file is a contract for review. It grants no implementation permission, adds no tool, no
permission, no public argument, no action, no click ref. No acceptance case below has been executed.
All dates are design dates, not runtime PASS dates.

Revision 2 resolves eight root review contradictions; §8 lists each one against its fix.

- Scope: **advisory read-only observation** of controls that expose one of four observed AX
  structures (§2.2), inside the **existing** `snapshot` path. Reports an observed option count, a
  bounded label list, expanded/selected/active-descendant state, and scan provenance. Performs **no**
  action and **no** DOM read.
- Out of scope and not designed here: `select_option` behaviour (frozen, unchanged), `autofill_pick`,
  DOM write paths, crawl, the MCP observation store, frames/OOPIF.
- Source base for every fact below: worktree `feat/browser-controls-20261111` at **`47cafd9`**.

## 0. Frozen evidence base

### 0.1 Source files cited (SHA-256, byte size)

| File | Bytes | SHA-256 |
|---|---|---|
| `lib/snapshot.js` | 13281 | `6987521c7a7a1a0dfae42c6cab3af03a79c30f1dad7030ebbd76c4596ba1a14a` |
| `lib/ax.js` | 7846 | `f9c73f857a6f35eb571f77553834cc6885fc541f6b34804689a7e7b2864e65e1` |
| `lib/axcache.js` | 3824 | `44170cff6c8a82f245bd45cc0b1e20be2ca8f29a99e3745afafc3c360e5aab6d` |
| `lib/refs.js` | 9537 | `1068bf23636b0f110d0f4171f8321678320a6d042ae3d8081d77f668e1ddfdb1` |
| `lib/tools/inspect.js` | 19296 | `eba8dcbe37b98214be3ce2cf1ef45d2a2d3c36d87d187348fbced27211584a2d` |
| `lib/tools/forms.js` | 36173 | `7020c6b45fe44bee0c018efc1f8810fc42d274179d8ba6d0c977d511e5e51f4c` |
| `lib/perception.js` | 8077 | `cbffde87c4375e1981b6ddb93998d52080a4a047012d7db56489cb42da57cfa2` |
| `lib/errors.js` | 5126 | `8dda6f402d974562f3ce9ac224d563c834b1170e22cde7562c0597aded14fd3d` |
| `test/harness.mjs` | 19282 | `fe810578e255953f5d07c52f8df4bf5610620abbccf497814b134f724c0655a0` |
| `docs/DESIGN-NX04-NATIVE-SELECT.md` | 20300 | `375a94840a896a97c89052eda8d1cb9c36000c8d6b4d5e0167ceb2524e3ca882` |

The native design document is **immutable reference**. This document does not amend it, and
`select_option` semantics are untouched.

### 0.2 Budget at this base (root-measured, `dist/br08-baseline.json`)

| Scope | Measured | Cap (exclusive) | Strict usable |
|---|---|---|---|
| legacy `lib/**/*.js` gzip | **198671 B** | 204800 B | **6128 B** |
| total `lib/**` (`.js` + `.mjs`) gzip | **396310 B** | 409600 B | **13289 B** |

113 lib files, 56 of them `.js`. The gate requires a strict `<`, so usable is `cap - measured - 1`.
Caps are not raised or moved here; no `.js` → `.mjs` re-accounting is proposed. Legacy `6128 B` is
the binding constraint because this slice touches `.js`.

**Budget is implementation verification, not a prior-permission blocker** (§5 D09). No measurement
of unwritten code is claimed.

### 0.3 Platform evidence (QA lane, read-only, build-specific)

Probe `test/live/control-observation-probe.mjs`, 40390 B, SHA-256 `2073bf7fc0db986a…`; fixture
SHA-256 `63320636956da369…`; run `nx04b-ctlobs-0049424f`; **Chrome/157.0.8103.50**, protocol 1.3;
exactly **1** `Accessibility.getFullAXTree` + **1** `Runtime.evaluate`; 72 AX nodes, 13 ignored;
cleanup/run integrity PASS only. No click, key, pointer or input event; 0 dropdowns opened; no
extension load, no bridge, no external page.

Observed traits. The *fixture* used DOM elements; the **contract makes no DOM-tag claim** (§2.2) and
treats each row as an observed AX shape.

| # | Observed | Contract consequence |
|---|---|---|
| E1 | Closed single select: AX root `combobox`, one child whose role string is literally `MenuListPopup`, then one `group` per optgroup, then one `option` per option (5/5). | A popup-shaped subtree can be in the tree while `expanded=false`. `expanded` must not gate option observation for this structure. |
| E2 | `<option hidden>` (`display:none`, `clientRects:0`) is still an `option` node, `ignored:false`, has `backendDOMNodeId`, `focusable:true`. | AX presence is not visibility; `focusable` is not a visibility signal. Nothing may be labelled "visible". |
| E3 | Multiple select: root `listbox`, `multiselectable:true`, options carry `selected`; options sit under an ignored `none` wrapper. | A listbox-shaped control owns its own subtree; `multiple` comes only from `multiselectable`. |
| E4 | `activedescendant` appears as an idref with `value:null` but `relatedNodes → backendDOMNodeId 44`. | Active descendant / focus is not selection. Separate field, never folded into `selected`. |
| E5 | Native **unselected** option emits `selected:false`; ARIA **unselected** option emits **no** `selected` property at all. | Missing ≠ false. Selection needs a three-state result, decided by observed property presence. |
| E6 | Collapsed ARIA combobox: `expanded:false`; controlled listbox and all 3 option names **entirely absent** from the tree (0 occurrences); **no `controls` property**. | Absent subtree ⇒ count unknown, never `0`. `aria-controls` is unrecoverable from AX while collapsed. |
| E7 | Expanded ARIA combobox: `expanded:true` **and** a `controls` property (idrefList) resolving to a real backend id (64) that is the listbox node. | Ownership provable only through this relation, and only when the target is in the tree. |
| E8 | `aria-setsize="1000"` / `posinset` on 2 rendered options: **absent from AX** (`setsize:null`, `posinset:null`). A 3-option listbox with no declared values: also `null`/`null`. | AX carries no set-size signal either way. A rendered count is never a declared total. |
| E9 | Unrelated listbox named by no combobox: exposed as `listbox`; no controls relation named it. | No false join observed in one fixture — not proof of safety. Ownership is an explicit rule, never proximity. |
| E10 | ARIA option names appear **3×** (`option` + `StaticText` + `InlineTextBox`); native option names appear **once**. | Counting and labels must be role-filtered or they triple-count. |
| E11 | Negative AX `nodeId`s exist, and nodes with `backendDOMNodeId:null` (15 in bounded subsets). | Those nodes cannot carry a ref. Never mint an option identity for them. |
| E12 | Ignored nodes appear as `role:none` with reasons `uninteresting` / `presentationalRole`. | Ignored-with-reason is reported as such; it is not an option and not a gap. |

**Unmeasured and therefore unknown to this contract:** human-visible popup paint (nothing was
opened), AT announcement, other Chrome versions, OOPIF/shadow-DOM controls, real virtualized
libraries, trees beyond 72 nodes, frames. No claim is made for any of them.

QA disclosed one inaccurate note string in its own comparison output ("two selected attributes");
the fixture has one. No rule below depends on that note.

### 0.4 Graph / coverage qualification

Parent graph context (project `D-Tools-opencode-chrome-extension`, main root, indexed
2026-11-08T11:06:40Z) maps `renderSnapshot` → `captureSnapshot` → `clip`/`buildDelta` and reports
this worktree as `outside_project`. The worktree graph was not the proof base. Every §1 fact was
read directly from the files and hashes in §0.1. No global absence claim is made.

## 1. Grounded seams (re-read, not inferred)

| Seam | Fact |
|---|---|
| `lib/tools/inspect.js:88` `TOOLS.set("snapshot", …)` | the only public surface this slice touches; already exposes `args.observation===true` and already builds `data` |
| `lib/ax.js:10` `captureSnapshot({…})` | reads the AX tree into `main.tree`, builds `entries`, calls `renderSnapshot`, returns `{record, entries, rendered, frames, cache}` |
| `lib/ax.js:4` `readAxTreeCached` | cache key `{clientId,tabId,epoch,attachEpoch,frame,sessionId,domSeq,loaderId,softSeq}` |
| `lib/ax.js:5` `buildEntriesCached` → `entriesFor(entry, c, build)` | memo signature `g({interactiveOnly,maxDepth,includeText})` — a new build option must enter this signature |
| `lib/axcache.js:1` `DEFAULT_TTL_MS=30000`; `:2` `keyOf`/`entriesFor` | 30 s TTL; `domSeq` mismatch invalidates; per `clientId`+`tabId` |
| `lib/snapshot.js:3` `d(e)` = `role␁name␁value␁flags.join(",")` | the per-entry content digest `buildDelta` compares for `~` ops |
| `lib/snapshot.js:3` `flagsOf(role,props)` | emits `expanded=`/`selected`, but nothing for `selected:false` and nothing for missing |
| `lib/snapshot.js:49` `hasUnrepresentedChange(prev,entries)` | set/structure comparison over shared refs |
| `lib/snapshot.js:64` `renderSnapshot` | diff guard `prev.url===url && prev.epoch===epoch`; pagination via `offset`/`maxNodes` |
| `lib/perception.js:42,63` `keyOf` / `regionHash` | merkle region identity = `[frame,role,name,value,flags]` |
| `lib/ax.js:7,12` `observationEntries` / `observationKey` | exact-predecessor reuse guard over `[ref,backendNodeId,axNodeId,role,name,value,flags,frame,depth,path,index]` |
| `lib/refs.js:8` `SnapshotStore.set` | writes `cacheStamp`; drops the whole AX cache when `cacheStamp` is absent |
| `lib/refs.js:6` `makeRef` | `e<backendNodeId>` when `backendNodeId>0`, else falls back to `s<gen>i<index>` |
| `lib/cdp.js:3` DOM mutation set `{DOM.documentUpdated, setChildNodes, childNodeInserted, childNodeRemoved, childNodeCountUpdated, attributeModified, attributeRemoved, characterDataModified}` | bumps `domSeq` → invalidates `readAxTreeCached` |
| `lib/tools/forms.js:163` `TOOLS.set("select_option", …)` | untouched by this slice |
| `lib/errors.js:1` `E.*` | existing codes only; no new code introduced |

Confirmed constraints:

- **`flags` is the only existing per-control carrier that reaches all four fingerprint seams.**
  `d(e)` (snapshot diff), `keyOf`/`regionHash` (merkle), `observationEntries`/`observationKey`
  (reuse guard) and the rendered line all consume it. A summary placed only in `data.*` would be
  invisible to `buildDelta` and `regionHash` — the defect this contract must avoid.
- **`expanded` and `selected` are already in the fingerprint** (the c1/c3/c4 entries carry them).
  Option count, labels, selected state/count, active descendant, scan completeness and truncation
  are not.
- **`entries` are filtered twice**: by `maxDepth` (default 20) and by `offset`/`maxNodes` (default
  200). A summary derived from `entries` would silently lose options. The summary therefore derives
  from the **raw AX tree** (`main.tree`), not from `entries` (§2.3).
- **`captureSnapshot` returns an object literal** — the controls summary must be a **new field on
  that returned object** and then passed through by `registerSnapshot`. A memo-only change does not
  reach the wire (§2.10).
- This slice adds **zero new CDP calls and zero new awaits**. The shared pass is synchronous over the
  already-fetched `main.tree`. The existing `revStart`/`revEnd`, `docIdentity` and `store.resolve`
  epoch guards are unchanged; no new identity window is opened.

## 2. Contract

### 2.1 Added outputs, all gated by `observation:true`

Two additive outputs on the **existing** `snapshot` action, both present **only** when the existing
`args.observation === true`. **No new argument, tool, permission, action, click ref or error code.**

1. **Summary flags** on the control's rendered entry (therefore in the fingerprint):

   ```
   options=<n> | options=?
   opth=<8 hex>                         optional display index only; never correctness (§2.7)
   sel=<single|multiple|none|unknown>/<n|?>
   ad=<ref|->
   scan=<complete|partial|absent>
   sum=<canonical>                      EXACT bounded token; the correctness carrier (§2.7)
   ```

   `expanded=` keeps its current meaning and position.

2. **`data.controls[]`**, **`data.controlScan`**, **`data.controlsTruncated`**. Exact shape in §2.6a.

When `observation` is absent, **none of the above is emitted** and the output is byte-identical to
the current behaviour — including no `selected=false` / `selected=unknown` injection (§4.2, case E1/E2).

### 2.2 Structure path: observed AX shape only, never DOM provenance

Both a DOM `<select>` and an ARIA `div[role=combobox]` expose AX `role=combobox`. AX alone cannot
prove the DOM tag, and this contract **never** reports native-vs-ARIA as provenance, never emits a
tag name, and never infers a tag from role. What it reports is the **observed ownership structure**,
resolved by exactly one of four rules, in this order:

| `structure` | Detection (observed AX only) | Owned option subtree |
|---|---|---|
| `menulistpopup` | the control's descendant contains a node whose role string is exactly `MenuListPopup` | that popup node's subtree |
| `controls-relation` | the control carries a `controls` property (idrefList) whose `relatedNodes` resolve to a node **present in this tree** | that resolved node's subtree |
| `self-listbox` | the control's own role is `listbox` or `menu`, and it is not reached by the two rules above | the control's own subtree |
| `none` | none of the above holds | none — count unknown |

Rules and limits:

- `MenuListPopup` is a non-standard, build-specific role string observed on Chrome 157. If a build
  does not emit it, rule 1 simply does not match; the control falls to rule 4 (`none`) and reports
  unknown. **No fallback by position, adjacency, name, child count or index arithmetic.**
- **Popup lookup never crosses another control root.** The `MenuListPopup` search is confined to the
  control's own owned interval and **stops** at any nested node that is itself a control root
  (`combobox`, `listbox`, `menu`). A nested unrelated combobox's popup can therefore never be
  borrowed: if the only `MenuListPopup` lives under a nested control, it belongs to that nested
  control and this control is `none`.
- **Nested controls own their own subtrees, but a resolution target root is itself owned.** The walk
  emits one `data.controls[]` row per observed control root. An outer control's owned option interval
  **excludes** any interval owned by a *deeper* nested control root, but **includes the root node of
  the subtree it resolved to**. Concretely: when a combobox resolves `controls` to a listbox root,
  that listbox root and its options belong to the combobox's own row — the combobox does not exclude
  its named listbox. The exclusion starts at controls nested **below** that resolved root, and each
  such nested control reports its own row. Options inside a nested control are counted once, for the
  nested control only; outer and inner counts are never summed into one row.
- Rule 2 requires the resolved node to be **in this tree**, and requires it to be an **observed
  appropriate popup role** — one of `listbox`, `menu`, `MenuListPopup`, `tree`. If the relation
  resolves to a node of any other role (a button, a generic div, a `group`, a nested `combobox`), or
  if `relatedNodes` resolves to **more than one** distinct node, the control is `none` and
  `scan=absent`. **Ambiguity is never resolved by picking the first, the nearest or the biggest.**
  E6/E7 measured the same `aria-controls` attribute producing a `controls` property only when the
  target was present; the contract reads the property, never the DOM attribute.
- Rule 3 exists because a listbox-shaped control has no popup and no inbound relation (E3, E5, E9).
  A `listbox` is **not** claimed to be a native multiple select; provenance stays unknown.
- `role=combobox` with neither popup nor resolvable `controls` (E6) is `none` + unknown. This is the
  collapsed case and must never become `0`.
- A `listbox` that no `controls` relation names belongs to **itself** and is **never** attributed to
  a neighbouring combobox (E9). Proximity joins are rejected explicitly.
- **`activeDescendantRef` must name a node actually observed inside this control's owned interval**
  and carrying a positive `backendNodeId`. The raw idref value is **never** emitted on its own: E4
  measured an `activedescendant` whose `value` was `null` while `relatedNodes` carried a backend id.
  If the idref cannot be resolved to an in-interval observed node, `activeDescendantRef:null`.

### 2.3 Traversal: exact caps, cycle/missing-child handling, one shared pass

The summary is computed in **one** synchronous pre-order pass over `main.tree` — never one AX/CDP
read per control. The pass assigns each visited node a pre-order index and records its subtree end,
so membership of control C's owned interval is an index comparison rather than a re-walk.

**Complexity, stated exactly (no false linearity):** the shared pre-order walk is `O(N + E)` in
observed nodes and child edges. Per-control extraction then filters that control's interval, so the
per-control cost is bounded by its own interval size, and the worst case is
**`O(MAX_CONTROLS × (MAX_OBS_NODES + MAX_OBS_EDGES))` = `O(20 × 6000)` = a fixed bounded constant of
120 000 interval comparisons**, independent of page size. This is a fixed bound, **not** a linear
claim: the interval filters are repeated per control and their cost is not shared. At ~120k integer
comparisons per snapshot the constant is small, but the contract does not describe it as linear.
No new await and no new CDP call is added anywhere in this path (§2.10).

Exact caps (all fixed constants in this slice; no new argument exposes them):

| Cap | Value | Effect when hit |
|---|---|---|
| `MAX_OBS_NODES` | 2000 nodes visited in the shared pass | pass stops; every control whose interval was not fully covered gets `scan=partial` |
| `MAX_OBS_EDGES` | 4000 child edges followed | same as above; provenance counters record it |
| `MAX_CONTROLS` | 20 controls reported | further controls omitted; `data.controlsTruncated=true` |
| `MAX_OPTIONS_PER_CONTROL` | 200 counted option nodes | `scan=partial`, `optionsCapHit=true`, `options=?` |
| `MAX_LABELS_PER_CONTROL` | 8 labels | `labelsTruncated=true` **only** — never a count change (§2.4) |
| `MAX_LABEL_CHARS` | 160, via existing `clip` | ellipsis appended by `clip` |
| `MAX_CONTROLS_CHARS` | 4096 serialized `data.controls` + `data.controlScan` | deterministic prefix kept; `data.controlsTruncated=true` |

Cycle and missing-child handling, mandatory:

- Maintain a `visited` set of `axNodeId`. A child id already in `visited` is **skipped** and counted
  in `cycleSkipped`; there is no recursion into it, so a malformed self-referencing `childIds` list
  cannot loop.
- A `childIds` entry whose node is absent from the tree index is **skipped** and counted in
  `missingChildren`. It is neither fabricated nor treated as a leaf option.
- A node whose `childIds` is absent/empty is a leaf; that is not an error.
- **A cycle or missing child that falls inside a control's owned interval is a completeness defect
  for that control.** That control is `scan=partial` (never `complete`), and per §2.5 its
  `selectedState` is forced to `unknown` with `selectedCount:null` — because a skipped or
  unreachable node may itself have been an option. A cycle/missing child outside every owned
  interval affects only the global provenance counters.
- `data.controlScan` always reports `{nodesVisited, edgesFollowed, cycleSkipped, missingChildren,
  nodesRemaining, capped, intervalDefects}` so truncation and structural damage are machine-readable
  and never silent. `intervalDefects` counts controls downgraded by an in-interval cycle or missing
  child.

Frames: the summary is computed from the **main document tree only**. `captureSnapshot` concatenates
frame entries later; frame controls are excluded in this slice (§6 D-NX04b-3) because frame option
behaviour is unmeasured.

### 2.4 Counts: observed-subtree completeness only

`optionsCount` is the number of **role-counted option nodes actually observed** inside the control's
owned subtree, under the caps above. It is **not** a logical total, **not** a declared total, and
**not** a virtualization claim.

**Counted role vocabulary — exact and closed (root decision).** A node counts as an option **only**
when its observed AX role is exactly one of:

```
option | menuitem | menuitemcheckbox | menuitemradio
```

- **`treeitem` is NOT counted.** It is a tree item, not an option, and is excluded along with every
  other role.
- `group`, `none`, `generic`, `StaticText`, `InlineTextBox`, `MenuListPopup`, `listbox`, `menu` and
  `combobox` are **never** counted — they are containers, wrappers or text, and counting them would
  inflate the number (E10 measured ARIA names appearing 3×).
- This list is the **only** definition of "counted role" in this contract. Earlier wording that said
  only `option` was too narrow: a menu-popup control whose items are `menuitemradio` would have
  reported **`optionsCount:0` with `scan:complete`**, i.e. a false complete count. That is the defect
  this clause closes.
- A node whose role is **unrecognised, non-standard or absent** is **not** counted and its option
  provenance stays **unknown**; it must never be silently added to the count nor silently treated as
  evidence that the control has zero options. If such a node sits inside the owned interval, it is a
  provenance gap, so the control reports `scan` per §2.3's cap/damage rules and never a fabricated
  total.
- Missing `selected` still yields `selectedState:"unknown"` per §2.5; the widened role set does not
  relax the selection rules.

| Condition | `optionsCount` | `scan` | `optionsCapHit` |
|---|---|---|---|
| owned subtree fully walked within caps; every option is a counted role | integer | `complete` | `false` |
| `MAX_OPTIONS_PER_CONTROL` or a node/edge cap cut the interval | integer, lower bound | `partial` | `true` |
| `structure=none` (absent subtree / unresolvable relation) | `null` | `absent` | `false` |
| options present but some lack `backendNodeId` (E11) | integer | `complete` | `false`, plus `optionsWithoutBackendId>0` |

Rules:

- The token is `options=<n>` only when `scan=complete`; otherwise `options=?`. Flags and data can
  never disagree.
- **Missing subtree is `null` + `absent`, never `0`.**
- **A rendered count is never a declared total** (E8). `aria-setsize`/`posinset` were absent from AX;
  the contract reports `setSizeInAx:"absent"` and emits **no** declared total. If a future build
  exposes them, the field becomes `"present"` and the value is still **not** treated as a total —
  it is a declared value the AX layer chose to expose, distinguishable from an observed count.
- **A label cap never changes a count.** `MAX_LABELS_PER_CONTROL` sets `labelsTruncated` and nothing
  else; `optionsCount`, `scan` and `optionsCapHit` are unaffected. This is the §2.4/B1 boundary that
  the first draft got wrong.

### 2.5 Selection: three states, unknown precedence, focus separate

Per control:

- `selectedState` ∈ `single` | `multiple` | `none` | `unknown`
- `selectedCount` integer | `null`

Precedence, evaluated in this order (first match wins):

1. `scan != complete` **or** `structure == none` ⇒ **`unknown`**, `selectedCount:null`. A partial
   scan can never assert `none`, and a count from a partial scan is not a selection count.
2. **Non-boolean `selected` is unknown.** If a counted option's `selected` property exists but its
   value is not a boolean (`true`/`false`), that control is **`unknown`** with
   `selectedCount:null`. No coercion, no truthiness, no string comparison.
3. `selected:true` on exactly one option ⇒ `single`, `selectedCount:1`.
4. `selected:true` on 2+ options ⇒ `multiple`, `selectedCount:n`.
5. every counted option explicitly `selected:false` ⇒ `none`, `selectedCount:0`.

Consequences locked:

- `none` requires **positive evidence on every** option. Missing data degrades to `unknown`.
- **Partial traversal inside the owned interval also degrades selection.** A cycle or missing child
  inside the interval (§2.3) sets `scan=partial`, which rule 1 turns into `unknown`. A skipped node
  may have been an option, so no selection verdict is claimed.
- `activeDescendantRef` is reported **separately** and never influences `selectedState` (E4). It is
  `null` unless it resolves to an observed node with a positive `backendNodeId` inside the owned
  interval (§2.2 bullet). The measured idref with `value:null` and a `relatedNodes` backend id is not
  a selection and not an identity by itself.
- `multiple` comes only from the `multiselectable` property (E3); absent ⇒ `null`, never `false`.

### 2.6 Labels: bounded, exact normalization, no sanitization claim

- Collected only from counted option nodes, in pre-order document order, **8 per control**, each
  passed through the existing `clip(name, 160)`.
- Emitted only when the option set is observable. `structure=none` ⇒ `optionLabels:[]` and
  `labelsTruncated:false`; the reason lives in `scan`, never in the list length.
- **Exact normalization claim (source-accurate):** `clip` applies
  `String(s).replace(/\s+/g," ").trim()`. In JS, `\s` matches space, `\t`, `\n`, `\v`, `\f`, `\r`,
  `U+00A0`, `U+1680`, `U+2000`–`U+200A`, `U+2028`, `U+2029`, `U+202F`, `U+205F`, `U+3000`, `U+FEFF`.
  It **does not** match `U+200B` (ZWSP), `U+200C`, `U+200D` (ZWJ), `U+00AD` (soft hyphen), or the
  bidi controls `U+202A`–`U+202E`, `U+2066`–`U+2069`. Therefore:
  - line breaks, tabs and NBSP are collapsed to a single space;
  - zero-width and bidi characters are **preserved verbatim** in the label.
  The contract claims exactly this and nothing more. There is **no** control-character stripping,
  no zero-width removal, no bidi neutralization.
- `sanitizePromptInjectionText` is applied today to the `snapshot` **`text`** channel only; it is
  **not** applied to `data.controls[].optionLabels`. This contract does not invent sanitization
  there. Labels are page-controlled data: length-capped, count-capped, and explicitly untrusted
  (§6 D-NX04b-6 records the residual gap).
- `visibilityMeasured` is always `false` (E2). No field, line or sentence says "visible option" or
  "what the user sees".

### 2.6a Exact bounded output schema

**`data.controls`** — `Array<ControlRow>`, max `MAX_CONTROLS` (20) rows, and possibly fewer when the
`MAX_CONTROLS_CHARS` (4096) byte budget binds (see below). Advisory and untrusted.

| Key | Type | Bound / domain |
|---|---|---|
| `ref` | `string \| null` | `^e\d+$` or `null`; from `backendNodeId>0` only (§2.8) |
| `role` | `"combobox" \| "listbox" \| "menu"` | observed AX role string, normalized to these three; anything else is not a control row |
| `name` | `string` | `clip(name, 160)` |
| `structure` | `"menulistpopup" \| "controls-relation" \| "self-listbox" \| "none"` | §2.2 |
| `multiple` | `boolean \| null` | from `multiselectable` only |
| `expanded` | `boolean \| null` | from the `expanded` property only |
| `scan` | `"complete" \| "partial" \| "absent"` | §2.3/§2.4 — **same vocabulary as `scan=`** |
| `optionsCount` | `integer \| null` | `0..200`; `null` when `scan!=="complete"` and nothing observed |
| `optionsCapHit` | `boolean` | true iff `MAX_OPTIONS_PER_CONTROL` or a node/edge cap bound this interval |
| `optionsWithoutBackendId` | `integer` | `0..optionsCount` |
| `selectedState` | `"single" \| "multiple" \| "none" \| "unknown"` | §2.5 |
| `selectedCount` | `integer \| null` | `null` unless `selectedState` is `single`/`multiple`/`none` |
| `activeDescendantRef` | `string \| null` | `^e\d+$` or `null`; must be in-interval (§2.2) |
| `setSizeInAx` | `"present" \| "absent"` | never a total |
| `optionLabels` | `string[]` | max 8; each `clip(…,160)`; escaped only in `sum=` |
| `labelsTruncated` | `boolean` | label cap only; never affects counts (§2.4) |
| `visibilityMeasured` | `false` | literal `false`; no visibility claim exists (§2.6) |
| `advisory` | `true` | literal `true` |
| `untrusted` | `true` | literal `true`; page-controlled content |

**`data.controlScan`** — `object`, always present when `observation:true`:

| Key | Type | Bound |
|---|---|---|
| `nodesVisited` | `integer` | `0..2000` |
| `edgesFollowed` | `integer` | `0..4000` |
| `cycleSkipped` | `integer` | `>=0` |
| `missingChildren` | `integer` | `>=0` |
| `intervalDefects` | `integer` | `0..MAX_CONTROLS`; controls downgraded by in-interval damage |
| `nodesRemaining` | `integer \| null` | `null` when the walk completed |
| `capped` | `boolean` | true iff any cap stopped the walk |
| `controlsObserved` | `integer` | controls matched before budgeting |
| `controlsEmitted` | `integer` | rows actually emitted (`<= MAX_CONTROLS`) |

**`data.controlsTruncated`** — `boolean`, always present when `observation:true`. `true` when rows
were dropped by `MAX_CONTROLS` **or** by `MAX_CONTROLS_CHARS`.

**`MAX_CONTROLS_CHARS` includes metadata.** The 4096-byte budget covers the serialized
`data.controls`, `data.controlScan` **and** `data.controlsTruncated` together, not rows alone.
Rows are added in walk order and the budget is checked after each; the first row that would exceed it
is dropped and later rows are not attempted. Therefore:

- **20 is a maximum, never a promise.** An accepted run may emit fewer than 20 rows when the byte
  budget binds — including a case with 21 observed controls where fewer than 20 survive.
- The drop is always signalled by `data.controlsTruncated:true`, and truncation is deterministic
  (same tree, same rows), so it cannot silently vary between replays.

Vocabulary consistency is locked: `scan` in `data.controls[]` and `scan=` in `flags` use the identical
three values `complete|partial|absent`. There is no `observed`/`unknown`/`truncated` name for this
concept anywhere in the output. `optionsCount` is `null` exactly when `scan==="absent"` or when a
partial scan observed nothing — never `0` for "could not read".

### 2.7 Fingerprint: exact bounded canonical token

The primary mechanism is an **exact canonical serialized token**, not a hash. A hash cannot
guarantee that any change alters the digest — FNV-1a/32 has collisions, so "digest changed ⇒ summary
changed" is sound but "summary changed ⇒ digest changed" is **not**. The contract therefore never
relies on a hash for correctness.

**`sum=<canonical>`** — one escaped, delimiter-framed, bounded token placed in the control entry's
`flags` and therefore consumed by the existing equality paths (`d(e)`, `keyOf`/`regionHash`,
`hasUnrepresentedChange`, `observationEntries`/`observationKey`, `entriesFor` memo signature):

| Field order (fixed) | Encoding |
|---|---|
| `structure` | one of `mlp` \| `ctl` \| `self` \| `none` |
| `multiple` | `1` \| `0` \| `?` (true / false / null-unknown) |
| `expanded` | `1` \| `0` \| `?` (true / false / null-unknown) |
| `optionsCount` | decimal, or `?` |
| `scan` | `c` \| `p` \| `a` (complete/partial/absent) |
| `optionsCapHit` | `0` \| `1` |
| `selectedState` | `s` \| `m` \| `n` \| `u` (single/multiple/none/unknown) |
| `selectedCount` | decimal, or `?` |
| `activeDescendantRef` | `-`, or `e<digits>` |
| `labelsTruncated` | `0` \| `1` |
| `optionsWithoutBackendId` | decimal |
| `setSizeInAx` | `p` \| `a` (present/absent) |
| `optionLabels` | count, then each label |

**Why `multiple` and `expanded` are in the token (both tri-state).** `flagsOf` does **not** currently
carry `multiselectable` at all, and its `expanded=` token on the rendered line coerces to
`true`/`false` only — a missing property is indistinguishable from `false`. Either field alone would
let a field-only change (or an unknown→false transition) leave the rendered flags identical. Both are
therefore serialized in `sum=` with an explicit third `?` state:

- `multiple`: `1` = `multiselectable` present and true, `0` = present and false, `?` = property absent
  (unknown). Never coerced.
- `expanded`: `1` = `expanded` present and true, `0` = present and false, `?` = property absent
  (unknown). Never coerced.
- The readable `expanded=` token in `flags` keeps its **current** meaning and coercion, unchanged;
  `sum=` is the authority for the tri-state, so no existing output semantics are redefined here.

Serialization rules (escape-safe by construction):

- Fields are joined by `|` and the label list is prefixed with its count, so the token is uniquely
  decodable and unambiguous: `mlp|0|0|5|c|0|s|1|-|0|0|a|2|Alpha|Beta` (single-select, collapsed,
  5 options, one selected, two labels). An unknown-state example: `ctl|1|?|3|p|1|u|?|-|0|0|a|0`.
- Each label is escaped before framing: `\` → `\\`, `|` → `\|`, and **every control character and
  line terminator** — `U+0000`–`U+001F`, `U+007F`, `U+0085`, `U+2028`, `U+2029` — is replaced by
  its `\uXXXX` escape. This is a **serialization** guarantee: the token can never introduce a
  physical line break into the rendered snapshot or the diff, regardless of page content.
- This escaping is **not** a sanitization or normalization claim about the label *value*. The
  `optionLabels` field in `data.controls[]` keeps the `clip`-normalized text exactly as §2.6
  describes, including preserved zero-width and bidi characters. §2.6's `clip` claim and this
  token-escaping rule are separate and neither is extended by the other.
- **Bound:** the token is bounded by `MAX_LABELS_PER_CONTROL` (8) and `MAX_LABEL_CHARS` (160), so
  worst case is 8 × 160 chars plus fixed framing and escaping overhead (≤ 6 chars per escaped
  character), i.e. a fixed constant, not page-dependent.
- Because the token is **exact**, not a digest, a change to any field provably changes the token
  string, and therefore the `flags` equality that all existing seams already compare.

**Optional compact index.** `sumh=<8 hex>` (FNV-1a over the canonical token) may be emitted purely as
a debugging/short-form index. It carries **no correctness role**: nothing in this contract, in the
acceptance cases, or in any seam may treat `sumh` equality as proof that the summary is unchanged.
The documented tradeoff is therefore explicit: 32-bit collisions are acceptable in a display-only
index and unacceptable in a correctness path, so correctness uses the exact token.

| Seam | Source | Effect of a summary-only change |
|---|---|---|
| `d(e)` content digest | `lib/snapshot.js:3` | `sum=` is in `flags`, compared as an exact string, so the control yields a `~` op |
| `keyOf`/`regionHash` | `lib/perception.js:42,63` | region hash covers `flags`, so the region changes |
| `hasUnrepresentedChange` | `lib/snapshot.js:49` | control is a shared ref; its `flags` delta is compared exactly |
| `observationEntries`/`observationKey` | `lib/ax.js:7,12` | reuse guard compares `flags` exactly and refuses the "exact unchanged predecessor" claim |
| `entriesFor` memo signature | `lib/ax.js:5`, `lib/axcache.js:2` | must include the observation build option, else a cached entry list is reused across different summary modes |

Because option entries may be dropped by `maxDepth`/pagination, `buildDelta` alone cannot see an
option-level change. The exact `sum=` token on the **control** entry is what makes it visible — which
is precisely why the summary is computed from the raw tree (§1), not from `entries`.

Locked behaviour:

- A change to any field of §2.7 — count, label, expanded, selected state/count, active descendant,
  scan completeness or any truncation flag — with an unchanged control `ref`/`name`/`value`,
  **must** produce a non-empty `buildDelta` (`~` op) and a changed merkle region. "Full snapshot
  updated while diff/merkle says unchanged" is a failure. This holds **by string inequality of the
  canonical token**, not by hashing.
  - **Scope of this guarantee: only for a control entry that the normal depth/filter/render path
    actually retains.** The guarantee operates on `flags` of an emitted control entry, so it
    presupposes that entry exists in both snapshots. A control excluded by `interactiveOnly`,
    `maxDepth`, `maxNodes`/`offset` pagination, or otherwise filtered out of `entries` **cannot** be
    promised a `~` op — there is no retained entry whose `flags` could differ. For such a control the
    contract makes **no** delta claim in either direction, and its absence must not be read as
    "unchanged".
  - **Hidden options under a retained control remain covered.** If the control entry itself is
    retained, an option-level change (including a `hidden`/`display:none` option, which E2 showed is a
    real `option` node) is still visible through `sum=`, even when that option's own entry was dropped
    by `maxDepth`. The guarantee is anchored on the **control** entry, not on option entries.
- **Collapse clears stale labels.** On `expanded:true → false` with the owned subtree leaving the
  tree (E6), the new snapshot reports `structure:none`, `optionsCount:null`, `scan:absent`,
  `optionLabels:[]`, and a changed `sum=`. Prior labels must not survive anywhere in the new output.
- **Per-client isolation is unchanged**: `store.get/set` stays `clientId:tabId`; `renderSnapshot`'s
  guard stays `prev.url===url && prev.epoch===epoch`. Client A's summary never becomes B's baseline.
- **Navigation clears the summary**: the epoch guard and `cacheStamp` drop invalidate the baseline;
  the summary is recomputed from the new tree. A pre-navigation summary is never carried across.

### 2.8 Identity: no invented option identities

- Option/control refs come only from `backendNodeId > 0`. `makeRef`'s index fallback
  (`s<gen>i<index>`, `lib/refs.js:6`) is **never** presented as an option identity; such options
  increment `optionsWithoutBackendId`.
- A control with no `backendNodeId` gets `ref:null` and is still reported.
- No clickable id, no synthetic ordinal, no `aria-posinset`, no list index, no new ref format, no
  cross-CDP object token.

### 2.9 Error and refusal semantics

| Situation | Behaviour |
|---|---|
| owned subtree absent (collapsed, E6) | not an error; `optionsCount:null`, `scan:absent` |
| option/node/edge/controls/output cap hit | not an error; `scan:partial` or `controlsTruncated:true`, provenance counters set |
| option without `backendNodeId` (E11) | not an error; `optionsWithoutBackendId>0`, no ref |
| `aria-setsize` absent from AX (E8) | not an error; `setSizeInAx:"absent"`, no declared total |
| control node lacks `backendNodeId` | `ref:null`, control still reported |
| identity unstable / capture fenced | existing `E_STALE_REF` path, unchanged |

This slice throws no new error and adds no new error code. `snapshot` stays a read-only success
path; an unreadable control degrades to an explicit unknown, never to a failure and never to a
fabricated zero.

### 2.10 Wiring: the summary must reach the wire

Two real seams, not a memo-only change:

1. **Compute** in `captureSnapshot` (`lib/ax.js:10`), after `main.tree` is available and independent
   of `entries`: produce `controls` and `controlScan`.
2. **Return** them as new fields on the object `captureSnapshot` already returns
   (`{record, entries, rendered, frames, cache}` → add `controls`, `controlScan`,
   `controlsTruncated`).
3. **Pass through** in `registerSnapshot` (`lib/tools/inspect.js:88`): `data.controls`, `data.controlScan`
   and `data.controlsTruncated` set **only** when `args.observation === true`.

A change confined to `buildEntriesCached`'s memo would compute nothing new; the memo signature entry
is a correctness requirement for the flags mode, **not** the data path.

## 3. Acceptance cases

**Planned only. None executed.** Each falsifying assertion has a paired positive control, so no case
can pass vacuously. Fixtures are hand-written `axTree([...])`-style trees; no browser needed.

| # | Planned positive control | Falsifying assertion |
|---|---|---|
| A1 | combobox whose descendant is role `MenuListPopup` holding 3 options → `structure:"menulistpopup"`, `options=3`, `scan:complete` | a build without `MenuListPopup` must fall to `structure:"none"`, `options=null`, not a position-based guess |
| A2 | combobox with `controls` → in-tree listbox with 3 options → `structure:"controls-relation"`, `options=3` | `controls` pointing at a node **absent** from the tree → `structure:none`, `options:null` |
| A3 | listbox-shaped control with 2 options → `structure:"self-listbox"`, `options=2` | — |
| A4 | collapsed combobox, no popup, no `controls` → `structure:"none"`, `optionsCount:null`, `scan:"absent"`, `optionLabels:[]` | reporting `options=0` or `scan:"complete"` for the same shape |
| A5 | unrelated listbox → its own `self-listbox` row with 2 options | place it adjacent to a combobox with no `controls`; the combobox must not gain its options, count or labels |
| B1 | **label cap only**: 20 options, `MAX_LABELS_PER_CONTROL=8`, node caps not hit → `options=20`, `scan:complete`, `optionsCapHit:false`, 8 labels, `labelsTruncated:true` | any path where the label cap reduces `optionsCount`, sets `optionsCapHit`, or emits `options=?` |
| B2 | **option cap**: 250 options, `MAX_OPTIONS_PER_CONTROL=200` → `options=200` lower bound, `scan:partial`, `optionsCapHit:true`, `options=?` | a partial scan reported as `complete`, or a truncated count presented as exact |
| B3 | deep tree hitting `MAX_OBS_NODES` → affected controls `scan:partial`, `controlScan.capped:true` | a cap hit that leaves `scan:complete` or omits provenance |
| B4 | `childIds` referencing itself, and referencing an absent id → terminates, `cycleSkipped>0`, `missingChildren>0` | hang, stack overflow, or a fabricated option for the missing child |
| B5 | option with `backendNodeId:null` → `optionsWithoutBackendId:1`, no ref | an `s<gen>i<index>` token presented as an option identity |
| B6 | **counted role set regression**: a menu-popup control whose items are `menuitemradio` (and a sibling control with `menuitem`, `menuitemcheckbox`) → counted, e.g. 3 items → `optionsCount:3`, `scan:complete` | the observed implementation defect shape: only `option` counted, so the same control reports `optionsCount:0` with `scan:complete` (a false complete count). Also fails if `treeitem` is counted into the option total, or if an unrecognised role is silently added |
| B7 | control whose interval holds a `treeitem` plus 2 `option` nodes → `optionsCount:2` | counting the `treeitem` as an option (would give 3) |
| C1 | `single → none` on the same control, `maxDepth:1` so no option entries are rendered | `buildDelta` empty or merkle "unchanged"; `sum=` must change |
| C2 | `single → multiple`, same control ref | any of `sel=`, `sum=` failing to change |
| C3 | one option missing the `selected` property, one `selected:true` | `selectedState:"single"`; must be `unknown` with `selectedCount:null` |
| C4 | partial scan (`optionsCapHit`) with all visible options `selected:true` | `selectedState:"multiple"`; must be `unknown` (scan precedence) |
| C5 | `activeDescendantRef` changes, selection unchanged | `buildDelta` empty; must change `ad=` and `sum=` |
| C6 | `optionsCount` 5→4, everything else identical | empty delta; must be a `~` op |
| C7 | `scan` `complete → partial` with the same numeric count | empty delta; must change `scan=` and `sum=` |
| D1 | expanded → collapsed, subtree gone → `structure:none`, labels cleared, `sum=` changed | old labels surviving in `data.controls[]` or in flags |
| D2 | client A and client B snapshot the same tab | B's baseline is B's own; A's summary never appears in B's diff |
| D3 | snapshot, navigate, snapshot | post-navigation summary recomputed; no pre-navigation label or count carried |
| D4 | two distinct summaries whose `sumh` 32-bit values are made equal | exact `sum=` strings still differ and `buildDelta` is non-empty; no case may pass on `sumh` equality |
| E1 | `observation` absent | output identical to current behaviour: no `options=`, `opth=`, `sel=`, `ad=`, `scan=`, `sum=`, no `data.controls` |
| E2 | `observation` absent, tree contains option-bearing roles | no `selected=false` / `selected=unknown` injected into `flags` |
| F1 | label with `\n`, `\t`, `U+00A0` | each collapses to a single space per `clip` |
| F2 | label containing `U+200B`, `U+200D`, `U+202E` | those characters are **preserved**; no stripping is claimed or performed |
| F3 | label of 5000 chars | `clip` yields 160 chars with ellipsis; output bounded |
| F4 | label containing `U+2028`/`U+2029`/`U+000A` | `sum=` carries `\uXXXX` escapes; the rendered snapshot and diff gain **no** physical line break |
| G1 | 21 controls, `MAX_CONTROLS=20` → `controlsEmitted<=20` and `controlsTruncated:true` | any run claiming exactly 20 when the byte budget also binds; any drop without the marker |
| G2 | serialized `data.controls` + `controlScan` + `controlsTruncated` over `MAX_CONTROLS_CHARS` (metadata included) | budget applied to rows only; non-deterministic prefix; partial-object corruption |
| G3 | 21 controls where rows are large enough that 4096 B admits only 14 | `controlsEmitted:14`, `controlsTruncated:true`, `controlsObserved:21`; never a padded or empty-row fill to 20 |
| H1 | `observation:true` → `data.controls` populated from the capture return value | `data.controls` populated while `observation` is absent, or populated by a memo-only path that computes nothing |
| I1 | nested combobox inside another control's interval, only the nested one owning a `MenuListPopup` | the outer control must be `structure:none`; the popup must not be borrowed |
| I2 | outer control with 5 options where 2 sit inside a nested listbox control | outer `optionsCount:3`, inner row `optionsCount:2`; never 5 on both, never summed into one row |
| I3 | `controls` relation resolving to a `button` role, or to two distinct nodes | `structure:none`, `scan:absent`; no first/nearest pick |
| I4 | `activedescendant` idref resolving to a node outside the owned interval, or to a node with no `backendNodeId` | `activeDescendantRef:null`; the raw idref value is never emitted |
| I5 | option whose `selected` property is a non-boolean (e.g. string `"true"`) | `selectedState:"unknown"`, `selectedCount:null`; no coercion |
| I6 | cycle or missing child **inside** one control's owned interval | that control `scan=partial`, `selectedState:"unknown"`, `intervalDefects>=1` |
| I7 | combobox resolving `controls` to a listbox that holds 3 options | combobox row counts those 3 (`structure:"controls-relation"`, `optionsCount:3`); the resolved listbox root is **not** excluded from its own owner's interval |
| I8 | `multiselectable` changes absent→false, all else identical | `sum=` field `multiple` `?`→`0`; `buildDelta` non-empty even though the rendered flags carry no `multiselectable` token |
| I9 | `expanded` property changes absent→false, all else identical | `sum=` field `expanded` `?`→`0`; `buildDelta` non-empty even though the readable `expanded=` token reads `false` in both cases |

## 4. Budget, ownership, output change, planned REDs

### 4.1 Budget (implementation-time verification)

Estimate: **~60–110 changed lines** in `lib/snapshot.js` (summary pass, `flagsOf` delta, `sum=`
serialization),
**~10–20** in `lib/ax.js` (compute + return + memo signature), **~5–10** in
`lib/tools/inspect.js` (pass-through), and **~180–260 test lines**. Estimated gzip delta
**~500–1100 B** against **6128 B** legacy headroom.

The shared pass is the only structural cost: one linear walk with a `visited` set and two arrays,
no per-option retained objects and no per-control re-walk. If measurement reaches 6128 B, the slice
stops and returns to root; the cap is not raised here. **No measured figure is claimed.**

### 4.2 Declared output change, gated

`flagsOf` will additionally emit `selected=false` and `selected=unknown` for the counted roles
`option`/`menuitem`/`menuitemcheckbox`/`menuitemradio` plus `listbox`/`combobox` (§2.4 role
vocabulary; `treeitem` excluded), plus the §2.1 tokens. This is a visible change to the
rendered line and to the diff for those roles, and it is **intentional and scoped**.

It is **fully gated by `observation:true`** (§2.1): when `observation` is absent, `flagsOf` behaves
exactly as today, including the current silence for `selected:false`. Existing expectations for
non-observation callers are therefore untouched; expectations for observation callers are new.
No change is proposed for any other role.

### 4.3 Proposed ownership (not edit permission)

| Item | Proposed owner |
|---|---|
| `lib/snapshot.js` (summary pass, `flagsOf` delta, `sum=` serialization) | implementer |
| `lib/ax.js` (compute, return field, memo signature) | implementer |
| `lib/tools/inspect.js` (`data.controls`/`controlScan`/`controlsTruncated` pass-through only) | implementer |
| `test/unit/snapshot.test.mjs`, `test/unit/browser-snapshot.test.mjs`, `test/unit/snapshot-cache.test.mjs` | qa (implementer may add) |
| `test/live/control-observation-probe.mjs` | **QA lane only**, owned and frozen |
| `lib/tools/forms.js` | **not touched** |

Root assigns the exact test file. `docs/DESIGN-NX04-NATIVE-SELECT.md` stays immutable.

### 4.4 Planned RED criteria — feature assertions, not reproduced defects

**No existing defect is claimed, proven or reproduced by this document.** No test was run, and the
current `snapshot` output was not measured. The following are **acceptance criteria for new
behaviour**, written so an implementer can make each fail for a business reason before writing code.
They assert *what the new feature must do*, not that today's code is wrong:

| ID | Planned assertion (must fail before implementation, for the stated reason) |
|---|---|
| P1 | With `observation:true`, a summary-only change (`optionsCount` 5→4) with an identical control line yields a non-empty `buildDelta`. Fails before implementation because the token does not exist yet. |
| P2 | With `observation:true`, a label change inside an option dropped by `maxDepth` is visible via the exact `sum=` token. Fails before implementation because `sum=` does not exist yet. |
| P3 | A collapsed combobox reports `optionsCount:null` + `scan:"absent"`. Fails before implementation because no count field exists. |
| P4 | An option with no `selected` property yields `selectedState:"unknown"`. Fails before implementation because no state field exists. |
| P5 | An option with `backendNodeId:null` is never given an index-fallback identity. Fails before implementation because no option identity is emitted at all. |

P1–P5 are **not** backward-looking bug reports. Whether today's code would *also* misbehave in some
of these shapes is unmeasured and is not claimed anywhere in this document.

## 5. D01-D10

Design evidence is labelled separately from product coverage. **No row is product-COVERED.**

| ID | Scoped invariant | Status | Evidence / owner · next probe · impact |
|---|---|---|---|
| D01 | input shape: existing `snapshot` args only; all new output gated by existing `observation:true`; no new argument/tool/permission/action/click ref | COVERED (design) | §2.1, §4.2; `lib/tools/inspect.js:88` source; E1/E2 planned. Impact: a new argument would force an MCP schema and contract-gate change |
| D02 | boundaries: 0/1/many options, every cap in §2.3, absent subtree, cycle, missing child, long label, zero-width label, control without backend id, 21st control | COVERED (design) | §2.3–2.6 from E2/E6/E8/E10/E11; A1–A5, B1–B5, F1–F3, G1–G2 planned and unexecuted. Impact: silent 0, fake total, unbounded echo or a non-terminating walk |
| D03 | authority/isolation: `clientId`+`tabId` store keys, per-client prev, no cross-client summary | COVERED (design) | §2.7; `lib/refs.js:8`, `lib/snapshot.js:64`; D2 planned. Impact: a foreign baseline would misreport another caller's controls |
| D04 | identity/freshness: no ref/format break, no invented option identity, epoch/loader invalidation, navigation clears summary | COVERED (design) for the observation slice; **OPEN** for cross-await ref identity | §2.7–2.8; `makeRef` fallback excluded; D3/B5 planned. **OPEN** because `docIdentity`-based live ref validity across an await remains the NX01b dependency inherited from `ER-NX04`/`ER-NX01B`. Owner: root/efa. Next probe: navigate then reuse an old control ref |
| D05 | lifecycle: closed popup-shaped control, collapsed relation, expanded relation, multiple, hidden option, ignored node, collapse-clears-labels | COVERED (design) | §2.2–2.5 from E1/E2/E3/E6/E7/E9/E12; A1–A5, D1 planned. Impact: a stale label surviving collapse |
| D06 | concurrency/race: zero new awaits, zero new CDP calls; sync shared pass over an already-fetched tree; existing fences unchanged | COVERED (design) for this slice | §1, §2.3; `lib/ax.js:10` revStart/revEnd, `store.resolve` epoch guard. Impact: any new await reopens the identity window and is out of scope |
| D07 | time/deadline: 30 s AX TTL and `domSeq` invalidation only; no new timer, poll or sleep | COVERED (design) | `lib/axcache.js:1`, `lib/cdp.js:3` mutation set. Impact: a stale cached tree would carry stale labels; existing TTL/`domSeq` bound it and no freshness claim is made beyond that |
| D08 | error truthfulness: unknown≠0, missing≠false, presence≠visible, rendered≠total, focus≠selection, label-cap≠count-cap | COVERED (design) | §2.4–2.6 from E2/E4/E5/E6/E8/E10; B1/B2, C3/C4, F2 planned. Impact: the purpose of the slice |
| D09 | resource/output budget: legacy 6128 B / total 13289 B strict usable | **EXCLUDED (design scope), reason recorded** | Measurement requires implemented code and **cannot** be taken for unwritten code; it is **implementation verification, not a prior-permission blocker**. Verified at implementation against §4.1's estimate. Impact: a later measured overrun stops the slice; no cap is raised here. `lib/ax.js`/`lib/snapshot.js` are `.js`, so legacy is the binding scope |
| D10 | evidence validity: platform traits are one build, one fixture, no AT, no popup paint, no OOPIF/shadow, no real virtualized library; design ≠ PASS; no baseline defect claimed | COVERED (design) | §0.3 with probe/fixture hashes, the explicit unknown list, and §4.4 reframed as planned feature assertions. Impact: no claim transfers beyond the measured build |

## 6. Explicit deferrals (OPEN scope, not designed here)

- **D-NX04b-1** — a bounded DOM `evaluate` to recover declared `aria-setsize`/`posinset` and the
  collapsed popup's option list. Deliberately not designed: §2.4 refuses a declared total rather
  than pay for a second read. Any such slice carries its own await/identity fence.
- **D-NX04b-2** — popup visibility / human-visible paint. Unknown (nothing was opened). Observing it
  requires opening a dropdown, which this contract forbids.
- **D-NX04b-3** — frames/OOPIF, shadow-DOM controls, real virtualized libraries, other Chrome
  versions. All unmeasured; frame controls are excluded from §2.3 for this reason.
- **D-NX04b-4** — `select_option` semantics and ARIA *selection* proof. Frozen in
  `docs/DESIGN-NX04-NATIVE-SELECT.md`; unchanged.
- **D-NX04b-5** — any actionable option identity. Observation only; no click target is minted.
- **D-NX04b-6** — prompt-injection handling for `data.controls[].optionLabels`. Not implemented in
  this slice: labels are length- and count-capped but **not** routed through
  `sanitizePromptInjectionText`. Recorded as a residual gap, not as solved.

## 7. Freeze

- This document adds no source, test, schema, tool, permission, action, click ref or dependency.
- Nothing here is a runtime PASS. Every acceptance case is planned and unexecuted; every platform
  trait is one Chrome build observed once.
- Frozen inputs: the ten files/hashes in §0.1, the budget in §0.2, probe/fixture hashes in §0.3. If a
  cited hash changes, this contract is re-reviewed before use.
- Remaining open item: **D04**'s inherited NX01b identity dependency. **D09** is not a blocker; it is
  implementation verification.

## 8. Revision 2 — root review items and their resolution

| Root item | Resolution in this revision |
|---|---|
| 1. Native vs ARIA combobox both `role=combobox`; specify structural path without DOM provenance | §2.2: four `structure` values resolved by observed AX only (`MenuListPopup` subtree, `controls` relation, `self-listbox`, `none`); no tag, no provenance, no positional fallback |
| 2. Fully traversed ARIA subtree is not proof of a logical total | §2.4 renamed to `scan`/observed-subtree completeness; `optionsCount` is observed-only; `setSizeInAx` is declared-not-observed and never a total; virtualization claims removed |
| 3. Exact caps, cycle/missing child, 8-label cap must not imply count truncation, no N-controls rescan | §2.3 cap table, `visited` cycle skip, `missingChildren` skip, `controlScan` provenance; §2.4 states label cap affects only `labelsTruncated`; single pre-order pass with interval subtree membership |
| 4. Selected state/active descendant/count kind/truncation not in `options`/`opth` | §2.7 replaces the digest with an **exact canonical bounded `sum=` token** in `flags`; `sel=`, `ad=`, `scan=` are readable companions; FNV is optional display-only `sumh` with no correctness role |
| 5. `observation` must gate **all** new flags, preserve observation-absent output | §2.1 and §4.2 gate every token including `selected=false`/`unknown`; cases E1/E2 |
| 6. Do not claim baseline fabricates zero/none | §4.4 reframed as planned feature assertions P1–P5; explicit statement that no existing defect is reproduced or claimed |
| 7. Pass-through needs real capture wiring plus global truncation marker | §2.10 compute→return→pass-through; `data.controlsTruncated` in G1–G3 |
| 8. `clip` whitespace regex does not strip every control/zero-width char | §2.6 claims exactly `\s`-collapse + `trim`, lists the characters that survive, and drops all sanitization claims; F2 asserts preservation |

## 9. Revision 3 — final precision items

| Root item | Resolution |
|---|---|
| (a) FNV cannot guarantee a digest change; prefer exact bounded canonical token | §2.7 rewritten: `sum=<canonical>` exact token is the correctness carrier in `flags`; every guarantee is by string inequality, not hashing. FNV demoted to optional `sumh` display index with the collision tradeoff stated explicitly. Case D4 forces a deliberate 32-bit collision to prove correctness never depends on it |
| (b) cycle/missing child in owned subtree ⇒ partial + unknown; non-boolean `selected` ⇒ unknown | §2.3 adds `intervalDefects` and states that in-interval damage makes the control `scan=partial`; §2.5 rule 1 then forces `unknown`. §2.5 rule 2 covers non-boolean `selected`. Cases I5/I6 |
| (c) nested controls, popup/relation borrowing, active-descendant identity | §2.2: popup search stops at a nested control root; outer interval excludes nested owned intervals; `controls` target must be an observed popup-ish role (`listbox`/`menu`/`MenuListPopup`/`tree`) resolving to exactly one node, else `none`+`absent`; `activeDescendantRef` must resolve to an in-interval observed node with positive `backendNodeId`. Cases I1–I4 |
| (d) do not call repeated per-control filters linear | §2.3 states the fixed bounded cost `O(MAX_CONTROLS × (MAX_OBS_NODES + MAX_OBS_EDGES))` = 120 000 interval comparisons, explicitly **not** linear, plus no-new-await/no-new-CDP |
| complete `controls[]` schema restored | §2.6a: exact key/type/bound table for `controls[]`, `controlScan`, `controlsTruncated`; `advisory:true`, `untrusted:true`, `visibilityMeasured:false` literals; `MAX_CONTROLS_CHARS` includes metadata and 20 is a maximum, never a promise (G3) |

## 10. Revision 4 — final schema precision (accepted architecture)

| Root item | Resolution |
|---|---|
| `multiple` and `expanded` must be in the canonical `sum=` field table so a field-only change cannot be invisible (`flagsOf` carries no `multiselectable`; its `expanded=` coerces and loses unknown) | §2.7 field table now lists `multiple` and `expanded` as explicit tri-state fields `1`/`0`/`?`, with a stated rationale paragraph and two worked examples. The readable `expanded=` token keeps its current meaning; `sum=` is the tri-state authority. Cases **I8**/**I9** assert absent→false changes the token and the diff |
| Clarify the relation target root is itself owned, despite excluding deeper nested controls | §2.2 nested-ownership bullet rewritten: the resolved subtree **root** belongs to its owner's interval; exclusion starts at controls nested **below** that root. Case **I7** asserts a combobox counts its named listbox's 3 options |

No new bounds, fields, arguments, tools or permissions were added in this revision.

## 11. Amendment - minimal public MCP route (docs only)

**Status: PROPOSED, awaiting root ack before implementation. Not implemented, not a PASS.**
Scope: one narrow public projection so an MCP client can request the advisory control summary. No
runtime change is authorised by this section.

### 11.1 Source facts (read directly at `HEAD 0f24350`; graph returned no usable nodes)

| Fact | Evidence |
|---|---|
| The MCP `chrome_page` schema has **no** `observation` key at all | no `observation: z.` declaration exists anywhere in `mcp/src/index.js`; the 45-key `core` profile list (`index.js:381`) and the 27-key `minimal` list (`index.js:398`) both omit it |
| Existing `observation`-named surface is unrelated | `obsId`/`cursor`/`spans`/`extractor` (`index.js:671-674`) belong to the `observe`/`observe_read`/`observe_cite` facade, whose contract lists `observationId` (`mcp/src/obs-contract.mjs`) |
| The public `observe` facade deliberately does **not** surface identity | `obs-contract.mjs` `observe.output` has `observationId/observedAt/extractor/usedChars/truncated/totalChars`; no `identity`, no `revision`, no `epoch` |
| A profile projection strips undeclared keys | `server.tool` wrapper (`index.js:467-476`) builds `filtered` from `p.keys` only; an undeclared key is dropped before the handler |
| Extension already gates and returns the summary | `lib/tools/inspect.js` `registerSnapshot` passes `observation: args.observation===true`, and returns `data.controls`/`data.controlScan`/`data.controlsTruncated` **only** inside the `args.observation===true` branch |
| Extension `observation` also returns an **internal producer identity payload** | same branch sets `data.observation = {identity, revision, epoch}` — the internal capture proof, not a public contract |
| `data` is **never** forwarded to an MCP client | `call()` (`index.js:36-95`) emits `res.text` only, plus `data.base64`/`screenshot`/`viewports`/`browserLabel`; `res.data` is otherwise dropped |
| Control summary already reaches `text` | `flags` carry `sel=`, `ad=`, `scan=`, `sum=` (`lib/snapshot.js:117`), rendered by `lineOf`, so the advisory summary is in the `text` channel today when the opt-in is on |
| No `mode` value exists for this | `mode` enum (`index.js:854-885`) is audit/read_text oriented; `snapshot`'s extension handler never reads `args.mode` |

### 11.2 Rejected routes

- **Reusing an existing `mode` value** — rejected. The enum has no control-observation member, `snapshot` does not read `mode`, and adding a value would overload an audit/read_text enum. Higher ambiguity for no benefit.
- **Exposing the extension's `observation:true` verbatim as a public passthrough** — rejected. That branch also produces `data.observation.identity/revision/epoch`, the internal producer proof. Even though `call()` currently drops `data`, relying on "it happens to be dropped" would make an internal proof field part of the intended public path.
- **A new tool, permission or error code** — rejected; none is needed.

### 11.3 Chosen route: one explicit advisory boolean

Add **one** optional boolean to the existing `snapshot` action:

```
controlSummary?: boolean    // default false; advisory control observation
```

Wiring, exactly four points:

1. **MCP schema** (`mcp/src/index.js`, next to the existing `snapshot` keys at ~L721-731):
   `controlSummary: z.boolean().optional().describe("snapshot: advisory control/option summary (expanded/selected/observed option count/labels). Read-only, untrusted, no visibility claim.")`
2. **MCP profile lists** — add `"controlSummary"` to the `chrome_page` `core` keys (~L381) and the `minimal` keys (~L398). Without this the projection strips it. This is the only schema-surface change.
3. **Forwarding** (`index.js` handler ~L1015-1049): map it onto the extension's existing internal flag and **never** forward the raw public name as-is for identity reasons:
   `if (action === "snapshot" && args.controlSummary === true) a.observation = true;`
   Nothing else changes; when absent, no key is set and the default output is untouched.
4. **Return projection** — a bounded, **allowlist-only counter header**, because `data` is dropped.
   `data.controlsTruncated` / `data.controlScan` / `data.controls` never reach an MCP client, so a
   `MAX_CONTROLS_CHARS` (4096) prefix drop could hide **every** row while the public `text` still
   looks complete. The public channel therefore needs an explicit marker it can actually see.

   When — and only when — `controlSummary:true`, the returned `text` is **prepended** with one
   single-line header built from the extension's `controlScan` + `controlsTruncated` metadata:

   ```
   [control-summary advisory=true untrusted=true visibilityMeasured=false emitted=<n> observed=<n> truncated=<true|false> capped=<true|false>]
   ```

   Rules for the header:

   - **Allowlist only, static shape, fixed order.** Only the six literal flags shown plus two
     integers and two booleans. Every key name is a constant in shipped code.
   - **No page-controlled content whatsoever.** No label text, no `sum=`/`opth=` payload, no node
     names, no URLs. Labels already travel in the ordinary `text` control lines via the summary
     flags (§2.7), so the header must not repeat or enrich them.
   - **No internal producer data.** No `data.observation`, no `identity`, `revision`, `epoch`,
     `loaderId`, session or frame values, and nothing derived from them.
   - **Unknown is never faked as `0`.** If `controlScan`/`controlsTruncated` is absent or
     unreadable, `emitted`, `observed`, `truncated` and `capped` render as `unknown`:
     `[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=unknown observed=unknown truncated=unknown capped=unknown]`.
     A fabricated `0`/`false` is a contract violation, because `0` is a real measured count.
   - **Missing metadata is not success.** An `unknown` header explicitly says the public summary
     cannot confirm completeness; it must not read as "no controls" or "nothing truncated".
   - **`truncated=true` is the public evidence** that rows were dropped by either the 20-control cap
     or the 4096-byte budget — including the case where the prefix keeps zero rows.
   - Placed as the **first** line so it survives any later client-side truncation of the tail
     (`budgetTokens` slicing at `index.js:57-61` truncates from the end).

   Delivery mechanism — **a boolean projection flag on the existing `call()` adapter**, not a global
   response change and **not** a precomputed header string. Actual signature today is
   `async function call(name, args, { image = false } = {})` (`index.js:36`). Extend only that
   options object:

   ```
   async function call(name, args, { image = false, controlHeader = false } = {})
   ```

   `controlHeader` is a **boolean**, default `false`. The handler cannot build the header itself — it
   has not seen `res.data`, which is produced by `bridge.callTool()` inside `call()`. So the header is
   computed **after** the response arrives, inside `call()`, from `res.data`:

   ```
   // index.js, inside call(), after `res` is obtained and `rawText` is set,
   // and BEFORE the budgetTokens slice (index.js:57-61).
   if (controlHeader === true) {
     const scan = res?.data?.controlScan ?? null;
     const truncated = res?.data?.controlsTruncated;
     const n = (v) => (Number.isInteger(v) && v >= 0 ? String(v) : "unknown");
     const b = (v) => (typeof v === "boolean" ? String(v) : "unknown");
     const header =
       "[control-summary advisory=true untrusted=true visibilityMeasured=false" +
       ` emitted=${n(scan?.controlsEmitted)} observed=${n(scan?.controlsObserved)}` +
       ` truncated=${b(truncated)} capped=${b(scan?.capped)}]`;
     rawText = `${header}\n${rawText}`;
   }
   ```

   Ordering is a requirement, not a detail: the prepend must happen **before** the `budgetTokens`
   slice, so a tail cut cannot remove the header.

   `dispatch(map, action, args, opts)` forwards `opts` **unchanged** to `call()`; it needs no
   knowledge of the flag. The `chrome_page` handler enables it on exactly one path:

   ```
   // chrome_page handler, in the existing dispatch call (~index.js:1049)
   const opts = { image: <existing expression> };
   if (action === "snapshot" && args.controlSummary === true) opts.controlHeader = true;
   return dispatch(PAGE_ACTIONS, action, a, opts);
   ```

   Every other tool, action and response keeps current behaviour, because the flag stays `false`
   everywhere else. `call()` is shared by all tools, so the guard is the boolean itself plus the
   single enabling site; no global response shape changes.

   Because the header is derived only from `controlScan`/`controlsTruncated` through the `n()`/`b()`
   allowlist above, it cannot carry page content or internal producer data by construction.

   **Public surface promise, stated precisely:** the public MCP contract is a **text** control
   summary plus this header. Typed `data.controls` remains an **extension-internal** payload. This
   amendment does **not** promise typed JSON to public MCP clients, and it adds no result field, tool,
   action or permission.

   When `controlSummary` is absent or `false`, no header is produced and the output is
   **byte-identical** to today.

   Retained lock: `data.observation` and every internal producer field must **never** be forwarded on
   this path. No future change may surface `identity`/`revision`/`epoch`/`loaderId`/session data
   without a separate accepted contract.

Identity-surface lock reworded for accuracy: the guarantee is about **internal sentinel fields**, not
about words appearing in page content. A page may legitimately contain the words "identity", "epoch"
or "revision" in its own text; banning such words would corrupt honest page data. What must not leak
is the internal producer object and its sentinels (§11.5 J5).

Public/extension naming is intentionally **different** (`controlSummary` public, `observation` internal) so the public surface cannot be mistaken for the internal producer flag.

### 11.4 The "no new argument" claim, amended narrowly

§2.1 and §4.2 of this document state that the slice adds *no new public argument*. That claim is
**amended for this one item only**: without a public projection the extension capability is
unreachable from any MCP client, so a projection is necessary rather than optional. The amendment is
narrow:

- exactly **one** boolean, on the **existing** `snapshot` action;
- **no** new tool, action, permission, error code, or result field;
- no new public **typed JSON**; the public surface is the `text` summary plus a bounded allowlist
  header (§11.3), while `data.controls` stays extension-internal;
- default output byte-identical (boolean absent ⇒ nothing set, no header);
- the previous "no new public argument" wording is superseded **only** for `controlSummary`, and this
  is stated here rather than silently dropped.

### 11.5 Planned tests (planned only; none executed)

| # | Assertion |
|---|---|
| J1 | Real stdio `tools/list` advertises `controlSummary` on `chrome_page` under the active profile, and the `minimal` profile advertises it too |
| J2 | Real stdio call with `controlSummary:true` forwards `observation:true` to the registered extension tool (captured at the bridge/registered-dispatcher boundary) |
| J3 | Registered `snapshot` handler returns `data.controls`/`controlScan`/`controlsTruncated` when the flag is on, and **no** `data.controls` key when it is off |
| J4 | The MCP `text` returned to the client contains the advisory `sum=`/`scan=` markers when on, and is unchanged when off |
| J5 | **Internal sentinel fields are not leaked** on this path: no `data.observation` object and none of its `identity`/`revision`/`epoch` values, no `loaderId`, no session/frame identifiers, appear in any MCP client-visible content. This asserts on **internal field values and their sentinels**, not on the words themselves — a page may legitimately contain the words "identity", "epoch" or "revision" as ordinary text, and that must not be treated as a leak or stripped |
| J6 | `observe`/`observe_read`/`observe_cite`/`observe_revoke` request and response shapes are unchanged by this amendment |
| J7 | **Prefix cap forces public truncation to be visible.** With `MAX_CONTROLS_CHARS` (4096) admitting **zero** rows, the public `text` header still reports `truncated=true` and `emitted=0 observed=<n>`. The case fails if the client sees no truncation marker, or if the output reads as a complete summary |
| J8 | **Missing metadata ⇒ explicit unknown, never fake complete.** With `controlScan`/`controlsTruncated` absent or unreadable, the header renders `emitted=unknown observed=unknown truncated=unknown capped=unknown`. The case fails if any of those becomes `0`, `false`, or an absent-but-implied-complete header |

J5 is the internal-sentinel lock; it deliberately does **not** ban words in page content. J6 protects
the existing observation facade from scope creep. J7 and J8 make the two failure modes the header
exists to prevent — silent row loss and fabricated completeness — independently observable from the
**public** channel alone.

### 11.6 Boundaries

- Advisory and untrusted only: control data is page-derived, bounded, and carries no action ref
  (§2.8, §2.6a `advisory:true` / `untrusted:true` / `visibilityMeasured:false`).
- No budget change: no cap is raised, and the 200/400 KiB caps and the 6128/13289 B strict headroom
  are untouched. The MCP edit is outside `lib/`, so extension gzip is unchanged by it.
- The existing extension-internal `observation:true` path stays internal and unchanged; this
  amendment adds a public opt-in route **without** claiming the public MCP already had one.

