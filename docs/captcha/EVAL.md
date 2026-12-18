# Captcha demo E2E — eval

Strict, repeatable evaluation of the three demo targets. The eval is evidence
first: a step passes only on an observed signal from the page, never because no
exception was thrown.

## Targets and pass criteria

| id | url | pass requires |
|---|---|---|
| `recaptcha-v2` | `https://2captcha.com/vi/demo/recaptcha-v2` | real token in `textarea[name="g-recaptcha-response"]` **and** `Captcha đã được thông qua thành công!` (or JSON `"success": true`). The exact failure text `reCAPTCHA được giải không chính xác, vui lòng thử lại.` is reported as `E_PAGE_REJECTED`. |
| `xcaptcha-demo` | `https://xcaptcha.com/app/demo` | `Text and Click captcha v.2` selected, 2 of 8 `.cell` chosen, `Confirm` accepted, parent `input[name="wcaptcha_response"]` holds a token. The widget frame is `api.xcaptcha.com` (OOPIF). |
| `login-google-xcaptcha` | `https://2captcha.com/vi/auth/login` | both gates solved (xCaptcha frame **and** the invisible reCAPTCHA anchor), Google button reached with `elementFromPoint` uncovered, `accounts.google.com` chooser visible, `passwordFieldsFilled: 0`. |

A skipped step, a `requiresVisualSelection` handoff, a synthetic DOM click, a
token without page verification, or a missing runtime primitive is **FAIL**. The
overall eval is PASS only at `3/3`.

## Commands

```bash
node scripts/captcha-eval.mjs --dry-run          # offline: validates the plan shape only
node scripts/captcha-eval.mjs                    # live, strict, writes bench/captcha-eval.json
node scripts/captcha-eval.mjs --json out/eval.json
node scripts/captcha-eval.mjs --target xcaptcha-demo
node test/live/captcha-demo-e2e.mjs --plan       # the contract the wrapper validates
```

The live run needs the extension (v2.13+) and the bridge on `ws://127.0.0.1:18760`.
`--dry-run` needs neither Chrome nor network.

Exit codes: `0` pass (or a valid plan), `1` fail, `2` internal error.

## Evidence schema (`captcha-eval/1`)

```json
{
  "schema": "captcha-eval/1",
  "mode": "live",
  "strict": true,
  "browser": "b1",
  "startedAt": "...",
  "finishedAt": "...",
  "durationMs": 52310,
  "summary": { "targets": 3, "passed": 3, "failed": 0, "pass": true },
  "targets": [
    {
      "target": "recaptcha-v2",
      "url": "https://2captcha.com/vi/demo/recaptcha-v2",
      "status": "pass",
      "error": null,
      "steps": [
        {
          "target": "recaptcha-v2",
          "step": "page-verify",
          "status": "pass",
          "startedAt": "...",
          "durationMs": 1234,
          "evidence": { "tokenPresent": true, "tokenLength": 2382, "tokenMask": "03AG****xWLf", "successText": "Captcha đã được thông qua thành công!" },
          "error": null
        }
      ]
    }
  ]
}
```

Rules:

- `pass` requires `summary.pass === true`, `passed === 3`, every target `pass`,
  and every recorded step `pass`; the wrapper re-checks all of it.
- Tokens: only `tokenPresent`, `tokenLength`, `tokenMask` (`abcd****wxyz` or
  `****`). The wrapper rejects any `*token*` evidence field that is not masked.
- `error` is one line, prefixed with the step code (`E_NO_TOKEN: ...`).
- `--no-strict` only relabels a handoff (`status: "handoff"`); the target and the
  run still fail, so a blocked step can never become green.

## Failure-only diagnostics

The live run writes stdout/stderr to `captcha-eval.log` next to the evidence
file. Read only the failing lines:

```bash
node scripts/captcha-diag.mjs --log bench/captcha-eval.log
node scripts/captcha-diag.mjs --log bench/captcha-eval.log --context 2 --json
node scripts/captcha-diag.mjs --log bench/captcha-eval.log --pattern 'E_(SCHEMA|HANDOFF|OCCLUDED)'
```

A 900-line log collapses to the 1-3 lines that matter; `--max` caps output and
marks `truncated`.

## Known blockers (honest fails, not skips)

- `challengeType:"xcaptcha"` / `challenge_shot` rejected by the running connector
  → `E_SCHEMA_DRIFT` (AGENT-ERRORS E-006). The runner also tries
  `challenge_shot` and reports whether the shot surface is alive, but never
  fabricates a token.
- Paid 2captcha solve without a configured key → `E_UNSOLVED`; the eval never
  spends balance implicitly.

## Loop

`probe → frame tree → solve → page verify → evidence`. Every new non-obvious
failure goes to the coordinator-owned `docs/captcha/AGENT-ERRORS.md` (lanes cannot
edit it) and gets a matching step assertion here.
