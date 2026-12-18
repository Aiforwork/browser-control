# Phase I Research: Zero-Focus-Stealing Background Execution (`B-18`), Smart Tab Reuse (`B-19`), Self-Healing Selectors & Trace Codegen (`v2.23.0`)

**Author**: UI/UX & Browser Extension Product Architecture Research  
**Target Release**: `v2.23.0`  
**Status**: Research & Architecture Specification  
**Related Files**: [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js), [`lib/tools-actions.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-actions.js), [`lib/dom.js`](file:///D:/Tools/opencode-chrome-extension/lib/dom.js), [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js), [`lib/tools-trace.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-trace.js), [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js), [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html), [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)

---

## 1. Executive Summary

During intensive daily usage of `opencode-chrome-extension` (`v2.17.0` → `v2.22.0`) alongside real-world desktop client applications (VS Code, Cursor, terminal emulators, and active communication tabs like `chat.zalo.me`), two critical UX/ergonomic issues (`B-18` and `B-19`) and four high-leverage automation capabilities (`T106`–`T109`) surfaced for **Phase I (`v2.23.0`, Tasks `T105`–`T111`)**:

1. **Bug `B-18` — OS Window & Browser Tab Focus Stealing**:
   - Calling `Page.bringToFront`, `chrome.tabs.create({ active: true })`, or `chrome.windows.update(winId, { focused: true })` during `click`, `type`, `press_key`, `screenshot`, `wait_for`, or `tabs_open` causes Chromium's `WebContentsDelegate::ActivateContents` to invoke `BrowserWindow::Activate()` (`SetForegroundWindow(hwnd)` on Windows). This forcibly yanks the Chrome window in front of the user's active IDE/terminal and switches away from their active browser tab.
2. **Bug `B-19` — Unbounded Duplicate Tab Spawning Instead of Smart Tab Reuse**:
   - Calling `tabs_open` repeatedly opens a brand-new tab on every call (`chrome.tabs.create`), leaving dozens of orphaned test tabs that the user must close manually and risking accidental interaction with the user's personal active tab if `tabId` is omitted.
3. **Self-Healing Selectors (`heal: true`)**:
   - Automatically recovering in 1 round-trip when a CSS selector or `ref` breaks due to dynamic class names or SPA re-renders (`score >= 0.75` across ID/name/testid, `aria-label`/text, and tag/role).
4. **Deep Challenge Parameter Extractor (`solve_challenge { action: "inspect_params" }`) & Post-Action Delta Diagnostics (`audit { mode: "delta" }`)**:
   - Extracting full CAPTCHA widget metadata (`sitekey`, `dataAction`, `dataCdata`, `callbackPaths`, `iframeBounds`) and computing immediate post-action console/network regression deltas.
5. **Trace-to-Workflow & Playwright Codegen Exporter (`trace { action: "export_workflow" | "export_playwright" }`)**:
   - Compiling recorded trace steps directly into runnable `workflow` JSON macros or `@playwright/test` scripts.

---

## 2. Root-Cause Analysis & Chromium CDP Architecture for `B-18` & `B-19`

### 2.1 Bug `B-18`: Why `Page.bringToFront` Steals OS Focus & How CDP Focus Emulation Solves It

#### Root Cause in [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js) and [`lib/tools-actions.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-actions.js)
In `v2.22.0`, four codepaths explicitly call `Page.bringToFront` or activate tabs by default:
1. **`ensureForeground(tabId, { activate = true })` in [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js#L152-L180)**:
   - Called by `press_key`, `type` (`paste: true`, `submit: true`, `human: true`, `slowly: true`), and `wait_for({ challengeResolved: true })`.
   - When `document.visibilityState !== "visible"`, it executes `await cdp.send(tabId, "Page.bringToFront", {})`.
2. **`captureScreenshot(args)` in [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js#L704-L710)**:
   - Executes `if (vis !== "visible") await cdp.send(id, "Page.bringToFront", {}, { sessionId })`.
3. **`captureQuickShot(id, args)` in [`lib/tools-actions.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-actions.js#L30-L39)**:
   - Unconditionally executes `await cdp.send(id, "Page.bringToFront", {}, { sessionId })` on every `autoScreenshot` or `screenshotOnError`.
4. **`tabs_open` in [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js#L245-L247)**:
   - Defaults to `active = true` (`chrome.tabs.create({ url: target, active: Boolean(active) })`), which switches the user's visible tab inside Chrome.

In Chromium's C++ implementation (`content/browser/devtools/protocol/page_handler.cc`), `PageHandler::BringToFront()` calls `web_contents_->GetDelegate()->ActivateContents(web_contents_)`, which:
1. Selects that tab as the active tab in the Chrome window (kicking the user off their current tab, e.g., `chat.zalo.me` or documentation).
2. Calls `BrowserWindow::Activate()`, which invokes the OS window manager (`SetForegroundWindow` on Win32, `NSApplication activateIgnoringOtherApps` on macOS) to pull Chrome over the user's IDE or terminal!

#### The Chromium CDP Solution: `Emulation.setFocusEmulationEnabled` + `Page.setWebLifecycleState`
Chromium's DevTools protocol provides two dedicated background-automation primitives specifically designed so headless/background agents can interact with and render background tabs **without touching OS window focus or the active tab strip**:

1. **`Emulation.setFocusEmulationEnabled({ enabled: true })`**:
   - Instructs Blink's `FocusController` on the target page that the page and its active frame have input focus (`document.hasFocus() === true`), firing `focus`/`focusin` events on inputs and allowing `Input.dispatchKeyEvent`, `Input.insertText`, and `Input.dispatchMouseEvent` to process normally even while the tab is in the background or the browser window is minimized/unfocused.
2. **`Page.setWebLifecycleState({ state: "active" })`**:
   - Prevents Chromium's background tab throttler / compositor from freezing rendering frames, ensuring `Page.captureScreenshot` (which sets `fromSurface: true` by default in CDP) and `requestAnimationFrame` work in the background without calling `Page.bringToFront`.
3. **`stealFocus` Config & Per-Call Opt-In (`activate: true` / `stealFocus: true`)**:
   - Default `config.stealFocus = false` and default `activate = false` across `ensureForeground`, `captureScreenshot`, `captureQuickShot`, and `tabs_open`.
   - In `ensureForeground(tabId, { activate = false } = {})`:
     - Always enable `Emulation.setFocusEmulationEnabled({ enabled: true })` and `Page.setWebLifecycleState({ state: "active" })` on the target tab via CDP.
     - Only call `Page.bringToFront` if the caller **explicitly** passes `activate: true` (or `stealFocus: true`) AND `getConfig().stealFocus === true`.
   - In `tabs_activate`: only call `chrome.windows.update(info.windowId, { focused: true })` when `args.focusWindow === true` or `getConfig().stealFocus === true`.

---

### 2.2 Bug `B-19`: Why Duplicate Tabs Accumulate & How Smart Tab Reuse Solves It

#### Root Cause in [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js#L58-L88) and `tabs_open`
1. Every call to `tabs_open({ url })` unconditionally invokes `chrome.tabs.create({ url: target, active: true })`. When an AI agent runs multiple test scripts or retries a workflow, it spawns 5–15 duplicate tabs that the user must manually close.
2. Furthermore, when `tabId` is omitted on `navigate`, `click`, or `snapshot`, `resolveTab()` falls back to `chrome.tabs.query({ active: true, currentWindow: true })`—which targets whatever personal tab the user happens to be looking at (such as `chat.zalo.me`)!

#### Architectural Solution: Per-Client Bound Tab (`clientTabs`) + Smart `tabs_open` Reuse (`reuse: true`)
1. **Per-Client Working Tab Registry (`clientTabs = new Map()`)**:
   - Track `clientId -> tabId` inside `registerTools` (`lib/tools.js`).
   - Whenever a client opens or reuses a tab via `tabs_open`, or explicitly passes `tabId` to `navigate`, bind `clientTabs.set(clientId, tabId)`.
   - When a subsequent tool call from that `clientId` omits `tabId`, `resolveTab(tabId, clientId)` **first checks `clientTabs.get(clientId)`** (verifying the tab is still open via `chrome.tabs.get`). This guarantees the agent stays pinned to its own background automation tab instead of hijacking the user's active tab!
   - If the client has no bound tab yet and `resolveTab` must pick a tab, prefer an already-attached debugger tab (`cdp.sessions.keys()`) before falling back to the active tab.
2. **Smart Tab Reuse in `tabs_open` (`reuse = true`, `active = false` by default)**:
   - Unless the caller explicitly sets `reuse: false` (or `newTab: true`), `tabs_open` searches for an existing reusable tab in priority order:
     1. The caller's bound tab (`clientTabs.get(clientId)`), provided it is not pinned and not a protected personal communication tab unless its origin matches `target`.
     2. Any existing unpinned tab whose normalized URL (`origin + pathname`) matches `target`.
     3. Any existing blank tab (`about:blank`, `chrome://newtab/`, `edge://newtab/`).
     4. Any existing tab currently attached to `cdp.sessions` whose origin matches `target`.
   - When a reusable tab is found:
     - Update its URL via `chrome.tabs.update(existingTab.id, { url: target, active: Boolean(args.active && cfg.stealFocus) })` (keeping it in the background by default!), invalidate stale snapshot refs for that tab, wait for navigation, bind `clientTabs.set(clientId, existingTab.id)`, and return `{ tabId: existingTab.id, reused: true, active: false, ... }`.
   - When no reusable tab exists:
     - Create a single background tab via `chrome.tabs.create({ url: target, active: Boolean(args.active && cfg.stealFocus) })`, bind `clientTabs.set(clientId, t.id)`, and return `{ tabId: t.id, reused: false, active: Boolean(args.active && cfg.stealFocus), ... }`.

---

## 3. Deep-Dive Specifications for Phase I Features (`T106`–`T109`)

### 3.1 Semantic Self-Healing Selector Engine (`T106` — `heal: true`)
Inspired by `Stagehand v3`, `Skyvern`, and `Playwright Healer`:
- When `click`, `type`, `hover`, or `select_option` fails with `E_REF_NOT_FOUND` or `E_STALE_REF` and `args.heal === true` (or `args.selfHeal === true` / `fallbackText` / `fallbackRole` is provided):
  - Run `healSelectorInPage(cdp, tabId, { selector: args.selector, text: args.fallbackText || args.healName, role: args.fallbackRole || args.healRole, sessionId })` in `lib/dom.js`.
  - Tokenize the broken selector (e.g., `#checkout-submit-btn-v1` → `["checkout", "submit", "btn"]`) and score all visible interactive elements across:
    - **Token match on `id`, `name`, `data-testid`, `className`** (`weight: 0.45`)
    - **Text / `aria-label` / `placeholder` / `title` similarity** (`weight: 0.35`)
    - **Tag / ARIA `role` compatibility** (`weight: 0.20`)
  - If the top candidate achieves `confidence >= 0.65`, resolve its `backendNodeId` and bounding box, execute the action seamlessly in the same RPC round-trip, and attach `healed: { from: args.selector || args.ref, to: best.selector, confidence: best.score, reason: best.reason }` to `res.data`.

### 3.2 Deep CAPTCHA Parameter Extractor (`T107a` — `solve_challenge { action: "inspect_params" }`)
- Scans main DOM, open/closed shadow hosts, cross-origin `<iframe>` `src` query parameters (`k`, `sitekey`, `hl`, `action`, `data`, `s`), and global vendor registries (`window.___grecaptcha_cfg`, `window.turnstile`, `window.hcaptcha`).
- Returns structured metadata `{ provider, archetype, sitekey, pageUrl, dataAction, dataCdata, hl, callbackPaths, iframeSrc, iframeBounds, hasResponseField }` so hybrid solver pipelines have every parameter needed for token generation and callback invocation.

### 3.3 Post-Action Delta Diagnostics (`T107b` — `audit { mode: "delta" }`)
- Stores a per-tab baseline snapshot of console error signatures, failed network request IDs, and health score (`LAST_DIAG_STATE = new Map()`).
- Calling `audit { mode: "delta" }` (or passing `watchDiagnostics: true` on `click`/`type`) compares current tab telemetry against the baseline and returns `{ newConsoleErrors, newFailedRequests, scoreBefore, scoreAfter, scoreDelta, regressions, hasRegression }`.

### 3.4 Trace-to-Workflow & Playwright Codegen Exporter (`T108` — `export_workflow` & `export_playwright`)
- Extends `trace` (`lib/tools-trace.js`) with:
  - `action: "export_workflow"`: Converts recorded successful trace entries into a runnable `{ name, version: 1, steps: [...] }` workflow object.
  - `action: "export_playwright"`: Compiles recorded trace entries into a clean `@playwright/test` script (`test('recorded flow', async ({ page }) => { ... })`).
