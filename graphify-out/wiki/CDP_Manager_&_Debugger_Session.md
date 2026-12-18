# CDP Manager & Debugger Session

> 75 nodes · cohesion 0.06

## Key Concepts

- **CdpManager** (75 connections) — `lib/cdp.js`
- **.init()** (17 connections) — `lib/cdp.js`
- **.send()** (11 connections) — `lib/cdp.js`
- **.rawSend()** (9 connections) — `lib/cdp.js`
- **.attachOnce()** (8 connections) — `lib/cdp.js`
- **.startHarReplay()** (8 connections) — `lib/cdp.js`
- **te()** (8 connections) — `lib/cdp.js`
- **.handleFetchPaused()** (7 connections) — `lib/cdp.js`
- **inspectActiveTab()** (6 connections) — `background.js`
- **.enabledDomains()** (6 connections) — `lib/cdp.js`
- **.ensureAttached()** (6 connections) — `lib/cdp.js`
- **.enableDomain()** (5 connections) — `lib/cdp.js`
- **.mockStatsOf()** (5 connections) — `lib/cdp.js`
- **.networkEventBuffer()** (5 connections) — `lib/cdp.js`
- **.onTargetAttached()** (5 connections) — `lib/cdp.js`
- **.setForeground()** (5 connections) — `lib/cdp.js`
- **.withTimeout()** (5 connections) — `lib/cdp.js`
- **.clearFrames()** (4 connections) — `lib/cdp.js`
- **.detach()** (4 connections) — `lib/cdp.js`
- **.enableConsole()** (4 connections) — `lib/cdp.js`
- **.enableNetwork()** (4 connections) — `lib/cdp.js`
- **.getDialog()** (4 connections) — `lib/cdp.js`
- **.handleDialog()** (4 connections) — `lib/cdp.js`
- **.invalidateMockTransport()** (4 connections) — `lib/cdp.js`
- **.stopHarReplay()** (4 connections) — `lib/cdp.js`
- *... and 50 more nodes in this community*

## Relationships

- [RPC Server & Tool Dispatch](RPC_Server_&_Tool_Dispatch.md) (7 shared connections)
- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (4 shared connections)
- [Network Event Buffer & HAR Rules](Network_Event_Buffer_&_HAR_Rules.md) (4 shared connections)
- [Background Service Worker & AI Router](Background_Service_Worker_&_AI_Router.md) (3 shared connections)
- [FakeCdp & Chrome Mock Harness](FakeCdp_&_Chrome_Mock_Harness.md) (3 shared connections)
- [ToolError & Device Presets](ToolError_&_Device_Presets.md) (1 shared connections)

## Source Files

- `background.js`
- `lib/cdp.js`
- `test/unit/cdp-surface.test.mjs`
- `test/unit/cdp.test.mjs`
- `test/unit/network-events.test.mjs`

## Audit Trail

- EXTRACTED: 167 (95%)
- INFERRED: 9 (5%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*