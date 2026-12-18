# REPORT - T3 extract 2Captcha solver (v2.39.4)

Date: 2026-10-29. Branch: `feat/captcha-split-solve`. Base: `main` @ `570f81a`.

## Scope

Third captcha module-boundary task, move-only:

- moved the 2Captcha pure/orchestration block from `lib/os-matrix.mjs` to
  `lib/captcha/solve/twocaptcha.mjs`;
- added `lib/captcha/solve/index.mjs` and re-exported it from
  `lib/captcha/index.mjs`;
- `lib/os-matrix.mjs` imports the helpers it still uses and re-exports the block
  (`export * from "./captcha/solve/index.mjs"`), so callers/tests are unchanged.

Moved exports:

- `maskCaptchaSecret`
- `resolveTwoCaptchaConfig`
- `planTwoCaptchaRequest`
- `parseTwoCaptchaResponse`
- `buildTwoCaptchaInjectExpression`
- `solveWithTwoCaptcha`
- `TWO_CAPTCHA_IN_URL`, `TWO_CAPTCHA_RES_URL`, `CAPTCHA_CONFIG_STORAGE_KEY`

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
size-budget: total lib 261.8KB / 262KB
```

The mask test now also checks the captcha facade re-export.

## Size

- `lib/captcha/solve/twocaptcha.mjs`: 8.6KB raw / 3.0KB gzip
- `lib/os-matrix.mjs`: 113.6KB -> 104.9KB raw
- total lib: 261.9KB -> 261.8KB gzip (fits, 0.2KB headroom)

## Package

- v2.39.4, **68** files, **387666** bytes, unsigned,
  SHA-256 `b1017b78c8cef2b82153193f92e0d7ccd61181eb4b791125a5a824c5cab3fecc`.

## Next

T4: extract answer/grid/coordinates into `lib/captcha/answer/`; budget is still
tight, so move-only and measure before adding code.
