---
name: human-bridge-doctor
description: Preflight the bridge, extension build and scratch tab before a live human run. Use when a live step times out, the tool list looks stale, or the bridge reports an old extension. Fixes a stale worker without killing the user's browser.
---

# Human bridge doctor

## Trigger

- Before `human-eval --target all` or `human-matrix`.
- `E_BRIDGE_STALE`, `E_EXTENSION_STALE`, `E_SCHEMA_DRIFT`, `E_TIMEOUT`, or a tool
  list that does not match the current build.
- A scratch tab hover/click produced no page change.

## Inputs

- Bridge port (default `18760`), optional `--browser <id>`.
- Expected tool count (default `79`) and the core tools list.
- No page data is read beyond a scratch `about:blank` tab.

## Commands (exact)

```powershell
node scripts/human-doctor.mjs
node scripts/human-doctor.mjs --json
node scripts/human-doctor.mjs --reload
node scripts/human-doctor.mjs --clean-clients
node scripts/human-doctor.mjs --offline
node scripts/human-doctor.mjs --self-test
```

## Pass criteria

- One line: `OK doctor: bridge=server ext=v2.41.0 tools=79 clients=N warmup=pass`.
- `/health` returns `ok:true`, at least one extension socket, one browser.
- `capabilities.toolCount >= 79` and the 9 core tools exist.
- The scratch tab changes to `clicked` after hover + click, and the tab closes.

## Fail criteria

- Any `FAIL doctor [E_*]` line: `E_BRIDGE_DOWN`, `E_EXTENSION_STALE`,
  `E_SCHEMA_DRIFT`, `E_WARMUP_FAILED`.
- A warm-up that only proves "no exception" rather than `clicked`.
- Killing Chrome, closing user tabs, or patching a page to force a pass.

## Enforcing hook

`.githooks/pre-commit` and `.githooks/pre-push` run
`node scripts/human-doctor.mjs --offline` and `--self-test` before the guard
check; a broken doctor or missing wave-3 lane blocks the commit/push. The live
eval treats a failed preflight as `E_BRIDGE_STALE`/`E_EXTENSION_STALE`, never a
skip.

## Repair, in order

1. `--reload` (calls `reload_self`) when tools are older than the build.
2. Load the current unpacked build; re-run `--json` and read `facts.capabilities`.
3. `--clean-clients` only reports; the bridge has no eviction API, so restart the
   stale MCP client, never Chrome.
