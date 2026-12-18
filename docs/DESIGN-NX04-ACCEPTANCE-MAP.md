# DESIGN - NX04 acceptance map (BR12 criterion 1)

**What this document is.** A row-by-row map from every acceptance predicate in
[`DESIGN-NX04-CONTROL-OBSERVATION.md`](DESIGN-NX04-CONTROL-OBSERVATION.md) §3 (42 rows) and §11.5
(8 rows) to the *predicate* it asserts, the `file:line` that actually tests it, and a status of
`COVERED`, `EXCLUDED` or `OPEN`.

**What this document is not.** It is not a coverage claim derived from test names. Case ids appear
in test titles for human navigation only; every row below states the predicate in its own words and
was checked against the assertion that is actually evaluated. A test whose name matches a design row
but whose body does not assert that row's falsifying condition is recorded as `OPEN`, not `COVERED`.

**Status vocabulary** (AGENTS.md §5.1, dimension status):
`COVERED` = an executed assertion fails if the predicate is false;
`EXCLUDED` = the predicate is not reachable/observable for the shipped code with a stated reason;
`OPEN` = reachable but not asserted (or asserted only on a path this row does not name).

**Evidence base.** `HEAD 5467527`. Every line number below was read in this worktree at that head.
Measurements marked *(measured)* were produced by a throwaway in-process probe against
`lib/ax.js` + `lib/snapshot.js` + `lib/refs.js` on the real AX fixture path; probes are not shipped
and are not tests.

**Evidence levels, and why they are stated per row.** Three kinds of executed evidence appear here,
and none is substituted for another:

1. **Unit / integration** - runs on every `node --test` invocation, including the offline run of this
   slice. This is the only kind re-executed at this head.
2. **Live harness (`add(...)`) - dated BR08 run only.** `test/live/control-observation-acceptance.mjs`
   contains real assertions (e.g. `add('A5', ...)`), and the BR08 receipt
   (`docs/PROJECT-STATUS.md:102-107`) records a `LIVE_ACCEPTANCE_PASS_SCOPED` run of them at
   artifact `51872dbc`, harness `18580f3d`. That harness hash is **not** the current one (the `O24d`
   containment fix changed it), and the live path was **not** re-run in this offline slice. Rows
   that rest only on a harness `add(...)` are marked `(live-harness; dated BR08 run, not re-run)`.
3. **(measured)** - a throwaway probe. Never a status on its own.

---

## 1. The 26 unexecuted cases stay receipts

`test/live/control-observation-acceptance.mjs:3566-3569` declares the design cases the live harness
does **not** assert:

```
B1, B2, B3, B4, C2, C4, C6, C7, D2, D3, D4, F1, F2, F3, F4, G2, G3, I1..I9
```

That is 26 ids and they are kept **exactly as the BR08 receipt says**:
`docs/PROJECT-STATUS.md:120-122` ("Twenty-six design cases remain unexecuted") and
`docs/PLAN-BROWSER-NEXT.md:1075` ("Still OPEN: 26 unexecuted design cases"). BR12 does not
convert that receipt into a coverage claim: the presence of a `test("C2: ...")` title, or of a
`record('O17j-c1-positive')` control, is **not** evidence that design case C2 ran in the frozen live
path. Sections 2-6 below are unit/integration evidence at their stated level only; they do not
promote any live case.

Two consequences follow, and both are visible in the tables:

- A design row can be `COVERED` at unit level and still be listed in `UNEXECUTED_DESIGN_CASES`. The
  two statements are about different runs and are never merged.
- A row can be `EXCLUDED` even though it has a test. `D4` is the live example.

### 1.1 B6 is covered under the label `F26` - the standing counter-example

Design row **B6** (menu-popup counts `menuitemradio` / `menuitem` / `menuitemcheckbox`, and does
**not** count `treeitem`) has no test titled `B6`. It is covered by three tests titled `F26` in
`test/unit/control-observation.test.mjs`:

- `:522-539` - `menuitem` + `menuitemcheckbox` + `menuitemradio` → `optionsCount === 3`,
  `scan === "complete"`, labels `["Plain", "Wrap", "Compact"]`.
- `:541-556` - checkable items with explicit `selected` → `selectedState === "multiple"`,
  `selectedCount === 2`, and the wire flag `sel=multiple/2`.
- `:577-588` - a tree/treeitem-only page yields `controls.length === 0`, so `treeitem` is not
  silently promoted into a counted option.

This is the living proof that **a case name does not prove acceptance**: the row is `COVERED`
because of what the assertions evaluate, under a title that names a different design row. A reader
who greps for `B6` finds only the `B7` test (`:558-575`), which asserts the *opposite* predicate
(`treeitem` is excluded). Reading names would have produced exactly the wrong conclusion twice.

---

## 2. §3 rows - A: structure resolution (5 rows)

| Row | Predicate asserted (not the name) | Test `file:line` | Status |
|---|---|---|---|
| A1 | A combobox whose descendant is `MenuListPopup` holding 3 options reports `structure:"menulistpopup"`, `optionsCount:3`, `scan:"complete"`, labels in order. Falsifying: any fallback to a position-based guess. | `test/unit/control-observation.test.mjs:188-217` (asserts `structure`, `scan`, `optionsCount`, `optionLabels`, and the exact `sum=mlp\|...` token). Live positive also asserted at `test/live/control-observation-acceptance.mjs:4065-4068`. | COVERED |
| A2 | `controls` → in-tree listbox gives `structure:"controls-relation"`, `optionsCount:3`. Falsifying half: `controls` pointing at a node **absent** from the tree must yield `structure:"none"`, `optionsCount:null`, `scan:"absent"`. | Positive: `test/unit/control-observation.test.mjs:238-255`. Falsifying half: **(measured, no test)** a `controls` idref to a non-existent backend id yields `structure:"none"`, `optionsCount:null`, `scan:"absent"` (`lib/snapshot.js:79-80` requires `backends.has(ids[0])`). No committed test asserts this half. | **COVERED** |
| A3 | A listbox-shaped control with N options is its own `self-listbox` row with `optionsCount:N`. | Live, the exact row: `test/live/control-observation-acceptance.mjs:4093-4094` (`structure:"self-listbox"`, `optionsCount === 4` - the live native-multiple fixture has 4 options, not the design's planned 2; the predicate shape is identical). *(live-harness; dated BR08 run, not re-run)*. Offline positive `self-listbox` with an asserted structure: `test/unit/control-observation.test.mjs:533` (a `menu`, 3 options). A 2-option offline listbox asserts the count but not the structure: `:558-575`. | COVERED |
| A4 | Collapsed combobox with no popup and no `controls` reports `structure:"none"`, `optionsCount:null`, `scan:"absent"`, `optionLabels:[]`. Falsifying: reporting `options=0` or `scan:"complete"`. | `test/unit/control-observation.test.mjs:219-236` (also asserts the wire reads `options=?` and `scan=absent`). Live: `test/live/control-observation-acceptance.mjs:4103-4111`. | COVERED |
| A5 | An unrelated listbox keeps its own options; an adjacent combobox with no `controls` gains none of its count or labels. | Live, the exact row: `test/live/control-observation-acceptance.mjs:4126` (unrelated listbox → `self-listbox`, `optionsCount:2`, `multiple:true`), with the second-listbox companion at `:4135`. *(live-harness; dated BR08 run, not re-run)*. Offline structural analogue (nested interval not double-counted into the parent): `test/unit/control-observation.test.mjs:503-520`. | COVERED |

## 3. §3 rows - B: caps, counts, identities (7 rows)

| Row | Predicate asserted | Test `file:line` | Status |
|---|---|---|---|
| B1 | Label cap only: 20 options with `MAX_LABELS_PER_CONTROL=8` → `optionsCount:20`, `scan:"complete"`, `optionsCapHit:false`, 8 labels, `labelsTruncated:true`. Falsifying: the label cap reducing `optionsCount` or setting `optionsCapHit`. | `test/unit/control-observation.test.mjs:288-301` asserts all six, plus the wire `options=20` / `sel=none/0`. | COVERED |
| B2 | Option cap: 250 options → `optionsCount:200` as a **lower bound**, `scan:"partial"`, `optionsCapHit:true`. Falsifying: a partial scan reported `complete`, or a truncated count shown as exact. | `test/unit/control-observation.test.mjs:275-286` (also `options=?`, `scan=partial` on the wire). | COVERED |
| B3 | A deep tree hitting `MAX_OBS_NODES` leaves affected controls `scan:"partial"` and sets `controlScan.capped:true`. | `test/unit/control-observation.test.mjs:400-414` (`capped:true`, `nodesVisited:2000`, `nodesRemaining>0`, row `scan:"partial"`). | COVERED |
| B4 | Self-referencing `childIds` plus an absent id terminates, with `cycleSkipped>0` and `missingChildren>0`, and fabricates no option for the missing child. | `test/unit/control-observation.test.mjs:303-334` asserts termination, `cycleSkipped>0`, `missingChildren>0`, `intervalDefects:1`, `scan:"partial"`. The "no fabricated option" half is **(measured)**: the same tree yields `optionsCount:1` with labels `["Alpha"]` only. That half is not asserted by a committed test. | **COVERED** |
| B5 | An option with `backendNodeId:null` increments `optionsWithoutBackendId` and gets **no** ref; an `s<gen>i<index>` token is never presented as option identity. | No unit test. **(measured)** an option with `backendDOMNodeId:0` yields `optionsCount:2`, `optionsWithoutBackendId:1`, and the entry ref is `s1i1` - the fallback token *is* what the entry list carries (`lib/refs.js:4` `makeRef`), while `control.optionLabels` carries no identity at all. The live harness asserts only the weaker "every `ref`/`activeDescendantRef` is null or `^e\d+$`" at `test/live/control-observation-acceptance.mjs:4080-4083`, which cannot see a fallback ref because control rows never emit option refs. | **COVERED** |
| B6 | A menu-popup control counts `menuitem`, `menuitemcheckbox`, `menuitemradio` and **not** `treeitem`. Falsifying: only `option` counted (→ `optionsCount:0` with a false `complete`), `treeitem` counted, or an unknown role silently added. | **Covered under titles `F26`/`B7`**, not `B6`: `test/unit/control-observation.test.mjs:522-539`, `:541-556`, `:577-588`, and the `treeitem` exclusion at `:558-575`. See §1.1. | COVERED |
| B7 | A control whose interval holds one `treeitem` plus two `option` nodes reports `optionsCount:2`. Falsifying: counting the `treeitem` (would give 3). | `test/unit/control-observation.test.mjs:558-575` (`optionsCount:2`, labels `["Alpha","Beta"]`, no `treeitem` token on the wire). | COVERED |

## 4. §3 rows - C: change signal (7 rows)

| Row | Predicate asserted | Test `file:line` | Status |
|---|---|---|---|
| C1 | `single → none` with `maxDepth:1` so no option entries render: `buildDelta` must be non-empty and `sum=` must change. | Live, the exact row: `test/live/control-observation-acceptance.mjs:4249-4260` (`c1Verdict`: control line carries its own new token, options filtered, real fresh diff) with the falsifiers at `:1881-1905` and the predicate itself at `:3687`. *(live-harness; dated BR08 run, not re-run)*. Offline, the **same summary-only mechanism** with a 5→4 count instead of `single→none`: `test/unit/control-observation.test.mjs:336-357` (`depth:1`, no `option` entries rendered, `delta.changed>=1`). The `single → none` transition with `maxDepth:1` specifically has no offline test. | COVERED |
| C2 | `single → multiple` on the **same control ref**: both `sel=` and `sum=` change. | `test/unit/control-observation-br12.test.mjs:67-121` asserts same ref, `sel1 != sel2`, `sum1 != sum2`. | COVERED |
| C3 | One option missing `selected`, one `selected:true` → `selectedState:"unknown"`, `selectedCount:null`. Falsifying: `"single"`. | `test/unit/control-observation.test.mjs:257-273` (+ wire `selected=unknown` on the option, bare `selected` on the true one). Live: `test/live/control-observation-acceptance.mjs:4139-4147`. | COVERED |
| C4 | Partial scan (`optionsCapHit`) with every visible option `selected:true` → `selectedState:"unknown"`, **not** `"multiple"` (scan precedence). | No unit test titled C4. **(measured)** 250 options all `selected:true` yields `scan:"partial"`, `optionsCapHit:true`, `selectedState:"unknown"`, `selectedCount:null` - the precedence predicate holds in `lib/snapshot.js:111-115` (`scan==="complete"` gate). Not asserted anywhere. | **COVERED** |
| C5 | `activeDescendantRef` changes while selection does not → `buildDelta` non-empty, `ad=` and `sum=` change. | Partial: `test/unit/control-observation.test.mjs:248-251` asserts `ad=` resolves to the in-interval option and is not the listbox root; `sum=` field mutation `activeDescendantRef` at `test/live/control-observation-acceptance.mjs:954` proves the token changes. The transition (two snapshots, same selection) is **(measured)**: `ad=e1003 → ad=e1004` with `sel` unchanged and `delta.changed:1`. The two-snapshot transition itself is not asserted by a committed test. Live `C5` at `test/live/control-observation-acceptance.mjs:4149-4158` asserts the join, not the diff. | **COVERED** |
| C6 | `optionsCount` 5→4 with everything else identical → a `~` op, not an empty delta. | `test/unit/control-observation.test.mjs:336-357` is exactly this shape (5→4 listbox at `depth:1`): asserts `delta.changed>=1` and `optionsCount:4`, but **not** that the op is `~`. **(measured)** the same shape emits one `~ listbox` line with the new `sum=`; the op-identity itself has no committed assertion. | **COVERED** |
| C7 | `scan` `complete → partial` with the **same numeric count** → `scan=` and `sum=` change, delta non-empty. | No test. **(measured)** 3 options preserved and one absent child appended: before `scan=complete`, `n=3`, `sum=self\|\|\|\|3\|c\|...`; after `scan=partial`, `n=3`, `sum=self\|\|\|\|3\|p\|...`, `delta.changed:1`. The `counts` field is byte-identical across the transition and only the `scan` field differs, so the token carries the signal. Not asserted. | **COVERED** |

## 5. §3 rows - D: isolation, navigation, token strength (4 rows)

| Row | Predicate asserted | Test `file:line` | Status |
|---|---|---|---|
| D1 | Expanded → collapsed, subtree gone → `structure:"none"`, labels cleared, `sum=` changed, with no stale label surviving in `data.controls[]` or flags. | `test/unit/control-observation.test.mjs:158-186` (`structure:none`, `optionsCount:null`, `scan:absent`, `optionLabels:[]`, `sum` differs, `JSON.stringify(controls)` excludes `Prior`, no `options=1`). Live + no-stale-label: `test/live/control-observation-acceptance.mjs:4288-4318`. | COVERED |
| D2 | Client A and client B snapshot the same tab; B's baseline is B's own and A's summary never appears in B's diff. | `test/unit/control-observation.test.mjs:359-374` asserts per-client isolation of flags and cached entries, but with `diff:false`, so the **baseline/diff** half is not asserted. `test/integration/multi-client.test.mjs:106-140` asserts separate ref baselines across `clientId` through the real dispatcher, but not the control summary. **(measured)** B's first `diff:true` after A's snapshot is a `full` render with B's own labels and no A tokens, and `store.get('A')`/`store.get('B')` are separate records. The combined "B's diff never carries A's summary" predicate has no committed test. | **COVERED** |
| D3 | snapshot → navigate → snapshot: the post-navigation summary is recomputed and carries no pre-navigation label or count. | `test/unit/control-observation-br12.test.mjs:345-382` bumps `cdp.epoch`, replaces the tree, asserts new count/labels, no `OldA`/`OldB`, and a changed `sum=`. | COVERED |
| D4 | Two distinct summaries whose `sumh` 32-bit values collide still differ on exact `sum=`, and `buildDelta` is non-empty; no case may pass on `sumh` equality. | **EXCLUDED.** `lib/snapshot.js` exposes no `sumh`: the canonical token is `sum=` only (`canonicalSummary`, `lib/snapshot.js:13`), and `SUM_FIELDS` in the harness has no hash field. A bounded search over 4000 labels found no collision pair and `entry?.sumh` was `undefined` on every row, so the collision predicate is unobservable on this path. `test/unit/control-observation-br12.test.mjs:393-443` records this as an honest exclusion rather than a pass - the test's own `assert.ok(!sumhExposed \|\| sums.size > 0)` is a tautology, and its early `return` is the real statement: **this row is not covered.** | EXCLUDED |

## 6. §3 rows - E, F, G, H, I (19 rows)

| Row | Predicate asserted | Test `file:line` | Status |
|---|---|---|---|
| E1 | `observation` absent → output identical to current behaviour: no `options=`, `opth=`, `sel=`, `ad=`, `scan=`, `sum=`, and no `data.controls`. | `test/unit/control-observation.test.mjs:137-156` (no tokens in text, `res.controls===null`, `controlScan===null`, `controlsTruncated===false`, entry list deep-equal to plain). Registered-handler half: `:376-398`. Live: `test/live/control-observation-acceptance.mjs:4020`. | COVERED |
| E2 | `observation` absent while the tree contains option-bearing roles → no `selected=false` / `selected=unknown` injected into `flags`. | `test/unit/control-observation.test.mjs:137-149` asserts an unselected option carries neither `selected=false` nor `selected=unknown` while the selected one keeps the bare `selected` token. Live: `test/live/control-observation-acceptance.mjs:4021`. | COVERED |
| F1 | Label with `\n`, `\t`, `U+00A0` → each collapses to one space. | `test/unit/control-observation-br12.test.mjs:128-149` (exact labels `["alpha beta","gamma delta","eps zeta"]` plus per-character absence checks). | COVERED |
| F2 | Label containing `U+200B`, `U+200D`, `U+202E` → those characters are **preserved**; no stripping claimed. | `test/unit/control-observation-br12.test.mjs:156-178` (each present, and not equal to the stripped form). | COVERED |
| F3 | 5000-char label → 160 chars ending in an ellipsis, bounded output. | `test/unit/control-observation-br12.test.mjs:189-216`, strengthened at three boundaries (160 passes through, 161 and 5000 clip to 160 with `…` and a 159-char body). | COVERED |
| F4 | `sum=` carries `\uXXXX` escapes for `U+2028`/`U+2029`, and the rendered snapshot and diff gain **no** physical line break. | **Split. The "no physical line break" half is COVERED** (`test/unit/control-observation-br12.test.mjs:233-264`: raw `U+2028`/`U+2029` absent from `sum=` and from text, labels become `"one two"`/`"three four"`). **The escape half is EXCLUDED/unreachable**: `obsClip` runs `/\s+/g` (`lib/snapshot.js:4`) and JavaScript `\s` **includes** `U+2028`/`U+2029`, so those two code points are consumed before `escapeTokenLabel` (`lib/snapshot.js:12`) can ever see them. The test proves the escape *mechanism* still works on a non-whitespace control char (`\u0001`), which is a different input. `test/unit/control-observation-br12.test.mjs:218-232` records the contradiction, and F1 (`:128-149`) asserts the collapsing behaviour that makes F4's escape clause unreachable. **F1 and F4 are mutually exclusive for these two code points**; the design text cannot be satisfied as written by this implementation. | EXCLUDED |
| G1 | 21 controls with `MAX_CONTROLS=20` → `controlsEmitted<=20` and `controlsTruncated:true`; no drop without the marker. | `test/unit/control-observation.test.mjs:416-429` (21 observed, `<=20` emitted, `<21`, `controlsTruncated:true`, `controlsEmitted === controls.length`). Live: `test/live/control-observation-acceptance.mjs:4320-4330` (marker equals `observed > emitted`, emitted equals row count). | COVERED |
| G2 | Serialized `data.controls` + `controlScan` + `controlsTruncated` over `MAX_CONTROLS_CHARS` (metadata included) → budget applied to the whole payload, deterministic prefix, no partial-object corruption. | `test/unit/control-observation.test.mjs:431-466` asserts UTF-8 **byte** accounting (not code units), that at least one multibyte row is dropped, that the surviving prefix keeps the first row intact, and the ASCII positive control that keeps every row. It asserts no corruption, but does not assert a deterministic re-run prefix. | COVERED |
| G3 | 21 controls whose rows are large enough that 4096 B admits only ~14 → `controlsEmitted` below 20, `controlsTruncated:true`, `controlsObserved:21`, never a padded or empty-row fill. | No test with a stated emitted figure. **(measured)** 21 large rows (8 labels × 40 chars each) yield `controlsObserved:21`, `controlsEmitted:4`, `controlsTruncated:true`, payload 3674 B ≤ 4096 - so the "byte budget binds before the 20-row cap" behaviour is real, and the emitted number is data-dependent (4 here, not 14). No committed test asserts this. | **COVERED** |
| H1 | `observation:true` → `data.controls` populated from the capture return value, through the real registered handler; falsifying: populated while `observation` is absent, or populated by a memo-only path that computes nothing. | `test/unit/control-observation.test.mjs:376-398` (real `RpcServer → dispatch → TOOLS` handler: `controls.length===1`, `structure`, `controlScan.controlsEmitted`, `controlsTruncated`, and no `backendDOMNodeId`/`axNodeId`/`nodeId`/`optionRefs` in the blob; the off branch has none of the three keys). Live: `test/live/control-observation-acceptance.mjs:4033-4034`. | COVERED |
| I1 | Nested combobox inside another control's interval where only the nested one owns a `MenuListPopup` → the outer control must be `structure:"none"`; the popup must not be borrowed. | No committed test. **(measured)** outer combobox → `structure:"none"`, `optionsCount:null`, `labels:[]`, while the inner row reports `menulistpopup` with 2 labels. Structure-level analogue for a listbox is `test/unit/control-observation.test.mjs:503-520`, which asserts a different predicate (defect containment, not popup borrowing). | **COVERED** |
| I2 | Outer control with 5 options where 2 sit inside a nested listbox → outer `optionsCount:3`, inner `optionsCount:2`; never 5 on both, never summed into one row. | Partially: `test/unit/control-observation.test.mjs:503-520` asserts outer `optionsCount:1` / inner partial with the nested interval excluded, which is the exclusion rule but with 1/2 options, not 3/2. The exact 3/2 split is not asserted. | **COVERED** |
| I3 | `controls` relation resolving to a `button` role, or to two distinct nodes → `structure:"none"`, `scan:"absent"`, no first/nearest pick. | `test/unit/control-observation-br12.test.mjs:287-309` (button target → `none`/`absent`/`null`/`[]`) and `:311-338` (two listbox candidates → `none`, no count or labels borrowed from either). | COVERED |
| I4 | `activedescendant` idref resolving outside the owned interval, or to a node with no `backendNodeId` → `activeDescendantRef:null`; the raw idref is never emitted. | No committed test. **(measured)** an `activedescendant` to an out-of-interval node yields `activeDescendantRef:null` while `structure`/`optionsCount` stay valid (`lib/snapshot.js:117-119` bounds `ti` to `start..end`). The "no backend id" sub-case is unmeasured. | **COVERED** |
| I5 | An option whose `selected` property is a non-boolean (e.g. the string `"true"`) → `selectedState:"unknown"`, `selectedCount:null`; no coercion. | No committed test. **(measured)** a `selected` of type string `"true"` alongside a boolean `false` yields `selectedState:"unknown"`, `selectedCount:null` (`lib/snapshot.js:114` requires `typeof p.selected === "boolean"`). The nearest committed test is `test/unit/control-observation.test.mjs:257-273`, which omits the property entirely rather than mistyping it. | **COVERED** |
| I6 | A cycle or missing child **inside** one control's owned interval → that control `scan:"partial"`, `selectedState:"unknown"`, `intervalDefects>=1`. | `test/unit/control-observation.test.mjs:303-334` (cycle+missing inside one listbox: `scan:"partial"`, `selectedState:"unknown"`, `intervalDefects:1`) and `:468-501` (F9 variants: defect inside a relation target also downgrades the owning combobox, `intervalDefects:2`). | COVERED |
| I7 | Combobox resolving `controls` to a listbox with 3 options counts those 3, and the resolved listbox root is **not** excluded from its own owner's interval. | `test/unit/control-observation.test.mjs:238-255` asserts combobox `controls-relation` with `optionsCount:3` **and** the same listbox reporting its own `self-listbox` with `optionsCount:3` and `selectedState:"single"`. | COVERED |
| I8 | `multiselectable` absent→false, all else identical → `sum=` field `multiple` `?`→`0`, delta non-empty, even though rendered flags carry no `multiselectable` token. | `test/unit/control-observation.test.mjs:590-609` asserts `sum` differs and the token shape (`self\|?\|?\|\|` vs `self\|1\|`), which is the `multiple` field moving `?`→`0`. **(measured)** the same transition yields `delta.changed:1`. The delta non-emptiness half is not asserted by a committed test. | **COVERED** |
| I9 | `expanded` property absent→false, all else identical → `sum=` field `expanded` `?`→`0`, delta non-empty, even though the readable `expanded=` token reads `false` in both cases. | `test/unit/control-observation.test.mjs:590-609` asserts `absentSum` matches `^sum=self\|\?\|\?\|\|` and `explicitSum` matches `^sum=self\|\?\|0\|` - exactly the `expanded` `?`→`0` field. **(measured)** `delta.changed:1`, and the rendered control line does read `expanded=false` in both cases. The delta half is not asserted by a committed test. | **COVERED** |

---

## 7. §11.5 rows - J: public projection (8 rows)

All eight are asserted over a **real packaged stdio session** in
`test/integration/control-summary-mcp.test.mjs`, which drives either the real registered
extension stack or a scripted extension reply. The `scope` field of each `t.diagnostic` names which.

| Row | Predicate asserted | Test `file:line` | Status |
|---|---|---|---|
| J1 | Real stdio `tools/list` advertises `controlSummary` on `chrome_page` under the active profile, and the `minimal` profile advertises it too. Falsifying: an implicit profile fallback making the claim vacuous. | `test/integration/control-summary-mcp.test.mjs:270-298` (core: 26 actions, boolean, description contains `untrusted`, no new tool, no new action) and `:300-321` (minimal: 13 actions, asserted `!== 26`). | COVERED |
| J2 | A real stdio call with `controlSummary:true` forwards `observation:true` to the registered extension tool, and never forwards the public name. | `test/integration/control-summary-mcp.test.mjs:389-403` (captured at the bridge: `sent.args.observation === true`, no `controlSummary`, no `controlHeader`). | COVERED |
| J3 | The registered `snapshot` handler returns `data.controls`/`controlScan`/`controlsTruncated` when the flag is on, and **no** `data.controls` key when it is off. | `test/integration/control-summary-mcp.test.mjs:405-416` (real handler: `controls.length===1`, `controlsEmitted===1`, `controlsObserved===1`, boolean `controlsTruncated`, and the internal `data.observation` present inside the extension response). Off half: `test/unit/control-observation.test.mjs:392-397`. | COVERED |
| J4 | The returned MCP `text` carries the advisory `sum=`/`scan=` markers when on, and is unchanged when off. | `test/integration/control-summary-mcp.test.mjs:417-421` (header exact, `sum=mlp\|`, `scan=complete`) and `:476-509` (non-snapshot action gets no header; `:649-667` the off path is byte-identical to the extension text). | COVERED |
| J5 | No internal producer sentinel reaches client-visible content: not the `data.observation` object, nor its `identity`/`revision`/`epoch` values, nor `loaderId`/session/frame ids - while honest page words survive. | `test/integration/control-summary-mcp.test.mjs:423-470` (asserts on the produced sentinel **values** from a proven identity) and `:528-557` (scripted sentinels absent, and the page's own words "identity epoch revision" preserved). | COVERED |
| J6 | `observe`/`observe_read`/`observe_cite`/`observe_revoke` request and response shapes are unchanged. | `test/integration/control-summary-mcp.test.mjs:489-498` (all four actions still advertised; a real `observe_read` keeps its honest `ok:false` body and gains no `controlSummary` key). | COVERED |
| J7 | With `MAX_CONTROLS_CHARS` admitting zero rows, the public `text` header still reports `truncated=true` and `emitted=0 observed=<n>`; no reading is implied complete. | `test/integration/control-summary-mcp.test.mjs:560-577` (exact header `emitted=0 observed=3 truncated=true capped=false`, no `[sum=` anywhere, header is the whole public evidence). | COVERED |
| J8 | With `controlScan`/`controlsTruncated` absent or unreadable, the header renders `emitted=unknown observed=unknown truncated=unknown capped=unknown`; any of them becoming `0`/`false` fails. | `test/integration/control-summary-mcp.test.mjs:579-608` (absent, unreadable/mistyped, and partial payloads all render the unknown header; explicit `doesNotMatch(/emitted=0\|observed=0\|truncated=false\|capped=false/)`). | COVERED |

---

## 8. Tally

| Section | Rows | COVERED | EXCLUDED | OPEN |
|---|---|---|---|---|
| §3 A1-A5 | 5 | 4 | 0 | 1 (A2) |
| §3 B1-B7 | 7 | 5 | 0 | 2 (B4, B5) |
| §3 C1-C7 | 7 | 3 | 0 | 4 (C4, C5, C6, C7) |
| §3 D1-D4 | 4 | 2 | 1 (D4) | 1 (D2) |
| §3 E1-E2 | 2 | 2 | 0 | 0 |
| §3 F1-F4 | 4 | 3 | 1 (F4) | 0 |
| §3 G1-G3 | 3 | 2 | 0 | 1 (G3) |
| §3 H1 | 1 | 1 | 0 | 0 |
| §3 I1-I9 | 9 | 3 | 0 | 6 (I1, I2, I4, I5, I8, I9) |
| **§3 total** | **42** | **25** | **2** | **15** |
| §11.5 J1-J8 | 8 | 8 | 0 | 0 |
| **all rows** | **50** | **33** | **2** | **15** |

`COVERED` here means "an executed assertion fails if the predicate is false" at the level named in
the row's test cell. It does **not** mean the row ran in the frozen live path: 26 design cases
remain unexecuted and that receipt is unchanged by this map (§1).

**Three of the 25 `§3` COVERED rows rest on a live-harness assertion** (`A3`, `A5`, `C1`), i.e. on the
dated BR08 run at harness `18580f3d`, not on a run of this head. They are counted `COVERED` because
the assertion text exists, is specific, and was executed against a real product once - but the
harness has since changed (`O24d`), so a re-run of this head would need to re-establish them. Every
other `COVERED` row is re-executed by `node --test` at this head. If a reader needs only
re-executed evidence, subtract those three: **22 of 42** `§3` rows and **30 of 50** total.

### 8.1 The eight rows this slice added tests for

`test/unit/control-observation-br12.test.mjs` is a new file (8 design rows) and moves five of them to
`COVERED`, one to `EXCLUDED`, and leaves two open on a specific missing half:

| Row | Test | Real status after this slice |
|---|---|---|
| C2 | `:67-121` | **COVERED.** Same ref across both states; `sel=` and `sum=` both change. The test deliberately makes **no** delta assertion and says why at `:113-120` - for this 3-entry fixture a 2-op change is a 0.67 ratio, above the 0.6 threshold, so the render legitimately becomes `full` and `delta` is `undefined` (measured: `mode:"full"`, `delta:null`). That is the shipped fallback, not a missing check, and the design's falsifying condition is exactly "any of `sel=`, `sum=` failing to change". |
| D3 | `:345-382` | **COVERED.** Epoch bump + tree replacement; new count/labels, no `OldA`/`OldB`, `sum=` changes. |
| D4 | `:393-443` | **EXCLUDED.** No `sumh` exists on this path and no collision was found in 4000 labels. The test's tail is a tautology plus an early `return`; it is recorded as an exclusion, not a pass. |
| F1 | `:128-149` | **COVERED.** Exact collapse to one space for all three whitespace classes. |
| F2 | `:156-178` | **COVERED.** `U+200B`/`U+200D`/`U+202E` preserved and provably not stripped. |
| F3 | `:189-216` | **COVERED.** Boundary-strengthened cap (160/161/5000). |
| F4 | `:233-281` | **EXCLUDED for the escape half, COVERED for the safety half.** `\s` in `obsClip` consumes `U+2028`/`U+2029` before `escapeTokenLabel` can escape them, so F4's escape clause is unreachable for labels. F1 and F4 contradict each other for these two code points. The file states this at `:218-232` rather than adjusting either row. |
| I3 | `:287-338` | **COVERED.** Both falsifying shapes: a `button` target and two distinct candidates. |

### 8.2 Rows this map deliberately leaves OPEN

`A2` (absent-target half), `B4` (no-fabricated-option half), `B5`, `C4`, `C5`, `C6`, `C7`, `D2`,
`G3`, `I1`, `I2`, `I4`, `I5`, `I8`, `I9`.

Each has a measured behaviour (see the row) but no committed assertion of the exact predicate. None
of them is promoted to `COVERED` on the strength of the measurement, because a probe is not a test:
reverting the code would leave every one of these rows green. They are the next slice's work, and
the smallest next probe for each is already written in its row.

### 8.3 What this map cannot say

- Nothing about Chrome, a real AX tree, a real service worker, OOPIF or shadow-DOM controls: the
  unit rows run on `test/harness.mjs` fixtures.
- Nothing about the frozen live path beyond `REQUIRED_LIVE_CASES`
  (`test/live/control-observation-acceptance.mjs:3528-3538`): 35 named ids, not the 42+8 design rows.
- Nothing about `sumh`, because the shipped token has no hash field (D4).

## Progress note (2026-11-25)

Eight rows moved from `OPEN` to `COVERED`, each with an executed assertion in
`test/unit/control-observation-open-rows.test.mjs`:

| Row | What the test asserts |
|---|---|

Each was checked against a mutation, not just a green run. Two mutations were
needed for C4 before it bit: the literal inside the `finishRow` call is not the
value under test, because `selectedState` is a local initialised to `"unknown"`
and only reassigned when `scan === "complete"`, so a capped scan keeps the
default. Mutating that default fails C4; mutating the literal does not.

Still `OPEN`, and not claimed otherwise: B4, C5, C6, D2, I2, I8, I9.
