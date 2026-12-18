# BƯỚC 2: PHẠM VI MODULE M03 (C3 COMPONENT ZOOM-IN) — Chuột Sinh Học Cubic Bezier + Fitts's Law, Chống Phát Hiện Bot, Vượt CAPTCHA (F03/F07) & 2FA TOTP (F19)

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M03: Chuột Sinh Học Cubic Bezier + Fitts's Law, Chống Phát Hiện Bot, Vượt CAPTCHA (F03/F07) & 2FA TOTP (F19)** (`CDP Input + Stealth Engine`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M03
```mermaid
flowchart LR
    subgraph M03_Scope["C3 Component Scope: M03"]
        direction TB
        F1["File: lib/human.js"]
        F2["File: lib/keyboard.js"]
        F3["File: lib/auth.js"]
        F4["File: lib/tools-actions.js"]
        F5["File: lib/ai-studio.mjs"]
        SF_1["F03.1: Cubic Bezier Trajectory & Fitts's Law Target Jitter (AGI F07)"]
        SF_2["F03.2: Cross-Origin Biometric CAPTCHA & Cloudflare Turnstile Verifier (AGI F03)"]
        SF_3["F03.3: RFC-6238 2FA TOTP Generator, OTP Extractor & WebAuthn Virtual Authenticator (AGI F19)"]
        SF_4["F03.4: Anti-Fingerprinting Stealth Patches"]
        N_NODE_M03_01["Verifier NODE-M03-01"]
        N_NODE_M03_02["Verifier NODE-M03-02"]
        N_NODE_M03_03["Verifier NODE-M03-03"]
        N_NODE_M03_04["Verifier NODE-M03-04"]
        N_NODE_M03_05["Verifier NODE-M03-05"]
        N_NODE_M03_06["Verifier NODE-M03-06"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M03_01
    SF_2 --> N_NODE_M03_02
    SF_3 --> N_NODE_M03_03
    SF_4 --> N_NODE_M03_04
    SF_4 --> N_NODE_M03_05
    SF_4 --> N_NODE_M03_06
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M03
- `lib/human.js`
- `lib/keyboard.js`
- `lib/auth.js`
- `lib/tools-actions.js`
- `lib/ai-studio.mjs`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F03.1 — Cubic Bezier Trajectory & Fitts's Law Target Jitter (AGI F07)**: Sinh quỹ đạo di chuột cong tự nhiên (buildBezierPath) với tốc độ biến thiên ease-in-out, điểm rơi lệch chuẩn Gaussian trong vùng phần tử và hiển thị con trỏ #__oc_human_cursor.
- **F03.2 — Cross-Origin Biometric CAPTCHA & Cloudflare Turnstile Verifier (AGI F03)**: Tự động phát hiện iframe Cloudflare Turnstile, Google reCAPTCHA v2, hCaptcha, Press & Hold; tính tọa độ tâm ô checkbox ở viewport cha và click bằng chuột phần cứng Bezier.
- **F03.3 — RFC-6238 2FA TOTP Generator, OTP Extractor & WebAuthn Virtual Authenticator (AGI F19)**: Sinh mã xác thực 2FA TOTP 6 số theo thời gian thực, tự động điền vào ô OTP trên trang web và giả lập khóa bảo mật WebAuthn/Passkey.
- **F03.4 — Anti-Fingerprinting Stealth Patches**: Ẩn dấu vết navigator.webdriver, chuẩn hóa chrome.runtime, plugins, languages và WebGL vendor để vượt qua các bộ kiểm tra bot.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M03.md` hoặc `bdd_features/m03_human_bezier_stealth_captcha_totp.feature`)
