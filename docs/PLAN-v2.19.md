# Phase E (`v2.19.0`) Architecture & Implementation Plan

**Target Version**: `v2.19.0`  
**Research Companion**: [`docs/RESEARCH-PHASE-E.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-E.md)  
**Quality Gate Script**: [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Architectural Guardrails & Budget Constraints

To guarantee all 12 automated gates in [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs) pass without regression:

1. **Zero New Manifest Permissions (Gate 4)**: Keep `manifest.json` permissions locked to `["debugger", "tabs", "activeTab", "storage", "alarms", "scripting"]`.
2. **47-Tool 3-Way Schema Sync (Gate 5)**: Do not add a 48th tool name; instead, extend the existing `solveChallenge`, `screenshot`, `click`, `type`, and `navigate` schemas and handlers across [`manifest.json`](file:///D:/Tools/opencode-chrome-extension/manifest.json), [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js), [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js), and [`mcp-server/index.mjs`](file:///D:/Tools/opencode-chrome-extension/mcp-server/index.mjs).
3. **Per-File `< 64.0 KB` Raw & `< 128.0 KB` Gzip Budget (Gate 6)**:
   - `lib/tools.js` is currently ~59.5 KB raw and must **not** grow beyond small parameter pass-throughs (`< 1 KB`).
   - Place slider/hold trajectory generators in [`lib/human.js`](file:///D:/Tools/opencode-chrome-extension/lib/human.js) (~6.8 KB raw → ~10.5 KB raw).
   - Place multi-archetype `solveChallenge` & Set-of-Mark (`annotateScreenshot`) helpers in [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js) (~27.7 KB raw → ~36 KB raw).
   - Place fuzzy selector suggestions in [`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js) (~25.9 KB raw → ~28.5 KB raw).
4. **MV3 CSP & Accessibility Compliance (Gate 8)**: No inline scripts or inline event attributes in [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html); proper `aria-label` on `#dismiss-error`.

---

## 2. Module-by-Module Design

```mermaid
flowchart TD
    subgraph PopupUI["Popup & Full-Tab Dashboard (popup.html / popup.js)"]
        Dash["?view=dashboard Tab"]
        DismissBtn["#dismiss-error Button"]
    end

    subgraph BG["Service Worker (background.js)"]
        SenderGuard["oc:* Origin Guard (isOwnExtensionPage)"]
        ClearErr["oc:clear-error + selfTest clear"]
    end

    subgraph Lib["Core Extension Libraries (lib/*.js)"]
        Human["lib/human.js: planSliderSteps + planHoldSteps"]
        Extras["lib/tools-extras.js: 5-Archetype solveChallenge + SoM annotate"]
        Dom["lib/dom.js: Fuzzy Selector Suggestions"]
        Tools["lib/tools.js: autoScreenshot / screenshotOnError hooks"]
    end

    Dash -->|"chrome.runtime.sendMessage"| SenderGuard
    DismissBtn -->|"oc:clear-error"| ClearErr
    Tools --> Extras
    Tools --> Dom
    Extras --> Human
```

---

## 3. Detailed Task Breakdown (`T81` – `T86`)

### `T81` — Fix `B-16` (`?view=dashboard` `E_FORBIDDEN`) & `B-17` (Stale Error Banner + Fuzzy Selector Suggestions)
- **Files**:
  - [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)
  - [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html)
  - [`popup.css`](file:///D:/Tools/opencode-chrome-extension/popup.css)
  - [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)
  - [`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js)
- **Implementation**:
  1. **`background.js` (`B-16`)**:
     - Update the `oc:*` message listener guard so `sender.tab` is allowed when `sender.url` (or `sender.tab.url`) starts with `chrome.runtime.getURL("")` (`chrome-extension://<runtimeId>/`) and `sender.id === chrome.runtime.id`. Continue rejecting any `sender.tab` originating from `http:`, `https:`, `file:`, or foreign origins.
  2. **`background.js` + `popup.html` + `popup.js` (`B-17` UI)**:
     - Add `if (t === "oc:clear-error")` handler in `background.js` that clears `state.lastError = null`, bumps `statusRev`, persists state, and returns `{ ok: true, status: buildPopupStatus() }`.
     - In `selfTest()`, clear `state.lastError = null` when all self-test checks pass (`ok === true`).
     - In `popup.html` / `popup.js`, render a dismiss button (`#dismiss-error`, `title="Dismiss error"`, `aria-label="Dismiss last error"`) inside the `#last-error` banner that sends `{ type: "oc:clear-error" }` and hides the banner immediately.
  3. **`lib/dom.js` (`B-17` Fuzzy Selector Suggestions)**:
     - In `resolveSelector(tabId, selector, ...)`, when no element matches `selector`, run a lightweight in-page helper that extracts tokens from `selector` (IDs, classes, tag, attribute values) and scores visible interactive elements on the page, returning up to 5 closest CSS selectors in `details.suggestions` and appending `"Did you mean: ..."` to `hint`.

---

### `T82` — Slider (`planSliderSteps`) & Press-and-Hold (`planHoldSteps`) Kinematics in `lib/human.js`
- **Files**:
  - [`lib/human.js`](file:///D:/Tools/opencode-chrome-extension/lib/human.js)
- **Implementation**:
  1. **`planSliderSteps(startX, startY, distance, opts = {})`**:
     - Computes a realistic horizontal drag sequence across `distance` pixels (`durationMs`: `500..1100ms` scaled by Fitts's Law, `steps`: `18..32`).
     - Applies Minimum-Jerk horizontal easing $s(\tau) = 10\tau^3 - 15\tau^4 + 6\tau^5$.
     - Injects natural vertical micro-wobble (`±1.5px`) and a subtle end-of-track overshoot (`+2..4px` near $\tau = 0.92$) followed by a settling correction to `startX + distance` before release.
  2. **`planHoldSteps(x, y, holdMs = 2200, opts = {})`**:
     - Generates a sustained press-and-hold schedule (`holdMs` clamped to `400..12000ms`, default randomized `1800..3200ms` if `opts.jitterHold !== false`).
     - Produces periodic pointer micro-tremor steps (`intervalMs: 90..150ms`, `dx, dy ∈ [-1, 1]px`) while `buttons: 1` is depressed.

---

### `T83` — Multi-Archetype `solveChallenge` Upgrade in `lib/tools-extras.js`
- **Files**:
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
  - [`manifest.json`](file:///D:/Tools/opencode-chrome-extension/manifest.json)
  - [`mcp-server/index.mjs`](file:///D:/Tools/opencode-chrome-extension/mcp-server/index.mjs)
- **Implementation**:
  Extend `solveChallenge(tabId, params)` to support all 5 QA/staging archetypes:
  1. **`checkbox` / `turnstile` / Cross-Origin OOPIF**:
     - Detect Turnstile, reCAPTCHA, and hCaptcha iframes (`DOM.getFrameOwner` / iframe bounding rect) and click the left checkbox region (`left + 28, top + height / 2`) with Gaussian jitter and human Bézier approach.
  2. **`slider`**:
     - Detect slider handles (`.nc_scale .btn_slide`, `.slider-btn`, `.geetest_slider_button`, `[role="slider"]`, `[data-captcha-type="slider"]`) and track width (`dragDistance` override or `trackWidth - handleWidth`).
     - Execute approach → `mousePressed` → `planSliderSteps` drag → settle → `mouseReleased`.
  3. **`press_and_hold`**:
     - Detect `#px-captcha`, `[data-captcha-type="press_and_hold"]`, or buttons matching `/press\s*(&|and)\s*hold/i`.
     - Execute approach → `mousePressed` → sustained micro-tremor hold (`holdMs`) with early-completion polling → `mouseReleased`.
  4. **`visual_grid` / `image_challenge`**:
     - Detect grid challenges (`.rc-imageselect`, `.hcaptcha-challenge`, `[data-captcha-type="grid"]`, `.challenge-grid`).
     - When `challengeTiles` (`number[]`) is omitted: return `requiresVisualSelection: true`, `promptText`, indexed `tiles: [{ index, selector, x, y, w, h }]`, and a cropped/viewport `screenshot`.
     - When `challengeTiles: [0, 4, 8]` is provided: sequentially click each indexed tile with human Bézier trajectories + Gaussian jitter, then click the Verify/Submit button (`clickVerify !== false`).
  5. **`overlay` / `dismissOverlays`**:
     - When `dismissOverlays: true` or `challengeType === "overlay"`, detect and dismiss visible GDPR/cookie consent banners (`OneTrust`, `Cookiebot`, `Didomi`, `Quantcast`, generic `[role="dialog"]` accept/close buttons).

---

### `T84` — Set-of-Mark (`screenshot { annotate: true }`) & Action Storyboards (`autoScreenshot` / `screenshotOnError`)
- **Files**:
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
  - [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)
  - [`manifest.json`](file:///D:/Tools/opencode-chrome-extension/manifest.json)
  - [`mcp-server/index.mjs`](file:///D:/Tools/opencode-chrome-extension/mcp-server/index.mjs)
- **Implementation**:
  1. **Set-of-Mark (`screenshot { annotate: true }`)**:
     - Export `injectSomOverlay(tabId, opts)` and `removeSomOverlay(tabId)` in `lib/tools-extras.js`.
     - When `screenshot` is called with `annotate: true`, inject numbered high-contrast badges (`#1 e101`, `#2 e102`, ...) around visible interactive elements in `try ... finally`, capture the screenshot, remove the overlay in `finally`, and include `annotations: [{ mark, ref, tag, role, label, selector, x, y, w, h }]` in the response.
  2. **Storyboards (`autoScreenshot` & `screenshotOnError`)**:
     - Support optional `autoScreenshot: boolean` and `screenshotOnError: boolean` on `click`, `type`, `navigate`, and `solveChallenge`.
     - Capture a compact post-action screenshot when `autoScreenshot: true` or attach `details.screenshot` when `screenshotOnError: true` and an action throws.

---

### `T85` — Unit, Integration & Gate Verification (`tests/` + `scripts/gate.mjs`)
- **Files**:
  - [`tests/phase-d.test.mjs`](file:///D:/Tools/opencode-chrome-extension/tests/phase-d.test.mjs) (or new `tests/phase-e.test.mjs`)
  - [`package.json`](file:///D:/Tools/opencode-chrome-extension/package.json)
  - [`manifest.json`](file:///D:/Tools/opencode-chrome-extension/manifest.json)
  - [`mcp-server/package.json`](file:///D:/Tools/opencode-chrome-extension/mcp-server/package.json)
- **Implementation**:
  1. Add unit & integration tests covering:
     - `planSliderSteps` (overshoot, vertical wobble, duration scaling, exact end coordinate).
     - `planHoldSteps` (sustained hold duration, micro-tremor steps).
     - `solveChallenge` across all 5 archetypes (`checkbox`, `slider`, `press_and_hold`, `visual_grid` inspect + `challengeTiles` click, and `dismissOverlays`).
     - `screenshot { annotate: true }` Set-of-Mark injection, `annotations` return list, and guaranteed DOM cleanup in `finally`.
     - `autoScreenshot` and `screenshotOnError` on `click` / `type` / `navigate`.
     - `B-16` (`?view=dashboard` `sender.tab` origin check allowing own extension URL while blocking web pages) and `B-17` (`oc:clear-error` + fuzzy selector `suggestions`).
  2. Bump version to `2.19.0` across `manifest.json`, `package.json`, `mcp-server/package.json`, and `mcp-server/index.mjs`.
  3. Run `npm test` and `node scripts/gate.mjs` ensuring all 12 gates pass with zero warnings.

---

### `T86` — Live Browser E2E Verification & Skill Documentation Sync
- **Files**:
  - [`skills/opencode-browser-control/SKILL.md`](file:///D:/Tools/opencode-chrome-extension/skills/opencode-browser-control/SKILL.md)
  - [`README.md`](file:///D:/Tools/opencode-chrome-extension/README.md)
- **Implementation**:
  1. Document the 5-archetype `solveChallenge` workflows (`slider`, `press_and_hold`, `visual_grid` with `challengeTiles`, `dismissOverlays`), `screenshot { annotate: true }` Set-of-Mark visual grounding, and `autoScreenshot` / `screenshotOnError` in `skills/opencode-browser-control/SKILL.md`.
  2. Reload the unpacked extension in Chrome and execute live E2E verification across all new capabilities and bug fixes (`B-16` & `B-17`).
