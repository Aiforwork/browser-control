# REPORT - T7.1 split AI automation (v2.39.10)

Date: 2026-10-29. Branch: `feat/ai-automation-split`.
Base: `0338b1d` (Phase 0 guardrails).

## Scope

Move-only split of `lib/ai/automation.mjs` (57.7KB) behind a facade:

```text
lib/ai/dom-actions.mjs        inspectPageDomForAgent, dispatchHumanBezierClick
lib/ai/automation-skills.mjs  email, CAPTCHA, upload, model switch
lib/ai/browser-actions.mjs    replaceAllContentOnTab, executeBrowserActionsOnTab
lib/ai/automation.mjs         facade only
```

Dependency direction:

```text
browser-actions -> automation-skills -> dom-actions
browser-actions -> office
```

No reverse imports, no cycle.

## Contract

- 42 `ai-studio` exports unchanged.
- 47 tools / 6 permissions.
- 637 tests.
- New modules added to `docs/public-api.json` (snapshot refresh only).

## Verification

```text
public-api: 74 modules, no drift after snapshot update
import graph: 0 cycles
captcha targeted: 24/24
gate: 13/13
size: 263.5KB / 266KB
```

## Size

- `lib/ai/automation.mjs`: 57.7KB -> 0.1KB facade
- `lib/ai/browser-actions.mjs`: 21.6KB raw / 6.1KB gzip
- `lib/ai/automation-skills.mjs`: 27.6KB raw / 8.0KB gzip
- `lib/ai/dom-actions.mjs`: 8.8KB raw / 3.1KB gzip
- total lib: 263.0 -> 263.5KB gzip (+0.5KB)

## Package

- v2.39.10, **84** files, **399774** bytes, unsigned,
  SHA-256 `88c00d0fdbebc2cd43434b308f4f47e3ae12918f05dc1c3bedf4f0baf2fcfd01`.

## Next

T7.2: split `lib/ai/ui.mjs` (51.9KB) into showcase/tab-group and
side-panel/dock modules.
