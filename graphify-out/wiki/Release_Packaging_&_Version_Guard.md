# Release Packaging & Version Guard

> 54 nodes · cohesion 0.09

## Key Concepts

- **release.mjs** (39 connections) — `scripts/release.mjs`
- **release-guard.mjs** (26 connections) — `scripts/release-guard.mjs`
- **release.test.mjs** (25 connections) — `test/unit/release.test.mjs`
- **release-package.test.mjs** (24 connections) — `test/integration/release-package.test.mjs`
- **validateRelease()** (13 connections) — `scripts/release-guard.mjs`
- **package.mjs** (10 connections) — `scripts/package.mjs`
- **verifyRelease()** (9 connections) — `scripts/release-guard.mjs`
- **release-verify.mjs** (9 connections) — `scripts/release-verify.mjs`
- **loadModel()** (8 connections) — `scripts/release.mjs`
- **buildRelease()** (7 connections) — `scripts/release.mjs`
- **changelogEntry()** (6 connections) — `scripts/release.mjs`
- **changelogVersions()** (6 connections) — `scripts/release.mjs`
- **readmeToolClaims()** (6 connections) — `scripts/release.mjs`
- **ROOT** (6 connections) — `scripts/release.mjs`
- **zipNameFor()** (6 connections) — `scripts/release.mjs`
- **mdSection()** (5 connections) — `scripts/release.mjs`
- **parseSemver()** (5 connections) — `scripts/release.mjs`
- **readZip()** (5 connections) — `scripts/release.mjs`
- **sha256()** (5 connections) — `scripts/release.mjs`
- **walkRel()** (5 connections) — `scripts/release.mjs`
- **changelogTestCount()** (4 connections) — `scripts/release.mjs`
- **readmeVersionClaim()** (4 connections) — `scripts/release.mjs`
- **ref_node_crypto** (3 connections)
- **compareVersions()** (3 connections) — `scripts/release.mjs`
- **countTools()** (3 connections) — `scripts/release.mjs`
- *... and 29 more nodes in this community*

## Relationships

- [Karpathy Verifiers & Public API Check](Karpathy_Verifiers_&_Public_API_Check.md) (12 shared connections)
- [Snapshot Cache & Harness Fixtures](Snapshot_Cache_&_Harness_Fixtures.md) (4 shared connections)
- [13-Gate Verification Pipeline](13-Gate_Verification_Pipeline.md) (2 shared connections)
- [Diagnostics & Failure Line Extractor](Diagnostics_&_Failure_Line_Extractor.md) (2 shared connections)
- [Human Interaction Live Eval (A-H)](Human_Interaction_Live_Eval_A-H.md) (1 shared connections)
- [Icon Generator & Perf Budget](Icon_Generator_&_Perf_Budget.md) (1 shared connections)

## Source Files

- `scripts/package.mjs`
- `scripts/release-guard.mjs`
- `scripts/release-verify.mjs`
- `scripts/release.mjs`
- `test/integration/release-package.test.mjs`
- `test/unit/release.test.mjs`

## Audit Trail

- EXTRACTED: 153 (99%)
- INFERRED: 2 (1%)
- AMBIGUOUS: 0 (0%)

---

*Part of the graphify knowledge wiki. See [index](index.md) to navigate.*