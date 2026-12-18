# Research log — captcha orchestration

Written before editing product code, as required by `scripts/preflight.mjs`.
Each entry records what was read and the concrete decision it changed. No
credentials or tokens are quoted here.

## Sources

1. GitHub — https://github.com/mahmoodhozhabri/GeminiCaptchaSolver
   Chrome extension that sends text-based CAPTCHA images to Gemini for a
   transcript answer. Relevant because it keeps the model call in the
   background and returns text, not clicks.
   Decision: the harness asks Gemini for a *label list*, and the extension
   performs the clicks. We never let the model drive coordinates directly.

2. GitHub — https://github.com/erichung9060/Auto_CAPTCHA_with_LLM
   Records per-site configuration and reuses it for later runs.
   Decision: keep target definitions (URL, steps, success signal) as data in
   the plan, so a retry does not rediscover the page shape.

3. GitHub — https://github.com/icemellow-me/captcha-solver-extension
   Universal extension that auto-detects reCAPTCHA v2, Turnstile and hCaptcha
   and dispatches to a self-hosted solver.
   Decision: detection must be step-driven and observable. A missing widget is
   a recorded step result, not a silent skip.

4. GitHub — https://github.com/solvercaptcha/solvecaptcha-javascript
   JS client for a hosted solving API; documents the token-vs-image split and
   the polling lifecycle.
   Decision: our evidence stores a masked token plus a challenge id and the
   time spent waiting, which makes a "pass" auditable.

5. X — https://x.com/simonw/status/1975687898591789135
   Simon Willison corrected an earlier claim that Gemini 2.5 computer use
   solved its own CAPTCHA: it attempted the challenge and failed.
   Decision: do not treat "the model clicked something" as success. The
   harness must assert the site's own success signal and record the failure
   code when it is absent.

6. X — https://x.com/sundarpichai/status/1975668337364590913
   Announcement of Gemini 2.5 Computer Use in the Gemini API.
   Decision: the solver prompt is versioned and the model name is recorded in
   evidence, so a behavior change can be traced to a model change.

7. Programming reference — https://chromedevtools.github.io/devtools-protocol/
   CDP domains for `Page`, `Runtime` and `Input`. `Runtime.evaluate` can
   return a value by value, which is what the smoke test uses instead of
   scraping the DOM.
   Decision: `scripts/browser-smoke.mjs` writes and reads a scratch tab with
   a single `Runtime.evaluate` round trip and asserts the returned string.

8. Programming reference — https://developer.chrome.com/docs/extensions/develop/concepts/service-workers
   MV3 service workers are terminated at any time; global state is not a
   durable store.
   Decision: the guard keeps no cross-call state that matters. Each tool call
   is decided from its own arguments; the plugin only caches the agent name
   per session as a hint, and the Qoder hook reads the agent from its own
   payload.

9. Programming reference — https://developer.mozilla.org/en-US/docs/Web/API/WebSocket
   Standard WebSocket lifecycle and close semantics.
   Decision: the smoke test closes the socket in `finally`, so a failed
   assertion cannot leave a bridge connection open and mask the next run.

## What this changed

- Plan first, then a 3-source research log, enforced by `preflight.mjs`.
- Success is the site's signal, never the model's own claim.
- Evidence carries timings, attempts and a masked token; `evidence-audit.mjs`
  refuses unmeasurable passes.
- Diagnostics are filtered: `captcha-diag.mjs` prints only failure lines from
  a long log instead of the whole file.
