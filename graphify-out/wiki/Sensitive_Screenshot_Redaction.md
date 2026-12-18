# Sensitive Screenshot Redaction

> 10 nodes · cohesion 0.27

## Key Concepts

- **screenshot-redaction.test.mjs** (20 connections) — `test/unit/screenshot-redaction.test.mjs`
- **applySensitiveMask()** (6 connections) — `lib/mask.js`
- **setup()** (5 connections) — `test/unit/screenshot-redaction.test.mjs`
- **normalizeMaskSelectors()** (4 connections) — `lib/mask.js`
- **sensitiveSelectors()** (4 connections) — `lib/mask.js`
- **.callsOf()** (3 connections) — `test/harness.mjs`
- **makeCdp()** (3 connections) — `test/unit/screenshot-redaction.test.mjs`
- **maskCalls()** (2 connections) — `test/unit/screenshot-redaction.test.mjs`
- **restoreCalls()** (2 connections) — `test/unit/screenshot-redaction.test.mjs`
- **IMAGE** (1 connections) — `test/unit/screenshot-redaction.test.mjs`

## Relationships

- [Visual Store & Screenshot Masking](Visual_Store_&_Screenshot_Masking.md) (8 shared connections)
- [Core Tool Registry & Downloads](Core_Tool_Registry_&_Downloads.md) (6 shared connections)
- [FakeCdp & Chrome Mock Harness](FakeCdp_&_Chrome_Mock_Harness.md) (5 shared connections)
- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (5 shared connections)
- [Per-Client Snapshot Store & Refs](Per-Client_Snapshot_Store_&_Refs.md) (2 shared connections)

## Source Files

- `lib/mask.js`
- `test/harness.mjs`
- `test/unit/screenshot-redaction.test.mjs`

## Audit Trail

- EXTRACTED: 36 (95%)
- INFERRED: 2 (5%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*