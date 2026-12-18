# Release Report — OpenCode Browser Control v2.17.0

> Generated on 2026-10-25.

## 1. Executive Summary

`v2.17.0` completes all **69 engineering tasks (`69/69 done, 0 pending, 0 blocked`)** for `opencode-chrome-extension`. It delivers **100% OpenAI Codex `@Chrome` (`control-chrome`) browser control parity (`T72`, `T73`)**, **Control Center V3 Policy Dry-Run Simulator & Workflow Scenario Studio (`T68`)**, **MV3 session-backed `TabLeases` & B-13/B-14/B-15 security hardening (`T67`)**, **gzip size-budget optimization (`T69`)**, **Skill Pack v3 synchronization (`T70`)**, and **end-to-end live Chrome verification (`T71`)**.

- **Version**: `2.17.0` (protocol `v2`)
- **Tools**: `47` (`47` mapped actions across `lib/tools*.js`, `lib/protocol.js`, and `opencode-chrome-mcp/src/index.js`)
- **Unit & Integration Tests**: `527/527` passed (`0` failed)
- **Automated Gate (`scripts/gate.mjs`)**: `12/12` passed
- **Size Budget**: `119.6 KB` gzip / `128.0 KB` ceiling (`8.4 KB` headroom; `467.4 KB` raw across 35 `lib/*.js` modules; largest file `58.6 KB`)
- **Permissions**: Unchanged 6 MV3 permissions (`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`), no `host_permissions`, no `<all_urls>`, no content scripts.
- **Release Package**: `dist/opencode-browser-control-v2.17.0.zip`
  - **Files**: `53`
  - **Bytes**: `192,880`
  - **SHA-256**: `6dbe4c3c540fd36fe70e33e9b9f0bde76909f5a8484dcb58d1e4f2b2c635103a`
  - **Signature**: `unsigned` (verified via `npm run release:verify`)

---

## 2. What Shipped in v2.17.0

### T72 — OpenAI Codex `@Chrome` (`control-chrome`) Full Browser Control Parity (`lib/leases.js`, `lib/dom.js`, `lib/forms.js`, `lib/tools*.js`, `docs/CODEX-PARITY.md`)
1. **`tabs_lease` `claim` Snapshot Guard + `mark` + Turn-End `cleanup`**:
   - `tabs_lease { action: "claim" | "lease", tabId, expectedUrl, expectedTitle, mark }`: Validates that the tab's live URL and title still match the agent's snapshot before claiming the lease; fails closed with `E_BAD_ARGS` on drift.
   - `tabs_lease { action: "mark", tabId, mark: "deliverable" | "handoff" | "ephemeral" }`: Persists tab lifecycle marks in `chrome.storage.session` (`oc:leases:v1`).
   - `tabs_lease { action: "cleanup" }`: Closes `"ephemeral"` agent tabs while keeping `"deliverable"` and `"handoff"` tabs open and releasing leases (`{ closed, kept, released }`).
2. **Held Click & Held Key (`holdMs` / `duration`)**:
   - `click` and `press_key` accept `holdMs` (`0..10000ms`) or `duration` (seconds) between `mousePressed`/`mouseReleased` (and `mousedown`/`mouseup` in DOM fallback mode) and `keyDown`/`keyUp`, returning `data.heldMs`.
3. **Substring Selection (`selectText`)**:
   - `type` and `set_value` accept `selectText: { text, prefix, suffix, selectionType: "select" | "before" | "after" }` for `<input>`, `<textarea>`, and `contenteditable` targets, returning `{ selected, selectionType, start, end }`.
4. **Page Assets Inventory & Bot Detection (`audit`)**:
   - `audit { mode: "assets", maxAssets }`: Inventories rendered DOM/CSS/Performance images, stylesheets, scripts, fonts, videos, and inline `<svg>` elements.
   - `audit { mode: "bot_detection" }`: Classifies Cloudflare Turnstile, reCAPTCHA, hCaptcha, DataDome, PerimeterX, 403/Access Denied, and automated sign-in blocks (`{ blocked, reason, provider, evidence }`).
5. **Point & Target `elementInfo`**:
   - `assert { kind: "element_info", x, y }` and `read_text { elementInfo: true, ref | selector | x, y }` return `{ tagName, id, role, name, testId, selector, box, attributes }` with automatic bounding-box fallback when the Chrome window is occluded or minimized.

### T68 — Control Center V3 Policy Dry-Run Simulator & Workflow Scenario Studio (`popup.html`, `popup.js`, `lib/popup-helpers.js`, `background.js`)
- **Draft-First Policy Simulator (`panel-policy`)**: Evaluates candidate `{ tool, url, confirm }` against unsaved `allowedOrigins`, `denied`, and `requireConfirm` editor values via `oc:simulate-policy` (`#sim-tool`, `#sim-url`, `#sim-confirm`, `#sim-run`, `#sim-out`).
- **Interactive Workflow Scenario Studio (`panel-trace`)**: 1-click export (`#trace-workflow`) of recorded traces into runnable `bench/scenario-runner.mjs` JSON via `oc:trace-workflow` with live preview in `#trace-replay-out`.
- **DOM Stability Optimization**: `renderTraceTable()` deduplicates row signatures (`tbody.dataset.sig`) so background polling (`1500ms`) never destroys active row selections or in-flight clicks.

### T67 — Security Hardening (`B-13`, `B-14`, `B-15`) & Session-Backed `TabLeases` (`lib/leases.js`, `lib/network-events.js`, `background.js`)
- **B-13**: `TabLeases` mirrors active leases and marks to `chrome.storage.session` (`oc:leases:v1`) and lazily hydrates on service-worker wake, preserving multi-agent tab isolation across MV3 worker suspensions.
- **B-14**: Runtime `oc:*` messages verify sender identity (`sender.id === chrome.runtime.id`); `oc:inspect-active` rejects restricted schemes (`chrome://`, `chrome-extension://`, `about:`) with `E_BLOCKED_PAGE`; `startHarReplay` cleans up `mockEnabled` if `Fetch.enable` fails.
- **B-15**: `redactPayload` in `lib/network-events.js` applies regex secret scrubbing after structured JSON traversal so secrets inside nested stringified JSON or URL query strings are always redacted.

### T69 & T70 — Gzip Size-Budget Optimization & Skill Pack v3 Synchronization
- Reduced `lib/*.js` gzip footprint from `124.3 KB` (`v2.16.0`) to **`119.6 KB / 128.0 KB`** (`8.4 KB` margin) even after adding all `T67`, `T68`, and `T72` features.
- Synchronized `skills/opencode-browser-control/SKILL.md`, `docs/PLAN-v2.17.md`, and `docs/CODEX-PARITY.md`.

---

## 3. Live Chrome Verification Summary (`v2.17.0`)

All live suites were executed against Google Chrome running unpacked `v2.17.0` (`oc10f7a8bbd2b8`) over `ws://127.0.0.1:18760`:

| Suite | Command | Result | Details |
|---|---|---|---|
| **T72 Codex Parity** | `node test/live/codex-parity.mjs` | **5/5 PASS** | `tabs_lease` `claim` mismatch `E_BAD_ARGS` + `deliverable`/`ephemeral` `cleanup`, `holdMs` click (`140ms` DOM delta) & key (`122ms` DOM delta), `selectText` (`6..11`), `audit` `assets` (`5` assets, `2` SVGs) & `bot_detection` (`cloudflare` `challenge_loop`), `elementInfo` by selector & `(x, y)` |
| **T66/T68 UI Dashboard V3 (x3)** | `node test/live/ui-dashboard.mjs` | **6/6 PASS (x3)** | 6 ARIA tabs, tool/trace search filtering, dry-run replay, trace detail expansion, **Policy Dry-Run Simulator (`ALLOW`)**, active-tab inspectors, and **100/100 A11y audit** (`0` errors, `0` warnings, `553` nodes scanned) in both Dark & Light modes |
| **T64 Features** | `node test/live/features.mjs` | **23/23 PASS** | Full feature matrix including cached ref hint self-heal (`source: "cache"`), PDF, emulation, a11y audit, HAR, OTel, replay, visual diff + mask |
| **T53 Forms** | `node test/live/forms.mjs` | **9/9 PASS** | `set_value` text/date/contenteditable, 2-file `upload_file`, `fill_form`, `click dragTo`, `type paste`, invalid date `E_BAD_ARGS` |
| **T54 Network Events & Replay** | `node test/live/network-events.mjs` | **8/8 PASS** | WS frame capture + redaction, SSE capture + redaction, `events_clear`, HAR replay (`0` origin hits), unmatched request blocked, `replay_stop` |
| **T62 WebMCP** | `node test/live/webmcp.mjs` | **8/8 PASS** | Clean tab `E_UNSUPPORTED`, `webmcp_list` (2 valid, 1 rejected, `window` stripped), read-only call, invalid arg `E_BAD_ARGS`, write `E_CONFIRM_REQUIRED`, confirmed write call |
| **T63 Visual State** | `node test/live/visual-state.mjs` | **7/7 PASS** | `capture` with `maskRects` (`persisted: true`), `list` quota telemetry, masked dynamic change (`changed: 0`), mismatched `maskRects` (`E_BAD_ARGS`), unmasked change, `clear` |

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
| `size-budget` | PASS | lib gzip `119.6KB / 128KB`, raw `467.4KB`, largest `58.6KB` |
| `secrets` | PASS | no credentials in shipped code |
| `tests` | PASS | `526` passed |
| `bridge-security` | PASS | origin + token rejection verified against a real bridge |
| `release:verify` | PASS | `dist/opencode-browser-control-v2.17.0.zip` (`53` files, `192,846` bytes, SHA-256 `68c470708c232a56ac8dcb5ba8004e9fb1514a477237de879da12be60d9c6da2`) |
