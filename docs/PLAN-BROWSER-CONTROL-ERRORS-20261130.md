# MetaSwarm plan: browser-control errors from 2026-11-29

Status: implementation complete; focused validation and full gates passed.
Target: `opencode-chrome-extension` on branch `fix/browser-control-errors-20261130`.
Source evidence: the DrawSI report at `C:\Users\Admin\.t3\worktrees\DrawSI\codex-ui-design-content-2d28bafaa14cc0c7\docs\program\reports\2026-11-29-opencode-chrome-browser-errors.md`.

## Objective

Make the extension truthful and safe when browser state changes during input, lookup, navigation, tracing, and window resizing. Keep DrawSI application code out of scope. Do not replay input whose dispatch status is uncertain.

## MetaSwarm work units and DoD

### WU-1 — Focus and modifier input

Scope: existing CDP input guard plus pointer modifier parsing.

DoD:

- Background or unfocused input is rejected before CDP dispatch with the tab/window state in the error.
- `drag { shift: true }` sends the Shift modifier on press, move, and release events.
- Regression evidence covers focus guard and pointer modifier propagation.

Evidence: `test/unit/br-window-focus-guard.test.mjs`, `test/unit/human-pointer.test.mjs`.

### WU-2 — Snapshot/ref lookup and fallback truthfulness

Scope: `lib/tools-find.js`, snapshot/ref consumers, existing action result metadata.

DoD:

- `find` reads a fresh AX view by default and honors `exact:true` against the accessible name.
- Snapshot generation and tab/client identity fences reject stale refs before dispatch.
- Action results identify the actual path (`via` and fallback reason) where a DOM fallback exists.
- Click results distinguish dispatch completion from application-state verification and point callers to `assert` or a fresh snapshot for the postcondition.

Evidence: `test/integration/multi-client.test.mjs`, `test/unit/tools.test.mjs`, existing action/type/snapshot identity suites, `docs/browser-errors-refs-fallback-report.md`, `docs/browser-click-verification-report.md`.

### WU-3 — Navigation and trace evidence

Scope: `lib/wait.js`, `lib/tools/navigation.js`, `lib/trace.js`, `lib/tools-trace.js`.

DoD:

- Reload, navigate, and history operations distinguish an accepted command from a loaded page and classify Chrome connection-error pages as failures.
- Results expose `loaded`, `failed`, failure reason/code, URL matching, timeout and measured wait time.
- Trace status separates lifetime drops from drops since the last clear and preserves the existing clear return contract.

Evidence: `test/unit/navigation-outcome.test.mjs`, `test/unit/wait.test.mjs`, `test/unit/trace.test.mjs`, `test/unit/tools-trace.test.mjs`, `docs/browser-errors-navigation-report.md`.

### WU-4 — Window resize truthfulness

Scope: `lib/tools-actions.js` and `test/unit/human-core.test.mjs`.

DoD:

- The result keeps OS/window bounds under `applied` and `observed`.
- The result separately reports the measured page viewport (`innerWidth`, `innerHeight`, client dimensions and scroll width).
- The result explicitly states whether the page viewport matches the requested window size; it never claims a page resize from OS bounds alone.

Evidence: `test/unit/human-core.test.mjs` R1.7b.

### WU-5 — Scope classification

Disposition:

- Caller-supplied malformed JavaScript expressions are `E_BAD_ARGS` cases, not extension defects.
- A stopped localhost dev server is surfaced as navigation failure; starting the server remains outside extension scope.
- Panel timing, responsive Navigator hit targets and dock occlusion remain page/layout cases until a generic extension reproduction exists.

### WU-6 — Popup form-read crash

Scope: `popup.js` and the popup static contract test.

DoD:

- Optional or temporarily missing form controls are read through a null-safe value boundary.
- Policy simulation, baseline filtering, browser-label saving and bridge configuration no longer call `.trim()` on a missing value.
- The popup static suite rejects a direct `$(...).value.trim()` regression.

Evidence: `test/unit/popup.test.mjs` — 27/27 passed; `node --check popup.js` passed; `docs/browser-errors-popup-report.md`.

## Validation gates

1. Focused unit/integration suites passed for all six work units.
2. `git diff --check` and syntax checks passed for changed JavaScript modules.
3. Repository gate passed: 13/13 checks, including 1,841 extension tests.
4. Full supporting suites passed: MCP 399/399 and memory 434/434, with test scratch data redirected to D: because C: had only about 1.88 GB free.
5. Diff review preserved unrelated working-tree changes in the original checkout.
6. For live Chrome verification, record focus/visibility, dispatch path, postcondition and whether the local server was listening. Do not treat a command acknowledgement as page-load evidence.
7. Popup-only console failure from a missing form control is covered by the null-safe reader and a static regression; no live DrawSI page change is involved.

## Final disposition target

Confirmed extension fixes: modifier propagation, fresh/exact lookup, navigation failure truthfulness, trace drop accounting, resize page-viewport reporting, and popup form-read crash prevention. Existing focus and stale-ref fences remain covered by regression suites. Caller, server-liveness and ambiguous page-layout observations remain explicitly qualified rather than marked fixed without evidence.
