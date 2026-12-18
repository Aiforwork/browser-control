# REPORT - T7.3 split Claude parity (v2.39.12)

Date: 2026-10-29. Branch: `feat/claude-parity-split`. Base: `183698f`.

## Scope

Move-only split of `lib/claude-parity.mjs` (68.4KB):

```text
lib/claude/sanitize.mjs   prompt-injection sanitizer + JS secret scrubber
lib/claude/session.mjs    session images + cursor positions
lib/claude/plan.mjs       domain guard + plan state
lib/claude/gif.mjs        GIF encoder/recorder
lib/claude-parity.mjs     remaining indicator/computer/shortcut/emulate code + facade
```

`PLAN_STATE` is exported from the plan module for `auditPromptInjection`, but
`claude-parity` re-exports only the three public plan functions, so its 26
exports are unchanged.

## Verification

```text
old/new claude-parity exports: 26/26, no missing/extra
phase-n claude-parity: 6/6
public-api: 81 modules, no drift after snapshot update
cycles: 0
gate: 13/13
size: 264.1KB / 266KB
```

## Size

- `lib/claude-parity.mjs`: 68.4KB -> 44.7KB raw / 12.8KB gzip
- `lib/claude/sanitize.mjs`: 2.8KB / 1.2KB
- `lib/claude/session.mjs`: 1.8KB / 0.7KB
- `lib/claude/plan.mjs`: 4.1KB / 1.3KB
- `lib/claude/gif.mjs`: 16.5KB / 5.0KB
- total lib: 263.6 -> 264.1KB gzip (+0.5KB)

## Package

- v2.39.12, ****91** files, **403271** bytes, unsigned,
  SHA-256 `28904eee72364a672eaedef2a1c2bbf91cc80c232aee017add691bd0442d2284`.

## Next

T7.4: split `lib/ai/chat.mjs` with an explicit dependency bridge, or split
`lib/tools.js` / `popup.js` first.
