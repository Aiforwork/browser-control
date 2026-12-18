# MCP coupling: what must be updated when `lib/**` changes

Status: **rule, measured 2026-11-26.** Written because the same mistake shipped twice in one session and
was caught by review both times, not by CI.

## The short answer

**Not every change.** Most `lib/**` edits need nothing in `mcp/**` — behaviour changes, bug fixes, new
fences, new error codes, new tests all pass through untouched, because MCP forwards by tool name.

**Four changes do require MCP work**, and the contract gate catches only the first one.

| Change in `lib/**` | MCP update required? | Caught by `gate.mjs`? |
|---|---|---|
| Bug fix, behaviour, error text, new test | No | — |
| **New tool** in `lib/tools.js` + `lib/protocol.js` | **Yes** — add to a view | **Yes** (`contract` gate) |
| **New `action` on an existing tool** | **Yes** — add to the action map | **No** |
| **New argument an action needs** | **Yes** — add to the tool's zod schema | **No** |

## Why the gate cannot see rows 3 and 4

`scripts/gate.mjs` compares **tool names** across three views:

```
lib/protocol.js TOOL_NAMES  ==  runtime TOOLS  ==  TAB_ACTIONS ∪ PAGE_ACTIONS ∪ ACT_ACTIONS
```

Measured: 98 tools in `lib/protocol.js`, **98** in the gate's `mappedSet`. That is not a coincidence —
`scripts/gate.mjs` seeds the set from all three action maps and then adds `directCalls`, which are tools
invoked as `call("<name>")` directly in `mcp/src/index.js`. `cdp_raw` is reachable that way (and gated by
`allowRawCdp`), so it counts as mapped even though it appears in no `*_ACTIONS` object.

The gate's line reads `98 tools, 98 mapped actions, 3 views in sync`. I previously wrote 97 here, having
built the set from the three maps by hand and forgotten `directCalls` — the same class of error as the one
this document is about, so it is worth stating: a claim about what a gate checks should be read from the
gate, not reconstructed from memory.

The important consequence stands regardless of the number: **the gate compares tool names, not actions
inside a tool.** A tool can be perfectly mapped while every new action on it is unreachable, and the gate
stays green.

Two more layers are invisible to it:

1. **`chrome_tab`'s action carries a second allowlist in the handler body**, not just the map. An action
   missing from that branch reaches `dispatch(TAB_ACTIONS, action, args)` with `action` already stripped
   by the `{ action, ...args }` destructure. `lib/leases.js` then defaults a missing action to `"list"`
   and returns success. No error, no hint — the caller cannot tell the action never ran.
2. **The zod schema strips undeclared arguments** before the handler runs, so a required argument that is
   not in `inputSchema` arrives as `undefined`.

## The rule to follow

When you add or change an action on an existing tool:

1. Extension side: accept the action in the tool's dispatcher (`lib/leases.js` `runTool`, etc.).
2. MCP map: add the action to the relevant `*_ACTIONS` object.
3. MCP handler: if the tool has a hardcoded action branch, make sure the action carries its own name.
   Prefer deciding by the map (`TAB_ACTIONS[action] === "tabs_lease"`) over listing keys.
4. MCP schema: declare every argument the action reads, or it is silently `undefined`.
5. Prove it by **driving the real MCP server over stdio**, not by reading source. See
   `test/integration/mcp-tab-borrow-forwarding.test.mjs`.

## How this was learned

Two PRs, same defect, both times reported as fixed:

- **#97** added four `tabs_lease` actions and I reported agents could use them. They could not: the actions
  were missing from `TAB_ACTIONS`.
- **#104 (first attempt)** added them to `TAB_ACTIONS` and I reported it fixed again. Still broken: the
  handler's hardcoded branch stripped `action`, so all five silently ran `list`, and the zod schema dropped
  five required arguments.

Both times my own test stayed green because it read source text instead of exercising the boundary. Both
times the audit agent found it — the second time by reviewing my fix.

The lesson is not "check MCP more carefully". It is that **a test that reads source cannot prove a runtime
path**, and this repo has two independent gates (`contract`, and any static parity check) that will both
stay green while an action is unreachable.

## Related

- `docs/MCP-STDIO-EACCES-DIAGNOSIS.md` — the port helper used by these stdio tests.
- `lib/capabilities.js` still has no sub-action risk metadata for the four borrow actions, and
  `MCP_PROFILES.core` does not list them, so `tools/list` will not advertise them. Both are discoverability
  gaps, not routing bugs.
