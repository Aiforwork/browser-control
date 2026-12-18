# AGENTS.md - module tools

## Purpose

Tool registry, action handlers, and extras. This is the contract surface exposed
through RPC and the MCP server.

## Public API (must stay stable)

- `TOOLS` (`Map` of 47 tool names)
- `registerTools`
- `te`

`mcp/src/protocol.js` and `mcp/src/index.js` mirror the 47 actions. A tool
rename or removal is a breaking API change and needs its own task.

## Owned paths

```text
lib/tools.js
lib/tools-core.js
lib/tools/navigation.js
lib/tools/inspect.js
lib/tools/forms.js
lib/tools-actions.js
lib/tools-extras.js
lib/tools-find.js
lib/tools-trace.js
lib/tools-session.js
lib/tools-visual.js
lib/tools-assert.js
test/unit/tools.test.mjs
```

## Forbidden

- implementation files under `lib/ai/**`, `lib/captcha/**`, `lib/os-matrix/**`
  unless the task is explicitly an integration task
- `background.js`, `popup.js`
- `mcp/**` unless the protocol mirror is part of the same contract task
- `scripts/gate.mjs` without a guardrail task

## Test

```powershell
node --test test/unit/tools.test.mjs
node --test test/unit/phase-k-responsive-mcp.test.mjs
node scripts/gate.mjs
```

## Budget

- **47 tools / 47 mapped actions**.
- 6 permissions.
- **637 tests**.
- Total lib gzip <= **280KB**; current 264.9KB.
- `lib/tools.js` 27.3KB raw; slices live under `lib/tools/`.

## Context pack

Read only:

1. this file
2. `docs/MODULE-CONTRACTS.md` (`tools` section)
3. `lib/tools.js` or the one `tools-*.js` being changed
4. `test/unit/tools.test.mjs`
5. `mcp/src/protocol.js` only if action names change

Output: plan <= 200 words, files changed, targeted test, gate, tool-count delta.
