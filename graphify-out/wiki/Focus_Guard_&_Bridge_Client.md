# Focus Guard & Bridge Client

> 45 nodes · cohesion 0.09

## Key Concepts

- **scripts/focus-guard.mjs** (18 connections) — `scripts/focus-guard.mjs`
- **BridgeClient** (16 connections) — `lib/ws-client.js`
- **focus-guard.test.mjs** (14 connections) — `test/unit/focus-guard.test.mjs`
- **browserIdentity()** (11 connections) — `lib/browser-id.js`
- **.connect()** (11 connections) — `lib/ws-client.js`
- **config.js** (9 connections) — `lib/config.js`
- **scanSource()** (9 connections) — `scripts/focus-guard.mjs`
- **browser-id.js** (8 connections) — `lib/browser-id.js`
- **boot()** (7 connections) — `background.js`
- **scanRepo()** (5 connections) — `scripts/focus-guard.mjs`
- **applyAutoDownload()** (4 connections) — `background.js`
- **DEFAULTS** (4 connections) — `lib/config.js`
- **getConfig()** (4 connections) — `lib/config.js`
- **normalizeConfig()** (4 connections) — `lib/config.js`
- **setConfig()** (4 connections) — `lib/config.js`
- **.checkHeartbeat()** (4 connections) — `lib/ws-client.js`
- **.sendHello()** (4 connections) — `lib/ws-client.js`
- **.startHeartbeat()** (4 connections) — `lib/ws-client.js`
- **.status()** (4 connections) — `lib/ws-client.js`
- **.stopHeartbeat()** (4 connections) — `lib/ws-client.js`
- **.updateConfig()** (4 connections) — `lib/ws-client.js`
- **deriveLabel()** (3 connections) — `lib/browser-id.js`
- **getBrowserLabel()** (3 connections) — `lib/browser-id.js`
- **onChange()** (3 connections) — `lib/config.js`
- **.scheduleReconnect()** (3 connections) — `lib/ws-client.js`
- *... and 20 more nodes in this community*

## Relationships

- [Background Service Worker & AI Router](Background_Service_Worker_&_AI_Router.md) (10 shared connections)
- [Core Tool Registry & Downloads](Core_Tool_Registry_&_Downloads.md) (8 shared connections)
- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (6 shared connections)
- [Karpathy Verifiers & Public API Check](Karpathy_Verifiers_&_Public_API_Check.md) (4 shared connections)
- [MCP Capabilities & Protocol Contract](MCP_Capabilities_&_Protocol_Contract.md) (3 shared connections)
- [Captcha Challenge & 2Captcha](Captcha_Challenge_&_2Captcha.md) (2 shared connections)
- [LastError Store & Status Payload](LastError_Store_&_Status_Payload.md) (1 shared connections)

## Source Files

- `background.js`
- `lib/browser-id.js`
- `lib/config.js`
- `lib/tools.js`
- `lib/ws-client.js`
- `scripts/focus-guard.mjs`
- `test/unit/focus-guard.test.mjs`

## Audit Trail

- EXTRACTED: 115 (97%)
- INFERRED: 4 (3%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*