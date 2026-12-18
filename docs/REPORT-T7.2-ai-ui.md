# REPORT - T7.2 split AI UI (v2.39.11)

Date: 2026-10-29. Branch: `feat/ai-ui-split`. Base: `6d679e5`.

## Scope

Move-only split of `lib/ai/ui.mjs` (51.9KB):

```text
lib/ai/ui-models.mjs     SIDE_PANEL_MODELS
lib/ai/ui-showcase.mjs   getShowcaseInteractiveCards + runTabGroupSkill
lib/ai/ui-sidepanel.mjs  runSidePanelDockSkill
lib/ai/ui.mjs            facade
```

No reverse imports. `ui-sidepanel` imports only `ai-provider` and `ai/state`.

## Contract

- 42 `ai-studio` exports unchanged.
- 47 tools / 6 permissions / 637 tests.
- Public API snapshot refreshed for 3 new modules.

## Verification

```text
public-api: 77 modules, no drift
cycles: 0
captcha targeted: 24/24
gate: 13/13
size: 263.6KB / 266KB
```

## Size

- `lib/ai/ui.mjs`: 51.9KB -> 0.1KB facade
- `lib/ai/ui-models.mjs`: 1.9KB raw / 0.7KB gzip
- `lib/ai/ui-showcase.mjs`: 7.0KB raw / 2.9KB gzip
- `lib/ai/ui-sidepanel.mjs`: 43.0KB raw / 10.1KB gzip
- total lib: 263.5 -> 263.6KB gzip (+0.1KB)

## Package

- v2.39.11, ****87** files, **400909** bytes, unsigned,
  SHA-256 `1cd8de7e17172ae8b043056cc300befcd58731bb904b067f6e385493857a40fb`.

## Next

T7.3: split `lib/claude-parity.mjs` (68.4KB).
