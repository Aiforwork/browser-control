---
name: captcha-orchestration
description: Run the captcha 3-target live eval with enforced file lanes, plan/research preflight, context packing, transparent evidence audit, failure-only diagnostics, and a scratch-tab browser smoke before delegating or handing off.
---

# Captcha orchestration

Repeatable workflow for the captcha harness. The rules are enforced by code
(`scripts/lane-guard-core.mjs` + the OpenCode plugin + the Qoder hook), not by
this text. If a call is refused, the refusal is the answer.

## Roster

| Agent | Role | Writes |
|---|---|---|
| `captcha-harness-engineer` | implements the live harness | lane `captcha-platform` files |
| `captcha-runtime-engineer` | fixes widget detection in the extension | lane `captcha-runtime` files (`lib/captcha/**`) |
| `captcha-eval-verifier` | runs and audits evidence | nothing (read-only) |

| Runtime | Definition | Model | Effort |
|---|---|---|---|
| Qoder | `.qoder/agents/<id>.md` | `DeepSeek-Flash` | `effort: max` |
| OpenCode | `.opencode/agents/<id>.md` | `opencode/deepseek-v4.1-flash-free` | `variant: max` + `reasoningEffort: max` |

Verify the Qoder side with `qodercli agents list`; both agents must show
`DeepSeek-Flash`. The Qoder hook takes the lane from the payload
`agent_type` of a Task-spawned subagent (fallbacks: `--agent`, `AGENT_LANE`),
so a top-level session gets only the universal bans.

## 1. Before any product edit

```bash
node scripts/preflight.mjs --file test/live/captcha-demo-e2e.mjs
```

Preflight requires:

- `agents/captcha/PLAN-LATEST.md` with `## Plan`, `## Files`, `## Test`, `## Evidence`.
- `agents/captcha/RESEARCH-LOG.md` with three distinct URLs: at least one
  GitHub project, one X/Twitter post, one MDN/Chrome/CDP/Stack Overflow
  reference. Similar projects are read for design, not copied.

Update both before changing behavior. The harness agent is refused with
`E_PREFLIGHT` otherwise.

## 2. Load only what the task needs

```bash
node scripts/context-pack.mjs --lane captcha-platform --task "panel pacing" --max-files 12
```

`--include a,b` adds specific paths; `--json` is machine-readable. Files the
lane may not read are reported as refused, not silently omitted.

## 3. Offline checks

```bash
node scripts/agent-policy.mjs --self-test
node scripts/agent-run.mjs --self-test
node scripts/preflight.mjs --self-test
node scripts/evidence-audit.mjs --self-test
node scripts/context-pack.mjs --self-test
node scripts/browser-smoke.mjs --self-test
node scripts/lane-guard-core.mjs --self-test
node --test "test/**/*.test.mjs"
node scripts/gate.mjs
```

## 4. Live, in this order

```bash
# 1. bridge + scratch tab only; closes the tab itself
node scripts/browser-smoke.mjs --browser oc10f7a8bbd2b8

# 2. one target twice (cheaper failure isolation)
node scripts/captcha-eval.mjs --target login-google-xcaptcha --json D:/backup/t3-a.json
node scripts/captcha-eval.mjs --target login-google-xcaptcha --json D:/backup/t3-b.json

# 3. full run twice
node scripts/captcha-eval.mjs --json D:/backup/captcha-eval.json
```

Never restart the MCP server or reload the extension. The running Chrome has
the 96-tool build; a reload drops the 23 human tools.

## 5. Audit the evidence

```bash
node scripts/evidence-audit.mjs --evidence D:/backup/captcha-eval.json --browser oc10f7a8bbd2b8
```

Zero flags required. The audit rejects a missing/negative `durationMs`, a
backwards `startedAt`, a third attempt, an unmasked token, a secret-shaped
evidence key, a base64 blob over 200 chars, a browser mismatch, and a summary
that disagrees with the targets.

A handoff is never a pass. `captcha-eval` only exits 0 for `pass:true`.

## 6. Read a long diagnostic without burning context

```bash
node scripts/captcha-diag.mjs --log bench/captcha-eval.log
```

It prints only failure lines and a short summary. Use `--pattern` for a
custom regex, `--max N` to cap lines.

## 7. Handoff

```
Task: <id>
Da lam: <3 dong>
Bang chung: <json path + audit line>
Rui ro con lai: <...>
Task tiep theo de xuat: <id | khong>
```

## Enforcement map

| Layer | File | Refuses |
|---|---|---|
| Runtime, OpenCode | `.opencode/plugins/captcha-lane-guard.js` | any tool call outside lane |
| Runtime, Qoder | `.qoder/hooks/lane-guard.mjs` (`PreToolUse`, exit 2) | same decision |
| Shared decision | `scripts/lane-guard-core.mjs` | destructive commands, secrets, product edits by the orchestrator, read-only agents |
| Command runner | `scripts/agent-run.mjs` | commands outside `lane_allow`; compound shell |
| Commit gate | `scripts/agent-policy.mjs` + `.githooks/pre-commit` | wrong owner, limits, secrets |
| Live plan gate | `scripts/preflight.mjs` | product edit without plan + 3 sources |
| Evidence gate | `scripts/evidence-audit.mjs` | hollow green runs |

## Common failures

See `docs/captcha/AGENT-ERRORS.md`. Highest cost first:

- Pacing after `challenge_shot` instead of before: the token belongs to a dead
  challenge and the retry looks like a solver failure.
- OCR fallback while a Gemini key exists: ambiguous evidence.
- Porting the dirty primary-tree e2e: regresses PR #75 (retry, pin, pacing).
- Reloading the extension: drops tools.
- Reporting a handoff as pass.
