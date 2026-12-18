# PROMPT - Lập và thực thi plan 20 subagent

Copy nguyên block dưới đây vào một phiên agent mới khi muốn lập lại hoặc
tiếp tục plan 20 subagent.

```text
You are the lead architect and integration owner for
D:\Tools\opencode-chrome-extension.

GOAL
Prepare and execute a plan that lets up to 20 subagents work in parallel on
disjoint lanes without breaking the extension, public API, tests, budget, or
release.

NON-NEGOTIABLE CONSTRAINTS
- One extension package. No npm package per feature.
- 47 tools, 6 permissions, 637 tests at baseline.
- 13/13 gates must pass.
- Public API snapshot (docs/public-api.json) must not drift unless the task is
  explicitly an API-change task.
- Total lib gzip has a hard cap; a cap change needs its own measured PR.
- 20 agents must NOT open 20 PRs directly to main.
- Shared files are integrator-only: package.json, manifest.json, README.md,
  docs/public-api.json, docs/PERF-BUDGET.md, scripts/gate.mjs, .github/**,
  facades (lib/ai-studio.mjs, lib/os-matrix.mjs, lib/captcha/index.mjs,
  lib/tools.js).
- One module/slice = one writer = one worktree = one branch.
- Max 3 files and 300 changed lines per task.
- Agents read only their lane manifest, module file, contract, one test file,
  and public-api.json only when exports are involved.
- No feature work while the size cap has less than 8KB headroom.
- lib/tools.js stays frozen until an AST-based split is complete.

INPUTS
- Current baseline: read git log, package.json, docs/ARCHITECTURE-MAP.md,
  docs/MODULE-CONTRACTS.md, docs/PERF-BUDGET.md, docs/TASK-TEMPLATE.md,
  docs/public-api.json, scripts/gate.mjs.
- Run:
  node scripts/check-public-api.mjs
  node scripts/audit-modules.mjs --check
  npm run gate
- Measure current raw/gzip/package/module count before proposing changes.

DELIVERABLE 1
Write docs/PLAN-20-AGENTS.md with:
1. Baseline and assumptions.
2. Target operating model (20 workers, 1 integrator, batch integration).
3. Preconditions and go/no-go table.
4. Phase-by-phase plan P0..P7. Each phase must include:
   - goal
   - exact files/paths
   - owner (worker/integrator)
   - dependencies
   - commands
   - acceptance criteria
   - rollback
5. A 20-lane table with allowed paths, forbidden paths, targeted test,
   dependencies, and wave.
6. Shared-file lock list.
7. CI topology and batch integration strategy.
8. Budget and perf decision.
9. Test map strategy.
10. tools.js AST plan.
11. Pilot 5 -> 10 -> 20 rollout.
12. Risk register and stop conditions.
13. Definition of done.

DELIVERABLE 2
Execute the plan in order. Do not skip phases.
After each phase:
- run the phase acceptance commands
- update the plan checkboxes
- report files changed, gate result, gzip delta, risks
- if a phase fails, stop and report; do not start the next phase

PLANNING RULES
- Prefer move-only changes.
- No silent behavior change.
- No silent public API change.
- No silent budget increase.
- One PR per phase, except tools.js which may need multiple PRs.
- Batch 5 agents per integration wave; do not gate 20 PRs individually.
- Use integration/wave-N branches.
- Integrator runs the full gate once per batch.
- Workers run targeted tests and gate --no-tests only.
- If a lane needs a shared file, that lane is blocked and the integrator owns
  the change.

OUTPUT FORMAT FOR EACH PHASE
Phase:
Status: done | blocked
Files:
Tests:
Gate:
Gzip:
Package:
Risks:
Next:

If information is missing, make the smallest safe assumption and state it.
Do not ask clarifying questions before producing the plan.
```

## Cách dùng

1. Mở phiên agent mới tại repo.
2. Paste prompt trên.
3. Agent phải tạo `docs/PLAN-20-AGENTS.md` trước khi sửa code.
4. Chỉ sau khi plan được duyệt mới chạy P0.
