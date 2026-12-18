# WAVE-4 orchestration contract

Date: 2026-10-31. Branch: `integration/wave-4`. Base: v2.41.0, 96 tools,
912 tests, gate 13/13, device registry 87 items / 37 supported.

This file is the contract the orchestrator writes. It is not advice: every rule
here has a backend check in `program/lanes.json` + `scripts/*` + `.githooks/*`.
Prompt text alone is never treated as enforcement.

## 1. Hard rules

| # | Rule | Enforced by |
|---|---|---|
| R1 | Never edit `lib/captcha/**`, captcha keys, captcha docs | `program/lanes.json:global_deny`, `scripts/program-guard.mjs` |
| R2 | Never touch `D:\Tools\opencode-chrome-extension` | `commands.global_deny` + lane allowlist |
| R3 | No `git merge`/`rebase`/`push main`/`--force`/`--no-verify` | `commands.global_deny` |
| R4 | PASS only with a page- or OS-observed event; `N/A` is never PASS | `scripts/wave4-eval.mjs` step `evidence` |
| R5 | No native/OS surface may report `support:true` | eval step `os_honesty`, `test/unit/device-registry.test.mjs` |
| R6 | No synthetic DOM event in place of OS input | `test/unit/human-device.test.mjs` D13, eval step `no_synthetic` |
| R7 | A lane may only write inside its allowlist | `scripts/program-guard.mjs --staged` |
| R8 | Long logs must be reduced to failing lines | `scripts/diag.mjs`, skill step 4 |
| R9 | Three repeats of the same procedure become a tool | skill `wave4-orchestration` step 6 |
| R10 | Every tool ships `--self-test`; every skill has a hook | `scripts/wave4-doctor.mjs` |
| R11 | `npm install`/`npm ci` are allowed for program lanes; no `-g`, no `npm publish`, no `npx` | `commands.default_allow` + `commands.global_deny` |

## 2. Lanes

Source of truth for paths: `program/lanes.json`. Source of truth for prompts:
`agents/wave4/prompts/<lane>.md`.

| Lane | Writes | Never writes | Status |
|---|---|---|---|
| `wave4-research` | `docs/human/RESEARCH*.md`, `docs/human/SOURCES.md`, `docs/human/reports/wave4-research.md` | every code path | ready |
| `wave4-tooling` | `scripts/wave4-*.mjs`, `scripts/diag.mjs`, `test/unit/wave4-*.test.mjs`, `test/unit/diag.test.mjs`, `.githooks/**`, `program/lanes.json`, `agents/wave4/**`, `skills/wave4-orchestration/**` | `lib/**`, `mcp/**`, `lib/captcha/**` | ready |
| `wave4-device` | `lib/tools/device.js`, `lib/device-registry.mjs`, `lib/human/*.mjs`, `test/unit/human-device.test.mjs`, `docs/human/reports/wave4-device.md` | `lib/tools.js`, `mcp/**`, `lib/captcha/**`, `package.json` | next |
| `wave4-mcp` | `mcp/src/index.js`, `lib/protocol.js`, `lib/capabilities.js`, `test/unit/mcp-human-tools.test.mjs`, `docs/MCP-*.md` | `lib/tools/**`, `lib/captcha/**` | next |
| `wave4-verify` | `docs/human/reports/wave4-browser-verify.md`, `docs/human/WAVE-4-EVAL.json` | every code path | ready |

A lane that needs a shared file stops and hands off. Shared files stay with the
integrator: `README.md`, `docs/public-api.json`, `docs/PERF-BUDGET.md`,
`scripts/gate.mjs`, `manifest.json`, `package.json`.

## 3. Evidence contract (R4, R5, R6)

Every eval or report row is one of:

```json
{ "id": "sensor.magnetometer", "tier": "T1", "status": "PASS",
  "observed": { "via": "cdp+page", "signal": "sensor.reading", "value": 42.1 },
  "source": "test/unit/human-device.test.mjs#D30" }
```

- `PASS` requires `observed.signal` naming a real page or OS event that was
  read back after the action. A command exit code is not an observed event.
- `N/A` means the surface does not exist in the host (e.g. no stylus hardware).
  `N/A` never counts toward the pass count and never becomes `PASS`.
- `FAIL` must carry the assertion text and one line of context.
- `BLOCKED` must name the missing capability and the recommendation.
- A tier-3 (native/OS) row may never be `PASS`. It is `BLOCKED` with
  `E_UNSUPPORTED`, `scope:"os"`, `missing[]`, and no dispatched event.

## 4. Research protocol (before plan, before code)

Each lane starts with `wave4-research` or an equivalent search step:

1. At least **3 independent sources** from at least **2 domains**, and one must
   be practitioner content (X/Twitter thread, GitHub issue/discussion, Reddit,
   StackOverflow) and one must be primary documentation (MDN, Chrome DevTools
   Protocol, W3C/WHATWG spec, Chromium source/bug).
2. Record `url`, `date accessed`, `claim`, `applies?` in `docs/human/SOURCES.md`.
3. A claim with one source is an assumption. Mark it `assumption` and do not
   build on it; build on the spec or on a live page observation.
4. Re-check any claim older than 180 days for the CDP surface.

## 5. Plan first

No lane may edit code before its plan block exists in its prompt output:

```text
Goal: <one sentence>
Files: <exact paths from the allowlist>
Steps: 1..n (each step names its test)
Evidence: <what will be observed to prove it>
Risk: <what breaks if wrong; rollback>
Open questions: <only if truly blocking>
```

The orchestrator rejects a plan whose files fall outside the lane allowlist
(`node scripts/wave4-doctor.mjs --lane <id> --plan <file>`).

## 6. Repeated work becomes a tool

Trigger: the same manual sequence appears **three times** across lanes or
turns. Then, before the fourth time:

1. Write `scripts/<name>.mjs` with `--json`, `--self-test`, one-line failure
   output, and exit codes `0 ok / 1 violation / 2 usage`.
2. Register it in the lane policy under `commands.lane_allow` for the lanes
   that need it (and deny it for the rest).
3. Add `test/unit/<name>.test.mjs` that proves the failure path, not only the
   happy path.
4. Hook it: `.githooks/pre-commit` (fast, offline) or `pre-push` (full).
5. Record it in the skill that owns the procedure.

Existing examples: `scripts/fail-lines.mjs` (log noise), `scripts/diag.mjs`
(run + reduce), `scripts/wave4-doctor.mjs` (contract drift),
`scripts/wave4-eval.mjs` (multi-step evidence).

## 7. Diagnostics

Any command whose output can exceed ~40 lines runs through:

```bash
node scripts/diag.mjs -- node --test "test/**/*.test.mjs"
node scripts/diag.mjs --log gate.log --context 1 --max 20
```

Output contract: `DIAG <n> fail | first: <file>:<line> <message> | <total>
lines -> <kept> kept`. `--json` returns the same as structured data. The raw
log path is always printed so a human can still open it.

## 8. Eval contract

`scripts/wave4-eval.mjs --offline` runs ordered, dependent steps. A later step
runs only if its dependency passed; a skipped dependency is `BLOCKED`, never
`PASS`.

| Step | Proves | Fail means |
|---|---|---|
| `contract` | 96 tools, device 8 sub-actions, registry schema present | MCP and runtime drifted |
| `evidence` | every PASS row in the registry snapshot has an observed signal | a claim is unproven |
| `os_honesty` | no OS-scope row is supported; system actions deny | we faked the OS |
| `no_synthetic` | no DOM event construction in device code | fake input shipped |
| `tests` | unit suite passes | product broken |
| `live` (`--live` only) | extension drives a real Chrome tab | cannot be claimed from here |

`--self-test` must fail an injected `PASS` row without `observed`. A self-test
that passes a broken fixture is itself a bug.

## 9. Errors agents actually made

Recorded in `docs/human/WAVE-4-AGENT-ERRORS.md`, one entry per incident, with
the check that would have caught it and the check that now does. A new entry
is required after any red gate caused by agent behaviour, not by product code.

## 10. Verification by the orchestrator

The orchestrator does not accept a lane's self-report. It re-runs:

```bash
node scripts/diag.mjs -- node --test test/unit/<lane test>
node scripts/wave4-doctor.mjs --offline
node scripts/wave4-eval.mjs --offline
node scripts/gate.mjs
```

and then drives Chrome through the OpenCode Browser Control extension
(`mcp` tool `device` + `snapshot` + `click`) on a scratch page, taking a
screenshot as evidence. Browser evidence is stored in
`docs/human/reports/wave4-browser-verify.md` with the tab URL and an ISO
timestamp. If the extension bridge is not connected, the report says
`BLOCKED` and names the missing bridge; it is never written as `PASS`.
