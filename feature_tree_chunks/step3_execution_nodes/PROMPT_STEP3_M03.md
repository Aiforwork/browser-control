# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M03

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M03 (Chuột Sinh Học Cubic Bezier + Fitts's Law, Chống Phát Hiện Bot, Vượt CAPTCHA (F03/F07) & 2FA TOTP (F19))** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M03-01] Sinh quỹ đạo chuột Cubic Bezier + Fitts's Law và phát sự kiện phần cứng CDP (isTrusted: true) (Thuộc `F03.1`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/human.js và dispatchHumanBezierClick trong lib/ai-studio.mjs sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi dispatchHumanBezierClick(tabId, sendCdp, { x: 300, y: 200, w: 80, h: 36, steps: 14 }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"bezierSteps_gte":12,"dispatched_mouseMoved":true,"dispatched_mousePressed":true,"dispatched_mouseReleased":true,"verification_command":"node --test test/unit/human.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/human.js và dispatchHumanBezierClick trong lib/ai-studio.mjs sẵn sàng.), WHEN (Gọi dispatchHumanBezierClick(tabId, sendCdp, { x: 300, y: 200, w: 80, h: 36, steps: 14 }).), THE M03 SHALL đảm bảo (`{"ok":true,"bezierSteps_gte":12,"dispatched_mouseMoved":true,"dispatched_mousePressed":true,"dispatched_mouseReleased":true,"verification_command":"node --test test/unit/human.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M03-01] Sinh quỹ đạo chuột Cubic Bezier + Fitts's Law và phát sự kiện phần cứng CDP (isTrusted: true)
    Given Module lib/human.js và dispatchHumanBezierClick trong lib/ai-studio.mjs sẵn sàng.
    When Gọi dispatchHumanBezierClick(tabId, sendCdp, { x: 300, y: 200, w: 80, h: 36, steps: 14 }).
    Then kết quả phải thỏa mãn `{"ok":true,"bezierSteps_gte":12,"dispatched_mouseMoved":true,"dispatched_mousePressed":true,"dispatched_mouseReleased":true,"verification_command":"node --test test/unit/human.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/human.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/human.test.mjs`

## [NODE-M03-02] Nhịp gõ bàn phím sinh học (Digram Cadence) và phân giải tổ hợp phím vật lý CDP (Ctrl+A, Enter, Control++) (Thuộc `F03.1`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/keyboard.js (parseKey, keyEventPayloads) và hàm buildTypingSchedule trong lib/human.js sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi buildTypingSchedule('the. A', { wpm: 68 }) và parseKey('Control_L+Shift_L+a'), parseKey('Control++'), keyEventPayloads(parseKey('ArrowDown')).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"digram_faster_than_boundary":true,"plus_not_enter":true,"rawKeyDown_for_navigation":true,"verification_command":"node --test test/unit/keyboard.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/keyboard.js (parseKey, keyEventPayloads) và hàm buildTypingSchedule trong lib/human.js sẵn sàng.), WHEN (Gọi buildTypingSchedule('the. A', { wpm: 68 }) và parseKey('Control_L+Shift_L+a'), parseKey('Control++'), keyEventPayloads(parseKey('ArrowDown')).), THE M03 SHALL đảm bảo (`{"ok":true,"digram_faster_than_boundary":true,"plus_not_enter":true,"rawKeyDown_for_navigation":true,"verification_command":"node --test test/unit/keyboard.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M03-02] Nhịp gõ bàn phím sinh học (Digram Cadence) và phân giải tổ hợp phím vật lý CDP (Ctrl+A, Enter, Control++)
    Given Module lib/keyboard.js (parseKey, keyEventPayloads) và hàm buildTypingSchedule trong lib/human.js sẵn sàng.
    When Gọi buildTypingSchedule('the. A', { wpm: 68 }) và parseKey('Control_L+Shift_L+a'), parseKey('Control++'), keyEventPayloads(parseKey('ArrowDown')).
    Then kết quả phải thỏa mãn `{"ok":true,"digram_faster_than_boundary":true,"plus_not_enter":true,"rawKeyDown_for_navigation":true,"verification_command":"node --test test/unit/keyboard.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/keyboard.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/keyboard.test.mjs`

## [NODE-M03-03] Phát hiện và xác thực Cloudflare Turnstile / reCAPTCHA bằng quỹ đạo chuột sinh học (AGI F03) (Thuộc `F03.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web chứa iframe Cloudflare Turnstile tại tọa độ (248, 312) kích thước 300x65.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runCaptchaVerifySkill({ tabId: 5, sendCdp }) hoặc gửi lệnh '/f3 xác thực captcha chống bot'.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"detected":true,"verified":true,"challengeType":"cloudflare_turnstile","trajectorySteps_gte":12,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web chứa iframe Cloudflare Turnstile tại tọa độ (248, 312) kích thước 300x65.), WHEN (Gọi runCaptchaVerifySkill({ tabId: 5, sendCdp }) hoặc gửi lệnh '/f3 xác thực captcha chống bot'.), THE M03 SHALL đảm bảo (`{"ok":true,"detected":true,"verified":true,"challengeType":"cloudflare_turnstile","trajectorySteps_gte":12,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M03-03] Phát hiện và xác thực Cloudflare Turnstile / reCAPTCHA bằng quỹ đạo chuột sinh học (AGI F03)
    Given Trang web chứa iframe Cloudflare Turnstile tại tọa độ (248, 312) kích thước 300x65.
    When Gọi runCaptchaVerifySkill({ tabId: 5, sendCdp }) hoặc gửi lệnh '/f3 xác thực captcha chống bot'.
    Then kết quả phải thỏa mãn `{"ok":true,"detected":true,"verified":true,"challengeType":"cloudflare_turnstile","trajectorySteps_gte":12,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M03-04] Giải 9 dạng thử thách chống bot nâng cao: kéo thanh trượt (Slider Overshoot), nhấn giữ (Press-and-Hold), xoay ảnh, lưới hình ảnh, giải toán & cảm ứng đa điểm (Thuộc `F03.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web hiển thị thử thách slider, press_and_hold, rotate, visual_grid, text_captcha hoặc yêu cầu vuốt/chạm cảm ứng đa điểm.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi planSliderSteps(100, 200, 240), planHoldSteps(150, 250, 1200), buildTouchGesturePoints('pinch', ...) và click({ solveChallenge: true }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"slider_overshoot_settled":true,"hold_micro_tremor":true,"multi_archetype_solved":true,"verification_command":"node --test test/unit/human.test.mjs test/unit/auth.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web hiển thị thử thách slider, press_and_hold, rotate, visual_grid, text_captcha hoặc yêu cầu vuốt/chạm cảm ứng đa điểm.), WHEN (Gọi planSliderSteps(100, 200, 240), planHoldSteps(150, 250, 1200), buildTouchGesturePoints('pinch', ...) và click({ solveChallenge: true }).), THE M03 SHALL đảm bảo (`{"ok":true,"slider_overshoot_settled":true,"hold_micro_tremor":true,"multi_archetype_solved":true,"verification_command":"node --test test/unit/human.test.mjs test/unit/auth.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M03-04] Giải 9 dạng thử thách chống bot nâng cao: kéo thanh trượt (Slider Overshoot), nhấn giữ (Press-and-Hold), xoay ảnh, lưới hình ảnh, giải toán & cảm ứng đa điểm
    Given Trang web hiển thị thử thách slider, press_and_hold, rotate, visual_grid, text_captcha hoặc yêu cầu vuốt/chạm cảm ứng đa điểm.
    When Gọi planSliderSteps(100, 200, 240), planHoldSteps(150, 250, 1200), buildTouchGesturePoints('pinch', ...) và click({ solveChallenge: true }).
    Then kết quả phải thỏa mãn `{"ok":true,"slider_overshoot_settled":true,"hold_micro_tremor":true,"multi_archetype_solved":true,"verification_command":"node --test test/unit/human.test.mjs test/unit/auth.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/human.test.mjs test/unit/auth.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/human.test.mjs test/unit/auth.test.mjs`

## [NODE-M03-05] Sinh mã 2FA TOTP 6–8 chữ số chuẩn RFC-6238, tự bù trễ chu kỳ 30s (nextCode), bóc OTP từ tab Email và giả lập Passkey WebAuthn (AGI F19) (Thuộc `F03.3`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/auth.js (generateTotp, parseOtpAuthUri, fillTotpOrMfa, handleWebAuthnEmulate) và tính năng F19 trong lib/ai-studio.mjs sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi generateTotp, emulate({ action: 'totp_fill', timestampMs: 29000 }), emulate({ action: 'extract_otp' }), emulate({ action: 'webauthn_enable' }) và runUniversalAgiFeatureSkill({ featureId: 19 }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"code":"F19","totp_digits":6,"rollover_uses_nextCode":true,"webauthn_virtual_authenticator":true,"verification_command":"node --test test/unit/auth.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/auth.js (generateTotp, parseOtpAuthUri, fillTotpOrMfa, handleWebAuthnEmulate) và tính năng F19 trong lib/ai-studio.mjs sẵn sàng.), WHEN (Gọi generateTotp, emulate({ action: 'totp_fill', timestampMs: 29000 }), emulate({ action: 'extract_otp' }), emulate({ action: 'webauthn_enable' }) và runUniversalAgiFeatureSkill({ featureId: 19 }).), THE M03 SHALL đảm bảo (`{"ok":true,"code":"F19","totp_digits":6,"rollover_uses_nextCode":true,"webauthn_virtual_authenticator":true,"verification_command":"node --test test/unit/auth.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M03-05] Sinh mã 2FA TOTP 6–8 chữ số chuẩn RFC-6238, tự bù trễ chu kỳ 30s (nextCode), bóc OTP từ tab Email và giả lập Passkey WebAuthn (AGI F19)
    Given Module lib/auth.js (generateTotp, parseOtpAuthUri, fillTotpOrMfa, handleWebAuthnEmulate) và tính năng F19 trong lib/ai-studio.mjs sẵn sàng.
    When Gọi generateTotp, emulate({ action: 'totp_fill', timestampMs: 29000 }), emulate({ action: 'extract_otp' }), emulate({ action: 'webauthn_enable' }) và runUniversalAgiFeatureSkill({ featureId: 19 }).
    Then kết quả phải thỏa mãn `{"ok":true,"code":"F19","totp_digits":6,"rollover_uses_nextCode":true,"webauthn_virtual_authenticator":true,"verification_command":"node --test test/unit/auth.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/auth.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/auth.test.mjs`

## [NODE-M03-06] Kích hoạt tàng hình chống nhận diện tự động hóa (Stealth Mode) và kiểm toán vân tay trình duyệt đạt điểm tin cậy 100/100 (Thuộc `F03.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Tab trình duyệt chưa bật Stealth (navigator.webdriver = true, pluginsCount = 0, trustScore = 40).
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi emulate({ tabId: 1, action: 'stealth' }) sau đó kiểm tra bằng audit({ tabId: 1, mode: 'fingerprint' }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"stealthActive":true,"webdriver":false,"pluginsCount":3,"trustScore":100,"verification_command":"node --test test/unit/auth.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Tab trình duyệt chưa bật Stealth (navigator.webdriver = true, pluginsCount = 0, trustScore = 40).), WHEN (Gọi emulate({ tabId: 1, action: 'stealth' }) sau đó kiểm tra bằng audit({ tabId: 1, mode: 'fingerprint' }).), THE M03 SHALL đảm bảo (`{"ok":true,"stealthActive":true,"webdriver":false,"pluginsCount":3,"trustScore":100,"verification_command":"node --test test/unit/auth.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M03-06] Kích hoạt tàng hình chống nhận diện tự động hóa (Stealth Mode) và kiểm toán vân tay trình duyệt đạt điểm tin cậy 100/100
    Given Tab trình duyệt chưa bật Stealth (navigator.webdriver = true, pluginsCount = 0, trustScore = 40).
    When Gọi emulate({ tabId: 1, action: 'stealth' }) sau đó kiểm tra bằng audit({ tabId: 1, mode: 'fingerprint' }).
    Then kết quả phải thỏa mãn `{"ok":true,"stealthActive":true,"webdriver":false,"pluginsCount":3,"trustScore":100,"verification_command":"node --test test/unit/auth.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/auth.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/auth.test.mjs`

