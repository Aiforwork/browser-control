# GUARD-PLAN — human-guard lane (backend enforcement)

Scope: human-like interaction only. Captcha is frozen: no `lib/captcha/**`
edit, no captcha eval, no captcha evidence.

Lane: `human-guard` · worktree `D:\wt\occ\human-v2` · branch `feat/human-v2` ·
base `c8e8c81`. Max 3 files / 300 added lines per commit.

## Deliverables → exact check

| # | Deliverable | Backend check that proves it |
|---|---|---|
| 1 | `program/lanes.json` lanes `human-guard`, `human-runtime`, `human-mcp`, `human-live`, `integrator`; global deny for `lib/captcha/**`, `lib/ai/**`, package/manifest/README (non-integrator), `dist/**`, `.env`, secrets, foreign worktrees | `program-guard --self-test` cases `captcha denied`, `policy lanes`, `path traversal denied` |
| 2 | guard `--lane <id> --staged`, `--lane <id> --check-command "<cmd>"`, `--self-test` | `node --test test/unit/program-guard.test.mjs`; exit 0 allow, 1 violation, 2 internal |
| 3 | `fail-lines.mjs` failure-only digest, `--context`, `--json`, `--max`, truncated marker | `node --test test/unit/fail-lines.test.mjs` (900-line fixture → ≤5 printed lines) |
| 4 | `human-eval.mjs` requires `evidence.signal` + `observed` + `via`; skip/no-evidence/missing-step/handoff never pass | `node scripts/human-eval.mjs --self-test` |
| 5 | pre-commit runs guard scope + self-test; pre-push blocks main/force/unguarded (`--no-verify`) commits | synthetic staged violation rejected; synthetic pre-push refs rejected |
| 6 | five skills, each with trigger/inputs/commands/pass-fail/hook | each SKILL.md names one runnable command and the hook |
| 7 | `docs/human/AGENT-ERRORS.md` seeded + template | file exists, entries carried from `LANES-V2.md` |

## Guard self-test cases (must all pass)

1. allowed path passes (`human-guard` + `scripts/fail-lines.mjs`)
2. forbidden path fails (`human-guard` + `lib/tools.js` → `E_PATH_FORBIDDEN`)
3. test-owner violation fails (`human-guard` + `test/unit/human-pointer.test.mjs` → `E_TEST_OWNED`)
4. secret in added line fails (`E_SECRET_IN_DIFF`)
5. oversized commit fails (301 added lines → `E_MAX_LINES`)
6. forbidden command fails (`npm test`, `git push origin main`, `--no-verify`)
7. allowed command passes (`node scripts/fail-lines.mjs --self-test`)
8. captcha/AI paths denied for every non-integrator lane (`E_PATH_FORBIDDEN`)
9. `../` or absolute staged path denied (`E_PATH_OUTSIDE_REPO`)
10. `AGENT_LANE` ≠ `--lane` denied (`E_LANE_MISMATCH`); integrator needs `AGENT_LANE=integrator`

## Test list (run before every commit)

```powershell
node --test test/unit/program-guard.test.mjs test/unit/fail-lines.test.mjs
node scripts/program-guard.mjs --self-test
node scripts/fail-lines.mjs --self-test
node scripts/human-eval.mjs --self-test
node --check scripts/program-guard.mjs
node --check scripts/fail-lines.mjs
node --check scripts/human-eval.mjs
node --check scripts/setup-human-hooks.mjs
AGENT_LANE=human-guard node scripts/program-guard.mjs --lane human-guard --staged
```

## Non-goals

- No `lib/**` or `mcp/**` edit; no runtime or MCP implementation.
- No package/manifest/README change; no gate/package/release run.
- No push, merge, rebase, `--no-verify`, force.
- No captcha file read or eval; a captcha path staged by any worker lane must fail.
