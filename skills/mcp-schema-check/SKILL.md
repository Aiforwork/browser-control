---
name: mcp-schema-check
description: Check protocol, runtime capabilities and scoped MCP action mappings before a live run; never assume that a public grouped tool name equals every internal action name.
---

# MCP schema check

Use after protocol, capabilities or MCP routing changes, or when an action is
missing in one client. Read the current `lib/protocol.js`, scoped `ACT_ACTIONS`
mapping, runtime capabilities and the action under test. Derive expected names
from current source; do not hard-code an older release's tool count.

```powershell
rtk proxy node --test test/unit/mcp-human-tools.test.mjs
rtk proxy node --test test/unit/human-eval-contract.test.mjs
rtk proxy node scripts/gate.mjs
rtk proxy node scripts/program-guard.mjs --lane human-mcp --staged
```

The contract tests require one-to-one mappings for the **scoped human action
set**. Public MCP tools such as `chrome_act` group many internal actions, so
their top-level names are not globally identical to `TOOL_NAMES`.
`drag_and_drop` is a distinct current action, not an alias to `drag`. Any
intentional alias or profile filtering needs its own explicit contract test.

Read capabilities from the actual target build and compare the relevant
actions, flags and schema. Confirm normal calls and invalid-input refusals
through the registered routing, not a copied test map. No missing action can
be treated as a successful skip.

Saved evidence can be revalidated separately:

```powershell
rtk proxy node scripts/human-eval.mjs --results <saved-run.json> --out <validated-run.json>
```

This does not run a fresh browser check. `E_SCHEMA_UNPROVEN` or
`E_SCHEMA_DRIFT` blocks the corresponding acceptance claim. Existing lane
hooks enforce staged ownership/self-tests; they do not establish installed
build identity or execute all the commands above automatically.
