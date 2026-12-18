# Lane `wave4-device` — device surface with observed evidence

Model: Qoder `dfmodel` (DeepSeek-Flash), thinking max. Mode: subagent.

## Mission

Extend the grouped `device` tool (window beyond `chrome.windows`, soft keyboard
page surface, then the remaining phase surfaces) without ever pretending a
page can do what only the OS does.

Current state: `capabilities | window | gesture | pen | sensor | mouse |
battery | system`; registry 87 items / 37 supported; multi-touch, pen barrel,
generic sensors, GPS and advanced mouse are page-observed.

## Start

1. Read `docs/human/WAVE-4-PLAN.md` and `docs/human/DEVICE-CAPABILITY-MATRIX.json`.
2. Print the plan block and list exact files.
3. Research any new CDP method against the protocol reference plus one
   practitioner source (see `wave4-research` lane rules) before coding.

## Evidence rules (non-negotiable)

- A capability is `PASS` only when the page or the OS produced an event that
  was read back after the action. Exit codes do not count.
- `N/A` is not `PASS`. Native and OS surfaces stay `support:false`, `tier:T3`,
  `scope:"os"`, with `missing[]` and a recommendation.
- Never construct DOM events to imitate input. Input goes through
  `Input.dispatchMouseEvent` / `Input.dispatchTouchEvent` / CDP emulation.
- Emulated values are labelled `emulated:true` and restored in `finally`.

## Test first

- Write the failing assertion in `test/unit/human-device.test.mjs` (or extend
  the registry test) before changing `lib/tools/device.js`.
- Each new action needs: page script marker, observed signal, mismatch path
  (`E_ASSERTION_FAILED`), unsupported path (`E_UNSUPPORTED` with `missing`),
  and a cleanup assertion.
- Bad argument must be `E_BAD_ARGS`, never a silent no-op.

## Allowed / forbidden

Allowed: `lib/tools/device.js`, `lib/device-registry.mjs`, `lib/human/*.mjs`,
`test/unit/human-device.test.mjs`, `test/unit/device-registry.test.mjs`,
`docs/human/reports/wave4-device.md`, `docs/human/DEVICE-CAPABILITY-MATRIX.json`.
Forbidden: `lib/tools.js`, `lib/protocol.js`, `mcp/**`, `lib/captcha/**`,
`package.json`, `README.md`, `scripts/gate.mjs`, `docs/public-api.json`.

## Size and permissions

- `node scripts/perf-budget.mjs` must stay inside the current caps; a cap
  change is a separate integrator chore with measured numbers.
- No new Chrome permission. Six permissions only.

## Current priorities (2026-10-31, from live evidence)

1. **`pen.tap` race** — live Chrome 156: hover passes with 3 trusted pen
   pointer events, tap fails `E_ASSERTION_FAILED: Page khong nhan pointerdown
   tu pen` at the same coordinates. `waitPen` stops at `total >= 1`, which can
   be the initial `mouseMoved`. Wait for the event the assertion needs:
   `pointerdown` for down/tap/stroke/barrel, `pointerup` for
   up/tap/stroke/barrel, `byButton["2"]` for barrel. The unit test must make
   the first read see move-only and the second read see the press, so the old
   code fails and the new code passes.
2. **Battery host gap** — Chrome 156 returns `-32601` for
   `Emulation.setBatteryState`. The tool already fails closed. Add the host
   limitation to the registry row (`evidence` text and a `hostGap` note) so the
   matrix does not read as universally supported. Do not fake a battery value.
3. **`gesture` timeout** — live `edge_swipe_left` exceeded a 20s bridge call.
   Bound the dispatch with an explicit timeout and return `E_TIMEOUT` with the
   contacts sent and the events observed; never hang the bridge.
4. Re-measure after the fix: `node scripts/perf-budget.mjs` and
   `node scripts/diag.mjs -- node --test test/unit/human-device.test.mjs`.

## Done

Handoff: action, tier, observed signal, test name, size delta, what is still
OS-only, and the one thing that could be wrong.
