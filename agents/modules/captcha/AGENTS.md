# AGENTS.md - module captcha

## Purpose

GeeTest v3/v4, xCaptcha, challenge grid/answer, host-LLM shot loop, and
2captcha fallback.

## Public API (must stay stable)

Compatibility facades:

- `lib/os-matrix.mjs`
- `lib/captcha/index.mjs`

Frozen exports are in `docs/public-api.json`. Key entrypoints:

- `executeSolveChallenge(cdp, tabId, args, opts)`
- `probeChallengeGrid(cdp, tabId, opts)`
- `captureChallengeShot(cdp, tabId, grid, opts)`
- `domClickChallengeTarget(cdp, tabId, target, sessionId)`
- `rememberChallenge(tabId, grid)` / `takeChallenge(tabId, challengeId)`
- `geeTestSliderProbeExpression()` / `xCaptchaProbeExpression()`

## Owned paths

```text
lib/captcha/**
lib/os-matrix.mjs        (facade only)
test/unit/captcha-2captcha.test.mjs
agents/modules/captcha/AGENTS.md
```

## Module map

| File | Responsibility |
|---|---|
| `lib/captcha/probe/` | GeeTest + xCaptcha DOM probes |
| `lib/captcha/solve/` | 2captcha API solver |
| `lib/captcha/answer/` | grid geometry + challenge cache |
| `lib/captcha/challenge.mjs` | bot probe, click/capture, solve loop |
| `lib/captcha/index.mjs` | public captcha facade |

## Forbidden

- `lib/ai/**`, `lib/ai-studio.mjs`
- `background.js`, `popup.js`
- `mcp/src/index.js`
- `manifest.json`
- `scripts/gate.mjs` and `docs/public-api.json` without an intentional
  API-change task

## Test

```powershell
node --test test/unit/captcha-2captcha.test.mjs
node scripts/check-public-api.mjs
node scripts/audit-modules.mjs --check
node scripts/gate.mjs
```

## Budget

- 47 tools, 6 permissions.
- **637 tests**.
- Total lib gzip <= **266KB**; current 263.0KB.
- `lib/captcha/challenge.mjs`: 48.2KB raw / 14.3KB gzip.
- No new challenge state outside `lib/captcha/answer/cache.mjs`.

## Context pack

Read only:

1. this file
2. `docs/MODULE-CONTRACTS.md` (`captcha/challenge` section)
3. the one `lib/captcha/*` file being changed
4. `test/unit/captcha-2captcha.test.mjs`
5. `docs/REPORT-T5c-challenge-split.md` only when touching the challenge split

Output: plan <= 200 words, files changed, targeted test, gate, gzip delta.
