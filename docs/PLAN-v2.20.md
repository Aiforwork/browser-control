# Phase F (`v2.20.0`) Architecture & Implementation Plan

**Target Version**: `v2.20.0`  
**Research Companion**: [`docs/RESEARCH-PHASE-F.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-F.md)  
**Quality Gate Script**: [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Architectural Guardrails & Budget Constraints

To guarantee all 12 automated gates in [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs) pass on the first run:

1. **Zero New Manifest Permissions (Gate 1)**: Keep `manifest.json` permissions strictly locked to `["debugger", "tabs", "activeTab", "storage", "alarms", "scripting"]`.
2. **47-Tool 3-Way Schema Sync (Gate 5 & Gate 6)**:
   - Keep the total tool count at **47 tools** across [`lib/protocol.js`](file:///D:/Tools/opencode-chrome-extension/lib/protocol.js), `lib/tools*.js`, [`mcp-server/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp-server/src/index.js), and [`README.md`](file:///D:/Tools/opencode-chrome-extension/README.md).
   - Expose new Phase F capabilities as first-class actions/modes on existing tools (`emulate`, `type`, `click`, `audit`, and MCP `chrome_act` / `chrome_page` actions).
3. **Gzip `< 122.0 KB / 128.0 KB` & Largest File `< 64.0 KB` Raw (Gate 7)**:
   - Execute `T87` (Compaction) alongside `T88`–`T90` so total `lib/*.js` gzip drops from `126.0 KB` to **`< 122.0 KB`** and no single file exceeds `55 KB` raw.

---

## 2. System Architecture Diagram

```mermaid
flowchart TD
    subgraph MCP["MCP Server (mcp-server/src/index.js)"]
        Act["chrome_act: totp_generate | totp_fill | extract_otp | solve_challenge"]
        Page["chrome_page: audit (a11y|assets|bot_detection|auth_state|performance|storage)"]
    end

    subgraph ExtTools["Extension Tool Routers (lib/tools*.js)"]
        Emulate["emulate: action=totp | extract_otp | totp_fill | webauthn_*"]
        TypeTool["type / click: totpSecret | otpAuthUri | recoveryCode | solveChallenge"]
        AuditTool["audit: mode=storage | auth_state | bot_detection | performance"]
    end

    subgraph AuthEngine["Universal Auth & Challenge Engine (lib/auth.js)"]
        URI["parseOtpAuthUri + generateTotp (SHA-1/256/512, 6-8d, HOTP, nextCode)"]
        Split["fillOtpInputs (Split-Digit 6-8 boxes + Switcher + Recovery Code)"]
        Extract["extractOtpFromTab (Inbox/Console/Text Context-Scored OTP + Magic Links)"]
        Challenge["executeSolveChallenge (7 Archetypes: +rotate, +text_captcha/math)"]
        Storage["auditStorage (localStorage, sessionStorage, IndexedDB, SW, Cache, Quota)"]
    end

    Act --> Emulate
    Act --> TypeTool
    Page --> AuditTool
    Emulate --> URI
    Emulate --> Extract
    Emulate --> Split
    TypeTool --> Split
    TypeTool --> Challenge
    AuditTool --> Storage
```

---

## 3. Detailed Task Breakdown (`T87` – `T92`)

### `T87` — Gzip Size-Budget Compaction (`lib/*.js` `< 122.0 KB` Gzip)
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/a11y.js`](file:///D:/Tools/opencode-chrome-extension/lib/a11y.js)
  - [`lib/webmcp.js`](file:///D:/Tools/opencode-chrome-extension/lib/webmcp.js)
  - [`lib/forms.js`](file:///D:/Tools/opencode-chrome-extension/lib/forms.js)
  - [`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
  - [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)
- **Implementation**:
  1. Compact multi-line in-page `Runtime.evaluate` string expressions across `lib/auth.js`, `lib/a11y.js`, `lib/webmcp.js`, `lib/forms.js`, `lib/dom.js`, and `lib/tools-extras.js` by removing redundant indentation/whitespace inside template strings and sharing concise in-page DOM helpers (`q`, `qa`, `selOf`, `rectOf`).
  2. Deduplicate repeated `Runtime.evaluate` error-unwrapping boilerplate in `lib/auth.js` and `lib/tools-extras.js` via a shared `evalPage(cdp, tabId, expression, { sessionId, awaitPromise })` helper.
  3. Verify all 539+ existing tests still pass and total `lib/*.js` gzip size drops by `>= 4.5 KB`.

---

### `T88` — Universal Multi-Algorithm TOTP/HOTP, `otpauth://` URI Parser, Split-Digit Fill & OTP Extractor
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
  - [`lib/tools-actions.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-actions.js)
  - [`mcp-server/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp-server/src/index.js)
- **Implementation**:
  1. **`parseOtpAuthUri(uriOrSecret)` (`lib/auth.js`)**:
     - Parse `otpauth://totp/...` and `otpauth://hotp/...` URIs into `{ type, label, issuer, account, secret, algorithm, digits, period, counter }`.
     - Normalize `algorithm` (`SHA1` / `SHA-1` → `"SHA-1"`, `SHA256` / `SHA-256` → `"SHA-256"`, `SHA512` / `SHA-512` → `"SHA-512"`).
  2. **Upgraded `generateTotp(secretOrUri, opts)` (`lib/auth.js`)**:
     - Accept either a raw Base32 secret or an `otpauth://` URI.
     - Support `algorithm: "SHA-1" | "SHA-256" | "SHA-512"`, `digits: 6..8`, `period: 10..300`, and `counter` (for `HOTP` RFC 4226 or explicit counter override).
     - Compute and return `{ code, nextCode, digits, period, remainingSeconds, counter, algorithm, type, issuer, account }`.
  3. **Split-Digit & Method-Switcher `fillTotpOrMfa(cdp, tabId, args, opts)` (`lib/auth.js`)**:
     - **Boundary Guard**: If `remainingSeconds <= (args.minRemainingSeconds ?? 2)` and `type === "totp"` without a fixed `timestampMs`, either use `nextCode` after sleeping `remainingSeconds * 1000` (if `waitForNextWindow: true`) or immediately use active/rolled code.
     - **"Try Another Way" Switcher (`switchToTotp`)**: When `args.switchToTotp` is true (or no OTP field is visible and a switcher button like `"Try another way"` / `"Enter a verification code"` is present), click the switcher button and re-query the DOM.
     - **Split-Digit Group Fill**: Detect when a form/container renders $D$ separate `<input maxlength="1">` (or `[data-index]`, `.otp-digit`, `input[aria-label*="digit" i]`) boxes and fill each box `0..D-1` with native value setter + `keydown`/`input`/`keyup`/`change` events.
     - **Single Input & Recovery Code Fallback**: Support single `<input autocomplete="one-time-code">` / `[data-input-otp]` and backup `recoveryCode` inputs (`[name*="recovery" i]`, `[name*="backup" i]`), plus optional `submit: true`.
  4. **Cross-Tab / Console / Page OTP & Magic-Link Extractor (`extractOtp(cdp, tabId, args)`) (`lib/auth.js`)**:
     - Support scanning the active/target tab (`sourceTabId ?? tabId`) DOM text, `console_messages` buffer (`cdp.getConsole`), or both.
     - Score 6–8 digit / `XXX-XXX` candidates by proximity to MFA/verification keywords while filtering out years (`1990..2039`), hex colors, and ports.
     - Extract verification / magic links (`magicLinks: string[]`) matching auth/verify URL patterns.
     - Expose via `emulate { action: "extract_otp" }` and `emulate { action: "totp_fill" }` (as well as `type { totpSecret / otpAuthUri / recoveryCode }` and MCP `chrome_act` actions `extract_otp`, `totp_generate`, `totp_fill`).

---

### `T89` — 7-Archetype Challenge Solver (`rotate` & `text_captcha` / Math)
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`mcp-server/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp-server/src/index.js)
- **Implementation**:
  1. **Extend `collectBotDetectionExpression()` (`lib/auth.js`)**:
     - Detect **Archetype 6 (`rotate`)**: `[data-captcha-type="rotate"]`, `.rotate-challenge`, `.fc-rotate`, `iframe[title*="FunCaptcha" i]`, rotation buttons (`[data-rotate-left]`, `[data-rotate-right]`, `.arrow-left`, `.arrow-right`, `button[aria-label*="rotate" i]`), rotation slider (`[data-rotate-slider]`, `.rotate-slider`), and target angle metadata (`data-current-angle`, `data-target-angle`, `data-step-deg`, inline `rotate(Xdeg)`).
     - Detect **Archetype 7 (`text_captcha`)**: `[data-captcha-type="text"]`, `[data-captcha-type="math"]`, `.captcha-image`, `img[alt*="captcha" i]`, `svg.captcha-svg`, `canvas.captcha-canvas`, `.math-captcha`, prompt/math text, input field (`input[name*="captcha" i]`, `[data-captcha-input]`), and verify button.
  2. **Extend `executeSolveChallenge()` (`lib/auth.js`)**:
     - **`rotate` handler**:
       - Compute target rotation from `args.rotateAngle`, `args.rotateSteps`, or DOM `targetAngle - currentAngle`.
       - Support both discrete arrow button clicks (clicking left/right $N$ times via `tapTarget`) and continuous rotation slider drag (`planSliderSteps`), then click the verify button if present.
     - **`text_captcha` handler**:
       - If `args.challengeAnswer` is provided, use it; otherwise parse deterministic math expressions (`14 + 5 = ?`, `20 - 7`, `6 × 4`, `18 / 3`) from the prompt/SVG/alt text and compute the answer automatically.
       - If neither is available, return `solved: false, requiresVisualInput: true, promptText, textTarget` so the multimodal LLM can read the captcha and pass `challengeAnswer`.
       - Focus the captcha input, fill `answer` with human keystrokes + native `input`/`change` events, and click the verify button.

---

### `T90` — Storage & PWA Inspector (`audit { mode: "storage" }`) + Enhanced `auth_state`
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
  - [`mcp-server/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp-server/src/index.js)
- **Implementation**:
  1. **`auditStorage(cdp, tabId, args, { sessionId })` (`lib/auth.js`)**:
     - Run an async in-page collector (`awaitPromise: true`) that inspects:
       - `localStorage` & `sessionStorage` (`count`, `bytes`, `keys`, `entries` with automatic redaction of JWTs/secrets unless `redact: false`).
       - `indexedDB.databases()` (`[{ name, version }]`).
       - `navigator.serviceWorker.getRegistrations()` (`[{ scope, scriptURL, state }]`).
       - `caches.keys()` (`cacheNames: string[]`).
       - `navigator.storage.estimate()` (`usageBytes`, `quotaBytes`, `usagePercent`).
     - Wire `if (mode === "storage") return auditStorage(cdp, id, args, { sessionId });` in `lib/tools-extras.js`.
  2. **Enhanced `collectAuthStateExpression()` (`lib/auth.js`)**:
     - Detect split-digit OTP groups (`otpInputCount`, `isSplitOtp`), push/device prompt state (`state = "mfa_push"` when page prompts `"Approve sign-in"` / `"Check your phone"`), method switcher selector (`switchMethodSelector`), and recovery code input selector (`recoverySelector`).

---

### `T91` — Comprehensive Unit & Integration Test Suite (`tests/phase-f.test.mjs`)
- **Files**:
  - `tests/phase-f.test.mjs`
  - [`manifest.json`](file:///D:/Tools/opencode-chrome-extension/manifest.json)
  - [`package.json`](file:///D:/Tools/opencode-chrome-extension/package.json)
  - [`mcp-server/package.json`](file:///D:/Tools/opencode-chrome-extension/mcp-server/package.json)
  - [`mcp-server/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp-server/src/index.js)
- **Implementation**:
  1. Author `tests/phase-f.test.mjs` testing:
     - `parseOtpAuthUri` (`totp` & `hotp`, `SHA-1`/`SHA-256`/`SHA-512`, `6` & `8` digits, issuer/account extraction).
     - `generateTotp` multi-algorithm (`SHA-256`, `SHA-512`), `HOTP` counter mode, and `nextCode` output.
     - Split-digit OTP group detection & filling (6 `<input maxlength="1">` boxes), `"Try another way"` method switcher (`switchToTotp: true`), and `recoveryCode` fill.
     - `extractOtp` context-scored extraction from page text and console messages (verifying false positives like `2026` and `#123456` are ignored and magic links are captured).
     - `solveChallenge` for Archetype 6 (`rotate` discrete arrow buttons + slider) and Archetype 7 (`text_captcha` auto-math solver + explicit `challengeAnswer`).
     - `audit { mode: "storage" }` returning `localStorage`, `sessionStorage`, `indexedDB`, `serviceWorkers`, `caches`, and `quota` with secret redaction.
  2. Bump version to `2.20.0` and run `npm test` + `node scripts/gate.mjs`.

---

### `T92` — Skill & Documentation Sync + Live Browser E2E Verification
- **Files**:
  - [`skills/opencode-browser-control/SKILL.md`](file:///D:/Tools/opencode-chrome-extension/skills/opencode-browser-control/SKILL.md)
  - [`README.md`](file:///D:/Tools/opencode-chrome-extension/README.md)
- **Implementation**:
  1. Update `skills/opencode-browser-control/SKILL.md` with recipes for `otpauth://` URIs, split-digit `totp_fill`, `extract_otp`, 7-archetype `solve_challenge` (`rotate`, `text_captcha`), and `audit { mode: "storage" }`.
  2. Reload the extension in live Chrome and verify all Phase F capabilities end-to-end.
