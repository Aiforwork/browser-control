# OpenCode Browser Control — UI/UX Control Center V3 Specification (T61+)

**Status**: Architecture & Implementation Specification (Ready for Engineering)  
**Date**: 2026-10-25  
**Target Directory**: `D:\Tools\opencode-chrome-extension`  
**Related Modules**: `popup.html`, `popup.css`, `popup.js`, `lib/popup-helpers.js`, `background.js`, `lib/trace.js`, `lib/webmcp.js`, `lib/network-events.js`, `lib/visual-store.js`, `lib/capabilities.js`

---

## 1. Executive Summary & Industry Research Synthesis (2025–2026)

Modern AI browser automation and observability interfaces have converged around five reference architectures in 2025–2026:

1. **Playwright Trace Viewer & Chrome DevTools Recorder**:
   - **Chronological Action Timeline**: Compact, scannable rows displaying sequence number (`#seq`), action/tool name, target tab/frame badge (`#tabId`, `f1`), execution latency (`ms` pill with P95 warning colors), and deterministic status (`OK`, `ERR`, `RETRY`).
   - **Step Inspector & Dry-Run Replay**: Selecting or filtering trace steps surfaces redacted arguments, error codes (`E_STALE_REF`, `E_CONFIRM_REQUIRED`), self-healing hints, and one-click **Dry-Run Replay** verification before executing state-changing steps.
2. **Chrome DevTools WebMCP Application Panel (Chrome 145+ `navigator.modelContext` / `document.modelContext`)**:
   - **Imperative & Declarative Tool Discovery**: Real-time inspection of page-exposed WebMCP tools (`getTools()`), displaying tool names, origin, bounded JSON Schema property summaries, and safety annotations (`readOnlyHint`, `destructiveHint`, `consequentialHint`) alongside rejected/invalid tool diagnostics.
3. **Browser-Use & Stagehand (Browserbase) Observability Dashboards**:
   - **Dual-Mode Workspace**: A high-density **Popup Control Center** (`390px` compact width) for quick local intervention, paired with a **Pop-out / Full-Tab Side-by-Side Dashboard** (`popup.html?view=dashboard`) featuring a multi-column responsive layout (Column 1: Status, Policy & Leases; Column 2: Live Trace & Replay Studio; Column 3: Tools, WebMCP & Network/WS/SSE Inspector + Visual Baselines).
   - **Self-Healing & Ref-Hint Cache Telemetry**: Visualizing the health of the per-client `SnapshotStore` (`entries`, `generation`, `hints` count, and `AxTreeCache` hit/miss metrics) so developers understand when an agent can self-heal stale refs vs. when a fresh snapshot is required.
4. **High-Craft Developer UI & Theme System (Linear / Vercel / Chrome DevTools Aesthetic)**:
   - **Dual Theme Tokens**: Deep carbon-slate dark mode (`#0b0d12` / `#12161f`) by default for low-glare debugging, plus a crisp high-contrast daylight theme (`#f8fafc` / `#ffffff`) for bright environments and documentation screenshots, toggled via a persistent header switch (`dark` / `light` / `system`) stored in `chrome.storage.local`.

---

## 2. Hard Constraints & Backward-Compatibility Contract

To guarantee **zero regressions** across all existing unit and integration tests (`test/unit/popup.test.mjs`, `test/integration/popup-control.test.mjs`, and `scripts/gate.mjs`), V3 MUST strictly obey the following invariants:

### 2.1 MV3 Content Security Policy (CSP) & Zero-Build Architecture
- **Single External Module Script**: `popup.html` MUST contain **only one** `<script>` tag: `<script src="popup.js" type="module"></script>` with an empty body (`test/unit/popup.test.mjs` line 65).
- **No Inline Handlers or Styles**: Zero `on[a-z]+=` attributes (`onclick`, `onchange`, etc.), zero `javascript:` URLs, and zero `<style>` tags in `popup.html` (`test/unit/popup.test.mjs` lines 74–80). All dynamic styling (such as quota progress bar widths) MUST use CSS custom properties or discrete state classes, or `<progress value="..." max="...">` elements—never inline `style="..."` if avoidable, and never `<style>` blocks.
- **CSS Width Invariant**: `popup.css` MUST retain the literal declaration `width: 390px;` on `html, body` so `assert.match(popupCss, /width:\s*390px/)` (`test/unit/popup.test.mjs` line 95) always passes. Responsive expansion for Dashboard Mode (`?view=dashboard`) is applied via `html[data-view="dashboard"], html[data-view="dashboard"] body { width: 100%; max-width: 1440px; min-height: 100vh; }`.
- **DOM ID Integrity Check**: `test/unit/popup.test.mjs` (lines 82–87) extracts every `$("id")` call in `popup.js` via regex `/\$\(\s*"([A-Za-z0-9_-]+)"\s*\)/g` and asserts that `id="..."` exists in `popup.html`. Therefore:
  1. Every `$("literal-id")` in `popup.js` MUST have a matching static element in `popup.html`.
  2. Dynamic lookups (`$(`tab-${name}`)`) continue to use template literals.

### 2.2 Complete Inventory of Existing Tested DOM IDs (Must Be Preserved)

Every ID below is currently referenced by `popup.js` and verified by `test/unit/popup.test.mjs`. **None of these IDs may be removed or renamed**:

| Group | Preserved DOM IDs | Role / Contract |
|---|---|---|
| **Header & Footer** | `version`, `dot`, `proto`, `docs` | Extension version (`v…`), bridge connection dot (`dot on\|warn\|off`), protocol version, docs link |
| **Tablist (`role="tablist"`)** | `tab-status`, `tab-policy`, `tab-trace`, `tab-baselines`, `tab-leases` | `role="tab"`, `aria-controls="panel-*"`, roving `tabindex` (`0` active, `-1` inactive), keyboard nav (`ArrowRight`, `ArrowLeft`, `Home`, `End`) |
| **Tabpanels (`role="tabpanel"`)** | `panel-status`, `panel-policy`, `panel-trace`, `panel-baselines`, `panel-leases` | `role="tabpanel"`, `aria-labelledby="tab-*"`. Only `panel-status` starts without `hidden`; all other panels MUST start with `hidden` attribute in `popup.html` |
| **Status Panel (`panel-status`)** | `state`, `reconnect`, `bridge`, `meta-tabs`, `meta-attached`, `meta-snap`, `meta-clients`, `status-msg`, `last-error`, `last-error-code`, `last-error-at`, `last-error-message`, `last-error-hint`, `label`, `save-label`, `instance`, `copy-id`, `label-msg`, `advanced`, `url`, `token`, `toggle-token`, `autodismiss`, `rawcdp`, `autodownload`, `trace`, `save-config`, `reload`, `config-msg`, `selftest-card`, `selftest`, `test-out` | Bridge state, live metrics, last error alert box, browser label + instanceId, collapsible config & self-test runner |
| **Policy Panel (`panel-policy`)** | `policy-origins`, `policy-denied`, `policy-confirm`, `save-policy`, `policy-msg` | Origin allowlist, denied globs, requireConfirm globs, fail-closed warning |
| **Trace Panel (`panel-trace`)** | `trace-state`, `trace-count`, `trace-dropped`, `trace-clients`, `trace-range`, `trace-export`, `trace-clear`, `trace-msg` | Trace summary pills, stats, time range, JSON export, clear |
| **Baselines Panel (`panel-baselines`)** | `baseline-count`, `baseline-summary`, `baseline-table`, `baseline-rows`, `baseline-clear`, `baseline-msg` | Visual baseline count pill, summary text, table (`#tabId`, name, size), clear all |
| **Leases Panel (`panel-leases`)** | `lease-count`, `lease-table`, `lease-rows`, `lease-empty`, `lease-msg` | Active tab leases count, table with `button[data-tab-id]` release buttons, empty state |

> [!IMPORTANT]
> Adding a 6th tab (`id="tab-tools"` controlling `id="panel-tools"` with `aria-selected="false"` and `hidden`) is **100% compatible** with `test/unit/popup.test.mjs` because the unit test iterates over `["status", "policy", "trace", "baselines", "leases"]` and checks that `aria-selected="true"` appears only once (on `tab-status`).

---

## 3. V3 Architecture & Feature Specifications

### 3.1 Dual-Mode Layout: Compact Popup (`390px`) & Pop-Out Dashboard (`?view=dashboard`)

```mermaid
flowchart LR
  subgraph Popup["Compact Popup (390px)"]
    H1["Header: Logo + Title + Theme Toggle + Pop-out Button + Status Dot"]
    T1["ARIA Tabbar: Status | Policy | Trace | Tools | Baselines | Leases"]
    P1["Single Active Panel (Tabbed View)"]
    H1 --> T1 --> P1
  end

  subgraph Dashboard["Full-Tab Dashboard (popup.html?view=dashboard)"]
    H2["Wide Header: Live Pulse + Quick Metrics + Theme Toggle + Active Tab Selector"]
    C1["Col 1 (360px): Status, Session Health, Leases & Policy"]
    C2["Col 2 (1fr): Trace & Replay Studio + Dry-Run Inspector"]
    C3["Col 3 (420px): Tools & WebMCP Explorer + Network/WS/SSE + Visual Baselines"]
    H2 --> C1 & C2 & C3
  end

  H1 -- "Click #open-dashboard" --> Dashboard
```

#### Header Controls & View Detection
- **New Header DOM Elements**:
  - `id="theme-toggle"` (`<button type="button" class="btn icon-btn ghost" aria-label="Đổi giao diện Sáng / Tối / Hệ thống">`): Cycles through `dark` → `light` → `system`, persisting `{ opencodeUiTheme: mode }` in `chrome.storage.local` and setting `document.documentElement.dataset.theme = resolvedMode`.
  - `id="open-dashboard"` (`<button type="button" class="btn icon-btn ghost" aria-label="Mở bảng điều khiển toàn màn hình">`): Calls `chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?view=dashboard") })` (and closes the compact popup). Hidden when already in `?view=dashboard`.
- **Dashboard Mode Detection (`popup.js`)**:
  - On boot, inspect `new URLSearchParams(location.search).get("view") === "dashboard"`.
  - When active:
    - Set `document.documentElement.dataset.view = "dashboard"`.
    - Unhide all `<section class="panel">` elements simultaneously in a CSS Grid multi-column workspace (`grid-template-columns: 360px minmax(420px, 1fr) 400px; gap: 14px; align-items: start;`) while keeping the top tabbar functional as a smooth-scroll / focus jumper (or single-panel filter when the viewport is narrower than `960px`).
    - Increase auto-refresh cadence from `2000ms` to `1500ms` and automatically load Trace entries, Baselines, Leases, and Capabilities on initial render.

---

### 3.2 Design System & High-Craft Developer Tokens (`popup.css`)

#### Color & Typography Tokens
```css
:root,
:root[data-theme="dark"] {
  --bg: #0b0d12;
  --panel: #12161f;
  --panel-2: #181d29;
  --panel-hover: #1e2534;
  --border: #252c3d;
  --border-subtle: rgba(37, 44, 61, 0.65);
  --text: #ebeff7;
  --muted: #8b95ab;
  --accent: #22c55e;
  --accent-2: #4ade80;
  --accent-bg: rgba(34, 197, 94, 0.12);
  --info: #38bdf8;
  --info-bg: rgba(56, 189, 248, 0.12);
  --purple: #a855f7;
  --purple-bg: rgba(168, 85, 247, 0.14);
  --danger: #ef4444;
  --danger-2: #fca5a5;
  --danger-bg: rgba(239, 68, 68, 0.12);
  --warn: #f59e0b;
  --warn-bg: rgba(245, 158, 11, 0.14);
  --code-bg: #080a0e;
  --radius: 10px;
  --radius-sm: 7px;
  --shadow-sm: 0 2px 8px rgba(0, 0, 0, 0.28);
}

:root[data-theme="light"] {
  --bg: #f3f6fb;
  --panel: #ffffff;
  --panel-2: #f8fafc;
  --panel-hover: #eef2f8;
  --border: #d8e0ed;
  --border-subtle: #e5ebf5;
  --text: #0f172a;
  --muted: #475569;
  --accent: #15803d;
  --accent-2: #166534;
  --accent-bg: rgba(21, 128, 61, 0.08);
  --info: #0369a1;
  --info-bg: rgba(3, 105, 161, 0.08);
  --purple: #6b21a8;
  --purple-bg: rgba(107, 33, 168, 0.08);
  --danger: #b91c1c;
  --danger-2: #991b1b;
  --danger-bg: rgba(185, 28, 28, 0.08);
  --warn: #9a3412;
  --warn-bg: rgba(154, 52, 18, 0.08);
  --code-bg: #f1f5f9;
  --shadow-sm: 0 1px 4px rgba(15, 23, 42, 0.06);
}
```

#### Micro-Interactions & Visual Polish
- **Live Bridge Pulse**: `.dot.on` renders a subtle radial pulse animation (`@keyframes oc-pulse`) indicating active WebSocket heartbeat health (`20s` interval).
- **Risk & Status Badges**:
  - `.badge.read` — Cyan/Info (`--info`, `--info-bg`)
  - `.badge.write` — Amber/Warn (`--warn`, `--warn-bg`)
  - `.badge.destructive` — Crimson/Danger (`--danger-2`, `--danger-bg`)
  - `.badge.confirm` — Electric Purple (`--purple`, `--purple-bg`)
- **Latency Badges**:
  - `< 250ms`: neutral monospace `.lat.fast`
  - `250ms – 1500ms`: amber `.lat.medium`
  - `> 1500ms`: coral `.lat.slow`

---

### 3.3 Upgraded Status Panel: Session & Ref-Hint Cache Telemetry (`panel-status`)

In addition to all existing Status controls, V3 surfaces the rich runtime diagnostics already returned in `statusPayload()` (`background.js` lines 161–183):

1. **Snapshot & Self-Heal Cache Bar**:
   - Displays `status.snapshots.generation` (`Gen #N`), `status.snapshots.hints` (`Hints: N` — cached `role`/`name` pairs used by `healTarget` when a ref goes stale), and `status.snapshots.cache` (`AX Cache: hits/misses`).
   - New DOM IDs:
     - `id="meta-gen"` (`<dd>`): Snapshot generation counter (`#0`, `#12`).
     - `id="meta-hints"` (`<dd>`): Cached self-heal ref hints count (`0`..`2000`).
     - `id="meta-dialogs"` (`<dd>`): Open JS dialogs count or tab IDs (`status.dialogs`).
2. **One-Click Release / Emergency Stop**:
   - `id="release-all"` (`<button type="button" class="btn danger tiny">`): Invokes `oc:release-all` (or `TOOLS.get("release")`) after confirmation to detach all active `chrome.debugger` sessions, clear snapshot stores, and release leases when an agent is stuck.

---

### 3.4 Upgraded Trace & Replay Studio (`panel-trace`)

Currently, `panel-trace` only shows 3 numbers (`trace-count`, `trace-dropped`, `trace-clients`) and two buttons (`trace-export`, `trace-clear`). V3 upgrades `panel-trace` into an interactive **Trace & Replay Studio**:

#### UI Components & New DOM IDs in `panel-trace`
1. **Filter & Search Bar**:
   - `id="trace-search"` (`<input type="search" placeholder="Lọc theo tool, client, mã lỗi (vd: click, E_STALE_REF)…">`): Instant client-side filter over the loaded trace entries.
   - `id="trace-filter-status"` (`<select aria-label="Lọc theo trạng thái">`):
     - `all` ("Tất cả trạng thái")
     - `ok` ("Thành công (OK)")
     - `error` ("Lỗi (ERR)")
     - `retried` ("Có retry / self-heal")
   - `id="trace-refresh"` (`<button type="button" class="btn tiny ghost" aria-label="Làm mới danh sách trace">`): Triggers `loadTraceEntries()`.
2. **Interactive Recent Trace Timeline Table / List**:
   - `id="trace-table"` (`<table class="table trace-list" hidden>`) with `tbody id="trace-rows"`.
   - `id="trace-empty"` (`<div class="muted">Chưa có lệnh tool nào được ghi.</div>`).
   - Columns:
     1. **Seq (`#seq`)**: Monospace `#14`
     2. **Tool & Target**: Tool name (`click`, `snapshot`, `webmcp_call`) + `#tabId` badge + retry pill (`↻1`) if `entry.attempts > 1`
     3. **Status / Error**: `.pill.on` (`OK`) or `.pill.bad` (`E_STALE_REF` / `ERR`)
     4. **Latency**: `entry.ms` formatted as `42ms` with latency tier class
   - Clicking a row in `trace-rows` populates a compact **Step Detail Drawer** (`id="trace-detail"` `<pre class="out" hidden>`) showing the redacted `args`, `result`, `clientId`, `generation`, and `hint`.
3. **One-Click Dry-Run Replay & OTel Export**:
   - `id="trace-dryrun"` (`<button type="button" class="btn primary">Dry-run Replay</button>`): Sends `{ type: "oc:trace-replay-dryrun", limit: 20 }` (which calls `trace.plan({ all: true, limit: 20 })`) and renders the step-by-step replayability plan (`executable`, `blocked`, `destructive`, `needsInput`, and per-step notes) into `id="trace-replay-out"` (`<pre class="out" hidden>`).
   - `id="trace-otel"` (`<button type="button" class="btn ghost">Tải OTel JSON</button>`): Downloads OpenTelemetry GenAI spans via `trace.otel({ limit: 100 })` (`opencode-otel-*.json`).

#### Pure Helper Functions in `lib/popup-helpers.js`
- `filterTraceEntries(entries, { query = "", status = "all" } = {})`: Pure function filtering trace entries by substring match on `tool`, `clientId`, `code`, `tabId`, and status (`all` | `ok` | `error` | `retried`), returning the most recent `50` entries in reverse chronological order (`newest` first).
- `formatTraceRow(entry)`: Normalizes a trace entry into `{ seq, tool, clientId, tabId, ok, ms, latencyTier, badgeText, badgeKind, retried, summary }`.
- `formatReplayPlan(plan)`: Formats `trace.plan()` output into a concise human-readable dry-run report.

---

### 3.5 New Tools, WebMCP & Network Inspector Tab (`tab-tools` / `panel-tools`)

A 6th tab (`id="tab-tools"`, `aria-controls="panel-tools"`, label `Tools`) provides a unified developer explorer for the extension's **47 built-in agent tools**, **Active Tab WebMCP Discovery**, and **Captured Network / WS / SSE / HAR Mock Status**.

#### Section A: Active Tab Quick Inspector (WebMCP + A11y Audit + Network/WS/SSE)
- **Target Tab Indicator**: Shows the active HTTP(S) tab (`#tabId` + truncated hostname).
- **Quick Action Bar**:
  - `id="inspect-webmcp"` (`<button type="button" class="btn primary tiny">Quét WebMCP</button>`): Calls `{ type: "oc:inspect-webmcp" }` on the active tab (`listWebmcpTools(cdp, tabId)`). Displays whether `document.modelContext` / `navigator.modelContext` is supported, lists discovered page tools with their safety annotations (`read-only`, `write`, `destructive`, `consequential`), and lists any rejected tools with schema validation reasons.
  - `id="inspect-net"` (`<button type="button" class="btn tiny">WS / SSE &amp; Mock</button>`): Calls `{ type: "oc:inspect-network" }` on the active tab (reading `cdp.networkEventBuffer(tabId).status()`, `cdp.listMockRules(tabId)`, and `cdp.replayStatus(tabId)` without mutating page state). Displays:
    - WebSocket frames (`sent` / `received` / `redacted` / `active sockets`)
    - Server-Sent Events (`stored` / `total` / `bytes`)
    - Fetch Mock & HAR Replay status (`active`, `strict`, `rules`, `intercepted`, `fulfilled`, `blocked`)
  - `id="inspect-audit"` (`<button type="button" class="btn tiny ghost">Chạy A11y Audit</button>`): Runs the read-only deterministic accessibility audit (`TOOLS.get("audit")`) on the active tab and displays the score (`0–100`) and top findings.
- **Inspector Output Area**:
  - `id="inspect-out"` (`<pre class="out">Chọn một công cụ kiểm tra nhanh trên tab đang mở.</pre>`)
  - `id="inspect-msg"` (`<div class="msg" role="status" aria-live="polite"></div>`)

#### Section B: Built-in 47 Agent Tools & Risk Catalog
- **Search & Risk Filter**:
  - `id="tools-search"` (`<input type="search" placeholder="Tìm trong 47 tool (vd: visual_diff, network, webmcp)…">`)
  - `id="tools-filter-risk"` (`<select aria-label="Lọc theo mức độ rủi ro">`): `all` ("Mọi mức rủi ro"), `read` ("Read-only"), `write` ("Write"), `destructive` ("Destructive"), `confirm` ("Cần confirm:true").
  - `id="tools-count"` (`<span class="pill">47</span>`)
- **Tools Table (`id="tools-table"`, `tbody id="tools-rows"`)**:
  - Renders each tool from `buildCapabilities()` (`lib/capabilities.js`) with:
    - Tool name (`mono`)
    - Risk badge (`read` / `write` / `destructive`)
    - Guard flags (`confirm`, `sensitive`, `idempotent`)
    - Sub-actions count (e.g., `network (10 actions)`, `emulate (14 actions)`)

---

### 3.6 Upgraded Visual Baselines (`panel-baselines`)

V3 enhances `panel-baselines` with **Session Storage Quota Telemetry**, **Search/Filter**, and **Per-Tab / Per-Item Actions**:

1. **Storage Quota Progress Bar**:
   - `oc:baselines` `{ action: "list" }` now includes `storage: visual.status()` (`items`, `bytes`, `maxItemBytes: 2MB`, `maxTotalBytes: 8MB`, `persistent`).
   - New DOM Elements:
     - `id="baseline-quota-bar"` (`<progress class="quota-bar" max="8388608" value="0"></progress>`)
     - `id="baseline-quota-text"` (`<span class="mono muted">0 KB / 8192 KB (0%)</span>`)
2. **Baseline Filter Input**:
   - `id="baseline-filter"` (`<input type="search" placeholder="Lọc theo tab, tên baseline, hoặc client…">`): Filters `baselineRows` live without losing existing table structure (`#baseline-table`, `#baseline-rows`).
3. **Quick Capture on Active Tab**:
   - `id="baseline-capture"` (`<button type="button" class="btn tiny">Chụp baseline tab hiện tại</button>`): Captures a `"quick-popup"` visual baseline on the active tab via `visual_diff` `{ action: "capture", name: "popup-check" }` so developers can test visual diffing with one click.

---

### 3.7 Upgraded Tab Leases & Session Control (`panel-leases`)

V3 enhances `panel-leases` with **TTL Health Indicators** and **Bulk Lease Revocation**:

1. **Visual TTL Countdown & Urgency Styling**:
   - Leases with `remainingMs < 15000` receive `.warn` badge styling; expired leases show `hết hạn`.
2. **Revoke All Leases Button**:
   - `id="lease-clear-all"` (`<button type="button" class="btn danger tiny">Thu hồi tất cả lease</button>`): Releases all active leases across all tabs (`oc:leases` `{ action: "release-all" }`) when an operator wants immediate manual control of all tabs.

---

## 4. Service Worker Message Contract Extensions (`background.js`)

All existing message types (`oc:get-status`, `oc:reconnect`, `oc:set-label`, `oc:set-config`, `oc:set-policy`, `oc:trace-dump`, `oc:trace-clear`, `oc:leases`, `oc:baselines`, `oc:selftest`, `oc:reload`) keep their exact request/response shapes so `test/integration/popup-control.test.mjs` passes without modification.

### 4.1 Backward-Compatible Payload Enrichments
| Existing Message | Retained Fields | V3 Additive Fields |
|---|---|---|
| `oc:get-status` | `connected`, `status`, `url`, `attempts`, `version`, `protocol`, `identity`, `config`, `policy`, `tabs`, `attached`, `dialogs`, `snapshots`, `trace`, `clients`, `lastError` | `visualStorage: visual?.status?.() ?? null`, `leasesCount: leases.list().length` |
| `oc:baselines` (`action: "list"`) | `ok: true`, `baselines`, `count` | `storage: visual?.status?.() ?? null` |
| `oc:leases` (`action: "release-all"`) | *(new action branch)* | `{ ok: true, releasedCount, administrative: true }` |

### 4.2 New Optional Popup Message Handlers (`background.js`)
| New Message `type` | Request Payload | Response Shape | Purpose |
|---|---|---|---|
| `oc:trace-replay-dryrun` | `{ limit?: 20, clientId?: string }` | `{ ok: true, plan: trace.plan({ all: true, limit: 20 }) }` | Powers the "Dry-run Replay" button in `panel-trace` |
| `oc:trace-otel` | `{ limit?: 100 }` | `{ ok: true, otel: trace.otel({ all: true, limit: 100 }) }` | Exports OpenTelemetry GenAI JSON spans from `panel-trace` |
| `oc:capabilities` | `{}` | `{ ok: true, capabilities: buildCapabilities({ version, toolNames: TOOL_NAMES }) }` | Populates the 47-tool explorer in `panel-tools` |
| `oc:inspect-active` | `{ kind: "webmcp" \| "network" \| "audit" }` | `{ ok: true, tabId, url, result }` | Runs non-destructive active-tab inspection (`webmcp_list`, network WS/SSE/mock summary, or `audit`) |
| `oc:release-all` | `{}` | `{ ok: true, detached: true }` | Emergency stop: calls `TOOLS.get("release")({ __clientId: "popup" })` |

> [!TIP]
> **Graceful Fallback in `popup.js`**: If any new message handler (`oc:capabilities`, `oc:trace-replay-dryrun`, `oc:inspect-active`) is not yet registered in `background.js` (e.g., during staged rollout), `popup.js` falls back to local static capabilities metadata (`lib/capabilities.js` + `lib/protocol.js`) or computes the dry-run summary from `oc:trace-dump` entries client-side! This means the UI works even before `background.js` is touched.

---

## 5. Pure Helper Specifications (`lib/popup-helpers.js`)

All existing exports in `lib/popup-helpers.js` MUST remain unchanged in signature and behavior:
- `splitLines(value)`
- `formatRemaining(ms)`
- `formatLease(lease, now)`
- `leaseRows(leases, now)`
- `baselineRows(baselines)`
- `summarizeBaselines(baselines)`
- `formatLastError(entry)`

### New Pure Exports to Add to `lib/popup-helpers.js`

```javascript
/**
 * Lọc và sắp xếp danh sách trace entries (mới nhất lên đầu) cho Trace Studio.
 */
export function filterTraceEntries(entries, { query = "", status = "all", limit = 50 } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const q = String(query ?? "").trim().toLowerCase();
  const mode = String(status ?? "all").toLowerCase();
  const filtered = list.filter((e) => {
    if (!e || typeof e !== "object") return false;
    if (mode === "ok" && !e.ok) return false;
    if (mode === "error" && e.ok) return false;
    if (mode === "retried" && !(Number(e.attempts) > 1 || e.result?.retried)) return false;
    if (!q) return true;
    const hay = `${e.seq ?? ""} ${e.tool ?? ""} ${e.clientId ?? ""} ${e.code ?? ""} ${e.tabId ?? ""} ${e.hint ?? ""}`.toLowerCase();
    return hay.includes(q);
  });
  return filtered
    .slice(-Math.max(1, Number(limit) || 50))
    .reverse()
    .map(formatTraceRow);
}

/** Chuẩn hoá 1 trace entry thành dòng hiển thị trong bảng Trace. */
export function formatTraceRow(entry) {
  const ms = Math.max(0, Math.round(Number(entry?.ms) || 0));
  const ok = Boolean(entry?.ok);
  const attempts = Number(entry?.attempts) || (entry?.result?.retryAttempts ? Number(entry.result.retryAttempts) + 1 : 1);
  const latencyTier = ms >= 1500 ? "slow" : ms >= 250 ? "medium" : "fast";
  return {
    seq: Number(entry?.seq) || 0,
    at: entry?.at ? String(entry.at) : "",
    tool: String(entry?.tool ?? "unknown"),
    clientId: String(entry?.clientId ?? "default"),
    tabId: entry?.tabId !== null && entry?.tabId !== undefined ? Number(entry.tabId) : null,
    generation: entry?.generation !== null && entry?.generation !== undefined ? Number(entry.generation) : null,
    ok,
    ms,
    duration: `${ms}ms`,
    latencyTier,
    code: entry?.code ? String(entry.code) : null,
    badgeText: ok ? "OK" : String(entry?.code || "ERR"),
    badgeKind: ok ? "ok" : "bad",
    retried: attempts > 1,
    attempts,
    hint: entry?.hint ? String(entry.hint) : "",
    args: entry?.args ?? null,
    result: entry?.result ?? null,
  };
}

/** Định dạng dung lượng byte (storage quota) thành chuỗi gọn "124 KB / 8192 KB (1.5%)". */
export function formatQuota(bytes, maxBytes = 8 * 1024 * 1024) {
  const used = Math.max(0, Number(bytes) || 0);
  const limit = Math.max(1, Number(maxBytes) || 8 * 1024 * 1024);
  const pct = Math.min(100, Math.round((used / limit) * 1000) / 10);
  const usedKb = Math.round(used / 1024);
  const limitKb = Math.round(limit / 1024);
  return {
    used,
    limit,
    percent: pct,
    tier: pct >= 85 ? "danger" : pct >= 60 ? "warn" : "ok",
    label: `${usedKb} KB / ${limitKb} KB (${pct}%)`,
  };
}

/** Lọc danh sách capability tools theo từ khoá và mức rủi ro. */
export function filterToolsCatalog(tools, { query = "", risk = "all" } = {}) {
  const list = Array.isArray(tools) ? tools : [];
  const q = String(query ?? "").trim().toLowerCase();
  const r = String(risk ?? "all").toLowerCase();
  return list.filter((t) => {
    if (!t || typeof t !== "object") return false;
    if (r === "read" && t.risk !== "read") return false;
    if (r === "write" && t.risk !== "write") return false;
    if (r === "destructive" && t.risk !== "destructive") return false;
    if (r === "confirm" && !t.requiresConfirm) return false;
    if (!q) return true;
    const actions = t.actions ? Object.keys(t.actions).join(" ") : "";
    return `${t.name} ${t.risk} ${actions}`.toLowerCase().includes(q);
  });
}
```

---

## 6. Accessibility (WCAG 2.1 AA) & Keyboard Interaction Matrix

1. **ARIA Tablist Pattern**:
   - `<nav class="tabs" role="tablist" aria-label="Bảng điều khiển extension">`
   - Buttons: `role="tab"`, `aria-selected="true|false"`, `aria-controls="panel-<name>"`, roving `tabindex="0|-1"`.
   - Keyboard: `ArrowRight` (next tab, wraps), `ArrowLeft` (previous tab, wraps), `Home` (first tab), `End` (last tab).
2. **Live Regions & Alerts**:
   - Status messages (`#status-msg`, `#label-msg`, `#config-msg`, `#policy-msg`, `#trace-msg`, `#inspect-msg`, `#baseline-msg`, `#lease-msg`) use `role="status" aria-live="polite"`.
   - Error banner (`#last-error`) uses `role="alert"`.
3. **Accessible Data Tables**:
   - Every `<table>` (`#trace-table`, `#tools-table`, `#baseline-table`, `#lease-table`) includes a `<caption class="sr-only">` and `<th scope="col">`.
4. **Form Labelling**:
   - Every `<input>`, `<select>`, and `<textarea>` is paired with an explicit `<label for="...">` or `aria-label="..."`.
5. **Reduced Motion**:
   - `@media (prefers-reduced-motion: reduce)` disables the status dot pulse animation and smooth scroll transitions.

---

## 7. Verification & Definition of Done Checklist

When implementing this specification in `popup.html`, `popup.css`, `popup.js`, and `lib/popup-helpers.js`:

1. **Static & Helper Unit Tests (`node --test test/unit/popup.test.mjs`)**:
   - [ ] All 5 original tabs (`status`, `policy`, `trace`, `baselines`, `leases`) and `tools` tab wire `role="tab"` to `role="tabpanel"`.
   - [ ] Exactly 1 tab (`tab-status`) has `aria-selected="true"` in static `popup.html`; all panels except `panel-status` have the `hidden` attribute.
   - [ ] Exactly 1 `<script src="popup.js" type="module"></script>` tag with empty body; zero `on*=` attributes; zero `<style>` tags; zero `javascript:` URLs.
   - [ ] Every `$("id")` in `popup.js` exists in `popup.html`.
   - [ ] `popup.css` contains `:focus-visible` and `width: 390px`.
   - [ ] New unit tests cover `filterTraceEntries`, `formatTraceRow`, `formatQuota`, and `filterToolsCatalog`.
2. **Integration Tests (`node --test test/integration/popup-control.test.mjs`)**:
   - [ ] All existing message contracts (`oc:get-status`, `oc:leases`, `oc:baselines`, `oc:set-config`, `oc:trace-dump`, `oc:trace-clear`) pass unchanged.
3. **Full Release Gate (`node scripts/gate.mjs`)**:
   - [ ] 12/12 gates pass (`manifest`, `files`, `parse`, `mv3-constraints`, `contract`, `docs`, `agents`, `skill`, `size-budget`, `secrets`, `tests`, `bridge-security`).
