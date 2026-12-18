# AGENTS.md - module os-matrix

## Purpose

Device presets/emulation and audit layer: auth/OTP, storage, performance,
diagnostics, UI/UX, CSS auto-fix, auto-QA. `lib/os-matrix.mjs` is a facade.

## Owned paths

```text
lib/os-matrix.mjs          (integrator-only facade)
lib/os-matrix/browser.mjs
lib/os-matrix/audits.mjs
lib/os-matrix/eval.mjs
```

## Public API

Frozen in `docs/public-api.json`; `lib/os-matrix.mjs` is the compatibility
facade. Do not remove exports.

## Forbidden

```text
lib/captcha/**
lib/ai/**
lib/tools.js
package.json, manifest.json, scripts/gate.mjs
```

## Test

```powershell
node --test test/unit/phase-k-responsive-mcp.test.mjs
node --test test/unit/tools.test.mjs
node scripts/audit-modules.mjs --check
npm run gate -- --no-tests
```

## Budget

- Total lib gzip cap 266KB; current 264.3KB.
- `browser.mjs` ~16.6KB; `audits.mjs` ~35KB.
- Keep `evalCdp` in `eval.mjs`; no new CDP helper in audits.

## Context pack

Read only: this file, `docs/MODULE-CONTRACTS.md` (`os-matrix`), the one module
file being changed, and the owning test. Never read the captcha/AI trees.
