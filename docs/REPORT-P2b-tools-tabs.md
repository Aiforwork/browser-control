# REPORT - P2b tabs tool context pilot (v2.39.16)

Date: 2026-10-29. Branch: `feat/tools-context`. Base: `242a67a`.

## Scope

P2b pilot: prove a `TOOLS.set` handler can move out of the 47.5KB
`registerTools` body with an explicit context object while preserving tool
order and behavior.

Moved four handlers into `lib/tools/tabs.js`:

```text
tabs_list
tabs_activate
tabs_close
tabs_lease
```

Each receives only its dependencies:

```js
registerTabsList({ TOOLS, q })
registerTabsActivate({ TOOLS, o, O, bool, _b })
registerTabsClose({ TOOLS, o, M, te, E, store, leases, _N })
registerTabsLease({ TOOLS, leases, N, o, O, M, store, num })
```

`tabs_open` stays in `registerTools` because it needs the larger navigation
context; it is the next P2c candidate.

## Contract

- 47 tools / 47 mapped actions unchanged.
- 3 public exports from `lib/tools.js` unchanged.
- Tool registration order preserved.
- Public API snapshot refreshed for one new module.

## Verification

```text
tools.test: 637 suite green (targeted tools test passed)
public-api: 87 modules, 641 exports, no drift
cycles: 0
gate: 13/13
size: 264.5KB / 280KB
```

## Size

- `lib/tools.js`: 48.1KB -> 47.0KB raw
- `lib/tools/tabs.js`: 1.7KB raw / 0.8KB gzip
- total lib: 264.3 -> 264.5KB gzip (+0.2KB)

## Package

- v2.39.16, ****97** files, **407179** bytes, unsigned,
  SHA-256 `03d34cc53dc8972bbd4e9e449522e8a41392f821d186729e3aeb3c2b86a7b39e`.

## Next

P2c: extract `tabs_open` plus the navigation group (`navigate*`, `wait_for`,
`handle_dialog`) behind a shared navigation context.
