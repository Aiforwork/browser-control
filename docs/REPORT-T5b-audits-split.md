# REPORT - T5b extract audits (v2.39.7)

Date: 2026-10-29. Branch: `feat/os-matrix-audits`. Base: `main` @ `7a32b71`.

## Scope

Move-only split of the audit layer:

```text
lib/os-matrix/eval.mjs      shared evalCdp Runtime.evaluate helper
lib/os-matrix/audits.mjs
  collectAuthStateExpression
  auditAuthState, extractOtp
  auditStorage
  auditPerformance
  auditDiagnostics + diagBaselines
  layoutProbeExpr, auditUiUx
  buildCssPatchText, buildUnifiedGitDiff
  applyLiveCssFix, rollbackLiveCssFix
  auditAutoFix, auditAutoQa
```

`collectBotDetectionExpression`, challenge probe/click/capture and
`executeSolveChallenge` stay in `os-matrix.mjs` until T5c.

`lib/os-matrix.mjs` imports `evalCdp` and re-exports both new modules, so
existing imports from `os-matrix` and `tools-extras` are unchanged.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- 637 tests
- public exports
- `lib/captcha/*` facade unchanged

## Verification

```text
node --test test/unit/captcha-2captcha.test.mjs -> 24 passed
npm run gate                                     -> 12/12
size-budget: total lib 262.3KB / 266KB
```

## Size

- `lib/os-matrix.mjs`: 83.9KB -> 48.9KB raw (25.2 -> 14.6KB gzip)
- `lib/os-matrix/audits.mjs`: 35.0KB raw / 11.4KB gzip
- `lib/os-matrix/eval.mjs`: 0.3KB raw / 0.2KB gzip
- total lib: 262.2 -> 262.3KB gzip (+0.1KB; 3.7KB headroom)

## Package

- v2.39.7, **74** files, **391291** bytes, unsigned,
  SHA-256 `86a551b708794a50e3a270f2ed172e8c7bb3cf76c58fc3308282e79eaf692a37`.

## Next

T5c: move `evalCdp` consumers (`probeChallengeGrid`, `ensureTabAwake`,
`domClickChallengeTarget`, `captureChallengeShot`, `executeSolveChallenge`) into
`lib/captcha/challenge.mjs`, keeping the `os-matrix` facade.
