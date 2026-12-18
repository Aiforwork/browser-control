# human-mcp lane report

Base `0c04910` · branch `feat/human-mcp-v2` · commits `67cb80e`, `4fbd9ef`.

## Scope

Add the six canonical human actions still missing from the MCP surface and keep
protocol == capabilities == `chrome_act` 1:1. No runtime, cdp or captcha code was
touched.

| action | protocol | capabilities | chrome_act | runtime `TOOLS.set` |
|---|---|---|---|---|
| `drag_and_drop` | yes | yes | yes | **missing** |
| `media` | yes | yes | yes | **missing** |
| `resize_window` | yes | yes | yes | **missing** |
| `activate_window` | yes | yes | yes | **missing** |
| `clear` | yes | yes | yes | **missing** |
| `stop_loading` | yes | yes | yes | **missing** |

Tool names: 73 before, 79 after (47 base + 26 landed human + 6 pending).

## Risk metadata (`lib/capabilities.js`, explicit tuple per name)

| action | readOnly | destructive | idempotent | openWorld | requiresConfirm |
|---|---|---|---|---|---|
| `drag_and_drop` | false | false | false | false | false |
| `media` | false | false | true | true | false |
| `resize_window` | false | false | true | false | false |
| `activate_window` | false | false | true | true | false |
| `clear` | false | true | true | false | true |
| `stop_loading` | false | false | true | false | false |

`clear` is destructive (typed content can be lost) and therefore asks for
confirmation; the other five never ask. `media` and `activate_window` are
`openWorld` because they reach outside the document. No name falls through to the
`capabilityFor` default tuple — M1.9 asserts the literal tuple exists in source.

## `media` sub-action

`chrome_act` already owns `action`, so `media` takes `mediaAction`
(`play|pause|seek|volume|fullscreen|zoom`). A missing `mediaAction` throws
instead of guessing. `value` was widened to `string|number|boolean` so
`seek`/`volume`/`fullscreen` do not need string coercion.

## Evidence

- `node --test test/unit/mcp-human-tools.test.mjs` → 11/11 pass (M1.1–M1.11).
- `node --test "test/unit/**/*.test.mjs"` → 688/688 pass, 0 fail.
- `AGENT_LANE=human-mcp node scripts/program-guard.mjs --lane human-mcp --staged`
  → OK on both commits (2 files/22 lines, 3 files/180 lines).

## Known red until `human-runtime` lands these names

> **Resolved in `integration/human-v2`:** the runtime lane landed all six
> handlers, `PENDING_RUNTIME` was deleted, and M1.2 now asserts 79/79 in both
> directions. The text below is the state of this lane's report before that
> merge.

Both are assertions that protocol must equal the runtime registry, i.e. the
honest signal that the runtime lane has not shipped yet:

1. `scripts/gate.mjs` gate `contract`: `protocol.js drift: drag_and_drop, media,
   resize_window, activate_window, clear, stop_loading`.
2. `test/integration/popup-control.test.mjs` V3: `79 !== 73`
   (`capabilities.toolCount === TOOLS.size`).

`chrome_capabilities` **does** list all six after an extension reload (it is built
from `TOOL_NAMES`), but calling them fails in the extension because no
`TOOLS.set` handler exists. `test/unit/mcp-human-tools.test.mjs` M1.2 fails if
`PENDING_RUNTIME` and the live registry drift apart in either direction, so a
landed name must be removed from the list in the same PR.

## What can still be wrong

- Runtime param names are assumed: `resize_window {width,height}`,
  `media {action,value,ref}`, `activate_window {human}`, `clear {ref|selector}`,
  `drag_and_drop {from,to}`. The live runner uses exactly these; a runtime lane
  that picks different names must update the MCP schema and M1.5 together.
- `drag_and_drop` is declared as a canonical name, not as an alias of `drag`.
  If the runtime can only prove HTML5 DnD through `drag`, the alias must be
  documented in `ACT_ACTIONS` plus a dedicated test — M1.3 currently forbids it.

## Revert

Dropping these commits returns the surface to 73 names and removes the pending
drift guard; nothing that already worked changes.
