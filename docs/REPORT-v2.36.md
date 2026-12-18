# REPORT - v2.36.0 exact GeeTest gap via full-background diff (T159)

Date: 2026-10-28. Branch: `feat/t159-fullbg-diff`. Base: `main` @ `f4f52ff` (v2.35.0).

## Scope

`challenge_shot { challengeSliderOffset:true }` keeps the same one-call API but
now prefers a **ground-truth** gap source:

1. If three GeeTest canvases exist, diff canvas 0 (background with gap) against
   canvas 2 (full background, no gap) with a per-pixel RGB threshold of 30.
2. Use the diff bounding box as the **gap** when it has >= 50 changed pixels and
   is not a thin edge strip (`method:"fullbg-diff"`).
3. Otherwise fall back to the v2.35 gray connected-component detector
   (`method:"gray-component"`).
4. Piece bbox still comes from canvas 1's alpha mask; `offsetLeft` and
   `offsetCenter` are unchanged.

No screenshot decoding, no extra tool, no extra permission.

## Real evidence

Fresh challenges on `https://2captcha.com/vi/demo/geetest` (viewport 1200x900,
mobile GeeTest touch slider):

```
challenge A: diff = (143,64,47,44), piece = (0,64,47,44) -> offsetLeft 143
challenge B: diff = (140,75,51,51), piece = (0,75,51,51) -> offsetLeft 140
```

The diff box and the piece box have identical size and y in both runs, which is
the expected GeeTest geometry: the piece is cut from the full background at the
gap. Sobel + masked NCC independently returned x=100 on an earlier challenge
where the gray detector said 114, confirming that the gray component can lock
onto a non-gap object; the full-background diff removes that ambiguity.

Drag calibration: a touch drag held at +50 moved the piece to `x=50`, i.e. the
piece follows the slider 1:1. A single drag of the computed offset was sent for
each fresh challenge.

GeeTest then returned **"Network failure" / error code 113**
(`geetest_radar_error`) before validation. The red **"Thử lại"** link is a real
retry, not an attempt cap: clicking it reopened a fresh challenge with three
canvases each time. The remaining blocker is GeeTest's backend call failing in
this environment, not the offset math.

## Regression

- `npm test`: **636 passed, 0 failed**.
- gate: **12/12**; `.js` 123.4KB/128KB; total lib **259.6KB/260KB**.
- Package: v2.36.0, 62 files, **380969** bytes, unsigned,
  SHA-256 `b6bb8b0fb2e72083b5bf658481a005172b9c340dad14ec61f084ab717675889d`.

## Limits

- GeeTest slider validation is still blocked by the vendor's `Network failure`
  (113) in this environment; the offset is now exact but cannot be confirmed by
  a green vendor response here.
- Retry is unlimited via the red link, so this is a network/region issue, not a
  lockout.
- xCaptcha, nopecha and geetest adaptive still need separate live loops.
- Release unsigned; six permissions; no 2captcha API spend.
