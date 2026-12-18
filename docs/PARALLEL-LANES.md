# Parallel lanes

Source of truth: `agents/lanes.json`.
Validator: `node scripts/check-lanes.mjs`.

## Operating model

```text
20 lanes
4 batches
1 integrator
```

A batch is integrated only after its dependencies are green. Lanes may be
started in parallel only when their allowed paths do not overlap.

## Batch map

| Batch | Lanes |
|---|---|
| 1 | captcha-probe, captcha-solve, captcha-answer, captcha-challenge, claude-core |
| 2 | claude-gif, os-browser, os-audits, ai-office, ai-browser-actions |
| 3 | ai-automation-skills, ai-agi, ai-chat-turn, ai-ui |
| 4 | tools-extras, tools-navigation, tools-forms, tools-inspect, popup, mcp |

`tools-*` lanes are ready: `tools.js` is 27.3KB and the slices exist.

## Test ownership

Only the named owner may edit a shared test file. Other lanes run it but do
not change it.

| Test file | Owner |
|---|---|
| `test/unit/captcha-2captcha.test.mjs` | captcha-probe |
| `test/unit/phase-n-claude-parity.test.mjs` | claude-core |
| `test/unit/phase-k-responsive-mcp.test.mjs` | os-browser |
| `test/unit/tools.test.mjs` | tools-navigation |
| `test/unit/popup.test.mjs`, `popup-helpers.test.mjs` | popup |
| `mcp/test/*.test.mjs` | mcp |

## Shared-file lock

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

## Per-lane rules

- One writer, one worktree, one branch.
- Max 3 files, max 300 changed lines.
- No public export changes.
- No edits to shared files.
- Run the lane test and `npm run gate -- --no-tests`.
- Integrator runs the full gate per batch.

## Integration

```text
integration/wave-1
integration/wave-2
integration/wave-3
integration/wave-4
```

Each wave: merge 4-6 lanes, resolve conflicts, one full gate, one PR to main.
