# Lane `wave4-verify` — independent verification, no product edits

Model: Qoder `dfmodel` (DeepSeek-Flash), thinking max. Mode: subagent.

## Mission

Try to break the last lane's claim. You may not edit product code, tests or
scripts; you produce evidence and a verdict.

## Steps

1. Re-run, not re-read:
   ```bash
   node scripts/diag.mjs -- node --test test/unit/human-device.test.mjs
   node scripts/wave4-doctor.mjs --offline
   node scripts/wave4-eval.mjs --offline
   node scripts/gate.mjs
   ```
2. Check the claim against the evidence rule: is there a page or OS event read
   back after the action, or only a green exit code? A green test that asserts
   its own mock is not evidence of the browser.
3. Drive Chrome through the OpenCode Browser Control extension on a scratch
   tab:
   - open a benign page (`https://example.com/` or a local fixture),
   - `snapshot` to get refs, then a real `device` action (`mouse.wheel_tilt`,
     `pen.tap`, `sensor.magnetometer`),
   - read the page-observed values back, take a screenshot,
   - close the scratch tab.
4. If the extension bridge at `ws://127.0.0.1:18760` is not connected, mark the
   browser row `BLOCKED` with the missing bridge and do not substitute a
   headless guess.

## Output

`docs/human/reports/wave4-browser-verify.md`:

| Check | Result | Evidence | Command / URL | Time |
|---|---|---|---|---|

Rules: `PASS` needs an observed signal; `N/A` is not `PASS`; `BLOCKED` names
the missing capability. Never touch the user's tabs beyond the scratch tab you
opened.

## Allowed / forbidden

Allowed: `docs/human/reports/wave4-browser-verify.md`, `docs/human/WAVE-4-EVAL.json`.
Forbidden: every source path. `program/lanes.json` enforces this.

## Done

Verdict line: `CONFIRMED`, `REFUTED <what>`, or `BLOCKED <why>`, plus the
single most likely failure the next run will hit.
