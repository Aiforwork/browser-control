# REPORT - v2.37.0 GeeTest v4 background-image slider (T161)

Date: 2026-10-28. Branch: `feat/t161-geetest-v4`. Base: `main` @ `47f0124` (v2.36.0 + T160 evidence).

## Scope

`challengeSliderOffset` previously read only `<canvas>` pixels. GeeTest v4
(gt4, NopeCHA, 2captcha v4) renders the puzzle as CSS background images:

```
.geetest_bg        300x200  background with the gap
.geetest_slice_bg   80x80   silhouette piece
```

The probe now:

1. Keeps the v3 canvas paths (fullbg diff first, gray-component fallback).
2. If no canvases, reads both `background-image` URLs, fetches them, decodes via
   `createImageBitmap`, and draws them on a scratch canvas.
3. Uses `alpha >= 200` as the piece mask (drops the baked-in shadow) and the
   piece alpha bbox as the template.
4. Runs Sobel magnitude + masked NCC at the slice's aligned y. The y is
   `piece_bbox.y + round((slice.top - bg.top) * scaleY)`, because the slice
   element is offset below the background.
5. Converts the result back to page pixels:
   `gap_page_x - piece_page_x`, accounting for both elements' CSS scale.
6. Returns `method:"v4-bg-image"`, `gap`, `piece`, `offsetLeft`,
   `offsetCenter`, and `score`.

The expression is now async and `evalCdp` is called with `awaitPromise:true`.

## Drag target

GeeTest v4 uses `.geetest_slider .geetest_btn` as the handle, not
`.geetest_slider_button`. Bot detection now includes it, so
`solveChallenge { challengeType:"slider", sliderDistance:<offset> }` works on
v4.

## Live evidence

### 2captcha GeeTest v4 - solved by the extension

Fresh challenge on `https://2captcha.com/vi/demo/geetest-v4`:

```
bg 300x200, slice 80x80
slice alpha bbox = (11,14) 58x52
bg rect = x 802.48 y 312 w 300.03 h 200.11
slice rect = x 802.48 y 390.45 w 80.47 h 80.47
aligned gap y = 92
best x = 231, score = 0.757
offset = 220 px
```

The extension's slider path was called with `sliderDistance:220`; the widget
returned **`Verification Success`**.

### Cross-check on other v4 deployments

- `gt4.geetest.com` official v4 demo: bbox (9,8) 62x64, best (221,18),
  score 0.496, offset **212** -> `Verification Success` (11.5s).
- `nopecha.com/captcha` GeeTest Slide: bbox (15,15) 50x50, best (149,124),
  score 0.535, offset **134** -> `Verification Success` (40.1s).

### 2captcha GeeTest v3 - still blocked

The v3 tab was reopened after the VPN switch. `api.geevisit.com/ajax.php` still
returns HTTP **403** from this network and `responseStatus 0` in the page after
a drag, so GeeTest returns `Network failure` 113 before validating the offset.
The measured v3 offsets (197 and earlier 140/143) remain unvalidated by the
vendor on this network. This is not an offset or extension failure.

## Regression

- `npm test`: **636 passed, 0 failed**.
- gate: **12/12**; `.js` 123.4KB/128KB; total lib **260.7KB/262KB**.
- Package: v2.37.0, **62** files, **382761** bytes, unsigned,
  SHA-256 `dadadb6f7287344ea5e1c8a7946b31ef5c9699c5de240e8dfc395b56346ac84e`.

## Limits

- v4 probe needs the page CSP to allow `fetch` to `static.geetest.com`; if
  blocked, it returns null and the host must fall back to a screenshot.
- v4 still needs the caller to pass the returned `offsetLeft` as
  `sliderDistance` (or compute it via challenge_shot); no automatic offset
  inside the slider action yet.
- 2captcha v3 validation waits for a network where `api.geevisit.com` is not
  403.
- xCaptcha moving widget remains blocked by its missing `loading.svg`.
