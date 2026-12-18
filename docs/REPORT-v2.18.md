# Release Report — OpenCode Browser Control v2.18.0

> Generated on 2026-10-26.

## 1. Executive Summary

`v2.18.0` completes all **76 engineering tasks (`76/76 done, 0 pending, 0 blocked`)** for `opencode-chrome-extension`. It delivers **Phase D**: **Human-Like Pointer, Typing & Touch Physics (`T74`)**, **Bot Challenge / CAPTCHA QA Widget Solver & HITL Handoff (`T75`)**, **Multi-App Auth State, RFC 6238 TOTP & WebAuthn Virtual Passkey (`T76`)**, **QA Performance & Core Web Vitals Audit (`T77`)**, **Control Center V3.5 Perf & Auth Inspectors (`T78`)**, **MCP Zod Schema & Skill Pack v3.5 Synchronization (`T79`)**, and **Live Chrome Verification & v2.18.0 Release Packaging (`T80`)**.

- **Version**: `2.18.0` (protocol `v2`)
- **Tools**: `47` (`47` mapped actions across `lib/tools*.js`, `lib/protocol.js`, and `opencode-chrome-mcp/src/index.js`)
- **Unit & Integration Tests**: `536/536` passed (`0` failed)
- **Automated Gate (`scripts/gate.mjs`)**: `12/12` passed
- **Size Budget**: `121.9 KB` gzip / `128.0 KB` ceiling (`6.1 KB` headroom; `454.7 KB` raw across 37 `lib/*.js` modules; largest file `53.7 KB`)
- **Permissions**: Unchanged 6 MV3 permissions (`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`), no `host_permissions`, no `<all_urls>`, no content scripts.
- **Release Package**: `dist/opencode-browser-control-v2.18.0.zip`
  - **Files**: `55`
  - **Bytes**: `197,063`
  - **SHA-256**: `3b6af8cc511c443046f3ae0050d4cb6366c37429c56b028de9185c78bf22c622`
  - **Signature**: `unsigned` (verified via `npm run release:verify`)

---

## 2. What Shipped in v2.18.0

### T74 — Human-Like Pointer Trajectory, Typing Cadence, Scroll Physics & Mobile Touch Gestures (`lib/human.js`, `lib/keyboard.js`, `lib/tools.js`, `lib/tools-actions.js`, `lib/tools-extras.js`)
1. **Fitts's Law + Cubic Bézier + Minimum-Jerk Pointer Trajectory (`lib/human.js`)**:
   - `click { human: true }` and `hover { human: true }` sample target coordinates using Gaussian variance inside the element bounding box (`15%..85%`), generate a smooth cubic Bézier path with minimum-jerk velocity profile (`10τ³ - 15τ⁴ + 6τ⁵`), and apply natural press hold duration (`35..95ms`).
2. **Human Typing Cadence & Smooth Wheel Scroll**:
   - `type { human: true, wpm: 68 }` dispatches realistic digraph/punctuation keystroke intervals (`flightMs` + `dwellMs`) and supports literal whitespace (`" "`, `"\t"`, `"\n"`) in `parseKey`.
   - `scroll { human: true }` dispatches multi-tick minimum-jerk `mouseWheel` increments (`how: "humanWheel"`).
3. **Mobile Multi-Touch Gestures (`Input.dispatchTouchEvent`)**:
   - `emulate { action: "touch", maxTouchPoints: 5 }` and `emulate { action: "touch_reset" }` toggle CDP touch emulation.
   - `click { gesture: "tap" | "long_press", holdMs }` and `scroll { gesture: "swipe" | "pinch", scale, steps }` synthesize single-finger and two-finger `touchStart` / `touchMove` / `touchEnd` sequences.

### T75 — Bot Challenge / CAPTCHA QA Widget Solver & HITL Handoff (`lib/auth.js`, `lib/tools.js`, `lib/tools-actions.js`, `lib/tools-extras.js`)
1. **Rich Bot Challenge & QA Key Detection (`audit { mode: "bot_detection" }`)**:
   - Detects Cloudflare Turnstile, reCAPTCHA v2/v3, hCaptcha, DataDome, Kasada, Akamai Bot Manager, and AWS WAF.
   - Extracts `sitekey`, identifies official vendor QA test keys (`isTestKey: true`, e.g., Turnstile `1x00000000000000000000AA`, reCAPTCHA `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI`, hCaptcha `10000000-ffff-ffff-ffff-000000000001`), checks `tokenPresent`, locates interactive widget checkboxes (`checkboxBox`), and recommends `"solve_challenge"` or `"wait_handoff"`.
2. **Test-Mode Challenge Widget Clicker (`click { solveChallenge: true }`)**:
   - Moves along a human-like Bézier curve to the detected challenge checkbox, clicks with natural hold timing without double-toggling checked inputs, and verifies `solved` / `tokenPresent`.
3. **Human-in-the-Loop Challenge Handoff (`wait_for { challengeResolved: true }`)**:
   - Marks the tab lease as `"handoff"`, brings the tab to the foreground so the user can solve a real CAPTCHA, and polls until `blocked === false` or `tokenPresent === true`.

### T76 — Multi-App Auth State, RFC 6238 TOTP & CDP WebAuthn Virtual Passkey (`lib/auth.js`, `lib/tools-extras.js`)
1. **Multi-App Auth State Inspector (`audit { mode: "auth_state" }`)**:
   - Classifies `state` (`login_form`, `mfa_totp`, `passkey_prompt`, `sso_consent`, `authenticated`), identifies `provider` (`google`, `github`, `microsoft`, `apple`, `okta`, `auth0`), returns field selectors (`usernameSelector`, `passwordSelector`, `otpSelector`, `submitSelector`, `ssoButtons`), and lists open OAuth popups across tabs.
2. **Zero-Dependency RFC 6238 TOTP Generator (`emulate { action: "totp", secret }`)**:
   - Computes 6/8-digit HMAC-SHA1 TOTP codes from Base32 secrets via native `crypto.subtle`, returning `{ code, digits, period, remainingSeconds }`.
3. **CDP WebAuthn Virtual Passkey Authenticator (`emulate { action: "webauthn_*" }`)**:
   - `webauthn_enable`, `webauthn_disable`, `webauthn_credentials`, and `webauthn_clear` wrap `WebAuthn.enable` / `addVirtualAuthenticator` / `getCredentials` / `clearCredentials`, enabling zero-prompt automated FIDO2 / Passkey registration (`navigator.credentials.create`) and assertion (`navigator.credentials.get`) in real Chrome.

### T77 & T78 — QA Performance & Web Vitals Audit + Control Center V3.5 Inspectors (`lib/auth.js`, `popup.html`, `popup.js`, `lib/popup-helpers.js`, `background.js`)
- `audit { mode: "performance", budgets }` measures `TTFB`, `FCP`, `LCP`, `CLS`, `domContentLoadedMs`, `loadMs`, `domNodes`, and `jsHeapUsedMb`, computing a `0..100` performance score and budget violation list.
- Added **Perf & Vitals (`#inspect-perf`)** and **Auth & Bot (`#inspect-auth`)** active-tab inspectors to Control Center V3.5 (`popup.html`), maintaining a **100/100** A11y score in both Dark and Light modes.

---

## 3. Live Chrome Verification Summary (`v2.18.0`)

All live suites were executed against Google Chrome running unpacked `v2.18.0` (`oc10f7a8bbd2b8`) over `ws://127.0.0.1:18760`:

| Suite | Command | Result | Details |
|---|---|---|---|
| **T80 Phase D Live Suite** | `node test/live/phase-d.mjs` | **5/5 PASS** | `human_pointer_typing_and_scroll` (`hoverPoints=6`, `clickPoints=6`, `heldMs=58`, `moves=12`, `keyCount=14`, `humanWheel`), `mobile_touch_gestures` (`starts=5`, `moves=10`, `ends=5`, `multiTouch=true`), `challenge_solver_and_hitl_handoff` (`cloudflare`, `isTestKey=true`, `solved=true`, `handoffElapsedMs=490`), `auth_state_totp_and_webauthn_virtual_passkey` (`state="mfa_totp"`, `totp`, `credentialsCount=1`), `performance_and_web_vitals_audit` (`score=100`, `violations=0`) |
| **T78 UI Dashboard V3.5** | `node test/live/ui-dashboard.mjs` | **6/6 PASS** | 6 ARIA tabs, tool/trace search filtering, dry-run replay, trace detail expansion, Policy Dry-Run Simulator (`ALLOW`), active-tab inspectors (`#inspect-webmcp`, `#inspect-net`, `#inspect-audit`, **`#inspect-perf`**, **`#inspect-auth`**), and **100/100 A11y audit** (`0` errors, `0` warnings) in both Dark & Light modes |
| **T72 Codex Parity** | `node test/live/codex-parity.mjs` | **5/5 PASS** | `tabs_lease` `claim`/`mark`/`cleanup`, `holdMs` click & key, `selectText`, `audit` `assets` & `bot_detection`, `elementInfo` |
| **T64 Features** | `node test/live/features.mjs` | **23/23 PASS** | Full 23-step feature matrix on live Chrome v2.18.0 |
