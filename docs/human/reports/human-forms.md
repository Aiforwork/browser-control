# human-forms lane report

- Worktree: `D:\wt\occ\human-forms`
- Branch: `feat/human-forms` (based on `feat/human-slices`)
- Lane: `human-forms` (`AGENT_LANE=human-forms`)
- Scope: `lib/forms.js`, `lib/tools/forms.js`, `test/unit/human-forms.test.mjs`, this report.

## What shipped

Nine actions live inside `registerFormTools` (`lib/tools/forms.js`); `lib/tools.js`,
`lib/human/index.mjs` and `test/unit/human-core.test.mjs` were not touched.

| Action | Path | Evidence returned |
|---|---|---|
| `focus` | `el.focus()` in-page (real DOM focus/events), verify `document.activeElement` | `via:"dom"`, `focused`, `activeTag`, `activeId` |
| `blur` | `el.blur()` when focused; idempotent otherwise | `via:"dom"`, `wasFocused`, `applied:"blurred"` |
| `validate` | blur → `checkValidity()` + `validationMessage` + validity flags + every invalid form field | `valid`, `message`, `flags`, `invalidFields[]`; `valid:` expectation mismatch throws `E_ASSERTION_FAILED` |
| `toggle` | native `input[type=checkbox]` and `role=switch`/`aria-checked`; click only on a state difference, macrotask re-read | `via:"dom"`, `kind`, `before`, `applied`, `changed` |
| `radio` | same-name radio group, match by `value`, `label[for]`, wrapping label or `aria-label` | `via:"dom"`, `group`, `value`, `label`, `checkedValue` |
| `date` | ISO or `dd/mm/yyyy` (also `-`/`.`), normalized then written by the existing native setter (`input`+`change`) | `via:"dom"`, `input`, `normalized`, `applied`, `type` |
| `slider` | `moveHumanPointer` approach + `planSliderSteps` drag on `input[type=range]`, x from min/max/value, read-back and one retry | `via:"cdp"`, `points`, `durationMs`, `attempts`, `expected`, `applied` |
| `submit` | `form.requestSubmit()` (fallback: submit button click); submit event is observed | `via:"dom"`, `path`, `submitted`, `prevented`, `action`, `method` |
| `reset` | `form.reset()` + `input`/`change` per field; before/after values | `via:"dom"`, `changed`, `fields`, `events`, `before`, `after` |

No action returns success when the page did not change: focus/blur/toggle/radio/date
verify the observed state, slider verifies `applied ≈ expected` within a step, and
submit throws `E_NOT_INTERACTIVE` with `invalidFields` when validation blocks it.

## Evidence

Commands run in the lane worktree:

```text
node --test test/unit/human-forms.test.mjs     -> 7 pass / 0 fail (~2.2s)
node --test test/unit/human-core.test.mjs      -> 6 pass / 0 fail
node --test test/unit/forms.test.mjs           -> 29 pass / 0 fail (regression)
node scripts/program-guard.mjs --lane human-forms --staged -> OK
```

The unit test uses `FakeCdp` + `SnapshotStore` (no new dependency) and matches on
`functionDeclaration`, so it proves which page path ran:

- focus moves `document.activeElement`; second blur reports `wasFocused:false`;
- validate blurs first and returns `validationMessage` + another invalid field;
- toggle clicks once for two `checked:true` calls (idempotent) and flips
  `aria-checked` both ways;
- radio selects `Pro` by label and `ultra` by value in the same group;
- date normalizes `25/10/2026` → `2026-10-25` and rejects `31/02/2026`;
- slider records `points > 0`, `durationMs > 0`, only moves with `buttons:1`,
  and the page model lands on 60;
- submit reports `requestSubmit`, invalid submit raises `E_NOT_INTERACTIVE`,
  reset reports 2 changed fields and 4 events.

## Size

Measured with the gate rule (level 9, concatenated `lib/**`):

| Metric | Base `32e01cf` | After | Delta |
|---|---|---|---|
| total lib gzip | 265.69 KB | 271.70 KB | **+6.00 KB** |
| `lib/*.js` gzip | 120.42 KB | 126.45 KB | **+6.02 KB** |

Still under the caps (280 KB total, 128 KB `lib/*.js`) but `lib/*.js` now has only
**1.55 KB** headroom. That is the main budget risk for later lanes.

## Gaps / risks (for the integrator)

1. **MCP exposure is not done here.** The nine actions are not yet in
   `mcp/src/index.js`, `lib/protocol.js`, `lib/capabilities.js`, or the README
   tool count; that is the `human-mcp` lane plus the integrator's contract/docs
   gates. Until then the "contract" and "docs" gates will not know these tools.
2. **No live evidence.** Only unit evidence exists (FakeCdp). `program/EVAL.md`
   group D still needs a real-Chrome run: validation on blur, submitted payload,
   reset cleared.
3. **Slider geometry is approximate.** Target x ignores the native thumb width
   (`rect.width` only). Leftward and rightward drags are both supported (the plan
   runs in local space and is mirrored by sign) and one corrective drag is
   attempted; an unusual browser mapping or a target less than 10px from the
   current thumb can still end outside `step` tolerance and will throw rather than
   fake success.
4. **Submit navigation.** If the page navigates synchronously inside `submit`,
   the CDP `callFunctionOn` result can be lost. The return path is unit-proven but
   not live-proven; a navigation would surface as a tool error, not a false pass.
5. **`toggle` framework re-render.** One macrotask wait after click, then verify.
   A widget that updates later than that throws `E_NOT_INTERACTIVE` (by design).
6. `docs/human/RESEARCH.md` (T06 forms section) is not present on this branch;
   the implementation follows `program/PROGRAM.md` §5, `program/EVAL.md` group D
   and the existing `lib/forms.js` helpers.

## Commits

- `feat(forms): add focus/blur/validate on real DOM state`
- `feat(forms): add idempotent toggle, radio and date setters`
- `feat(forms): add human slider drag, submit and reset`
- `test(forms): prove focus/blur/validate/toggle/radio/date/slider/submit/reset`
- `fix(forms): drag slider left when the target is below the current value`
- `docs(human): record human-forms evidence, size delta and gaps`
