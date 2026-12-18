# Plan v2.17.0 — Hardening, Session Lease Persistence & Interactive Control Studio

**Updated**: 2026-10-25  
**Status**: Approved Architecture Plan (`T67`–`T71`)  
**Baseline**: `v2.16.0` (`516` unit/integration tests passing, `12/12` gate checks, `124.3 KB / 128.0 KB` gzip budget, 47 tools, 6 MV3 permissions)

---

## 1. Motivation & Goals for v2.17.0

With `v2.16.0`, the extension completed Phase C and shipped Control Center V3 (`popup.html?view=dashboard`), session-persisted visual baselines (`T55`), session-persisted self-heal ref hints (`T64`), WebMCP (`T51`), advanced forms (`T53`), and WS/SSE + strict HAR replay (`T54`).

During our post-`v2.16.0` security audit, live Chrome dogfooding, and size-budget analysis, three high-leverage engineering priorities emerged for `v2.17.0`:

1. **Security & MV3 Lifecycle Hardening (`B-13`, `B-14`, `B-15`)**:
   - **B-13 (Cross-Tab Lease Continuity across SW Restart)**: While visual baselines (`lib/visual-store.js`) and ref hints (`lib/refs.js`) now survive MV3 service worker restarts via `chrome.storage.session`, `TabLeases` (`lib/leases.js`) is still in-memory only. If the service worker suspends and wakes up during a multi-minute multi-IDE run, active tab leases are lost, allowing IDE-B to step on IDE-A's leased tab.
   - **B-14 (Strict Origin & Scheme Validation on Popup/RPC Inspector & HAR Replay)**: Ensure `oc:inspect-active` and `startHarReplay` reject privileged browser schemes (`chrome://`, `chrome-extension://`, `edge://`) with deterministic `E_BLOCKED_PAGE` / `E_BAD_ARGS` diagnostics and never leave partial `Fetch` interception state on attach failure.
   - **B-15 (Redaction Hardening for Nested JSON-in-String WS/SSE & Trace Payloads)**: When a WebSocket frame or SSE `data` payload contains double-encoded JSON strings or URL-encoded query strings with bearer tokens/secrets, `redactPayload` must scrub inner secrets without blowing up parse latency.
2. **Interactive Policy Simulator & Workflow Scenario Studio in Control Center V3**:
   - Operators editing `allowedOrigins`, `denied`, and `requireConfirm` globs in `panel-policy` need an instant **Policy Dry-Run Simulator** (test `{ tool, action, url, confirm }` against the active/draft policy and see `ALLOW` / `CONFIRM_REQUIRED` / `DENIED` + matching rule before saving).
   - Operators in `panel-trace` need an interactive **Workflow Scenario Studio** preview (`oc:trace-workflow`) with 1-click copy/download of runnable `bench/scenario-runner.mjs` JSON.
3. **Gzip Size-Budget Headroom Optimization (`124.3 KB` → `< 121.0 KB` / `128.0 KB`)**:
   - At `124.3 KB` gzip (`97.1%` of the `128.0 KB` ceiling in `scripts/gate.mjs`), adding new features without consolidating duplicated helper logic risks hitting the gate ceiling. Deduplicating shared redaction/clipping/number-clamping primitives and compacting verbose JSDoc/internal strings will reclaim `>= 3.5 KB` of gzip headroom while keeping all 35+ modules clean and readable.

---

## 2. Scope & Task Breakdown (`T67` – `T71`)

```mermaid
flowchart LR
  T67["T67: B-13/B-14/B-15 Security & Lease Session Persistence"]
  T68["T68: Policy Simulator & Workflow Scenario Studio in V3 UI"]
  T69["T69: Gzip Headroom Optimization (<121 KB / 128 KB)"]
  T70["T70: Agent & Skill Pack v3 Synchronization"]
  T71["T71: Live Chrome Verification & v2.17.0 Release"]

  T67 --> T68 --> T69 --> T71
  T70 --> T71
```

### T67 — Security Hardening (`B-13`, `B-14`, `B-15`) & Session-Backed Tab Leases (`lib/leases.js`, `lib/network-events.js`, `background.js`)

| ID | Issue | Architectural Fix | Verification |
|---|---|---|---|
| **B-13** | `TabLeases` loses active leases when MV3 service worker restarts | Add optional `chrome.storage.session` backing (`oc:leases:v1`) to `TabLeases` (`lib/leases.js`) with lazy `ensureLoaded()` hydration and automatic expired-lease pruning on wake. Keep synchronous `lease()` / `release()` / `assertAccess()` API 100% backward-compatible while syncing mutations to `chrome.storage.session` asynchronously. | `test/unit/leases.test.mjs`: simulate SW restart over shared `session` storage mock and verify `assertAccess` still blocks other clients with `E_TAB_LEASED` until TTL expires. |
| **B-14** | `oc:inspect-active` / HAR replay on restricted or non-HTTP(S) tabs | Guard `oc:inspect-active` in `background.js` so restricted pages (`chrome://`, `chrome-extension://`, `about:`) return a clean `{ ok: false, code: "E_BLOCKED_PAGE" }` message instead of raw debugger attach errors; ensure `startHarReplay` cleans up `mockEnabled` if `Fetch.enable` fails mid-flight. | `test/integration/popup-control.test.mjs` + `test/unit/network-events.test.mjs`. |
| **B-15** | Double-encoded JSON or query-string secrets inside WS/SSE payloads | Enhance `redactPayload` in `lib/network-events.js` to apply regex secret scrubbing (`redactText`) even after structured JSON `scrub()` serialization so string values containing embedded `token=...` or `Bearer ...` or inner JSON fragments are always redacted. | `test/unit/network-events.test.mjs`: nested JSON-in-string and URL-encoded secret test cases. |

**Acceptance Criteria**:
- [x] Zero new Chrome permissions (`manifest.json` stays at 6 permissions).
- [x] Existing synchronous `TabLeases` unit and integration tests pass without changes; new persistence tests pass.
- [x] `redactPayload` redacts secrets inside nested stringified JSON payloads in `< 1ms`.

---

### T68 — Policy Simulator & Interactive Workflow Scenario Studio (`popup.html`, `popup.css`, `popup.js`, `lib/popup-helpers.js`, `background.js`)

1. **Interactive Policy Dry-Run Simulator (`panel-policy`)**:
   - Add a compact "Kiểm thử chính sách (Dry-run)" card inside `panel-policy`:
     - Inputs: `id="sim-tool"` (text/select, e.g., `click`, `navigate`, `webmcp_call:delete_all`), `id="sim-url"` (origin/URL, e.g., `https://app.company.com/settings`), `id="sim-confirm"` (checkbox `confirm:true`), and button `id="sim-run"` ("Kiểm tra").
     - Output: `id="sim-out"` (`role="status" aria-live="polite"`) showing deterministic verdict (`ALLOW`, `REQUIRE_CONFIRM`, or `DENY — E_POLICY_DENIED`) evaluated via `evaluatePolicy()` (`lib/policy.js`) or `oc:simulate-policy` against the current editor values **before** the user even saves!
2. **Workflow Scenario Studio (`panel-trace`)**:
   - Wire `id="trace-workflow"` button in `panel-trace` to `{ type: "oc:trace-workflow", name: "popup-scenario" }` (using `buildWorkflowScenario` from `lib/workflow.js`), displaying the generated scenario summary (step count, `needsInput` count, `unmapped` count, and warnings) in `#trace-replay-out` and downloading `opencode-workflow-*.json`.
3. **Pure Helpers (`lib/popup-helpers.js`)**:
   - Add `formatPolicySimulation(result)` to render clean, localized verdict badges and rule explanations.

**Acceptance Criteria**:
- [x] All static DOM IDs referenced by `$("...")` in `popup.js` exist in `popup.html` (`test/unit/popup.test.mjs`).
- [x] Zero inline scripts, zero inline event handlers, and `100/100` accessibility audit score in both Dark and Light themes.

---

### T69 — Gzip Size-Budget Headroom Optimization (`lib/*.js`, `scripts/gate.mjs`)

- **Current State**: `124.3 KB` gzip / `128.0 KB` limit (`3.7 KB` margin).
- **Target State**: `<= 121.0 KB` gzip (`>= 7.0 KB` margin) without removing any feature, error hint, or public export.
- **Optimization Strategy**:
  1. Share common secret-redaction regexes and string clipping helpers where duplicated across `lib/trace.js`, `lib/last-error.js`, and `lib/network-events.js`.
  2. Trim redundant multi-paragraph internal banner comments in `lib/*.js` while preserving all architectural invariants and JSDoc types.
  3. Verify with `node scripts/gate.mjs` that `size-budget` reports `<= 121.0 KB` gzip and largest file `< 60 KB`.

---

### T70 — Agent & Skill Pack v3 Synchronization (`skills/opencode-browser-control/SKILL.md`, `docs/PLAN-v2.17.md`)

- Synchronize `skills/opencode-browser-control/SKILL.md` with all Phase C and V3 capabilities:
  - WebMCP (`webmcp_list`, `webmcp_call` + `confirm:true` guard + `E_UNSUPPORTED` fallback)
  - Realtime Network Events (`network_events`, `network_events_clear`) & Strict Offline HAR Replay (`network_replay`, `network_replay_status`, `network_replay_stop`)
  - Advanced Forms (`date`/`time`/`contenteditable`/shadow DOM, `dragTo`, `paste`, multi-file `upload_file`)
  - Session-Persisted Visual Baselines (`maskRects`, `chrome.storage.session` 8 MB quota) & Self-Heal Ref Hints (`hintForAsync`)
  - Control Center V3 & Full-Tab Dashboard (`popup.html?view=dashboard`)
- Preserve all `scripts/gate.mjs` skill gate invariants (YAML frontmatter, `name: opencode-browser-control`, `E_NEED_SNAPSHOT`, `f1e`).

---

### T71 — Live Chrome Verification, Dogfooding & v2.17.0 Release (`test/live/*.mjs`, `manifest.json`, `CHANGELOG.md`, `docs/REPORT-v2.17.md`)

1. Bump version to `2.17.0` in `manifest.json`, `package.json`, and `README.md`.
2. Reload unpacked extension in live Chrome and run the full live verification matrix:
   - `node test/live/forms.mjs` (`9/9`)
   - `node test/live/network-events.mjs` (`8/8`)
   - `node test/live/webmcp.mjs` (`8/8`)
   - `node test/live/visual-state.mjs` (`7/7`)
   - `node test/live/features.mjs` (`23/23` x3 consecutive runs)
   - `node test/live/ui-dashboard.mjs` (including new Policy Simulator + Workflow Scenario Studio + `100/100` A11y audit in Dark & Light modes)
   - `npm run scenario:all` (`5/5` scenarios, `18/18` steps)
3. Run `node scripts/gate.mjs` (`12/12` PASS) and build/verify `dist/opencode-browser-control-v2.17.0.zip`.
4. Write `docs/REPORT-v2.17.md` with full evidence.

---

## 3. Architectural Decision Records (ADRs)

### D25 — Hybrid In-Memory + `chrome.storage.session` Persistence for Tab Leases (`B-13`)
- **Context**: `TabLeases.assertAccess(tabId, clientId)` is called synchronously on the hot path of every tool invocation (`requireTab`). Making `assertAccess` asynchronous or awaiting storage on every tool call would add latency, whereas keeping it purely in memory loses leases on MV3 service worker suspension.
- **Decision**: Maintain the synchronous in-memory `Map` as the primary fast path, hydrate once lazily on service worker boot (`leases.ensureLoaded()`), and mirror `lease()` / `release()` / `clearTab()` mutations to `chrome.storage.session` (`oc:leases:v1`) asynchronously. Expired leases (`expiresAt <= Date.now()`) are ignored on hydration.

### D26 — Draft-First Policy Simulation in Popup Control Center (`T68`)
- **Context**: Editing `allowedOrigins` or `denied` globs in `panel-policy` immediately affects live agent tool calls once saved. A typo in a glob or origin can either block an active agent run or fail closed.
- **Decision**: Provide a client/worker-side Policy Simulator that evaluates a candidate `{ tool, action, url, confirm }` tuple against the **unsaved draft** textarea values in `panel-policy` using the exact `parsePolicy` + `enforcePolicy` engine from `lib/policy.js`, giving operators zero-risk verification before clicking "Lưu chính sách".
