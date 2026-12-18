# Captcha Agent Error Registry

Every agent must append a new entry when it hits a non-obvious failure. Keep it
short: symptom, root cause, fix, evidence, prevention. Do not attack the page or
repeat a paid call without a new hypothesis.

## E-001 - xcaptcha app renders an empty accessibility tree

- Symptom: `snapshot` returned `0 node`; `read_text` returned no text.
- Root cause: SPA had not finished hydrating; inspection happened too early.
- Fix: wait for network idle, then `read_text`/`snapshot`.
- Evidence: `https://xcaptcha.com/app/demo`, first snapshot #26 was empty;
  snapshot #27 after wait worked.
- Prevention: for unknown SPAs, `wait_for networkIdle:true` before DOM claims.

## E-002 - cross-origin xCaptcha frame has no `contentDocument`

- Symptom: `#_2cFrame2.contentDocument` is `null` on the xcaptcha.com demo.
- Root cause: frame URL is `https://api.xcaptcha.com/captcha/...`, an OOPIF.
  The 2captcha login deployment proxies the same widget same-origin, so the old
  `contentDocument` path works there but not on the vendor demo.
- Fix: resolve the frame by `Page.getFrameTree`, create an isolated world or use
  a frame-scoped execution context, then click cells/confirm inside that frame.
- Evidence: frame tree showed `securityOrigin: https://api.xcaptcha.com` and
  `contentDocument` inaccessible; DOM in the isolated world exposed `.cell` and
  `button.primary`.
- Prevention: never infer frame accessibility from an id or a single deployment.

## E-003 - `settle:true` on an SPA can fail after the action

- Symptom: `E_TIMEOUT: Trang chua settle sau 3000ms (inflight=10)` after
  selecting a challenge type, although the click took effect.
- Root cause: the page keeps background requests in flight; settle waits for a
  quiet window that never arrives.
- Fix: omit `settle` for this page; assert the specific UI state instead.
- Evidence: xCaptcha challenge type switched to v2 while the tool reported timeout.
- Prevention: use `wait_for`/`assert` on a concrete selector, not generic settle.

## E-004 - coordinate click on an OOPIF times out

- Symptom: `chrome_act` click at the widget's viewport coordinate timed out and
  the checkbox stayed unchecked.
- Root cause: the widget lives in an OOPIF; browser-level hit testing/coordinate
  dispatch is unreliable there.
- Fix: use a frame-scoped DOM click or an isolated world; keep CDP input for
  same-origin widgets where hit testing is proven.
- Evidence: 2captcha reCAPTCHA anchor accepted a frame ref click; xcaptcha
  coordinate click did not.
- Prevention: capture the frame tree first; choose frame-DOM vs input explicitly.

## E-005 - an invisible xCaptcha iframe intercepts the login buttons

- Symptom: `E_NOT_INTERACTIVE: Element khong actionable: occluded` on
  `Đăng nhập bằng Google`; `elementFromPoint` returned an IFRAME.
- Root cause: the xCaptcha widget iframe covers the login button even before it
  is visually obvious; a synthetic DOM `.click()` may fire the handler but the
  trusted-pointer path is blocked.
- Fix: detect the xCaptcha frame, solve or dismiss it first; then click Google
  with a trusted pointer. Do not blindly force a DOM click.
- Evidence: 2captcha login, Google button rect (729,504,400x50), top element was
  the xCaptcha iframe; the challenge eventually rendered.
- Prevention: check `elementFromPoint` before claiming a button is actionable.

## E-006 - MCP schema drift hides `xcaptcha` and `challenge_shot`

- Symptom: the connector rejects `challengeType:"challenge_shot"` and does not
  list `xcaptcha`, although `mcp/src/index.js` and the extension support them.
- Root cause: the running MCP schema is older than the extension/build source.
- Fix: rebuild/restart the MCP server or align the zod enum; verify with
  `chrome_capabilities` and a real call.
- Evidence: tool error listed an enum ending at `inspect_params`; repo source
  line 865 includes `xcaptcha`, `challenge_shot`, `challenge_answer`.
- Prevention: eval must assert the tool surface, not just extension version.

## E-007 - screenshot redaction hides sensitive fields

- Symptom: screenshots on the login page report `[redacted]` for a sensitive
  element.
- Root cause: the extension's screenshot sanitizer intentionally hides fields.
- Fix: assert token presence via DOM/evaluate or storage, not screenshot text.
- Prevention: never put secrets in evidence; use masked values.

## E-008 - paid OpenCode route reported insufficient funds

- Symptom: the first DeepSeek V4.1 Flash agent errored with
  `Upstream request failed: Insufficient account funds`.
- Root cause: the paid `opencode/deepseek-v4.1-flash` route had no balance.
- Fix: switch agents to `opencode/deepseek-v4.1-flash-free`; keep the same
  model family and report the switch. No paid call was retried.
- Prevention: probe model availability with a tiny plan-mode task before
  launching a batch; keep the paid route as an explicit escalation.

## E-009 - guard blocked its own oversized commit

- Symptom: `agent-policy` rejected a 327-line, 3-file commit with
  `E_MAX_LINES`.
- Root cause: the guard limits are intentionally smaller than one development
  task; the agent batched two concerns.
- Fix: split into a diag commit and a command-wrapper commit.
- Prevention: commit per concern; run `node scripts/agent-policy.mjs --staged`
  before `git commit`, not after a failure.

## E-010 - pacing the model after the screenshot instead of before

- Symptom: Gemini answered a challenge whose panel had already rotated; the
  next click failed and the retry looked like a solver error.
- Root cause: `challenge_shot` ran, then the harness waited for the rate limit.
  The token belonged to a challenge that no longer existed.
- Fix: pace before `challenge_shot`; take a fresh shot after the wait; re-ask
  only when `challengeId` changed.
- Prevention: treat the screenshot and the answer as one atomic step.

## E-011 - silent OCR fallback while a Gemini key exists

- Symptom: two different answers for the same image in one run; evidence could
  not say which backend produced the accepted token.
- Root cause: the harness fell back to OCR when the vision call was slow.
- Fix: no fallback while a key is configured; surface `E_GEMINI` instead.
- Prevention: record the backend in evidence and fail closed on ambiguity.

## E-012 - mojibake shipped in the live harness

- Symptom: three Vietnamese strings rendered as `?` / broken characters after a
  copy from a Windows console.
- Root cause: file written with the wrong encoding somewhere in the chain.
- Fix: rewrite the three lines as UTF-8; verify with a targeted `grep`.
- Prevention: after any console-heavy edit, grep for `\uFFFD` and read the file
  back as UTF-8 before running.

## E-013 - missing checkbox raised E_REF_NOT_FOUND instead of using the grid

- Symptom: target 1 failed at the checkbox step although the image grid was
  present and solvable.
- Root cause: the harness assumed every reCAPTCHA v2 render exposes the
  checkbox ref.
- Fix: when the checkbox ref is absent, continue to the grid path; record which
  path was used.
- Prevention: each target declares a primary and a fallback path in the plan.

## E-014 - porting the dirty primary-tree e2e regressed PR #75

- Symptom: reviewing the port showed missing retry, browser pin and pacing
  changes.
- Root cause: the dirty copy predates the merged integration work.
- Fix: keep the worktree file and cherry-pick only the intended behavior.
- Prevention: never copy a whole harness between trees; diff and port one
  behavior at a time.

## E-015 - reloading the extension dropped 23 human tools

- Symptom: the running Chrome exposed 96 tools; a reload left 73.
- Root cause: the loaded unpacked build differs from the installed release the
  human-interaction wave depends on.
- Fix: do not reload; pin the browser id and work with the running build.
- Prevention: check the tool count before and after any extension action, and
  never restart the MCP server mid-run.

## E-016 - a 900-line diagnostic with one error line

- Symptom: the agent read the whole log to find a single `E_TIMEOUT`.
- Root cause: no filter; the log mixes browser noise with failures.
- Fix: `node scripts/captcha-diag.mjs --log <path>` prints only failure lines
  and a summary.
- Prevention: read diagnostics through the filter; paste only the matched line
  into the handoff.

## E-017 - regenerating agents deleted eight registry entries

- Symptom: `gen-agents.mjs` rewrote `agents/registry.json` from 62 to 56
  entries; the file-count gate then disagreed with the registry.
- Root cause: the generator knows 54 agents, but the committed registry also
  carries agents added by other waves. The generator overwrote instead of
  merging.
- Fix: read the existing registry, replace entries the generator owns, keep the
  rest, then append new agents. Restored the eight lost entries from HEAD.
- Prevention: generated files that are also edited by other waves must merge by
  id; test the total count after regeneration.

## E-018 - absolute paths bypassed lane matching

- Symptom: the first guard version compared `D:\...\lib\tools.js` against
  repo-relative globs, so a Windows absolute path slipped past the product
  rule.
- Root cause: OpenCode sends relative paths, Qoder may send absolute paths.
- Fix: `toRepoPath()` strips the worktree root before matching; the hook test
  now covers an absolute path.
- Prevention: every path-based guard must normalize drive letters and
  separators, and have a test for both path shapes.

## E-019 - evaluate result read from the wrong field

- Symptom: `browser-smoke.mjs` wrote the scratch DOM, then reported
  `E_ASSERT: expected ok, got null`; after the first fix it reported
  `E_SMOKE_WRITE: write returned null`.
- Root cause: two separate mistakes. `document.body.replaceChildren()` throws on
  `about:blank` because there is no body, and the bridge returns
  `{ text, data: { value } }`, not `data.result`.
- Fix: write into `document.body || document.documentElement`, and read
  `data.value` first with `data.result` as a fallback.
- Prevention: assert the write's own return value before reading the DOM back;
  when a tool returns `null`, dump the raw response shape once instead of
  changing the assertion.

## E-020 - Qoder hook could not see which subagent was running

- Symptom: a real `captcha-harness-engineer` subagent tried to write `lib/x.js`
  and the hook blocked it with `E_ORCHESTRATOR_NO_CODE`, the message meant for
  the orchestrator. The lane was never bound.
- Root cause: the Qoder PreToolUse payload has no `agent` field. Hooks declared
  in an agent's own frontmatter did not run either (the hook process started
  with an empty argv). Only a Task-spawned subagent carries identity, in
  `agent_type`.
- Fix: read `agent_type` first, then the `--agent` flag, then `AGENT_LANE`.
  Verified in a real run: the same write now returns `E_PATH_FORBIDDEN` and no
  file is created. `agent_id` has the shape `a<agent_type>-<hash>`.
- Prevention: never assume an agent field exists in a hook payload. Dump the
  raw stdin once (`LANE_GUARD_DEBUG=<path>`) and design against what the
  runtime actually sends. A top-level session has no identity and must fail
  closed to the universal rules.

## E-021 - 2captcha login xCaptcha never opens, so the harness sees zero cells

- Symptom: `login-google-xcaptcha` failed `gate` with `E_NO_GATE`; after the
  gate was made deferable it failed `solve-gate` with `E_NO_XCAPTCHA_CELLS`
  for 20 attempts over 35s, `cells:0`, `challengeRect:null`.
- Evidence (`D:/backup/t3-run6.json`): the anchor frame resolved to
  `https://2captcha.com` and its `#checkbox` failed the visibility test with
  `checkbox_not_visible`; the challenge frame resolved with an opaque origin
  (`frameOrigin:"null"`) and no readable grid.
- Root cause: this page does not show a visible anchor checkbox, so
  `openXCaptchaPanel` cannot open the panel; the challenge iframe exists but is
  not laid out, so `probeXCaptchaFrameGrid` returns null. This is inside
  `lib/captcha/challenge.mjs`, not the harness.
- Fix: owned by the `captcha-runtime` lane (`captcha-runtime-engineer`); the
  harness records the frame facts in `evidence.detail` and must not fake a
  pass.
- Prevention: a widget that is present but not detected is a runtime bug, not a
  timing bug. Widen waits only after a screenshot shows the widget; otherwise
  hand the `detail` to the runtime owner.
