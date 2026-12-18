# REPORT - Phase 0 context guardrails

Date: 2026-10-29. Branch: `chore/phase0-context-guardrails`.
Baseline: `915ed6f` / tag `v2.39.9-baseline` / v2.39.9.

## Goal

Freeze the green baseline and stop context/token sprawl before feature work.
No product logic, version, package, or runtime behavior changes.

## Added

### Public API snapshot

- `docs/public-api.json`: 71 modules, 596 named exports.
- `scripts/check-public-api.mjs`: imports every `lib/**` module, sorts exports,
  compares against the snapshot; `--update` refreshes intentionally.
- Gate fails on module/export drift.

### Module graph audit

- `scripts/audit-modules.mjs`: static import graph, fan-in/fan-out, sizes,
  import cycles; `--check` fails on cycles.
- Baseline: 71 modules, 890.8KB raw, 263.0KB gzip, **0 cycles**.

### Gate

- New `architecture` gate runs both scripts.
- Gate count: **12 -> 13**. All 13 must pass.

### Docs

- `docs/ARCHITECTURE-MAP.md`: layers, dependency direction, current health,
  context-radius rule.
- `docs/MODULE-CONTRACTS.md`: owners, public exports, allowed imports, tests,
  size ceilings for the 8 largest modules.
- `docs/TASK-TEMPLATE.md`: allowed paths, 3-file/300-line budget, stop
  conditions, required commands.
- `docs/REPORT-PHASE0-context-guardrails.md`: this report.

### Context packs

Updated or added:

```text
agents/modules/ai/AGENTS.md
agents/modules/captcha/AGENTS.md
agents/modules/tools/AGENTS.md
agents/modules/ui/AGENTS.md
```

The AI/captcha packs were stale (262KB cap, 235KB ai-studio); they now describe
the post-split modules and the 266KB cap.

### Baseline

- Annotated tag `v2.39.9-baseline` on `915ed6f`, pushed to origin.
- Baseline contract: 47 tools, 6 permissions, 637 tests, 263.0KB/266KB.

## Verification

```text
node scripts/check-public-api.mjs        -> 71 modules, 596 exports, no drift
node scripts/audit-modules.mjs --check   -> 0 cycles
node scripts/gate.mjs                    -> 13/13 gates
```

Package v2.39.9 rebuilt after the README gate-count update:

```text
81 files, 396,926 bytes
SHA-256 b68302320bd57bf7de60d0156e49c653c8663cafa65620eaee7713c3307f8bd3
unsigned
```

Only README (shipped) changed; runtime lib is untouched.

## Next

Phase 1: split `lib/ai/chat.mjs` (81.4KB) first, then `claude-parity.mjs`
(68.4KB), using the task template and read-only context packs. One module, one
worktree, one writer, no public API drift.
