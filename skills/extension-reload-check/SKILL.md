---
name: extension-reload-check
description: Verify the installed extension build and runtime action inventory after an authorized reload; distinguish loaded identity from source files and saved evidence.
---

# Extension reload check

Use after loading a candidate or investigating a missing runtime action. Record
the intended commit/package hash, browser id, extension id and expected version
before reloading. Work in an isolated test profile where possible. An active
mutation or effect fence must be reconciled before a reload; never restart a
user's bridge or extension as an automatic retry.

1. Read the running browser's status and capabilities with explicit browser
   targeting. Compare the expected version and complete action inventory
   exactly. A larger tool count is not evidence of a correct build.
2. Check the loaded extension path or packaged artifact against the candidate's
   fingerprint. Version and count alone cannot prove byte identity.
3. Run a small scratch-tab action and inspect its actual result. Close only
   the test tab/profile owned by this check.
4. Record source identity, loaded identity, capability results and the observed
   action. Missing identity or an unavailable capability is BLOCKED, not PASS.

Local contract checks:

```powershell
rtk proxy node scripts/human-eval.mjs --self-test
rtk proxy node --test test/unit/human-eval-contract.test.mjs
rtk proxy node --test test/unit/mcp-human-tools.test.mjs
```

To validate **saved** evidence without starting a browser:

```powershell
rtk proxy node scripts/human-eval.mjs --results <saved-run.json> --out <validated-run.json>
rtk proxy node scripts/fail-lines.mjs --log <run.log> --context 1 --max 20
```

The validator requires a positive `mcp.toolCount`; the contract test checks
runner action names. Neither command proves that a newly installed build is
running. A reload acknowledgement, stale artifact or `E_SCHEMA_UNPROVEN` /
`E_SCHEMA_DRIFT` cannot satisfy this check. Existing lane/focus hooks still
apply; they do not perform this live verification automatically.
