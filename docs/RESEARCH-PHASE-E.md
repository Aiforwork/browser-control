# Phase E Research: Multi-Archetype Challenge Handling, Set-of-Mark (SoM) Visual Grounding & Popup Diagnostics (`v2.19.0`)

**Author**: UI/UX & Browser Extension Product Architecture Research  
**Target Release**: `v2.19.0`  
**Status**: Research & Architecture Specification  
**Related Files**: [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js), [`lib/human.js`](file:///D:/Tools/opencode-chrome-extension/lib/human.js), [`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js), [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js), [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html), [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)

---

## 1. Executive Summary

Following the delivery of anthropomorphic kinematics (`lib/human.js`), TOTP/Hotmail auth helpers (`lib/auth.js`), and basic checkbox/Turnstile interaction in `v2.18.0` (Phase D), real-world QA automation and live screenshot inspections surfaced three critical engineering focus areas for **Phase E (`v2.19.0`)**:

1. **Multi-Archetype Challenge & Interstitial Handling**: Modern staging and QA environments employ 5 distinct verification and interstitial archetypes beyond simple checkbox widgets—including horizontal slider puzzles, press-and-hold verification bars, multimodal visual tile grids, and blocking cookie/GDPR overlays.
2. **Set-of-Mark (SoM) Visual Grounding & Action Storyboards**: Multimodal LLM agents (`Skyvern`, `Browser-Use`, `Stagehand`, `Claude Computer Use`) achieve significantly higher grounding accuracy and lower round-trip latency when screenshots can optionally include numbered bounding-box badges (`#1 e101`, `#2 e102`) and when core actions (`click`, `type`, `navigate`, `solveChallenge`) can return post-action or on-error screenshots in a single tool call.
3. **Root-Cause Remediation for Dashboard & Selector UX Bugs (`B-16` & `B-17`)**:
   - **`B-16`**: Full-tab dashboard mode (`popup.html?view=dashboard`) triggers `E_FORBIDDEN: oc:* messages are restricted to extension UI contexts` because Chrome populates `sender.tab` whenever an extension HTML page is opened inside a browser tab.
   - **`B-17`**: Negative selector tests (`click { selector: "#does-not-exist" }`) leave a persistent `E_REF_NOT_FOUND` alert in the Popup Control Center with no UI dismiss control and no fuzzy candidate selector suggestions.

---

## 2. Competitive & Ecosystem Analysis: 5 Challenge Archetypes

We surveyed how modern AI browser frameworks (`Skyvern`, `Browser-Use`, `Stagehand`, `Crawlee`, and `Puppeteer-Extra`) detect and interact with verification widgets and interstitials in authorized QA/staging workflows.

| Archetype | Representative Widgets / DOM Signatures | Failure Mode of Naive Automation | Phase E (`v2.19.0`) Solution |
| :--- | :--- | :--- | :--- |
| **1. Checkbox / Turnstile / OOPIF** | `iframe[src*="challenges.cloudflare.com"]`, `iframe[src*="recaptcha"]`, `iframe[src*="hcaptcha"]`, `.cf-turnstile`, `.g-recaptcha`, `.h-captcha` | Clicking dead-center (`width/2, height/2`) on a `300x65` widget misses the left-aligned checkbox (`x ≈ 28px`); cross-origin OOPIFs hide inner DOM nodes. | Compute iframe bounding rect via `DOM.getFrameOwner` / `getBoundingClientRect()`, target left checkbox offset (`left + 28, top + height / 2`) with 2D Gaussian jitter and human Bézier approach. |
| **2. Slider / Drag-to-Verify (`slider`)** | `.nc_scale`, `.slider-btn`, `.geetest_slider_button`, `[role="slider"]`, `[data-captcha-type="slider"]`, `.verify-move-block` | Instant `mousePressed` → `mouseMoved(end)` → `mouseReleased` in `<10ms` or perfectly straight `Δy = 0` horizontal lines fail kinematic telemetry checks. | `humanDrag` / slider trajectory in [`lib/human.js`](file:///D:/Tools/opencode-chrome-extension/lib/human.js): Minimum-Jerk horizontal acceleration/deceleration (`500..1100ms`), vertical micro-wobble (`±1.5px`), and end-of-track overshoot (`+2..4px`) + settle before release. |
| **3. Press-and-Hold (`press_and_hold`)** | `#px-captcha`, `[data-captcha-type="press_and_hold"]`, `.px-captcha-container`, buttons with text `"Press & Hold"` / `"Press and Hold"` | Standard `click` releases after `35..95ms`, resetting the hold progress bar. | Hold state machine: human approach → `Input.dispatchMouseEvent(mousePressed)` → sustained hold for `holdMs` (`1800..3500ms`) with subtle pointer micro-tremor (`±0.8px` every `80..140ms`) → `mouseReleased` once completion indicator or `holdMs` elapses. |
| **4. Visual Tile Grid (`visual_grid` / `image_challenge`)** | `.rc-imageselect`, `.hcaptcha-challenge`, `[data-captcha-type="grid"]`, `table.rc-imageselect-table-33`, `table.rc-imageselect-table-44`, `.challenge-grid` | DOM-only agents cannot see the image prompt or tile contents; coordinate clicks require manual bounding-box math per tile. | Auto-detect grid container + prompt text, capture a cropped screenshot of the grid, index clickable tiles `0..N-1` (`{ index, selector, x, y, w, h }`), and accept `challengeTiles: [0, 4, 8]` to click selected tiles sequentially with human Bézier trajectories + click Verify. |
| **5. Cookie Consent / Interstitial Overlays (`dismissOverlays`)** | `#onetrust-accept-btn-handler`, `#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll`, `#didomi-notice-agree-button`, `.qc-cmp2-summary-buttons button`, `[aria-label*="close" i]`, `[data-testid*="cookie-accept"]` | Fixed-position GDPR/cookie banners or newsletter modals intercept pointer hit-tests (`E_INTERCEPTED`) on underlying page controls. | Dedicated `dismissOverlays` mode (and pre-action hook): scans known CMP selectors + high-`z-index` fixed dialogs (`role="dialog"`, `aria-modal="true"`) and clicks the primary accept/close control using human kinematics. |

---

## 3. Deep Dive: Technical Specifications by Feature Area

### 3.1 Archetype 1–5 Unified `solveChallenge` & `human.js` Kinematics

#### A. Slider Trajectory (`planSliderSteps` in `lib/human.js`)
When `solveChallenge` detects a slider handle (`handleRect`) inside a slider track (`trackRect`), or when `dragDistance` is explicitly provided:
1. **Start Point**: `(handleRect.left + handleRect.width / 2, handleRect.top + handleRect.height / 2)` with Gaussian jitter (`σ ≈ 2px`).
2. **Target Distance**: `distance = dragDistance ?? Math.max(40, trackRect.width - handleRect.width - 4)`.
3. **Minimum-Jerk + Overshoot Profile**:
   - Approach the handle using `planHumanMouseSteps`.
   - Dispatch `mousePressed` (hold `45..90ms` before dragging).
   - Move horizontally across `18..32` steps over `520..980ms` following $s(\tau) = 10\tau^3 - 15\tau^4 + 6\tau^5$, adding a subtle vertical wave $\Delta y(\tau) = A \sin(2\pi \tau) + \mathcal{N}(0, 0.4)$ where $|A| \le 1.5\text{px}$.
   - Include a slight end-of-track overshoot (`+2..4px` at $\tau \approx 0.92$) followed by a `60..120ms` micro-correction back to the exact target $x$ before `mouseReleased`.

#### B. Press-and-Hold State Machine (`planHoldSteps` in `lib/human.js`)
When `challengeType === "press_and_hold"` or `#px-captcha` / `"Press & Hold"` is detected:
1. Move cursor to target center with `planHumanMouseSteps`.
2. Dispatch `mousePressed` (`buttons: 1`).
3. Maintain hold for `holdMs` (default `2200ms`, configurable `500..10000ms` or randomized in `1800..3500ms`). Every `90..150ms`, emit a micro-tremor `mouseMoved` (`buttons: 1`, `Δx, Δy ∈ [-1, +1]px`) so telemetry sees biological hand stability rather than a frozen synthetic coordinate.
4. Poll container state every `250ms` if `autoReleaseOnComplete !== false` (e.g., checking if `aria-checked="true"`, `.solved`, or text changes to `"Verified"`), then dispatch `mouseReleased`.

#### C. Visual Tile Grid (`visual_grid` / `image_challenge`)
Two-stage multimodal loop in `solveChallenge`:
- **Stage 1 (Inspection — when `challengeTiles` is omitted)**:
  - Locate the challenge prompt text (e.g., `.rc-imageselect-desc-no-canonical`, `.prompt-text`, `[data-captcha-prompt]`) and the grid tiles (`td[role="button"]`, `.task-image`, `.challenge-tile`, or direct grid children).
  - Return structured metadata:
    ```json
    {
      "solved": false,
      "challengeType": "visual_grid",
      "requiresVisualSelection": true,
      "promptText": "Select all squares with traffic lights",
      "gridDimensions": { "rows": 3, "cols": 3, "totalTiles": 9 },
      "tiles": [
        { "index": 0, "x": 145, "y": 220, "w": 96, "h": 96 },
        "... up to N-1"
      ],
      "screenshot": "data:image/jpeg;base64,..."
    }
    ```
- **Stage 2 (Execution — when `challengeTiles: [0, 4, 8]` is passed)**:
  - Iterate over the requested tile indices in natural order, moving to each tile center with `planHumanMouseSteps` + Gaussian jitter and pausing `140..280ms` between tile clicks.
  - If `clickVerify !== false`, automatically locate the verify/submit button (`#recaptcha-verify-button`, `.button-submit`, `[data-captcha-verify]`, or button matching `/^(verify|next|submit|confirm)$/i`) and click it with human kinematics.

#### D. Cookie Consent & Interstitial Dismissal (`dismissOverlays`)
Can be invoked via `solveChallenge { challengeType: "overlay" }` or `dismissOverlays: true`:
- Curated high-precision selector list for OneTrust, Cookiebot, Didomi, Quantcast, TrustArc, Klaro, Osano, and generic `[role="dialog"][aria-modal="true"]` / `[class*="cookie-banner" i]` / `[id*="cookie-consent" i]`.
- Prefers non-destructive primary dismissal buttons (`Accept All`, `Agree`, `Allow`, `Got it`, or explicit `[aria-label*="close" i]` / `.modal-close`) that are visible and have bounding boxes $> 16\times 16\text{px}$.

---

### 3.2 Set-of-Mark (SoM) Visual Grounding & Action Storyboards

#### A. `screenshot { annotate: true }` (Set-of-Mark Overlay)
Research across `Skyvern`, `Browser-Use`, and Microsoft's *Set-of-Mark Prompting Unleashes Extraordinary Visual Grounding in GPT-4V* demonstrates that rendering high-contrast numeric/ref badges directly onto interactive elements eliminates coordinate hallucination:
1. **Target Discovery**: Query visible interactive elements (`a, button, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="tab"], [onclick], [data-oc-ref]`) within the current viewport (`rect.width >= 8 && rect.height >= 8`).
2. **Non-Invasive DOM Overlay (`#__oc_som_overlay__`)**:
   - Inject a `position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;` container inside a `try ... finally` block.
   - Draw crisp `1.5px` dashed bounding boxes and compact pill labels (`#1`, `#2` or `#1 e101` when `data-oc-ref` is present) positioned at the top-left corner (`Math.max(0, rect.top - 14)`) with high-contrast rotating palette colors (`#ff3b30`, `#007aff`, `#34c759`, `#ff9500`, `#af52de`).
   - Force a single `requestAnimationFrame` paint flush before calling `Page.captureScreenshot`, then **unconditionally remove `#__oc_som_overlay__` in `finally`**.
3. **Structured Mapping Return**:
   - Return `annotations: [{ mark: 1, ref: "e101", tag: "button", role: "button", label: "Sign in", selector: "#login-btn", x: 412, y: 280, w: 120, h: 38 }, ...]` alongside the base64 `dataUrl` so the LLM can immediately call `click { ref: "e101" }` or `click { selector: "#login-btn" }`.

#### B. Single-Round-Trip Storyboards (`autoScreenshot` & `screenshotOnError`)
To cut agent-to-browser round-trips by 50% during visual debugging and critical state transitions:
- Support `autoScreenshot: true` and `screenshotOnError: true` on `click`, `type`, `navigate`, and `solveChallenge`.
- When `autoScreenshot: true` succeeds, capture a compact JPEG screenshot (`quality: 65`, `maxWidth: 1280`) after the action settles and attach `screenshot: { dataUrl, mimeType, capturedAt }` to the tool response.
- When `screenshotOnError: true` is passed and the action throws a `ToolError`, capture a diagnostic viewport screenshot (best-effort, non-throwing) and attach `error.details.screenshot` so the agent sees *why* the click/type failed (e.g., an unexpected modal or validation toast).

---

### 3.3 Root-Cause Analysis & Exact Fixes for `B-16` and `B-17`

#### Bug `B-16`: Full-Tab Dashboard (`popup.html?view=dashboard`) Returns `E_FORBIDDEN`

- **Observed Symptom**:
  Opening `chrome-extension://<id>/popup.html?view=dashboard` in a regular browser tab displays an error banner:
  `[E_FORBIDDEN] oc:* messages are restricted to extension UI contexts.`
- **Root Cause in [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js#L1669-L1684)**:
  ```javascript
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const t = msg?.type;
    if (typeof t !== "string" || !t.startsWith("oc:")) return false;
    const runtimeId = chrome.runtime?.id;
    const badId = Boolean(runtimeId && sender?.id && sender.id !== runtimeId);
    if (sender?.tab || badId) {
      sendResponse({
        ok: false,
        error: "E_FORBIDDEN: oc:* messages are restricted to extension UI contexts",
        code: "E_FORBIDDEN",
      });
      return false;
    }
  ```
  In Chromium MV3:
  - When `popup.html` runs inside the toolbar popup bubble, `sender.tab` is `undefined`.
  - When `popup.html?view=dashboard` is opened via `chrome.tabs.create` (the Pop-out Dashboard button added in V3), `popup.html` runs inside a Chrome tab. Consequently, Chrome populates `sender.tab` with the `tabs.Tab` metadata for that tab, while `sender.url` (and `sender.tab.url`) is `chrome-extension://<runtimeId>/popup.html?view=dashboard`.
  - Because `if (sender?.tab || badId)` unconditionally rejects any message where `sender.tab` is truthy, every `oc:status`, `oc:self-test`, and `oc:replay-trace` call from the full-tab dashboard is rejected with `E_FORBIDDEN`.
- **Exact Security-Preserving Fix**:
  Verify whether the sender URL belongs to the extension's own `chrome-extension://<runtimeId>/` origin while still rejecting content scripts running in web pages (`https://...`, `http://...`, `file://...`):
  ```javascript
  const runtimeId = chrome.runtime?.id;
  const badId = Boolean(runtimeId && sender?.id && sender.id !== runtimeId);
  const extOrigin = chrome.runtime?.getURL?.("") ?? (runtimeId ? `chrome-extension://${runtimeId}/` : "");
  const senderUrl = String(sender?.url ?? sender?.tab?.url ?? "");
  const isOwnExtensionPage = Boolean(extOrigin && senderUrl.startsWith(extOrigin));
  if ((sender?.tab && !isOwnExtensionPage) || badId) {
    sendResponse({
      ok: false,
      error: "E_FORBIDDEN: oc:* messages are restricted to extension UI contexts",
      code: "E_FORBIDDEN",
    });
    return false;
  }
  ```
  Why this is safe:
  1. A content script injected into `https://evil.example` has `sender.url === "https://evil.example/..."` (does **not** start with `chrome-extension://<runtimeId>/`) and `sender.tab` is defined → **blocked**.
  2. An external extension has `sender.id !== runtimeId` → **blocked** (`badId === true`).
  3. Only the extension's own pages (`popup.html` in toolbar popup where `sender.tab` is `undefined`, or `popup.html?view=dashboard` in a full tab where `isOwnExtensionPage === true`) are permitted.

#### Bug `B-17`: Stale `E_REF_NOT_FOUND` Error Banner & Missing Fuzzy Selector Suggestions

- **Observed Symptom**:
  1. After running a negative test (`click { selector: "#does-not-exist" }`), the Popup Control Center header/overview continues showing `[E_REF_NOT_FOUND] Element not found for selector: #does-not-exist` indefinitely, with no `×` dismiss button and without clearing when `Self-test` succeeds.
  2. When a selector fails in `resolveSelector` ([`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js)), the error gives no visibility into nearby/similar selectors on the page, forcing the agent to make an extra `snapshot` or `evaluate` round-trip.
- **Root Causes & Fixes**:
  1. **Popup Error Dismissal (`background.js`, `popup.html`, `popup.js`)**:
     - Add an `oc:clear-error` handler in `background.js` that sets `state.lastError = null`, increments `statusRev`, and persists state.
     - Also clear `state.lastError = null` when an explicit `oc:self-test` completes with `ok: true`.
     - Add a compact dismiss button (`#dismiss-error`, `aria-label="Dismiss error"`) inside `#last-error` in `popup.html` and wire it in `popup.js` to send `{ type: "oc:clear-error" }`.
  2. **Fuzzy Candidate Selector Suggestions (`lib/dom.js`)**:
     - When `document.querySelector(selector)` returns `null` inside `resolveSelector`, compute up to 5 closest candidate elements from the live DOM using token overlap (matching id/class substrings, `name`, `data-testid`, `aria-label`, or tag name) and return them in `error.details.suggestions` (e.g., `["#login-submit", "button.btn-primary", "[data-testid='submit-btn']"]`) and in `error.hint`.

---

## 4. Gate & Bundle Budget Impact Analysis

We verified the current bundle metrics against [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs):
- **Gate 1–12 Constraints**:
  - `manifest.json` permissions must remain strictly the 6 approved permissions (`debugger`, `tabs`, `activeTab`, `storage`, `alarms`, `scripting`).
  - Tool count remains **47 tools** in 3-way sync (`manifest.json`, `lib/tools.js`, `mcp-server/index.mjs`) by enriching existing tools (`solveChallenge`, `screenshot`, `click`, `type`, `navigate`) with backward-compatible optional parameters rather than inflating the top-level tool count.
  - `lib/*.js` gzip size must stay `< 128.0 KB` and no single `lib/*.js` file may exceed `64.0 KB` raw (`lib/tools.js` is near `60 KB`, so all new helper logic must be placed in `lib/human.js`, `lib/dom.js`, and `lib/tools-extras.js`).
