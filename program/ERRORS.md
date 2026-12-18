# ERROR REGISTRY — human-captcha program

Append one entry per non-obvious failure. Workers write to
`docs/human/reports/<lane>.md`; the integrator moves the durable ones here to
avoid merge conflicts. Keep it short: symptom, root cause, fix, evidence,
prevention. Never repeat a paid call or attack the page without a new hypothesis.

Scope note: this program is human-like interaction only. Entries E-H006, E-H008
and E-H011 are captcha-runtime observations kept for the external captcha
program; they are not part of this program's acceptance.

## E-H001 — human mode is opt-in and silently off

- Symptom: click/type/scroll used one instantaneous event; trajectory absent.
- Root cause: `human` defaults to `false` in every handler.
- Fix: explicit profile; eval must assert `via`/`points`/`durationMs`.
- Evidence: `lib/tools-actions.js` click uses `moveHumanPointer` only when
  `bool(m.human,false)`; `hover`/`scroll` same pattern.
- Prevention: result data must expose the path used; a test fails if a "human"
  run reports `points < 4` or `durationMs = 0`.

## E-H002 — two pointer engines, one without timing

- Symptom: AI skills move a visible cursor but motion is instantaneous.
- Root cause: `lib/ai/dom-actions.mjs::dispatchHumanBezierClick` dispatches every
  point immediately and duplicates `moveHumanPointer`.
- Fix: single engine; AI skills call `moveHumanPointer` with `dtMs` pacing.
- Evidence: loop over path calls `sendCdp` without sleep; `moveHumanPointer`
  awaits `sleep(min(dtMs,25))`.
- Prevention: grep gate for a second `Input.dispatchMouseEvent type=mouseMoved`
  producer outside `lib/human/pointer.mjs`.

## E-H003 — scroll does not move the cursor first

- Symptom: wheel event arrives at `(400,400)` while the cursor is elsewhere;
  hover-dependent menus do not open.
- Root cause: `scroll` dispatches `mouseWheel` at fixed x/y without a pointer
  path, and human mode only splits the delta into 5 min-jerk steps.
- Fix: move pointer to the wheel point, then wheel with momentum; optional
  backtrack and `scroll_until`.
- Prevention: live eval asserts a `mouseMoved` sequence before `mouseWheel`.

## E-H004 — drag-and-drop is synthetic DOM only

- Symptom: HTML5 drag works on simple lists but fails on canvas/editors that
  require real pointer movement.
- Root cause: `dragDropBetween` dispatches `DragEvent` with `DataTransfer`, no
  `mousePressed`/`mouseMoved`/`mouseReleased`.
- Fix: add a CDP pointer drag path; keep DOM events as fallback.
- Prevention: result must say `via:"cdp"|"dom"`; the eval uses a real canvas.

## E-H005 — hover has no dwell or leave

- Symptom: tooltip never appears or disappears too early; menus close.
- Root cause: hover sends one `mouseMoved` and returns.
- Fix: `dwellMs`, then optional `leaveAfter` + `mouse_out`.
- Prevention: unit test asserts the wait and the leave event.

## E-H006 — OOPIF coordinate click times out

- Symptom: click at the widget's viewport coordinate times out; checkbox stays
  unchecked.
- Root cause: the widget is in a cross-origin frame; browser-level hit testing
  is unreliable there.
- Fix: resolve the frame via `Page.getFrameTree`, use a frame-scoped session or
  isolated world; keep CDP input for same-origin widgets.
- Evidence: xcaptcha demo, `#_2cFrame2.contentDocument === null`.
- Prevention: frame tree first; result records the frame id.

## E-H007 — invisible iframe intercepts the login button

- Symptom: `E_NOT_INTERACTIVE: occluded` on `Đăng nhập bằng Google`;
  `elementFromPoint` returns an IFRAME.
- Root cause: the captcha widget iframe covers the button before it is visible.
- Fix: detect and solve/dismiss the widget first; then trusted pointer.
- Prevention: 5-point occlusion check before any click.

## E-H008 — `settle:true` never settles on an SPA

- Symptom: `E_TIMEOUT: Trang chua settle sau 3000ms (inflight=10)` although the
  click worked.
- Root cause: background polling keeps requests in flight.
- Fix: omit `settle` for that page; assert a concrete selector/text.
- Prevention: eval uses `wait_for`/`assert`, not generic settle.

## E-H009 — MCP schema drift hides new actions

- Symptom: connector rejects `challenge_shot` and does not list `xcaptcha`,
  while extension source supports them.
- Root cause: the running MCP process has an older schema.
- Fix: rebuild/restart MCP; assert `chrome_capabilities` before eval.
- Prevention: eval records MCP schema version and tool/action count.

## E-H010 — screenshot redaction hides the value you need

- Symptom: screenshots show `[redacted]` on a sensitive field.
- Root cause: the screenshot sanitizer intentionally hides sensitive inputs.
- Fix: assert token via DOM/evaluate/storage presence, not screenshot text.
- Prevention: evidence uses `tokenPresent`, never the token.

## E-H011 — a skipped paid step was counted as pass

- Symptom: eval reported green while the 2captcha demo was skipped.
- Root cause: skip was treated as neutral.
- Fix: strict wrapper turns `skip` into `fail`.
- Prevention: required targets list is explicit; missing provider key is FAIL.

## E-H012 — self-heal hint lost after reload

- Symptom: first live run 22/23, `E_REF_NOT_FOUND` for a cached hint; reruns pass.
- Root cause: the hint cache is in-memory and dies with the MV3 worker.
- Fix: persist hints in `chrome.storage.session` with TTL; or re-snapshot.
- Prevention: first-run-after-reload is part of eval, not a retry-only path.

## E-H013 — test/file counts drift from docs

- Symptom: release guard fails because README/changelog claims 590 tests but the
  suite has 608; manifest file count is stale.
- Root cause: manual counts updated in one place only.
- Fix: generate counts from the suite/manifest; gate compares.
- Prevention: never hand-edit a count; the integrator runs the guard.

## E-H014 — budget overrun inside a feature PR

- Symptom: 266KB cap exceeded, so the author raises the cap in the same PR.
- Root cause: size policy mixed with feature work.
- Fix: revert the raise; split a `chore: raise cap` PR with measurements.
- Prevention: gzip delta is part of every handoff; >+1KB means STOP.

## E-H015 — stale/dirty worktrees cause silent loss

- Symptom: two worktrees were dirty while a parallel program started; a reset
  would have destroyed work.
- Root cause: no audit before creating new worktrees.
- Fix: `git worktree list`, `status`, `rev-list --left-right --count` before any
  new branch; never reset others' work.
- Prevention: one writer per worktree; remove after merge; report dirty state.

## E-H018 — reported duration is intended time, not measured time

- Symptom: `human.durationMs` looks plausible while the real motion finished
  much faster.
- Root cause: pacing clamps (`sleep(min(dtMs,25))`, `min(flightMs,45)`,
  `min(dwellMs,35)`), and the returned duration sums intended `dtMs`.
- Fix: measure wall time around the dispatch loop and return it next to the
  intended value; eval asserts measured duration, not the plan.
- Evidence: research note T03/S09; clamps are visible in `lib/human.js`.
- Prevention: any "human" claim must carry `measuredMs` and `points`; a clamp
  must be reported as `clamped:true`, never hidden.

## E-H019 — silent untrusted fallbacks

- Symptom: scroll/click reports success but the page only saw
  `window.scrollBy` or `el.click()`.
- Root cause: Input-domain failure falls back to DOM without failing, and
  `checkbox` uses `el.click()` unconditionally.
- Fix: return `via:"cdp"|"dom"|"touch"` plus `fallbackReason`; make the fallback
  explicit and opt-in where trusted input matters.
- Evidence: `lib/tools.js` scroll catch block; `checkbox` handler.
- Prevention: eval asserts `via`; DOM fallback on a trusted-input step is a fail.

## E-H020 - page JS exception reported as E_INTERNAL

- Symptom: `evaluate` on a CORS-blocked `fetch` returned
  `E_INTERNAL: Evaluate loi: TypeError: Failed to fetch`, with the hint
  "Goi snapshot hoac audit diagnostics roi thu lai". Retrying can never work,
  and the stack pointed at the site's own analytics bundle because the site
  patched `window.fetch`.
- Root cause: `lib/tools/inspect.js` mapped every `Runtime.evaluate`
  `exceptionDetails` to `E.INTERNAL`, so four unrelated classes (page bug,
  CORS/network, malformed expression, protected page) all looked identical and
  the agent had no way to pick a recovery action.
- Fix: `lib/page-error.js` parses `exceptionDetails` (name/message/source/line/
  stack/expression/tabId) and classifies it: `E_NETWORK_BLOCKED` for
  fetch/CORS/DNS, `E_PAGE_ERROR` for a real page bug, `E_BAD_ARGS` for a
  SyntaxError, `E_BLOCKED_PAGE` for `chrome://`. `evaluate`, `read_text`,
  `wait_for` and `assert` share it. When the class is network, the matching
  DevTools console line ("blocked by CORS policy") and the tab URL are attached
  to `details`, and the popup's fix button becomes "Copy loi de sua" instead of
  the useless "Chan doan QA".
- Evidence: `test/unit/page-error.test.mjs`,
  `test/integration/evaluate-page-error.test.mjs`; reproduced live on
  topcv.vn against a Vercel endpoint whose preflight returns 200 without
  `Access-Control-Allow-Origin`, where the code changed from `E_INTERNAL` to
  `E_NETWORK_BLOCKED`.
- Prevention: a page exception must never surface as `E_INTERNAL`. Any new
  `Runtime.evaluate` call site must route `exceptionDetails` through
  `pageToolError`, and `pageUrlFor` must stay non-throwing so a missing chrome
  API cannot replace the diagnosis.
