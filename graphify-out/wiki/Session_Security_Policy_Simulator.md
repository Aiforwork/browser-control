# Session Security Policy Simulator

> 27 nodes · cohesion 0.18

## Key Concepts

- **policy.js** (38 connections) — `lib/policy.js`
- **unit/policy.test.mjs** (15 connections) — `test/unit/policy.test.mjs`
- **getPolicy()** (12 connections) — `lib/policy.js`
- **checkPolicy()** (9 connections) — `lib/policy.js`
- **normalizePolicy()** (9 connections) — `lib/policy.js`
- **targetOrigins()** (7 connections) — `lib/policy.js`
- **simulatePolicy()** (6 connections) — `background.js`
- **originAllowed()** (6 connections) — `lib/policy.js`
- **actionMatches()** (5 connections) — `lib/policy.js`
- **globMatch()** (5 connections) — `lib/policy.js`
- **sanitize()** (5 connections) — `lib/policy.js`
- **urlOrigin()** (5 connections) — `lib/policy.js`
- **actionsFor()** (4 connections) — `lib/policy.js`
- **acts()** (4 connections) — `lib/policy.js`
- **normalizeOrigin()** (4 connections) — `lib/policy.js`
- **uniq()** (4 connections) — `lib/policy.js`
- **firstMatch()** (3 connections) — `lib/policy.js`
- **act()** (2 connections) — `lib/policy.js`
- **domUrl()** (2 connections) — `lib/policy.js`
- **esc()** (2 connections) — `lib/policy.js`
- **h()** (2 connections) — `lib/policy.js`
- **normA()** (2 connections) — `lib/policy.js`
- **POLICY_DEFAULTS** (2 connections) — `lib/policy.js`
- **POLICY_KEY** (2 connections) — `lib/policy.js`
- **DEFAULT_REQUIRE_CONFIRM** (1 connections) — `lib/policy.js`
- *... and 2 more nodes in this community*

## Relationships

- [RPC Server & Tool Dispatch](RPC_Server_&_Tool_Dispatch.md) (18 shared connections)
- [Background Service Worker & AI Router](Background_Service_Worker_&_AI_Router.md) (7 shared connections)
- [ToolError & Device Presets](ToolError_&_Device_Presets.md) (6 shared connections)
- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (2 shared connections)
- [LastError Store & Status Payload](LastError_Store_&_Status_Payload.md) (1 shared connections)

## Source Files

- `background.js`
- `lib/policy.js`
- `test/unit/policy.test.mjs`

## Audit Trail

- EXTRACTED: 95 (99%)
- INFERRED: 1 (1%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*