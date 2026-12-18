# human-touch — worker report

Lane `human-touch`, branch `feat/human-touch` (based on `integration/wave-1`),
worktree `D:\wt\occ\human-touch`. No merge, no rebase, no push to `main`.

## Task

Complete the touch surface inside `registerPointerTools` plus
`lib/human/touch.mjs`:

- new `touch` tool with `gesture: tap | double_tap | long_press | swipe |
  pinch | rotate | drag | fling`;
- `rotate` — two fingers on a circle around the centre, `angle` delta in
  degrees, `touchStart` -> monotonic `touchMove` -> `touchEnd`;
- `drag` — `touchStart` -> `>=4` min-jerk `touchMove` -> `touchEnd`, from/to
  as ref/selector/x,y;
- `fling` — short frames with decreasing step distance and a reported
  velocity; the browser owns the post-release momentum;
- `tap/double_tap/long_press/swipe/pinch` keep the existing frame builders and
  the `click`/`press_key` gesture paths keep working;
- every result carries `via: "touch"`, `gesture`, `frames`, measured
  `durationMs`, `points`, and `biometric`;
- a failed dispatch is `E_UNSUPPORTED`; there is no DOM-click fallback.

## Commits

| Commit | Change | Files / added lines | Guard |
|---|---|---|---|
| `7b4d653` | rotate/drag/fling frames, measured dispatch, touch emulation, E_UNSUPPORTED + cleanup touchEnd | 1 / 295 | OK |
| `ad19aef` | `touch` tool in `registerPointerTools` (ref/frame resolution, validation) | 1 / 50 | OK |
| `77272d8` | unit tests: rotate monotonic, drag moves, fling decay, press, touchEnd, frame session, no fake | 1 / 272 | OK |

Each commit is one file and under the 300-added-line cap.

## What changed

`lib/human/touch.mjs`:

- `buildTouchGesturePoints` adds `rotate`, `drag`, `fling`; tap/double/
  long/swipe/pinch keep their old frame shapes. Frame arrays carry non-index
  `meta` so dispatch and tests share the resolved defaults without sending
  extra fields to CDP.
- `rotate` uses two points at `centre ± radius` and `minJerk` progress from
  `0` to `angle` degrees; every move frame records `angleDeg`, and the
  dispatched coordinates are checked to rotate monotonically.
- `drag` is a min-jerk path with at least 4 `touchMove` frames and an exact
  final point.
- `fling` uses exponential decay (`0.82` per step) normalised to the total
  distance, 6–16 ms frames, and reports `fling.stepDistances`, `distancePx`,
  `motionMs`, `velocityPxMs`, `velocityPxS`, `peakVelocityPxMs`.
- `dispatchTouchGesture` enables `Emulation.setTouchEmulationEnabled`
  (`maxTouchPoints: 5`) and records `touchEmulation: { enabled, ... }`.
  Emulation is page-sticky; the caller can reset it with the existing
  `emulate` action.
- `durationMs` is wall clock; `intendedMs` remains the planned sum. Long-press
  frames sleep their full hold (not the 40 ms frame clamp), so a 500 ms press
  measures >= 450 ms.
- A rejected dispatch attempts a cleanup `touchEnd` when a `touchStart` was
  already sent, then throws `ToolError(E_UNSUPPORTED)` with
  `details: { gesture, stage, sessionId, frame, touchEmulation, cleaned,
  cause }`. Unknown gestures are rejected before any event.
- Overscroll bounce and fling momentum are explicitly left to the browser;
  no `window.scrollBy` and no DOM input is fabricated.

`lib/tools/pointer.js`:

- `registerPointerTools` registers `touch`. It resolves `from` (`args.from`,
  top-level `ref`/`selector`, or `x`+`y`), `to` for drag, defaults for
  swipe/fling, validates `args.frame`, propagates the frame `sessionId`, and
  rejects a cross-frame drag with `E_UNSUPPORTED`.
- `click`/`press_key` paths were not edited; `click` with `gesture` still calls
  `dispatchTouchGesture` exactly as before.

## Evidence

- `node --test test/unit/human-touch.test.mjs` — 14/14 pass.
- Related suites re-run: `human.test.mjs` 8/8, `human-core.test.mjs` 6/6,
  `human-scroll.test.mjs` 11/11, `human-pointer.test.mjs` 8/8.
- `node scripts/program-guard.mjs --lane human-touch --staged` — OK on every
  commit (1/295, 1/50, 1/272).
- `node scripts/audit-modules.mjs` — 99 modules, 0 cycles, total lib gzip
  295.2 KB.
- Gzip (gate metric: one level-9 gzip over all `lib/**/*.{js,mjs}` concatenated
  in path order): 291.76 KB before -> 295.21 KB after, **+3.45 KB** against the
  304 KB cap.
- No new dependency; tests use only `node:test` + the existing `FakeCdp`.

## Gaps / integration notes

1. **MCP + protocol are not updated in this lane.** `lib/protocol.js`
   `TOOL_NAMES` and `mcp/src/index.js` `ACT_ACTIONS` do not contain `touch`,
   and the MCP `gesture` enum still has only tap/double_tap/long_press/swipe/
   pinch. The contract gate will report `touch` as unreachable until the
   `human-mcp` lane (or the integrator) adds the action and the three new
   enum values. `rotate`/`drag`/`fling` are also unavailable through the
   `scroll`/`click` gesture arguments for the same reason.
2. **`scroll({gesture:"rotate"|"fling"})` still routes to the wheel path.**
   `lib/tools/scroll.js` branches only on `swipe`/`pinch`. Eval group F should
   call the new `touch` tool for rotate/fling, or `scroll.js` needs a small
   route-through (out of this lane's file ownership).
3. **No live browser proof in this lane.** Unit evidence is mock CDP only.
   `visualViewport.scale` changes for pinch and browser fling deceleration are
   not proven here; they depend on the page and on mobile emulation. The eval
   lane must run group F live after MCP integration.
4. **Touch emulation is sticky.** The tool turns it on and records it; it does
   not restore the previous value, because disabling between frames would
   change the page's feature detection mid-gesture.
5. **Public API snapshot drift is pre-existing.** `check-public-api.mjs`
   reports additions from `human-slices`/`human-pointer`/`human-scroll`/
   `human-forms`; `lib/human/touch.mjs` added no exports, so this lane did not
   change the snapshot. The integrator must refresh `docs/public-api.json`.
6. **OOPIF touch is session-propagated but not live-proven.** Tests assert the
   `sessionId` reaches emulation and every touch event; a real OOPIF target
   still needs a live check.

## Next step

`human-mcp` adds `touch` (action + enum), then `human-eval` runs group F
live twice; the integrator refreshes the public API snapshot and package.
