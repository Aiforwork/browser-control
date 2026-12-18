# RESEARCH — human-like interaction surface (8 groups)

Status: research only. No runtime file was changed by this lane.
Scope change 2026-10-30: captcha solving is a separate program; nothing here
targets a captcha widget. Baseline read: `main @ a5bc1c2` (v2.39.18).

## 1. Method

- Read-only code review of `lib/human.js`, the `hover`/`scroll`/`press_key`
  handlers in `lib/tools.js`, and the `click`/`type` paths in
  `lib/tools-actions.js`.
- 20 dated web sources across 7 types (`SOURCES.md`), fetched on 2026-10-30.
- Every statement about current behaviour cites a file (`I02`) or a source id;
  anything I could not verify is in §6, not in the algorithm sections.

## 2. What the code does today (evidence)

| Area | Today | Consequence |
|---|---|---|
| Path model | `buildWindMousePath` is a cubic Bezier through two jittered control points, plus a perpendicular sine "wind" (`w = w*0.82 + noise`), plus 1–3 "homing" steps when `dist>140` or the target is narrow | Curved and jittery, but no inertia and no velocity clip. It cannot produce the drift-then-correct overshoot that real WindMouse produces near the target (S09) |
| Pacing | `moveHumanPointer` awaits `sleep(min(dtMs, 25))`; typing awaits `sleep(min(flightMs,45))` and `sleep(min(dwellMs,35))` | Every long step is truncated to 25/35/45 ms. A path that reports `durationMs = 900` can complete in ~300 ms — bursty, and the reported duration is a sum of intended dt, not measured wall clock |
| Cursor state | `getLastCursor`/`setLastCursor` keep one point per tab in a bounded Map | Good for continuity; lost on MV3 worker restart (S03), so the first move after a restart is a straight line from a stale point |
| Hover | one `Input.dispatchMouseEvent mouseMoved`; `human:true` only routes through `moveHumanPointer` | No dwell, no leave. Tooltips and hover menus cannot be exercised (E-H005) |
| Wheel | `Input.dispatchMouseEvent mouseWheel` at fixed `(400,400)`, human mode splits the delta into 5 min-jerk steps 18 ms apart; on any error it silently falls back to `Runtime.evaluate window.scrollBy` | Wheel lands where the cursor is not, no momentum, no pause, and the untrusted fallback is invisible in the result (`how` says `window.scrollBy`, but nothing fails) |
| Keyboard | `press_key` sends `keyDown`(or `rawKeyDown`)+`keyUp` with `holdMs`, `repeat`, optional foreground activation; `parseKey` already parses chords like `Control+a` | Real key events exist, but there is no standalone `key_down`/`key_up`, no clipboard, no undo/redo, no select-all |
| Click | 5-point `actionability5` occlusion probe (default on), `mousePressed`→`mouseReleased` with `holdMs` (58 ms when `human`), `click_count` mapped to the `clickCount` field, DOM-click fallback with `domFallbackReason` when occluded or when the Input domain errors | The occlusion probe is point-in-time, not "stable for two frames" (S02). One press/release pair with `clickCount:3` is not three click cycles. The DOM fallback is untrusted (S04) |
| Checkbox | `dom.runOnElement(... el.click())` | Always untrusted (S04); a `human:true` checkbox is still a synthetic click |
| Drag | `dragDropBetween` dispatches `dragstart/dragenter/dragover/drop` with a `DataTransfer` | Canvas/editor targets that need real pointer movement are out of reach (E-H004) |
| Touch | `buildTouchGesturePoints` covers `tap`, `double_tap`, `long_press`, `swipe`, `pinch` with pressure/radius/tilt | No `rotate`, no fling with decay, no touch drag outside a gesture |
| Typing | `buildTypingScheduleV2`: digraph classes, rollover, typo+correction, per-char dwell/flight | The strongest part of the current layer; it is only weakened by the 25/35/45 ms sleeps and by `Input.insertText` being the default non-human path |

## 3. Gap matrix against the 8 groups

"Exposed" = a `chrome_act` action string reaches it today. "Partial" = it exists
behind another action, in a non-human path, or in a `chrome_page` action only.

### A. Pointer — 10 capabilities, 4 exposed
| Missing | Note |
|---|---|
| `mouse_move` as an action | Only reachable as `computer` + `computerAction:"mouse_move"`; not a contract action (S01: Input is coordinate-based, so this is the primitive everything else needs) |
| hover dwell / leave | Needs `dwellMs` wait, then an explicit move-away (`mouse_out`) |
| multi-click 1..3 | Must be N separate press/release pairs with `clickCount:1..N`, not one pair with `clickCount:3` |
| pointer `drag` | press → path → release with `buttons` bitmask; today only DOM `DragEvent` |
| `select_text` | Exists only as the `selectText` sub-option of `type`; no action string, no drag-to-select |
| `mouse_out` | Not present at all |

### B. Scroll — 9 capabilities, 3 exposed (wheel, 5-step smooth, horizontal)
Missing: inertia/flick, scroll-then-pause, backtrack, `scroll_into_view` action,
page-up/page-down, overscroll bounce. Also missing: moving the pointer to the
wheel point before wheeling (E-H003). Wheel deltas use `delta_x`/`delta_y` on the
wire while PROGRAM §5 says `deltaX`/`deltaY` — one name must win (E-H009 class).

### C. Keyboard — 11 capabilities, 5 exposed
Missing: `key_down`, `key_up`, `hotkey` as an action (chords work only inside
`press_key`), `cut`, `copy`, `undo`, `redo`, `select_all`, autocomplete accept.
`paste` exists as `type.paste:true`. Clipboard steps need a trusted-key path plus
a read-back assertion, otherwise "copy" is an unverifiable claim.

### D. Form & control — 14 capabilities, 7 exposed
Missing: `focus`, `blur`, `validate`, `toggle`, `date`, `slider` drag, `reset`,
and (as an action) `radio` distinct from `checkbox`. `planSliderSteps` already
exists in `lib/human.js` but nothing calls it. `select` cannot use a pointer to
open the native popup (S20), so it needs a keyboard path with `via:"keyboard"`.

### E. Navigation — 12 capabilities, 8 exposed
Missing: `stop`, `bookmark`, `history`, `print`. `pdf` (chrome_page) is not a
print dialog. Back/forward/reload/new/close/switch/download are already covered.

### F. Touch — 8 capabilities, 5 exposed
Missing: `rotate`, touch drag outside a gesture, fling with deceleration.
Touch needs `Emulation.setTouchEmulationEnabled` and `Emulation.setEmitTouchEventsForMouse`
to be on; without it a "touch" gesture is a mouse event with extra fields.

### G. Media — 8 capabilities, 2 exposed (screenshot, copy text via `read_text`)
Missing: play, pause, seek, volume, fullscreen, zoom, dwell-read. All of these
are `Runtime.evaluate` one-liners on a media element, but they must be actions
that return the observed `currentTime`/`volume`/`paused` so eval can prove it.

### H. Realism — 12 capabilities, 6 exposed or partial
Exposed: Bezier path, jitter, variable typing, typo+correction, randomized delay,
overshoot (partial — only the homing steps).
Missing: dwell after click, think pause before a new target, scroll backtrack,
fatigue/deceleration over a session, focus switching between tabs, `resize_window`,
`activate_window`.

## 4. Recommended algorithms

### 4.1 Pointer path — two profiles, one engine
- `windmouse` (new default for `human`): port the canonical integration from S09.
  `v += W + G0·(dest−x)/|dest−x|`, clip `|v|` to `[M0/2, M0]`, damp `W` by √3
  inside `D0`, defaults `G0=9, W0=3, M0=15, D0=12`, Δt = 10 ms. This is the only
  model here that produces overshoot *and* convergence without a special case.
- `bezier` (keep current): Bezier + perpendicular wind, for callers that need a
  reproducible path with a seed.
- Duration: `fittsDurationMs(D, W)` (S10) sets total time; min-jerk (S11) shapes
  the deterministic profile. Speed ceiling 10 px/ms (S09: humans 5–10 px/ms).
- Overshoot: only inside `D0` and only when the wind is near-perpendicular;
  record `overshootPx` so a test can assert it happened, and that it was corrected.
- Acceptance the unit test can actually check: angular change variance > 0,
  speed histogram non-degenerate, `overshootPx > 0` for `D > 260`, `Σdt` within
  10 % of measured wall clock.

### 4.2 Pacing — measured, not reported
Remove the 25/35/45 ms clamps; instead sleep the real `dt` in one `setTimeout`
per step and record both `intendedMs` and `measuredMs`. A gesture longer than
~5 s must be chunked, because the worker can be stopped between chunks (S03).
Tests assert `measuredMs / intendedMs ∈ [0.85, 1.15]` and `p95 gap < 2×median`.

### 4.3 Wheel / scroll
Per notch `deltaY ≈ 100` (browser default), 16–33 ms apart, momentum factor
0.85–0.95 decaying to 0, a 120–400 ms pause before the next decision, a backtrack
of 5–15 % of the travelled distance, and `until` resolved by `assert`-style
polling rather than a fixed count. Horizontal uses `deltaX` with the same model.
Overscroll is left to the browser; synthesising bounce events is not worth bytes.

### 4.4 Typing
Keep the digraph schedule. Add: separate `keyDown`/`keyUp` dwell per key,
punctuation pauses, `wpm ∈ [40,90]`, and variance on both dwell and flight. S13
shows keystroke-biometric detectors reach high accuracy with labelled data, so
the honest goal is "not obviously synthetic", not "undetectable"; never claim the
latter in a report.

### 4.5 Touch
16 ms frames, pressure ramp 0.4→0.9→release, radius from the same distribution
in all frames of a gesture, pinch symmetric about the centroid, fling = initial
velocity then exponential decay over 600–1200 ms.

### 4.6 Realism scheduler (cross-cutting)
`thinkPause` 300–1200 ms before a new target, `dwell` 80–250 ms after a click,
per-action deceleration that grows 2–6 % per 10 actions up to a cap, and a
`focusSwitch` that activates the tab and waits for `visibilityState === visible`
before the first key event.

## 5. Risk register

| # | Risk | Why it matters here | Mitigation |
|---|---|---|---|
| R1 | Bot detection is environmental, not just kinematic (S12: 82 % of blocks; JS probing wider than blocking) | A perfect path does not save a flagged profile | Use the user's real Chrome profile (S15); no UA/WebGL spoofing in this program; report residual risk honestly |
| R2 | Timing clamps make "human" bursty while the result claims a human duration | Eval could pass a lie | Measure wall clock, expose `intendedMs`/`measuredMs`, fail the eval if the ratio is out of band |
| R3 | Untrusted fallbacks (DOM click, `window.scrollBy`, `el.click()`) are silent or under-reported (S04, S17, S19) | "Clicked" without `isTrusted` is a fake pass | Every action returns `via`; eval asserts `via === "cdp"` for steps that claim trusted input |
| R4 | Background tab swallows key events; `preventFocusSteal` can disable activation | Typing "succeeds" into nothing | `ensureForeground` before keys, assert `visibilityState`; record `activated` |
| R5 | MV3 worker stops mid-gesture (S03) | A 3 s inertia scroll or a 40-key type can be cut in half | Chunk long gestures, keep no critical global state, re-read cursor on resume |
| R6 | Actionability is point-in-time, not "stable for two frames" (S02) | Animated targets move between measure and release | Add a two-frame box-stability wait before press; keep the 5-point check |
| R7 | Native `<select>` popup cannot be opened by CDP mouse (S20) | A "select" that silently uses JS is a different guarantee | Accept the keyboard path, but label `via:"keyboard"` and assert the resulting `value` |
| R8 | Size budget (264.9/280 KB at baseline, E-H014) | Five new modules plus MCP schemas will not fit for free | `PLAN-NOTES.md` §3 cut list; T01 must be net-zero |
| R9 | Schema drift between PROGRAM §5 and the wire (`clickCount`/`deltaX` vs `click_count`/`delta_x`) | E-H009 already burned one release | Decide once in the `human-mcp` lane, generate the doc from the schema |
| R10 | Frame/OOPIF coordinates (E-H006) | Element boxes inside a frame are frame-relative; Input wants root coordinates | Resolve frame origin and add it; record `originOffset`; unit-test the math before any live run |
| R11 | X sources dated by status id | Weak provenance, index snippet only | Marked in `SOURCES.md`; not used for any numeric claim |

## 6. Unverified / open questions

1. Whether Chrome synthesises `dblclick` from two press/release pairs with
   `clickCount` 1 then 2 — CDP documents the field, not the browser's synthesis.
   Must be proven by the pointer lane, not assumed.
2. Whether `Input.dispatchMouseEvent` sent on a frame session uses root or frame
   coordinates. S01 does not say. Until proven, treat frame boxes as frame-relative
   and add the origin.
3. Whether the 5-point occlusion probe sees an OOPIF overlay as a blocker.
4. Real per-key dwell/flight distributions for Vietnamese input (telex) — the
   digraph table in `lib/human.js` is English-centric; no source found for telex
   timing, so any number would be invented. Left UNVERIFIED.
5. Whether `Emulation.setEmitTouchEventsForMouse` changes `pointerType` seen by
   page scripts in a way that is detectable; no dated source found.

## 7. What was dropped and why

- The BenLand100 gist URL 404s; the author's own post (S09) is the primary
  source and is dated.
- `10.1037/h0061266` is the Purdue Pegboard paper, not Fitts; Crossref gave the
  correct DOI (S10). A wrong DOI in a research note is worse than no DOI.
- PubMed HTML is cookie-walled for non-browser clients; PMIDs were verified via
  the E-utilities API.
- Captcha sources were removed on the 2026-10-30 scope change.
