# Plan: BR18-A … BR18-E (mid-flight ref-identity fence)

Status: **plan only, no code written.** Base: `feat/br-acceptance-open-and-br18-20261125` @ `414f3e7`
(PR #86, 3 commits, CI green, 1585 tests, gate 13/13).

This document exists because the previous rounds kept producing "test exists but proves nothing".
Sections 1–4 are the evidence the plan is built on. Section 5 is the work. Section 6 is what I
will not claim.

---

## 1. What the predecessors did, and which parts are transferable

Six prior slices already solved this same shape of problem. Reading them in order shows a
converging method, not five different styles.

| Slice | Method it established | What it cost when skipped |
|---|---|---|
| **BR09** (`action-pipeline-identity.test.mjs`) | Write the test to fail for a *business* reason on the current code ("expected business RED"), then fix. Real `CdpManager`, real `RpcServer`, dispatch ledger from `cdp.rawSend`, not from the chrome mock. | A test built on the harness mock asserts an empty ledger and passes vacuously. |
| **BR10** (`DESIGN-BR10-FRAME-CLIENT-IDENTITY.md`) | Frame identity is `frameId` + `attachEpoch`, not `frameId` alone. A re-attach with the *same* loader must still be refused. | Accepting a same-loader re-attach is the "element looks fine but is a different node instance" bug. |
| **BR11** (`DESIGN-BR11-TYPE-IDENTITY.md`, `type-pipeline-identity.test.mjs`) | Freeze the contract *before* touching code: contract → boundaries → acceptance → packaged evidence. Separate "pre-effect failure" from "mid-effect failure". Allow cleanup (key-up) but forbid new writes. | Conflating the two produced an assertion that forbade residue the contract explicitly permitted. |
| **BR12 / NX04 map** | Mutation-verify every row. A green test whose mutation does not bite is not evidence. | I wrote six `if (entry) { assert }` tests that passed on a missing row, while closing the map that warns about exactly that. |
| **BR16** | Verdict and deliverable are two signals. Never rewrite a measured verdict because bookkeeping failed. | — |
| **BR18-F** | When closing a gap, *rewrite* the test that asserted the gap existed, and add a positive control. | The old test would go on passing after the fix, proving nothing. |

### What the external tools do about the same window

Researched 2026-11-25. Three sources matter, and they disagree in a way that is informative.

**Playwright** (`playwright.dev/docs/actionability`) auto-waits, and its per-action matrix is
the important part:

| Action | visible | stable | receives events | enabled | editable |
|---|---|---|---|---|---|
| `click` / `check` / `setChecked` | ✓ | ✓ | ✓ | ✓ | — |
| `fill` | ✓ | — | — | ✓ | ✓ |
| `selectOption` | ✓ | — | — | ✓ | — |
| `setInputFiles` | — | — | — | — | — |
| `hover` / `dragTo` | ✓ | ✓ | ✓ | — | — |

Two conclusions the plan adopts:

1. **The check set is per-action, not global.** A file input legitimately gets *no* actionability
   check at all. So fencing `upload_file` on identity is correct and must not be widened into an
   actionability gate — that would refuse inputs that Playwright happily accepts.
2. Playwright re-runs the whole check set **before each attempt**, not once at resolve time. That
   is precisely the mid-flight window BR18 is about.

**Cypress** (`docs.cypress.io/app/core-concepts/retry-ability`) states the opposite rule for
actions, deliberately:

> "Cypress does not retry most commands because they could potentially change the state of the
> application under test."

So the sanctioned shape is: **validate preconditions → dispatch exactly once → assert**. Do not
retry an effect. This is why every BR18 test must assert *"zero effect dispatched after the
seam"*, not *"eventually succeeded"*.

**Selenium / W3C WebDriver** (`w3c.github.io/webdriver/#errors`) gives precedent for the error
split we already use:

| W3C error | HTTP | Meaning |
|---|---|---|
| `stale element reference` | 404 | "the referenced element is no longer attached to the DOM" |
| `element not interactable` | 400 | "not pointer- or keyboard-interactable" |

Our `E_STALE_REF` / `E_NOT_INTERACTIVE` split is the standard one, not an invention. Selenium's
documented remedies are "relocate the element every time you use it" or "wrap it and re-locate on
stale". Our model is relocate-every-time, where the *locator* is `store.resolve` plus the
identity proof. Section 2.1 shows why that is cheap here.

**HTML drag-and-drop** (`html.spec.whatwg.org/multipage/dnd.html`) explains a scope limit:

> "the default action of a mousedown event that is followed by a series of mousemove events"

but the *real* DnD pipeline needs `dragstart` → `dragover` (canceled) → `drop`, driven by the
browser's own drag machinery. Our `drag` synthesises raw mouse events; our `drag_and_drop`
synthesises `DragEvent`. These are two different mechanisms and BR18-E must not claim HTML5 DnD
fidelity for the pointer path.

---

## 2. Measured facts about the current code

Every claim below was read out of the source at `414f3e7`, not recalled.

### 2.1 `docIdentity` is a synchronous map read — the fence is nearly free

`lib/cdp.js`:

```js
docIdentity(tabId, frameId = null) {
  const m = this.frameDocs.get(id), fid = frameId ?? this.mainFrameId(id);
  ...
}
```

No `.send()`, no `await`, verified programmatically (`await present: false | send present: false`).
`frameIdFor`, `mainFrameId`, `pageEpoch`, `attachEpoch` are also plain `Map.get` reads.

**Consequence:** the BR11 boundary — "no new CDP call or await for identity checks" — is
satisfiable for a per-step fence in IME and drag. This is the single fact that makes BR18-B and
BR18-E cheap instead of a latency regression.

### 2.2 `recheckIdentity` is wired into exactly one registrar today

Measured across every `register*({...})` call in `lib/tools.js`:

```
HAS  ActionTools      (click, type, ime, select_range, …)
NO   FormTools        (focus, blur, validate, toggle, radio, date, slider, clear, …)
NO   FillForm         (fill_form)
NO   SelectOption     (select_option — has its own local fence)
NO   SetValue         (set_value)
NO   UploadFile       (upload_file)
NO   PointerTools     (hover, drag, drag_handle, drag_and_drop, …)
NO   Scroll           (scroll, scroll_into_view)
```

So A/B/C/D/E all need the same one-line change first: thread `recheckIdentity` into their
registrar's ctx. It is in scope at every call site (`_p` is defined in the same closure).

### 2.3 The `beforeCall` seam already exists, and already no-ops for selector targets

`lib/dom.js`:

```js
export async function runOnElement(z, g, backendNodeId, body,
  { awaitPromise, sessionId, beforeCall: t, args }) {
  const s = (await z.send(g, "DOM.resolveNode", …))?.object?.objectId;
  try { if (t) t(); await z.send(g, "Runtime.callFunctionOn", …); }
}
```

`beforeCall` runs **after** node resolution and **before** the effect. That is exactly the
mid-flight checkpoint. No new infrastructure is needed.

But `H()` returns `snapshot: null` on the selector and `__healBackendNodeId` paths, and
`_p(entry, snapshot, tabId)` returns `null` when `!snapshot`. So a fence added this way is a
**no-op for selector targets** — which matches the inventory's `OUT_OF_SCOPE` classification for
"selector/heal path … no captured snapshot lease". This must be stated in the commit, not left
for a reader to discover.

### 2.4 Current state of each target, precisely

| Tool | Where | Has `H`/`W`/`G` | Awaits between resolve and effect | `beforeCall` today |
|---|---|---|---|---|
| `checkbox` | `lib/tools.js:39` (inline) | ✓ | `DOM.resolveNode` | **no** |
| `toggle` | `lib/tools/forms.js:24` | ✓ | `DOM.resolveNode`, in-page `setTimeout` | **no** |
| `ime` | `lib/tools-actions.js:14` | ✓ (`G`) | 1–50 × `imeSetComposition`, then `insertText`, then `inspectField` | **no** |
| `set_value` | `lib/tools/forms.js:166` | ✓ | `inspectField` → setter → `DOM.resolveNode` | **no** |
| `date` | `lib/tools/forms.js:30` | ✓ | `inspectField` → `setFieldValue` | **no** |
| `upload_file` | `lib/tools/forms.js:169` | ✓ | `inspectField` → `DOM.setFileInputFiles` | **no** |
| `fill_form` | `lib/tools/forms.js:160` | ✓ per field | all of the above × N | **no**, and **fail-open** |
| `drag` | `lib/tools/pointer.js:84` | ✓ (`W` via `resolvePoint`) | press → N× `mouseMoved` → release | **no**, no `try/finally` |

### 2.5 Two real defects the acceptance already names, confirmed in source

**(a) `fill_form` continues past a lost document identity.** `lib/tools/forms.js:160`:

```js
for (const f of _i) {
  try { … setFieldValue … }
  catch (e) { results.push({ ok: false, code: e.code, error: e.message }); }
}
```

An `E_STALE_REF` on field 2 is recorded as a row and the loop continues onto field 3 — on a page
that has navigated. BR18-D clause 2 forbids exactly this.

**This is not the same as "partial fill is a bug."** `test/unit/forms.test.mjs:457` freezes
partial fill for *business* errors (a malformed date must not stop the other fields), and
`docs/advanced-forms.md:18` documents it as *"mỗi field verify riêng"*. The defect is only that a
lost identity is treated like a business error. See §5 Step 1.

**(b) `drag` has no `try/finally`.** Verified: `has try{: false | has finally: false`. Between
`Input.dispatchMouseEvent{mousePressed}` and `{mouseReleased}` there are N awaited moves; any
throw in that window leaves the synthesised button down. BR18-E clause 4 requires safe release.

**(c) `playPointerPath` already has the hook BR18-E needs.** `lib/human/pointer.mjs:110`:

```js
export async function playPointerPath(cdp, tabId, path,
  { sessionId, buttons, button, modifiers, sleep, onPoint }) {
  for (const q of list) { if (onPoint) await onPoint(q); … dispatchMouseEvent … }
}
```

`onPoint` is awaited **before each** `mouseMoved`. A per-step fence drops in with no change to
`lib/human/`.

### 2.6 Budget

Measured from the gate itself:

```
lib/*.js gzip 205.4KB / 240KB    (headroom 34.6KB)
total lib gzip 398.5KB / 480KB   (headroom 81.5KB)
largest file  57.4KB / 64KB      (tools/device.js)
```

Gzip of a concatenation, so closures added to the same file compress better than the raw count
suggests. Estimated cost of all five slices: **+2–4 KB gzip**. Acceptable, but the gate must be
run per slice, not once at the end.

---

## 3. The controlling design decision for all five slices

One sentence, because every slice obeys it:

> **Capture the proof at resolve time; re-assert it synchronously immediately before every
> mutation, and never after.**

Why "never after": a post-effect check cannot prevent anything. `select_option` does check after
(`fence()` after `runOnElement`) and that is fine as an *assertion* of what already happened, but
the protection is the pre-effect one. For `fill_form` the "after" form is actively harmful,
because it converts a refusal into a partial write.

Why `_p` and not a new helper: `_p(entry, snapshot, tabId)` already does epoch → `assertRefIdentity`
→ `attach_changed` / `loader_changed` with the right `details.reason` strings, and it already
returns `null` for proof-less targets. Reusing it keeps one error contract. `_mk` in
`tools-actions.js` is `_p` plus the `midflightIdentity` marker — that marker is how BR11 proved a
failure came from the mid-flight seam rather than the initial check, so slices inside
`tools-actions.js` use `_mk` and slices outside it use `_p` wrapped locally.

---

## 4. Test harness the slices must reuse (not reinvent)

Copy the shape of `test/unit/type-pipeline-identity.test.mjs`, adapting the seam points:

| Piece | Why it is mandatory |
|---|---|
| real `CdpManager` + `ensureAttached` + `Page.frameNavigated` seed | identity must be `mode:"proven"`, else every fence is a no-op and the test is vacuous |
| `cdp.rawSend` wrapper that **records then delegates** | `mock.calls` is bypassed by the real manager; asserting on it yields an empty ledger |
| seam points that fire on a *real* CDP method after dispatch is recorded | proves the seam actually ran; `state.fired` must be asserted in every negative |
| mutation of `frameDocs` / `emitDebuggerEvent("Page.frameNavigated")` | produces a genuinely changed loader or attachEpoch, not a boolean flip |
| positive control per file | a fence that refuses everything must fail |
| explicit `assert.equal(state.fired, true)` in each negative | without it, "nothing happened" and "seam never ran" look identical |

One more, bought with the NX04 mistake: **no `if (x) { assert }`.** If a row is missing, the test
fails, not passes.

---

## 5. Work, in risk order

Order is chosen so that each slice's *plumbing* is reused by the next, and so the two slices with
real product defects land first.

### Step 0 — preflight (no code)

1. Confirm worktree clean and `HEAD == org/feat/…` (verified: both true at `414f3e7`).
2. `node scripts/gate.mjs` baseline green.
3. Re-read `docs/BR18-REF-ACTION-INVENTORY.md` §4 for the frozen acceptance of each slice — the
   acceptance is already frozen there and this plan may not reword it.

### Step 1 — BR18-D: `fill_form` fail-closed on identity loss only

**Files:** `lib/tools/forms.js:160` (`registerFillForm`).

**The scope is narrower than "fail-closed", and that distinction is not mine to widen.**
`test/unit/forms.test.mjs:457` already freezes partial fill as *correct* behaviour: three fields
where field 2 is a malformed date must return `2/3`, `allOk:false`, keep the `E_BAD_ARGS` row, and
still fill field 3. `docs/advanced-forms.md:18` documents the contract as *"mỗi field verify
riêng"*. So a blanket fail-closed rewrite would break a committed contract, not fix a bug.

The actual defect is one case: **identity loss**. A per-field business error (bad date, wrong
`kind`, disabled field) is correctly isolated. A document that has been replaced is not — the
loop keeps writing into the new document.

1. Track the document identity captured at the first successful `H`.
2. In the `catch`, rethrow **only** when `e.code === E.STALE_REF`. Every other code keeps the
   current row-and-continue behaviour, unchanged.
3. Additionally refuse to *start* the remaining fields if the identity drifted between iterations
   even when the field itself succeeded.

**Test** `test/unit/br18-d-fill-form-transaction.test.mjs`:
- 3 fields; seam fires during field 2's `inspectField` and navigates.
- assert: throws `E_STALE_REF`; field 3's `H` was never reached (ledger has no `DOM.resolveNode`
  for its backendNodeId); no setter dispatched for field 3.
- positive control: 3 healthy fields → `3/3`, `allOk:true`.
- **regression control (must not change):** re-assert `forms.test.mjs:457`'s exact numbers —
  3 fields, field 2 malformed date → `2/3`, `allOk:false`, `E_BAD_ARGS`, field 3 still filled.
  That test already exists; this slice must not edit it.

### Step 2 — BR18-A: `checkbox` + `toggle` mid-flight fence

**Files:** `lib/tools.js` (add `recheckIdentity` to the `registerFormTools({…})` ctx and the
inline `checkbox`), `lib/tools/forms.js:24` (`toggle`).

1. Thread `recheckIdentity` into `registerFormTools`.
2. `checkbox`: capture `snapshot` from `H`, add `beforeCall: () => _p(entry, snapshot, id)`.
3. `toggle`: same.
4. **Do not touch the idempotency branches.** `if (el.checked !== want) el.click()` and
   `if (before.state !== want) el.click()` already satisfy clause 3. Prove it with a test; do not
   "improve" it.

**Test** `test/unit/br18-a-checkbox-toggle-fence.test.mjs`:
- seam on `DOM.resolveNode` for the checkbox node → beforeCall throws.
- assert: `E_STALE_REF`; **zero** `Runtime.callFunctionOn` after the seam; the in-page
  `el.click()` therefore never ran (proved by the absent call, not by a comment).
- positive: unchanged loader → 1 callFunctionOn, `checked` flips.
- idempotency: already-checked → zero clicks, `changed:false`, still `ok`.

### Step 3 — BR18-C: `set_value` / `upload_file` / `date` (plumbing slice)

**Files:** `lib/forms.js` (4 functions), `lib/tools/forms.js` (3 registrars).

1. `setFieldValue` (`lib/forms.js:13`): accept `beforeCall` and forward to `k`, `g`, `d`, `i`,
   `setEditableText`, `uploadFiles`.
2. `k` / `g` / `d` / `i`: accept `beforeCall`, pass into `runOnElement` / `setNativeValue`.
   (`setNativeValue` **already** takes `beforeCall` — verified — so `i` only has to pass it.)
3. `uploadFiles` (`lib/forms.js:14`): `if (beforeCall) beforeCall();` immediately before
   `DOM.setFileInputFiles`. This is the only mutation in the chain that is not a `runOnElement`,
   so it needs the explicit call.
4. Thread `recheckIdentity` into `registerSetValue` and `registerUploadFile`; `date` and
   `set_value`'s `selectText` path are covered by Step 2's `registerFormTools` change.

**Test** `test/unit/br18-c-field-setters-fence.test.mjs`:
- seam after `inspectField` (marker `draggable:Boolean(el.draggable)`) and before the setter.
- against a malformed expectation: assert setter `Runtime.callFunctionOn` count 0, and for
  upload assert `DOM.setFileInputFiles` count 0.
- positive control each for text / select / date / file.
- `date` keeps its existing format refusal (`E_BAD_ARGS`) untouched — different code, must not be
  swallowed by the new fence.

### Step 4 — BR18-B: `ime` multi-step + commit fence

**Files:** `lib/tools-actions.js:14`.

1. `G(m, id)` already returns `snapshot`; capture it (currently discarded).
2. Inside `for (const step of steps)`, call `_mk(entry, snapshot, id)` **before**
   `Input.imeSetComposition`.
3. `_mk` again immediately before `Input.insertText`.
4. On refusal: throw `E_STALE_REF`, do not commit, do not fall back to simulated keystrokes
   (clause 4).

**Test** `test/unit/br18-b-ime-fence.test.mjs`:
- `composition` of 10 steps; seam fires on the 5th `Input.imeSetComposition`.
- assert: `E_STALE_REF`; exactly 4 `imeSetComposition` dispatched; **zero** `Input.insertText`.
- positive: all 10 dispatched, 1 `insertText`, read-back verified.
- the existing `E_UNSUPPORTED` path (host without IME) must still be reachable and unchanged.

### Step 5 — BR18-E: drag family multi-point (largest risk)

**Files:** `lib/tools/pointer.js:84, 91, 284`.

1. `resolvePoint` must also return `snapshot` (it currently returns entry/box/sessionId and drops
   it). One line.
2. `drag`: `_p` before `mousePressed`; `onPoint: () => _p(...)` for the source during the move;
   re-resolve/`_p` the target before `mouseReleased`.
3. Add `try/finally`: `finally` dispatches `mouseReleased` (cleanup) if the press happened and the
   release has not. This is a **product behaviour change** and the only way to satisfy clause 4.
4. `drag_handle` and `click.dragTo` get the same pre-press / pre-release checks.
5. `drag_and_drop` is DOM `DragEvent`, so its fence goes before its `runOnElement`, not `onPoint`.

**Test** `test/unit/br18-e-drag-fence.test.mjs`:
- seam fires mid-path (after the 3rd `mouseMoved`), sender navigates.
- assert: `E_STALE_REF`; **no** `mouseReleased` at the target coordinates; exactly one release in
  total (the cleanup one), and its coordinates are the last validated point — this is the
  assertion that distinguishes "released safely" from "dropped at the target".
- assert the ledger has no `mousePressed` left unbalanced: count(pressed) − count(released) === 0.
- positive: unchanged document → one press, N moves, one release at target.
- explicitly **not** asserted: HTML5 `dragstart`/`drop` semantics (different mechanism; see §1).

> **Settled (§8.2), and it changes the acceptance, so it is written first.** Where should the
> cleanup release land — at the last validated point, or at the current pointer?
> **Decision: last validated point.** Releasing at the current pointer, once it has crossed into
> the new document, is indistinguishable from an intended drop. The amendment must be added to
> `docs/BR18-REF-ACTION-INVENTORY.md` §4.5 in its own commit *before* the code, per the BR11 rule
> that acceptance changes are recorded first, never asserted afterwards as if they had always
> existed. The cleanup release must be reported as `data.cleanupRelease:true` and `setLastCursor`
> must be updated to that point.

### Step 6 — per-slice close-out (apply to every slice)

1. `node --test "<the new file>"` — targeted.
2. **Mutation-verify**: break the exact line the fence protects; the new test must go red; restore.
   If no mutation bites, the test is not evidence — rewrite it, do not record a pass. (NX04: C4
   took five attempts and the first four were the wrong line.)
3. `node scripts/gate.mjs` sequentially. Never in parallel — the bridge port pool is 32 and
   parallel runners exhaust it (`freePort: exhausted 32 candidate ports`), which is a harness
   failure, not a regression.
4. Bump README `### <current>` validation checkpoint test count (gate `docs` refuses otherwise).
5. One commit per slice, Conventional Commits, no `--no-verify`. Message states: what changed,
   what the mutation was, what is *not* covered.
6. Append to `docs/ERROR-REGISTRY.md` under the BR18 section: slice id, dimension rows
   (D04/D06 move from PARTIAL to COVERED per slice, or stay OPEN with a reason), and the measured
   numbers.

### Step 7 — integration

1. Push all five commits to the existing branch; PR #86 absorbs them. Do not open a second PR.
2. Wait for CI. Then merge via the GraphQL `enqueuePullRequest` path (the repo requires the merge
   queue; `gh pr merge --merge-queue` is unavailable here).
3. No tag, no sign, no publish without explicit approval.

---

## 6. What this plan explicitly does not deliver

- **Not full D04.** Even with A–E done, D04 stays `SCOPED/PARTIAL`: `scroll`'s `resolveUntil`
  (`lib/tools/scroll.js:70`) still parses `/^e(\d+)$/` and `untilProbeExpression`
  (`lib/human/scroll.mjs:132`) only understands `{selector,text}`, so `scroll{until:{ref}}` is
  still the second half of BR18-F and is **not** in this plan.
- **28 of the 32 PARTIAL tools stay PARTIAL.** This plan closes 8 tools (`checkbox`, `toggle`,
  `ime`, `set_value`, `date`, `upload_file`, `fill_form`, `drag`+`drag_handle`+`drag_and_drop`).
  `hover`, `mouse_move`, `mouse_out`, `touch`, `select_text`, `place_caret`, `slider`, `submit`,
  `reset`, `clear`, `focus`, `blur`, `validate`, `radio`, `autofill_pick`, `highlight`, `media`,
  `read_text`, `screenshot`, `assert` and the rest are untouched.
- **Selector and healed targets get no fence.** By construction (§2.3): `snapshot` is `null`, so
  `_p` returns `null`. This is the documented `OUT_OF_SCOPE` decision, repeated here so it cannot
  be read as an oversight.
- **HTML5 drag-and-drop fidelity is not claimed** for `drag` (§1, §5 step 5).
- **No live-browser packaged acceptance is proposed for A–D.** Settled in §8.1: a live probe costs
  a verified ZIP, a packaged-core adapter, a real Chrome profile and a budget guard, and for those
  four slices it would measure the same `runOnElement` path the unit test already measures. **E gets
  a live acceptance of three cases** because a fake cannot show whether a synthesised press really
  entered a drag state, or whether a cleanup release really clears it.

---

## 7. Risk table

| Step | Product defect closed | Regression risk | Blast radius | Acceptance |
|---|---|---|---|---|
| 1 BR18-D | writes field 3 of a replaced document | none: business errors still isolated (§8.3) | `fill_form` only | unit + gate |
| 2 BR18-A | stale click on a checkbox/switch | custom toggles / shadow DOM | `checkbox`, `toggle` | unit + gate |
| 3 BR18-C | write into a field of a replaced document | file inputs inside dynamic modals | `set_value`, `upload_file`, `date` | unit + gate |
| 4 BR18-B | IME commit into a replaced document | hosts without CDP IME (existing path) | `ime` | unit + gate |
| 5 BR18-E | **stuck synthesized mouse button** | drag on canvas apps, human path timing | `drag`, `drag_handle`, `drag_and_drop`, `click.dragTo` | **unit + gate + 3 live cases** |

Steps 1 and 5 close real defects (fail-open write, stuck button). Steps 2–4 close a race that is
harder to hit but is exactly what BR18 was opened for.

---

## 8. Decisions (settled — user delegated the two they did not want to answer)

The user answered #2 by delegating, and said they could not answer the other two. I decide all
three here, with the reasoning written down so the decision can be attacked rather than guessed at.

### 8.1 Live-browser acceptance: required for **BR18-E only**; unit + gate for A–D

This is not a uniform answer, because the failure modes are not uniform.

| Slice | Does a fake-CDP unit test model the risk? | Verdict |
|---|---|---|
| A `checkbox`/`toggle` | Yes. Risk is "callFunctionOn after identity change". `runOnElement` is the same code path on a fake and a real manager. | **unit + gate** |
| B `ime` | Yes, for the fence. The *sequence* of `Input.imeSetComposition` is CDP plumbing with no renderer-side model. The real risk is "does a real host support IME", which is a pre-existing `E_UNSUPPORTED` path, not this slice. | **unit + gate** |
| C `set_value`/`date`/`upload_file` | Yes. Same `runOnElement` path; `setFieldValue` branching is pure logic on an inspect result. | **unit + gate** |
| D `fill_form` | Yes. Loop control + per-field rows; the existing `forms.test.mjs:457` already proves the partial-fill contract on a fake. | **unit + gate** |
| E drag family | **No.** Three things a fake cannot show: (1) whether the synthesised `mousePressed` actually put the browser in a drag state, (2) whether a cleanup `mouseReleased` really clears it, (3) whether the `onPoint` fence costs real latency on the human path. A unit test asserts *our ledger*, which is exactly what would be wrong. | **live required** |

Why E specifically and not "all of them, for safety": a live probe costs a verified ZIP, a
packaged-core adapter, a real Chrome profile, and a budget guard — see the header of
`test/live/click-identity.mjs`, which refuses to run without `--zip-sha` and `--budget=1`. Spending
that on A–D buys nothing the unit test does not already prove, and the repo's own rule is that
reasoning about cost is not a reason to fake coverage — but neither is "live is better" a reason to
demand live where it measures the same thing.

**For E the live acceptance is 3 cases**, mirroring BR09's four-case shape:

1. `unchanged-real-drag` — press, N moves, release; assert a real DOM effect at the target and
   `count(pressed) − count(released) === 0`.
2. `midpath-nav-cleanup-release` — navigate mid-path via a real `Page.navigate`; assert
   `E_STALE_REF`, no drop effect at the target, exactly one release, and that release is at the
   last validated point (§8.2).
3. `release-always-balanced` — force a mid-path throw and assert the button is not left down,
   measured by a subsequent real `mouseMoved` with `buttons:0` still producing a hover.

Case 3 is the one that would have caught the current defect, and it is not expressible as a unit
assertion about our own ledger.

### 8.2 BR18-E cleanup release point: **last validated point**

Chosen because the alternative is indistinguishable from an intended drop. If cleanup releases at
the current pointer, and the pointer has already crossed into the new document, the page receives a
`mouseReleased` at a coordinate it never had validated — which is the exact class of bug BR18
exists to prevent. Releasing at the last point we can still prove was ours is the only option that
cannot be mistaken for intent.

Two consequences to record, both of which make the choice honest rather than merely convenient:

- The release is a **cleanup**, not an effect. It must be reported as such (`data.cleanupRelease:true`)
  so a caller cannot read it as a successful drop.
- The pointer is left at the last validated point, not at the target. `setLastCursor` must be
  updated to that point, or the next `movePointerHuman` will animate from a stale origin.

**This is an acceptance amendment.** Per the BR11 rule (acceptance changes are written first, never
asserted afterwards as if they had always been there), it must be added to
`docs/BR18-REF-ACTION-INVENTORY.md` §4.5 *before* the code lands, in its own commit.

### 8.3 `fill_form`: **no opt-out flag**. Fail closed on `E_STALE_REF` only, nothing else changes

My earlier framing of this as "a breaking change for partial-fill clients" was wrong, and the
evidence was already in the repo:

- `test/unit/forms.test.mjs:457` asserts `2/3`, `allOk:false`, `E_BAD_ARGS` on the failing field,
  and that field 3 is still filled. That is the frozen partial-fill contract.
- `docs/advanced-forms.md:18` documents it: *"mỗi field verify riêng"*.

So partial fill is the specified behaviour, not an accident. Making the whole call fail on a bad
date would break a frozen test and a documented promise. There is nothing to gate behind a flag:
the only behaviour change is that `E_STALE_REF` stops being treated as a per-field business error,
which no test and no doc ever promised would be absorbed.

A flag would also be worse than useless here — it would let a caller opt back into writing field 3
of a document that no longer exists.
