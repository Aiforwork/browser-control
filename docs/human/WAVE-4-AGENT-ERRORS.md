# WAVE-4 agent error log

One entry per incident caused by agent behaviour (not by product code). Each
entry names the signal that exposed it, the cause, and the check that now
prevents it. If a mistake has no check, the entry says `OPEN` and the check is
tracked as work.

## E-01 — Removed a schema key because it "looked duplicated"

- **What happened**: `latitude`, `longitude`, `accuracy` were deleted from the
  `chrome_act` schema in `mcp/src/index.js` after grepping the file and seeing
  declarations earlier in it. The earlier ones belong to a different tool's
  schema object.
- **Signal**: `M1.14` failed on `expected: /latitude:\s*z\.number\(\)/`; the
  suite went from 912 pass to 2 fail.
- **Cause**: the agent assumed one schema object per file and used a
  file-wide grep instead of locating the enclosing object (`"chrome_act",`
  through the handler).
- **Check now**: `test/unit/mcp-human-tools.test.mjs` slices the `chrome_act`
  schema and asserts each device field inside that slice.
- **Lesson**: before deleting a key, find the nearest enclosing declaration and
  prove the duplicate is in the same object.

## E-02 — Asserted an enum from memory

- **What happened**: the device test asserted registry `scope` ∈
  `["page","browser","os"]`; the registry also uses `"device"` (tv_remote).
- **Signal**: `D1` failed with `scope tv_remote`; 36 device tests were red.
- **Cause**: scope values were copied from the plan instead of the registry
  source of truth.
- **Check now**: the assertion reads the allowed set from the registry module,
  and `scripts/device-matrix.mjs` reports drift.
- **Lesson**: assertions about data come from the data's owner, not the prompt.

## E-03 — Raised the size cap inside a feature change

- **What happened**: the device wave pushed `lib/*.js` to 168.5KB and total to
  341.8KB, over the 168/335 caps. The cap was raised in the same working tree.
- **Signal**: `size-budget` gate red mid-feature.
- **Cause**: new tests and registry code were added before measuring.
- **Check now**: `scripts/perf-budget.mjs` in the gate; the convention requires
  a separate measured chore with before/after numbers.
- **Lesson**: measure first, then either trim or open a cap chore. `OPEN` for a
  commit-level check that a cap change is not bundled with feature files.

## E-04 — Wrote a test whose mock guaranteed success

- **What happened**: the pointer-lock mouse test initially had no pointer-lock
  behaviour in `FakeCdp`, so `document.pointerLockElement` was always null and
  the "observed" signal could never be distinguished from a no-op.
- **Signal**: the action returned success while the page signal was absent.
- **Cause**: the mock answered the assertion instead of simulating the browser.
- **Check now**: the mock flips `pointerLockOnClick` and the test asserts both
  the locked and the `E_UNSUPPORTED` (nothing granted) paths.
- **Lesson**: a mock must be able to fail. If it cannot, the test proves the
  mock, not the product.

## E-05 — `Write` refused on a file already read

- **What happened**: a full rewrite of `test/unit/human-device.test.mjs` failed
  because the tool required the file to be read in the current session.
- **Signal**: tool error "File has not been read yet", after a read that did
  not register.
- **Cause**: stale read state across a context boundary.
- **Check now**: process rule — one small unique `Edit` first, then the full
  write; or re-read the file immediately before writing.
- **Lesson**: when a tool says state is unknown, re-establish state rather than
  retrying the same call.

## E-06 — Assumed a directory was safe to touch

- **What happened**: the canonical checkout `D:\Tools\opencode-chrome-extension`
  is an active worktree for a different program. Any edit there collides.
- **Signal**: none in the repo; it is a standing constraint.
- **Cause**: path familiarity over ownership.
- **Check now**: `commands.global_deny` rejects commands mentioning that path;
  every lane works in `D:\wt\occ\integration-wave4`.
- **Lesson**: ownership is per worktree, not per repository.

## E-07 — Treated `N/A` as a pass in the summary line

- **What happened**: an early matrix summary counted `N/A` rows toward the
  "working" total, which read as 11/14 while only 7 had evidence.
- **Signal**: the matrix headline disagreed with the row detail.
- **Cause**: summing statuses without the evidence rule.
- **Check now**: `scripts/wave4-eval.mjs` step `evidence`; the report counts
  `PASS` only, lists `N/A` separately, and `N/A` never becomes `PASS`.
- **Lesson**: the headline is a claim; compute it from rows that carry
  evidence.

## E-08 — A unit-green action failed on a real page

- **What happened**: `device pen.tap` at (300,300) returned
  `E_ASSERTION_FAILED: Page khong nhan pointerdown tu pen` on
  `https://example.com/`, while `pen.hover` on the same page and coordinates
  produced three trusted pen pointer events.
- **Signal**: live bridge call, 2026-10-31,
  `docs/human/reports/wave4-browser-verify.md`.
- **Cause**: `waitPen` returns as soon as `observed.total >= 1`. The first
  read can land after the initial `mouseMoved` and before the `mousePressed`
  is processed, so `pointerdown` is still 0 when the assertion runs. Hover
  passed because it only needs totals, which is exactly why the bug hid.
- **Check now**: `penWaitSpec(action)` in `lib/tools/device.js` now requires
  exactly the events each sub-action asserts (`pointermove|over` for hover/move,
  `pointerdown`, `pointerup`, `byButton["2"]` for barrel); on deadline it throws
  `E_ASSERTION_FAILED` with `missing[]` and the full observation. D37 (per-read
  move-only first), D38 (missing pointerdown), D39 (barrel button 2) fail on the
  old code and pass now. D40/D41 bound the same class of hang in gestures.
  Live re-test is BLOCKED: the loaded extension is the frozen v2.41.0 build and
  reloading it would touch `D:\Tools`.
- **Lesson** (fixed and verified by unit, 2026-10-31): a poll loop must wait for
  exactly what the next assertion reads; "any event" is not readiness.

## E-09 — Claimed emulation for a CDP method this Chrome lacks

- **What happened**: the registry marks `battery_state` as `emulated` with
  `navigator.getBattery` read-back, but Chrome 156 rejects
  `Emulation.setBatteryState` with `-32601 wasn't found`.
- **Signal**: live `device battery` → `E_UNSUPPORTED`; the tool failed closed
  (good) but the matrix still reads as a working capability.
- **Cause**: the unit test's `FakeCdp` implements any method it is asked for.
- **Check now**: `wave4-eval` reports `evidence_gap` for host-specific gaps;
  the live report lists the row as `BLOCKED (host)`.
- **Confirmed again** on the worktree build loaded via CDP (browser
  `oc87b8d182a2ea`): `Emulation.setBatteryState ... -32601`. The tool fails
  closed; the row is never a PASS.
- **Lesson**: an emulation claim is per-host. A matrix row needs a host column
  or a live check before it reads as supported.

## E-10 — Asserted what we sent, not what the page saw

- **What happened**: pen tests assert `down.force === 0.7` and
  `down.pointerType === "pen"` on the fake CDP call. That proves the command
  shape, not the page's observation. The live run shows how different those can
  be.
- **Signal**: pen.tap live failure with an all-green unit suite.
- **Cause**: the assertion stopped at the transport boundary.
- **Check now**: `wave4-eval` step `evidence` requires a page/OS signal for a
  supported row; the live step requires the same before `PASS`.
- **Lesson**: assert the observation; the dispatch is only the means.

## E-11 — Regeneration would have deleted eight tracked agents

- **What happened**: `scripts/gen-agents.mjs` rebuilt `agents/registry.json`
  from its own two arrays (54 agents), but the committed registry had 62.
  Running it would have silently dropped `claude-parity-*`, `office-doc-*` and
  the other carried cards while their `.opencode/agents/*.md` files stayed.
- **Signal**: T125 roster assertion; `54 generated vs 62 registry` before the fix.
- **Cause**: the generator treated its arrays as the whole roster.
- **Check now**: the generator reads the previous registry and carries forward
  every entry it did not just write; it prints `59 generated + 8 carried = 67`.
- **Lesson**: a generator that owns a file must preserve state it does not model.

## E-12 — Roster test hard-coded a count as the contract

- **What happened**: T125 asserted `reg.agents.length === 62`. Adding five
  agents made a true statement fail because the test encoded the old number
  instead of the five ids that matter.
- **Signal**: full suite 911/912, only T125 red, while the roster was correct.
- **Cause**: count-only assertion with no per-id checks.
- **Check now**: T125 asserts 67 and the five `wave4-*` ids explicitly.
- **Lesson**: assert membership, then count; a count alone cannot explain drift.

## E-13 — A lane wrote a file its own denylist forbids

- **What happened**: `wave4-tooling` regenerated `agents/registry.json`, which
  is in `global_deny`. The staged-file guard would reject the commit, so the
  change exists in the worktree but is not commit-able by the lane that made it.
- **Signal**: `git status` shows `M agents/registry.json` after the lane ran.
- **Cause**: the guard checks staged paths at commit time; a script writing a
  file is not a commit, so execution and commit rules diverged.
- **Check now**: `wave4-doctor` reports roster sync; the integrator must own
  and commit `agents/registry.json`. A lane cannot grant itself this file.
- **Lesson**: if a generator writes a globally-denied file, the plan must name
  the integrator as the committer before the generator runs.

## E-14 — Plan parser dropped dot-directories

- **What happened**: the doctor's `Files:` parser stripped leading dots, so
  `.githooks/pre-commit` and `.opencode/agents/wave4-*.md` vanished from the
  plan and the check silently passed on a smaller set.
- **Signal**: doctor self-test case with a fenced `.githooks/` path.
- **Cause**: a generic `[.)]+$` / leading-marker strip applied to the whole
  token instead of only the bullet/numbering prefix.
- **Check now**: `wave4-doctor --self-test` includes a fenced `.githooks/`
  case; the parser strips markers only at the token start/end.
- **Lesson**: a parser that silently drops input turns a gate into decoration.
  Every filter needs a case that proves the input survived.

## E-15 — The reducer reported 104 failures on a green suite

- **What happened**: `node scripts/diag.mjs -- node --test "test/**/*.test.mjs"`
  on 927 passing tests printed `DIAG 104 fail` and 50 kept lines. Every kept
  line was a passing spec line whose name contained `error`, `failed`, or
  `E_ASSERTION_FAILED` (e.g. `✔ dispatcher records trace ... error code ...`).
- **Signal**: orchestrator ran the tool against the real suite, not only the
  900-line synthetic fixture the tool shipped with.
- **Cause**: `scripts/fail-lines.mjs` applied generic word patterns to every
  line with no pass-line exclusion; Node's spec reporter prints the test name
  after `✔`, and many test names describe failures.
- **Check now**: `isPassLine` short-circuits `✔`, `✓`, TAP `ok <n>`, `# pass`
  and the `ℹ` summary counts; `ℹ fail <n>` with n>0 still matches. Regression
  fixture: 103 pass lines containing error words plus one `✖`, assert one hit.
- **Lesson** (fixed and verified 2026-10-31): a reducer must be tested on the
  real reporter output, because the fixture's vocabulary is not the reporter's.
  Re-run on the green suite: `DIAG 0 fail ... 955 lines -> 0 kept`, exit 0;
  929 tests pass, gate 13/13. See E-16 for the residual heuristic.

## E-16 — Console noise from a passing test survived the pass-line filter

- **What happened**: after excluding `✔` lines, the real suite still produced
  one false hit: `[rpc] notification handler error: bad`, printed by a passing
  negative test between two `✔` lines.
- **Signal**: second real-suite diag run after the E-15 fix.
- **Cause**: pass-line exclusion is line-local; a log line emitted by a passing
  test sits between two pass markers and looks like a standalone error.
- **Check now**: `scanLines` drops a non-marker hit only when it is immediately
  between two pass lines. Explicit markers (`✖`, `✗`, `×`, `not ok`, `FAIL`)
  are never dropped, so a real failing test and its stack survive. Tests:
  "ignores console noise between pass lines" and "keeps a ✖ line between pass
  lines".
- **Limitation**: Node emits the actionable `test at file:line` in the trailing
  "failing tests" section, often more than five lines below the inline `✖`;
  `first` then falls back to `line N`, which still points at the failure
  message but not the file. The raw tee file remains the source of truth.
- **Lesson**: context-aware suppression is safe only when it cannot override an
  explicit failure marker; prove both directions in the same test file.

## E-17 — MCP server cannot start without its packages

- **What happened**: `node mcp/src/index.js` exits with
  `ERR_MODULE_NOT_FOUND: @modelcontextprotocol/sdk`. The worktree has no MCP
  dependencies installed, and `npm install` is denied for every lane.
- **Signal**: startup probe, 2026-10-31.
- **Cause**: dependencies are not vendored; the install is an integrator
  action, not something a feature lane may perform.
- **Check now**: `docs/MCP-CONNECT.md` has the preflight and the exact
  `npm --prefix mcp install` step plus the `opencode.json` registration block.
  `wave4-eval --live` verifies the bridge, but it does not claim the MCP server
  runs.
- **Lesson**: "connectable over MCP" is proven by a handshake from a real
  client, not by the source existing. Until the install happens, the status is
  BLOCKED, not done.
- **Resolved 2026-10-31**: `npm install` was opened narrowly for program lanes
  (see E-19), `npm --prefix mcp install` added 96 packages, and a real stdio
  handshake returned 5 grouped tools (`chrome_tab`, `chrome_page`,
  `chrome_act`, `chrome_cdp`, `chrome_capabilities`). The 96 internal tools are
  actions inside `chrome_act`, not separate MCP tools — report the grouped
  surface, not 96, when describing MCP.

## E-18 — A live eval went red from another lane's in-flight edit

- **What happened**: during the wave4 tooling follow-up, `wave4-eval --offline`
  reported `934 pass, 1 fail` on `test/unit/human-device.test.mjs` (D41
  deadline test). The file was being edited concurrently by wave4-device at
  that moment; the owning lane had not finished.
- **Signal**: the failing test belonged to a different lane; the tooling lane
  had changed no device file. After the device edit settled, the file returned
  41 pass / 0 fail and the suite returned 935 pass / 0 fail.
- **Cause**: two lanes share one worktree; a test runner observes whatever text
  is on disk, including half-written files.
- **Check now**: compare file mtimes with the failing run, attribute the test
  to its owner from `test_ownership`, and re-run after that lane is idle. The
  orchestrator re-runs the suite once both lanes are quiescent.
- **Lesson**: a red test is not automatically the last editor's fault. One
  runner per worktree, or a clean snapshot per lane, before reading a failure
  as a regression.

## E-19 — A blanket npm deny blocked the documented MCP install

- **What happened**: `docs/MCP-CONNECT.md` told the reader to run
  `npm --prefix mcp install`, while `commands.global_deny` blocked every
  `npm install`. The documented path could not be executed by any lane.
- **Signal**: `node scripts/program-guard.mjs --lane wave4-device --check-command "npm --prefix mcp install"`
  returned `E_CMD_NOT_ALLOWED`; `node mcp/src/index.js` failed with
  `ERR_MODULE_NOT_FOUND`.
- **Cause**: the deny matched the package-manager name (`npm install`) instead
  of the capability that is actually dangerous (global installs, publishing,
  arbitrary package execution via npx).
- **Check now**: `commands.global_deny` blocks only `publish|version|unpublish`
  and `npx`; `commands.default_allow` allows
  `npm (--prefix <path> )?(install|ci|i)` but a negative lookahead still
  rejects `-g`/`--global`. Guard self-test covers allow, `-g`, publish, `npm
  test` and `npx`. Path denies are unchanged: installing cannot make
  `node_modules/**` commit-able.
- **Lesson**: deny by capability, not by command family. A deny that blocks the
  documented setup step is a bug in the deny.

## E-20 — Tilt emulation produced no page event on the worktree build

- **What happened**: on the worktree build (Chrome 156, `https://example.com`),
  `device sensor.tilt` returned
  `E_UNSUPPORTED: Khong quan sat duoc deviceorientation tren page`. It tried
  `Emulation.setSensorOverrideEnabled` for absolute/relative orientation and
  `Page.setDeviceOrientationOverride`; neither produced a page event.
- **Signal**: live bridge call, evidence
  `docs/human/reports/wave4-observed-build.json` (row `sensor.tilt`, BLOCKED).
- **Cause**: host/page did not deliver `deviceorientation`; the tool correctly
  refused to fake one. The matrix still claims
  `orientation_tilt_shake` as `emulated`, so the claim is host-qualified at
  best.
- **Check now**: the live report records BLOCKED, not PASS. The matrix needs an
  explicit host-gap row like `battery_state`, or a manual check on a build/page
  where the event is observed.
- **Lesson**: an emulation claim is only as strong as the page event read back
  on that host. A green unit fixture with a fake sensor is not evidence.

## E-21 — A loaded config can still be ignored because of its shape

- **What happened**: `opencode.json` used the documented `mcp.<name>` shape with
  `enabled:true`. `opencode mcp list` printed "No MCP servers configured" even
  though `opencode debug config` showed the file among the loaded documents.
- **Signal**: `opencode debug config` listed the project document with `mcp`
  but no `servers` key; the global config uses `mcp.servers.<name>` and
  `disabled`, not `enabled`.
- **Cause**: the CLI's schema for v2.2.4 nests servers under `mcp.servers` and
  uses `disabled:false`. Unknown keys are ignored, so the file looked valid.
- **Check now**: the project config uses `mcp.servers.opencode-chrome`, and
  `opencode mcp list` reports `✓ opencode-chrome connected`.
- **Lesson**: "file loaded" is not "config applied". Validate with the tool's
  own listing command and inspect the merged config, not just the file.

## E-22 — A result file was named after the claim, not the result

- **What happened**: `bench/captcha-eval-gemini-3of3.json` is named "3of3", but
  its own summary is `{"targets":3,"passed":2,"failed":1,"pass":false}`. The
  login target failed with `E_TILE_SOLVER` and a vision `fetch failed`.
- **Signal**: the summary and the per-target statuses, not the filename.
- **Cause**: the name recorded the intended outcome; a reader who trusts names
  or reports would claim 3/3 and stop.
- **Check now**: the eval asserts `passed === targets` and `pass === true`; the
  plan uses the summary as the source of truth; no filename may carry a result
  claim.
- **Lesson**: names, commit messages and prose are hypotheses. Open the
  evidence, read the summary, and recompute the headline.

## E-23 — A browser-level CDP method was unavailable to the tab debugger

- **What happened**: `device sensor.tilt` could not observe the requested
  orientation. Through the extension's tab-level `chrome.debugger`,
  `Page.setDeviceOrientationOverride` returns
  `-32601 'DeviceOrientation.setDeviceOrientationOverride' wasn't found`, and
  the legacy `DeviceOrientation.*` call returns the same. Browser-level CDP on
  port 9333 executes the same Page command and the page receives a trusted
  event (beta 28 / gamma 6) in ~24-80 ms.
- **Signal**: `cdp_raw` on the live build vs a direct browser WebSocket;
  evidence `docs/human/reports/wave4-observed-build.json` row `sensor.tilt`
  (BLOCKED).
- **Cause**: the tab debugger transport does not expose the orientation
  override domain on Chrome 156. This is a transport gap, not a CPU/sensor gap.
- **Check now**: tilt fails closed with
  `missing:["cdp_orientation_override_unavailable"]`; no synthetic DOM event;
  the `Emulation` fallback emitted null/incorrect values and must not be
  counted as observation.
- **Lesson**: verify which CDP transport exposes a method. A success on the
  browser endpoint is not evidence that the extension's tab session can call it.

## E-24 — A lane edited a test it did not own

- **What happened**: the wave4-device lane changed
  `test/unit/human-pointer.test.mjs` (final diff 11+/8-) outside its allowlist,
  twice. `setupSensor` gained `pageReject`; P1.28 now asserts the page path and
  zero sensor-enable calls; P1.31 asserts the `-32601` host gap with
  `missing:["cdp_orientation_override_unavailable"]`. The old fixtures encoded
  the removed sensor fallback.
- **Signal**: `git diff` from the lane report; 940 tests pass, but the file is
  owned by another lane.
- **Cause**: a behavior change made a foreign test stale; the lane fixed it
  instead of handing off.
- **Check now**: recorded here and in the lane report; the human-pointer owner
  must ratify. No assertion was weakened, but the lane rule stays: edit only
  the allowlist, hand off the rest.
- **Lesson**: a stale test is not permission. Out-of-lane edits need an
  explicit handoff, even when the edit looks obviously right.

## E-25 — `reload_self` unloads a CDP-loaded unpacked extension

- **What happened**: after `chrome.runtime.reload()` on an extension loaded via
  CDP `Extensions.loadUnpacked`, the extension disappeared from the targets and
  did not re-register with the bridge. Loading the same path again returned the
  id, but it still did not register.
- **Signal**: `Target.getTargets` had no `chrome-extension://` targets; the
  bridge stayed at three browsers.
- **Cause**: the unsafe-debugging load lifecycle does not survive a
  runtime reload like a normal unpacked install.
- **Check now**: for verification, close the throwaway browser, start a fresh
  profile, load the extension, and confirm the bridge count and label before
  testing. For the user's normal Chrome, use the extensions page Reload.
- **Lesson**: "reload" has different semantics per transport. Verify
  reconnection, not just the reload response.

## E-26 — Live evidence ran against a stale service worker

- **What happened**: the first live sensor test after the device fix still
  failed, because the extension had been loaded into the throwaway browser
  before the fix was written. The unit tests were green, but the live service
  worker was the old code (array payload, sensor override first).
- **Signal**: the live failure matched the old code path; a fresh browser load
  of the same files changed the observed behavior.
- **Cause**: editing unpacked extension files does not hot-reload the running
  service worker.
- **Check now**: after every code change, relaunch/load (or use the extensions
  page Reload) and verify a behavior that only the new code has before
  recording live evidence.
- **Lesson**: "tests green" is not "loaded build updated". Reload first, then
  test.

## E-27 — Unparenthesized `??` and `||` in fallback chains failed gate parse

- **What happened**: `lib/tools-actions.js` mixed `||` and `??` without
  parentheses (`m.error || (m.code === -32601 ? ... : null) ?? ...`), causing
  `node scripts/gate.mjs` step `parse` (`node --check`) to fail with
  `SyntaxError: Unexpected token '??'`.
- **Signal**: `node --check lib/tools-actions.js` and `gate.mjs` step `parse`
  (fixed in `9975534`).
- **Cause**: JavaScript forbids mixing `??` directly with `&&` or `||` without
  explicit parentheses, and a hotfix was handed off before running `node --check`.
- **Check now**: `node scripts/gate.mjs` and `node scripts/wave4-doctor.mjs --offline`
  both enforce syntax checks across all modules before any commit or live probe.
- **Lesson**: never mix `??` and `||` without parentheses, and never declare a
  lane edit ready before running `node --check` / `gate.mjs`.

## E-28 — Repeated `mouse.hover_preview` at a parked cursor coordinate produced zero `pointerover`

- **What happened**: `device mouse.hover_preview` dispatched three `mouseMoved`
  steps starting at `(x0, y0)`. When the page's virtual cursor was already
  parked on the target element at `(200, 200)` from an earlier pointer/mouse
  action, a second `hover_preview` at `(200, 200)` stayed inside the same
  element and Chromium never fired a new `pointerover`, failing with
  `E_ASSERTION_FAILED: hover_preview khong tao pointerover/pointermove tren page`.
- **Signal**: live probe second consecutive `hover_preview` at `(200, 200)`;
  unit test `D47` in `test/unit/human-device.test.mjs`.
- **Cause**: `pointerover` is a boundary-transition event; moving within an
  element where the cursor is already parked only emits `pointermove`.
- **Check now**: `buildMousePlan` in `lib/human/mouse.mjs` steps to an outside
  pre-entry point (`(1, 1)` when `x0 > 4 || y0 > 4`, else `(x0 + 48, y0 + 48)`)
  before moving onto `(x0, y0) -> (x1, y1) -> (x1 + 1, y1)`. Verified by unit
  test `D47` and live row `mouse.hover_preview_parked_repeat` in
  `scripts/wave4-chrome.mjs`.
- **Lesson**: boundary events (`pointerover`, `pointerenter`) depend on prior
  cursor state, not just target coordinates. Test back-to-back calls at the same
  coordinate.

## Template

```text
## E-nn — <one line>
- What happened:
- Signal:
- Cause:
- Check now:
- Lesson:
```
