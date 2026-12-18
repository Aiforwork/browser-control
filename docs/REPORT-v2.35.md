# REPORT - v2.35.0 pixel GeeTest slider offset (T158)

Date: 2026-10-28. Branch: `feat/t158-slider-offset`. Base: `main` @ `c89eb8d` (v2.34.0).

## Scope

`challenge_shot { challengeSliderOffset:true }` analyzes the GeeTest canvases
directly in the page:

- background canvas: gray connected components (low saturation, mid luminance),
  picks the largest candidate as the **gap**;
- piece canvas: alpha mask -> **piece** bbox;
- returns `gap`, `piece`, `offsetLeft` (gap.left - piece.x), `offsetCenter`.

No screenshot decoding, no eyeballing; output is part of the normal compact
challenge_shot JSON.

## Real evidence

Fresh challenge on `https://2captcha.com/vi/demo/geetest` (viewport 1200x900,
mobile GeeTest touch slider):

```
gap  = (166,57)-(208,93)  area 1087
piece= (0,54)-(44,94)
offsetLeft = 166   offsetCenter = 164
```

A touch drag with 166px was sent; GeeTest then returned **"Network failure" /
"Lỗi, Đóng và thử lại"** before validation. Repeated automated attempts also
produced "Sai vị trí"/"Thử quá nhiều lần", so the vendor does not give a clean
pass in this environment. The **measurement** is deterministic; the final
validation is blocked by GeeTest risk/attempt limits.

## Other sites opened (not solved yet)

- `https://xcaptcha.com/app/demo` - adaptive demo; challenge types exposed but
  the widget stayed offscreen in the inspected session; not solved.
- `https://nopecha.com/captcha` - not yet exercised end-to-end.
- `https://www.geetest.com/en/adaptive-captcha-demo` - not yet exercised.
- KeyCAPTCHA demo is discontinued (blank widget); no solution possible.

## Regression

- `npm test`: **636 passed, 0 failed**.
- gate: **12/12**; `.js` 123.4KB/128KB; total lib **259.3KB/260KB**.
- Package: v2.35.0, 62 files, **TO_BE_FILLED** bytes, unsigned,
  SHA-256 `TO_BE_FILLED`.

## Limits

- GeeTest slider validation still blocked by vendor; offset probe is a building
  block, not a full solve.
- xCaptcha/nopecha/geetest adaptive need separate live loops.
- Release unsigned; six permissions; no 2captcha API spend.
