# FakeCdp & Chrome Mock Harness

> 76 nodes · cohesion 0.04

## Key Concepts

- **FakeCdp** (99 connections) — `test/harness.mjs`
- **createChromeMock()** (71 connections) — `test/harness.mjs`
- **human-pointer.test.mjs** (38 connections) — `test/unit/human-pointer.test.mjs`
- **human-keyboard.test.mjs** (18 connections) — `test/unit/human-keyboard.test.mjs`
- **forms.test.mjs** (16 connections) — `test/unit/forms.test.mjs`
- **human-core.test.mjs** (16 connections) — `test/unit/human-core.test.mjs`
- **setup()** (6 connections) — `test/unit/codex-parity.test.mjs`
- **setupDnd()** (6 connections) — `test/unit/human-pointer.test.mjs`
- **setupKinematics()** (6 connections) — `test/unit/human-pointer.test.mjs`
- **setupSelection()** (6 connections) — `test/unit/human-pointer.test.mjs`
- **setupSensor()** (6 connections) — `test/unit/human-pointer.test.mjs`
- **setupTouch()** (6 connections) — `test/unit/human-scroll.test.mjs`
- **.networkEventBuffer()** (5 connections) — `test/harness.mjs`
- **setup()** (5 connections) — `test/unit/forms.test.mjs`
- **setup()** (5 connections) — `test/unit/human-core.test.mjs`
- **setupRuntime()** (5 connections) — `test/unit/human-core.test.mjs`
- **setup()** (5 connections) — `test/unit/human-keyboard.test.mjs`
- **setupAutocomplete()** (5 connections) — `test/unit/human-keyboard.test.mjs`
- **setupTyping()** (5 connections) — `test/unit/human-keyboard.test.mjs`
- **setup()** (5 connections) — `test/unit/human-pointer.test.mjs`
- **setupExit()** (5 connections) — `test/unit/human-pointer.test.mjs`
- **setupPermission()** (5 connections) — `test/unit/human-pointer.test.mjs`
- **setupResize()** (5 connections) — `test/unit/human-pointer.test.mjs`
- **makeWorld()** (5 connections) — `test/unit/session.test.mjs`
- **setup()** (5 connections) — `test/unit/tools.test.mjs`
- *... and 51 more nodes in this community*

## Relationships

- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (58 shared connections)
- [Core Tool Registry & Downloads](Core_Tool_Registry_&_Downloads.md) (31 shared connections)
- [Per-Client Snapshot Store & Refs](Per-Client_Snapshot_Store_&_Refs.md) (30 shared connections)
- [RPC Server & Tool Dispatch](RPC_Server_&_Tool_Dispatch.md) (20 shared connections)
- [Bezier Pointer Path & M03 Verifier](Bezier_Pointer_Path_&_M03_Verifier.md) (7 shared connections)
- [Fitts Kinematics & Pointer Selection](Fitts_Kinematics_&_Pointer_Selection.md) (7 shared connections)
- [Sensitive Screenshot Redaction](Sensitive_Screenshot_Redaction.md) (5 shared connections)
- [Human Pen & Device Unit Suite](Human_Pen_&_Device_Unit_Suite.md) (4 shared connections)
- [Accessibility Audit & Contrast](Accessibility_Audit_&_Contrast.md) (4 shared connections)
- [Human Session Kinematics Log](Human_Session_Kinematics_Log.md) (4 shared connections)
- [CDP Manager & Debugger Session](CDP_Manager_&_Debugger_Session.md) (3 shared connections)
- [Network Event Buffer & HAR Rules](Network_Event_Buffer_&_HAR_Rules.md) (3 shared connections)

## Source Files

- `test/harness.mjs`
- `test/unit/a11y.test.mjs`
- `test/unit/codex-parity.test.mjs`
- `test/unit/forms.test.mjs`
- `test/unit/human-core.test.mjs`
- `test/unit/human-keyboard.test.mjs`
- `test/unit/human-pointer.test.mjs`
- `test/unit/human-scroll.test.mjs`
- `test/unit/session.test.mjs`
- `test/unit/tools.test.mjs`

## Audit Trail

- EXTRACTED: 307 (99%)
- INFERRED: 2 (1%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*