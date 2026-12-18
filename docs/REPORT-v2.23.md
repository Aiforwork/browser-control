# OpenCode Browser Control — Phase I (`v2.23.0`) Verification & Release Report

**Version:** `2.23.0`  
**Release Date:** `2026-10-26`  
**Scope:** Tasks `T105`–`T110` & Bugs `B-18`, `B-19`  
**Live Browser Verified:** `Chrome [oc10f7a8bbd2b8]` (`Extension san sang v2.23.0`)

---

## 1. Executive Summary

Phase I (`v2.23.0`) delivers six major capabilities and architectural improvements across `D:\Tools\opencode-chrome-extension` and `D:\Tools\opencode-chrome-mcp`:

1. **Zero Focus Stealing (`B-18` / `T106`)**:
   - `DEFAULTS.preventFocusSteal = true` (`lib/config.js`).
   - Replaced `Page.bringToFront` and `chrome.windows.update({ focused: true })` with CDP `Emulation.setFocusEmulationEnabled({ enabled: true })`, `Page.setWebLifecycleState({ state: "active" })`, and `Page.startScreencast` / `Page.stopScreencast` (`WebContents::IncrementCapturerCount(..., stay_hidden=true)`) in `lib/tools.js` and `lib/tools-actions.js`.
   - `press_key`, `type { slowly: true }`, `click { autoScreenshot: true }`, and `screenshot` execute 100% in background tabs (`active: false`) without stealing OS window focus or switching away from the user's active tab (`Zalo`, `DrawSI`, IDE).
2. **Smart Tab Reuse & Client Working Tab Binding (`B-19` / `T106`)**:
   - `DEFAULTS.reuseExistingTab = true` (`lib/config.js`).
   - `tabs_open` defaults to `active: false, reuse: true` and binds each `clientId` to a single reusable background working tab (`_N` / `clientTabs` Map in `lib/tools.js`).
   - Subsequent `tabs_open` and tabless tool calls reuse the client's bound background tab (`reused: true`) instead of spawning redundant tabs or touching the user's active/personal tabs.
3. **Semantic Self-Healing Selector Engine (`T107` — `heal: true`)**:
   - `healSelector` in `lib/dom.js` scores visible interactive DOM candidates by token overlap, text, role, `id`, `data-testid`, and `name` when `resolveSelector` encounters `E_REF_NOT_FOUND`.
   - `click` and `type` with `heal: true` automatically resolve broken selectors and return `healed: { from, to, confidence }`.
4. **Deep Challenge Parameter Extractor (`inspect_params`) & Post-Action Delta Diagnostics (`T108` — `audit { mode: "delta" }`)**:
   - `click { solveChallenge: true, challengeType: "inspect_params" }` extracts `provider`, `sitekey`, `dataAction`, `cdata`, `callbackPaths`, `iframes`, and `hasResponseField`.
   - `audit { mode: "delta" }` compares current tab health against the per-tab baseline (`hadBaseline`, `baselineScore`, `scoreDelta`, `regressed`, `newConsoleErrors`, `newFailedRequests`).
5. **Trace-to-Workflow & Playwright Codegen Exporter (`T109`)**:
   - `trace { action: "export_workflow" | "export_playwright" }` compiles recorded session trace entries into deterministic `workflow` JSON or `@playwright/test` code (`lib/tools-trace.js`).
6. **Control Center V4.0 & 46 OpenCode Subagents (`T105`, `T109`, `T110`)**:
   - Added `#last-error-fix` Quick-Fix CTA button in the red `#last-error` banner, `#cfg-prevent-focus` and `#cfg-reuse-tab` toggles in `popup.html` / `popup.js`, and `#trace-export-wf` / `#trace-export-pw` buttons in the Trace Studio.
   - Expanded the OpenCode subagent roster from `44` to `46` (`+selector-self-healing-engineer`, `+workflow-codegen-architect`).
   - Maintained `lib/*.js` gzip size at `127.7 KB / 128.0 KB`.

---

## 2. Live Chrome E2E Verification (`test/live/phase-i.mjs` & `test/live/ui-dashboard.mjs`)

### 2.1 `node test/live/phase-i.mjs` (`6/6 PASS` — Zero Focus Stealing, Single-Tab Reuse)
- **`PASS extension_v223_reload_and_ready` (`4517ms`)**:
  - Reloaded live Chrome extension via background `reload_self` (`chrome.runtime.reload()`) without opening any tab or stealing focus; verified `Extension san sang v2.23.0 (Chrome [oc10f7a8bbd2b8])`.
- **`PASS zero_focus_steal_and_smart_tab_reuse_b18_b19` (`6899ms`)**:
  - Verified 3 consecutive `tabs_open` calls created only `1` background tab (`workTabId: 667594966`, `open2Reused: true`, `open3Reused: true`, `extraTabsCount: 1`).
  - Confirmed user's active tab (`DrawSI — Design`) remained `active: true` and untouched (`activeTabUnchanged: true`).
  - Verified background `press_key` (`pressKeyActivated: false`), `type { slowly: true }` (`slowTypeActivated: false`), `click { autoScreenshot: true }` (`autoScreenshotBytes: 17445`), and `screenshot { selector: "#p1-heading" }` (`clipScreenshotBytes: 7395`) all succeeded 100% in the background.
- **`PASS self_healing_selector_live_t107` (`1243ms`)**:
  - Healed `#inp-customer-email-v1-broken` → `#inp-customer-email-v2` (`confidence: 0.99`) on `type { heal: true }` and `#btn-submit-order-v1` → `#btn-submit-order-v2` (`confidence: 0.99`) on `click { heal: true }`, confirming `orderConfirmed: true`.
- **`PASS challenge_inspect_params_and_audit_delta_t108` (`2225ms`)**:
  - Extracted `provider: "cloudflare"`, `sitekey: "0x4AAAAAA_demo_key"`, `dataAction: "login"`, `cdata: "session_123"`, `callbackPaths: ["onTurnstileVerify"]`.
  - Verified `audit { mode: "delta" }` detected post-click regression (`baselineScore: 100`, `afterScore: 64`, `scoreDelta: -36`, `regressed: true`, `newConsoleErrors: 2`, `newFailedRequests: 1`).
- **`PASS trace_export_workflow_and_playwright_t109` (`157ms`)**:
  - Exported `workflow` JSON (`workflowSteps: 15`) and `@playwright/test` spec (`playwrightSteps: 7`).
- **`PASS control_center_v40_quick_fix_and_trace_export_ui` (`6084ms`)**:
  - Reused the single background tab (`reusedSingleTab: true`), verified `#cfg-prevent-focus` and `#cfg-reuse-tab` checked by default, verified `#last-error-fix` (`"Quét lại DOM"` → `"Đã quét lại DOM thành công."`), and verified `#trace-export-wf` and `#trace-export-pw`.

### 2.2 `node test/live/ui-dashboard.mjs` (`6/6 PASS` — Background Mode `active: false`)
- All 6 Control Center V4.0 steps (`open_dashboard_tab`, `snapshot_discovers_tabs_and_controls`, `interact_tabs_and_filters`, `active_tab_inspectors`, `audit_dark_mode_100`, `audit_light_mode_100`) passed in background mode with `100/100` A11y score in both Dark and Light themes.

---

## 3. Quality Gates & Release Artifact

- **`node scripts/gate.mjs`**: `12/12 gates passed`
  - `manifest`: MV3, least privilege, popup + icons
  - `files`: 41 modules present
  - `parse`: 58 JS files parse
  - `mv3-constraints`: no dynamic import / top-level await / eval
  - `contract`: 47 tools, 47 mapped actions, 3 views in sync
  - `docs`: README tool count = 47
  - `agents`: 46 OpenCode subagents + registry
  - `skill`: agent skill pack present
  - `size-budget`: `lib gzip 127.7KB / 128KB`
  - `secrets`: no credentials in shipped code
  - `tests`: `554 passed`
  - `bridge-security`: origin + token rejection verified against a real bridge
- **Release Package**: `dist/opencode-browser-control-v2.23.0.zip` verified via `npm run package && npm run release:verify`.
