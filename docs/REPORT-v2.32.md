# REPORT - v2.32.0 CAPTCHA automation (T153-T155)

Date: 2026-10-28. Branch: `feat/t153-2captcha-demo-solver`. Base: `main` @ `3290e07` (v2.31.0).

## Scope

### T153 - 2Captcha API solver (paid, token-minimal)
- `executeSolveChallenge` gains `api_2captcha`: detect widget -> `in.php` -> poll
  `res.php` -> inject via discovered callback / response field -> verify.
- Method mapping: reCAPTCHA v2/v3 (`userrecaptcha`), Turnstile (`turnstile`),
  hCaptcha (`hcaptcha`), FunCaptcha (`funcaptcha`).
- Key from `chrome.storage.local["oc:captcha_config:v1"]` or one-shot
  `captchaApiKey`; never returned, result masks key/token (`03AG****xWLf`).
- One `click` call does the whole loop; no agent snapshot/poll round-trips.
- Pure helpers exported for tests: `planTwoCaptchaRequest`,
  `parseTwoCaptchaResponse`, `resolveTwoCaptchaConfig`,
  `buildTwoCaptchaInjectExpression`, `solveWithTwoCaptcha`, `maskCaptchaSecret`.

### T154 - vision-LLM loop for real image challenges
- Cross-origin reCAPTCHA grid is probed via `Page.getFrameTree` +
  `Page.createIsolatedWorld` (chrome.debugger page sessions are not allowed to
  call `Target.getTargets`), with an OOPIF session path when available and a
  geometric 3x3 fallback.
- Returns `requiresVisualSelection`, `promptText`, tile indexes + absolute
  coordinates, `challengeRect`, verify button and `errorText` (dynamic-more).
- Host LLM loop: `screenshot {region: challengeRect}` -> answer tile indexes ->
  `click {challengeType:"visual_grid", challengeTiles:[...]}`; repeats on
  dynamic-more. No paid API and no local model required.

### T155 - resilient challenge clicking + Cloudflare managed interstitial
- `ensureTabAwake` (activate tab + focus emulation + lifecycle active) before
  solving; retry once on `Input.dispatchMouseEvent` timeout; DOM-click fallback
  inside challenge OOPIFs (`#cf-turnstile-checkbox`, `.recaptcha-checkbox`,
  `#recaptcha-anchor`, hCaptcha, generic checkbox).
- Cloudflare managed interstitial detection: `#turnstile-widget`,
  `.captcha .checkbox`, `[name="cf-turnstile-response"]`, "Một bước cuối cùng".
  The widget may use a closed shadow root (no visible iframe/checkbox in DOM);
  coordinates are synthesized from the widget box and clicked through trusted
  CDP input.

## Real-world evidence

### Live CAPTCHA/Turnstile (paid demo + test key)
- `npm run live:captcha`: **5/5** (local fixture + Cloudflare `3x...FF` test key).
- `npm run live:captcha-demo` on `https://2captcha.com/vi/demo/recaptcha-v2-callback`:
  **4/4 required steps**, 2 skipped, 0 failed:
  - real widget rendered; `inspect_params` found provider `recaptcha`, sitekey
    `6LfD3PIb...`, callbacks `verifyDemoRecaptcha` + `__grecaptcha_cfg...`;
  - no key -> `E_BAD_ARGS`, zero network/spend;
  - no-cost checkbox click: Google escalates to an image challenge; the result
    is honest `requiresVisualSelection` (not a false "solved");
  - paid 2captcha solve SKIP (no user key provided).

### Real Cloudflare managed challenge on Bing (zero API cost)
On the user's own Bing tab (`667596872`, URL with `site:dev.meta.ai ...`), the
Cloudflare interstitial "Một bước cuối cùng / Verify you are human" was present
(body text match, `#turnstile-widget`, hidden `cf-turnstile-response`, no
iframe in the light DOM). The extension solved it:

```
provider=cloudflare, archetype=checkbox, solved=true, tokenPresent=true,
x=187, y=255, clickVia=cdp-input, challengeOpen=false, ms=11533
```

After the solve, the page body no longer contains the challenge;
`cfStill=false`, `cfWidget=false`, and the Bing search results are visible.
This is **real production-site evidence** in the user's real profile, with no
2captcha API and no local model.

### Regression
- `npm test`: **634 passed, 0 failed**.
- `node scripts/gate.mjs`: **12/12**; `.js` 123.4KB/128KB; total lib 257.0KB/258KB;
  largest `.mjs` 235.0KB.
- Package: v2.32.0, **62 files**, 376,120 bytes, unsigned,
  SHA-256 `bf13e4b4a71ac680087ba4e474d928375f9c190616c041dc4194dfad9068d92a`.

## Limitations / honest boundaries

- The 2captcha **paid solve** was not executed because no user API key was
  provided; the API path is unit-tested with fake fetch + the no-key live steps
  pass. Provide a key (storage or env) to run the paid acceptance.
- For real reCAPTCHA image grids, the extension returns the prompt/tiles/rect;
  choosing the correct tiles is the host LLM's job. Accuracy and reCAPTCHA's
  risk engine may require iterations or references.
- Cloudflare may re-challenge automated sessions based on risk signals; the
  Bing solve is one real success, not a guarantee for every site.
- Release is **unsigned**; six Chrome permissions, no host permissions.

## Security

- No API key or token is committed or logged in full; results mask them.
- API key storage is per-profile `chrome.storage.local`; one-shot args override
  is supported but discouraged.
- This is a demo/sandbox + user-consented real-site automation; not a claim of
  bypassing third-party production CAPTCHAs at will.
