# Live Multi-Client Isolation Suite

> 17 nodes · cohesion 0.18

## Key Concepts

- **multi-client.mjs** (16 connections) — `test/live/multi-client.mjs`
- **main()** (8 connections) — `test/live/multi-client.mjs`
- **Client** (7 connections) — `test/live/multi-client.mjs`
- **bad()** (2 connections) — `test/live/multi-client.mjs`
- **.request()** (2 connections) — `test/live/multi-client.mjs`
- **.tool()** (2 connections) — `test/live/multi-client.mjs`
- **info()** (2 connections) — `test/live/multi-client.mjs`
- **ok()** (2 connections) — `test/live/multi-client.mjs`
- **report()** (2 connections) — `test/live/multi-client.mjs`
- **sleep()** (2 connections) — `test/live/multi-client.mjs`
- **tabIds()** (2 connections) — `test/live/multi-client.mjs`
- **.close()** (1 connections) — `test/live/multi-client.mjs`
- **.connect()** (1 connections) — `test/live/multi-client.mjs`
- **.constructor()** (1 connections) — `test/live/multi-client.mjs`
- **MCP_DIR** (1 connections) — `test/live/multi-client.mjs`
- **results** (1 connections) — `test/live/multi-client.mjs`
- **wsPath** (1 connections) — `test/live/multi-client.mjs`

## Relationships

- [Karpathy Verifiers & Public API Check](Karpathy_Verifiers_&_Public_API_Check.md) (3 shared connections)
- [MCP Runtime Resolver & Live Helpers](MCP_Runtime_Resolver_&_Live_Helpers.md) (2 shared connections)

## Source Files

- `test/live/multi-client.mjs`

## Audit Trail

- EXTRACTED: 29 (100%)
- INFERRED: 0 (0%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*