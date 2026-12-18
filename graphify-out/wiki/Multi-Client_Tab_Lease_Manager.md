# Multi-Client Tab Lease Manager

> 26 nodes · cohesion 0.19

## Key Concepts

- **TabLeases** (34 connections) — `lib/leases.js`
- **.lease()** (9 connections) — `lib/leases.js`
- **._persist()** (9 connections) — `lib/leases.js`
- **.runTool()** (9 connections) — `lib/leases.js`
- **.ensureLoaded()** (7 connections) — `lib/leases.js`
- **.purge()** (7 connections) — `lib/leases.js`
- **te()** (7 connections) — `lib/leases.js`
- **.key()** (6 connections) — `lib/leases.js`
- **.assertAccess()** (5 connections) — `lib/leases.js`
- **.clearTab()** (5 connections) — `lib/leases.js`
- **.release()** (5 connections) — `lib/leases.js`
- **.cleanup()** (4 connections) — `lib/leases.js`
- **.conflict()** (4 connections) — `lib/leases.js`
- **.mark()** (4 connections) — `lib/leases.js`
- **._storageArea()** (3 connections) — `lib/leases.js`
- **.verifySnapshot()** (3 connections) — `lib/leases.js`
- **createLeaseManager()** (2 connections) — `lib/leases.js`
- **.acquire()** (2 connections) — `lib/leases.js`
- **.check()** (2 connections) — `lib/leases.js`
- **.hydrate()** (2 connections) — `lib/leases.js`
- **.list()** (2 connections) — `lib/leases.js`
- **.onTabClosed()** (2 connections) — `lib/leases.js`
- **.releaseAll()** (2 connections) — `lib/leases.js`
- **.releaseClient()** (2 connections) — `lib/leases.js`
- **.constructor()** (1 connections) — `lib/leases.js`
- *... and 1 more nodes in this community*

## Relationships

- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (10 shared connections)
- [FakeCdp & Chrome Mock Harness](FakeCdp_&_Chrome_Mock_Harness.md) (1 shared connections)
- [Core Tool Registry & Downloads](Core_Tool_Registry_&_Downloads.md) (1 shared connections)
- [ToolError & Device Presets](ToolError_&_Device_Presets.md) (1 shared connections)

## Source Files

- `lib/leases.js`

## Audit Trail

- EXTRACTED: 76 (100%)
- INFERRED: 0 (0%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*