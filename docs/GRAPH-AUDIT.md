# Graph audit — codebase-memory-mcp

Indexed with `DeusData/codebase-memory-mcp` @ `10ab613` (2026-10-22, MIT),
project name `D-Tools-opencode-chrome-extension`.

## Snapshot

- **704 nodes / 1861 edges**, 13 node labels, 16 edge types.
- Languages: JavaScript 18 files, CSS 1, HTML 1.
- Node labels: Function 193, Section 175, Variable 116, Method 89, File 54,
  Module 52, Class 8, …
- Edge types: DEFINES 635, USAGE 350, **CALLS 349**, MENTIONS 125,
  IMPORTS 97, REFERENCES_FILE 96, …
- 12 clusters. Largest: `lib` (35 members, cohesion 0.72) around
  `registerTools`, `runOnElement`, `resolveTarget`.
- Layers: `tools` is the entry layer; `errors`, `dom`, `wait`, `util` are core
  (high fan-in); `ax`, `rpc` are leaves.

## Findings

### G1 — `lib/tools.js` is the hub (59 KB after v2.1)
- Cluster 1 contains almost every tool handler plus `resolveTarget`,
  `pointerTarget`, `ensureForeground`.
- Risk: merge conflicts when many agents edit it; hard to review.
- Recommendation: split by domain when a new feature touches 3+ handlers:
  `tools/tabs.js`, `tools/page.js`, `tools/act.js`, `tools/net.js`.
  Do **not** split now: 134 tests pass and the file is under the 64 KB gate.

### G2 — `runOnElement` is the highest-value primitive (fan-in 6)
- Every action path (click/type/set_value/select/checkbox/upload) goes through
  it, so a regression there is high blast radius.
- Keep it covered by `test/unit/dom.test.mjs`; any change requires a live test
  on a real page.

### G3 — Graph under-reports ESM re-exports
- `lib/config.js`, `lib/keyboard.js`, `lib/refs.js`, `lib/snapshot.js` show
  `fan-in=0` even though they are imported. The indexer does not fully resolve
  ESM `import` edges in this setup.
- **Do not** use graph fan-in alone to declare dead code; use `search_code` +
  `grep` before deleting.

### G4 — Boundaries are clean
- `tools → errors` (8 calls), `cdp → errors` (8), `tools → util` (7),
  `tools → dom` (7). Error handling is centralized, not duplicated.
- Keep `errors.js` dependency-free; it is the most reused leaf.

## Queries to re-run

```cypher
MATCH (f:Function) WHERE f.file_path CONTAINS "lib/tools.js"
RETURN f.qualified_name, f.start_line ORDER BY f.start_line
```

```cypher
MATCH (a)-[r:CALLS]->(b) WHERE b.qualified_name CONTAINS "runOnElement"
RETURN a.qualified_name, b.qualified_name
```

Re-index after major changes:

```
index_repository { repo_path: "D:/Tools/opencode-chrome-extension", mode: "full", wait: true }
```

Coverage caveat: 6 files excluded by design (icons, `.gate.json`); no parse
failures; `watch` is off because this is not the active session project.
