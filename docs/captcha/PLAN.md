# Captcha Demo E2E - Plan and Scope

Status: active. Coordinator: OpenCode. Runtime model: `opencode/deepseek-v4.1-flash`.
Branch: `feat/captcha-demo-e2e`. Base: `main @ a5bc1c2` (v2.39.18).

## Goal

Make the extension solve three public demo targets end-to-end, with a
repeatable, transparent eval:

1. `https://2captcha.com/vi/demo/recaptcha-v2`
   - real Google reCAPTCHA v2 widget
   - success requires a real token and the page's own `Kiểm tra` success state
2. `https://xcaptcha.com/app/demo`
   - `Text and Click captcha v.2` (2-of-8 pair, cross-origin widget)
   - success requires the widget token/validation and the demo login result
3. `https://2captcha.com/vi/auth/login`
   - click `Đăng nhập bằng Google`
   - solve the xCaptcha text/click pair that appears before Google
   - success stops at the Google account chooser; no Google password is ever requested

An eval is PASS only when all three targets pass. A skipped paid step, a
checkbox-only result, or a token without page verification is FAIL.

## Non-negotiable constraints

- No fake tokens, no bypass of the page's own verification, no credential capture.
- No secret in source, logs, screenshots, eval JSON, or commit messages.
- Paid solver usage only when the caller explicitly provides a key/config.
- No direct push to `main`; no force push; no merge by workers.
- `lib/tools.js` remains frozen. `package.json`, `manifest.json`, `README.md`,
  `docs/public-api.json`, `scripts/gate.mjs`, and shared tests are integrator-only.
- One lane = one writer = one worktree = one branch. Max 3 files / 300 changed
  lines per task. Split larger work into sequential tasks.
- Runtime agents must not edit eval/guard files; eval agents must not edit runtime.

## Phases

### P0 - Enforcement and fast diagnosis

Deliverables:

- `agents/captcha/lanes.json`: lane allowlists, denylists, test ownership.
- `scripts/agent-policy.mjs`: backend check of staged/changed files against the
  lane; fails on forbidden paths, test-owner violations, or secret-looking data.
- `scripts/agent-run.mjs`: command wrapper with an allowlist/denylist per lane.
- `scripts/captcha-diag.mjs`: read a large log and print only failing lines with
  optional context and JSON; default output is failure-only.
- `.githooks/pre-commit`: runs the policy check on staged files.
- `.githooks/pre-push`: existing main-push block; extend to deny force pushes.
- `docs/captcha/AGENT-ERRORS.md`: shared error registry.

Exit: `node scripts/agent-policy.mjs --self-test` passes; a forbidden edit is
rejected; `captcha-diag` on a 900-line fixture returns only the failing line.

### P1 - Recon and plan

Read-only research agent. Inspect the three live targets and the current
implementation. Search official docs, GitHub, Stack Overflow, Chrome/CDP docs,
X posts, and similar solver projects. Record exact selectors, frame topology,
tokens, success signals, and unknowns in `docs/captcha/RESEARCH.md`.

Exit: research note has at least 8 dated sources across 3+ source types, a
target-by-target gap analysis, and a recommended implementation order.

### P2 - Core challenge plumbing

Single runtime owner:

- resolve challenge frames by CDP frame tree, not `contentDocument`;
- support same-origin proxy and cross-origin OOPIF xCaptcha;
- return stable `challengeRect`, frame id/context, cells, confirm state;
- expose `challengeType:"xcaptcha"` and `challenge_shot` through the MCP schema
  actually used by the connector;
- keep reCAPTCHA bframe path unchanged.

Exit: probe works on both xCaptcha deployments; no runtime exception when the
frame is cross-origin.

### P3 - reCAPTCHA v2 target

- Human checkbox first.
- If image grid appears: capture, solve via configured vision provider or host
  tiles, click verify, read token.
- If API key configured: 2captcha fallback.
- Click the page's `Kiểm tra`, assert success text/state and token.

Exit: target 1 passes twice in a row with evidence.

### P4 - xCaptcha demo target

- Select `Text and Click captcha v.2`.
- Open the widget (checkbox is inside a cross-origin frame).
- Read the code strip + 8 tiles; produce exactly 2 tile indices.
- Solver priority: deterministic CV/SIFT pair matcher, then vision provider.
- Click cells and Confirm in the correct frame; verify token and demo result.

Exit: target 2 passes twice in a row with evidence; no host-only manual click.

### P5 - Login target

- Open 2captcha login, click Google.
- Solve the xCaptcha pair (same-origin proxy path).
- Assert token and navigation to Google account chooser.
- Stop before any Google credential entry.

Exit: target 3 passes; evidence proves the chooser was reached and no password
field was filled.

### P6 - Eval and hooks

- `test/live/captcha-demo-e2e.mjs`: multi-step runner for all 3 targets.
- `bench/captcha-eval.json`: machine-readable per-step evidence, timings,
  provider, frame topology, token presence (masked), and failure reason.
- `scripts/captcha-eval.mjs`: strict wrapper; exits non-zero on any FAIL.
- `skills/captcha-demo-e2e/SKILL.md`: repeatable workflow, after the loop is stable.
- CI: unit/gate stay deterministic; live eval is manual/runner-only and must not
  silently skip.

Exit: `npm run eval:captcha` returns `3/3 targets` with `pass:true`; a forced
failure produces `pass:false` and a single actionable diagnostic line.

## File ownership

| Lane | Owns | Must not touch |
|---|---|---|
| `captcha-research` | `docs/captcha/RESEARCH.md`, `docs/captcha/PLAN-NOTES.md` | all code/tests |
| `captcha-platform` | `agents/captcha/**`, `scripts/agent-*.mjs`, `scripts/captcha-diag.mjs`, `scripts/captcha-eval.mjs`, `.githooks/pre-commit`, `test/live/captcha-demo-e2e.mjs`, `docs/captcha/EVAL.md` | `lib/captcha/**`, `lib/tools*.js`, package/manifest/README |
| `captcha-runtime` | `lib/captcha/challenge.mjs`, `lib/captcha/probe/xcaptcha.mjs`, `lib/tools-actions.js`, `test/unit/captcha-2captcha.test.mjs` | eval/guard files, package/manifest/README, `lib/tools.js` |
| integrator | merge, gate, package, `README.md`, `docs/public-api.json`, shared tests | lane-owned source while a lane is active |

`test/unit/captcha-2captcha.test.mjs` has exactly one owner: `captcha-runtime`.
Other lanes may run it but must not edit it.

## Forbidden commands (workers)

- `git push origin main`, `git push --force`, `git reset --hard`, `git clean -fd`,
  `git checkout .`, `git branch -D`, `git merge`, `git rebase`
- `npm install`, `npm publish`, release/tag commands
- broad `npm test` or full gate (integrator only); use the targeted test
- any command that prints, writes, or commits an API key
- network calls to paid captcha APIs without explicit key/config

Allowed fast loop:

```text
node scripts/agent-policy.mjs --staged
node scripts/captcha-diag.mjs --log <log> --only-fail
node --test test/unit/captcha-2captcha.test.mjs
node scripts/check-lanes.mjs
```

## Eval transparency

Every step is recorded as:

```json
{
  "target": "recaptcha-v2",
  "step": "page-verify",
  "status": "pass",
  "startedAt": "...",
  "durationMs": 1234,
  "evidence": { "url": "...", "tokenPresent": true, "text": "..." },
  "error": null
}
```

Rules:

- `pass` requires an observed success signal, not "no exception".
- `skip` is not pass; strict mode turns skip into fail.
- Token values are never stored; only presence, length, and a masked prefix.
- Each target has a final assertion; 3/3 is required.

## Definition of done

- [ ] P0 guard + diag + hooks pass self-test
- [ ] P1 research note with sources and gap analysis
- [ ] P2 cross-origin xCaptcha probe + MCP schema fix
- [ ] P3 reCAPTCHA v2 demo passes twice
- [ ] P4 xCaptcha demo passes twice
- [ ] P5 login target passes and stops at Google chooser
- [ ] P6 strict eval 3/3 with JSON evidence
- [ ] 637+ tests, 13/13 gates, 0 cycles, 47 tools, 6 permissions
- [ ] lib gzip <= 280KB
- [ ] package rebuilt, unsigned, no secrets
