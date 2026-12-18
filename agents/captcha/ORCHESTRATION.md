# Captcha Orchestration Plan

Status: active. Owner: orchestrator. Product code is written only by the
subagents below; the orchestrator writes enforcement/eval tooling and prompts.

## 1. Objective

Make the 3-target captcha E2E reproducible by a small agent team where every
prohibition is enforced by code, every result is evidenced per step, and a
subagent cannot burn tokens reading 900-line logs or editing files it does not
own.

Targets (public demo pages only):
1. `recaptcha-v2` — https://2captcha.com/vi/demo/recaptcha-v2
2. `xcaptcha-demo` — https://xcaptcha.com/app/demo
3. `login-google-xcaptcha` — https://2captcha.com/vi/auth/login

## 2. Roster (created only because the work needs a writer and a verifier)

| Agent | Mode | Lane | May write | Must not touch |
|---|---|---|---|---|
| `captcha-harness-engineer` | subagent | `captcha-platform` | `test/live/captcha-demo-e2e.mjs`, `agents/captcha/**`, `scripts/captcha-*.mjs`, `skills/captcha-*/**` | `lib/**`, `mcp/**`, `package.json`, `manifest.json`, `agents/registry.json`, `agents/captcha/lanes.json`, `.github/**` |
| `captcha-runtime-engineer` | subagent | `captcha-runtime` | `lib/captcha/**`, `lib/tools-actions.js`, the two captcha unit tests | `lib/tools.js`, `lib/os-matrix.mjs`, `test/live/**`, `scripts/**`, `agents/**`, `docs/**` |
| `captcha-eval-verifier` | subagent | `captcha-platform` | nothing (read-only) | every file |

Two runtimes, same roster and same lane:

| Runtime | Files | Model | Effort |
|---|---|---|---|
| Qoder | `.qoder/agents/<id>.md` | `DeepSeek-Flash` | `effort: max` |
| OpenCode | `.opencode/agents/<id>.md` | `opencode/deepseek-v4.1-flash-free` | `variant: max`, `reasoningEffort: max` |

The OpenCode paid route reported `Insufficient account funds` (E-008); the free
variant supports max effort. Do not silently switch models: record any change in
`docs/captcha/AGENT-ERRORS.md`. `qodercli agents list` must show both Qoder
agents on `DeepSeek-Flash`.

## 3. Prompt contract (enforced before an edit is allowed)

1. Plan before code: write `agents/captcha/PLAN-LATEST.md` with `## Plan`,
   `## Files`, `## Test`, `## Evidence`.
2. Research before code: append >= 3 independent sources to
   `agents/captcha/RESEARCH-LOG.md`, each with a URL and one line on what was
   reused. Required mix: (a) a similar project on GitHub, (b) an X/Twitter
   thread, (c) a programming reference (MDN, Chrome DevTools protocol, Stack
   Overflow). Sources newer than 14 days are not accepted for X.
3. No full-log reads: use `scripts/captcha-diag.mjs`; never `cat`/`grep` a
   whole run log into context.
4. One concern per commit; run the guard before `git commit`.
5. Handoff format: Task / Did / Evidence / Remaining risk / Next.

`scripts/preflight.mjs` verifies 1-2 mechanically; the OpenCode plugin and the
Qoder hook call it before any write to a product file.

## 4. Enforcement map (prompt text is advisory; these are the gates)

| Layer | File | Blocks |
|---|---|---|
| Lane policy | `agents/captcha/lanes.json` | path ownership, test ownership, file/line limits, secret-shaped lines |
| Shared decision | `scripts/lane-guard-core.mjs` | one function used by both runtime adapters |
| Staged guard | `scripts/agent-policy.mjs` | the commit itself (git hook) |
| Command guard | `scripts/agent-run.mjs` | `npm test`, push main/force, reset --hard, clean -f, merge/rebase, install, `--no-verify`; lane allowlist |
| Runtime plugin | `.opencode/plugins/captcha-lane-guard.js` | every tool call in an OpenCode session; agent cached from `chat.message` |
| Qoder hook | `.qoder/settings.json` + `.qoder/hooks/lane-guard.mjs` | PreToolUse exit 2; lane from payload `agent_type` (Task-spawned subagents) or `--agent`, else `AGENT_LANE`; absolute paths normalized |
| Preflight | `scripts/preflight.mjs` | edit without plan + 3-source research log |
| Git hooks | `.githooks/pre-commit`, `.githooks/pre-push` | staged violations, direct push to main |

Two tiers in the runtime guards:

1. **Any session** — destructive/release commands, secret-shaped content, and
   product paths (`lib/**`, `mcp/**`, the live harness, captcha scripts) are
   refused. This is what stops the orchestrator from coding. An explicit
   `AGENT_LANE=integrator` is the only override.
2. **Captcha agents** — full lane rules, global denylist, test ownership,
   command allowlist, plan/research preflight. `captcha-eval-verifier` is
   additionally read-only: every file tool returns `E_AGENT_READ_ONLY`.

## 5. Tools (added where a repeated workflow existed)

| Command | Purpose | Output |
|---|---|---|
| `node scripts/preflight.mjs --file <path>` | plan + research gate for a product file | one line per missing item |
| `node scripts/lane-guard-core.mjs --self-test` | proves the shared runtime decision | 15 checks |
| `node scripts/evidence-audit.mjs --evidence <json> --log <log> --browser <id>` | per-target/step table, masked tokens, timing/retry/browser anomalies | compact table or `--json` |
| `node scripts/context-pack.mjs --lane <id> --task <text>` | only files the lane may read, byte-capped | manifest + refused list |
| `node scripts/browser-smoke.mjs --browser <id>` | real Chrome over the bridge: open scratch tab, write, assert, close | JSON with timings |
| `node scripts/captcha-diag.mjs --log <log>` | 900-line log -> failure lines only | `L<n>: ...` |
| `node scripts/captcha-eval.mjs --dry-run` | plan shape | pass/fail |
| `node scripts/captcha-eval.mjs` | strict 3/3 evidence | pass/fail |

## 6. Eval model

Evidence schema is `captcha-eval/1` with one record per target and per step:
`{target, step, status, startedAt, durationMs, attempt, evidence, error}`. A
target passes only when every step passes on an observed signal. Handoff,
skipped steps, unmasked tokens, missing/negative durations, backwards
`startedAt`, > 2 attempts, and an unpinned browser are FAIL for
`evidence-audit` even if the target says pass. Tokens are stored as presence,
length and a 4-char mask only.

Acceptance matrix:

| Check | Command | Green |
|---|---|---|
| Guard self-test | `node scripts/agent-policy.mjs --self-test` | exit 0 |
| Command self-test | `node scripts/agent-run.mjs --self-test` | exit 0 |
| Diag self-test | `node scripts/captcha-diag.mjs --self-test` | 900 -> 2 lines |
| Orchestration tests | `node --test test/unit/captcha-orchestration.test.mjs` | pass |
| Workspace tests | `node --test "test/**/*.test.mjs"` | pass |
| Gate | `node scripts/gate.mjs` | 13/13 |
| Browser smoke | `node scripts/browser-smoke.mjs --browser $OPENCODE_CHROME_BROWSER` | `ok:true` |
| Live target 3 x2 | `node test/live/captcha-demo-e2e.mjs --target xcaptcha-demo --strict` | 2x pass |
| Live 3/3 x2 | `node scripts/captcha-eval.mjs` | 2x 3/3 |
| Audit | `node scripts/evidence-audit.mjs` | no flags |

## 7. Token budget

- Read files from `context-pack` only; cap 24 KB per turn unless the file is
  the task target.
- Diagnostics: default `--max 20`, `--context 0`.
- Evidence: audit JSON first; open the raw log only for a flagged line.
- Handoff <= 15 lines.

## 8. Sequencing

1. Plan + research (this file, `PLAN-LATEST.md`, `RESEARCH-LOG.md`).
2. Tooling: lane core export -> preflight -> audit -> context-pack -> smoke.
3. Enforcement: OpenCode plugin, Qoder hook.
4. Agents: generator entries + registry + lane allow lists.
5. Skill + tests + error log.
6. Offline checks, then live smoke, then target-3 x2 and 3/3 x2.
