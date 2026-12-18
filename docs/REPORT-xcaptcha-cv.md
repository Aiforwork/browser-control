# xCaptcha text/click CV prototype (research)

Date: 2026-10-28. Follow-up to v2.38.0 (T162). Not shipped in the extension bundle.

## Capture pipeline (works)

The extension bridge (`ws://127.0.0.1:18760`, tool `click`) accepts
`challengeType:"challenge_shot"` even though the current MCP schema does not
expose it. Example:

```
click {
  tabId: 667597160,
  solveChallenge: true,
  challengeType: "challenge_shot",
  challengeRect: [660, 200, 990, 680]
}
```

Result: PNG saved to `D:\Downloads\opencode-captcha\<id>.png`, with
`challengeId`, `challengeRect`, `screenshot.path`. This is the reliable source
for CV because the xCaptcha task API image is encrypted (PNG header, invalid
pixels).

## Glyph matcher prototype

`scripts/xcaptcha_pair_match.py` (OpenCV + numpy):

1. crop the code strip and 8 tile cells (light-blue border peak detection,
   standard 330x480 fallback);
2. threshold dark pixels, close gaps, split the code into connected glyph
   components;
3. SIFT-match each code component against each tile (ratio test 0.75);
4. assign each component to its best tile and rank pairs by coverage.

### Sample A - `cjs5vs5.png` (`hub` + `OOF`)

Correct pair: **2 (HUB) + 7 (OOF)**.

```
tally: {7: 3, 2: 2, 3: 1}
top pairs: [([2, 7], 5), ([3, 7], 4), ([1, 7], 3), ...]
```

Top-1 correct.

### Sample B - `cgyh9xi.png` (`Chm` + `Yeg`)

Correct pair is likely **2 (C/T/M) + 8 (Y/E/G)**.

```
tally: {6: 2, 2: 1, 4: 1, 7: 1}
top pairs: [([2, 6], 3), ([4, 6], 3), ([6, 7], 3), ...]
```

Top-1 wrong; the YEG tile (8) was not selected. SIFT on distorted/overlapping
glyphs is not reliable enough yet.

## Confirm blocker

Selecting two tiles works (badges appear). Clicking the visual `Xác nhận`
button at the modal coordinates closes the widget or clicks the underlying
login button (the modal is a closed widget; `elementFromPoint` sees the login
form). After the click:

```
input[name="wcaptcha_response"] = "" (length 0)
textarea[name="g-recaptcha-response"] = "" (length 0)
```

So the widget closes without setting a token. The login page also has
reCAPTCHA v3 (`api.js?render=6Lfo9qoj...`), which is score-based and needs a
token/2captcha key.

## Next

- Improve glyph matching with segmentation by color clusters, rotation-invariant
  descriptors, or a small OCR/VLM (EasyOCR could not be installed: disk full).
- Find a reliable confirm path for the closed xCaptcha widget (touch/pointer
  event targeting or reverse-engineering its frame).
- Handle reCAPTCHA v3 separately (token execution or 2captcha API key).
