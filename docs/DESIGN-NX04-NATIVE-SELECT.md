# DESIGN - NX04a native select_option

**DESIGN ACCEPTED by root after `8db7fcec` conditional design PASS, final BL1/BL2 text locked.
Final document review `c41b76c4` accepted with narrow wording corrections (error-branch split,
wrapper-precondition ordering caveat, static-deduction evidence, planned-vs-executed acceptance
labelling). IMPLEMENTATION NOT STARTED / BLOCKED on document identity (NX01b) and extension budget.**
This file records a contract for review; it is not a runtime PASS, not a done marker, and not
implementation permission. No acceptance case in this document has been executed.

- Scope: **native `<select>` only**, inside the existing `select_option` action.
- Integration base cited for source facts: **`e2cf187`**; `lib/tools/forms.js` is
  **34976 B**, SHA-256 `f50cd7fdd712142f…` (short prefix as recorded by root).
- Baseline budget at that base: legacy **189902 / 190464 B** (usable **561 B**), total
  **378769 / 378880 B** (usable **110 B**). The R3 identity planning line is a **different
  lineage** and is **not** NX04 headroom. No cap edit is accepted here.
- Deferred to separate OPEN design scope: `autofill_pick`, ARIA combobox/listbox, snapshot typed
  `optionsCount`/`optionLabels`, `lib/tools/inspect.js`. None of it is designed here.

## 1. Grounded seams (re-read, not inferred)

| Seam | Fact |
|---|---|
| `lib/tools/forms.js` `registerSelectOption()` | the whole action body; wire names already registered in `lib/protocol.js` and `mcp/src/index.js` |
| `lib/dom.js` `runOnElement(cdp, tabId, backendNodeId, body, {sessionId})` | resolves the node, then **one** `Runtime.callFunctionOn({objectId, functionDeclaration, returnByValue:true})`; the body receives `el` as `this`; a `finally` releases the object |
| `lib/dom.js` prefix/suffix | `if (el.isConnected === false) return {__stale:true}` before the body; after it, `value.__stale` throws `E_STALE_REF` and `value.error` throws `E_NOT_INTERACTIVE` |
| `lib/tools.js` ref resolver | `store.resolve(clientId, tabId, {ref, element_index})` with a `snapshot.epoch !== pageEpoch` guard raising `E_STALE_REF` |
| `lib/errors.js` | already defines `BAD_ARGS`, `NOT_INTERACTIVE`, `UNSUPPORTED`, `AMBIGUOUS`, `ASSERTION_FAILED`, `STALE_REF`. No new code needed. |
| `lib/cdp.js` | per-call transport timeout `A = 30000`; it bounds the CDP call, **not** application state |

Confirmed constraints:

- **Object identity is possible only inside that single callback.** `returnByValue:true` serializes
  the result, so `selectedOptions[0] === matched` must be evaluated in the body. No cross-CDP object
  token is invented.
- **The body cannot throw a `ToolError`.** Only the two existing markers survive. Any other outcome
  must return a private marker and be raised in the action handler.
- `:disabled`, `selectedOptions`, `ownerDocument`, `fieldset`/`optgroup` inheritance appear **nowhere**
  in `lib/**` today. They are **platform DOM APIs newly used by this slice**, not an existing repo
  seam, and are named as such.
- Current failure path echoes **every** option through `Available: …`. That echo is **unbounded** and
  is removed by this contract.

## 2. Contract

### 2.1 Input (unchanged)

`{ value?, label? }`. Both are accepted; **label is tried first**, then value fallback. There is no
XOR and no mutual exclusion. An empty string is legal input.

Matching is **exact**:

- label: `(option.label || option.text || '').trim() === String(wantLabel)`
- value: `option.value === String(wantValue)`

No fuzzy match, no `includes`, no invented normalization. An empty `label` **attribute** does not
guarantee a match when `text` fallback is non-empty — the predicate above is the whole rule.

Missing both inputs stays `E_BAD_ARGS` with its existing message.

### 2.2 Effective selector and ambiguity (BL2 input side)

```
if (label provided)
    candidates = options.filter(o => (o.label || o.text || '').trim() === wantLabel)
if (candidates.length === 0 && value provided)
    candidates = options.filter(o => o.value === wantValue)
```

Ambiguity is counted on the **effective selector actually used**, never on global composite
(value, label) uniqueness. Therefore:

| Fixture | Result |
|---|---|
| duplicate **label**, different values | **ambiguous** (`E_AMBIGUOUS`) |
| duplicate **value**, and the user selected by **value** | **ambiguous** |
| **unique label, duplicate value** | selects **that** matched option, not the first option sharing the value |

Zero candidates is `E_NOT_INTERACTIVE`.

### 2.3 Freeze the effective predicate (BL2 lock)

Freeze exactly what was used:

```
frozenSelector = { kind: "label", v: wantLabel }   // when a label match decided it
               = { kind: "value", v: wantValue }   // when the value fallback decided it
```

The frozen predicate is later re-tested against the matched option. The **unused** input is never
retested.

### 2.4 Mutation by option identity, not by value

Inside the same callback:

```
const matched = candidates[0];
const frozenDoc = el.ownerDocument;
const index = Array.from(el.options).indexOf(matched);
el.selectedIndex = index;                     // identity, not el.value
el.dispatchEvent(new Event('input',  { bubbles: true }));
el.dispatchEvent(new Event('change', { bubbles: true }));
```

The two event types and their order are the **existing** ones; this contract does not switch to
`InputEvent` and does not reorder them.

Setting `el.value` is explicitly rejected as the mutation mechanism, because with a duplicate value
it can select a different option than the one that matched.

### 2.5 Postcondition at the end of the synchronous dispatch

Evaluated in the **same** callback, immediately after the two dispatches:

```
ok = el.isConnected === true
  && el.ownerDocument === frozenDoc              // same document, not an adopted node
  && matched.isConnected === true                // the matched option object is still live
  && el.selectedOptions.length === 1
  && el.selectedOptions[0] === matched           // real object identity, same callback
  && el.options[el.selectedIndex] === matched    // index recomputed now, not the old ordinal
  && stillMatches(frozenSelector, matched)       // BL2: same frozen exact predicate
```

`stillMatches` re-applies the frozen predicate to the **same object**: `kind:"label"` compares
`(matched.label || matched.text || '').trim()` to `frozenSelector.v`; `kind:"value"` compares
`matched.value`.

Reorder safety: the index is recomputed from `el.options` after the events. A surviving matched
object with a new ordinal still passes; the original ordinal is never treated as identity.

A replaced or look-alike option cannot borrow identity: `selectedOptions[0] === matched` fails, and
the call fails.

Return the **verified actual** selection, never the pre-mutation label of a different option.

### 2.6 BL1 error semantics (locked, no "or")

| Situation | Code |
|---|---|
| the **select** is disconnected, or adopted into another document | `E_STALE_REF` (existing `__stale` marker) |
| the **select** is still live but the matched **option** was removed, replaced, look-alike, or the selection was reverted | `E_ASSERTION_FAILED` |

These are **two distinct outcomes, not alternatives**. In particular, **option detachment after the
events, while the select is still live, is `E_ASSERTION_FAILED`, never `E_STALE_REF`.**

Document/loader/frame changes are a **different** axis: they belong to the NX01b pre/post-CDP-await
identity dependency and become `E_STALE_REF` there. That dependency is not implemented in this slice.

### 2.7 Event / error precedence

All pre-mutation rows are checked **before** any event is dispatched.

| # | Check | Code | Side effect |
|---|---|---|---|
| 1 | neither `value` nor `label` supplied | `E_BAD_ARGS` | none |
| 2 | `tagName !== "select"` | `E_NOT_INTERACTIVE` | none |
| 3 | `el.multiple` is true | `E_UNSUPPORTED` | none |
| 4 | select-level `el.matches(':disabled')` (includes disabled `fieldset` ancestor) | `E_NOT_INTERACTIVE` | none |
| 5 | select ref node disconnected / adopted | `E_STALE_REF` (`__stale`) | none |
| 6 | zero candidates under the effective selector | `E_NOT_INTERACTIVE` | none |
| 7 | more than one candidate under the effective selector | `E_AMBIGUOUS` | none |
| 8 | matched option `matches(':disabled')` (includes disabled `optgroup` ancestor) | `E_NOT_INTERACTIVE` | none |
| 9 | dispatch `input`, then `change` | — | **mutation** |
| 10a | after events: the **select** is disconnected or adopted into another document | `E_STALE_REF` | mutation already happened; **no rollback** |
| 10b | after events: the **select** is live, only the matched **option** failed (removed, replaced, look-alike, or selection reverted) | `E_ASSERTION_FAILED` | mutation already happened; **no rollback** |

Rows 10a and 10b are disjoint. 10a is evaluated first: if the select itself is gone or adopted, no
option-level verdict is meaningful. 10b applies **only** when the select is live. Never an "or".

Row 8 is necessarily after row 6/7: there is no matched option to test for disabled until a unique
candidate exists. Select-level disabled (row 4) is checked early and does not depend on matching.

**Ordering caveat for row 5 (C2).** The wrapper's `__stale` prefix runs **before** the body, so row 5
describes a wrapper-level precondition, not a step inside this body's ordering. Concretely:

- A select disconnected **before the call** is caught by the wrapper prefix and never reaches the body.
  That check therefore precedes every body check (rows 1–4, 6–8 as implemented in the body).
- Disconnection or adoption **after** the dispatch is a separate outcome and is classified by rows
  10a/10b, not by row 5.

Row 5 is kept in the table to make the pre-call precondition explicit, and it must not be read as
proof of absolute ordering inside the body.

Disabled policy uses the platform `:disabled` semantics for select and option, which already covers
inherited `fieldset` and `optgroup` state. This is **newly used platform API**, not an existing repo
seam. Non-conforming DOM — for example nested `optgroup`, which HTML does not allow — is **not
promised**; the contract makes no claim about UA behaviour there.

### 2.8 Bounded error text

Removed: the `Available: …` echo of the full option list. Replacement is a static message plus a
numeric count plus a hint to inspect options. No option label, value or HTML is reflected, and no
`available[]` schema is introduced.

### 2.9 Private vs public shape

| Layer | Shape |
|---|---|
| **Private**, inside one `runOnElement` callback | local `matched` object, `frozenDoc`, `frozenSelector`, recomputed index, and at most **one** private outcome marker for `AMBIGUOUS` / `UNSUPPORTED` / `ASSERTION_FAILED` (plus the existing `__stale` and `error` markers). The wrapper only knows `__stale` and `error`, so the action handler maps the private marker to the existing `ToolError`. |
| **Public**, unchanged | `{ text: "Selected \"<value>\"", data: { tabId, ref, frame, value, label } }` |

No `index`, no `verification`, no `unsettled`, no extra field. Callers already distinguish success
from failure by receiving a `ToolError`.

### 2.10 Guarantee boundary

Success means the **observed** selected state at the end of this synchronous dispatch and
verification. It is **not** a future-stability claim. Changes made after the last observation —
async framework updates, later re-renders — are **explicitly outside** this guarantee.

No poll loop, no timer, no microtask chain, no `waitForFunction`, no new knob, no mutation retry and
no rollback of handler side effects are part of this contract.

`runOnElement` is async and awaits a real CDP response. One CDP call still has await, lifecycle and
transport-timeout exposure; D06 and D07 remain **in scope** for that, with no global "no race" claim.

## 3. Acceptance cases

**Planned only — none of these has been executed.** They are the acceptance design for the contract
above, not evidence of runtime behaviour. Each falsifying assertion is paired with a planned positive
control so the case cannot pass vacuously.

| # | Planned positive control | Falsifying assertion |
|---|---|---|
| A1 | three options, `{label:"B"}` selects the B option | — |
| A2 | `{value:"b"}` selects the b option | — |
| A3 | `{label:"B", value:"c"}` selects B, label wins | label must not be ignored |
| A4 | label matches nothing, `{value:"b"}` fallback selects b | when a label match exists, value must not override it |
| A5 | `{label:""}` / `{value:""}` can match an empty option | supplying neither returns `E_BAD_ARGS` with zero events |
| A6 | option has empty `label` attribute but non-empty text | no match is claimed on the empty attribute alone |
| B1 | **exactly one** option carries the label `"B"`; `{label:"B"}` selects it | **two** options carry the label `"B"` with different values → `E_AMBIGUOUS`, zero mutation, original selection intact |
| B2 | unique label, two options sharing one value | the matched label's option is selected, not the first same-value option |
| B3 | **exactly one** option carries the value `"b"`; `{value:"b"}` selects it | **two** options share the value `"b"` and the user selected by value → `E_AMBIGUOUS`, zero mutation |
| B4 | **BL2** matched option's value changes `b`→`c` during dispatch | `E_ASSERTION_FAILED`, no success |
| B5 | **BL2** matched option's label changes `B`→`C` during dispatch | `E_ASSERTION_FAILED`, no success |
| B6 | **BL2** label stays `B` while an internal value changes | passes, and the returned `value` is the **actual** post-change value |
| C1 | normal select | selected |
| C2 | select inside disabled `fieldset` | `E_NOT_INTERACTIVE`, zero events |
| C3 | matched option has `disabled` | `E_NOT_INTERACTIVE`, zero events |
| C4 | matched option inside disabled `optgroup` | `E_NOT_INTERACTIVE`, zero events |
| D1 | single select selects normally | `multiple` select returns `E_UNSUPPORTED` before any mutation, original `selectedOptions` intact |
| E1 | `change` handler accepts the new value | handler reverts to the old value → `E_ASSERTION_FAILED`; no rollback is claimed |
| E2 | `change` handler keeps the option | handler removes the matched option while the select stays live → `E_ASSERTION_FAILED`, **not** `E_STALE_REF` |
| E3 | `change` handler reorders options, matched object survives | passes with the recomputed index |
| E4 | `change` handler leaves the option alone | handler replaces it with a look-alike → `E_ASSERTION_FAILED`, identity not borrowed |
| F1 | live select | select detached before the call → `E_STALE_REF` via the wrapper `__stale` prefix |
| F2 | live select and live option | select adopted into another document during dispatch → `E_STALE_REF` (row 10a) |
| G1 | small list with no match | a 240-option no-match list must not echo labels or values, only a numeric count |

B1 and B3 each pair a **single-match positive control** with a **duplicate-match failure**, so the
ambiguity rule is tested from both sides rather than assumed. E1 and E2 exercise the two BL1 branches
separately; they are never collapsed into one "or" case.

## 4. Dependency, blockers, ownership

| Item | Status |
|---|---|
| Document identity for pre/post-CDP-await ref/frame guards | **BLOCKED** on NX01b. `docIdentity`/`loaderId` do not exist at the cited base. `ER-NX01B` remains OPEN with known blockers, including `tools-find` `store.set` missing identity. |
| Extension budget | **BLOCKED**. Usable headroom is 561 B legacy and 110 B total at the cited base. |
| R3 identity planning envelope | Accepted as a **known identity fix only**; it is **not** NX04 headroom and does not authorise a cap edit. |
| Native implementation | Not authorised. No source, test, schema or tool change is permitted by this document. |

Proposed ownership, **not** edit permission: `lib/tools/forms.js` plus named future tests. Natural
existing candidates are `test/unit/tools.test.mjs` and `test/unit/human-core.test.mjs`; the exact
file is assigned by root. No `lib/snapshot.js`, no `lib/tools/inspect.js`, no `autofill_pick`, no
ARIA widget work.

**Estimate (estimate, not measurement):** roughly 50–90 changed lines in `lib/tools/forms.js` and
150–220 test lines, with a gzip delta in the order of 300–700 B. No measured gzip figure is claimed
for a feature that has not been written.

## 5. D01-D10

Design and source evidence are labelled separately from product coverage. No row is product-COVERED;
named cases alone prove nothing at runtime.

| ID | Scoped invariant | Status | Evidence / owner · next probe · impact |
|---|---|---|---|
| D01 | input shape: both inputs allowed, label first then value fallback, empty strings legal, exact predicate, no new index argument | COVERED (design) | Source handler plus §2.1–2.3. Acceptance A1–A6 are planned and unexecuted. Impact: XOR, fuzzy matching or normalization would break existing callers |
| D02 | boundaries: zero/one/many options, empty label and value, empty `label` attribute with non-empty text, long label | COVERED (design) | Contract deduction from §2.1/§2.2 exact predicates and option enumeration: zero options cannot satisfy either predicate; one candidate is unique; many candidates is the ambiguity count; `""` is a legal input value matched by the same exact predicate. Long label and empty-attribute-with-non-empty-text follow from the same `(label‖text).trim()` rule. Acceptance cases A5/A6/G1 are **planned and unexecuted**. Impact: silent truncation or a wrong match |
| D03 | authority and isolation: ref, frame, clientId, tab | OPEN | `store.resolve` exists with an epoch guard, but `tools-find` lacks identity (`ER-NX01B-06`). Owner: efa. Next probe: a ref from a different frame must yield `E_STALE_REF`. Impact: native still operates on ref/frame, so live use is blocked on NX01b |
| D04 | identity and freshness before and after the CDP await | OPEN | `docIdentity`/`loaderId` are absent at the base. Owner: efa. Next probe: navigate then reuse an old ref. Impact: a select in an old document cannot be distinguished |
| D05 | lifecycle: disabled select, fieldset, option, optgroup, multiple, detached, reorder, replace | COVERED (design) | §2.5–2.7 contract deduction plus C2–C4, D1, E2–E4, F1–F2, all planned and unexecuted |
| D06 | concurrency: one async `runOnElement` call, synchronous handler effects inside the callback, no retry | COVERED (design) | Source: single `callFunctionOn`, synchronous body. Acceptance E1–E4 are planned and unexecuted. Impact: without the postcondition, a false success is possible; no global no-race claim is made |
| D07 | time and deadline: transport timeout does not prove application state; behaviour after the last observation | COVERED (design) for the synchronous observation window, **EXCLUDED with reason** for post-observation async change | §2.10 contract scope. E1 is planned and unexecuted; a later async update is declared outside the guarantee. Impact: honest scope, no predicted outcome after observation |
| D08 | error truthfulness: two BL1 branches kept distinct, bounded messages, existing codes only | COVERED (design) | §2.6–2.8 contract text; E2 and G1 are planned and unexecuted |
| D09 | budget and output | OPEN | 561 B legacy / 110 B total usable; estimate 300–700 B. Owner: root plus extension. Next probe: measure gzip on the real slice. Impact: likely to exceed the available headroom |
| D10 | evidence validity | COVERED (design) | Design evidence here is the **reviewed contract plus a truthful planned-acceptance separation**, not executed positive controls. Acceptance cases A1–G1 are planned and unexecuted. A missing-module RED would be scaffolding only. |

## 6. Explicit deferrals

These are **OPEN scope**, not designs, and this document does not sketch them:

- `autofill_pick` and ARIA combobox/listbox. Selection evidence for ARIA is **not** established by a
  non-empty value change, and `aria-activedescendant` describes focus rather than selection; no ARIA
  remedy from the review is carried into this contract.
- Snapshot typed counts (`optionsCount`, `optionLabels`) and `lib/tools/inspect.js`. No all-AX total
  counts are claimed.

No NX04b design is proposed here.
