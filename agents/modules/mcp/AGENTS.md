# AGENTS.md - module mcp

## Purpose

MCP bridge/server: tool discovery, action mapping, bridge security, CLI/stdio.

## Owned paths

```text
mcp/src/**
mcp/test/**
```

## Public surface

- `mcp/src/index.js` must expose the same 47 tool actions as `lib/tools.js`.
- `mcp/src/bridge.js` origin/token checks are security-critical.
- Never edit `lib/tools.js` from this lane.

## Forbidden

```text
lib/**
background.js, popup.js
manifest.json
package.json, scripts/gate.mjs
```

## Test

```powershell
node --test mcp/test/bridge-security.test.mjs
node scripts/gate.mjs
```

## Budget

- 47 tools / 47 mapped actions.
- No new dependency without integrator approval.
- Bridge must reject wrong origin and wrong token.

## Context pack

Read only: this file, `mcp/src/index.js` or `bridge.js`, `mcp/test/bridge-security.test.mjs`,
and `docs/MODULE-CONTRACTS.md` (`tools` section). No repo-wide scan.
