# REPORT - v2.34.0 generic vision shot (T157)

Date: 2026-10-28. Branch: `feat/t157-generic-vision`. Base: `main` @ `b0fc631` (v2.33.0).

## Scope

- `challenge_shot` accepts `challengeRect:[x1,y1,x2,y2]` or `challengeSelector` so
  the host can capture **any** vendor widget (GeeTest, MTCaptcha, KeyCAPTCHA,
  Turnstile, custom). PNG is saved to `Downloads/opencode-captcha/<id>.png`;
  the result is path + rect (no base64).
- Host uses existing tools for the action: `click {x,y}`, `type` (with
  `slowly:true` to emit keydown), touch/mouse drag; no new tool/permission.

## Real demo evidence

| Vendor | Result |
|---|---|
| MTCaptcha `/demo/mtcaptcha` | **SOLVED**: image text `lWSR`; widget showed **"Verified Successfully"** with green check |
| Cloudflare Turnstile | **SOLVED** (test key 5/5; real CF interstitial on Bing from v2.32) |
| GeeTest `/demo/geetest` | Detected widget + puzzle + slider; touch drag executed, but **not passed** (Sai vị trí / too many attempts / Network failure) |
| KeyCAPTCHA `/demo/keycaptcha` | Vendor **discontinued**; iframe renders blank, not solvable |
| Normal / Click / reCAPTCHA v2 | Still pass (v2.33 evidence) |

### MTCaptcha notes

- The text input only reacted to **keydown** events; `Input.insertText` did not
  drive its validation. `type { slowly:true }` (key events) produced the
  "Verified Successfully" state.
- The demo page's hidden token stayed empty in the main page because the token is
  held inside the MTCaptcha iframe; the widget-level success is the evidence.

### GeeTest notes

- The widget is the **mobile** variant (`.geetest_mobile`); mouse drag did not
  work, touch drag did.
- Estimated gap offsets (143–170px) were wrong; GeeTest reported "Sai vị trí",
  then "Thử quá nhiều lần" / "Network failure". This remains a handoff or
  2captcha API case.

## Regression

- `npm test`: **635 passed, 0 failed**.
- `node scripts/gate.mjs`: **12/12**; `.js` 123.4KB/128KB; total lib
  **258.4KB/259KB**; largest `.mjs` 235.0KB.
- Package: v2.34.0, **62 files**, 378,746 bytes, unsigned,
  SHA-256 `1c7e7d29293fcb9ab5dfddadab6eaaddf36efb521304eaf2b2fd99e6341d981b`.

## Limits

- Generic shot captures pixels; the host must supply click/drag coordinates.
- GeeTest slider not solved in this release; KeyCAPTCHA is dead.
- MTCaptcha solved at widget level; page form token remains iframe-internal.
- Release unsigned; six permissions; no 2captcha API spend.
