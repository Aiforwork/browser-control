Feature: M03 - Chuột Sinh Học Cubic Bezier + Fitts's Law, Chống Phát Hiện Bot, Vượt CAPTCHA (F03/F07) & 2FA TOTP (F19)
  As an AI Browser Agent Engineer
  I want to verify M03 (CDP Input + Stealth Engine) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M03-01] Sinh quỹ đạo chuột Cubic Bezier + Fitts's Law và phát sự kiện phần cứng CDP (isTrusted: true)
    Given Module lib/human.js và dispatchHumanBezierClick trong lib/ai-studio.mjs sẵn sàng.
    When Gọi dispatchHumanBezierClick(tabId, sendCdp, { x: 300, y: 200, w: 80, h: 36, steps: 14 }).
    Then expected behavior matches {"ok":true,"bezierSteps_gte":12,"dispatched_mouseMoved":true,"dispatched_mousePressed":true,"dispatched_mouseReleased":true,"verification_command":"node --test test/unit/human.test.mjs"}
    And Karpathy verifier "node --test test/unit/human.test.mjs" exits with code 0

  Scenario: [NODE-M03-02] Nhịp gõ bàn phím sinh học (Digram Cadence) và phân giải tổ hợp phím vật lý CDP (Ctrl+A, Enter, Control++)
    Given Module lib/keyboard.js (parseKey, keyEventPayloads) và hàm buildTypingSchedule trong lib/human.js sẵn sàng.
    When Gọi buildTypingSchedule('the. A', { wpm: 68 }) và parseKey('Control_L+Shift_L+a'), parseKey('Control++'), keyEventPayloads(parseKey('ArrowDown')).
    Then expected behavior matches {"ok":true,"digram_faster_than_boundary":true,"plus_not_enter":true,"rawKeyDown_for_navigation":true,"verification_command":"node --test test/unit/keyboard.test.mjs"}
    And Karpathy verifier "node --test test/unit/keyboard.test.mjs" exits with code 0

  Scenario: [NODE-M03-03] Phát hiện và xác thực Cloudflare Turnstile / reCAPTCHA bằng quỹ đạo chuột sinh học (AGI F03)
    Given Trang web chứa iframe Cloudflare Turnstile tại tọa độ (248, 312) kích thước 300x65.
    When Gọi runCaptchaVerifySkill({ tabId: 5, sendCdp }) hoặc gửi lệnh '/f3 xác thực captcha chống bot'.
    Then expected behavior matches {"ok":true,"detected":true,"verified":true,"challengeType":"cloudflare_turnstile","trajectorySteps_gte":12,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M03-04] Giải 9 dạng thử thách chống bot nâng cao: kéo thanh trượt (Slider Overshoot), nhấn giữ (Press-and-Hold), xoay ảnh, lưới hình ảnh, giải toán & cảm ứng đa điểm
    Given Trang web hiển thị thử thách slider, press_and_hold, rotate, visual_grid, text_captcha hoặc yêu cầu vuốt/chạm cảm ứng đa điểm.
    When Gọi planSliderSteps(100, 200, 240), planHoldSteps(150, 250, 1200), buildTouchGesturePoints('pinch', ...) và click({ solveChallenge: true }).
    Then expected behavior matches {"ok":true,"slider_overshoot_settled":true,"hold_micro_tremor":true,"multi_archetype_solved":true,"verification_command":"node --test test/unit/human.test.mjs test/unit/auth.test.mjs"}
    And Karpathy verifier "node --test test/unit/human.test.mjs test/unit/auth.test.mjs" exits with code 0

  Scenario: [NODE-M03-05] Sinh mã 2FA TOTP 6–8 chữ số chuẩn RFC-6238, tự bù trễ chu kỳ 30s (nextCode), bóc OTP từ tab Email và giả lập Passkey WebAuthn (AGI F19)
    Given Module lib/auth.js (generateTotp, parseOtpAuthUri, fillTotpOrMfa, handleWebAuthnEmulate) và tính năng F19 trong lib/ai-studio.mjs sẵn sàng.
    When Gọi generateTotp, emulate({ action: 'totp_fill', timestampMs: 29000 }), emulate({ action: 'extract_otp' }), emulate({ action: 'webauthn_enable' }) và runUniversalAgiFeatureSkill({ featureId: 19 }).
    Then expected behavior matches {"ok":true,"code":"F19","totp_digits":6,"rollover_uses_nextCode":true,"webauthn_virtual_authenticator":true,"verification_command":"node --test test/unit/auth.test.mjs"}
    And Karpathy verifier "node --test test/unit/auth.test.mjs" exits with code 0

  Scenario: [NODE-M03-06] Kích hoạt tàng hình chống nhận diện tự động hóa (Stealth Mode) và kiểm toán vân tay trình duyệt đạt điểm tin cậy 100/100
    Given Tab trình duyệt chưa bật Stealth (navigator.webdriver = true, pluginsCount = 0, trustScore = 40).
    When Gọi emulate({ tabId: 1, action: 'stealth' }) sau đó kiểm tra bằng audit({ tabId: 1, mode: 'fingerprint' }).
    Then expected behavior matches {"ok":true,"stealthActive":true,"webdriver":false,"pluginsCount":3,"trustScore":100,"verification_command":"node --test test/unit/auth.test.mjs"}
    And Karpathy verifier "node --test test/unit/auth.test.mjs" exits with code 0

