# REPORT - T5a extract device/emulation (v2.39.6)

Date: 2026-10-29. Branch: `feat/os-matrix-device-split`. Base: `main` @ `a9fdb78`.

## Scope

First browser/actions slice, move-only:

```text
lib/os-matrix/browser.mjs
  OS_DP
  DEVICE_PRESETS, DEVICE_SUITES, ALIAS_DEV
  resolveDevicePreset
  applyOsDeviceEmulation
  clearOsDeviceEmulation
  platformProbeExpr
  monkeyInteractiveProbeExpr
```

`lib/os-matrix.mjs` imports the probe it still uses and re-exports the module
with `export *`, so existing imports from `os-matrix`/`tools-extras` are
unchanged.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- 637 tests
- device preset API and tool behavior

## Verification

```text
node --test test/unit/captcha-2captcha.test.mjs -> 24 passed
npm run gate                                     -> 12/12
size-budget: total lib 262.2KB / 266KB
```

## Size

- `lib/os-matrix/browser.mjs`: 16.6KB raw / 5.2KB gzip
- `lib/os-matrix.mjs`: 100.0KB -> 83.9KB raw
- total lib: 262.0KB -> 262.2KB gzip (+0.2KB; 3.8KB headroom)

## Package

- v2.39.6, **72** files, **389863** bytes, unsigned,
  SHA-256 `9265283a78c114bf41b4183ce62ce1aded359e46a8984548f98e6302a455d47c`.

## Next

T5b: extract audit modules (auth/storage/performance/diagnostics/UI) into
`lib/os-matrix/audits.mjs`; keep `evalCdp` local until T5c.
