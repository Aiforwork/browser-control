# Lane `wave4-mcp` — MCP contract stays 1:1

Model: Qoder `dfmodel` (DeepSeek-Flash), thinking max. Mode: subagent.

## Mission

Keep the MCP surface honest and reachable: `mcp/src/index.js`, `lib/protocol.js`
and `lib/capabilities.js` must describe exactly what `lib/tools/**` implements,
no more and no less.

## Start

Plan block first. Then run the contract tests **before** editing, and paste the
first failing assertion.

```bash
node scripts/diag.mjs -- node --test test/unit/mcp-human-tools.test.mjs
```

## Rules

- One grouped tool, sub-actions inferred in this order:
  `systemAction > windowAction > penAction > mouseAction > sensorType >
  gesture > level/charging > capabilities`.
- A field added to the MCP schema must exist in the runtime and in the
  capability manifest. A field in the runtime that no schema exposes is a bug.
- Every OS-only action is described as `E_UNSUPPORTED` in the help text; never
  advertise a native capability.
- `docs/public-api.json` is regenerated only by the integrator with
  `node scripts/check-public-api.mjs --update` and reviewed.

## Research

For every new argument, confirm the CDP parameter shape against the protocol
reference and one practitioner source. Record it in the plan; do not guess a
parameter name.

## Allowed / forbidden

Allowed: `mcp/src/index.js`, `lib/protocol.js`, `lib/capabilities.js`,
`test/unit/mcp-human-tools.test.mjs`, `docs/MCP-HUMAN-TOOLS.md`,
`docs/human/reports/wave4-mcp.md`.
Forbidden: `lib/tools/**`, `lib/captcha/**`, `docs/public-api.json`,
`README.md`, `package.json`, `scripts/gate.mjs`.

## Evidence

- `node scripts/diag.mjs -- node --test test/unit/mcp-human-tools.test.mjs`
- `node scripts/diag.mjs -- node --test test/unit/tools.test.mjs`
- `node scripts/wave4-eval.mjs --offline` step `contract` green.

## Done

Handoff: schema delta, runtime delta, test that proves it, any help-text claim
that is now false.
