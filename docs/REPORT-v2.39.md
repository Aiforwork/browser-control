# REPORT - v2.39.0 xCaptcha frame-DOM solver + reCAPTCHA v3 (T163)

Date: 2026-10-29. Branch: `feat/t163-xcaptcha-dom`. Base: `main` @ `b22008f` (v2.38.0 + CV docs).

## Problem

On `2captcha.com/vi/auth/login`, Google login opens an xCaptcha text/click
pair modal. Visual clicks on the tiles work, but the **Confirm** button is not
hit-testable: `elementFromPoint` at its position returns the login page's
Google/Facebook button, so the widget closes without setting
`wcaptcha_response`.

## Discovery

The modal is a **same-origin proxied iframe**:

```
#_2cFrame2  src=https://2captcha.com/captcha/api.xcaptcha.com/captcha/<id>
```

Its `contentDocument` is readable and contains:

- 8 `.cell` divs (2x4), each with a background-position into a single 280x320
  sprite;
- `button.primary` ("Xác nhận"), disabled until two cells are selected.

Clicking `.cell` and `button.primary` through the frame DOM works; no synthetic
hit-testing is involved.

## Fix

`challengeType:"xcaptcha"` + `challengeTiles:[a,b]`:

1. read `#_2cFrame2.contentDocument`;
2. click `.cell[a]` and `.cell[b]`;
3. wait 260ms for Vue to enable the button;
4. click `button.primary` via DOM;
5. wait 500ms and verify `tokenPresent`.

`challengeType:"recaptcha_v3"`:

```
grecaptcha.execute(sitekey, { action })
-> textarea[name="g-recaptcha-response"] = token
```

Supports explicit `recaptchaSitekey` / `recaptchaAction`.

## Real evidence

### xCaptcha login - solved

Challenge sprite code: **MAO CE6**; tiles:

- tile 1 = `M A O`
- tile 6 = `C E 6`

Call:

```
click {
  tabId: 667597160,
  solveChallenge: true,
  challengeType: "xcaptcha",
  challengeTiles: [0, 5]
}
```

Result:

```
Challenge xcaptcha: true
solved: true
tokenPresent: true
clicked: true
```

The page then navigated to the **Google account chooser**
("Chọn tài khoản / Tiếp tục tới 2Captcha"), screenshot captured.

### reCAPTCHA v3 - token

```
click { challengeType:"recaptcha_v3",
        recaptchaSitekey:"6Lfo9qojAAAAAPqqMn9QlAY2RBSVuEW63vDJ442M",
        dataAction:"login" }
```

Result:

```
Challenge recaptcha_v3: true
solved: true
tokenPresent: true
len: 2489
head: 0cAFcWeA4B6d_XQKx0
```

## CV research status

- The full challenge sprite is available directly from the widget CSS
  (`background-image` data URL, 280x320) and each cell is a crop of it; this is
  cleaner than screenshots.
- EasyOCR and TrOCR were installed under `D:\Long-app` but are unreliable on the
  stylized/overlapping glyphs (EasyOCR returns garbage; TrOCR tokenizer setup
  failed on this Python/transformers combination).
- SIFT glyph-level matcher (`scripts/xcaptcha_pair_match.py`) ranks the correct
  pair on one sample but misses on another; it is a research prototype, not
  shipped.

The host can read the sprite/cells (as in the MAO+CE6 run) and pass the two
indices; the extension now performs the DOM click and confirm reliably.

## Regression

- `npm test`: **637 passed, 0 failed**.
- gate: **12/12**; `.js` 123.4KB/128KB; total lib **261.5KB/262KB**.
- Package: v2.39.0, **62** files, **384493** bytes, unsigned,
  SHA-256 `ea60f01a1e8cf0e907c92b22fa13bec0fdbc23e19fd01ee9ac8b8bab0dfabfeb`.

## Limits

- The caller must supply the two tile indices (host vision/CV).
- The xCaptcha frame must stay same-origin/proxied; a cross-origin deployment
  would need another path.
- reCAPTCHA v3 score is still risk-based; the token may be rejected on a bad
  profile.
