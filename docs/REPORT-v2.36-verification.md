# Live verification - GeeTest v4, xCaptcha, NopeCHA (2026-10-28)

Follow-up to `docs/REPORT-v2.36.md` after switching VPN. Purpose: prove the
GeeTest offset algorithm on a deployment whose validation endpoint is
reachable, and record the remaining vendor blocks.

## Results

| Target | Challenge | Offset | Result |
|---|---|---|---|
| `2captcha.com/vi/demo/geetest` | GeeTest v3 slide | 197 | **blocked**: `Network failure` 113 |
| `gt4.geetest.com` (v4 demo) | GeeTest v4 slide | 212 | **solved**: `Verification Success` |
| `nopecha.com/captcha` (GeeTest Slide) | GeeTest v4 slide | 134 | **solved**: `Verification Success` |
| `xcaptcha.com/app/demo` | text/click + moving | - | **blocked**: widget stuck at `Wait` |

## GeeTest v3 on 2captcha - still 113

Fresh challenge after the VPN switch:

```
diff  = (197,71,40,47)
piece = (0,71,40,47)
offsetLeft = 197
```

A single 1:1 touch drag of 197px was sent. GeeTest returned
`Network failure` / code **113** again.

Network evidence from the page (`performance.getEntriesByType('resource')`):

```
api.geevisit.com/ajax.php   responseStatus 0   (after the drag)
api.geevisit.com/reset.php  responseStatus 0
api.geevisit.com/get.php    responseStatus 0
```

Direct request from the same machine:

```
https://api.geevisit.com/ajax.php -> HTTP 403
https://api.geetest.com/gettype.php -> HTTP 403
```

So 113 is the GeeTest risk/validation endpoint being blocked, not a wrong
offset. The static images and `api.geetest.com/get.php` load with 200; only the
`geevisit` validation path fails.

## GeeTest v4 on gt4.geetest.com - solved

The public `www.geetest.com/en/adaptive-captcha-demo` page times out from this
network, so the official v4 demo at `https://gt4.geetest.com/` was used
(Settings -> CAPTCHA Type -> **Slide CAPTCHA**).

GeeTest v4 does not use `<canvas>`; it renders two 300x200 / 80x80 CSS
background images:

```
bg    = .../slide/<id>/bg/<hash>.png    (300x200)
slice = .../slide/<id>/slice/<hash>.png ( 80x80)
```

Sobel edge maps + masked normalized cross-correlation (`alpha >= 200`) gave:

```
slice alpha bbox = (9,8) 62x64
best match       = (221,18)  score 0.496
drag             = 221 - 9 = 212
```

Mouse drag of 212px on `.geetest_btn`: **`Verification Success`** (11.5 s,
"beat 1% of users").

## GeeTest v4 on NopeCHA - solved

`https://nopecha.com/captcha` -> **GeeTest (Slide)** is the same v4 widget.

```
slice alpha bbox = (15,15) 50x50
best match       = (149,124) score 0.535
drag             = 149 - 15 = 134
```

Mouse drag of 134px: **`Verification Success`** (40.1 s, "beat 1% of users").

The slice starts with its content already at the gap's y, so only the x offset
is needed. This also confirms the drag is 1:1 for v4.

## xCaptcha - challenge reached, vendor widget stuck

`https://xcaptcha.com/app/demo` exposes No captcha / Text and Click v1/v2 /
Moving. With **Moving captcha** selected and the checkbox clicked, the modal
opened on a text/click challenge:

```
code: "FNGNTZ"  (FNG + NTZ)
tiles: FNG = row 2 right, NTZ = row 4 right
```

Both tiles were selected (badges 1 and 2) and Confirm turned active; the widget
then switched to a blank `Wait` screen and never returned a verdict, even after
10+ seconds.

Network evidence:

```
404 GET https://api.xcaptcha.com/img/loading.svg
```

The WebSocket did stream a moving-captcha `init` payload with image positions
and directions, so the backend session exists; the UI never renders it because
its loader asset is missing. This is a vendor/demo bug. No solved/blocked
verdict for the answer itself.

## Algorithm notes

- Use the slice alpha bbox as the template, threshold `alpha >= 200` to drop the
  baked-in shadow (threshold 10 shifted the match by 4px).
- Sobel magnitude + masked NCC over the full background; the template self-match
  is not an issue because the gap is at a different x.
- `drag = best_x - slice_bbox_x`; v4 slice y is already aligned.
- v3 canvas diff (`canvas 0` vs `canvas 2`) remains the ground-truth path where
  canvases exist; v4 needs the background-image path.

## Remaining work

- Integrate the v4 background-image path into `challengeSliderOffset`; current
  tool only reads canvases, and the size budget is at 259.6KB/260KB.
- Re-test 2captcha/geetest v3 from a network where `api.geevisit.com` is not
  403/blocked.
- xCaptcha moving captcha needs the vendor to restore `loading.svg` (or a
  different deployment).
