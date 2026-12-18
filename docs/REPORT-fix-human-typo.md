# REPORT - fix human typoRate:0 flake (v2.39.3)

Date: 2026-10-29. Branch: `fix/human-typo-rate-zero`. Base: `main` @ `772fc4c`.

## Problem

`test/unit/human.test.mjs` T74.6 intermittently failed on CI:

```text
typeRes.data.human.keys expected 2, actual 4
```

Cause: `buildTypingSchedule(..., { profile:"realistic" })` defaults `typoRate` to
`0.02`. Passing `typoRate:0` was treated as falsy and fell back to `0.02`, so a
random typo + Backspace + corrected char produced 3 schedule entries for one
character (2 keys -> 4 keys).

This was a real option bug, not just a test timing issue.

## Fix

- `buildTypingSchedule` no longer defaults `typoRate` in the destructuring.
- If `typoRate` is undefined, keep the old behavior: `0.02` for
  `profile:"realistic"`, else `0`.
- If explicitly provided (including `0`), honor it.

## Test

- T74.6 calls `type` with `typoRate:0`.
- Adds an assertion that `buildTypingSchedule("hi",{profile:"realistic",typoRate:0}).length === 2`.

## Verification

```text
node --test test/unit/human.test.mjs -> 8 passed
npm run gate                         -> 12/12, 637 tests, 261.9KB/262KB
```

## Package

- v2.39.3, **66** files, **386732** bytes, unsigned,
  SHA-256 `5eec88e971f6d6cf86982cf40c3697ef797b521a4025fc5c5ab561a27db0f32f`.

## CI

The fix is verified by the self-hosted Windows gate (the old flake was observed
there twice). No version/permission/tool changes.
