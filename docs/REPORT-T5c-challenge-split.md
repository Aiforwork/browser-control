# REPORT - T5c extract challenge engine (v2.39.8)

Date: 2026-10-29. Branch: `feat/captcha-challenge`. Base: `main` @ `cdd98cc`.

## Scope

Final os-matrix split, move-only:

```text
lib/captcha/challenge.mjs
  collectBotDetectionExpression
  probeChallengeGrid
  ensureTabAwake
  domClickChallengeTarget
  captureChallengeShot
  executeSolveChallenge
  withTimeout / challengeFrameContextId
```

`lib/os-matrix.mjs` is now a pure facade (430 bytes) re-exporting:

- `lib/os-matrix/browser.mjs` (device/emulation)
- `lib/os-matrix/audits.mjs` (auth/storage/perf/diagnostics/UI/auto-fix)
- `lib/captcha/challenge.mjs`
- `lib/captcha/probe|solve|answer` facades

`lib/captcha/index.mjs` also re-exports the challenge module.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- 637 tests
- public `os-matrix` import surface
- challenge behavior and 2Captcha/vision flow

The T162 source assertion now reads `lib/captcha/challenge.mjs` instead of the
facade and additionally checks the captcha facade re-export.

## Verification

```text
node --test test/unit/captcha-2captcha.test.mjs -> 24 passed
npm run gate                                     -> 12/12
size-budget: total lib 261.9KB / 266KB
```

## Size

- `lib/captcha/challenge.mjs`: 48.2KB raw / 14.3KB gzip
- `lib/os-matrix.mjs`: 48.9KB -> 0.43KB raw
- total lib: 262.3 -> 261.9KB gzip (-0.4KB; 4.1KB headroom)

## Package

- v2.39.8, **75** files, **391508** bytes, unsigned,
  SHA-256 `e36d45a66e8447ef5cf25d3ed5dc6e85b884ad81dc491586d67051aba1f2586a`.

## Next

T6/T7: split `lib/ai-studio.mjs` (235KB) by feature behind the existing facade.
