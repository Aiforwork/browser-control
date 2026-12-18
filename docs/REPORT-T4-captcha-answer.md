# REPORT - T4 extract challenge grid/answer helpers (v2.39.5)

Date: 2026-10-29. Branch: `feat/captcha-split-answer`. Base: `main` @ `f684aa5`.

## Scope

Move-only split of the pure challenge grid/answer helpers:

```text
lib/captcha/answer/
  index.mjs       re-export
  grid.mjs        buildChallengeGridProbeExpression, mapChallengeTiles,
                  geometricGridFromRect, CHALLENGE_CHECKBOX_SELECTORS
  cache.mjs       makeChallengeId, rememberChallenge, takeChallenge,
                  CHALLENGE_CACHE, CHALLENGE_TTL_MS
```

Kept in `os-matrix.mjs` because they depend on its internal `evalCdp` /
`ensureTabAwake`:

- `probeChallengeGrid`
- `domClickChallengeTarget`
- `captureChallengeShot`

`lib/os-matrix.mjs` imports the helpers it uses and re-exports
`lib/captcha/answer/index.mjs`, so existing tests/callers are unchanged.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- 637 tests
- `os-matrix` import surface
- new public path `lib/captcha/index.mjs`

## Verification

```text
node --test test/unit/captcha-2captcha.test.mjs -> 24 passed
npm run gate                                     -> 12/12
size-budget: total lib 262.0KB / 262KB (zero headroom)
```

The geometric-grid test now also checks the captcha facade re-export.

## Size

- `lib/captcha/answer/grid.mjs`: 3.3KB raw / 1.5KB gzip
- `lib/captcha/answer/cache.mjs`: 1.0KB raw / 0.5KB gzip
- total lib: 261.8KB -> **262.0KB** gzip

**Zero headroom remains.** T5/T6 cannot add module overhead without either
removing comments/duplication or a measured budget increase.

## Package

- v2.39.5, **71** files, **388911** bytes, unsigned,
  SHA-256 `69eb39fc793ef66a1cc071ecaca506dbc79781ce85fbee1fce84d69e394e2167`.

## Next

T5 browser/actions split. Measure first; if the move adds any gzip, stop and
decide between trimming and a documented budget change before merging.
