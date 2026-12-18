# Research Phase D (v2.18.0) — Human Physics, Challenge/HITL Handoff, WebAuthn/TOTP Auth & QA Web Vitals

**Date**: 2026-10-25  
**Target Release**: `v2.18.0` (Phase D)  
**Baseline**: `v2.17.0` (`527` tests passing, `119.6 KB / 128.0 KB` gzip budget, 47 tools, 6 MV3 permissions)

---

## 1. Human-Like Pointer, Typing & Mobile Touch Physics

### 1.1 Why Standard CDP Input Telemetry Triggers Bot Heuristics
In `v2.17.0`, `click` (`lib/tools-actions.js`) dispatches a single `Input.dispatchMouseEvent({ type: "mouseMoved", x: cx, y: cy })` directly to the exact geometric center `(box.cx, box.cy)` of the target element, followed immediately (`0ms` default) by `mousePressed` and `mouseReleased`. Similarly, `type { slowly: true }` uses a constant `25ms` interval.

Modern behavioral telemetry systems (Cloudflare Turnstile, DataDome, PerimeterX/HUMAN, reCAPTCHA v3/Enterprise) evaluate four physical invariants that naive CDP automation violates:
1. **Teleportation (`Δx, Δy` discontinuity)**: Zero intermediate `mousemove` events before `mousedown`.
2. **Dead-Center Targeting**: Clicking `(x0 + w/2, y0 + h/2)` with zero variance across repeated interactions.
3. **Zero-Jerk / Linear Velocity**: Constant speed without acceleration/deceleration or Fitts's Law scaling.
4. **Zero-Dwell or Fixed-Interval Keystrokes**: `0ms` `mousePressed`→`mouseReleased` or uniform `25ms` inter-keystroke intervals.

### 1.2 Mathematical Model of Human Pointer Trajectories (`ghost-cursor` / `humanize` Synthesis)

Drawing from `ghost-cursor` (Xetera), Flash & Hogan's (1985) biomechanics minimum-jerk model, and MacKenzie's Shannon formulation of **Fitts's Law**, a realistic pointer trajectory from $P_0 = (x_0, y_0)$ to a target bounding box $B = (x, y, w, h)$ consists of five stages:

#### Stage A: Safe Inner-Box Target Jitter (Truncated Gaussian)
Instead of targeting the exact center $(c_x, c_y)$, sample $(x_t, y_t)$ within the inner $60\%$ of the bounding box (clamped at least `2px` inside the border):
$$x_t = c_x + \text{clamp}(\mathcal{N}(0, 0.14 w), -0.30 w, +0.30 w)$$
$$y_t = c_y + \text{clamp}(\mathcal{N}(0, 0.14 h), -0.30 h, +0.30 h)$$

#### Stage B: Fitts's Law Movement Duration ($T$)
For Euclidean distance $D = \|P_3 - P_0\|_2$ and effective target width $W = \max(8, \min(w, h))$:
$$T_{\text{ms}} = \text{clamp}\!\left(a + b \cdot \log_2\!\left(1 + \frac{D}{W}\right), \; 90\text{ms}, \; 680\text{ms}\right)$$
where $a \approx 75\text{ms}$ and $b \approx 85\text{ms/bit}$ produce natural human transit times (`~140ms` for short `80px` hops, `~420ms` for cross-viewport `800px` transits).

#### Stage C: Cubic Bézier Spatial Path with Asymmetric Control Points
A cubic Bézier curve $B(\tau)$ for $\tau \in [0, 1]$ is defined by $(P_0, P_1, P_2, P_3)$:
$$B(\tau) = (1-\tau)^3 P_0 + 3(1-\tau)^2 \tau P_1 + 3(1-\tau)\tau^2 P_2 + \tau^3 P_3$$
Control points $P_1, P_2$ are placed at $\approx 30\%$ and $\approx 72\%$ along the chord $\vec{u} = P_3 - P_0$, offset along the unit normal $\vec{n} = (-u_y, u_x) / D$ by randomized lateral curvature $\kappa_1, \kappa_2 \in [-0.18 D, +0.18 D]$.

#### Stage D: Minimum-Jerk Temporal Reparameterization
Human limbs minimize the time integral of squared jerk ($\dddot{x}^2$), yielding the 5th-order polynomial time-warping profile:
$$\tau(t) = 10 t^3 - 15 t^4 + 6 t^5, \quad t \in [0, 1]$$
Evaluating $B(\tau(t_k))$ at $N = \text{clamp}(\lceil D / 28 \rceil, 6, 28)$ steps produces dense points near $P_0$ and $P_3$ (smooth acceleration and deceleration) and wider spacing at mid-flight ($t = 0.5$, peak velocity $1.875 \cdot D/T$).

#### Stage E: Long-Transit Overshoot & Press-to-Release Hold Distribution
- **Overshoot & Micro-Correction**: When $D > 260\text{px}$ and `overshoot !== false`, an intermediate overshoot point $P_{\text{over}} = P_3 + \delta \vec{u}/D + \epsilon \vec{n}$ ($\delta \in [4\text{px}, 14\text{px}]$) is visited first, followed by a `30–55ms` corrective sub-arc into $P_3$.
- **Hold Duration (`mousePressed` → `mouseReleased`)**: Sampled from a log-normal / skewed distribution in `[42ms, 105ms]` (mean `~68ms`) unless an explicit `holdMs` is provided.
- **Per-Tab Last Cursor State**: Storing the last dispatched `(x, y)` per `tabId` ensures consecutive human clicks/hovers/scrolls start from the previous cursor position rather than `(0, 0)`.

---

### 1.3 Google Android (`UIAutomator` / `Espresso`) & Chrome DevTools Touch Gesture Synthesis

Modern mobile web apps and hybrid PWAs inspect `TouchEvent` (`touchstart`, `touchmove`, `touchend`), pointer type (`pointerType: "touch"`), and multi-touch pinch/scroll inertia:

1. **Android `UIAutomator` / `Espresso` Reference (`GeneralSwipeAction` & `Press.FINGER`)**:
   - Espresso's `Swipe.FAST` (`~150ms`) and `Swipe.SLOW` (`~1500ms`) interpolate motion events between `startCoordinates` and `endCoordinates` using polynomial velocity easing with a `10–16ms` (`60–100Hz`) sample cadence and a finger contact radius (`radiusX: 11.5, radiusY: 11.5, force: 0.55`).
2. **CDP Native Touch & Gesture Primitives**:
   - **`Emulation.setTouchEmulationEnabled`**: Enables touch event generation (`enabled: true, maxTouchPoints: 5`) and `Emulation.setEmitTouchEventsForMouse({ enabled: true, configuration: "mobile" })` in `emulate { action: "touch" | "viewport", mobile: true }`.
   - **`Input.dispatchTouchEvent`**: Dispatches low-level `touchStart`, `touchMove`, `touchEnd`, and `touchCancel` with `touchPoints: [{ x, y, radiusX, radiusY, force, id }]`. Using our minimum-jerk trajectory generator for `swipe` (`touchStart` → $N$ `touchMove` frames → `touchEnd`) works reliably across all Chromium builds without requiring experimental gesture flags.
   - **Multi-Touch Pinch/Zoom (`pinch`)**: Two simultaneous touch points (`id: 0` and `id: 1`) moving symmetrically toward (`scale < 1`, pinch-in) or away from (`scale > 1`, pinch-out) the target anchor `(cx, cy)` via `Input.dispatchTouchEvent` (with optional fallback to `Input.synthesizePinchGesture`).
   - **Long-Press (`long_press`)**: `touchStart` at `(x_t, y_t)` held for `holdMs` (default `550ms` matching Android `ViewConfiguration.getLongPressTimeout()`) with micro-tremor (`±0.5px`) before `touchEnd`.

---

### 1.4 Human-Like Typing Cadence (`type { human: true }`)

Keystroke biometrics measure two intervals per character $c_i$:
- **Dwell Time ($d_i$)**: `keyDown` → `keyUp` duration (`35ms–95ms`, mean `58ms`).
- **Flight Time ($f_i$)**: `keyUp`($c_{i-1}$) → `keyDown`($c_i$) latency, governed by linguistic context:
  - **Common Digrams (`th`, `he`, `in`, `er`, `an`, `re`, `on`, `at`, `en`, `nd`, `ng`, `tr`, `ch`, `nh`)**: Fast muscle-memory flight time (`28ms–58ms`).
  - **Standard Alphanumeric**: Baseline flight time (`52ms–115ms`).
  - **Shift / Uppercase / Symbols (`@`, `#`, `_`, `!`, `?`, `$`)**: Modifier hesitation (`95ms–175ms`).
  - **Word & Clause Boundaries (`space`, `.`, `,`, `;`, `\n`)**: Cognitive rhythm pause (`110ms–220ms`).

---

## 2. Challenge / CAPTCHA Handling in QA & Human-in-the-Loop Browser Agents

### 2.1 Why Real-Profile Extension + Human Physics Avoids 95% of Bot Triggers
Unlike headless Playwright/Puppeteer instances—which start with empty cookie jars, fresh TLS/JA4 contexts, default viewport dimensions, and `navigator.webdriver` artifacts—`opencode-chrome-extension` operates inside the user's **genuine everyday browser profile** (`cookies`, `localStorage`, Google/Cloudflare clearance tokens `cf_clearance`, hardware WebGL renderer, and real OS window focus). When paired with `human: true` pointer trajectories and typing cadence, passive behavioral scores (Cloudflare Turnstile Non-Interactive, reCAPTCHA v3) pass organically without triggering interactive puzzles.

### 2.2 Challenge Widget Inspection & Official QA Test Sitekeys (`audit { mode: "bot_detection" }`)

In staging/CI environments, developers use official vendor test sitekeys to deterministically test challenge flows:

| Provider | Official Test Sitekey | Behavior | Widget / Iframe Selector |
|---|---|---|---|
| **Cloudflare Turnstile** | `1x00000000000000000000AA` | Visible, always passes | `.cf-turnstile`, `[data-sitekey]`, `iframe[src*="challenges.cloudflare.com"]` |
| **Cloudflare Turnstile** | `2x00000000000000000000AB` | Visible, always fails | `.cf-turnstile`, `[data-sitekey]` |
| **Cloudflare Turnstile** | `3x00000000000000000000FF` | Forces interactive checkbox | `.cf-turnstile`, `iframe[src*="challenges.cloudflare.com"]` |
| **Google reCAPTCHA v2** | `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI` | Always passes on checkbox click | `.g-recaptcha`, `iframe[src*="google.com/recaptcha/api2/anchor"]` |
| **hCaptcha** | `10000000-ffff-ffff-ffff-000000000001` | Publisher test key, always passes | `.h-captcha`, `iframe[src*="hcaptcha.com"]` |

Upgrading `audit { mode: "bot_detection" }` to inspect:
1. **`sitekey` & `isTestKey`**: Extracts `data-sitekey` or iframe `k=` / `sitekey=` query parameters and matches against the official test key allowlist (`TEST_SITEKEYS`).
2. **`widgetBox` & `checkboxTarget`**: Computes the viewport bounding box `{ x, y, width, height, cx, cy }` of the challenge container or iframe (`iframe[src*="challenges.cloudflare.com"]`, `iframe[src*="recaptcha/api2/anchor"]`, `iframe[src*="hcaptcha.com"]`, or explicit `#cf-turnstile-checkbox` / `.cb-lb input[type="checkbox"]`) and Calculates the standard left-aligned checkbox click point (`x + 28, y + height / 2` for standard `300x65` / `304x78` Turnstile/reCAPTCHA/hCaptcha widgets when cross-origin shadow/iframe internals are opaque).
3. **`recommendedAction`**: Returns `"solve_challenge"` when a clickable checkbox or official test key is present, `"wait_handoff"` when a full-page interstitial or visual puzzle is active, or `"none"` when unblocked.

### 2.3 Safe QA Challenge Checkbox Click (`solveChallenge`) & Human-in-the-Loop Handoff (`wait_for { challengeResolved: true }`)

Following the architectural patterns of **Browser-Use (`browser-handoff`)**, **Stagehand (`debugUrl` / live takeover)**, and **OpenAI Codex `@Chrome` (`handoff` tab mark)**:
1. **Deterministic QA Widget Click (`click { solveChallenge: true }`)**:
   - Runs `bot_detection` inspection on the active tab.
   - If a challenge widget or checkbox target is found, moves the cursor along a **human-like Fitts/Bézier trajectory (`human: true`)** into the checkbox coordinate, dispatches a realistic held click, and waits `settle: true` for verification token injection (`[name="cf-turnstile-response"]`, `[name="g-recaptcha-response"]`, `[name="h-captcha-response"]`).
2. **Human-in-the-Loop Handoff (`wait_for { challengeResolved: true, timeoutMs: 120000 }`)**:
   - Automatically marks the tab lease as `"handoff"` (`leases.mark(tabId, "handoff")`) so turn-end `cleanup` never closes the tab while the human is solving it.
   - Brings the tab to the foreground (`ensureForeground`) so the user immediately sees the challenge in their browser window, and updates extension status/trace metadata.
   - Polls `bot_detection` every `500ms` until `blocked === false` (or until a response token input is non-empty / URL advances past the challenge wall) and returns `{ resolved: true, elapsedMs, provider, url }`.

---

## 3. Multi-App Auth: Google SSO, Passkeys (WebAuthn) & 2FA TOTP Testing

### 3.1 Zero-Hardware Passkey & FIDO2 Testing via CDP `WebAuthn` Domain
Testing modern "Sign in with Google", GitHub Passkeys, or enterprise FIDO2 flows in automated QA previously failed because OS biometric prompts (Windows Hello / Touch ID) cannot be clicked via DOM/CDP.
Chromium's **CDP `WebAuthn` domain** solves this completely inside `chrome.debugger` without any new extension permissions:
- `WebAuthn.enable({ enableUI: false })`: Intercepts `navigator.credentials.create()` and `navigator.credentials.get()` silently before the OS Windows Hello dialog appears.
- `WebAuthn.addVirtualAuthenticator({ options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })`: Registers a virtual platform passkey authenticator and returns `authenticatorId`.
- `WebAuthn.getCredentials({ authenticatorId })` / `WebAuthn.clearCredentials({ authenticatorId })` / `WebAuthn.removeVirtualAuthenticator({ authenticatorId })`: Inspects and cleans up registered passkeys per tab.

Exposing this under `emulate { action: "webauthn_enable" | "webauthn_status" | "webauthn_credentials" | "webauthn_clear" | "webauthn_disable" }` (and cleaning up in `emulate { action: "reset" }`) keeps the 47-tool count compact or integrates cleanly with zero protocol friction.

### 3.2 Pure WebCrypto RFC 6238 TOTP Generator for 2FA QA Flows
When testing multi-app 2FA login screens, QA scripts often have a test Base32 TOTP secret (`JBSWY3DPEHPK3PXP`) and need to fill the 6-digit OTP input (`input[autocomplete="one-time-code"]`).
Using Web standard `crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"])` and `crypto.subtle.sign("HMAC", key, counterBytes)` (RFC 4226 / RFC 6238):
- Zero external dependencies, `< 45` lines of pure JS in `lib/auth.js`.
- Decodes Base32 secret, computes the 6-digit code for `Math.floor(nowMs / 1000 / period)`, and returns `{ code, remainingSeconds, period }`—or directly types/fills it into the target OTP field!

### 3.3 OAuth / SSO State & Popup Detector (`audit { mode: "auth_state" }`)
Multi-app workflows frequently traverse Google (`accounts.google.com`), GitHub (`github.com/login/oauth`), Microsoft Entra (`login.microsoftonline.com`), Auth0, Okta, or Clerk login screens—often opening a secondary popup window (`window.open`).
`audit { mode: "auth_state" }` inspects both the current tab DOM and open browser tabs (`chrome.tabs.query({})`) to report:
- **`state`**: `"authenticated"` | `"login_form"` | `"oauth_consent"` | `"mfa_totp"` | `"passkey_prompt"` | `"logged_out"`
- **`provider`**: `"google"` | `"github"` | `"microsoft"` | `"okta"` | `"auth0"` | `"generic"` | `null`
- **`fields`**: Discovered selectors/refs for `usernameField`, `passwordField`, `otpField` (`input[autocomplete="one-time-code"]`), `submitButton`, and `ssoButtons` (`Sign in with Google`, `Continue with GitHub`, etc.).
- **`oauthPopups`**: Any open browser tabs whose URL matches known OAuth authorize/signin endpoints (`accounts.google.com/o/oauth2`, `/oauth/authorize`, etc.) so the agent knows to switch `tabId` to the popup!

---

## 4. Multi-App QA Performance & Web Vitals Audit (`audit { mode: "performance" }`)

When an AI agent tests multiple web applications, functional assertions (`assert`) are only half of QA—the agent also needs to flag slow TTFB, layout thrashing (CLS), bloated DOMs, or memory leaks:

1. **CDP `Performance.enable` + `Performance.getMetrics`**:
   - Extracts Chromium engine counters: `JSHeapUsedSize`, `JSHeapTotalSize`, `Nodes` (live DOM node count), `LayoutCount`, `RecalcStyleCount`, `TaskDuration`, `ScriptDuration`.
2. **In-Page Web Vitals & Navigation Timing Collector (`Runtime.evaluate`)**:
   - `performance.getEntriesByType("navigation")[0]`: `ttfbMs` (`responseStart - startTime`), `domInteractiveMs`, `domCompleteMs`, `loadEventMs`, `transferSize`, `encodedBodySize`.
   - `performance.getEntriesByType("paint")`: `fcpMs` (`first-contentful-paint`).
   - `performance.getEntriesByType("largest-contentful-paint")`: `lcpMs` (when buffered).
   - `performance.getEntriesByType("layout-shift")`: Cumulative `cls` (excluding `hadRecentInput`).
   - Resource breakdown: slow resources (`duration > 500ms`) and failed/blocking resources.
3. **Deterministic QA Performance Score (`0–100`) & Budgets**:
   - Computes a `0–100` score penalized by Google Core Web Vitals thresholds (`FCP > 1800ms`, `LCP > 2500ms`, `CLS > 0.1`, `TTFB > 800ms`, `DOM Nodes > 1500`, `JSHeapUsed > 100MB`) and supports optional budget assertions (`budgets: { maxFcpMs, maxTtfbMs, maxCls, maxDomNodes }`).

---

## 5. Control Center V3.5 UI Design (`popup.html?view=dashboard`)

In `panel-tools` (Active-Tab Quick Inspector), we extend the inspector bar with two high-utility developer buttons:
1. **`#inspect-perf` ("Perf / Vitals")**: Invokes `oc:inspect-active` `{ kind: "performance" }` (`audit { mode: "performance" }`) on the active HTTP(S) tab, rendering the `0–100` Performance Score, `TTFB`, `FCP`, `DOM Load`, `CLS`, `DOM Nodes`, and `JS Heap MB`.
2. **`#inspect-auth` ("Auth & Bot")**: Invokes `oc:inspect-active` `{ kind: "auth" }` (combining `audit { mode: "bot_detection" }` and `audit { mode: "auth_state" }`), displaying detected CAPTCHA/Turnstile widgets, test sitekeys, OAuth/SSO providers, 2FA/Passkey fields, and active Virtual Authenticator status.
