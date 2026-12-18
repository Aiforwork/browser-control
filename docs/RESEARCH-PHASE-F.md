# Phase F Research: Universal Multi-Channel 2FA/MFA Automation, 7-Archetype Challenge Solver & Storage QA (`v2.20.0`)

**Author**: UI/UX & Browser Extension Product Architecture Research  
**Target Release**: `v2.20.0`  
**Status**: Research & Architecture Specification  
**Related Files**: [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js), [`lib/tools-actions.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-actions.js), [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js), [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js), [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Executive Summary

Following the delivery of 5-archetype challenge solving (`checkbox`, `slider`, `press_and_hold`, `visual_grid`, `overlay`), Set-of-Mark (`screenshot { annotate: true }`), and single-round-trip action storyboards in `v2.19.0` (Phase E), deep analysis of modern enterprise SaaS authentication and multi-app QA pipelines reveals three major capability gaps that **Phase F (`v2.20.0`)** addresses:

1. **Universal Multi-Channel 2FA / MFA Automation**:
   - Current [`generateTotp`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js#L26-L50) in `lib/auth.js` is hardcoded to `SHA-1` and raw Base32 secrets. Real-world enterprise identity providers (Okta, Azure AD / Entra ID, Auth0, AWS IAM, Clerk, Keycloak) issue `otpauth://totp/...` and `otpauth://hotp/...` provisioning URIs using `SHA-256`, `SHA-512`, `8` digits, or counter-based `HOTP` (RFC 4226), and frequently reject codes that expire mid-typing (`remainingSeconds <= 2`).
   - Modern design systems (`shadcn/ui InputOTP`, Clerk, Auth0, Vercel, Stripe, Chakra PinInput, MUI OTP) render **6 or 8 split `<input maxlength="1">` boxes** (or a hidden master `<input>` overlaid by decorative slot divs), where naive `insertText` into a single box either truncates to 1 digit or fails to trigger React/Vue state transitions.
   - Email/SMS/Console verification flows require an automated **OTP & Magic-Link Extractor (`extract_otp`)** capable of scanning webmail tabs (Mailpit, MailHog, Gmail/Outlook web, local dev console logs, or page text) with context-scored regexes that reject false positives (`2026`, CSS hex colors, port numbers).
   - Enterprise logins frequently default to **Push / Device Prompts** ("Check your phone", "Approve sign-in request") and require clicking **"Try another way" / "Use verification code"** (`switchToTotp: true`) or falling back to **Backup Recovery Codes** (`recoveryCode`).
2. **7-Archetype Challenge Solver Expansion (`rotate` & `text_captcha`)**:
   - **Archetype 6 (`rotate`)**: Rotation / angle-alignment challenges (Arkose/FunCaptcha discrete left/right arrow steppers or continuous rotation sliders that apply CSS `transform: rotate(Xdeg)`).
   - **Archetype 7 (`text_captcha`)**: Classic/SVG/Canvas distorted text and deterministic math challenges (`"14 + 5 = ?"`), requiring automatic arithmetic evaluation when a math expression is detected, cropped image capture for visual text prompts, and human-kinematic typing of `challengeAnswer` into the verification input followed by clicking Verify.
3. **Proactive Multi-App Storage QA (`audit { mode: "storage" }`) & Gzip Size-Budget Compaction**:
   - QA engineers need a single-call `audit { mode: "storage" }` inspector covering `localStorage`, `sessionStorage`, `IndexedDB` database names/versions, `ServiceWorker` registrations/states, `CacheStorage` bucket names, and `navigator.storage.estimate()` quota metrics—with automatic secret/JWT redaction.
   - `lib/*.js` currently sits at **`126.03 KB / 128.0 KB` gzip** (`98.5%` capacity). Adding Phase F without a systematic compaction strategy would breach Gate 7 (`size-budget`). We present an empirical marginal-gzip analysis and a safe, comment/template/helper compaction blueprint that reduces `lib/*.js` below **`121.5 KB / 128.0 KB` gzip** even *after* adding all Phase F features.

---

## 2. Competitive & Ecosystem Research: Universal 2FA / MFA Automation

We benchmarked how `Playwright`, `Cypress`, `Stagehand`, `Browser-Use`, `Skyvern`, and `otplib` / `otpauth` handle multi-channel MFA across production and staging environments.

### 2.1 Multi-Algorithm RFC 6238 (TOTP), RFC 4226 (HOTP) & `otpauth://` URI Parsing

| Capability | Legacy `v2.19.0` (`lib/auth.js`) | Phase F (`v2.20.0`) Universal Engine |
| :--- | :--- | :--- |
| **Input Format** | Raw Base32 string only (`JBSWY3DPEHPK3PXP`) | Raw Base32 **or** full `otpauth://totp/...` and `otpauth://hotp/...` URI (`parseOtpAuthUri`) |
| **HMAC Algorithms** | `SHA-1` only | `SHA-1`, `SHA-256`, `SHA-512` via WebCrypto `crypto.subtle` |
| **OTP Modes** | `TOTP` (RFC 6238) only | `TOTP` (RFC 6238 time-based) + `HOTP` (RFC 4226 counter-based via `counter`) |
| **Digits & Period** | `6..8` digits, `10..300s` period | `6..8` digits (`digits` param or URI query), `10..300s` period, plus `nextCode` preview |
| **Expiry Boundary Guard** | None (code can expire 500ms after generation while typing) | Automatic `nextCode` computation + optional `minRemainingSeconds` (default `2s` wait/rollover during `totp_fill`) |

#### Specification for `parseOtpAuthUri(uriOrSecret)`
An `otpauth://` URI adheres to the Key Uri Format:
```text
otpauth://totp/Issuer:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Issuer&algorithm=SHA256&digits=8&period=30
otpauth://hotp/Issuer:alice@example.com?secret=JBSWY3DPEHPK3PXP&counter=42&digits=6
```
`parseOtpAuthUri(input)` in [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js) must:
1. Accept either a `otpauth://...` URI string or a plain Base32 secret string.
2. Parse `type` (`"totp"` | `"hotp"`), `label` (URL-decoded path), `issuer` (from query or label prefix), `secret` (Base32), `algorithm` (normalized to `"SHA-1"`, `"SHA-256"`, or `"SHA-512"`), `digits` (`6`..`8`, default `6`), `period` (`10`..`300`, default `30`), and `counter` (integer $\ge 0$ for `hotp`).
3. In `generateTotp(secretOrUri, opts)`:
   - Auto-detect `otpauth://` URIs via `parseOtpAuthUri` and merge explicit `opts` (`algorithm`, `digits`, `period`, `counter`, `timestampMs`).
   - Compute both the active `code` (for `counter`) and `nextCode` (for `counter + 1`) so callers and `totp_fill` have zero-latency access to the upcoming window code when `remainingSeconds <= 2`.

---

### 2.2 Split-Digit OTP Input Groups (`InputOTP`, Clerk, Auth0, Vercel, Stripe, Shadcn)

Modern frontend frameworks implement multi-box OTP inputs using two primary DOM patterns:

1. **Pattern A — N Discrete Single-Char Inputs (`<input maxlength="1">` × 6 or 8)**:
   - Used by Auth0, Stripe, Chakra UI `PinInput`, MUI `MuiOtpInput`, and custom React/Vue OTP groups.
   - Each digit lives in its own `<input>` with attributes like `maxlength="1"`, `inputmode="numeric"`, `data-index="0..5"`, `aria-label="Digit 1 of 6"`, or `autocomplete="one-time-code"` on the first input.
   - **Failure mode of naive automation**: Calling `Input.insertText("123456")` on box 0 only sets `"1"` in box 0 (if `maxlength="1"` blocks overflow) or leaves boxes 1–5 empty because React's per-input `onKeyDown` / `onInput` focus-advance handler expects individual keystrokes or per-input native value setter + `input`/`change` events.
2. **Pattern B — Hidden Master Input (`[data-input-otp]` / `shadcn/ui` `input-otp`)**:
   - Used by `shadcn/ui` (`input-otp` by Guillem Rodas) and Clerk.
   - A single `<input data-input-otp="true" autocomplete="one-time-code" maxlength="6">` spans the container (often `opacity: 0` or `position: absolute; inset: 0`), while 6 visual `<div>` slots render the characters.
   - Focusing the master input and dispatching sequential human keystrokes (`keydown` → `input` → `keyup`) populates all 6 visual slots cleanly.

#### Phase F Split-Digit Detection & Fill Algorithm (`fillOtpInputs` in `lib/auth.js`)
When filling an OTP code of length $D \in \{6, 8\}$:
1. **Locate Target Input(s)**:
   - If the caller provides `selector` or `ref` pointing to a container (or if auto-detecting on the page), inspect whether there are exactly $D$ visible `<input>` elements with `maxLength === 1` (or `size === 1` / `data-index` / `aria-label*="digit" i`) inside the same form/group container.
2. **Split-Digit Group Path ($N = D$ inputs)**:
   - For each index $i \in [0, D - 1]$:
     - Focus `inputs[i]`.
     - Set the value via the native `HTMLInputElement.prototype.value` setter (bypassing React 16–19 value tracker locks), dispatch `keydown` (`key: code[i]`), `input` (`bubbles: true, inputType: "insertText", data: code[i]`), `keyup`, and `change`.
     - Sleep `25..55ms` between digits to mimic biological cadence.
3. **Single / Master Input Path**:
   - Focus the input (`input[autocomplete="one-time-code"]`, `[data-input-otp]`, etc.) and type the digits sequentially with `Input.dispatchKeyEvent` + native value verification fallback.

---

### 2.3 Cross-Tab / Inbox / Console OTP & Magic-Link Extraction (`extract_otp`)

In staging/QA environments, 2FA codes and magic links arrive via:
- **Local Dev Mail Catchers**: Mailpit (`:8025`), MailHog (`:8025`), MailCatcher (`:1080`), Inbucket, Ethereal, or a second browser tab open to a webmail inbox.
- **Dev Console / Page Body**: Staging apps that print `[DEV OTP] Verification code: 849201` or magic links (`https://.../verify?token=...`) to `console.log` or a debug banner.

#### Context-Scored OTP & Magic-Link Heuristics (`extractOtpFromText` in `lib/auth.js`)
Naive `\b\d{6}\b` regexes suffer from high false-positive rates on HTML pages and emails (matching postal codes, CSS hex colors `#123456`, timestamps, or years `2026`). Phase F uses a **context-scored extractor**:
1. **Pre-filtering**:
   - Strip HTML tags, `<style>`, `<script>`, and hex color literals (`#[0-9a-fA-F]{6}\b`).
2. **Candidate Matching (`4..8` digits or alphanumeric hyphenated `XXX-XXX`)**:
   - Match `\b(\d{6,8}|\d{3}-\d{3})\b`.
   - Reject obvious non-OTPs: 4-digit years (`1990..2039`), common ports (`3000`, `5173`, `8080`, `8025`, `9222`), all-zeros (`000000`), or numbers immediately preceded by `#`, `$`, `px`, `ms`, `KB`, `MB`.
3. **Proximity Context Scoring**:
   - Score $+50$ if within $80$ chars of high-signal keywords: `/\b(otp|totp|2fa|mfa|verification|verify|security\s+code|passcode|one-time|authentication\s+code|login\s+code|confirm|ma\s+xac\s+minh)\b/i`.
   - Score $+25$ if rendered inside `<code>`, `<strong>`, `<b>`, or an element with font-size $\ge 20\text{px}$ / letter-spacing.
   - Return the highest-scoring `code`, all `candidates`, and any **magic / confirmation links** (`https?://[^\s"'<>]+` matching `/(verify|confirm|magic|token=|code=|auth|callback|login|activate)/i`).

---

### 2.4 "Try Another Way" Method Switcher & Recovery Code Fallback

Enterprise IdPs (Google Workspace, Microsoft Entra, Okta, GitHub) often present a **Push / Device Prompt** or **Passkey** challenge first, hiding the TOTP input behind a secondary link:
- **Method Switcher Detection (`switchMethodTarget` in `collectAuthStateExpression`)**:
  - Scan buttons/links matching `/try another way|use a different method|other ways to sign in|enter a? ?(verification|security|authenticator) code|use (authenticator|verification) app|use backup code|use recovery code|khong the su dung/i`.
  - When `switchToTotp: true` is passed (or when `totp_fill` sees no OTP input on a `mfa_push` / `passkey_prompt` screen), automatically click the switcher control, wait briefly (`150..300ms`), and re-scan for the TOTP option (`"Authenticator app"`, `"Verification code"`, `"Google Authenticator"`) before filling the code.
- **Recovery / Backup Code Support (`recoveryCode`)**:
  - Support filling 8–16 char alphanumeric/hyphenated backup codes into `[name*="recovery" i]`, `[name*="backup" i]`, `[id*="recovery" i]`, or the active MFA input when TOTP is unavailable.

---

## 3. 7-Archetype Challenge Solver Expansion (`rotate` & `text_captcha`)

Building on the 5 archetypes delivered in `v2.19.0`, Phase F expands [`collectBotDetectionExpression`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js#L124-L371) and [`executeSolveChallenge`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js#L561-L702) to **7 archetypes**:

### 3.1 Archetype 6: Rotation / Angle Alignment (`rotate`)
- **DOM Signatures**:
  - `[data-captcha-type="rotate"]`, `.rotate-challenge`, `.fc-rotate`, `iframe[title*="FunCaptcha" i]`, or containers with rotation controls (`[data-rotate-left]`, `[data-rotate-right]`, `.arrow-left`, `.arrow-right`, `button[aria-label*="rotate" i]`, or `input[type="range"][data-rotate-slider]` / `.rotate-slider`).
  - Rotatable target subject (`img.rotate-target`, `[data-rotate-target]`, `[data-current-angle]`, `[data-target-angle]`, or element with inline `transform: rotate(Xdeg)`).
- **Solving Mechanics (`executeSolveChallenge` with `archetype === "rotate"`)**:
  1. **Angle Resolution**:
     - If `rotateAngle` (degrees, e.g. `90`, `180`, `-45`) or `rotateSteps` (integer click count) is passed by the caller/LLM, use it directly.
     - Otherwise, if the DOM exposes deterministic QA/staging metadata (`data-target-angle` and `data-current-angle`, or `data-rotate-solution`), compute `deltaDeg = targetAngle - currentAngle`.
     - If neither is available, return `requiresVisualInput: true` with `rotateTarget` metadata so the multimodal agent can inspect the screenshot and pass `rotateAngle` or `rotateSteps`.
  2. **Execution**:
     - **Discrete Button Mode** (`rightBtn` / `leftBtn`): Compute step size (`stepDeg = Number(el.dataset.stepDeg) || 45` or `30`), click the appropriate arrow button `steps` times using human pointer trajectories (`tapTarget`), and click the Verify/Submit button if present.
     - **Continuous Slider Mode** (`rotateSlider`): Map `deltaDeg` across the slider track width (`distance = Math.round((deltaDeg / 360) * trackWidth)`) and drag using `planSliderSteps` + click Verify.

### 3.2 Archetype 7: Classic / SVG / Canvas Text & Math Captcha (`text_captcha`)
- **DOM Signatures**:
  - `[data-captcha-type="text"]`, `[data-captcha-type="math"]`, `.captcha-image`, `img[alt*="captcha" i]`, `img[src*="captcha" i]`, `svg.captcha-svg`, `canvas.captcha-canvas`, `.math-captcha`, paired with a text input (`input[name*="captcha" i]`, `input[id*="captcha" i]`, `[data-captcha-input]`).
- **Solving Mechanics (`executeSolveChallenge` with `archetype === "text_captcha"`)**:
  1. **Deterministic Math Auto-Solver**:
     - Inspect the prompt text, SVG `<text>` nodes, `aria-label`, or `data-math-expression` for arithmetic patterns:
       `/\b(\d{1,4})\s*([+\-×*x÷/])\s*(\d{1,4})\s*(?:=|\?)?/i`.
     - If matched and `args.challengeAnswer` is not explicitly provided, automatically compute the exact arithmetic result (`+`, `-`, `*`, `/`).
  2. **Multimodal Fallback**:
     - If no math expression is solvable from the DOM and `args.challengeAnswer` is omitted, return `requiresVisualInput: true`, `promptText`, and the bounding box / selector of the captcha image + input so the vision LLM can read the distorted text and call `solve_challenge { challengeAnswer: "7G4K9" }`.
  3. **Human Typing & Submission**:
     - Focus `textTarget.inputSelector`, clear any stale text, type `answer` using human keystrokes (`buildTypingSchedule` / `Input.insertText` + native `input`/`change` events), and click `textTarget.verifyButton` (if present).

---

## 4. Proactive Multi-App Storage QA (`audit { mode: "storage" }`)

Modern SPAs store auth tokens, feature flags, offline queues, and cached API payloads across 5 browser storage layers. Adding `mode: "storage"` to the existing `audit` tool (`lib/auth.js` + `lib/tools-extras.js`) provides a single read-only diagnostic call:

1. **`localStorage` & `sessionStorage`**:
   - Total key count, total UTF-8 byte size, and per-key inventory (`{ key, bytes, preview }`), automatically redacting values whose key or content matches sensitive patterns (`/(token|secret|password|jwt|auth|key|session|bearer|eyJ[A-Za-z0-9_-]{10,})/i` → `"[REDACTED]"`).
2. **`IndexedDB` (`indexedDB.databases()`)**:
   - Async enumeration of origin IndexedDB databases (`[{ name, version }]`).
3. **`ServiceWorker` (`navigator.serviceWorker.getRegistrations()`)**:
   - Active/waiting/installing service worker scripts and scopes (`[{ scope, scriptURL, state }]`).
4. **`CacheStorage` (`caches.keys()`)**:
   - List of Cache API bucket names (`string[]`).
5. **Quota & Usage (`navigator.storage.estimate()`)**:
   - `usageBytes`, `quotaBytes`, and `usagePercent`.

---

## 5. Empirical Gzip Size-Budget Analysis & Compaction Strategy

### 5.1 Current Budget Status (`scripts/gate.mjs` Gate 7)
Running `node scripts/gate.mjs` on `v2.19.0` reports:
```text
PASS  size-budget      lib gzip 126.0KB / 128KB, raw 472.7KB, largest 54.1KB
```
We have only **`1.97 KB`** of gzip headroom before hitting the hard `128.0 KB` ceiling, while `Phase F` adds ~`2.5 KB` of new gzip functionality.

### 5.2 Marginal Gzip Contribution Profiling
We profiled the marginal gzip cost of each file in `lib/*.js` when concatenated in alphabetical order and compressed with `zlib.gzipSync(..., { level: 9 })`:

| Rank | Module (`lib/*.js`) | Raw Size (`KB`) | Marginal Gzip (`KB`) | Compaction Opportunity |
| :---: | :--- | :---: | :---: | :--- |
| 1 | [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js) | `54.11 KB` | `14.48 KB` | Deduplicate CDP evaluate/cookie/network boilerplate & compact multi-line inline expressions (`-1.4 KB` gz) |
| 2 | [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js) | `34.94 KB` | `9.01 KB` | Unify duplicated DOM query helpers (`q`, `qa`, `selOf`, `rectOf`) across `collectBotDetectionExpression` and `collectAuthStateExpression`, compact inline expressions (`-1.2 KB` gz) |
| 3 | [`lib/a11y.js`](file:///D:/Tools/opencode-chrome-extension/lib/a11y.js) | `23.92 KB` | `7.43 KB` | Compact `collectExpression` template whitespace & repetitive rule helpers (`-0.9 KB` gz) |
| 4 | [`lib/webmcp.js`](file:///D:/Tools/opencode-chrome-extension/lib/webmcp.js) | `28.10 KB` | `6.71 KB` | Compact verbose schema validation helpers & in-page discovery scripts (`-0.8 KB` gz) |
| 5 | [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js) | `19.76 KB` | `5.62 KB` | Compact `mode === "assets"` inline script & shared CDP helpers (`-0.5 KB` gz) |
| 6 | [`lib/forms.js`](file:///D:/Tools/opencode-chrome-extension/lib/forms.js) & [`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js) | `40.09 KB` | `9.16 KB` | Compact multi-line `Runtime.evaluate` string literals (`-0.8 KB` gz) |

### 5.3 Safe Compaction Rules (Zero Behavioral or Gate Regressions)
1. **Preserve All 12 Gate Invariants**:
   - Never use `eval()`, `new Function()`, dynamic `import()`, or top-level `await` (Gate 4).
   - Preserve all `TOOLS.set("...", ...)` call sites so Gate 5 (`contract`) and Gate 6 (`docs`) regex scanners match 100% of the 47 tools.
   - Keep every file under `64.0 KB` raw (`lib/tools.js` at `~53 KB`, `lib/auth.js` at `~39 KB`).
2. **In-Page Expression Minification**:
   - Multi-line template strings passed to `Runtime.evaluate` in `lib/auth.js`, `lib/a11y.js`, `lib/webmcp.js`, `lib/forms.js`, `lib/dom.js`, and `lib/tools-extras.js` contain thousands of bytes of indentation and repetitive `getBoundingClientRect` / `querySelector` boilerplate. Sharing concise local helpers (`const R = el => el?.getBoundingClientRect?.();`) inside those expressions saves **> 4.5 KB of gzip** while keeping the source clean and readable.
