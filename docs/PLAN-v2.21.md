# Phase G (`v2.21.0`) Architecture & Implementation Plan

**Target Version**: `v2.21.0`  
**Research Companion**: [`docs/RESEARCH-PHASE-G.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-G.md)  
**Quality Gate Script**: [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Architectural Guardrails & Gate Invariants

Every task in Phase G (`T93`–`T98`) must preserve all 12 automated gates in [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs):

1. **Gate 1 (`manifest`)**: Keep `manifest.json` permissions strictly at the 6 approved permissions (`debugger`, `tabs`, `activeTab`, `storage`, `alarms`, `scripting`). Bump `version` to `"2.21.0"`.
2. **Gate 4 (`mv3-constraints`)**: Zero `eval()`, `new Function()`, dynamic `import()`, or top-level `await` in extension code; zero inline event handlers in `popup.html`.
3. **Gate 5 & Gate 6 (`contract` & `docs`)**: Maintain **47 tools** in 3-way sync across `lib/protocol.js`, `lib/tools*.js`, `mcp/src/index.js`, and `README.md` by exposing Phase G capabilities as new actions/modes on `emulate`, `audit`, and `click` / `solve_challenge`.
4. **Gate 6b (`agents` & `skill`)**: Expand OpenCode subagent roster from **40 to 42 subagents** (`stealth-fingerprint-engineer`, `captcha-sandbox-engineer`) in `scripts/agents-phase-c.mjs`, `.opencode/agents/*.md`, and `agents/registry.json`.
5. **Gate 7 (`size-budget`)**: Keep `lib/*.js` total gzip `< 128.0 KB` (currently `115.6 KB` after Phase F compaction, giving `~12.4 KB` of gzip headroom) and largest file `< 64.0 KB` raw.

---

## 2. System Architecture Diagram

```mermaid
flowchart TD
    subgraph Popup["Control Center V3.8 (popup.html / popup.js / background.js)"]
        BtnStealth["#inspect-stealth (Stealth & FP)"]
        FmtStealth["formatStealthFingerprintSummary (lib/popup-helpers.js)"]
    end

    subgraph MCP["MCP Server (mcp/src/index.js)"]
        EmulateMCP["chrome_page.emulate: stealth | stealth_status | stealth_reset"]
        AuditMCP["chrome_page.audit: mode=fingerprint"]
        SolveMCP["chrome_act.solve_challenge: coordinates | token_inject | 9 archetypes"]
    end

    subgraph LibAuth["Stealth, Fingerprint & 9-Archetype Solver (lib/auth.js)"]
        Stealth["handleStealthEmulate + buildStealthInitScript + resetTabStealth"]
        FP["auditFingerprint + collectFingerprintExpression (0..100 score)"]
        Solve9["executeSolveChallenge (9 Archetypes + OOPIF/Shadow fallback + Callback hook)"]
    end

    subgraph LibHuman["Biometric Touch Physics (lib/human.js)"]
        Touch["buildTouchGesturePoints + dispatchTouchGesture (force, radiusX/Y, twist, tiltX/Y)"]
    end

    BtnStealth -->|"oc:quick-audit (fingerprint + bot_detection)"| FP
    FP --> FmtStealth
    EmulateMCP --> Stealth
    AuditMCP --> FP
    SolveMCP --> Solve9
    Solve9 --> Touch
```

---

## 3. Detailed Task Breakdown (`T93` – `T98`)

### `T93` (`stealth-fingerprint-engineer`) — CDP Stealth & Anti-Fingerprint Emulation + `audit { mode: "fingerprint" }`
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
- **Implementation**:
  1. **`buildStealthInitScript(opts = {})` in `lib/auth.js`**:
     - Returns a self-contained IIFE string safe for both `Page.addScriptToEvaluateOnNewDocument` and `Runtime.evaluate`:
       - **Webdriver Evasion**: Redefines `Navigator.prototype.webdriver` getter to return `false` with a native-looking `toString()`.
       - **Automation Globals Cleanup**: Deletes `cdc_*`, `__webdriver_*`, `__selenium_*`, `__fxdriver_*`, `domAutomation`, `domAutomationController` from `window` and `document`.
       - **`window.chrome` Runtime Shims**: Ensures `window.chrome.runtime`, `window.chrome.app`, `window.chrome.csi`, and `window.chrome.loadTimes` exist as non-throwing functions/objects.
       - **Permissions API Consistency**: Wraps `navigator.permissions.query` so `{ name: "notifications" }` resolves to `{ state: Notification.permission, onchange: null }` instead of leaking headless `prompt`/`denied` mismatches, while preserving `Function.prototype.toString`.
       - **Plugins & Languages Consistency**: Ensures `navigator.languages` is non-empty (`opts.languages || ['en-US', 'en']`) and `hardwareConcurrency` ($\ge 4$) / `deviceMemory` ($\ge 8$) are populated.
       - **WebGL Vendor/Renderer Masking**: When `maskWebgl !== false` and the underlying WebGL renderer contains `SwiftShader` or `llvmpipe`, masks parameter `37445` (`Google Inc. (Intel)`) and `37446` (`ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)`).
  2. **`handleStealthEmulate(cdp, tabId, action, args, { sessionId })` & `resetTabStealth(cdp, tabId)` in `lib/auth.js`**:
     - Tracks per-tab stealth state in `STEALTH_TABS = new Map()` (`{ enabled: true, scriptIdentifier, patches, createdAt }`).
     - `action === "stealth"`: Enables `Page.enable`, registers `Page.addScriptToEvaluateOnNewDocument({ source })`, runs `Runtime.evaluate({ expression: source })` on the current page immediately, and stores `{ identifier }` in `STEALTH_TABS`.
     - `action === "stealth_status"`: Returns `{ tabId, enabled, ...(STEALTH_TABS.get(id) ?? {}) }`.
     - `action === "stealth_reset"`: Calls `Page.removeScriptToEvaluateOnNewDocument({ identifier })` and removes the tab from `STEALTH_TABS`.
     - Wire `stealth`, `stealth_status`, and `stealth_reset` into `TOOLS.get("emulate")` in `lib/tools-extras.js` (and call `await resetTabStealth(cdp, id).catch(() => {})` inside `action === "reset"`).
  3. **`collectFingerprintExpression()` & `auditFingerprint(cdp, tabId, args, { sessionId })` in `lib/auth.js`**:
     - Collects live browser fingerprint signals:
       - `webdriver` (`navigator.webdriver === true`), `automationGlobals` (count of `cdc_*` / `__playwright` / `domAutomation` keys), `hasChromeRuntime` (`Boolean(window.chrome?.runtime || window.chrome?.app)`), `pluginsCount` (`navigator.plugins?.length ?? 0`), `languages` (`navigator.languages`), `hardwareConcurrency`, `deviceMemory`, `webglVendor`, `webglRenderer`, `isSoftwareWebgl` (`/swiftshader|llvmpipe|software/i`), `userAgent`, `HeadlessChrome` detection (`/HeadlessChrome/i.test(navigator.userAgent)`), and `stealthActive` (`Boolean(window.__oc_stealth_active__)`).
     - Computes a deterministic readiness `score` (`0..100`), `riskLevel` (`"low"` when $\ge 80$, `"medium"` when $50..79$, `"high"` when $< 50$), and structured `issues: [{ id, severity, detail }]`.
     - Wire `if (mode === "fingerprint") return auditFingerprint(cdp, id, args, { sessionId });` in `lib/tools-extras.js`.

---

### `T94` (`captcha-sandbox-engineer`) — Universal OOPIF / Closed-Shadow-DOM Target Resolution & 9-Archetype Challenge Solver
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
- **Implementation**:
  1. **Universal OOPIF & Closed-Shadow-DOM Checkbox Fallback in `collectBotDetectionExpression()`**:
     - Expand `widgetEl` selector coverage to include `.cf-turnstile`, `.g-recaptcha`, `.h-captcha`, `[data-sitekey]`, `iframe[src*="challenges.cloudflare.com"]`, `iframe[src*="turnstile"]`, `iframe[src*="recaptcha/api2/anchor"]`, `iframe[src*="recaptcha/enterprise/anchor"]`, `iframe[src*="hcaptcha.com"]`, `iframe[src*="funcaptcha"]`, `iframe[title*="reCAPTCHA" i]`, `iframe[title*="hCaptcha" i]`, `iframe[title*="Turnstile" i]`, `#c_captchademo_samplecaptcha_CaptchaImage`, `.geetest_holder`, `.geetest_btn`.
     - Even when the inner `<input type="checkbox">` is encapsulated inside a **closed Shadow DOM** (Turnstile) or a **cross-origin OOPIF** (`google.com/recaptcha/api2/demo`, `accounts.hcaptcha.com/demo`, `2captcha.com/demo/*`), `widgetBox` captures the outer container/iframe bounding box `(x, y, width, height)` in the main frame and synthesizes `checkboxTarget` at `(x + min(28, width/4), y + height/2, w: 24, h: 24)` so CDP `Input.dispatchMouseEvent` (which operates in top-level viewport coordinates across all OOPIFs!) clicks the exact checkbox square inside the cross-origin iframe.
  2. **Archetype 8: `coordinates` (Multi-Point Coordinate Click — CapSolver / GeeTest / Anti-Captcha)**:
     - **Detection in `collectBotDetectionExpression()`**:
       - Detects `[data-captcha-type="coordinates"]`, `.coordinates-challenge`, `.geetest_item_wrap`, `.capsolver-coordinates`, `[data-coordinates-target]`.
       - Extracts `coordinatesTarget`: `{ x, y, w, h, left, top, promptText, points: [...], verifyButton }`, including any pre-indexed clickable markers (`[data-coord-point]`, `.coord-target`) if present.
     - **Execution in `executeSolveChallenge()` (`archetype === "coordinates"`)**:
       - Accepts `args.coordinates` (or `args.points`): array of `{ x, y }` objects or `[x, y]` tuples.
       - Supports `relativeToTarget: true` (default when `x, y` are smaller than target `w, h` and `args.relative !== false`, or when `args.relative === true`: offsets `(pt.x, pt.y)` by `(coordinatesTarget.left, coordinatesTarget.top)`).
       - If no `args.coordinates` are provided and DOM markers (`coordinatesTarget.points`) exist, clicks those; otherwise returns `{ solved: false, requiresVisualInput: true, archetype: "coordinates", promptText, targetBox: coordinatesTarget }` so a multimodal LLM can inspect the image and supply `coordinates: [{ x: 45, y: 80 }, { x: 120, y: 140 }]`.
       - Moves with `moveHumanPointer` + Gaussian jitter to each coordinate in sequence, dispatches `mousePressed` / `mouseReleased` (`holdMs: 42`), pauses `65ms` between points, and clicks `verifyButton` if present.
  3. **Archetype 9: `token_inject` & Universal Callback Hook (`data-callback` / `___grecaptcha_cfg.clients`)**:
     - When `args.token` (or `args.challengeToken`) is passed to `solve_challenge` (or `challengeType === "token_inject"`):
       - Injects the token into all matching hidden inputs/textareas (`input[name="cf-turnstile-response"]`, `textarea[name="g-recaptcha-response"]`, `#g-recaptcha-response`, `textarea[name="h-captcha-response"]`, `input[name="fc-token"]`, `[data-challenge-token]`, `input[name="geetest_validate"]`).
       - Sets `data-challenge-token` and `data-solved="true"` on the widget container if present.
       - Invokes any registered callback function:
         1. Checks `data-callback` attribute on `.cf-turnstile, .g-recaptcha, .h-captcha, [data-sitekey], [data-callback]` and calls `window[cbName](token)`.
         2. Traverses `window.___grecaptcha_cfg?.clients` (up to depth 4) and invokes any `callback(token)` function found.
         3. Dispatches `new CustomEvent("oc:captcha-solved", { detail: { token } })`.
       - Returns `{ solved: true, archetype: "token_inject", tokenPresent: true, injectedCount, callbacksInvoked }`.
  4. **Expanded Classic OCR Captcha Selectors (`Captcha.com` / ASP.NET BotDetect)**:
     - Add `img[id*="CaptchaImage" i]`, `input[id*="CaptchaCode" i]`, `#CaptchaCodeTextBox`, `#ValidateCaptchaButton` to `text_captcha` detection in `collectBotDetectionExpression()` so `captcha.com/demos/features/captcha-demo.aspx` is detected out-of-the-box.

---

### `T95` (`human-physics-engineer`) — Android `MotionEvent` Biometric Touch Physics
- **Files**:
  - [`lib/human.js`](file:///D:/Tools/opencode-chrome-extension/lib/human.js)
- **Implementation**:
  1. Upgrade `buildTouchGesturePoints(gesture, opts)` in `lib/human.js` to generate realistic Android `MotionEvent` / `GestureDescription` touch point descriptors:
     - Each `TouchPoint` includes:
       - `x`, `y` (rounded viewport coordinates with micro-jitter on `long_press` / `swipe`)
       - `radiusX`, `radiusY` (elliptical contact area `touchMinor` / `touchMajor` scaling dynamically with `force`: `radiusX = Math.round(9 + force * 5)`, `radiusY = Math.round(11 + force * 6)`)
       - `force` (pressure $\in [0.25, 0.88]$ following a biological bell curve across the stroke: starts at `~0.36` on `touchStart`, peaks at `~0.76` mid-gesture, and tapers to `~0.32` before `touchEnd`)
       - `rotationAngle` (`twist` $\in [8, 24]$ degrees)
       - `tiltX` ($\in [4, 14]$ degrees) and `tiltY` ($\in [-10, -3]$ degrees)
       - `id` (finger pointer ID `0`, `1` for multi-touch `pinch`)
  2. Ensure `dispatchTouchGesture` forwards all biometric `TouchPoint` properties via `Input.dispatchTouchEvent` and returns summary physics telemetry (`peakForce`, `avgRadiusX`, `avgRadiusY`).

---

### `T96` (`ui-control-center-builder`) — Control Center V3.8 (`#inspect-stealth`) & 42 OpenCode Subagents
- **Files**:
  - [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html)
  - [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)
  - [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)
  - [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js)
  - [`scripts/agents-phase-c.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/agents-phase-c.mjs)
- **Implementation**:
  1. **`formatStealthFingerprintSummary(input)` in `lib/popup-helpers.js`**:
     - Formats the output of `audit { mode: "fingerprint" }` + `emulate { action: "stealth_status" }`:
       - Line 1: `Fingerprint Score: <score>/100 (risk=<riskLevel>, stealth=<ON|OFF>)`
       - Line 2: `Signals: webdriver=<bool> · chromeRuntime=<bool> · plugins=<n> · hw=<cores>c/<mem>GB`
       - Line 3: `WebGL: <vendor> / <renderer>` (or issues summary when issues exist).
  2. **`popup.html`, `popup.js`, `background.js`**:
     - Add `<button type="button" id="inspect-stealth" class="secondary">Stealth &amp; FP</button>` to the Quick Diagnostics card in `popup.html`.
     - In `background.js` `oc:quick-audit`, handle `mode === "fingerprint"` by running `audit({ tabId, mode: "fingerprint" })` and `emulate({ tabId, action: "stealth_status" })`, returning `{ fingerprint, stealth }`.
     - Wire `#inspect-stealth` in `popup.js` to invoke `runQuickDiagnostic("fingerprint", "Đang kiểm tra Stealth & Fingerprint trên tab active…", formatStealthFingerprintSummary)`.
  3. **Expand OpenCode Agent Roster (`40` → `42` subagents)**:
     - Add `stealth-fingerprint-engineer` and `captcha-sandbox-engineer` to `scripts/agents-phase-c.mjs` and run `node scripts/generate-agents.mjs` (or update `.opencode/agents/` and `agents/registry.json`).

---

### `T97` (`extension-integrator`) — MCP Schema Sync, Unit Tests, Skill Pack v3.8 & Gate Verification
- **Files**:
  - [`mcp/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp/src/index.js) (and `D:\Tools\opencode-chrome-mcp\src\index.js` if present)
  - [`skills/opencode-browser-control/SKILL.md`](file:///D:/Tools/opencode-chrome-extension/skills/opencode-browser-control/SKILL.md)
  - [`README.md`](file:///D:/Tools/opencode-chrome-extension/README.md)
  - [`test/unit/auth.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/auth.test.mjs)
  - [`test/unit/human.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/human.test.mjs)
  - [`test/unit/popup.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/popup.test.mjs)
- **Implementation**:
  1. Update MCP Zod schemas and descriptions for `chrome_page` (`audit` mode `"fingerprint"`, `emulate` actions `"stealth"`, `"stealth_status"`, `"stealth_reset"`) and `chrome_act` (`solve_challenge` archetypes `"coordinates"`, `"token_inject"`, `coordinates`, `token`).
  2. Add unit tests for:
     - `handleStealthEmulate` (`stealth`, `stealth_status`, `stealth_reset`) and `buildStealthInitScript`.
     - `auditFingerprint` (`score`, `riskLevel`, `webdriver` / `automationGlobals` detection).
     - `executeSolveChallenge` Archetype 8 (`coordinates` multi-point click) and Archetype 9 (`token_inject` + callback invocation) + OOPIF/Shadow fallback.
     - Android `MotionEvent` touch physics (`force`, `radiusX`, `radiusY`, `rotationAngle`, `tiltX`, `tiltY`) in `test/unit/human.test.mjs`.
     - `formatStealthFingerprintSummary` in `test/unit/popup.test.mjs`.
  3. Update `skills/opencode-browser-control/SKILL.md` to v3.8 and verify all 12 gates in `node scripts/gate.mjs`.

---

### `T98` (`qa-live-verifier`) — Live Chrome Multi-Hub Benchmark & `v2.21.0` Release Packaging
- **Files**:
  - `test/live/phase-g.mjs`
  - `dist/opencode-browser-control-v2.21.0.zip`
- **Implementation**:
  1. Build and run `test/live/phase-g.mjs` against the live Chrome instance via the MCP bridge:
     - **Part A — Deterministic Local Fixture Suite**: Verify all 9 challenge archetypes (`checkbox`, `slider`, `press_and_hold`, `visual_grid`, `overlay`, `rotate`, `text_captcha`, `coordinates`, `token_inject` + `data-callback` & `___grecaptcha_cfg`), `emulate { action: "stealth" }`, `audit { mode: "fingerprint" }`, and Android `MotionEvent` touch gestures (`tap`, `swipe`, `pinch`, `long_press`).
     - **Part B — Live Real-World Benchmark Suite**: Navigate live Chrome tabs to public benchmark hubs (`https://bot.sannysoft.com`, `https://www.google.com/recaptcha/api2/demo`, `https://accounts.hcaptcha.com/demo`, `https://2captcha.com/demo/cloudflare-turnstile`, `https://2captcha.com/demo/recaptcha-v2`, `https://captcha.com/demos/features/captcha-demo.aspx`) with `emulate { action: "stealth" }`, run `audit { mode: "fingerprint" }` and `audit { mode: "bot_detection" }`, verify OOPIF/widget target detection and interaction, and capture annotated evidence.
  2. Package `dist/opencode-browser-control-v2.21.0.zip` and verify `12/12` gates pass.
