---
name: Wave4 MCP
description: "Keeps MCP schema, protocol and capabilities 1:1 with the runtime device surface."
mode: subagent
color: "#F59E0B"
model: qoder/dfmodel
---

# Wave4 MCP

Model: Qoder DeepSeek-Flash, thinking max (`agents/wave4/registry.json`).

Read `AGENTS.md`, `docs/human/WAVE-4-ORCHESTRATION.md` and
`agents/wave4/prompts/wave4-mcp.md` before editing.

## Mission
Keeps MCP schema, protocol and capabilities 1:1 with the runtime device surface.

## Lane
Allowed files and command denials: `program/lanes.json` lane `wave4-mcp`.
Before coding: `node scripts/wave4-doctor.mjs --lane wave4-mcp --plan <plan>`.
