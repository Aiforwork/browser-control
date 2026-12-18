# Browser-control error slice: popup null-read crash

## Scope

This slice covers report item 19's extension-only `TypeError: Cannot read properties of null (reading 'trim')` observed during a browser gesture run. It changes only the extension popup and its static contract test.

## Finding

Several popup handlers read form fields with `$(id).value.trim()`. The normal popup HTML contains those controls, but dashboard/side-panel transitions or a partially replaced DOM can leave a control absent for one event. The direct read then aborts the popup script and prevents later status/error handling.

## Fix

`popup.js` now uses a single `valueOf(id)` helper that returns an empty string for a missing control. Policy simulation, baseline filtering, browser-label saving and bridge configuration use that boundary; the confirmation checkbox is also read null-safely.

## Evidence

- `test/unit/popup.test.mjs`: 27/27 passed, including a static guard against direct `$(...).value.trim()` calls.
- `node --check popup.js`: passed.
- `git diff --check`: passed.

This closes the extension-owned null-read crash. Historical `Extension context invalidated` messages from another extension remain outside this repository.

## Scoped dimension matrix

| Dim | Scoped invariant | Status | Evidence / boundary |
|---|---|---|---|
| D01 | Missing, null, empty and normal popup controls | COVERED | `valueOf` normalizes all to a string; static test and source check |
| D02 | Whitespace trimming and default simulation tool | COVERED | `valueOf(...).trim()` keeps `click` fallback |
| D03 | Popup reads only its own DOM controls | COVERED | helper calls `document.getElementById`; no cross-tab or page read |
| D04 | DOM replacement between render and event | COVERED | optional lookup returns `""` instead of throwing |
| D05 | Dashboard/side-panel reduced DOM | COVERED | same helper is used by form consumers in all popup views |
| D06 | Concurrent event/refresh ordering | EXCLUDED | no shared mutable write is added; lifecycle race remains outside this static slice |
| D07 | Timing/deadline | EXCLUDED | helper is synchronous and introduces no wait or timer |
| D08 | Error propagation/truthfulness | COVERED | popup event no longer aborts on missing control; policy request still reports server result |
| D09 | Output/resource budget | COVERED | one bounded helper and one static assertion; no payload growth |
| D10 | Evidence validity | COVERED | 27-test popup suite, syntax check and diff check all pass |
