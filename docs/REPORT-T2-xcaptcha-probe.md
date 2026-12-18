# REPORT - T2 extract xCaptcha probe (v2.39.2)

Date: 2026-10-29. Branch: `feat/captcha-split-xcaptcha`. Base: `main` @ `4d7ead4`.

## Scope

Second captcha module-boundary task, no behavior change to the answer flow:

- new `lib/captcha/probe/xcaptcha.mjs` with `xCaptchaProbeExpression()`;
- probe reports `#_2cFrame2` readiness, `.cell` count, `button.primary` state and
  sprite background length without clicking;
- `lib/captcha/probe/index.mjs` re-exports it;
- `lib/os-matrix.mjs` imports it, uses it before the xCaptcha answer, and
  re-exports it for compatibility.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- 637 tests
- existing xCaptcha answer behavior

New public path:

```js
import { xCaptchaProbeExpression } from "./lib/captcha/index.mjs";
```

## Verification

```text
node --test test/unit/captcha-2captcha.test.mjs  -> 24 passed
npm run gate                                      -> 12/12
size-budget: total lib 261.9KB / 262KB
```

## Size

- `lib/captcha/probe/xcaptcha.mjs`: 0.6KB raw / 0.4KB gzip
- `lib/os-matrix.mjs`: 114.3KB -> 113.6KB raw
- total lib: 261.7KB -> 261.9KB gzip (+0.2KB, within 262KB)

Only 0.1KB headroom remains for T3/T4; measure before adding code.

## Package

- v2.39.2, **66** files, **386348** bytes, unsigned,
  SHA-256 `93763b3b72f7fd8ce5526a248f6d7af080793d25e7eeedd35153c52d96dc1b72`.

## Next

T3: extract solve/2captcha into `lib/captcha/solve/` and keep the facade.
