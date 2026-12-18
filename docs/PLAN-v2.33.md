# PLAN v2.33.0 - T156: host-LLM vision loop trên trang CAPTCHA thật

Ngày: 2026-10-28. Base: main @ 81c7311 (v2.32.0). Trạng thái: **DONE**.

## Mục tiêu

Cho host LLM (Claude/Codex/OpenCode) giải CAPTCHA ảnh thật qua MCP, không API
trả phí, không model local:

1. `challenge_shot`: chụp vùng challenge, lưu PNG vào
   `Downloads/opencode-captcha/<challengeId>.png`, trả **path** (không base64),
   prompt/tile coords/challengeRect. Hỗ trợ 3x3 và 4x4 qua
   `challengeGridCols/Rows`.
2. Host đọc ảnh, trả `challenge_answer {challengeId, challengeTiles}`.
3. Extension click trusted CDP + verify; challenge mới thì trả grid mới, tối đa
   3 vòng; `challengeId` chống trả lời lưới cũ.
4. Overlay đánh số trong page đã bị bỏ: nó làm `Page.captureScreenshot` treo
   trên bframe thật. Host tự map số ô từ ảnh + `challengeTiles`.

## File sửa

- `lib/os-matrix.mjs`: `makeChallengeId`, `geometricGridFromRect`,
  `captureChallengeShot` (Downloads path), cache TTL, hook
  `challenge_shot`/`challenge_answer`, fix verify button geometric về góc phải.
- `mcp/src/index.js`: schema challengeType mới + `challengeId`,
  `challengeShotPadding`, `challengeShotBase64`, `challengeGridCols/Rows`.
- `test/unit/captcha-2captcha.test.mjs`: challengeId/cache stale, geometric
  3x3/4x4, parse/mask (không có fixture ảnh tự chế).
- `package.json`, `manifest.json`, README/GUIDE/index/REPORT/TASK -> 2.33.0.

## Bằng chứng thật (đã chạy, không fixture)

- **Normal captcha** `https://2captcha.com/vi/demo/normal`: ảnh thật, host đọc
  `W9H5K`, extension type + submit -> **"Captcha đã được thông qua thành công!"**
- **Click captcha** `https://2captcha.com/vi/demo/clickcaptcha`: prompt
  bike→key→bone; host click đúng 3 điểm -> **thành công**.
- **reCAPTCHA v2** `https://2captcha.com/vi/demo/recaptcha-v2`: hai lưới ảnh thật
  - "Chọn ... xe hơi": tiles 4,7,8
  - "Chọn ... xe mô tô": tiles 2,3,5,6 (3x3)
  -> `solved:true, tokenPresent:true`, token 2,489 ký tự, trang báo success.
- **Cloudflare "Một bước cuối cùng"** trên Bing (tab thật của user): solved,
  tokenPresent, challenge cleared (v2.32.0).
- Không dùng 2captcha API, không tiêu phí; chỉ token host khi nhìn ảnh.

## Bài học / giới hạn

- Grid size thay đổi từng challenge (3x3/4x4): host nhìn ảnh rồi truyền
  `challengeGridCols/Rows` nếu cần; mặc định geometric 3x3.
- Viewport nhỏ làm nút XÁC MINH ngoài màn hình; live driver set viewport
  1200x900 trước khi solve. Extension `ensureTabAwake` xử lý tab background.
- Google có thể reject do risk engine dù chọn đúng; cần lặp hoặc handoff.
- Ảnh được lưu vào Downloads để tránh base64 ~230KB trong token; host đọc path.
