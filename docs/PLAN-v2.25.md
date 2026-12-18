# OpenCode Browser Control v2.25.0 — Phase K Architecture Plan

## 1. Executive Summary & Goal

Bring the best open-source responsive testing and AI MCP capabilities directly into **OpenCode Browser Control (`v2.25.0`)** so AI agents (Claude, Cursor, Windsurf, OpenCode, Antigravity) can test multi-screen responsive layouts, capture simultaneous device screenshots for Vision LLMs, detect `overflow-x` / text overlap / broken menus, generate CSS `@media` fixes, and mirror interactions across multiple device tabs — all inside the user's real Chrome profile with **zero 24/7 background polling daemons**.

## 2. Open-Source Repos & MCP Benchmarks Synthesized

| Open-Source Repo / Tool | Core Mechanism Studied | Feature Engineered in `opencode-chrome-extension` v2.25.0 |
|---|---|---|
| **`@modelcontextprotocol/server-playwright`** | Runtime viewport switching (`375×812` Mobile iPhone 13, `768×1024` Tablet iPad, `1440×900` Desktop), per-device screenshots, and DOM layout checks | `chrome_page { action: "responsive_audit" }` / `audit { mode: "responsive" }` with default 3-viewport sweep (`iphone_13`, `ipad`, `desktop`), per-viewport base64 screenshots returned as MCP `{ type: "image" }` blocks for Vision LLMs, and deterministic `finally` viewport cleanup |
| **`@modelcontextprotocol/server-puppeteer`** | `Emulation.setDeviceMetricsOverride`, `Emulation.setTouchEmulationEnabled`, mobile/tablet DPR & orientation | `DEVICE_PRESETS` (10 presets including `vivo_v2417a` `420×933 @3x`, `iphone_se`, `iphone_13`, `iphone_15_pro_max`, `pixel_8`, `ipad`, `ipad_pro`, `laptop`, `desktop`, `desktop_fhd`), `emulate_device`, `emulate_devices_list`, and `landscape: true` support |
| **`@browserbasehq/mcp-server-browserbase` & Stagehand** | Multi-resolution matrix sweeps & structured AI layout diagnostics | `DEVICE_SUITES` (`default_3`, `mobile_suite`, `full_matrix`), `layoutProbeExpr` shared between `auditUiUx` and `auditResponsive`, and auto-generated CSS `@media (max-width: ...)` patches (`cssFixes`) |
| **`responsively-org/responsively-app` & Polypane** | Synchronized scroll, click, and input mirroring across multiple device viewports | `chrome_page { action: "emulate_sync_mirror" }` / `emulate { action: "sync_mirror" }` mirroring scroll ratio (`scrollRatioY`), clicks (`selector`), and inputs (`selector`, `value`) across multiple open tabs |

## 3. Deliverable Matrix (`T115` – `T120`)

1. **`T115` — Device Emulation Presets (`lib/tools-extras.js`)**:
   - `DEVICE_PRESETS` (10 built-in presets + aliases `mobile`, `tablet`, `vivo`, `fhd`), `DEVICE_SUITES` (`default_3`, `mobile_suite`, `full_matrix`), `resolveDevicePreset(spec, landscape)`.
   - `emulate { action: "devices_list" }` & `emulate { action: "device", device, landscape }`.
2. **`T116` — Multi-Screen Responsive Matrix Audit (`lib/tools-extras.js`, `lib/auth.js`)**:
   - `audit { mode: "responsive", suite, devices, viewports, captureScreenshots, format }` sweeping up to 8 viewports sequentially, running `layoutProbeExpr(w, h, mobile)` to detect `HORIZONTAL_OVERFLOW` (`overflow-x`), `ELEMENT_OVERLAP`, `BROKEN_MENU`, `CLIPPED_TEXT`, `TINY_TOUCH_TARGET`, and `DISTORTED_IMAGE`, generating `cssFixes` (`@media (max-width: Wpx)`), capturing base64 screenshots per viewport, and restoring `Emulation.clearDeviceMetricsOverride` in `finally`.
3. **`T117` — Custom & Vivo V2417A Physical Device Parity**:
   - Native `vivo_v2417a` (`420×933 @3x` mobile touch) preset matching the physical Vivo device under test, plus arbitrary custom `{ id, width, height, deviceScaleFactor, mobile }` objects.
4. **`T118` — Responsively-Style Multi-Tab Interaction Mirroring (`emulate_sync_mirror`)**:
   - `emulate { action: "sync_mirror", targetTabIds, mirrorAction: "scroll" | "click" | "input", scrollRatioY, selector, value }`.
5. **`T119` — Control Center V4.2 One-Click Responsive Inspector (`popup.*`, `background.js`, `lib/popup-helpers.js`)**:
   - `#inspect-responsive` (`✦ Đa màn hình (3x)`) button in `#panel-tools`, wired to `formatResponsiveSummary`.
6. **`T120` — Vision-LLM MCP Server Bridge & 50 OpenCode Subagents (`mcp/src/index.js`, `scripts/agents-phase-c.mjs`)**:
   - `responsive_audit`, `emulate_device`, `emulate_devices_list`, `emulate_sync_mirror` in `PAGE_ACTIONS`, multi-viewport `{ type: "image" }` content blocks in `call()`, and 50 OpenCode subagents (`+responsive-matrix-engineer`, `+multiscreen-sync-architect`).
