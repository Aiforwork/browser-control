# AGENTS.md - module claude

## Purpose

Claude parity helpers: prompt/JS sanitizers, session images, plan/domain guard,
GIF recorder, indicator, shortcuts, computer/batch execution, emulation.

## Owned paths

```text
lib/claude-parity.mjs
lib/claude/sanitize.mjs
lib/claude/session.mjs
lib/claude/plan.mjs
lib/claude/gif.mjs
test/unit/phase-n-claude-parity.test.mjs
```

## Public API

`lib/claude-parity.mjs` exports 26 names; see `docs/public-api.json`. Do not
add/remove exports.

## Forbidden

```text
lib/ai-studio.mjs
lib/ai/**
lib/captcha/**
lib/os-matrix/**
lib/tools.js
package.json, manifest.json, scripts/gate.mjs
```

## Test

```powershell
node --test test/unit/phase-n-claude-parity.test.mjs
node scripts/audit-modules.mjs --check
npm run gate -- --no-tests
```

## Budget

- 637 tests, 47 tools, 6 permissions.
- Total lib gzip cap: 266KB (current 264.3KB).
- Largest owned file: `lib/claude-parity.mjs` ~44.7KB.

## Context pack

Read only: this file, `docs/MODULE-CONTRACTS.md` (`claude-parity`), the one
module file being changed, the parity test. No repo-wide scan.
