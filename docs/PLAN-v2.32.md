# PLAN v2.32.0 — T153: 2Captcha API solver cho demo pages (token-efficient, 1 call = 1 solve)

Ngày: 2026-10-28. Branch: `feat/t153-2captcha-demo-solver`. Base: `main` @ `3290e07` (v2.31.0).

## Mục tiêu (điều kiện nghiệm thu của user)

Extension tự động giải được CAPTCHA trên trang demo công khai của 2captcha,
bắt đầu từ `https://2captcha.com/vi/demo/recaptcha-v2-callback`, bằng **một
tool call duy nhất**, không cần snapshot/screenshot/LLM round-trip — tức là
**chi phí token phía agent ≈ 0** sau khi đã cấu hình API key một lần.

Đây là **sandbox/demo công khai do chính 2captcha cung cấp để test tích hợp**
(sitekey demo `6LfD3PIbAAAAAJs_eEHvoOl75_83eXSqpPSRFJ_u`, callback
`verifyDemoRecaptcha`). Không nhắm production site của bên thứ ba.

## Nguyên tắc thiết kế (token-minimal)

1. **Một call duy nhất**: `chrome_act { action:"click", solveChallenge:true, captchaProvider:"2captcha" }`.
   Toàn bộ vòng detect → in.php → poll res.php → inject token → verify chạy
   deterministic trong extension (service worker). Agent chỉ nhận JSON kết quả
   compact (< 200 ký tự text), không phải đọc AX tree.
2. **Key không đi qua transcript**: API key lưu một lần trong
   `chrome.storage.local` key `oc:captcha_config:v1`
   (`{provider:"2captcha", apiKey:"..."}`). Args `captchaApiKey` chỉ là override
   1 lần (cho live test dùng env `TWOCAPTCHA_API_KEY`); kết quả luôn mask
   (`2cap****abcd`), không bao giờ trả full token/key về agent.
3. **Không tool mới, không permission mới**: giữ 47 tools, 6 quyền. Logic nằm
   trong `executeSolveChallenge` hiện có (archetype mới `api_2captcha` chạy
   TRƯỚC fallback click khi có config).
4. **Fail rẻ**: không có key → lỗi `E_NEED_CONFIG` ngay, không gọi mạng.
   Không có sitekey → `E_NEED_SNAPSHOT`-style hint. Không đốt tiền của user:
   mỗi lần solve thật chỉ xảy ra khi có key + trang có widget thật.

## Luồng kỹ thuật

### Hai tầng solve (đã kiểm chứng live 2026-10-28)

- **Tầng 1 — miễn phí, human click**: `challengeType:"checkbox"` + `human:true`
  (WindMouse + stealth) click checkbox thật. Sau click, poll `tokenPresent`
  tối đa ~4s (8×500ms). Nếu provider mở challenge ảnh/interactive (bframe
  reCAPTCHA / cdn-cgi Cloudflare / hcaptcha — phát hiện qua wrapper visible
  vì challenge nằm trong cross-origin iframe, probe main-frame không thấy),
  trả về `challengeOpen:true, requiresVisualSelection:true` kèm hint route
  sang tầng 2. Bằng chứng thật trên demo page: click trúng chính xác
  (lệch ~2px so với tâm anchor iframe), Google **escalate image challenge**
  cho session CDP → tầng 1 dừng trung thực, không đoán mò, không đốt tiền.
- **Tầng 2 — 2captcha API (paid, 1 call)**: khi có key (storage/args) hoặc
  tầng 1 escalate. Toàn bộ vòng in.php → poll res.php → inject token qua
  callback tự discover → verify chạy trong extension, agent chỉ nhận JSON
  compact đã mask.

```
click{solveChallenge:true, captchaProvider:"2captcha"}
  └─ executeSolveChallenge (lib/os-matrix.mjs)
       1. collectBotDetectionExpression → provider/sitekey/pageUrl/callbackPaths/tokenPresent
       2. resolveTwoCaptchaConfig: args.captchaApiKey ?? chrome.storage.local["oc:captcha_config:v1"]
          (không key → ToolError E_BAD_ARGS kèm hint cách set, không gọi mạng)
       3. planTwoCaptchaRequest(detect, args) → {method, params}
            recaptcha v2 checkbox/callback → userrecaptcha (+data-callback handling)
            recaptcha v2 invisible         → userrecaptcha + invisible=1
            recaptcha v3                   → userrecaptcha + version=v3 + action + min_score
            turnstile(+challenge)          → turnstile (+action/data)
            hcaptcha                       → hcaptcha
            funcaptcha                     → funcaptcha (publickey)
            image/normal (base64)          → base64 + body (phase 2, chưa làm ở T153)
       4. GET https://2captcha.com/in.php?key=..&method=..&json=1  (fetch trong SW;
          fallback: fetch trong page context qua evalCdp awaitPromise nếu CORS chặn)
       5. poll GET res.php?action=get&id=.. mỗi 5s, tối đa captchaTimeoutMs (default 120000)
       6. inject token:
            a. gọi callback đã discover (window.verifyDemoRecaptcha / ___grecaptcha_cfg path)
            b. set g-recaptcha-response / cf-turnstile-response + dispatch events
            c. (tùy chọn args.submit) click submit
       7. verify: P() lần nữa → tokenPresent/solved; trả R("api_2captcha", solved, {...masked})
```

Kết quả trả về (compact, đã mask):
`{via:"challenge", archetype:"api_2captcha", solved, method, taskId, tokenMask:"03AG****aB9c", waitedMs, callbackInvoked, injectedCount}`

## File được phép sửa (đúng bộ này, không refactor lan)

| File | Thay đổi |
|---|---|
| `docs/PLAN-v2.32.md` | plan này (mới) |
| `lib/os-matrix.mjs` | thêm `resolveTwoCaptchaConfig`, `planTwoCaptchaRequest`, `parseTwoCaptchaResponse`, `maskCaptchaSecret`, `solveWithTwoCaptcha` (injectable fetch/eval/sleep để unit-test); hook archetype `api_2captcha` vào `executeSolveChallenge` |
| `mcp/src/index.js` | schema `chrome_act`: `captchaProvider`, `captchaApiKey`, `captchaMethod`, `captchaCallback`, `captchaTimeoutMs` + mô tả |
| `test/unit/captcha-2captcha.test.mjs` | unit test pure: mapping method, parse OK/ERROR, mask, flow với fake fetch (không mạng) |
| `test/live/captcha-demo-2captcha.mjs` | live test trên 2captcha.com/vi/demo/recaptcha-v2-callback: inspect_params (bắt buộc), no-key → E_NEED_CONFIG (bắt buộc), solve thật (chạy khi có env `TWOCAPTCHA_API_KEY`, không có thì SKIP có lý do) |
| `package.json` | script `live:captcha-demo`, version 2.32.0 |
| `manifest.json` | version 2.32.0 |
| `README.md` | changelog 2.32.0 + đoạn giới thiệu ngắn |
| `docs/GUIDE-EN.md`, `docs/GUIDE-VI.md`, `docs/index.html` | version/test-count sync |
| `docs/REPORT-v2.32.md` | evidence report |
| `agents/tasks.json` | T153 |

**Không sửa**: `lib/tools-actions.js` (args đã pass-through), `lib/auth.js`
(re-export giữ nguyên), snapshot/dom/human/ai-*, popup.

## Bảo mật

- Không hardcode/commit API key. Key chỉ tồn tại trong `chrome.storage.local`
  hoặc env của live test. Secret scan gate vẫn chạy trên `.mjs`.
- Token giải được không log full; chỉ mask 4+4 ký tự.
- Live solve tốn tiền thật trên balance 2captcha của user → chỉ chạy khi user
  cung cấp key và xác nhận; mặc định test là SKIP.
- Không dùng flow này cho site production của bên thứ ba; demo/2captcha là
  môi trường tích hợp được chính họ cung cấp.

## Nghiệm thu

1. `npm test` xanh (thêm ~6-10 test, tổng ≥ 613).
2. `node scripts/gate.mjs` 12/12; tổng gzip lib ≤ 255KB (theo dõi vì os-matrix +~5KB).
3. `npm run live:captcha-demo` KHÔNG key: 2/2 bước bắt buộc PASS, bước solve SKIP.
4. `TWOCAPTCHA_API_KEY=... npm run live:captcha-demo`: solve thật
   `solved:true, callbackInvoked:true, tokenPresent:true` trên
   `2captcha.com/vi/demo/recaptcha-v2-callback` → điều kiện kiểm thử của user đạt.
5. Agent-side token cost: 1 tool call, kết quả < 200 ký tự; không snapshot bắt buộc.
6. PR review + CI xanh + merge thủ công; artifact 2.32.0 unsigned.

## Rủi ro / giới hạn

- CORS từ service worker tới `2captcha.com/in.php`: API GET của họ hỗ trợ
  `Access-Control-Allow-Origin: *`; nếu không, fallback page-context fetch qua
  CDP `awaitPromise`. Nếu cả hai bị chặn trên page CSP → trả lỗi mạng rõ ràng,
  không retry mù.
- Demo page là React render; widget có thể cần vài giây → live test chờ
  `iframe[src*=recaptcha]`/`g-recaptcha-response` xuất hiện (wait_for, không sleep mù).
- reCAPTCHA v2 callback demo xác nhận token server-side; nếu 2captcha trả token
  hết hạn (user balance/queue chậm) demo có thể báo lỗi → surfaced nguyên văn
  (masked) trong `data.lastResult`, không giấu.
- Các loại khác (turnstile/hcaptcha/funCaptcha/v3) được map method sẵn nhưng
  evidence live ở T153 chỉ bắt buộc với recaptcha-v2-callback; các demo khác
  của 2captcha có thể chạy bằng cùng flow khi user muốn (tốn phí).
