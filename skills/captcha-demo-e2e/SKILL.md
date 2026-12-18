---
name: captcha-demo-e2e
description: Run the strict three-target captcha demo eval (2captcha reCAPTCHA v2, xcaptcha.com Text-and-Click v2, 2captcha login Google xCaptcha) with the OpenCode Chrome extension, and record evidence without leaking tokens.
---

# Captcha demo E2E

Repeatable workflow: **probe → frame tree → solve → page verify → evidence**.
Solving a widget is not success; the page must accept it.

## Before you start

1. Extension v2.13+ loaded, bridge listening on `ws://127.0.0.1:18760`.
2. `node scripts/captcha-eval.mjs --dry-run` is green (offline plan check).
3. Never print a token: report presence, length, masked prefix only.
4. Do not use `--no-verify`, do not push `main`, do not spend captcha balance
   without an explicitly configured key.

## Step 1 — probe

```bash
node scripts/agent-run.mjs --lane captcha-platform -- node test/live/captcha-demo-e2e.mjs --plan
```

`inspect_params` first (sitekey, provider, callback paths) before any solve.

## Step 2 — frame tree

- reCAPTCHA lives in a `google.com/recaptcha` bframe: frame-scoped DOM click is
  reliable, coordinate clicks are not.
- xCaptcha on `xcaptcha.com` is `api.xcaptcha.com` — a cross-origin OOPIF.
  `contentDocument` is `null`; resolve via the frame tree (E-002).
- The login page proxies the same widget same-origin and also carries an
  invisible reCAPTCHA anchor: check both gates before clicking Google (E-005).

## Step 3 — solve

- reCAPTCHA v2: human checkbox first; a real token makes `Kiểm tra` disappear
  because the page auto-verifies. Only fall back to the paid provider when the
  grid appears and a key is configured.
- xCaptcha v2: 8 `.cell` tiles, `Confirm` (`button.primary`) stays disabled until
  exactly 2 are selected; the parent receives `__wcaptcha.success(token)` which
  lands in `input[name="wcaptcha_response"]`.
- If the connector rejects `challengeType:"xcaptcha"`, that is `E_SCHEMA_DRIFT`
  (E-006): report it, do not fake a token.

## Step 4 — page verify

| target | signal |
|---|---|
| `recaptcha-v2` | `Captcha đã được thông qua thành công!` or `"success": true`; failure text `reCAPTCHA được giải không chính xác, vui lòng thử lại.` |
| `xcaptcha-demo` | `wcaptcha_response` non-empty; hidden frame closed |
| `login-google-xcaptcha` | URL `accounts.google.com`, chooser marker, `passwordFieldsFilled: 0` |

## Step 5 — evidence

```bash
node scripts/captcha-eval.mjs --json bench/captcha-eval.json
node scripts/captcha-diag.mjs --log bench/captcha-eval.log
```

Green only at `3/3`. A handoff (`requiresVisualSelection`) or an unrun step is a
failure, not a skip. Diagnose with `captcha-diag`, never by re-running a paid
call without a new hypothesis.

## Error registry loop

New failure → symptom, root cause, fix, evidence, prevention. The registry
`docs/captcha/AGENT-ERRORS.md` is coordinator-owned: lanes report the entry, the
coordinator appends it, and the eval gains one assertion for it.

## Guardrails

```bash
node scripts/agent-policy.mjs --staged      # lane allow/deny, test owner, secrets, 3 files/300 lines
node scripts/agent-run.mjs --lane captcha-platform --dry-run -- node -v
```

`npm test`, the full gate, pushes to `main`, force pushes, reset/clean and
install/publish are refused for lanes; the integrator is the only bypass and it
needs `AGENT_LANE=integrator`.
