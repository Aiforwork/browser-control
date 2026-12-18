# human-pointer — worker report

Lane `human-pointer`, branch `feat/human-pointer`, base `73ce7fa`
(`feat/human-slices`). Worktree `D:\wt\occ\human-pointer`. No merge, no rebase,
no push to `main`.

## Task

Finish the real-CDP pointer surface inside `registerPointerTools`:

- `mouse_move` — `x,y` | `dx,dy` | `ref`/`selector`; `human`, `durationMs`,
  `steps`, `windMouse`, `jitter`.
- `hover` — `dwellMs`, `leaveAfter` (measured dwell, then a real exit move),
  `windMouse`.
- `drag` — `from`/`to` as `{ref|selector|x,y}`; press -> curved path -> release
  with a `buttons` bitmask; `human`, `steps`, `holdMs`, `durationMs`.
- `select_text` — `ref`/`selector` plus `anchor`/`focus` (`startRef`/`endRef`),
  a real drag selection, deterministic DOM fallback, non-empty assertion.
- `mouse_out` — park the pointer outside the target, optional `blur`.

## Commits

| Commit | Change | Files / added lines | Guard |
|---|---|---|---|
| `b5be3ee` | measured path/pacing helpers, exit point, duration fitting | 1 / 69 | OK |
| `ac5d347` | `mouse_move`, `drag`, `select_text`, `mouse_out`, hover dwell/leave | 1 / 30 | OK |
| `d1fec82` | unit tests for path, drag order, dwell/leave, selection, occlusion | 1 / 198 | OK |
| `cc92a6b` | projection is unimodal (overshoot ramp then correction), not strictly monotone | 1 / 22 | OK |
| `0c2c83c` | move through the injected `moveHumanPointer` closure instead of re-importing it | 1 / 2 | OK |

## What changed

`lib/human/pointer.mjs` (new exports; wildcard facade picks them up):

- `buildHumanPath` — WindMouse/Bezier + Fitts + min-jerk. `jitter` scales the
  random spread (0 = straight deterministic curve), `steps` overrides the point
  count. Every point keeps a positive `dtMs`.
- `fitPathDuration` — rescales a path to an exact total by reserving 1 ms per
  remaining point, so `sum(dtMs) === durationMs` (verified by P1.8).
- `playPointerPath` — awaits each `dtMs` and returns **measured** wall time,
  `intendedMs`, `minDtMs`, `maxDtMs`.
- `movePointerHuman` / `moveHumanPointer` — the old `sleep(min(dtMs, 25))` clamp
  is gone; click/type now really spend the Fitts duration they report.
- `pickExitPoint` — first viewport corner outside the box, or an explicit point.

`lib/tools/pointer.js`:

- Every action resolves targets through `W` (frame session + `DOM.scrollIntoViewIfNeeded`
  then re-measure), runs the 5-point occlusion probe (`dom.actionability5`) and
  refuses `E_NOT_INTERACTIVE` when the element is covered, and returns
  `via` (`cdp` | `dom`), `fallbackReason`, `points`, `intendedMs`,
  `measuredMs`, `durationMs`.
- `select_text` drags from the element's first text rect to its last, reads the
  selection back, and falls back to `Range.selectNodeContents` /
  `setSelectionRange` (`via:"dom"`, `fallbackReason:"drag_selection_empty"`)
  before throwing `E_ASSERTION_FAILED`.
- `click` was not touched: the 5-point probe and multi-click logic stay in
  `tools-actions.js`.
- Cross-frame drag/select is refused (`E_UNSUPPORTED`) instead of guessing a
  coordinate space: frame-origin math is still UNVERIFIED (RESEARCH §6.2, R10).

## Evidence

```text
node --test test/unit/human-pointer.test.mjs                -> 8/8 pass (1.7-1.8s, 8 consecutive runs)
node --test test/unit/human-core.test.mjs test/unit/human.test.mjs -> 14/14 pass
node --check lib/human/pointer.mjs lib/tools/pointer.js     -> clean
node scripts/audit-modules.mjs  -> modules 98 | gzip 270.8KB | cycles 0
node scripts/program-guard.mjs --lane human-pointer --staged -> OK on every commit
lib gzip (concat, level 9) 265.551KB -> 270.809KB (+5.258KB, cap 280KB)
```

Proven by the unit tests (mock CDP, no new dependency): curved path with max
lateral offset > 2 px and a unimodal projection (rise, peak, return) ending on
the target; `dtMs >= 1` on every point and dispatch span >= 0.6 x intended;
overshoot past a >260 px target followed by a correction that lands exactly on
it; `mousePressed -> >=4 x mouseMoved (buttons=1) -> mouseReleased (buttons=0)`;
measured `dwellMs` close to the requested 40 ms followed by a move > 120 px
away; non-empty `select_text` selection; exit point outside the box plus blur;
fully occluded target throws `E_NOT_INTERACTIVE` with **zero** pointer events
dispatched.

The first cut of the path test asserted strictly non-decreasing progress and
failed intermittently: the overshoot ramp legitimately crosses the target before
the homing steps return. `cc92a6b` encodes the real property (unimodal
projection + exact landing) instead of a stricter one the engine never promised.

## Gaps / handoff

1. **Contract drift until `human-mcp`.** `lib/protocol.js` still lists 47 tool
   names and `mcp/src/index.js` has no action for the 4 new tools. The tools
   work through `tool.call`, but the `contract` gate stays red until batch 3.
2. **One unowned test now fails on purpose**:
   `test/integration/webmcp.test.mjs:199` asserts `toolCount === 47`; the live
   registry is now 51. It is integrator-owned (no lane may edit it): change the
   literal to `TOOL_NAMES.length` after `lib/protocol.js` grows.
   `test/integration/popup-control.test.mjs` is unaffected (it builds
   capabilities from an explicit list).
3. `hover` with a `ref` but no `human`/`dwellMs`/`leaveAfter` keeps the legacy
   single `mouseMoved` payload and skips the occlusion probe; the probe runs on
   every new path and on `mouse_move`/`drag`/`select_text`.
4. `select_text` on `<input>`/`<textarea>` reads `value`/`selectionStart`, so it
   normally reports `via:"dom"` (window selection does not represent input
   selection).
5. `mouse_move` samples a random point inside the target box (same
   `pickTargetPoint` policy as `moveHumanPointer`), so a `ref` move is not
   pixel-identical between runs.
6. No live Chrome run: live/human eval belongs to the `human-eval` lane.
7. Gzip headroom: +5.26 KB here leaves 9.19 KB (270.81/280) for
   scroll/keyboard/forms/touch. If a later lane needs room, the biggest savings
   are the duplicated `data:` field lists and the three in-page selection strings.

## Next

`human-scroll` and `human-keyboard` can merge in parallel; `human-mcp` must add
`mouse_move`, `drag`, `select_text`, `mouse_out` to the action schema and to
`TOOL_NAMES` before the integrator runs the full gate.
