# Release Report — OpenCode Browser Control v2.16.0

> Generated on 2026-10-25.

## 1. Executive Summary

`v2.16.0` completes the entire 62-task engineering roadmap (`62/62 done, 0 pending, 0 blocked`) for `opencode-chrome-extension`. It introduces **Popup Control Center V3** (dogfooded live in Chrome with a **100/100 accessibility & contrast audit score** in both Dark and Light modes), **MV3-resilient self-healing ref hints**, **advanced form automation**, **WebSocket/SSE network event capture + zero-origin-hit HAR replay**, and complete **live Chrome verification** across all subsystems.

- **Version**: `2.16.0` (protocol `v2`)
- **Tools**: `47` (`47` mapped actions across `lib/tools*.js`, `lib/protocol.js`, and `opencode-chrome-mcp/src/index.js`)
- **Unit & Integration Tests**: `516/516` passed (`0` failed)
- **Automated Gate (`scripts/gate.mjs`)**: `12/12` passed
- **Size Budget**: `124.3 KB` gzip / `128.0 KB` ceiling (`467.1 KB` raw across 35 `lib/*.js` modules; largest file `58.0 KB`)
- **Permissions**: Unchanged 6 MV3 permissions (`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`), no `host_permissions`, no `<all_urls>`, no content scripts.
- **Release Package**: `dist/opencode-browser-control-v2.16.0.zip`
  - **Files**: `53`
  - **Bytes**: `195,533`
  - **SHA-256**: `6171b68913bebcacf5f6a4c5c87ba06446b99992d0981c3f30f55efadc7ab83c`
  - **Signature**: `unsigned` (verified via `npm run release:verify`)

---

## 2. What Shipped in v2.16.0

### T65 & T66 — UI/UX Control Center V3 + Live Browser Dogfooding (`popup.html`, `popup.css`, `popup.js`, `lib/popup-helpers.js`, `background.js`, `test/live/ui-dashboard.mjs`)
- **Dual-Mode Interface (`390px` Compact Popup + `?view=dashboard` Full-Tab Workspace)**: 6 ARIA tabs (`Status`, `Policy`, `Trace`, `Tools`, `Baselines`, `Leases`) in compact mode and a 3-column responsive grid workspace in full-tab dashboard mode.
- **Theme Switcher & 100/100 A11y Audit**: Dark and Light theme support (`dark` / `light` / `system`) with WCAG AA `>= 4.5:1` semantic color tokens, top-level `<h1>` heading hierarchy, and zero inline scripts. Dogfooded live in real Chrome using the extension's own `audit` tool (`score: 100/100`, `0 errors`, `0 warnings`, `536` nodes scanned in both Dark and Light modes).
- **Live Trace Studio**: Searchable/filterable tool call timeline, interactive step detail inspector, 1-click dry-run replay plan preview, OpenTelemetry GenAI JSON export, and scenario workflow JSON export.
- **47-Tool Risk Explorer & Active-Tab Inspectors**:
  - **47 Agent Tools Catalog**: Filterable by tool/action name and risk tier (`read`, `write`, `destructive`, `confirm`).
  - **WebMCP Inspector**: Queries `webmcp_list` on the active HTTP(S) tab and displays exposed page tools, annotations, and rejected schemas.
  - **Network & Replay Inspector**: Displays buffered WebSocket/SSE frame counts, mock rules, and HAR replay status.
  - **Accessibility Audit Runner**: Runs deterministic a11y audit rules on the active tab and renders score + categorized issues.

### T64 — Persistent Self-Heal Ref Hints Across MV3 Service Worker Restart (`lib/refs.js`, `docs/snapshot-cache.md`)
- `SnapshotStore` now persists ref hints (`{role, name, frame, url, tabId, clientId, generation, at}`) in `chrome.storage.session` under `oc:hints:v1:<clientId>:<tabId>`.
- Lazy hydration via `store.hintForAsync(clientId, ref)` restores non-expired hints after an MV3 service worker suspension or reload without reusing stale refs across generations.
- Verified with unit tests (`test/unit/refs.test.mjs`, `test/unit/tools.test.mjs`) and **3 consecutive 23/23 live runs** of `test/live/features.mjs`.

### T53 — Advanced Forms (`lib/forms.js`, `test/unit/forms.test.mjs`, `test/live/forms.mjs`)
- `contenteditable` editing via `Input.insertText` with full `beforeinput`, `input`, `change`, and `blur` lifecycle events.
- Validated `date`, `time`, and `datetime-local` inputs that reject invalid calendar dates (e.g., `2026-02-30`) with `E_BAD_ARGS` instead of silently clearing the field.
- Multi-file upload via `DOM.setFileInputFiles`, bounded synthetic drag-and-drop (`click { dragTo }`), and clipboard paste (`type { paste: true }`) without extra permissions.

### T54 — WebSocket/SSE Capture & Zero-Origin-Hit HAR Replay (`lib/network-events.js`, `test/unit/network-events.test.mjs`, `test/live/network-events.mjs`)
- Bounded per-tab ring buffer for WebSocket frames and Server-Sent Events (`network { action: "events" | "events_clear" }`) with automatic secret redaction.
- Strict offline HAR replay (`network { action: "replay" | "replay_status" | "replay_stop" }`) via CDP `Fetch` interception that serves recorded responses and blocks unmatched requests with zero hits to the origin server.

### T62 & T63 — Live Harnesses for WebMCP & Session-Backed Visual State (`test/live/webmcp.mjs`, `test/live/visual-state.mjs`)
- `test/live/webmcp.mjs`: End-to-end live Chrome verification of `webmcp_list` (`E_UNSUPPORTED` on clean tab, tool discovery + `window`/function stripping + `rejected[]` on WebMCP fixture) and `webmcp_call` (read-only execution, schema validation `E_BAD_ARGS`, write/destructive `E_CONFIRM_REQUIRED` guard, and confirmed execution).
- `test/live/visual-state.mjs`: End-to-end live Chrome verification of `visual_diff` with `chrome.storage.session` persistence (`persisted: true`), quota telemetry, `maskRects` dynamic region masking (`changed: 0`), mask mismatch rejection (`E_BAD_ARGS`), unmasked diff detection, and session cleanup.

---

## 3. Live Chrome Verification Summary

All live suites were executed against Google Chrome 155 running unpacked `v2.16.0` (`oc10f7a8bbd2b8`) over `ws://127.0.0.1:18760`:

| Suite | Command | Result | Details |
|---|---|---|---|
| **T53 Forms** | `node test/live/forms.mjs` | **9/9 PASS** | `set_value` text/date/contenteditable, 2-file `upload_file`, `fill_form`, `click dragTo`, `type paste`, invalid date `E_BAD_ARGS` |
| **T54 Network Events & Replay** | `node test/live/network-events.mjs` | **8/8 PASS** | WS frame capture + redaction, SSE capture + redaction, `events_clear`, HAR replay (`0` origin hits), unmatched request blocked, `replay_stop` |
| **T62 WebMCP** | `node test/live/webmcp.mjs` | **8/8 PASS** | Clean tab `E_UNSUPPORTED`, `webmcp_list` (2 valid, 1 rejected, `window` stripped), read-only call, invalid arg `E_BAD_ARGS`, write `E_CONFIRM_REQUIRED`, confirmed write call |
| **T63 Visual State** | `node test/live/visual-state.mjs` | **7/7 PASS** | `capture` with `maskRects` (`persisted: true`), `list` quota telemetry, masked dynamic change (`changed: 0`), mismatched `maskRects` (`E_BAD_ARGS`), unmasked change (`changed: 41003`), `clear` |
| **T64 Features (Run 1)** | `node test/live/features.mjs` | **23/23 PASS** | Full feature matrix including cached ref hint self-heal (`source: "cache"`) |
| **T64 Features (Run 2)** | `node test/live/features.mjs` | **23/23 PASS** | Consecutive verification run 2 |
| **T64 Features (Run 3)** | `node test/live/features.mjs` | **23/23 PASS** | Consecutive verification run 3 |
| **T66 UI Control Center V3** | `node test/live/ui-dashboard.mjs` | **6/6 PASS (x3)** | Live Chrome dogfooding of `popup.html?view=dashboard`: 6 ARIA tabs, tool/trace search filtering, dry-run replay, active-tab inspectors, and **100/100 A11y audit** (`0` errors, `0` warnings, `536` nodes scanned) in Dark & Light modes |
| **Scenarios (All)** | `npm run scenario:all` | **5/5 PASS** | `download` (2/2), `iframe` (4/4), `login` (4/4), `spa` (2/2), `multi-tab-login-spa` (6/6) — 18/18 steps |

---

## 4. Gate & Release Verification

| Gate | Status | Detail |
|---|---|---|
| `manifest` | PASS | MV3, least privilege, popup + icons |
| `files` | PASS | 39 modules present |
| `parse` | PASS | 56 JS files parse |
| `mv3-constraints` | PASS | no dynamic `import()` / top-level `await` / `eval` |
| `contract` | PASS | 47 tools, 47 mapped actions, 3 views in sync |
| `docs` | PASS | README tool count = 47 |
| `agents` | PASS | 37 OpenCode subagents + registry |
| `skill` | PASS | agent skill pack present |
| `size-budget` | PASS | lib gzip `124.3KB / 128KB`, raw `467.1KB`, largest `58.0KB` |
| `secrets` | PASS | no credentials in shipped code |
| `tests` | PASS | `516` passed |
| `bridge-security` | PASS | origin + token rejection verified against a real bridge |
| `release:verify` | PASS | `dist/opencode-browser-control-v2.16.0.zip` (`53` files, `195,533` bytes, SHA-256 `6171b68913bebcacf5f6a4c5c87ba06446b99992d0981c3f30f55efadc7ab83c`) |
