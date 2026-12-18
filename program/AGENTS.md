# AGENTS — human-captcha program

Model for every worker: `opencode-go/deepseek-v4.1-flash` (thinking `max`).
Provider path `opencode/deepseek-v4.1-flash` failed with "Insufficient account
funds"; the Go plan path is the funded one.

| Role | Agent id | Worktree | Branch | Lane | Status |
|---|---|---|---|---|---|
| Research | `3b0a1d56-f24f-47e7-a3ea-0e5ff4a1f50f` | `D:\wt\occ\human-research` | `research/human-interaction` | `human-research` | done, PR #66 (20 sources, 4 docs) |
| Runtime bootstrap | `2b426626-ac86-4b81-a9fb-43f8f9ef6999` | `D:\wt\occ\human-runtime` | `feat/human-slices` | `human-slices` | done, PR #64 (653 tests on eval branch) |
| Eval + guard | `65753708-ca24-424b-bc29-e6ffa93b5edf` | `D:\wt\occ\human-eval` | `feat/human-eval` | `human-eval` | done, PR #65 |
| Pointer | `adf7ea63-dd78-4fbc-9f2a-8aba45ead5b2` | `D:\wt\occ\human-pointer` | `feat/human-pointer` | `human-pointer` | done (4 tools, 8 tests) |
| Scroll | `353dd65a-4bbd-45c5-b7b1-3a773046c120` | `D:\wt\occ\human-scroll` | `feat/human-scroll` | `human-scroll` | done (2 tools, 11 tests) |
| Keyboard | `a952bee5-ae71-40a4-b4f7-81fb68a24df8` | `D:\wt\occ\human-keyboard` | `feat/human-keyboard` | `human-keyboard` | done (10 tools, 12 tests) |
| Forms | `f02af070-ea13-4416-8cc2-5d9875ae4a30` | `D:\wt\occ\human-forms` | `feat/human-forms` | `human-forms` | done (9 tools, 7 tests) |
| MCP surface | `a6c47f9d-731e-4b72-a6b7-da114536c32a` | `D:\wt\occ\human-mcp` | `feat/human-mcp` | `human-mcp` | running (25 actions) |
| Coordinator | this session | `D:\wt\occ\human-program` | `chore/human-program` | `integrator` | active |

## Not started (gated)

| Role | Lane | Gate |
|---|---|---|
| Touch | `human-touch` | after MCP merge (shares `lib/tools/pointer.js`) |


## External (not this program)

| Role | Owner |
|---|---|
| Captcha solver / demo targets | separate captcha program (`captcha-platform`, `captcha-runtime`, `captcha-demo-e2e`) |

This program only supplies the human pointer/scroll/keyboard/drag surface. It
does not solve captcha, does not edit `lib/captcha/**`, and does not count a
captcha result in its eval.

## Rules

- One lane = one writer = one worktree = one branch.
- The only shared file a lane may not touch is `lib/tools.js` (only
  `human-slices`), `lib/human/index.mjs` (integrator), and the facades.
- Every commit passes `node scripts/program-guard.mjs --lane <lane> --staged`.
- Worker reports live in `docs/human/reports/<lane>.md`; the integrator folds
  durable failures into `program/ERRORS.md`.
- No worker runs `npm test`, the full gate, package, merge, rebase, or pushes
  `main`.

## Coordinator commands

```powershell
node scripts/program-guard.mjs --self-test
node scripts/fail-lines.mjs --self-test
npm run gate -- --no-tests
```
