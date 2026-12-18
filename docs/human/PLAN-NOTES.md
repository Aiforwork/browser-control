# PLAN-NOTES — ordered tasks, ownership, serialization, budget

Scope change 2026-10-30: human-like interaction only. The captcha tasks that
were in this file (frame resolver, reCAPTCHA/xCaptcha/login e2e) are removed;
they belong to the separate captcha program and must not be re-added here.

Companion to `docs/human/RESEARCH.md` (why) and `program/PROGRAM.md` §4 (lanes).
Every task names a lane that `program/lanes.json` already allows to touch those
files. If a task needs a file outside its lane, the lane STOPS and reports.

## 1. Order

`T01 → T03` (pointer primitives), `T01 → T08` (schema), `T02 → T09` (live eval),
`T03/T04/T05/T06/T07 → T09`. T06 and T07 are otherwise independent.
`T01` is the only blocking task; nothing in batch 2 starts before it merges.

| # | lane | task | allowed files | test / proof |
|---|---|---|---|---|
| T01 | `human-slices` | Move-only: extract the `hover`/`scroll`/`press_key` handlers out of `lib/tools.js`; split `lib/human.js` into `lib/human/{pointer,typing,touch,scroll}.mjs` behind a re-export facade; add `lib/human/index.mjs` | `lib/tools.js`, `lib/tools/{pointer,scroll,keyboard}.js`, `lib/human.js`, `lib/human/*.mjs`, `lib/tools-core.js` | `node --test test/unit/human-core.test.mjs`: 47 tools, exactly 3 exports of `lib/tools.js`, registration order unchanged, facade parity. gzip delta ≤ +1.0 KB |
| T02 | `human-eval` | Strict runner: ordered steps, ≤2 retries each with a new hypothesis, per-step evidence JSON, `skip` = fail, one actionable failure line | `scripts/human-eval.mjs`, `scripts/fail-lines.mjs`, `bench/human-eval.json`, `docs/human/EVAL.md` | `node --test test/unit/fail-lines.test.mjs`; a forced-failure fixture must exit non-zero |
| T03 | `human-pointer` | `mouse_move` (x,y \| dx,dy \| ref), `hover` + `dwellMs`/`leaveAfter`, click `button` + `clickCount` 1..3 as N press/release pairs, pointer `drag`, `select_text`, `mouse_out`; per-tab cursor; every point carries `dtMs` and is measured | `lib/human/pointer.mjs`, `lib/tools/pointer.js`, `lib/dom.js`, `lib/perception.js` | `test/unit/human-pointer.test.mjs`: curvature, monotone progress, `intendedMs/measuredMs ∈ [0.85,1.15]`, `overshootPx>0` for >260 px then corrected, drag = pressed → ≥4 moved → released with the buttons bitmask, occluded target throws `E_NOT_INTERACTIVE` |
| T04 | `human-scroll` | Move the pointer to the wheel point first; momentum decay, `pauseMs`, `backtrack`, `until:{ref\|selector\|text}`, `horizontal`, `page_scroll`, `scroll_into_view`, leave overscroll to the browser; delete the silent `window.scrollBy` fallback or report it as `via:"js"` | `lib/human/scroll.mjs`, `lib/tools/scroll.js` | `test/unit/human-scroll.test.mjs`: `mouseMoved` precedes `mouseWheel`; Σdelta equals the request ±1 px; backtrack flips sign; `until` stops inside tolerance and never overshoots by more than one notch |
| T05 | `human-keyboard` | `key_down`/`key_up`, `hotkey`, `copy`/`cut`/`paste`, `undo`/`redo`/`select_all`, autocomplete accept; keep the existing typing v2 schedule and remove the 25/35/45 ms clamps | `lib/human/typing.mjs`, `lib/tools/keyboard.js`, `lib/keyboard.js` | `test/unit/human-keyboard.test.mjs`: down/up ordering, chord modifier bitmask, no `char` text on modifier-only downs, clipboard read-back equals what was copied, undo restores the previous value |
| T06 | `human-forms` | `focus`/`blur`/`validate`, `toggle`, `radio` as its own action, `date`, `slider` drag (via `planSliderSteps`), `submit`/`reset`, file upload/drop | `lib/forms.js`, `lib/tools/forms.js` | `test/unit/human-forms.test.mjs`: blur fires the page's validation, slider emits N moves then one release, date set goes through the picker not a value write, `reset` clears every field |
| T07 | `human-touch` | `rotate`, touch drag outside a gesture, `fling` with decay; enable touch emulation and record that it was on. Edit **only** the `dispatchTouchGesture` branch of `lib/tools/pointer.js` | `lib/human/touch.mjs`, `lib/tools/pointer.js` | `test/unit/human-touch.test.mjs`: frame count, pressure in `(0,1]`, pinch radii symmetric and monotone, fling deceleration > 0 and final velocity ≈ 0 |
| T08 | `human-mcp` | One `chrome_act` action string per runtime action (no aliases, no duplicates); action-level risk (`readOnly`/`destructive`/`idempotent`/`openWorld`) in `chrome_capabilities`; resolve the `clickCount`/`deltaX` vs `click_count`/`delta_x` drift in favour of the existing wire names | `mcp/src/index.js`, `lib/protocol.js`, `lib/capabilities.js`, `docs/MCP-HUMAN-TOOLS.md` | `test/unit/mcp-human-tools.test.mjs`: every action parses, unknown action rejected, 1:1 action→tool map, capability list covers all actions, doc table generated from the schema |
| T09 | `human-eval` | Groups A–H live: local fixture for each group plus one real page per group; every assertion from `program/EVAL.md` §4 | `test/live/human-interaction.mjs` | 8/8 groups pass twice in a row; each group records `via`, `points`, `intendedMs`, `measuredMs` |
| T10 | `human-eval` | Media group only (G) if T09 strands it: play/pause/seek/volume/fullscreen/zoom/dwell-read as assertions, not as a new runtime module | `test/live/human-interaction.mjs`, `docs/human/EVAL.md` | video `currentTime` advanced, `volume` changed, fullscreen entered, dwell observed |
| T11 | `integrator` | Merge, `npm test`, 13 gates, public-API snapshot, package, version | all | gate green, 0 cycles, 6 permissions, gzip ≤ 280 KB |

## 2. What must be serialized, and why

- `human-slices` (T01) is single-writer: it rewrites `lib/tools.js` and the
  `lib/human.js` facade. A parallel edit to either file is a guaranteed conflict
  and a silent behaviour change.
- `human-mcp` (T08) is single-writer: `mcp/src/index.js` is the only schema
  source; two writers produce two action names for one handler (E-H009).
- Batch 2 runs lanes in parallel **only** because each owns a distinct module.
  Forbidden inside batch 2: editing `lib/human/index.mjs`, `lib/tools-core.js`,
  or another lane's test file.
- `lib/tools/pointer.js` is shared by T03 and T07. Touch may edit the
  `dispatchTouchGesture` branch only, pointer the pointer branch only. If both
  need one function, the integrator splits the file before either starts.
- `human-eval` (T02, T09, T10) is serial against itself: `bench/human-eval.json`
  is an append-only run log and two writers interleave run ids.

## 3. Budget cuts if gzip exceeds 280 KB

Cut in this order and measure after each step. Never cut an assertion from
`program/EVAL.md`; cut realism the eval does not assert.

1. Overscroll bounce synthesis — not implemented at all; leave it to the browser
   (saves the whole branch, ~0.4 KB).
2. Fatigue/deceleration model — keep one fixed per-action decel factor (~0.6 KB).
3. `rotate` touch gesture — keep pinch, drop the two-finger rotate path (~0.5 KB).
4. Key-rollover bookkeeping — keep variable speed + typo, drop the
   `rolloverNext` queue (~0.8 KB).
5. Action-level risk table in `lib/capabilities.js` — derive it from one map
   instead of a literal table (~0.7 KB).
6. Last resort: dedupe `os-matrix.mjs` viewport/device strings. Separate `chore:`
   PR with measurements, never a cap raise inside a feature PR (E-H014).

T01 must be net-zero: measure total lib gzip before and after the move. A move
that adds bytes is a failed move, not a licence to refactor.

## 4. Test ownership (from `program/lanes.json`)

`human-core` → slices · `human-pointer` → pointer · `human-scroll` → scroll ·
`human-keyboard` → keyboard · `human-forms` → forms · `human-touch` → touch ·
`mcp-human-tools` → mcp · `fail-lines` + `program-guard` → eval ·
`test/live/human-interaction.mjs` → eval. A lane that needs a new test file asks
the orchestrator to add the ownership entry first.

## 5. Stop conditions

- T01 changes a public export name or the tool count → revert and report.
- T03 cannot prove `intendedMs/measuredMs` in a unit test → the pacing model is
  wrong; stop before writing more actions on top of it.
- T04 still falls back to `window.scrollBy` without reporting it → the test is
  asserting the wrong thing; fix the assertion, not the fallback.
- Any task fails the same test three times → stop, write the root cause, do not
  retry the live page (rate limits).
- Any task needs a file outside its lane → stop, report, do not edit.
