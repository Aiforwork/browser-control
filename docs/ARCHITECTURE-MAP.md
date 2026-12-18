# Architecture map

Baseline: **v2.43.0** (`org/main` @ `90d1b4b`). *(Earlier v2.39.9 per-module breakdown retained below for historical layout reference.)*
This map exists to keep every change inside a small, known context radius.

## Runtime layers

```text
entrypoints
  background.js          service worker / RPC bridge
  popup.js + popup.html  control center
  mcp/src/index.js       MCP server

orchestration
  lib/rpc.js, lib/ws-client.js, lib/cdp.js
  lib/tools.js, lib/tools-actions.js, lib/tools-extras.js
  lib/refs.js, lib/leases.js, lib/queue.js

feature modules
  lib/ai/*               AI chat, tools, state, UI, emulation
  lib/captcha/*          probes, 2captcha, grid/answer, challenge engine
  lib/os-matrix/*        device emulation + audits (facade in lib/os-matrix.mjs)
  lib/claude-parity.mjs  Claude/GIF/indicator/prompt-injection helpers
  lib/a11y.js, lib/forms.js, lib/webmcp.js, lib/workflow.js

shared primitives
  lib/errors.js, lib/util.js, lib/human.js, lib/dom.js
```

Dependency direction is one-way:

```text
entrypoints -> orchestration -> feature modules -> shared primitives
```

Facades (`lib/ai-studio.mjs`, `lib/os-matrix.mjs`, `lib/captcha/index.mjs`)
only re-export. They must not contain feature logic.

## Current module health

| Module | Raw | Gzip | Role | Direct tests |
|---|---:|---:|---|---|
| `lib/ai/agi.mjs` | 45.1KB | 12.9KB | AGI skill dispatch | AI tests via tools |
| `lib/claude-parity.mjs` | 44.7KB | 12.8KB | indicator/computer/shortcut/emulate | parity tests |
| `lib/ai/automation.mjs` | 57.7KB | 15.1KB | browser actions / email / captcha / upload | tools tests |
| `lib/ai/ui.mjs` | 51.9KB | 13.1KB | side panel / showcase / tabs | AI tests |
| `lib/tools.js` | 27.3KB | 9.1KB | tool registry + navigation/inspect/forms slices | `test/unit/tools.test.mjs` |
| `lib/captcha/challenge.mjs` | 48.2KB | 14.3KB | challenge probe/click/capture/solve | `captcha-2captcha.test.mjs` |
| `lib/ai/office.mjs` | 37.6KB | 11.3KB | Office/Docs/PowerPoint/Canva/web-read | tools tests |
| `lib/os-matrix/audits.mjs` | 35.0KB | 11.4KB | auth/storage/perf/diagnostics/UI/auto-fix | phase-k / tools |

Current `lib/` (`90d1b4b`): **1418.4KB raw / 409.2KB gzip total / 215.3KB gzip `lib/*.js` / 114 modules**. Largest file 57.4KB (`lib/tools/device.js`). No import cycles.
*(Historical v2.39.9 baseline: 897.9KB raw / 264.9KB gzip / 90 modules.)*

## Context radius rule

A task may read only:

1. `agents/modules/<module>/AGENTS.md`
2. the exact module file and its contract in `docs/MODULE-CONTRACTS.md`
3. the owning test file
4. `docs/public-api.json` when the task touches exports
5. `docs/PERF-BUDGET.md` when size changes

Do not open the whole `lib/` tree. Use `Select-String`/`rg` for line ranges,
then read only those ranges.

## Entry points

- Extension runtime: `background.js` imports `lib/rpc.js`; RPC handlers call
  `registerTools` from `lib/tools.js`.
- Tools: `TOOLS` is the single registry. `lib/tools-actions.js` and
  `lib/tools-extras.js` add handlers; `mcp/src/protocol.js` mirrors the public
  action names.
- AI: `lib/ai-studio.mjs` re-exports `lib/ai/*`; `handleAiStudioEmulate` is the
  emulation entrypoint.
- Captcha: `lib/os-matrix.mjs` and `lib/captcha/index.mjs` are compatibility
  facades; `lib/captcha/challenge.mjs` owns the solve loop.

## Adding a module

1. Create the folder/module and a public index/facade if needed.
2. Add its contract to `docs/MODULE-CONTRACTS.md`.
3. Add or update a context pack in `agents/modules/`.
4. Re-export from the old facade; never break old imports.
5. Run targeted tests, `npm run gate`, then refresh `docs/public-api.json`
   only for intentional API changes.
