# PLAN - 20 subagent song song

Status: planning baseline. Source prompt: `docs/PROMPT-20-AGENT-PLAN.md`.
Baseline: `f7f3769` / v2.39.14.

## 1. Baseline

```text
86 modules
894.3KB raw
264.3KB gzip / 266KB
637 tests
13/13 gates
0 import cycles
47 tools
6 permissions
largest file: lib/tools.js 48.1KB (registerTools body 47.5KB on one line)
```

## 2. Target operating model

```text
20 workers
1 integrator
1 release owner
4 integration batches x 5 lanes
```

Rules:

- 20 worktrees can exist at once.
- 20 agents do **not** open 20 PRs to main.
- Workers push branches only.
- Integrator merges 4-5 branches into `integration/wave-N`, runs one full gate,
  then opens one PR to main.
- Shared files are integrator-only.
- Every lane has a manifest, context pack, targeted test, and allowed paths.

## 3. Preconditions / go-no-go

| Condition | Baseline | Required |
|---|---|---|
| 20 lane manifests | no | yes |
| 100% context packs | 4 modules | 20 lanes |
| TEST-MAP | no | 100% modules |
| SUBAGENT-PROTOCOL | no | yes |
| lib gzip cap | 266KB | >= 280KB for features |
| tools.js | 47.5KB one line | AST split or frozen |
| CI integration | per PR | one gate per batch |
| Merge queue | partial | enabled |
| Shared-file lock | no | yes |

No 20-agent run until all rows are green.

## 4. Phase plan

### P0 - Lanes, packs, test map, protocol

Owner: integrator + docs worker. No runtime changes.

Files:

```text
docs/PARALLEL-LANES.md
docs/SUBAGENT-PROTOCOL.md
docs/TEST-MAP.md
docs/PLAN-20-AGENTS.md
agents/modules/claude/AGENTS.md
agents/modules/os-matrix/AGENTS.md
agents/modules/mcp/AGENTS.md
agents/modules/shell/AGENTS.md
agents/lanes/*.md
scripts/check-lanes.mjs
```

Acceptance:

```text
node scripts/check-lanes.mjs        -> 20 lanes, no file overlap
node scripts/check-public-api.mjs   -> no drift
node scripts/audit-modules.mjs      -> 0 cycles
npm run gate                        -> 13/13
```

Rollback: revert docs-only PR.

### P1 - Perf measurement and budget decision

Owner: integrator.

Files:

```text
scripts/perf-budget.mjs
docs/PERF-BUDGET.md
scripts/gate.mjs
README.md
```

Measure:

```text
raw total
gzip concatenated
sum of per-file gzip
package zip size
module count
largest files
optional cold start
```

Decision:

| Cap | Use |
|---|---|
| 266KB | refactor only |
| 280KB | 20-agent feature reserve |
| 300KB | only with measured cold-start evidence |

Default target: **280KB**. Cap change is its own PR.

Acceptance:

```text
node scripts/perf-budget.mjs
npm run gate
npm run package
npm run release:verify
```

### P2 - tools.js AST split

Owner: integrator only. Workers forbidden.

Current blocker:

```text
lib/tools.js line 28 = 47,531 chars
Prettier +2.5KB gzip -> rejected
```

Steps:

```text
P2a scripts/analyze-tools.mjs -> handler list, closure vars, tool names
P2b lib/tools/context.js
P2c lib/tools/navigation.js
P2d lib/tools/dom.js
P2e lib/tools/network.js
P2f lib/tools/forms.js
P2g lib/tools/capture-downloads.js
```

Acceptance after each slice:

```text
47 tools
47 mapped actions
637 tests
13/13 gates
0 cycles
package hash verified
```

### P3 - Batch integration + CI

Owner: integrator.

Files:

```text
.github/workflows/gate.yml
.github/CODEOWNERS
docs/CI-SELF-HOSTED.md
scripts/batch-integrate.mjs
```

Rules:

- Workers push branches; no per-worker PR.
- Integrator merges 4-5 branches into `integration/wave-N`.
- One full gate per wave.
- One PR `integration/wave-N -> main`.
- Merge queue serializes final merges.
- Runner pool optional; batch gate on one runner is acceptable.

Acceptance:

```text
integration/wave-01 gate 13/13
main protected by required check
merge queue works
no worker can push main
```

### P4 - Pilot 5 agents

Lanes: batch 1 (captcha probe/solve/answer/challenge + claude-core).

Measure:

```text
conflict rate
first-pass targeted test
first-pass batch gate
token/task
```

### P5 - Pilot 10 agents

Two batches. Stop if conflict rate > 10%.

### P6 - Full 20 agents

Four batches of five.

Acceptance:

```text
20 worktrees created
20 lane manifests
4 batch gates green
main advances by 4 integration PRs
no public API drift
no unresolved cycle
```

### P7 - Steady state

- Remove merged worktrees.
- Refresh public API snapshot only in integrator PR.
- Update PERF-BUDGET per release.
- Keep one writer per lane.
- No silent cap increase.

## 5. 20 lanes

| # | Lane | Allowed paths | Test | Batch |
|---|---|---|---|---|
| 1 | captcha-probe | `lib/captcha/probe/**` | captcha-2captcha | 1 |
| 2 | captcha-solve | `lib/captcha/solve/twocaptcha.mjs` | captcha-2captcha | 1 |
| 3 | captcha-answer | `lib/captcha/answer/**` | captcha-2captcha | 1 |
| 4 | captcha-challenge | `lib/captcha/challenge.mjs` | captcha-2captcha | 1 |
| 5 | claude-core | `lib/claude/sanitize.mjs`, `plan.mjs`, `session.mjs` | phase-n-claude | 1 |
| 6 | claude-gif | `lib/claude/gif.mjs` | phase-n-claude | 2 |
| 7 | os-browser | `lib/os-matrix/browser.mjs` | phase-k-responsive | 2 |
| 8 | os-audits | `lib/os-matrix/audits.mjs` | tools/phase-k | 2 |
| 9 | ai-office | `lib/ai/office.mjs` | tools | 2 |
| 10 | ai-browser-actions | `lib/ai/browser-actions.mjs` | tools | 2 |
| 11 | ai-automation-skills | `lib/ai/automation-skills.mjs` | tools | 3 |
| 12 | ai-agi | `lib/ai/agi.mjs` | AI/tools | 3 |
| 13 | ai-chat-turn | `lib/ai/chat-turn.mjs` | AI/tools | 3 |
| 14 | ai-ui | `lib/ai/ui-sidepanel.mjs`, `ui-showcase.mjs` | popup/AI | 3 |
| 15 | tools-registry | `lib/tools.js`, `lib/tools-core.js` | tools | 4 |
| 16 | tools-navigation | `lib/tools/navigation.js` | tools | 4 |
| 17 | tools-forms | `lib/tools/forms.js` | tools/forms | 4 |
| 18 | tools-inspect | `lib/tools/inspect.js` | tools | 4 |
| 19 | popup | `popup.js`, `popup.html`, `popup.css` | popup | 4 |
| 20 | mcp | `mcp/src/**` | mcp/bridge | 4 |

> Lanes 15-18 are ready; `lib/tools.js` is 27.3KB and the slices exist.

## 6. Shared-file lock

Integrator-only:

```text
package.json
manifest.json
README.md
docs/public-api.json
docs/PERF-BUDGET.md
scripts/gate.mjs
scripts/package.mjs
.github/**
lib/ai-studio.mjs
lib/os-matrix.mjs
lib/captcha/index.mjs
lib/tools.js
```

If a lane needs one of these, the lane is blocked and the integrator does it.

## 7. Batch integration

```text
integration/wave-01
integration/wave-02
integration/wave-03
integration/wave-04
```

Per wave:

1. workers branch from `integration/wave-N-1`
2. integrator merges 4-5 branches
3. resolve conflicts
4. run full gate once
5. update version/snapshot/changelog
6. open one PR to main
7. merge queue
8. delete worktrees

## 8. Token budget per agent

Read only:

```text
lane manifest
module file
contract
one test file
public-api.json only if exports change
```

Output:

```text
Plan <= 200 words
Files changed
Targeted test
Gate --no-tests
Gzip delta
Risks
```

No full-repo scan. No full test suite per worker.

## 9. Test strategy

Worker:

```powershell
node --test <targeted-test>
node scripts/audit-modules.mjs --check
npm run gate -- --no-tests
```

Integrator:

```powershell
npm run gate
npm run package
npm run release:verify
```

## 10. Risk register

| Risk | Mitigation |
|---|---|
| Shared facade conflict | integrator-only lock |
| Public API drift | snapshot gate |
| Cycle introduction | audit-modules --check |
| Budget overflow | cap 280 + per-batch measurement |
| tools.js corruption | freeze until AST split |
| CI starvation | batch integration, not 20 PRs |
| Duplicate work | lane manifests + one writer |
| Silent behavior change | targeted tests + full gate per batch |

## 11. Definition of done

```text
[x] 20 lane manifests, no overlap
[ ] 100% context packs
[x] TEST-MAP 100% modules
[x] SUBAGENT-PROTOCOL merged
[x] cap >= 280KB or explicit refactor-only decision
[ ] tools.js AST split or frozen
[x] batch integration + merge queue
[ ] pilot 5 green
[ ] pilot 10 green
[ ] full 20 green
[x] 637 tests, 13/13 gates, 0 cycles
```
