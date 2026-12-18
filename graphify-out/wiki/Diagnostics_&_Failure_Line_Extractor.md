# Diagnostics & Failure Line Extractor

> 26 nodes · cohesion 0.18

## Key Concepts

- **ref_node_os** (17 connections)
- **diag.mjs** (17 connections) — `scripts/diag.mjs`
- **diag.test.mjs** (14 connections) — `test/unit/diag.test.mjs`
- **fail-lines.test.mjs** (14 connections) — `test/unit/fail-lines.test.mjs`
- **fail-lines.mjs** (13 connections) — `scripts/fail-lines.mjs`
- **scanLines()** (9 connections) — `scripts/fail-lines.mjs`
- **main()** (7 connections) — `scripts/diag.mjs`
- **isFailureLine()** (7 connections) — `scripts/fail-lines.mjs`
- **selfTest()** (6 connections) — `scripts/diag.mjs`
- **firstLocation()** (5 connections) — `scripts/diag.mjs`
- **main()** (5 connections) — `scripts/fail-lines.mjs`
- **selfTest()** (5 connections) — `scripts/fail-lines.mjs`
- **formatResult()** (4 connections) — `scripts/fail-lines.mjs`
- **isPassLine()** (4 connections) — `scripts/fail-lines.mjs`
- **renderDiag()** (3 connections) — `scripts/diag.mjs`
- **cleanMessage()** (2 connections) — `scripts/diag.mjs`
- **parseArgv()** (2 connections) — `scripts/diag.mjs`
- **runCommand()** (2 connections) — `scripts/diag.mjs`
- **FAIL_PATTERNS** (2 connections) — `scripts/fail-lines.mjs`
- **parseArgv()** (2 connections) — `scripts/fail-lines.mjs`
- **ROOT** (1 connections) — `scripts/diag.mjs`
- **DIAG** (1 connections) — `test/unit/diag.test.mjs`
- **fixture()** (1 connections) — `test/unit/diag.test.mjs`
- **ROOT** (1 connections) — `test/unit/diag.test.mjs`
- **fixture()** (1 connections) — `test/unit/fail-lines.test.mjs`
- *... and 1 more nodes in this community*

## Relationships

- [Karpathy Verifiers & Public API Check](Karpathy_Verifiers_&_Public_API_Check.md) (14 shared connections)
- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (4 shared connections)
- [Release Packaging & Version Guard](Release_Packaging_&_Version_Guard.md) (2 shared connections)
- [MCP Server & WebSocket Bridge](MCP_Server_&_WebSocket_Bridge.md) (1 shared connections)
- [Captcha Diagnostics & Eval CLI](Captcha_Diagnostics_&_Eval_CLI.md) (1 shared connections)
- [Human Eval CLI & Failure Digest](Human_Eval_CLI_&_Failure_Digest.md) (1 shared connections)
- [Wave-4 Off-Screen Chrome Probe](Wave-4_Off-Screen_Chrome_Probe.md) (1 shared connections)
- [Captcha E2E Demo & Phase-C Agents](Captcha_E2E_Demo_&_Phase-C_Agents.md) (1 shared connections)
- [Live Forms Verification Suite](Live_Forms_Verification_Suite.md) (1 shared connections)
- [Human Interaction Live Eval (A-H)](Human_Interaction_Live_Eval_A-H.md) (1 shared connections)
- [MCP Runtime Resolver & Live Helpers](MCP_Runtime_Resolver_&_Live_Helpers.md) (1 shared connections)
- [Host VLM Captcha Solver](Host_VLM_Captcha_Solver.md) (1 shared connections)

## Source Files

- `scripts/diag.mjs`
- `scripts/fail-lines.mjs`
- `test/unit/diag.test.mjs`
- `test/unit/fail-lines.test.mjs`

## Audit Trail

- EXTRACTED: 89 (100%)
- INFERRED: 0 (0%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*