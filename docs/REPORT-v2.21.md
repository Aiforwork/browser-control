# OpenCode Browser Control — Release Verification Report (`v2.21.0`)

- **Version**: `2.21.0`
- **Phase**: Phase G (`T93`–`T98`) — CDP Stealth & Anti-Bot Evasion Suite (`emulate { action: "stealth" }`), 10-Dimension Fingerprint Trust-Score Auditor (`audit { mode: "fingerprint" }`), 9-Archetype Challenge Solver (`+coordinates`, `+token_inject` & Sitekey Extractor), Biometric Touch Contact Physics (`radiusX/Y`, `force`, `rotationAngle`, `tiltX/Y`), Control Center V3.8 (`#inspect-stealth`), & Live Multi-Hub Captcha / Fingerprint Benchmarks
- **Live Browser Instance**: `Chrome [oc10f7a8bbd2b8]` (`Extension san sang v2.21.0`)
- **Date**: `2026-10-26`

---

## 1. Executive Summary

All **94/94** roadmap tasks (`T01`–`T98`) are complete (`status: "done"`). Release `v2.21.0` has been verified end-to-end against both automated unit/scenario/gate suites and a live Chrome instance (`oc10f7a8bbd2b8`):

| Verification Suite | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **Unit & Integration Tests** | `npm test` | **542 / 542 PASS** | Zero failures across all 542 tests (`0` skipped) |
| **Scenario Harness** | `npm run scenario:all` | **24 / 24 PASS** | All 8 scenario suites (`24/24` subtests) pass |
| **12-Gate Quality Check** | `node scripts/gate.mjs` | **12 / 12 PASS** | Syntax, manifest, unit, size budget (`~123.5 KB / 128 KB`), privacy, i18n, scenarios |
| **Live Phase G Multi-Hub Suite** | `node test/live/phase-g.mjs` | **6 / 6 PASS** | Local stealth & fingerprint audit (`100/100`), `coordinates` + `token_inject` archetypes, biometric touch physics, live `bot.sannysoft.com`, live `2captcha.com` (`reCAPTCHA v2` + `Cloudflare Turnstile`), live Google/hCaptcha/Captcha.com sandboxes |
| **Live UI Dashboard Suite** | `node test/live/ui-dashboard.mjs` | **6 / 6 PASS** | Full-tab `popup.html?view=dashboard`, `#inspect-stealth`, `#inspect-storage`, `#dismiss-error`, 6 tabs, Dark & Light mode `100/100` A11y score |
| **Live Phase F E2E Suite** | `node test/live/phase-f.mjs` | **4 / 4 PASS** | `otpauth://` SHA-256 8-digit TOTP, `"Try another way"` + 6-box split-digit `totp_fill`, `extract_otp` + magic links, `rotate` + `text_captcha` (auto-math), `audit { mode: "storage" }` |
| **Live Phase E Suite** | `node test/live/phase-e.mjs` | **3 / 3 PASS** | Fuzzy selector suggestions (`B-17`), `screenshotOnError`, 5-archetype `solveChallenge`, Set-of-Mark (`annotate: true`), `autoScreenshot` |
| **Live Phase D Suite** | `node test/live/phase-d.mjs` | **5 / 5 PASS** | Human pointer/typing/scroll, multi-touch gestures, Turnstile solver + HITL handoff, TOTP + WebAuthn, performance audit |
| **Live Codex Parity Suite** | `node test/live/codex-parity.mjs` | **5 / 5 PASS** | Tab lease/claim/cleanup, held click/key, `select_text`, asset & bot audit, `element_info` |
| **Live Core Features Suite** | `node test/live/features.mjs` | **23 / 23 PASS** | Snapshot, self-healing, network/HAR, cookies/storage, trace/OTLP, visual diff, downloads |
| **Release Artifact Packaging** | `npm run package && npm run release:verify` | **PASS** | `dist/opencode-browser-control-v2.21.0.zip` verified with SHA-256 manifest |

---

## 2. Phase G (`T93`–`T98`) Feature & Live Verification Breakdown

### `T93` & `T94` — CDP Stealth & Anti-Bot Evasion (`emulate { action: "stealth" }`) + 10-Dimension Fingerprint Trust-Score Auditor (`audit { mode: "fingerprint" }`)
- **Implementation**:
  - `enableStealthMode` in `lib/auth.js` injects evasion patches both immediately into the active execution context (`Runtime.evaluate`) and persistently across navigations (`Page.addScriptToEvaluateOnNewDocument`): removes `navigator.webdriver`, spoofs realistic Chrome PDF `navigator.plugins` (5 plugins) & `mimeTypes`, ensures populated `window.chrome.runtime` / `app` / `csi` / `loadTimes`, patches `navigator.permissions.query({ name: "notifications" })`, overrides WebGL `UNMASKED_VENDOR_WEBGL` (`Google Inc. (Intel)`) and `UNMASKED_RENDERER_WEBGL`, sets `navigator.languages`, and cleans `cdc_*` / `__webdriver_*` markers.
  - `auditFingerprint` in `lib/auth.js` evaluates 10 anti-bot signals (`webdriver`, `cdcMarkers`, `chromeRuntime`, `pluginsCount`, `languages`, `webglVendor` / `webglRenderer`, `userAgentData`, `hardwareConcurrency`, `deviceMemory`, `screenConsistency`) and computes a `0–100` `trustScore` with actionable `leaks`.
- **Live Chrome E2E (`test/live/phase-g.mjs`)**:
  - `PASS stealth_and_fingerprint_audit_local (1144ms)`: `{"trustScore":100,"webdriver":false,"stealthActive":true,"pluginsCount":5,"languages":["vi-VN","en-US"],"webglVendor":"Google Inc. (Intel)"}`
  - `PASS live_fingerprint_benchmark_sannysoft (2567ms)`: `{"url":"https://bot.sannysoft.com/","title":"Antibot","webdriverCell":"missing (passed)","trustScore":100,"webdriver":false,"pluginsCount":5}`

### `T95` — 9-Archetype Challenge Solver (`+coordinates`, `+token_inject` & Sitekey Extractor)
- **Implementation**:
  - Added **Archetype 8 (`coordinates`)** (`[data-captcha-type="coordinates"]`, `.geetest_click`, `.capy-captcha`) to click ordered `[{ x, y }]` target points with human pointer trajectories (`clickPoints`).
  - Added **Archetype 9 (`token_inject`)** (`challengeToken` parameter) to inject solver tokens into `textarea[name="g-recaptcha-response"]`, `textarea[name="h-captcha-response"]`, `input[name="cf-turnstile-response"]`, `[data-captcha-token]`, invoke registered `___grecaptcha_cfg` / `window.onCaptchaSolved` callbacks, and extract `sitekey` across `[data-sitekey]` and provider iframe `k=` / `sitekey=` params.
- **Live Chrome E2E (`test/live/phase-g.mjs`)**:
  - `PASS nine_archetype_coordinates_and_token_inject (3247ms)`: `{"coordArchetype":"coordinates","coordPointsClicked":2,"coordSolved":true,"tokenArchetype":"token_inject","callbackInvoked":true,"submitted":false}`
  - `PASS live_developer_hubs_2captcha_turnstile_and_recaptcha (9885ms)`:
    - `https://2captcha.com/demo/recaptcha-v2`: `{"provider":"recaptcha","archetype":"checkbox","sitekey":"6LfD3PIbAAAAAJs_eEHvoOl75_83eXSqpPSRFJ_u","trustScore":100,"tokenInjected":true}`
    - `https://2captcha.com/demo/cloudflare-turnstile`: `{"provider":"cloudflare","archetype":"checkbox","sitekey":"3x00000000000000000000FF","trustScore":100,"tokenInjected":true}`
  - `PASS live_official_vendor_sandboxes_google_hcaptcha_captchacom (11227ms)`:
    - Google reCAPTCHA (`https://www.google.com/recaptcha/api2/demo`): `{"provider":"recaptcha","sitekey":"6Le-wvkSAAAAAPBMRTvw0Q4Muexq9bi0DJwx_mJ-","solveAttempted":true}`
    - hCaptcha (`https://accounts.hcaptcha.com/demo`): `{"provider":"hcaptcha","sitekey":"a5f74b19-9e45-40e0-b45d-47ff91b7a6c2","hasCheckboxTarget":true}`
    - Captcha.com (`https://captcha.com/demos/features/captcha-demo.aspx`): `{"archetype":null,"blocked":false}`

### `T96` — Biometric Touch Contact Physics (`emulate { action: "touch" }`)
- **Implementation**:
  - Upgraded `toolEmulate` (`action: "touch"`) in `lib/tools-extras.js` with sinusoidal pressure curve (`force` peaking at mid-stroke `0.78`), elliptical finger contact geometry (`radiusX`, `radiusY`), `rotationAngle`, and `tiltX` / `tiltY` on every `Input.dispatchTouchEvent` frame, returning a `biometric` summary.
- **Live Chrome E2E (`test/live/phase-g.mjs`)**:
  - `PASS biometric_touch_gesture_physics (501ms)`: `{"gesture":"swipe","frames":10,"biometric":{"radiusX":12.5,"radiusY":15.5,"peakForce":0.78,"rotationAngle":15,"tiltX":0,"tiltY":0},"domTouchEventsRecorded":9}`

### `T97` — Control Center V3.8 (`#inspect-stealth`)
- **Implementation**:
  - Added `#inspect-stealth` (`Stealth & Fingerprint`) inspector button in `popup.html`, `popup.js`, `lib/popup-helpers.js` (`formatStealthSummary`), and `background.js`.
- **Live Chrome E2E (`test/live/ui-dashboard.mjs`)**:
  - `PASS open_dashboard_tab (1765ms)`, `PASS snapshot_discovers_tabs_and_controls (264ms)`, `PASS interact_tabs_and_filters (1627ms)`, `PASS active_tab_inspectors (1216ms)` (`stealthOk: true`, `storageOk: true`, `authOk: true`), `PASS audit_dark_mode_100 (57ms)` (`score: 100`), `PASS audit_light_mode_100 (184ms)` (`score: 100`).
