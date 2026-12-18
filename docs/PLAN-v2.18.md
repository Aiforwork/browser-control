# Plan v2.18.0 (Phase D) — Human Physics, Challenge/HITL Handoff, WebAuthn/TOTP Auth & QA Web Vitals

**Updated**: 2026-10-25  
**Status**: Approved Architecture & Implementation Plan (`T74`–`T80`)  
**Baseline**: `v2.17.0` (`527` unit/integration tests passing, `12/12` gate checks, `119.6 KB / 128.0 KB` gzip budget, 47 tools, 6 MV3 permissions)

---

## 1. Architectural Strategy: Zero Permission Growth & 47-Tool Contract Stability

To ship all Phase D capabilities rapidly while keeping the **12 automated gates (`scripts/gate.mjs`)** green and preserving the `8.4 KB` gzip budget margin (`119.6 KB / 128.0 KB`):

1. **Unchanged 6 MV3 Permissions**: Everything in Phase D runs over existing `chrome.debugger` CDP domains (`Input`, `Emulation`, `WebAuthn`, `Performance`, `Runtime`), `chrome.tabs`, `chrome.storage.session`, and Web standard `crypto.subtle`. Zero new permissions, zero content scripts, zero `<all_urls>`.
2. **Additive Parameter & Mode Enrichment Across Existing 47 Tools**:
   - Rather than inflating tool count and forcing MCP schema sprawl, Phase D extends existing tools with backward-compatible modes and options (plus exposes matching pass-through parameters in `opencode-chrome-mcp/src/index.js`):
     - `click`, `hover`, `scroll`, `type` → `human: true` (human-like Fitts/Bézier/minimum-jerk trajectories, safe inner-box jitter, natural hold, and digram typing cadence), mobile touch gestures (`gesture: "tap" | "double_tap" | "long_press" | "swipe" | "pinch"`), and `solveChallenge: true` (safe QA Turnstile/reCAPTCHA/hCaptcha checkbox click).
     - `wait_for` → `challengeResolved: true` (Human-in-the-Loop handoff mode: marks tab `"handoff"`, brings to foreground, and resumes automatically when the challenge clears).
     - `emulate` → `touch` / `touch_reset` (`Emulation.setTouchEmulationEnabled`), `webauthn_enable` / `webauthn_status` / `webauthn_credentials` / `webauthn_clear` / `webauthn_disable` (CDP Virtual Authenticator for Passkey/FIDO2 testing), and `totp` (RFC 6238 6-digit OTP generator).
     - `audit` → Enhanced `mode: "bot_detection"` (with `sitekey`, `isTestKey`, `widgetBox`, `checkboxTarget`, `recommendedAction`), new `mode: "auth_state"` (OAuth/SSO provider, login/2FA/passkey fields, and OAuth popup tab detection), and new `mode: "performance"` (CDP `Performance.getMetrics` + Web Vitals `TTFB`, `FCP`, `LCP`, `CLS`, `JSHeap`, and `0–100` QA performance score).

```mermaid
flowchart LR
  T74["T74: lib/human.js — Pointer, Typing & Mobile Touch Physics"]
  T75["T75: Challenge Widget Solver & HITL Handoff"]
  T76["T76: lib/auth.js — WebAuthn Virtual Passkeys, TOTP & Auth State"]
  T77["T77: QA Performance & Web Vitals Audit"]
  T78["T78: Control Center V3.5 UI & Skill Pack v3.5"]
  T79["T79: Unit & Integration Test Suites"]
  T80["T80: Live Chrome Verification & v2.18.0 Release"]

  T74 --> T75
  T74 & T75 & T76 & T77 --> T78 --> T79 --> T80
```

---

## 2. Detailed Task Specifications (`T74` – `T80`)

### T74 — Human-Like Pointer, Typing & Mobile Touch Physics (`lib/human.js`, `lib/tools-actions.js`, `lib/tools.js`, `lib/tools-extras.js`)

Create `lib/human.js` (`~4.5 KB` raw, pure math + CDP dispatch helpers, zero external dependencies):

1. **Pure Mathematical Exports (Unit-Testable Without Browser)**:
   - `fittsDurationMs(distancePx, targetWidthPx, { a = 75, b = 85, minMs = 90, maxMs = 680 } = {})`: Computes Fitts's Law duration $T = a + b \log_2(1 + D / \max(8, W))$.
   - `minJerk(t)`: Evaluates $10t^3 - 15t^4 + 6t^5$ for $t \in [0, 1]$.
   - `pickTargetPoint(box, { rng = Math.random, marginRatio = 0.2 } = {})`: Picks a jittered point `(x, y)` inside the inner $60\%$ of `{ x, y, w, h }` (never dead-center unless `w <= 4 || h <= 4`).
   - `buildBezierPath(from, to, { steps, overshoot = true, rng = Math.random } = {})`: Generates an array of `{ x, y, dtMs }` points along a randomized cubic Bézier curve reparameterized by `minJerk(t)`, adding a realistic overshoot + correction sub-arc when Euclidean distance $D > 260\text{px}$.
   - `buildTypingSchedule(text, { wpm = 68, rng = Math.random } = {})`: Returns `[{ char, dwellMs, flightMs }]` with digram speedups (`th`, `he`, `in`, `er`, `an`, `ng`, `tr`, `ch`), shift/symbol hesitation, and word-boundary pauses.
   - `buildTouchGesturePoints(gesture, { x, y, toX, toY, scale = 1.5, steps = 12, holdMs = 550 } = {})`: Builds frame-by-frame single-finger or dual-finger touch point arrays for `tap`, `double_tap`, `long_press`, `swipe`, and `pinch`.
2. **CDP Dispatch Integration**:
   - **`click` & `hover`**: When `args.human === true`, resolve target `box`, sample `pickTargetPoint(box)`, move from the tab's last cursor position along `buildBezierPath` via `Input.dispatchMouseEvent({ type: "mouseMoved" })`, and hold `mousePressed` for a natural `45–95ms` before `mouseReleased`. Return `data.human: { points, durationMs, target: { x, y } }`.
   - **Mobile Touch Gestures in `click` (`args.gesture`)**: Support `gesture: "tap" | "double_tap" | "long_press" | "swipe" | "pinch"` using `Input.dispatchTouchEvent` (`touchStart`, interpolated `touchMove` frames, `touchEnd`), returning `data.via = "touch"` and `data.gesture`.
   - **Human Scroll (`scroll { human: true }`)**: Break `delta_y` / `delta_x` into 4–8 eased wheel inertia ticks (`minJerk` derivative bell curve) instead of a single instant jump.
   - **Human Typing (`type { human: true }`)**: Dispatch per-character `keyDown`/`keyUp` (or `Input.insertText` for non-ASCII) using `buildTypingSchedule` dwell and flight delays.
   - **Touch Emulation (`emulate { action: "touch" | "touch_reset" }`)**: Calls `Emulation.setTouchEmulationEnabled({ enabled: true, maxTouchPoints: 5 })` and `Emulation.setEmitTouchEventsForMouse({ enabled: true, configuration: "mobile" })`.

---

### T75 — Challenge / CAPTCHA Inspection, QA Widget Solver & HITL Handoff (`lib/tools-extras.js`, `lib/tools-actions.js`, `lib/tools.js`)

1. **Enhanced `audit { mode: "bot_detection" }`**:
   - Detect official vendor QA test sitekeys:
     - Cloudflare Turnstile: `1x00000000000000000000AA`, `2x00000000000000000000AB`, `3x00000000000000000000FF`, `1x00000000000000000000BB`, `2x00000000000000000000BB`
     - Google reCAPTCHA: `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI`
     - hCaptcha: `10000000-ffff-ffff-ffff-000000000001`, `20000000-ffff-ffff-ffff-000000000002`
   - Locate challenge widget/iframe bounding box (`widgetBox`) and compute the interactive checkbox click target (`checkboxTarget: { x, y, selector, frame }`).
   - Report `sitekey`, `isTestKey`, `tokenPresent` (checking `input[name="cf-turnstile-response"]`, `textarea[name="g-recaptcha-response"]`, `textarea[name="h-captcha-response"]`), and `recommendedAction` (`"solve_challenge"` | `"wait_handoff"` | `"none"`).
2. **QA Challenge Checkbox Click (`click { solveChallenge: true }`)**:
   - Inspects the active tab for a challenge widget/checkbox (`#cf-turnstile-checkbox`, `.cf-turnstile input[type="checkbox"]`, `[data-sitekey] input[type="checkbox"]`, or widget iframe checkbox offset).
   - Moves the pointer with `human: true` physics and clicks the checkbox, returning `{ solved: Boolean(tokenPresent), provider, isTestKey, x, y }`.
3. **Human-in-the-Loop Handoff (`wait_for { challengeResolved: true }`)**:
   - Marks the tab lease as `"handoff"` (`leases.mark(id, "handoff")`) so turn-end cleanup preserves the tab.
   - Brings the tab to the foreground (`ensureForeground(id, { activate: true })`).
   - Polls `bot_detection` every `400ms` up to `timeoutMs` (default `60000ms`) until `blocked === false` or `tokenPresent === true`, returning `{ challengeResolved: true, elapsedMs, handoff: true }`.

---

### T76 — Multi-App Auth: WebAuthn Virtual Passkeys, TOTP 2FA & Auth State Audit (`lib/auth.js`, `lib/tools-extras.js`)

Create `lib/auth.js` (`~4.5 KB` raw):

1. **Pure WebCrypto RFC 6238 TOTP Generator (`generateTotp`)**:
   - `decodeBase32(secret)`: Strips spaces/hyphens and decodes RFC 4648 Base32 strings into `Uint8Array`.
   - `generateTotp(secret, { timestampMs = Date.now(), period = 30, digits = 6 } = {})`: Uses `crypto.subtle.importKey` + `crypto.subtle.sign("HMAC", ...)` (SHA-1) and dynamic truncation to produce `{ code, digits, period, remainingSeconds, counter }`.
   - Exposed in `emulate { action: "totp", secret, timestampMs, period, digits }`.
2. **CDP `WebAuthn` Virtual Authenticator (`emulate` actions)**:
   - `emulate { action: "webauthn_enable", protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true }`: Calls `WebAuthn.enable({ enableUI: false })` and `WebAuthn.addVirtualAuthenticator`, tracking the active `authenticatorId` per tab and returning `{ tabId, authenticatorId, protocol, transport }`.
   - `emulate { action: "webauthn_credentials" }`: Calls `WebAuthn.getCredentials({ authenticatorId })`.
   - `emulate { action: "webauthn_clear" }`: Calls `WebAuthn.clearCredentials({ authenticatorId })`.
   - `emulate { action: "webauthn_disable" }`: Calls `WebAuthn.removeVirtualAuthenticator` + `WebAuthn.disable`.
   - `emulate { action: "reset" }`: Automatically cleans up any active virtual authenticator and touch emulation on the tab.
3. **Auth & SSO State Detector (`audit { mode: "auth_state" }`)**:
   - Inspects the active tab DOM + open browser tabs (`chrome.tabs.query({})`) to identify:
     - `state`: `"authenticated"` | `"login_form"` | `"oauth_consent"` | `"mfa_totp"` | `"passkey_prompt"` | `"logged_out"`
     - `provider`: `"google"` | `"github"` | `"microsoft"` | `"okta"` | `"auth0"` | `"generic"` | `null`
     - `fields`: `{ usernameSelector, passwordSelector, otpSelector, submitSelector, ssoButtons }`
     - `oauthPopups`: List of open tabs matching OAuth popup URLs (`accounts.google.com`, `github.com/login/oauth`, `/oauth/authorize`, etc.).

---

### T77 — Multi-App QA Performance & Web Vitals Audit (`audit { mode: "performance" }`)

Extend `audit` in `lib/tools-extras.js` with `mode: "performance"`:
1. Calls `cdp.send(id, "Performance.enable", {})` and `cdp.send(id, "Performance.getMetrics", {})` to gather engine counters (`Nodes`, `JSHeapUsedSize`, `JSHeapTotalSize`, `LayoutCount`, `RecalcStyleCount`, `TaskDuration`, `ScriptDuration`).
2. Evaluates a bounded, read-only `PerformanceObserver` / `performance.getEntriesByType` snapshot collecting:
   - `ttfbMs`, `domInteractiveMs`, `domContentLoadedMs`, `loadMs`, `transferBytes`
   - `fcpMs` (`first-contentful-paint`), `lcpMs` (`largest-contentful-paint` if buffered), `cls` (cumulative layout shift without recent input)
   - `resourceCounts` and `slowResources` (`duration >= 500ms`, capped at 10)
3. Computes a deterministic **`score` (`0–100`)** and evaluates optional `args.budgets` (`{ maxTtfbMs, maxFcpMs, maxLcpMs, maxCls, maxDomNodes, maxJsHeapMb }`), returning `{ tabId, mode: "performance", score, metrics, vitals, budgets, violations }`.

---

### T78 — Control Center V3.5 UI & Skill Pack v3.5 (`popup.html`, `popup.js`, `lib/popup-helpers.js`, `background.js`, `skills/opencode-browser-control/SKILL.md`)

1. **Active-Tab Quick Inspector Additions (`panel-tools`)**:
   - Add `#inspect-perf` ("Perf / Vitals") and `#inspect-auth` ("Auth & Bot") buttons to `popup.html` and wire them in `popup.js` to `oc:inspect-active` (`kind: "performance"` and `kind: "auth"`).
   - Maintain 100% compliance with `test/unit/popup.test.mjs` (all `$("id")` calls present in `popup.html`, zero inline scripts/handlers, `width: 390px` preserved, `100/100` A11y score in Dark & Light modes).
2. **MCP Schema Pass-Through (`opencode-chrome-mcp/src/index.js`)**:
   - Expose `human`, `gesture`, `toX`, `toY`, `scale`, `solveChallenge` on `chrome_act`; `challengeResolved`, `budgets` on `chrome_page`; and `secret`, `protocol`, `transport` on `chrome_page` emulation actions while keeping the 47 mapped actions in 100% sync.
3. **Skill Pack v3.5 (`skills/opencode-browser-control/SKILL.md`)**:
   - Document `human: true` pointer/typing/scroll physics, mobile touch gestures (`gesture: "swipe" | "pinch" | "long_press"`), `solveChallenge: true` + `wait_for { challengeResolved: true }`, `emulate` WebAuthn + TOTP (`totp`, `webauthn_enable`), and `audit` modes (`auth_state`, `performance`, `bot_detection`).

---

### T79 & T80 — Unit/Integration Tests, Live Chrome Verification & v2.18.0 Release

1. **Unit & Integration Tests**:
   - `test/unit/human.test.mjs`: Fitts's Law duration bounds, `minJerk(0)=0 / minJerk(0.5)=0.5 / minJerk(1)=1`, `pickTargetPoint` inner-box bounds, `buildBezierPath` endpoints + overshoot, `buildTypingSchedule` digram speedups, `buildTouchGesturePoints` swipe/pinch trajectories.
   - `test/unit/auth.test.mjs`: RFC 6238 TOTP test vectors (`JBSWY3DPEHPK3PXP`), Base32 decoding, `auth_state` & `bot_detection` test sitekey classification, `performance` score & budget evaluation.
2. **Live Chrome Suite (`test/live/phase-d.mjs`)**:
   - End-to-end verification in real Chrome against a multi-app QA fixture testing:
     1. `click { human: true }` & `type { human: true }` (verifying smooth intermediate `mousemove` events and variable keystroke timing recorded by the page).
     2. Mobile touch gestures (`click { gesture: "swipe" }` & `click { gesture: "pinch" }`) dispatching real `touchstart`/`touchmove`/`touchend` events.
     3. Turnstile/reCAPTCHA QA test sitekey detection (`audit { mode: "bot_detection" }`), `click { solveChallenge: true }`, and `wait_for { challengeResolved: true }` handoff resolution.
     4. `audit { mode: "auth_state" }` (Google/GitHub SSO + 2FA OTP field discovery), `emulate { action: "totp" }` RFC 6238 code generation + form verification, and `emulate { action: "webauthn_enable" }` virtual passkey registration (`navigator.credentials.create` succeeding in live Chrome without OS biometric prompt!).
     5. `audit { mode: "performance" }` returning live `TTFB`, `FCP`, `CLS`, `DOM Nodes`, `JSHeapUsedSize`, and `0–100` score.
3. **Full Gate & Package (`node scripts/gate.mjs` & `npm run release:verify`)**:
   - Verify `12/12` gates pass, total `lib/*.js` gzip `< 128.0 KB`, and package `dist/opencode-browser-control-v2.18.0.zip`.
