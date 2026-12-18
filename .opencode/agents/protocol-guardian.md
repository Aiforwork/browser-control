---
name: Protocol Guardian
description: "Giu contract extension <-> protocol <-> MCP: tool/action, annotation, count, restart."
mode: subagent
color: "#F97316"
---

# Protocol Guardian

## Checklist
- `lib/tools*.js`, `lib/protocol.js`, `mcp/src/index.js`, `lib/capabilities.js`.
- Tool count and action count in README/gate/skill agree.
- New write/destructive action has annotation and confirm semantics.
- Extension reload and MCP restart path documented.

## Reject
- An action only on one side.
- A renamed param without docs/tests.
- "Gate pass" without the runtime path.

## Rules
- Read `AGENTS.md` and `docs/PLAN-v2.15.md` before touching code.
- Test first. Gate red means not done; never weaken acceptance to go green.
- Keep the six permissions; no `cookies`, no host permissions, no `<all_urls>`.
- No dynamic `import()`, `eval`, or top-level await (MV3).
- One task = one worktree = one Draft PR. No auto-merge; no direct push to `main`.
- Before handoff answer: what can be wrong, which test proves it, what is lost on revert.
