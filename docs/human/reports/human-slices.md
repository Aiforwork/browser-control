# human-slices — worker report

Transcribed by the integrator from the worker handoff (2026-10-30).

Branch `feat/human-slices`, head `8f9bbe0`, base `0eab843`. Worktree clean; no
PR/merge/rebase performed by the worker.

## Commits

| Commit | Change | Guard |
|---|---|---|
| `cae9afb` | split pointer+typing into `lib/human/`, add core test | 3 files / 156 lines |
| `706cd53` | add `touch.mjs`, `scroll.mjs`, `index.mjs` | 3 / 11 |
| `5ac30c4` | `lib/human.js` -> re-export facade + index parity test | 2 / 11 |
| `739ad50` | add `lib/tools/{pointer,keyboard,scroll}.js` | 3 / 12 |
| `8f9bbe0` | register hover/press_key/scroll from slices in `lib/tools.js` | 1 / 4 |

## Files

`lib/human.js` (facade only), `lib/human/{index,pointer,typing,touch,scroll}.mjs`,
`lib/tools.js`, `lib/tools/{pointer,keyboard,scroll}.js`,
`test/unit/human-core.test.mjs`.

- 14 original human exports preserved as functions.
- Handlers copied byte-identically from `HEAD:lib/tools.js`; closures passed
  explicitly, no globals.
- Registration order unchanged: `hover` before `set_value`, `press_key` after it,
  `scroll` before `screenshot`.
- `lib/tools.js` exports exactly `TOOLS, registerTools, te`; 27,937 B -> 25,094 B.

## Evidence

```text
node --test test/unit/human-core.test.mjs   -> 6/6
node --test test/unit/human.test.mjs        -> 8/8
node --check (11 changed files)             -> clean
tools 47 <-> protocol.js 47                 -> no drift
audit-modules                               -> 98 modules, 0 cycles
gzip (lib *.js|*.mjs, level 9)              -> 264.896 -> 265.495 KB (+0.599 KB)
```

## Known gaps

- `docs/human/reports/human-slices.md` was blocked by a lane contradiction
  (`docs/**` forbidden vs report allowed); fixed by the integrator.
- `docs/public-api.json` must be refreshed by the integrator (8 new modules, no
  removed/renamed export).
- `lib/human/scroll.mjs` is an intentional placeholder: no scroll primitive
  existed in `human.js`.
- One line-clamp expression is duplicated in `typing.mjs` and `touch.mjs` to keep
  slices independent.
- Full suite / gate / package were not run by the worker (lane rule).

## Next

`human-pointer`, then `human-scroll` and `human-keyboard`, after this branch is
merged.
