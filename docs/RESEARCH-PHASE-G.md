# Phase G Research: Multi-Hub CAPTCHA Sandboxes, Anti-Fingerprint Stealth & Android `MotionEvent` Touch Physics (`v2.21.0`)

**Author**: UI/UX & Browser Extension Product Architecture Research  
**Target Release**: `v2.21.0`  
**Status**: Research & Architecture Specification  
**Related Files**: [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js), [`lib/human.js`](file:///D:/Tools/opencode-chrome-extension/lib/human.js), [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js), [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js), [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js), [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html)

---

## 1. Executive Summary

Following the delivery of universal 2FA/MFA (`otpauth://`, SHA-1/256/512, HOTP, split-digit `InputOTP`, context-scored `extract_otp`), 7-archetype challenge solving, and `audit { mode: "storage" }` in `v2.20.0` (Phase F), **Phase G (`v2.21.0`)** targets end-to-end compatibility and live benchmark verification across the three industry-standard testing tiers:

1. **Developer Test Hubs**:
   - **2Captcha Demo Hub** (`https://2captcha.com/demo`, `/cloudflare-turnstile`, `/recaptcha-v2`, `/recaptcha-v3`, `/funcaptcha`, `/geetest`)
   - **Anti-Captcha Demo** (`https://anti-captcha.com/demo`)
   - **CapSolver Playground** (`https://capsolver.com/demo`)
2. **Official Vendor Sandboxes**:
   - **Google reCAPTCHA v2 Demo** (`https://www.google.com/recaptcha/api2/demo`)
   - **Cloudflare Turnstile Demo** (`https://challenges.cloudflare.com/turnstile/v0/demo`)
   - **hCaptcha Official Demo** (`https://accounts.hcaptcha.com/demo`)
   - **GeeTest Official Demo** (`https://www.geetest.com/en/demo`)
   - **Captcha.com Classic OCR Demo** (`https://captcha.com/demos/features/captcha-demo.aspx`)
3. **Real-World Bot & Fingerprint Benchmarks**:
   - **Sannysoft Bot Test** (`https://bot.sannysoft.com`)
   - **CreepJS** (`https://abrahamjuliot.github.io/creepjs`)
   - **BrowserLeaks** (`https://browserleaks.com`)

Our analysis of these 11 benchmark targets and leading open-source repositories (`berstend/puppeteer-extra-plugin-stealth`, `Kaliiiiiiiiii-Vinyzu/patchright`, `2captcha/captcha-solver`, and Android's `GestureDescription` / `MotionEvent` pipeline) identified **three architectural pillars** required for `v2.21.0`:
- **Pillar 1 (`T93`)**: CDP Stealth & Anti-Fingerprint Emulation (`emulate { action: "stealth" | "stealth_status" | "stealth_reset" }`) + Bot/Fingerprint Readiness Audit (`audit { mode: "fingerprint" }`).
- **Pillar 2 (`T94`)**: Universal OOPIF / Closed-Shadow-DOM Target Resolution & **9-Archetype Challenge Solver** (adding Archetype 8 `coordinates` multi-point click for CapSolver/GeeTest/Anti-Captcha and Archetype 9 `token_inject` + automatic `data-callback` / `___grecaptcha_cfg.clients` callback invocation).
- **Pillar 3 (`T95`)**: Android `MotionEvent` Biometric Touch Physics (`pressure`, `radiusX`/`radiusY` touchMajor/touchMinor, `twist`, `tiltX`, `tiltY` dynamic curves in `lib/human.js`).

---

## 2. Deep-Dive Analysis of the 3 Benchmark Categories

### 2.1 Category 1 & 2: Developer Test Hubs & Official Vendor Sandboxes

| Benchmark Site | DOM & Frame Architecture | Token Field(s) | Callback / Submission Mechanism | Failure Mode Without Phase G |
| :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Turnstile** (`challenges.cloudflare.com`, `2captcha.com/demo/cloudflare-turnstile`) | Host `.cf-turnstile` or `[data-sitekey]` wraps either a **closed Shadow Root** (`mode: "closed"`) or a cross-origin OOPIF (`iframe[src*="challenges.cloudflare.com"]`, `300×65px`). | `input[name="cf-turnstile-response"]`, `input[name="g-recaptcha-response"]` | `data-callback="onTurnstileSuccess"` on `.cf-turnstile` or form submit button | `document.querySelector('#cf-turnstile-checkbox')` returns `null` inside closed Shadow DOM or cross-origin OOPIF; requires container/iframe left-offset (`x + 28, y + h/2`) bounding-box fallback. |
| **Google reCAPTCHA v2** (`google.com/recaptcha/api2/demo`, `2captcha.com/demo/recaptcha-v2`) | Anchor iframe `iframe[src*="recaptcha/api2/anchor"]` (`304×78px`, checkbox at `left + 28, top + 39`); challenge popup in `iframe[src*="recaptcha/api2/bframe"]`. | `textarea#g-recaptcha-response`, `textarea[name="g-recaptcha-response"]` | `data-callback` attribute or internal `window.___grecaptcha_cfg.clients[i]` callback tree | Clicking center `(152, 39)` hits the label/logo instead of the checkbox `(28, 39)`; injecting a token without invoking `___grecaptcha_cfg` leaves the Submit button disabled on SPA demos. |
| **hCaptcha Official Demo** (`accounts.hcaptcha.com/demo`) | Host `.h-captcha` contains `iframe[src*="hcaptcha.com"]` (`302×78px`) with `[data-hcaptcha-response]` on the iframe and `textarea[name="h-captcha-response"]`. | `textarea[name="h-captcha-response"]`, `iframe[data-hcaptcha-response]` | `data-callback` or form submit (`[type="submit"]`) | Cross-origin iframe hides inner `#checkbox`; requires outer iframe rect fallback (`x + 28, y + h/2`). |
| **GeeTest v3 / v4 & CapSolver / Anti-Captcha Coordinate Click** (`geetest.com/en/demo`, `2captcha.com/demo/geetest`, `capsolver.com/demo`) | Renders either a slide puzzle (`.geetest_slider_button`) or **Icon / Word Coordinate Click** canvas/image (`.geetest_item_wrap`, `.geetest_panel_next`, `[data-captcha-type="coordinates"]`) where 2–5 specific `(x, y)` points must be clicked in order. | `input[name="geetest_challenge"]`, `input[name="geetest_validate"]`, `input[name="geetest_seccode"]`, `[data-challenge-token]` | `.geetest_commit` / `.verify-btn` click or auto-submit after Nth point | Previously lacked an ordered multi-coordinate click archetype (`coordinates`) that converts relative/absolute `(x, y)` sequences into human Bézier clicks with inter-click dwell and Verify submission. |
| **Captcha.com Classic OCR Demo** (`captcha.com/demos/features/captcha-demo.aspx`) | Renders `<img id="c_captchademo_samplecaptcha_CaptchaImage">` alongside `<input id="CaptchaCodeTextBox">` and `<input type="submit" id="ValidateCaptchaButton">`. | Standard form input value | Standard form submission | Needs broader OCR/image selector coverage (`img[id*="CaptchaImage" i]`, `input[id*="CaptchaCode" i]`) in Archetype 7 (`text_captcha`). |

---

### 2.2 Category 3: Real-World Bot & Fingerprint Benchmarks (`Sannysoft`, `CreepJS`, `BrowserLeaks`)

We analyzed what `bot.sannysoft.com`, `abrahamjuliot.github.io/creepjs`, and `browserleaks.com` inspect when grading a browser session:

1. **Automation Flags (`navigator.webdriver` & CDC globals)**:
   - `navigator.webdriver === true` (or `Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver')` existing on the instance instead of returning `false` via a native-looking getter).
   - Residual ChromeDriver / CDP globals (`window.cdc_adoQpoasnfa76pfcZLmcfl_Array`, `window.__playwright`, `window.__puppeteer_evaluation_script__`, `window.domAutomation`, `window.domAutomationController`).
2. **Missing or Incomplete `window.chrome` Runtime Object**:
   - Sannysoft checks `window.chrome.runtime`, `window.chrome.app`, `window.chrome.csi()`, and `window.chrome.loadTimes()`.
3. **Permissions API Notification Discrepancy**:
   - `navigator.permissions.query({ name: 'notifications' })` returning `prompt` while `Notification.permission === 'denied'` in headless/automated contexts.
4. **Plugins & MimeTypes**:
   - `navigator.plugins.length === 0` in headless/unpatched sessions vs. standard Chromium PDF plugins (`PDF Viewer`, `Chrome PDF Viewer`, `Chromium PDF Viewer`, `Microsoft Edge PDF Viewer`, `WebKit built-in PDF`).
5. **Hardware, Locale & WebGL Consistency**:
   - `navigator.languages` empty or mismatched with `navigator.language`.
   - `navigator.hardwareConcurrency` or `navigator.deviceMemory` missing or `< 2`.
   - `WebGLRenderingContext.prototype.getParameter(37445)` (`UNMASKED_VENDOR_WEBGL`) / `37446` (`UNMASKED_RENDERER_WEBGL`) exposing `SwiftShader` or `Google Inc. (Google)` software rasterizers.
   - Broken `Function.prototype.toString()` on patched getters (CreepJS checks whether `navigator.permissions.query.toString()` returns `"function query() { [native code] }"`).

---

## 3. Open-Source Reference Architecture Analysis

### 3.1 `puppeteer-extra-plugin-stealth` & `patchright`
- **Dual-Stage Injection (`Page.addScriptToEvaluateOnNewDocument` + `Runtime.evaluate`)**:
  - `Page.addScriptToEvaluateOnNewDocument` ensures every subsequent navigation and child iframe on the tab receives the stealth shims *before* any page script executes.
  - Immediate `Runtime.evaluate` applies the same shims to the already-loaded document so `audit { mode: "fingerprint" }` or immediate interactions benefit without requiring a reload.
- **Native `toString()` Preservation**:
  - Wrapping patched functions/getters in a `WeakMap`-backed `Function.prototype.toString` proxy guarantees that `Function.prototype.toString.call(patchedFn)` returns `"function <name>() { [native code] }"`, preventing CreepJS lie detection from flagging overridden getters.

### 3.2 `2captcha/captcha-solver` & CapSolver Token Injection Architecture
In staging and QA pipelines where an external solver or test harness supplies a pre-solved token (`token: "03AFcWeA..."`), simply setting `textarea.value = token` is often insufficient on React/Vue/Angular SPAs (such as `2captcha.com/demo/recaptcha-v2`, `2captcha.com/demo/cloudflare-turnstile`, and `capsolver.com/demo`):
1. **DOM Field Population**:
   - Populate all matching response fields:
     - `textarea[name="g-recaptcha-response"]`, `#g-recaptcha-response`
     - `input[name="cf-turnstile-response"]`
     - `textarea[name="h-captcha-response"]`
     - `[data-challenge-token]`, `input[name="fc-token"]`, `input[name="captcha-token"]`
   - Dispatch `input` and `change` events (`{ bubbles: true }`).
2. **Callback Discovery & Execution**:
   - **Attribute Callback**: Read `data-callback` on `.g-recaptcha`, `.cf-turnstile`, `.h-captcha`, or `[data-sitekey]`. If `typeof window[cbName] === "function"`, invoke `window[cbName](token)`.
   - **`___grecaptcha_cfg.clients` Traversal**: Traverse `window.___grecaptcha_cfg?.clients` (up to depth 4) looking for any object property whose value is a `function` under a key named `callback` (or `promise-callback`), and invoke it with `token`.
   - **Custom QA Event**: Dispatch `new CustomEvent("oc:captcha-solved", { detail: { token } })` and mark `[data-solved="true"]` on the widget container.

### 3.3 Android `GestureDescription` & `MotionEvent` Touch Physics
Android's `MotionEvent` and `GestureDescription.StrokeDescription` model biological finger contact with a capacitive touchscreen using 6 physical parameters supported by Chromium's `Input.TouchPoint`:
1. **`force` (`pressure` $\in [0, 1]$)**:
   - Biological taps and swipes do not apply constant `0.6` pressure. Contact begins lightly (`~0.32` at `touchStart`), peaks mid-stroke (`~0.68..0.82` following $\sin(\pi \cdot t)$), and tapers off (`~0.28`) right before `touchEnd`.
2. **`radiusX` & `radiusY` (`touchMajor` / `touchMinor` in CSS px)**:
   - Finger pad deformation causes the contact ellipse to expand as `force` increases: `radiusX = round(9 + force * 5 + jitter)`, `radiusY = round(11 + force * 6 + jitter)` (slightly elliptical due to thumb/index finger angle).
3. **`rotationAngle` (`twist` $\in [0, 180]$) & `tiltX` / `tiltY` ($\in [-90, 90]$)**:
   - Natural thumb/finger posture introduces a slight orientation angle (`rotationAngle: 8..22°`) and subtle tilt (`tiltX: 4..12°`, `tiltY: -8..-3°`) that varies smoothly across `touchMove` frames.

---

## 4. Summary of Phase G Additions (9 Archetypes + Stealth + Audit)

| Component | Phase F (`v2.20.0`) | Phase G (`v2.21.0`) |
| :--- | :--- | :--- |
| **Challenge Archetypes** | 7 (`checkbox`, `slider`, `press_and_hold`, `visual_grid`, `overlay`, `rotate`, `text_captcha`) | **9 Archetypes**: adds **8. `coordinates`** (ordered multi-point click on canvas/image for CapSolver/GeeTest/Anti-Captcha) and **9. `token_inject`** (token injection + `data-callback` / `___grecaptcha_cfg.clients` invocation) + **OOPIF / Closed-Shadow-DOM fallback**. |
| **Emulate Actions** | `viewport`, `user_agent`, `network`, `cpu`, `geolocation`, `timezone`, `media`, `touch`, `totp`, `totp_fill`, `extract_otp`, `webauthn_*`, `reset` | Adds **`stealth`**, **`stealth_status`**, and **`stealth_reset`** (with automatic reset inside `emulate { action: "reset" }`). |
| **Audit Modes** | `a11y`, `assets`, `bot_detection`, `auth_state`, `performance`, `storage` | Adds **`fingerprint`** (`audit { mode: "fingerprint" }`), returning `score` (`0..100`), `riskLevel` (`low`/`medium`/`high`), `signals`, and `issues`. |
| **Touch Physics (`lib/human.js`)** | Static `radiusX: 11, radiusY: 11, force: 0.6` | Dynamic Android `MotionEvent` physics (`force` bell curve, elliptical `radiusX`/`radiusY`, `rotationAngle`, `tiltX`, `tiltY`). |
| **Popup Control Center & Subagents** | 3 quick-diagnostic buttons, 40 subagents | **Control Center V3.8**: adds **4th button `#inspect-stealth`** (`Stealth & FP`) + **`formatStealthFingerprintSummary`** + expands roster to **42 OpenCode subagents** (`stealth-fingerprint-engineer`, `captcha-sandbox-engineer`). |
