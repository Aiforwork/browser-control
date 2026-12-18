# REPORT - T7.5 tools core split (v2.39.14)

Date: 2026-10-29. Branch: `chore/tools-format`. Base: `9c26e43`.

## T7.5a - format experiment: rejected

`lib/tools.js` is 29 physical lines; line 28 alone is **47,531 chars**
(`registerTools` + all core handlers). Prettier 3.6.2 produced 2,109 lines:

```text
before: 49,819 bytes raw / 15,486 gzip
after:  69,594 bytes raw / 17,985 gzip
delta: +19,775 raw / +2,499 gzip
```

That would push total lib over 266KB (264.2 + 2.5 > 266). The experiment was
discarded; `tools.js` was not reformatted.

## T7.5b - core helper split

Moved the 621-char helper preamble out of the monolith:

```text
lib/tools-core.js
  TOOLS, te
  a (retry probe timeout)
  L (retry probe label)
  j() URL normalize
  v() URL origin+path normalize
  V() selector/ref/element index check
```

`lib/tools.js` imports these and re-exports only `TOOLS` and `te`, preserving
its public API.

## Contract

- `TOOLS`, `registerTools`, `te` unchanged.
- 47 tools / 47 mapped actions still pass.
- 637 tests.
- New module added to public API snapshot only.

## Verification

```text
public-api: 86 modules, 637 exports, no drift
cycles: 0
gate: 13/13
size: 264.3KB / 266KB
```

## Size

- `lib/tools.js`: 48.7KB -> 48.1KB raw (15.2 -> 15.0KB gzip)
- `lib/tools-core.js`: 0.7KB raw / 0.4KB gzip
- total lib: 264.2 -> 264.3KB gzip (+0.1KB)
- largest: `lib/tools.js` 48.1KB

## Package

- v2.39.14, ****96** files, **406163** bytes, unsigned,
  SHA-256 `2df874281eb9a108c84f3f6aaba8bf469c4a73dafe0e8234faec7250f665b659`.

## Remaining

The 47.5KB `registerTools` body cannot be split move-only while preserving the
266KB cap. Next safe step is a dedicated AST-based handler extraction with
targeted tests, not a formatting PR. Until then, `lib/tools.js` stays minified
and frozen except for `tools-core.js` helpers.
