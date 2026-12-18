# EVAL — transparent, multi-step, fail-closed

An eval passes only when the user-visible result is observed. "No exception",
"tool returned ok", or "checkbox is checked" are not pass signals on their own.

## 1. Scope and required targets

This eval covers **human-like interaction only**. Captcha targets are owned by
the separate captcha program and are **not** part of this pass/fail gate.

| ID | Surface | Pass signal | Must not |
|---|---|---|---|
| `human-groups` | local fixture + real pages | every group A–H assertion below | skipping a group, mocking the browser |
| `human-live` | real Chrome via the extension | observed DOM/input/window change per step | "no exception" as pass |

Eval is **8/8 human groups**, run twice in a row, before release. A captcha
target can be run later as a consumer test, but its result never turns this
program green.

## 2. Scenario format

Each eval is a list of steps. One step = one observable action or assertion.

```json
{
  "id": "pointer-group",
  "url": "http://127.0.0.1:5173/fixture/human-pointer.html",
  "steps": [
    { "n": 1, "action": "navigate", "args": { "url": "..." } },
    { "n": 2, "action": "mouse_move", "args": { "x": 420, "y": 260, "human": true }, "expect": { "points": ">=4" } },
    { "n": 3, "action": "hover", "args": { "ref": "e12", "dwellMs": 450 }, "expect": { "text": "tooltip" } },
    { "n": 4, "action": "click", "args": { "ref": "e12", "human": true }, "expect": { "state": "clicked" } }
  ]
}
```

Rules:
- Steps are executed in order; a failed step stops the target.
- A step can be retried at most twice, with a new hypothesis; retries are
  recorded, not hidden.
- `expect` must name an observable signal (text, selector, URL, token presence,
  network response). "No error" is not an expectation.
- Timestamps are monotonic; durations are measured, not estimated.

## 3. Evidence schema

```json
{
  "runId": "2026-10-30T12-00-00Z",
  "version": "2.40.0",
  "browser": { "id": "oc...", "chrome": "..." },
  "mcp": { "schemaVersion": "...", "tools": 47 },
  "target": "pointer-group",
  "step": "hover-tooltip",
  "status": "pass",
  "startedAt": "2026-10-30T12:00:01.123Z",
  "durationMs": 4210,
  "attempt": 1,
  "evidence": {
    "url": "...",
    "via": "cdp|dom|touch",
    "points": 14,
    "durationMs": 240,
    "dwellMs": 450,
    "fallbackReason": null,
    "text": "tooltip visible",
    "screenshotSha256": "..."
  },
  "error": null
}
```

Hard rules:
- No token, cookie, password, or API key is ever stored.
- Evidence must say which path ran: `cdp`, `dom`, or `touch`.
- No cookie, header, email, password, or API key in evidence.
- Screenshots are stored only when they prove a visual state; hash is recorded.
- `skip` is a failure. Missing evidence is a failure.
- A pass without `evidence` is rejected by the strict wrapper.

## 4. Human groups A–H (each has a deterministic and a human run)

| Group | Scenario | Pass assertion |
|---|---|---|
| A Pointer | move → hover tooltip → click → double click word → right click menu → middle click link → drag item → drag-and-drop → select text → mouse-out blur | tooltip visible; word selected; context menu open; new tab opened; item moved; selection non-empty; blur/validation fired |
| B Scroll | wheel 5 steps → dwell → backtrack → scroll-into-view → page-down → horizontal pan → overscroll | target element centered; dwell honored; backtrack moved up; horizontal offset changed; bounce observed |
| C Keyboard | type with typos+correction → hotkey select-all/copy/paste → undo/redo → tab/enter → autocomplete | final text exact; clipboard content matches; undo restores; suggestion accepted |
| D Forms | focus → fill → blur validate → toggle → radio → date → slider drag → file upload → submit → reset | validation message on blur; state matches; file listed; submit payload observed; reset cleared |
| E Navigation | navigate → back → forward → reload → new tab → switch → close → download → print preview | URL/history correct; tab count correct; download completes; print dialog/preview reached |
| F Touch | tap → double tap → long press → swipe → pinch → rotate → fling | touch events observed; zoom changed; rotation accepted; fling scrolls with deceleration |
| G Media | play → pause → seek → volume → fullscreen → zoom → copy text → screenshot → dwell-read | video time advanced; volume changed; fullscreen entered; copied text matches |
| H Realism | bezier path → jitter → overshoot+correct → variable typing → think pause → random delay → focus switching → resize/activate | path non-collinear; dt variance > 0; overshoot present; typing speed variance > 0; pauses recorded; window size changed |

The unit layer proves the math and the event order with mock CDP. The live layer
proves the browser actually reacted. Both are required.

## 5. Captcha targets (EXTERNAL)

Not evaluated here. The separate captcha program owns:

- `https://2captcha.com/vi/demo/recaptcha-v2`
- `https://xcaptcha.com/app/demo`
- `https://2captcha.com/vi/auth/login` → Google chooser

This program only guarantees the human primitives those targets need: trusted
pointer, hover dwell, wheel scroll, typing, drag, and frame-aware coordinates.
Do not add captcha steps to `human-interaction.mjs` and do not count a captcha
skip as a human-eval failure.

## 6. Failure taxonomy (use one code per step)

```text
E_NOT_TRUSTED        synthetic event used where a trusted pointer was required
E_OCCLUDED           blocker/iframe intercepted the point
E_FRAME              frame not resolved or wrong execution context
E_TIMEOUT            wait exceeded; include inflight count
E_NO_MOTION          human=true but points < 4 or durationMs = 0
E_NO_DWELL           hover dwell was requested but not observed
E_SCROLL_FLAT        wheel dispatched but scroll offset did not change
E_DROP_FAILED        drag ended but drop target did not accept
E_SCHEMA_DRIFT       MCP action not present or enum mismatch
E_REDACTED           evidence needed a value the sanitizer removed
E_BUDGET             size/line/file limit exceeded
E_GUARD              path or command policy violation
```

## 7. Transparency

- Every run writes `bench/human-eval.json` with per-step records.
- Every failure prints exactly one actionable line; full logs stay on disk and
  are filtered with `node scripts/fail-lines.mjs --log <file>`.
- A run is reproducible from the JSON: version, browser id, MCP tool count,
  target URL, step list, via, attempt.
- Never edit a previous run's JSON; write a new run id.
- The report separates: implemented, unit-proven, live-proven, unverified.

## 8. Anti-cheat checklist

```text
[ ] no secret, cookie, token, or credential in code/tests/evidence
[ ] no storage/cookie injection to fake success
[ ] no DOM .click() counted as a trusted human click
[ ] no disabled test, no skipped group, no widened timeout without note
[ ] no host-only manual click counted as automation
[ ] every "human" claim reports points, durationMs, and via
[ ] screenshot hash + URL + timestamp present for visual claims
[ ] the MCP schema is asserted, not assumed
```
