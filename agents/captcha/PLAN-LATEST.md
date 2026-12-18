# CAPTCHA harness — current plan

Owner: `captcha-harness-engineer` (lane `captcha-platform`).
Updated: 2026-10-31. This file is the plan the preflight gate reads; edit it
before editing product code.

## Plan

1. Keep the existing `test/live/captcha-demo-e2e.mjs` as the single live
   harness. Do not port the dirty primary-tree copy: it predates PR #75 and
   regresses the retry, browser pin and pacing work.
2. Pace Gemini **before** `challenge_shot`, not after the answer. A stale
   screenshot produces a token for a challenge that is already gone; the
   retry then looks like a solver failure.
3. Fail fast with a typed error (`E_GEMINI`, `E_PANEL_CLOSED`, `E_RATE_LIMIT`)
   and re-ask only when `challengeId` changed. No OCR fallback while a Gemini
   key is configured — mixing backends makes evidence ambiguous.
4. Target 1 (reCAPTCHA v2 demo): when the checkbox ref is absent, continue
   with the image grid instead of throwing `E_REF_NOT_FOUND`.
5. Evidence must carry per-step `startedAt`, `durationMs`, attempt count and a
   masked token. `scripts/evidence-audit.mjs` rejects records that claim a
   pass without measurable work.
6. Every repeatable loop (diagnose, audit, context selection, browser smoke)
   is a script so a subagent cannot re-invent it; the lane guard enforces the
   script boundaries.
7. Target 3 (`login-google-xcaptcha`): the page loads with no captcha widget;
   clicking Google is what opens the xCaptcha gate (t3-run3). `gate` keeps the
   20s union wait, then passes with `{xcaptchaFrame:null, recaptchaAnchor:false,
   deferred:true}` when a visible Google control and at least one input exist,
   so `click-google-open` and `solve-gate` own the gate. No Google control
   keeps `E_NO_GATE` with `googleControl:false`.

## Files

Editable by this lane:

- `test/live/captcha-demo-e2e.mjs` — the live harness (only file with the 3 targets).
- `scripts/captcha-*.mjs` — eval, diag and captcha helpers.
- `scripts/preflight.mjs`, `scripts/evidence-audit.mjs`,
  `scripts/context-pack.mjs`, `scripts/browser-smoke.mjs`,
  `scripts/lane-guard-core.mjs` — orchestration tools added in this wave.
- `agents/captcha/**` — plan, research, lanes, orchestration notes.
- `skills/captcha-orchestration/**` — repeatable workflow skill.

Forbidden in this lane (owned by integrator):

- `lib/**`, `mcp/**`, `manifest.json`, `package.json`, `agents/registry.json`,
  `agents/lanes.json`, `docs/captcha/AGENT-ERRORS.md`, `.github/**`,
  `.githooks/**`.

## Test

1. Offline self-tests:
   `node scripts/agent-policy.mjs --self-test`,
   `node scripts/agent-run.mjs --self-test`,
   `node scripts/preflight.mjs --self-test`,
   `node scripts/evidence-audit.mjs --self-test`,
   `node scripts/context-pack.mjs --self-test`,
   `node scripts/browser-smoke.mjs --self-test`,
   `node scripts/lane-guard-core.mjs --self-test`.
2. Unit suite: `node --test "test/**/*.test.mjs"`.
3. Gate: `node scripts/gate.mjs`.
4. Live: `node scripts/browser-smoke.mjs --browser oc10f7a8bbd2b8` (scratch
   tab, closes itself), then target-3 twice, then full 3/3 twice via
   `node scripts/captcha-eval.mjs --json D:/backup/captcha-eval.json`.

## Evidence

- `bench/captcha-eval.json` (strict wrapper) plus `bench/captcha-eval.log`.
- `D:/backup/captcha-eval.json` for runs outside the repo.
- `node scripts/captcha-diag.mjs --log <log>` prints only failure lines from a
  long diagnostic log.
- A green claim requires `evidence-audit` to report zero flags and the strict
  wrapper to print `PASS eval: 3/3 targets`.

## Status 2026-10-31 (live)

- Target 1 `recaptcha-v2` and target 2 `xcaptcha-demo` unchanged.
- Target 3 `login-google-xcaptcha` is **blocked by the page, not the harness**.
  Evidence `D:/backup/t3-run6.json`, `t3-run7.json`:
  - the login page loads with no captcha widget; clicking
    `Đăng nhập bằng Google` leaves the form unchanged (screenshot
    `D:/backup/xcaptcha-fail-1793427325771.png`);
  - the xCaptcha anchor frame resolves to `https://2captcha.com` with a
    zero-size `#checkbox` (`checkbox_not_visible`) and the challenge frame has
    an opaque origin with no grid, so 20 attempts over 35s read `cells:0`.
- The harness now records `evidence.detail` and a failure screenshot, and it
  does not turn a missing gate into a pass. `E_NO_GATE` is deferable only when
  a visible Google control and inputs exist; otherwise the step still fails.
- Open question for the next run: does the Google button open a popup tab that
  the harness does not follow? `t3-run7` shows no new viewport state in the
  original tab, so the popup path must be checked before any lib change.
- Target 1 `recaptcha-v2` also failed live on 2026-10-31: the demo page renders
  but the reCAPTCHA iframe never appears (`E_NO_WIDGET` after 30s, screenshot
  `D:/backup/step-fail-1793427871358.png`). The page shows the V2 placeholder
  only, so third-party widget rendering is the blocker, not the harness.
- Until a reCAPTCHA/xCaptcha widget renders in the pinned browser, the strict
  3/3 eval cannot be green. Every failure now carries `evidence.detail` and a
  screenshot path so the next attempt starts from facts.
