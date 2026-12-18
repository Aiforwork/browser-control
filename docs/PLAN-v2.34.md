# PLAN v2.34.0 - T157: Generic host-LLM vision loop (GeeTest/KeyCAPTCHA/MTCaptcha/Turnstile)

Ngày: 2026-10-28. Base: main @ b0fc631 (v2.33.0). Trạng thái: **DONE (partial per vendor)**.

## Đã ship

- `challenge_shot` nhận `challengeRect:[x1,y1,x2,y2]` hoặc `challengeSelector` để
  chụp **bất kỳ widget** (GeeTest/MTCaptcha/KeyCAPTCHA/Turnstile), vẫn lưu PNG
  vào `Downloads/opencode-captcha/<id>.png` và trả path (không base64).
- Host đọc ảnh, dùng các tool sẵn có để click điểm (`click {x,y}`), gõ text
  (`type`, có `slowly` để phát keydown), hoặc touch/mouse drag; verify bằng
  token/text. Không thêm tool/permission.

## Evidence thật (2captcha demo)

| Vendor | Kết quả |
|---|---|
| MTCaptcha `/demo/mtcaptcha` | **SOLVED**: ảnh text `lWSR`; widget hiện **“Verified Successfully”** + dấu ✓ |
| Cloudflare Turnstile | **SOLVED** (test key 5/5 + real CF interstitial Bing ở v2.32) |
| GeeTest `/demo/geetest` | Detect + screenshot + touch drag được; slider **chưa pass** (Sai vị trí / quá nhiều lần / Network failure) |
| KeyCAPTCHA `/demo/keycaptcha` | Vendor **đã ngừng hoạt động**; iframe render trắng, không thể solve |
| Normal / Click / reCAPTCHA v2 | Vẫn pass (v2.33 evidence) |

## Bài học

- MTCaptcha cần **keydown events** (`type slowly:true`), không nhận `insertText`.
- GeeTest slider dùng touch; cần đo offset chính xác (pixel analysis) và có
  anti-bot/attempt limit; chưa có trong release này.
- Widget cross-origin/closed-shadow chỉ chụp được pixel; host trả điểm.
- `challenge_shot` generic mở đường cho mọi vendor mà không cần parser riêng.

## Giới hạn

- GeeTest slider vẫn là handoff/2captcha API; KeyCAPTCHA không còn tồn tại.
- MTCaptcha đã verified ở widget, nhưng demo form không set hidden token ra
  trang chính (token nằm trong iframe) — success hiển thị trên widget.
- Budget 258.4/259KB; 635 tests, 12/12 gates.
