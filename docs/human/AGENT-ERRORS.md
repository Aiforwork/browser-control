# AGENT-ERRORS — failure registry (human-like interaction only)

Owner: coordinator. Every non-obvious failure lands here with symptom, root
cause, fix, evidence and prevention. Captcha failures are a separate program
and must not be recorded here. Keep each entry to one screen.

Status values: `open` (cause known, fix not merged), `fixed` (fix + test
merged), `mitigated` (guard/hook blocks the recurrence), `native` (not fixable
by an extension; record the observed value).

## Registry

| # | Symptom | Root cause | Fix | Evidence | Prevention | Status |
|---|---|---|---|---|---|---|
| 1 | Typing/scroll pacing stalls under load | MV3 service worker `setTimeout` is throttled when the worker sleeps | pace with page timers (`evaluate` + `performance.now`), measure wall time in the step | `docs/human/reports/`, H3/H4 intervals variance | `E_NO_MOTION`/`E_SIGNAL` on `durationMs`; unit tests with FakeCdp | fixed |
| 2 | Right-click hold hangs the CDP call | Native context menu opens and swallows the release | left-only hold; right button hold time 0; dispatch press/release back-to-back | A2 context menu step | A2 asserts `menu-open` within the step timeout | fixed |
| 3 | Double click produced one click | `clickCount` sent as `clickcount` (camelCase ignored); one press/release pair never fires `dblclick` | send `clickCount` and emit two press/release pairs with a short gap | base `c8e8c81`, `test/unit/human-pointer.test.mjs` | A2 asserts `#word === "dbl-ok"` | fixed |
| 4 | Hover had no effect in a background tab | Chrome does not deliver hover/mouseenter to a non-active tab | activate the fixture tab (`tabs_activate` + `focusWindow: true`) before pointer steps | live baseline | A1 requires `isTrusted === true`; `E_NOT_TRUSTED` | mitigated |
| 5 | Click landed on the wrong row after a hover | Tooltip is in normal flow and shifts the next target | `mouse_out` / settle layout, re-measure the box before clicking | A1 → A2 sequence | A2 exits the tooltip before clicking `#word` | mitigated |
| 6 | "Tool missing" only at live time | Stale MCP schema or stale extension worker; capabilities were assumed | read `capabilities`, assert every action before use; reload the extension build | `E_SCHEMA_DRIFT` step | `ensureTool` in the live runner; `human-eval` requires `mcp.toolCount > 0` (`E_SCHEMA_UNPROVEN`) | mitigated |
| 7 | Step "passed" while the page did nothing | "No exception" treated as success | require `evidence.signal` + `evidence.observed` + `via`; skip/missing step/handoff is a failure | `human-eval --self-test` | `E_NO_SIGNAL`, `E_NO_VIA`, `E_SKIP`, `E_STEP_MISSING`, `E_HANDOFF` | mitigated |
| 8 | Agent edited a file outside its lane, then explained why | Scope was prompt-only | `program-guard.mjs` rejects the staged path and the command | `program-guard --self-test`, `E_PATH_NOT_ALLOWED` | pre-commit runs `--staged` + `--self-test` | mitigated |
| 9 | Two lanes ran under one label to dodge a limit | `--lane` passed while `AGENT_LANE` said another lane | reject the mismatch before any scope check | `E_LANE_MISMATCH` | guard self-test + CLI test | mitigated |
| 10 | Captcha path staged by a human lane | Lane allowlist did not deny `lib/captcha/**` globally | add `lib/captcha/**`, `lib/ai/**` to `global_deny` for every non-integrator lane | `program-guard --self-test` | pre-commit + integrator-only bypass | mitigated |
| 11 | `data:` scratch page rejected by `tabs_open` | Navigation scheme allowlist rejects `data:` (`E_BAD_ARGS: Scheme: data`) | open `about:blank`, inject the probe DOM with `evaluate`, then hover/click | `human-doctor` warm-up (`E_BAD_ARGS: Scheme: data`) | doctor self-test + warm-up must observe `clicked` | fixed |
| 12 | Bridge healthy but extension worker stale | Old worker keeps an old tool list after a reload | assert `capabilities.toolCount` (79) and the core tool names before a live run; `--reload` calls `reload_self` once | `human-doctor` `E_EXTENSION_STALE` | pre-commit runs `human-doctor --offline`; doctor exit 1 blocks a live claim | mitigated |
| 13 | Many relay clients, stale MCP session | Bridge `/health` shows `clients`; no eviction API exists | doctor closes its own socket and reports `clients`; restart the stale MCP client, never kill Chrome | `human-doctor --clean-clients` | doctor always closes in `finally`; hint names the safe action | native |
| 14 | `#botBehavior` always fails | `abs.incolumitas.com` 502/CORS and `newTests.js:247` `frames` undefined | record `BLOCKED` in the matrix and do not retry in this wave | `human-matrix` plan (`incolumitas-behavior`) | `buildPlan` requires exactly one BLOCKED row | mitigated |
| 15 | Matrix claimed PASS with no page marker | Site check passed on "page loaded" only | every text site needs a marker a human can read; native TLS rows are N/A, never PASS | `human-matrix --self-test` | `verdictFor` returns FAIL when no pattern matches | mitigated |
| 16 | Signal audit hides a gap | One aggregate score without naming the missing signal | list every gap id; non-fixable TLS/JA3/IP rows are explicitly N/A | `human-signals --self-test` | `E_SIGNAL_GAP` line names the gaps | mitigated |

## Template

```md
### <short title>

- Symptom: <what the agent/user saw, exact step id or command>
- Root cause: <mechanism, not "flaky">
- Fix: <smallest change that removes the cause>
- Evidence: <file:line, test id, log line, observed page value>
- Prevention: <hook, guard code, or assertion that blocks recurrence>
- Status: open | fixed | mitigated | native
- Owner lane: <human-guard | human-runtime | human-mcp | human-live | integrator>
```

## Rules

- A flake is not closed by rerunning; make the test deterministic or record
  `native` with the observed value.
- An entry without evidence is a guess; do not merge it as `fixed`.
- Never weaken an assertion to move an entry to `fixed`.
