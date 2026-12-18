# Optional Gemini vision for captcha tile selection

The E2E harness can use a hosted vision model when local EasyOCR is not
confident. The key is read from the environment only; never write it to a file,
commit it, or put it in evidence.

## Configuration

```powershell
$env:GEMINI_API_KEY = "<your-key>"
$env:GEMINI_MODEL = "gemini-3-flash-preview"   # default
```

Cheaper option: `gemini-3.1-flash-lite`. It is faster but was less reliable on
the stylized xCaptcha pair in this repo's tests. The default is Flash Preview
because it transcribes the code strip and the 8 tiles before choosing the pair.

## What it does

- `xcaptcha.com` / 2captcha login: captures the panel with `challenge_shot`,
  asks Gemini for the two 0-based tile indices, then calls the extension's
  `challengeType:"xcaptcha", challengeTiles:[i,j]`.
- reCAPTCHA v2: if the checkbox escalates to an image grid, captures the grid
  and asks Gemini for all matching tile indices, then calls
  `challengeType:"challenge_answer"`.
- If the key is absent, the harness falls back to local EasyOCR and then fails
  closed. A handoff is never recorded as pass.

## Evidence / limits

- Live passes observed: xcaptcha demo (7 steps), login Google (6 steps).
- Full 3/3 is not guaranteed by a single run: Google reCAPTCHA can replace the
  checkbox with a grid / network error, and Gemini has a per-minute quota.
- The harness retries 429/503 up to 3 times with backoff, but an exhausted quota
  still fails closed.
- Token values are never stored; evidence contains presence, length, and mask.

## Commands

```powershell
$env:OPENCODE_CHROME_BROWSER = "oc10f7a8bbd2b8"
$env:GEMINI_API_KEY = "<key>"
node test/live/captcha-demo-e2e.mjs --json bench/captcha-eval-gemini.json
```
