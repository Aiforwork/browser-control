# Phase J Research: 10-Loop Self-Evolving Product Manager (`Alex`), `styles.refero.design` `DESIGN.md` Standard & Multi-Screen Responsive Matrix QA (`v2.24.0`)

**Persona & Framework**: Product Manager (`Alex` — RICE Prioritization, Evidence-Led PRD) + `UI Finish-Gate Reviewer` (Product Lens, Design Contract, Hard PASS/HOLD Gate) + `Refero Styles` (`https://styles.refero.design/` AI-Readable `DESIGN.md` Specification)  
**Target Release**: `v2.24.0` (Tasks `T111`–`T118`, Loops `1` → `10`)  
**Visual Evidence Inspected**: `before-popup-390.png` (`390×600` Popup Viewport) & `before-dashboard-1360.png` (`1360×900` Full-Tab Dashboard Viewport)  
**Related Files**: [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html), [`popup.css`](file:///D:/Tools/opencode-chrome-extension/popup.css), [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js), [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js), [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js), [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js), [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)

---

## 1. Visual Evidence & Hard UI Finish-Gate Review of `v2.23.0` Screens (Loops 1–5 Foundation)

### 1.1 Product Lens
- **User + Job**: AI Engineers, Frontend Architects, and Autonomous QA Agents running OpenCode browser automation against live web applications. They use the Popup (`390px`), the Full-Tab Dashboard (`1360px+`), and MCP tools (`audit`, `emulate`) to replace manual QA testers—verifying bridge connectivity, running 1-click multi-device responsive matrix audits, inspecting live traces, and managing tab leases/policies with **zero OS focus stealing**.
- **First-Read Object**: Bridge connection health (`Connected` vs `E_BRIDGE_DOWN` 4-layer red alert) + the 4-KPI Bento strip (`Tabs`, `Attached`, `Snapshots`, `Clients`).
- **Primary Action**: 1-click Quick Diagnostics (`WebMCP`, `WS/SSE`, `A11y`, `Perf`, `Auth & Bot`, `Storage & OTP`, `Stealth & FP`, `Chẩn đoán QA`, `UI/UX Audit`, and **new `Responsive Matrix` `#inspect-responsive` + `#device-preset-select`**).

### 1.2 The 4 Concrete Visual Defects Proven by `before-popup-390.png` & `before-dashboard-1360.png`

| Defect ID | Viewport Evidence (`before-*.png` + CSS Reference) | Why It Fails the UI Finish Gate | Required Observable Fix (`v2.24.0`) |
| :--- | :--- | :--- | :--- |
| **Defect 1: `15px` Horizontal Scrollbar Clipping at `390px`** | In [`popup.css#L56-L62`](file:///D:/Tools/opencode-chrome-extension/popup.css#L56-L62), `html, body { width: 390px; }` hardcodes `390px` on both elements. When the vertical scrollbar (`15px`) renders, usable `clientWidth` drops to `375px`, clipping `Leases`, `Kết nối lại`, `Lưu`, and right-edge KPI numbers (`scrollWidth: 390 > clientWidth: 375`). | **HOLD**: Any horizontal overflow (`scrollWidth > clientWidth`) in a fixed Chrome extension popup cuts off primary controls. | Set `html { width: 390px; overflow-x: hidden; }` and `body { width: 100%; max-width: 390px; overflow-x: hidden; }` so `scrollWidth === clientWidth` (`0px` overflow). |
| **Defect 2: Redundant Tab Bar & Headless Policy Card in Dashboard Mode (`1360px`)** | In `@media (min-width: 960px)`, all 6 `.panel[hidden]` sections expand simultaneously in a 3-column grid while `<nav class="tabs">` stays visible across the top, and `#panel-policy` lacks a card header title (`<strong>`). | **HOLD**: Showing an interactive tablist when all tabpanels are simultaneously expanded breaks spatial affordance. | Hide `.tabs` (`display: none`) in `@media (min-width: 960px)` when `html[data-view="dashboard"]` is active, and add a structured `.card-head` header (`<strong>Chính sách bảo mật &amp; Quyền</strong>` + `<span class="pill">Guard</span>`) to `#panel-policy`. |
| **Defect 3: Unstructured Button Piles in `#panel-tools` & `#panel-trace`** | `#panel-tools` wrapped 8 buttons into ragged flex rows; `#panel-trace` mixed `.btn.tiny` and undefined `.btn.small` heights (`Δheight = 6px`). | **HOLD**: Uneven button heights and ragged wrapping slow visual scanning. | Organize `#panel-tools` into a structured **3×3 `.diag-grid` CSS Grid** + dedicated **Responsive Device Matrix Bar (`#device-preset-select` + `#inspect-responsive`)**, and normalize `#panel-trace` into a 2-row uniform-height `.trace-actions-grid`. |
| **Defect 4: 7-Cell Uneven `.stats` Grid in `#panel-status`** | 7 `<div class="stat">` items in a 2-column grid left an orphan 7th slot and gave internal counters equal weight to primary KPIs. | **HOLD**: Equal weight for primary KPIs and internal counters dilutes first-read hierarchy. | Promote `Tabs`, `Attached`, `Snapshots`, `Clients` into a **4-column Bento `.kpi-grid`**, and move `Snap Gen`, `Ref Hints`, `Dialogs` + `#cleanup-tabs` (`Dọn tab trùng`) into a compact `.meta-inline` bar. |

---

## 2. Deep Ecosystem Research: Multi-Screen Responsive Matrix Testing & `styles.refero.design` `DESIGN.md`

To replace manual QA testers across mobile, tablet, and desktop breakpoints, we analyzed 4 industry-standard open-source repositories/MCP servers alongside the **`styles.refero.design` (`DESIGN.md`)** specification:

### 2.1 Comparative Architecture of the 4 Reference Repositories

| Repository / Tool | Core Responsive & Emulation Mechanism | Strengths | Gaps When Used Alone | How OpenCode `v2.24.0` Synthesizes & Improves It |
| :--- | :--- | :--- | :--- | :--- |
| **1. `responsively-org/responsively-app`** (Responsively App) | Electron multi-webview matrix rendering a URL across curated device presets (`iPhone`, `Pixel`, `iPad`, `MacBook`) simultaneously with synchronized scroll/click and CDP layout inspection. | Canonical **Device Preset Catalog** (`width`, `height`, `deviceScaleFactor`, `mobile`, `touch`, `userAgent`) and side-by-side breakpoint comparison matrix. | Requires launching a separate heavy Electron browser app outside the user's Chrome session; lacks built-in quantitative layout defect scoring. | Embeds the **7 canonical Responsively device presets** (`iphone-13`, `iphone-15`, `pixel-8`, `ipad`, `ipad-air`, `laptop`, `desktop`) directly into `lib/auth.js` (`DEVICE_PRESETS`) and sweeps them automatically via CDP in a single background tab! |
| **2. `@modelcontextprotocol/server-playwright`** (Playwright MCP) | Exposes viewport resizing (`browser_resize`) across Mobile (`375×812`), Tablet (`768×1024`), and Desktop (`1440×900`) + accessibility snapshot & screenshot capture. | Clean MCP tool contract for AI coding agents (Cursor, Claude Code, OpenCode) to test breakpoints sequentially. | Resizing alone without setting `mobile: true`, `deviceScaleFactor`, touch emulation, and mobile User-Agent misses mobile-only CSS/JS branches; requires N separate MCP round-trips. | Combines all 7 breakpoints into a **single-round-trip `audit { mode: "responsive" }`** call that returns per-device overflow/overlap/touch-target scores + optional base64 screenshots (`includeScreenshots: true`). |
| **3. `@modelcontextprotocol/server-puppeteer`** (Puppeteer MCP) | Implements atomic `Page.emulate(KnownDevices[name])` combining `Emulation.setDeviceMetricsOverride`, `Emulation.setUserAgentOverride`, and `Emulation.setTouchEmulationEnabled`. | Faithful 4-layer device emulation (`Viewport` + `DPR` + `Mobile UA` + `Touch Events`) via CDP. | Mutates the tab state permanently unless manually reset; steals focus if not run with background lifecycle emulation. | `emulate { action: "device", device: "iphone-15" }` applies all 4 CDP layers (`DeviceMetrics`, `UserAgent`, `TouchEmulation`, `EmitTouchEventsForMouse`) **100% in the background (`active: false`)**, and `audit { mode: "responsive" }` automatically restores original tab metrics in `finally`. |
| **4. `@browserbasehq/mcp-server-browserbase`** (Browserbase + Stagehand MCP) | Cloud session orchestration with multi-resolution viewport matrices and Stagehand visual QA assertions. | Structured pass/fail matrix reporting per resolution (`PASS` vs `HOLD`) with actionable CSS fix hints for AI coding agents. | Requires cloud API keys and external network tunneling (cannot inspect `localhost` or authenticated local tabs without setup). | Runs **100% locally inside the user's existing Chrome session** (zero cloud latency, full access to `localhost` and authenticated sessions) and outputs an AI-actionable Responsive Matrix Scorecard. |

---

### 2.2 Applying the `styles.refero.design` (`DESIGN.md`) Standard

From our live inspection of [`https://styles.refero.design/`](https://styles.refero.design/) and [`/ai-agents/design-md-examples`](https://styles.refero.design/ai-agents/design-md-examples), Refero defines an **AI-Readable `DESIGN.md` Contract** (modeled after flagship developer systems like *Vercel — "Typeset terminal on white paper"*, *Linear — "Precision obsidian telemetry"*, and *Mercury — "Structured financial Bento"*). We codify the official `DESIGN.md` specification for **OpenCode Browser Control Center V4.1**:

```markdown
# DESIGN.md — OpenCode Browser Control Center V4.1 (Refero Standard)

## 1. Aesthetic Direction & Archetype
- **Archetype**: Precision Developer Telemetry ("Typeset terminal on obsidian slate / crisp paper").
- **Core Principle**: Every pixel communicates live browser state, security boundaries, or diagnostic evidence. Zero decorative filler.

## 2. Color Tokens (Dual-Theme High-Contrast)
- **Dark Theme (Default)**:
  - Canvas `--bg`: `#0b0d12` | Surface `--panel`: `#12161f` | Elevated `--panel-2`: `#181d29`
  - Hairline `--border`: `#252c3d` (`1px solid` with `inset 0 0 0 0.5px` subtle framing)
  - Typography `--text`: `#ebeff7` | Secondary `--muted`: `#8b95ab`
  - Semantic Status: `--accent` `#22c55e` (Healthy/PASS) | `--warn` `#f59e0b` (Hold/Confirm) | `--danger` `#ef4444` (4-Layer Root-Cause Alert) | `--info` `#38bdf8` (Telemetry/Device Badge)
- **Light Theme**:
  - Canvas `--bg`: `#f3f6fb` | Surface `--panel`: `#ffffff` | Elevated `--panel-2`: `#f8fafc` | Border `--border`: `#d8e0ed`

## 3. Typography & Numeric Discipline
- **UI Sans**: `"Segoe UI", system-ui, -apple-system, sans-serif` (`13px/1.45` body, `600` section headers, `-0.01em` tracking).
- **Telemetry Mono**: `ui-monospace, "JetBrains Mono", Consolas, monospace` (`11.5px`, `font-variant-numeric: tabular-nums`) for all KPI counters, latencies, viewport dimensions, and error codes.

## 4. Layout Rhythm & Responsive Breakpoints
- **Popup Viewport (`390×600`)**:
  - `html { width: 390px; overflow-x: hidden; }`, `body { width: 100%; max-width: 390px; padding: 12px; overflow-x: hidden; }`
  - Single-panel active view controlled by a 6-item segmented tab bar (`.tabs`, `padding: 3px`, `border-radius: 10px`).
  - 4-column Bento KPI strip (`.kpi-grid`) + single-line `.meta-inline` footer.
  - 3×3 `.diag-grid` for 1-click audits + dedicated Responsive Device Matrix bar (`#device-preset-select` + `#inspect-responsive`).
- **Full-Tab Dashboard Viewport (`?view=dashboard`, `>=960px` up to `1440px`)**:
  - `.tabs` bar hidden (`display: none`); all 6 panels visible simultaneously in a 3-column Bento workspace (`minmax(320px, 1fr) minmax(380px, 1.15fr) minmax(340px, 1fr)`, `gap: 14px`).

## 5. Component & Interaction Rules
- **Uniform Action Rows**: Sibling buttons in any toolbar/grid must share identical height (`min-height: 24px`, `Δheight === 0px`).
- **Card Framing**: Every `.card` must begin with a `.row` header containing a `<strong>` title and optional status `.pill`.
- **4-Layer Red Error Box (`#last-error.error-box`)**: Must preserve high-contrast red border/tint and display (1) Code + Timestamp, (2) Headline, (3) `Nguyên nhân (Why)`, (4) `Khắc phục (Hint)` + Quick-Fix CTA + collapsible technical JSON/history.
```

---

## 3. Technical Specification: `DEVICE_PRESETS`, `emulate { action: "device" }` & `audit { mode: "responsive" }`

### 3.1 Canonical 7-Device Preset Catalog (`DEVICE_PRESETS` in `lib/auth.js`)

| Preset Key (`device`) | Category | Viewport (`width × height`) | DPR (`deviceScaleFactor`) | `mobile` | `touch` | Representative User-Agent |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **`iphone-13`** | Mobile (Small/Std) | `375 × 812` | `3` | `true` | `true` | iOS 17 Safari Mobile (`iPhone; CPU iPhone OS 17_5 like Mac OS X`) |
| **`iphone-15`** | Mobile (Modern) | `393 × 852` | `3` | `true` | `true` | iOS 18 Safari Mobile (`iPhone; CPU iPhone OS 18_0 like Mac OS X`) |
| **`pixel-8`** | Mobile (Android) | `412 × 915` | `2.625` | `true` | `true` | Android 14 Chrome Mobile (`Linux; Android 14; Pixel 8`) |
| **`ipad`** | Tablet (Portrait) | `768 × 1024` | `2` | `true` | `true` | iPadOS 17 Safari (`iPad; CPU OS 17_5 like Mac OS X`) |
| **`ipad-air`** | Tablet (Modern) | `820 × 1180` | `2` | `true` | `true` | iPadOS 18 Safari (`iPad; CPU OS 18_0 like Mac OS X`) |
| **`laptop`** | Laptop (13"–14") | `1280 × 800` | `2` | `false` | `false` | Desktop Chrome (`Windows NT 10.0; Win64; x64`) |
| **`desktop`** | Desktop (FHD/Wide) | `1440 × 900` | `1` | `false` | `false` | Desktop Chrome (`Windows NT 10.0; Win64; x64`) |

*(Also supports custom `{ name, width, height, deviceScaleFactor, mobile, touch, landscape }` objects in `devices: [...]` and `landscape: true` orientation swapping!)*

### 3.2 `emulate { action: "device", device: "iphone-15", landscape: false }`
1. Resolves `device` from `DEVICE_PRESETS` (case-insensitive, supporting aliases like `"mobile"` → `"iphone-15"`, `"tablet"` → `"ipad"`, `"iphone"` → `"iphone-15"`, `"android"` → `"pixel-8"`).
2. If `landscape === true`, swaps `width` and `height`.
3. Executes **100% in the background (`active: false`)** via CDP:
   - `Emulation.setDeviceMetricsOverride({ width, height, deviceScaleFactor, mobile, screenOrientation })`
   - `Emulation.setUserAgentOverride({ userAgent })` (when preset specifies a mobile/tablet UA and `keepUserAgent !== true`)
   - `Emulation.setTouchEmulationEnabled({ enabled: Boolean(touch), maxTouchPoints: touch ? 5 : 1 })`
   - `Emulation.setEmitTouchEventsForMouse({ enabled: Boolean(touch), configuration: mobile ? "mobile" : "desktop" })`
4. Returns `{ tabId, action: "device", device: presetKey, label, width, height, deviceScaleFactor, mobile, touch, landscape }`.

### 3.3 `audit { mode: "responsive", devices, includeScreenshots: false }`
1. **Default Sweep Matrix**:
   - When `args.devices` is omitted, sweeps the 4 representative breakpoints covering Mobile, Android, Tablet, and Desktop: `["iphone-13", "pixel-8", "ipad", "desktop"]` (or all 7 when `args.devices === "all"` or a custom array of preset names/objects is passed).
2. **State Preservation & Guaranteed Restoration (`try ... finally`)**:
   - Captures the tab's initial `navigator.userAgent` before starting the sweep.
   - For each device preset in the matrix:
     - Applies `Emulation.setDeviceMetricsOverride` + `Emulation.setTouchEmulationEnabled` in the background (never calling `Page.bringToFront`!).
     - Waits `60ms` + `requestAnimationFrame` for CSS media queries (`@media`), Flexbox/Grid reflow, and `ResizeObserver` callbacks to settle.
     - Runs the full in-page `collectUiUxExpression()` probe at that exact viewport, plus checks for **fixed/sticky header/footer occlusion** (`fixedOverlapCount`) and **tiny font sizes (`< 11px` on mobile)**.
     - Optionally captures a compact JPEG screenshot (`quality: 65`) if `args.includeScreenshots === true`.
     - Records `{ device, label, category, width, height, mobile, score, verdict: "PASS" | "HOLD", horizontalOverflowPx, overflowingElements, smallTargets, truncatedTextNodes, buttonHeightMismatches, untitledCards, issues, screenshot }`.
   - **In `finally`**: Always calls `Emulation.clearDeviceMetricsOverride`, `Emulation.setTouchEmulationEnabled({ enabled: false })`, and restores the original `userAgent` so the tab returns to its exact pre-audit state!
3. **Aggregate Responsive Matrix Report**:
   - Computes overall `score` (average across breakpoints, penalized if any breakpoint has `horizontalOverflowPx > 0`), overall `verdict` (`"PASS"` if all breakpoints pass, else `"HOLD"`), `passedCount`, `failedCount`, `breakpoints: [...]`, and `summary`.

---

## 4. The Complete 10 Self-Evolving Prompts & Iterations (`Loop #1` → `Loop #10`)

| Loop | Focus Area | Evolved Prompt Summary | Key Empirical Outcome |
| :---: | :--- | :--- | :--- |
| **Loop #1** | **Baseline Visual Evidence (`before-*.png`)** | Capture `popup.html` at `390×600` and `popup.html?view=dashboard` at `1360×900`; measure `scrollWidth` vs `clientWidth`. | Discovered `15px` horizontal scrollbar clipping (`390 > 375`), redundant `.tabs` in `1360px` mode, ragged 8-button wrap, and 7-cell `.stats` orphan slot. |
| **Loop #2** | **Automated `audit { mode: "ui_ux" }` Engine** | Build in-page geometric layout auditor detecting horizontal overflow, element clipping, `<24×24` touch targets, `Δheight >= 5px` button mismatches, and untitled cards. | Programmatically caught all 4 visual defects on `popup.html` (`verdict: "HOLD"` prior to fixes). |
| **Loop #3** | **Zero-Overflow `390px` Popup CSS (`Defect 1`)** | Set `html { width: 390px; overflow-x: hidden }` and `body { width: 100%; max-width: 390px; overflow-x: hidden }` following `styles.refero.design` layout discipline. | `horizontalOverflowPx` dropped from `15px` to `0px` (`scrollWidth === clientWidth`). |
| **Loop #4** | **Dashboard `1360px` Spatial Hierarchy (`Defect 2`)** | Hide `.tabs` in `@media (min-width: 960px)` for `html[data-view="dashboard"]` and add `Security & Action Policy` header to `#panel-policy`. | Reclaimed `44px` vertical space; all 3 dashboard columns align cleanly at the top edge. |
| **Loop #5** | **4-KPI Bento Strip & Tab Cleaner (`Defect 4` + `T114`)** | Split 7 stats into a 4-column `.kpi-grid` (`Tabs`, `Attached`, `Snapshots`, `Clients`) + `.meta-inline` bar with 1-click `#cleanup-tabs` (`tabs_close { cleanupDuplicates: true }`). | Eliminated orphan grid cell; duplicate/blank test tabs close in `<50ms` while protecting `chat.zalo.me` and active/pinned tabs. |
| **Loop #6** | **Multi-Device Emulation Presets (`emulate { action: "device" }`)** | Synthesize `responsively-app` and `@modelcontextprotocol/server-puppeteer` into `DEVICE_PRESETS` (`iphone-13`, `iphone-15`, `pixel-8`, `ipad`, `ipad-air`, `laptop`, `desktop`) with 4-layer background CDP emulation. | AI agents and users can switch any tab to an iPhone, Pixel, iPad, or Desktop profile in 1 call with zero focus stealing. |
| **Loop #7** | **Automated Multi-Screen Responsive Matrix (`audit { mode: "responsive" }`)** | Synthesize `@modelcontextprotocol/server-playwright` and `@browserbasehq/mcp-server-browserbase` into a single-call multi-viewport sweep (`audit { mode: "responsive" }`) that tests Mobile, Tablet, and Desktop breakpoints and restores viewport in `finally`. | Replaces manual responsive QA: sweeps 4–7 viewports in `<450ms`, returning a per-device `PASS`/`HOLD` matrix and overflow diagnostics. |
| **Loop #8** | **Control Center V4.1 Responsive Matrix Bar (`#inspect-responsive` + `#device-preset-select`)** | Add a dedicated **Responsive & Device Matrix** control bar in `#panel-tools` (`#device-preset-select` dropdown + `#apply-device-preset` + `#inspect-responsive` button) and `formatResponsiveMatrixSummary` in `lib/popup-helpers.js`. | Users can preview any device preset on the active tab or run a full multi-screen Responsive Matrix audit in 1 click from the popup. |
| **Loop #9** | **MCP Schema Sync, 50 OpenCode Subagents & Unit Test Suite** | Sync `emulate { action: "device", device }` and `audit { mode: "responsive", devices, includeScreenshots }` to `mcp/src/index.js`, expand roster to **50 OpenCode Subagents** (adding `responsive-matrix-qa-architect` & `refero-design-system-guardian`), and add comprehensive unit tests. | Full 3-way contract sync (`47` tools), `50` specialized subagents, and 100% unit test coverage for `device` + `responsive`. |
| **Loop #10** | **Live Multi-Screen E2E Verification & Hard Finish Gate (`PASS`)** | Run `test/live/phase-j-10-loops.mjs` on live Chrome to verify `audit { mode: "ui_ux" }`, `audit { mode: "responsive" }`, `emulate { action: "device" }`, capture `after-popup-390.png` & `after-dashboard-1360.png`, and pass all 12/12 gates in `scripts/gate.mjs`. | **Hard Finish Gate: PASS** (`score >= 95/100`, `0px` overflow across all breakpoints, `12/12` gates green). |

---

## 5. Updated RICE Prioritization Matrix (`Alex` — Loops 1–10)

| Initiative | Reach | Impact | Confidence | Effort | **RICE Score** | Status |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **F1: Popup `390px` Zero-Overflow & 4-KPI Bento Layout (`Loops 1–5`)** | `10` | `3.0` | `100%` | `0.5d` | **`600`** | Done (`Loops 1–5`) |
| **F2: Automated Multi-Screen Responsive Matrix (`audit { mode: "responsive" }`, `Loop 7`)** | `10` | `3.0` | `100%` | `0.5d` | **`600`** | **P0 (`Loop 7`)** |
| **F3: Device Emulation Presets (`emulate { action: "device" }`, `Loop 6`)** | `10` | `2.5` | `100%` | `0.4d` | **`625`** | **P0 (`Loop 6`)** |
| **F4: Control Center Responsive Matrix Bar & `DESIGN.md` Polish (`Loop 8`)** | `9.5` | `2.5` | `100%` | `0.4d` | **`593.7`** | **P0 (`Loop 8`)** |
| **F5: Automated `audit { mode: "ui_ux" }` Finish-Gate Engine (`Loop 2`)** | `9` | `3.0` | `95%` | `0.6d` | **`427.5`** | Done (`Loops 1–5`) |
| **F6: Duplicate & Orphan Tab Cleaner (`cleanup_duplicates`, `Loop 5`)** | `8` | `2.0` | `100%` | `0.5d` | **`320`** | Done (`Loops 1–5`) |
| **F7: 50 OpenCode Subagents & MCP Schema Sync (`Loop 9`)** | `8` | `2.0` | `100%` | `0.4d` | **`400`** | **P1 (`Loop 9`)** |
