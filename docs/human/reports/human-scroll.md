# human-scroll (T04) — worker report

Branch `feat/human-scroll`, base `9681db7` (feat/human-slices). Scope kept to
the lane allowlist: `lib/human/scroll.mjs`, `lib/tools/scroll.js`,
`test/unit/human-scroll.test.mjs`, this report. No captcha, no MCP edits.

## What changed
- **Pointer before wheel.** Human scrolls move to `(x,y)` through
  `moveHumanPointer` (windmouse/Bezier); a 4-point settle wobble keeps the
  contract when the cached cursor is already on target.
- **Momentum.** `buildWheelPlan` emits 3-12 wheel events. `inertia` (human
  default) decays geometrically; the final event carries the rounding remainder,
  so `Σdelta === request`. Inter-event gaps are 16-33 ms and measured.
- **Pause / backtrack.** `pauseMs` is measured with `Date.now()` after the main
  burst. `backtrack:true` (or `backtrackRatio`) reverses 5-25% of the travelled
  distance, capped at the distance itself.
- **`until:{ref|selector|text}`.** Polls visibility, scrolls at most one notch
  per attempt (bounded overshoot), stops on first visible probe, throws
  `E_TIMEOUT` with attempts/lastProbe otherwise.
- **Horizontal/pan.** `delta_x`/`deltaX` and `horizontal:true`/`pan` use the same
  momentum model on `deltaX`, with `deltaY === 0`.
- **`page_scroll`.** `direction:up|down`, `count:1..10`, viewport-relative
  deltaY (0.9 × viewport per page).
- **`scroll_into_view`.** Resolves ref/selector, runs
  `scrollIntoView({block:align, inline:'nearest'})`, reports `via:"dom"` and
  before/after boxes. Align aliases: top/start, middle/center, bottom/end.
- **Trust.** Trusted wheel path is `via:"cdp"`. `window.scrollBy` only runs with
  `domFallback:true`, returns `via:"dom"` + `fallbackReason`, and never after a
  partial wheel burst. Any other Input failure throws `E_UNSUPPORTED`.
- **Touch.** Existing swipe/pinch branch preserved (now also returns `via:"touch"`).
- `how` alias kept: `humanWheel`, `mouseWheel`, `window.scrollBy`, `touch`.

## Evidence
```text
node --test test/unit/human-scroll.test.mjs   -> 11/11 pass (2.5s)
node --test test/unit/human.test.mjs          -> 8/8 pass (T74.6 how alias intact)
node --check lib/human/scroll.mjs lib/tools/scroll.js test/... -> clean
node scripts/audit-modules.mjs                -> 98 modules, 0 cycles
lib gzip (audit-modules, level 9)             -> 265.7 -> 271.8 KB (+6.1 KB)
program-guard --staged: b669aa8 1/136, 3aa9ac9 1/298 -> OK
```

Tests cover: >=4 `mouseMoved` before the first wheel; non-increasing inertia
deltas summing to the request; measured pause; negative backtrack; `until`
stopping on selector visibility (no wheel after); horizontal/pan `deltaX` only;
structured wheel failure and explicit DOM opt-in; `page_scroll` up ×2;
`scroll_into_view` align=end; swipe touch branch; pure plan invariants.

## Commits

| Commit | Change | Guard |
|---|---|---|
| `b669aa8` | `lib/human/scroll.mjs` plan engine | 1 file / 136 lines |
| `3aa9ac9` | `lib/tools/scroll.js` wheel + page_scroll + into_view | 1 file / 298 lines |
| `342309b` | test + this report | 2 files / 300 lines |

## Known gaps (for integrator / human-mcp)

- `docs/public-api.json` drift: 6 new exports on `lib/human/scroll.mjs`
  (`backtrackDelta`, `boxVisible`, `buildWheelPlan`, `normalizeAlign`,
  `planPageScroll`, `untilProbeExpression`). Run `check-public-api.mjs --update`.
- `lib/protocol.js`, `mcp/src/index.js`, `lib/capabilities.js` and README tool
  count (47 -> 49) belong to `human-mcp`; contract/docs gates fail until then.
- Legacy `human-core.test.mjs` H1.1/H1.2/H1.5/H1.8 are frozen pre-T04 snapshots;
  the coordinator confirmed the integrator refreshes them. `human.test.mjs`
  T74.6 passes unchanged.
- No live Chrome run here. `until` and `scroll_into_view` need `human-eval`.
- Overscroll bounce is left to the browser (RESEARCH 4.3).
- `until` with `ref` parses `e<backendNodeId>` without the snapshot epoch check;
  DOM resolution still fails on detached nodes. Selector/text avoid this.
- `page_scroll` defaults to human=true; `scroll` keeps the legacy human=false.
