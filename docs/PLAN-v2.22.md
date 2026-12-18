# Phase H (`v2.22.0`) Architecture & Implementation Plan

**Target Version**: `v2.22.0`  
**Research Companion**: [`docs/RESEARCH-PHASE-H.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-H.md)  
**Quality Gate Script**: [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Architectural Guardrails & Gate Invariants

Every task in Phase H (`T99`–`T104`) must preserve all 12 automated gates in [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs):

1. **Gate 1 (`manifest`)**: Keep `manifest.json` permissions strictly at the 6 approved permissions (`debugger`, `tabs`, `activeTab`, `storage`, `alarms`, `scripting`). Bump `version` to `"2.22.0"`.
2. **Gate 4 (`mv3-constraints`)**: Zero `eval()`, `new Function()`, dynamic `import()`, or top-level `await` in extension code; zero inline event attributes in `popup.html`.
3. **Gate 5 & Gate 6 (`contract` & `docs`)**: Maintain **47 tools** in 3-way sync across `lib/protocol.js`, `lib/tools*.js`, `mcp/src/index.js`, and `README.md` by enriching `read_text` (`mode: "text" | "markdown" | "tables" | "links" | "forms" | "structured"`) and `audit` (`mode: "diagnostics"`).
4. **Gate 6b (`agents` & `skill`)**: Expand OpenCode subagent roster from **42 to 44 subagents** (`error-diagnostics-architect`, `structured-extraction-engineer`) in `scripts/agents-phase-c.mjs`, `.opencode/agents/*.md`, and `agents/registry.json`.
5. **Gate 7 (`size-budget`)**: Keep `lib/*.js` total gzip `< 128.0 KB` (target `~120.7 KB`) and largest file `< 64.0 KB` raw.

---

## 2. System Architecture Diagram

```mermaid
flowchart TD
    subgraph ErrorPipeline["4-Layer Error Diagnostics (lib/errors.js + lib/last-error.js)"]
        InferWhy["inferErrorWhy(code, msg, details, source)"]
        ToolErr["ToolError { code, message, why, hint, details }"]
        Store["LastErrorStore { entry, history[20], seen }"]
    end

    subgraph PopupUI["Popup Control Center V3.9 (popup.html / popup.css / popup.js)"]
        RedBox["#last-error.error-box (High-Contrast Red Alert)"]
        WhyEl["#last-error-why (Nguyên nhân gốc)"]
        HintEl["#last-error-hint (Cách khắc phục)"]
        DetailsEl["#last-error-details-wrap (Chi tiết kỹ thuật & Lịch sử lỗi)"]
        DiagBtn["#inspect-diagnostics (QA Flight Recorder)"]
    end

    subgraph Extraction["Multi-Mode Page Extractor (read_text in lib/tools.js + lib/auth.js)"]
        Modes["mode: text | markdown | tables | links | forms | structured"]
    end

    subgraph FlightRecorder["Unified QA Diagnostics (audit mode=diagnostics in lib/auth.js)"]
        Diag["Console Errors + 4xx/5xx Network + Broken Images + Invalid Forms -> 0..100 Score"]
    end

    InferWhy --> ToolErr
    ToolErr --> Store
    Store --> RedBox
    RedBox --> WhyEl
    RedBox --> HintEl
    RedBox --> DetailsEl
    DiagBtn -->|"oc:quick-audit (mode=diagnostics)"| Diag
```

---

## 3. Detailed Task Breakdown (`T99` – `T104`)

### `T99` (`error-diagnostics-architect`) — 4-Layer Root-Cause Error Engine & History Ring Buffer
- **Files**:
  - [`lib/errors.js`](file:///D:/Tools/opencode-chrome-extension/lib/errors.js)
  - [`lib/last-error.js`](file:///D:/Tools/opencode-chrome-extension/lib/last-error.js)
  - [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)
- **Implementation**:
  1. **`inferErrorWhy(code, message, details, source)` in `lib/errors.js`**:
     - Deterministic root-cause analyzer covering all 22 `E_*` codes plus WebSocket/bridge transport errors (`ws error`, `connect_error`, `disconnected`, `E_FORBIDDEN`).
     - Explains *why* the error happened technically (e.g., for `ws` / `ws error`: `"WebSocket client trong Service Worker không thể thiết lập kết nối TCP tới MCP Bridge (127.0.0.1:18760) — thường do tiến trình MCP server chưa chạy hoặc cổng bị đóng."`; for `E_STALE_REF`: `"Node DOM gắn với ref đã bị gỡ khỏi cây tài liệu sau khi trang render lại (SPA hydration) hoặc chuyển trang."`).
  2. **Enrich `ToolError`, `mapChromeError`, and `toWireError` in `lib/errors.js`**:
     - Support `this.why = opts.why ?? inferErrorWhy(code, message, opts.details, opts.source) ?? null` on `ToolError`.
     - Include `why` in `ToolError.prototype.toJSON()` and `toWireError(err).data.why`.
  3. **Upgrade `LastErrorStore` in `lib/last-error.js`**:
     - Maintain a bounded ring buffer `this.items = []` (`maxHistory = 20`).
     - Redact and store `{ seq, at, source, tool, code, message, why, hint, details }` on each `.set(err, meta)` call.
     - `.get()` returns the latest entry enriched with `count: this.seen` and `historyCount: this.items.length`.
     - Add `.history(limit = 10)` returning a shallow copy of recent error entries (newest first).
     - In `background.js`, pass `why` and `details` into `lastError.set(...)` and expose `lastErrorHistory: lastError.history(10)` inside `buildPopupStatus()`.

---

### `T100` (`structured-extraction-engineer`) — Multi-Mode `read_text` (`markdown`, `tables`, `links`, `forms`, `structured`)
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)
- **Implementation**:
  1. **`extractStructuredPage(cdp, tabId, args, { sessionId })` in `lib/auth.js`**:
     - Supports `mode`:
       - `"markdown"`: Converts headings (`#`–`######`), links (`[text](url)`), lists (`- ` / `1. `), code blocks, inline code, emphasis, and tables (`| a | b |`) into clean Markdown string + metadata `{ mode: "markdown", markdown, title, url, length }`.
       - `"tables"`: Extracts all `<table>` and `[role="table"]`/`[role="grid"]` into `tables: [{ index, id, caption, headers, rows, rowCount, colCount, selector }]`.
       - `"links"`: Extracts visible `<a href>` / `[role="link"]` into `links: [{ index, text, href, isExternal, rel, target, selector }]`.
       - `"forms"`: Extracts `<form>` and form controls into `forms: [{ index, id, name, action, method, selector, fields: [...] }]`.
       - `"structured"`: Extracts `{ jsonLd, openGraph, meta, headings, tables, links, forms }` in a single pass.
  2. **Wire into `TOOLS.set("read_text", ...)` in `lib/tools.js`**:
     - When `args.mode && args.mode !== "text"`, delegate to `extractStructuredPage(cdp, id, args, { sessionId })` while keeping default `mode: "text"` and `elementInfo` 100% backward compatible.

---

### `T101` (`qa-diagnostics-engineer`) — Unified QA Flight Recorder (`audit { mode: "diagnostics" }`)
- **Files**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
- **Implementation**:
  1. **`auditDiagnostics(cdp, tabId, args, { sessionId })` in `lib/auth.js`**:
     - Pulls recent console errors/warnings from `cdp.getConsole(tabId, 200)` and failed HTTP/network requests (`status >= 400` or `status === 0` / `failed`) from `cdp.getRequests(tabId, 200)`.
     - Runs an in-page DOM diagnostic probe checking broken `<img>` elements (`complete && naturalWidth === 0`), invalid form controls (`:invalid`, `[aria-invalid="true"]`), active error banners/dialogs, and document `readyState`.
     - Computes a `0..100` health `score`, `status` (`"healthy"` $\ge 85$, `"degraded"` $55..84$, `"critical"` $< 55$), `counts` (`consoleErrors`, `consoleWarnings`, `failedRequests`, `brokenImages`, `invalidFields`), and prioritized `findings: [{ category, severity, message, target, hint }]`.
  2. **Wire `if (mode === "diagnostics") return auditDiagnostics(cdp, id, args, { sessionId });` in `lib/tools-extras.js`**.

---

### `T102` (`ui-control-center-builder`) — Red Root-Cause Error Banner V3.9, `#inspect-diagnostics` & 44 Subagents
- **Files**:
  - [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js)
  - [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html)
  - [`popup.css`](file:///D:/Tools/opencode-chrome-extension/popup.css)
  - [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)
  - [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)
  - [`scripts/agents-phase-c.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/agents-phase-c.mjs)
- **Implementation**:
  1. **Upgrade `formatLastError(entry, history = [])` in `lib/popup-helpers.js`**:
     - Returns `{ visible, title, detail, why, hint, at, count, detailsText, historyRows, copyPayload }`.
     - Even if an older `entry` lacks `.why`, automatically falls back to `inferErrorWhy(entry.code, entry.message, entry.details, entry.source)` so every error in the UI always displays a clear root cause (`why`) and remediation (`hint`).
  2. **Add `formatDiagnosticsSummary(input)` in `lib/popup-helpers.js`**:
     - Formats `audit { mode: "diagnostics" }` output (`Health Score: <score>/100 (<status>)`, `Signals: consoleErrors=<n> · failedReqs=<n> · brokenImgs=<n> · invalidFields=<n>`, and top finding).
  3. **Upgrade `#last-error` in `popup.html`, `popup.css`, and `popup.js`**:
     - Keep `#last-error` styled as a high-contrast red alert box (`.error-box`).
     - Render:
       - Header: `#last-error-code`, `#last-error-at`, `#copy-error` (`Copy`), and `#dismiss-error` (`×`).
       - Headline (`#last-error-message`).
       - Root Cause (`#last-error-why`: `Nguyên nhân: ...`).
       - Actionable Fix (`#last-error-hint`: `Khắc phục: ...`).
       - Collapsible `<details id="last-error-details-wrap">` containing `<pre id="last-error-details">` (technical JSON context + recent error history list).
  4. **Add `#inspect-diagnostics` button in `popup.html`, `popup.js`, and `background.js`**:
     - Wire `mode === "diagnostics"` in `background.js` `oc:quick-audit` to call `TOOLS.get("audit")({ tabId, mode: "diagnostics" })`.
  5. **Expand OpenCode Agent Roster (`42` → `44` subagents)**:
     - Add `error-diagnostics-architect` and `structured-extraction-engineer` in `scripts/agents-phase-c.mjs` and regenerate `.opencode/agents/*.md` + `agents/registry.json`.

---

### `T103` (`extension-integrator`) — MCP Schema Sync, Unit Tests, Skill Pack v3.9 & Gate Verification
- **Files**:
  - [`mcp/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp/src/index.js) (and `D:\Tools\opencode-chrome-mcp\src\index.js` if present)
  - [`skills/opencode-browser-control/SKILL.md`](file:///D:/Tools/opencode-chrome-extension/skills/opencode-browser-control/SKILL.md)
  - [`README.md`](file:///D:/Tools/opencode-chrome-extension/README.md)
  - [`test/unit/last-error.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/last-error.test.mjs)
  - [`test/unit/popup.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/popup.test.mjs)
  - [`test/unit/auth.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/auth.test.mjs)
- **Implementation**:
  1. Update MCP `chrome_page` Zod schemas for `read_text` (`mode: "text" | "markdown" | "tables" | "links" | "forms" | "structured"`) and `audit` (`mode: "diagnostics"`).
  2. Add unit tests verifying:
     - `inferErrorWhy` across `ws error`, `E_NEED_SNAPSHOT`, `E_STALE_REF`, `E_REF_NOT_FOUND`, `E_DEBUGGER_BUSY`, `E_POLICY_DENIED`, `E_CONFIRM_REQUIRED`.
     - `LastErrorStore` ring buffer (`history()`, `why`, `details`, secret redaction).
     - `formatLastError` 4-layer output and `formatDiagnosticsSummary`.
     - `extractStructuredPage` (`markdown`, `tables`, `links`, `forms`, `structured`).
     - `auditDiagnostics` (`score`, `status`, `consoleErrors`, `failedRequests`, `brokenImages`, `invalidFields`).
  3. Update `skills/opencode-browser-control/SKILL.md` to v3.9, bump versions to `2.22.0`, and verify all 12 gates in `node scripts/gate.mjs`.

---

### `T104` (`qa-live-verifier`) — Live Chrome E2E Verification & `v2.22.0` Release Packaging
- **Files**:
  - `test/live/phase-h.mjs`
  - `dist/opencode-browser-control-v2.22.0.zip`
- **Implementation**:
  1. Execute `test/live/phase-h.mjs` against the live Chrome instance:
     - Verify `read_text` across all 6 modes (`text`, `markdown`, `tables`, `links`, `forms`, `structured`).
     - Verify `audit { mode: "diagnostics" }` on a test page containing intentional console errors, a broken image, and an invalid form input, confirming `score < 100` and structured `findings`.
     - Trigger a deliberate `E_REF_NOT_FOUND` error and verify `lastError` contains `code`, `message`, `why`, `hint`, `details.suggestions`, and `lastErrorHistory` in the Popup Control Center (`popup.html?view=dashboard`).
  2. Package `dist/opencode-browser-control-v2.22.0.zip` and verify `12/12` gates pass.
