# REPORT - T1 extract GeeTest slider probe (v2.39.1)

Date: 2026-10-29. Branch: `feat/captcha-split-probe`. Base: `main` @ `3fa123b`.

## Scope

First module-boundary task for the extension, no behavior change:

- move `geeTestSliderProbeExpression()` out of `lib/os-matrix.mjs`;
- new `lib/captcha/probe/geetest.mjs`;
- new `lib/captcha/probe/index.mjs` and `lib/captcha/index.mjs` public facades;
- `lib/os-matrix.mjs` imports the function for `challenge_shot` and re-exports it,
  so existing callers keep working.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- 637 tests
- `geeTestSliderProbeExpression` exported from `lib/os-matrix.mjs`
- new public import path `lib/captcha/index.mjs`

## Verification

```text
node --test test/unit/captcha-2captcha.test.mjs  -> 24 passed
npm run gate                                      -> 12/12
size-budget: total lib 261.7KB / 262KB
```

The T158 test now also asserts that the captcha facade returns the same probe
string as the legacy `os-matrix` export.

## Size

- `lib/captcha/probe/geetest.mjs`: 4.5KB raw / 2.1KB gzip
- `lib/os-matrix.mjs`: 117.4KB -> 114.3KB raw
- total lib: 261.5KB -> 261.7KB gzip (+0.2KB, within budget)

## Package

- v2.39.1, **65** files, **385590** bytes, unsigned,
  SHA-256 `acd7991913a20d2b0eda8b0c72e894bc72780f3f5c916582732b60d45f6335cb`.

## Next

T2: extract `xCaptcha` probe into `lib/captcha/probe/xcaptcha.mjs`, keeping the
same facade and budget gate.
