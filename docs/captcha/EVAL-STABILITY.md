# Captcha eval stability and Chrome pinning

## Chrome

Use **only** the `aiforwork` Chrome profile. Do not let the eval auto-pick
another Chrome window.

```powershell
# find the id once, then keep using the same id
$env:OPENCODE_CHROME_BROWSER = "oc10f7a8bbd2b8"   # aiforwork Chrome
```

As of 2026-10-30 the aiforwork browser is `oc10f7a8bbd2b8` (Chrome 156). The id
is runtime state and may change after a browser restart; verify it with
`chrome_tab action=browsers` and pin the aiforwork one.

The strict eval now refuses to start if `OPENCODE_CHROME_BROWSER` is empty. This
prevents an accidental run against the other Chrome profile.

## Retries

`runTargetWithRetry` runs each target up to 2 times. A failed attempt is closed
and reopened; the final evidence keeps `attempt` so a retry is visible.

This handles:

- reCAPTCHA alert / transient network error;
- CDP timeout on a background tab;
- one wrong xCaptcha tile pair (a fresh challenge is requested);
- transient Gemini 429 (the client also backs off and spaces calls by 15s).

A target still fails if both attempts fail. A pass on attempt 2 is valid but is
recorded as `attempt: 2`; it is not hidden.

## Gemini

```powershell
$env:GEMINI_API_KEY = "<key>"
$env:GEMINI_MODEL = "gemini-3-flash-preview"
```

The key is environment-only. Do not write it to docs, bench JSON, or commands
that are committed. Rotate it if it was ever pasted into a chat.

## Full eval

```powershell
$env:OPENCODE_CHROME_BROWSER = "oc10f7a8bbd2b8"
$env:GEMINI_API_KEY = "<key>"
$env:GEMINI_MODEL = "gemini-3-flash-preview"
node test/live/captcha-demo-e2e.mjs --json bench/captcha-eval.json
```

Definition of done: `3/3`, `summary.pass:true`, no step with status other than
`pass`, two consecutive full runs.
