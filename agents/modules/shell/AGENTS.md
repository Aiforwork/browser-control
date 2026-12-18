# AGENTS.md - module shell

## Purpose

Extension shell: service worker, popup control center, manifest, packaging
boundary.

## Owned paths

```text
background.js
popup.js
popup.html
popup.css
lib/popup-helpers.js
```

## Forbidden

```text
lib/ai/**
lib/captcha/**
lib/os-matrix/**
lib/tools.js
mcp/**
package.json, manifest.json, scripts/gate.mjs
```

## Test

```powershell
node --test test/unit/popup.test.mjs test/unit/popup-helpers.test.mjs
node scripts/gate.mjs
```

## Budget

- 47 tools / 6 permissions.
- Total lib gzip cap 266KB; current 264.3KB.
- No inline scripts in popup.html (MV3 CSP).
- `popup.js` is ~72.5KB; split only with a dedicated task.

## Context pack

Read only: this file, the one shell file being changed, the owning popup test,
and `docs/MODULE-CONTRACTS.md` (`ui` section). No repo-wide scan.
