# REPORT - v2.38.0 xCaptcha text/click login handoff (T162)

Date: 2026-10-28. Branch: `feat/t162-xcaptcha-vision`. Base: `main` @ `f2658f2` (v2.37.0).

## Reproduction

`https://2captcha.com/vi/auth/login` -> **Đăng nhập bằng Google** opens an
**xCaptcha text/click** modal:

- prompt: "Ghép 2 phần tử để tạo cùng mã như hình trên" (assemble 2 tiles to
  match the code above);
- 2x4 tile grid, each tile has 2-3 glyphs;
- a `Xác nhận` button and a hidden `_2cFrame2` xcaptcha iframe.

Before the fix:

```
chrome_act { solveChallenge:true, challengeType:"auto" }
-> E_REF_NOT_FOUND: No checkbox [attempts=1]
```

Root cause: the page has no DOM captcha archetype (xcaptcha is a closed
widget), so `executeSolveChallenge` fell back to `"checkbox"`; the checkbox
selector chain returned null and threw `No checkbox`.

The page also has a reCAPTCHA v3 badge (`api.js?render=6Lfo9qoj...`) and an
xCaptcha hidden div; neither is a clickable checkbox.

## Fix

- Detect `#__xCaptchaDiv`, `iframe[src*="xcaptcha.com"]` and
  `iframe[src*="2captcha.com/captcha"]` as provider `xcaptcha`.
- Add `viewport:{w:innerWidth,h:innerHeight}` to bot detection.
- When no archetype and no `checkboxTarget` exist, return `archetype:"vision"`
  instead of throwing:
  - `requiresVisualSelection:true`
  - `provider:"xcaptcha"`
  - `challengeRect` = centered **300x455** viewport rect
  - `hint` to capture the rect with `challenge_shot` and answer via
    `challenge_answer`/coordinates.

Turnstile/checkbox still works because the fallback is
`$n.archetype || ($n.checkboxTarget ? "checkbox" : "vision")`.

## Real evidence

After reloading v2.38.0 and reopening the login captcha:

```
chrome_act { solveChallenge:true, challengeType:"auto" }
-> Challenge vision: false
```

No `E_REF_NOT_FOUND`; the caller gets the handoff instead of an error.

The modal was solved manually at the tile level (select two tiles, confirm), and
the extension's coordinate clicks reach the tiles; the `Xác nhận` button sits
over the login page's Google/Facebook buttons in hit-testing, which is a
site-specific overlay issue to handle with a dedicated confirm click.

## Vision research / next step

The pair challenge can be solved without OCR by matching the two tile glyph
groups against the top code image:

1. Crop the code strip and each of the 8 tile images.
2. Normalize/denoise (remove colored interference lines, keep dark glyphs).
3. Segment glyphs and compute Sobel/edge descriptors.
4. Match a pair of tiles to the code with masked NCC / ORB features at multiple
   scales; pick the pair with the best combined score.
5. Click the two tile centers and the confirm button.

This is the same template-matching family already used for GeeTest v4, but on
glyph groups instead of puzzle pieces. It needs a clean screenshot path (the
xcaptcha task image is encrypted, so the extension screenshot is the reliable
source).

## Regression

- `npm test`: **637 passed, 0 failed**.
- gate: **12/12**; `.js` 123.4KB/128KB; total lib **260.9KB/262KB**.
- Package: v2.38.0, **62** files, **383431** bytes, unsigned,
  SHA-256 `9fc1d48d0e7936ef138f949617f12e2c0a3b03e7e4d73e7e61f6b2af095d7ca7`.

## Limits

- The extension now hands off instead of erroring; it does not OCR the code.
- The xcaptcha confirm button's hit-testing overlaps the login buttons; a
  dedicated coordinate/touch click is required.
- reCAPTCHA v3 on the same page remains score-based; a token/2captcha key is
  needed for a full login.
