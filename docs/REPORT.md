# Report — OpenCode Browser Control v2

> Sinh tu dong boi `scripts/orchestrator.mjs report` luc 2026-10-28T10:55:09.922Z.

## Ket qua gate

**PASS** — 12/12 gate, 2026-10-28T10:55:09.361Z

| Gate | Ket qua | Chi tiet |
|---|---|---|
| manifest | PASS | MV3, least privilege, popup + icons |
| files | PASS | 41 modules present |
| parse | PASS | 65 JS files parse |
| mv3-constraints | PASS | no dynamic import / top-level await / eval |
| contract | PASS | 47 tools, 47 mapped actions, 3 views in sync |
| docs | PASS | README tool count = 47 |
| agents | PASS | 62 OpenCode subagents + registry |
| skill | PASS | agent skill pack present |
| size-budget | PASS | lib/*.js gzip 123.4KB / 128KB; total lib gzip 259.3KB / 260KB; raw 881.7KB; largest 235.0KB |
| secrets | PASS | no credentials in shipped code |
| tests | PASS | 636 passed |
| bridge-security | PASS | origin + token rejection verified against a real bridge |

## Task

| ID | P | Role | Trang thai | Task |
|---|---|---|---|---|
| T00 | P0 | qa | done | Baseline: do bang so lieu tren extension dang chay |
| T01 | P0 | implementer | done | Ref on dinh + kho snapshot tach theo tung IDE |
| T02 | P0 | implementer | done | Snapshot v2: thu tu tai lieu, khong box, phan trang, diff |
| T03 | P0 | implementer | done | Dialog + cho load that (khong sleep mo) |
| T04 | P0 | implementer | done | Loi co ma (E_*) + hint hanh dong duoc |
| T05 | P0 | implementer | done | Ban phim dung vat ly: code/keyCode/text |
| T06 | P0 | implementer | done | Sua tabs_activate dung windowId |
| T07 | P1 | implementer | done | Upload file + network/console ro rang hon |
| T08 | P1 | implementer | done | Popup chan doan + icon + giam quyen |
| T09 | P0 | security | done | Bridge: chan Origin, token, clientId, bo relay fallback hong |
| T10 | P0 | qa | done | Gate + test + contract test tu dong |
| T11 | P0 | qa | done | Live regression tren DrawSI + 2 IDE client |
| T12 | P1 | reviewer | done | README + bao cao + AGENTS.md dong bo voi code |
| T13 | P3 | architect | done | Iframe/OOPIF: ref dang f<frame>e<n> |
| T14 | P3 | implementer | done | Download: Page.setDownloadBehavior + liet ke file |
| T15 | P3 | implementer | done | Network body + mock response |
| T16 | P1 | implementer | done | Selector + element screenshot |
| T17 | P1 | implementer | done | wait_for networkIdle |
| T18 | P1 | architect | done | Mo rong doi agent + skill pack cho agent su dung tool |
| T19 | P2 | release | done | CI + dong goi zip |
| T20 | P2 | qa | done | Benchmark snapshot/action |
| T21 | P3 | security | done | downloads: tuy chon contentSettings de bo prompt |
| T22 | P1 | implementer | done | PDF + emulation + audit + highlight + HAR |
| T23 | P1 | architect | done | Mo rong doi agent len 14 + cap nhat skill |
| T24 | P2 | architect | done | Trace & replay vong thao tac |
| T25 | P3 | qa | done | Visual regression: so sanh screenshot theo vung |
| T26 | P1 | architect | done | Mo rong doi agent len 18 + skill trace/visual |
| T27 | P1 | qa | done | Live verification v2.3 + download regression |
| T28 | P2 | implementer | done | Actionability retry co dieu kien (self-healing) |
| T29 | P3 | architect | done | Xuat trace theo OpenTelemetry GenAI (JSON/OTLP) |
| T30 | P1 | architect | done | Tach tools.js de co headroom 64KB |
| T31 | P1 | implementer | done | Actionability wait: visible/enabled/stable |
| T32 | P2 | implementer | done | Self-healing selector theo role/name (opt-in) |
| T33 | P1 | qa | done | Agent evaluation harness: 10 scenario + pass@1/latency |
| T34 | P2 | implementer | done | Ref hint cache de self-heal khong can healRole/Name |
| T35 | P3 | architect | done | Actionability policy preset cho agent |
| T36 | P2 | qa | done | Eval scenario library + custom task JSON |
| T37 | P3 | architect | done | Policy auto-tuning fast/default/strict tu eval |
| T38 | P1 | implementer | done | Assert/verify UI sau action |
| T39 | P2 | implementer | done | Post-action settle: DOM/network on dinh sau click/type |
| T40 | P3 | implementer | done | Visual diff mask vung dong |
| T41 | P2 | qa | done | Scenario library: SPA/iframe/download presets |
| T42 | P3 | architect | done | Trace replay executor dry-run co xac nhan |
| T43 | P1 | architect | done | Capability manifest + MCP annotations |
| T44 | P1 | implementer | done | Assert network/console/url |
| T45 | P1 | architect | done | Tab lease cho multi-agent |
| T58 | P0 | qa | done | Live harness accepts the current v2 protocol line |
| T51 | P0 | webmcp-engineer | done | WebMCP discovery and guarded call through CDP |
| T52 | P1 | workflow-engineer | done | Multi-tab workflow with logical tab names |
| T53 | P1 | forms-engineer | done | Advanced forms: contenteditable, date/time, drag-drop, multi-file, paste |
| T54 | P2 | network-engineer | done | WebSocket/SSE capture and HAR replay without real requests |
| T55 | P1 | visual-state-engineer | done | Visual baselines in storage.session + mask rects |
| T56 | P1 | accessibility-engineer | done | Advanced accessibility audit with reproducible evidence |
| T57 | P2 | performance-benchmarker | done | Incremental snapshot cache and latency budget |
| T59 | P1 | release-verifier | done | Release guard: package, SHA-256, version/changelog/live evidence |
| T60 | P1 | performance-benchmarker | done | Replace the raw lib budget with a gzip/package budget |
| T61 | P0 | security | done | Phase B audit P1/P2 security hardening |
| T62 | P1 | webmcp-engineer | done | WebMCP live origin-trial validation |
| T63 | P1 | visual-state-engineer | done | T55 real worker-restart visual persistence |
| T64 | P1 | selector-healing-engineer | done | Persist or stabilize self-heal hints across service-worker restart |
| T65 | P1 | architect | done | UI/UX Control Center V3: dual-mode dashboard, trace studio, WebMCP/network inspector, theme system |
| T66 | P1 | qa | done | Live UI/UX Control Center V3 browser dogfooding & 100/100 A11y audit verification |
| T67 | P0 | security | done | Security hardening (B-13, B-14, B-15) & session-backed TabLeases across MV3 service worker restarts |
| T68 | P1 | architect | done | Control Center V3 Policy Dry-Run Simulator & Interactive Workflow Scenario Studio |
| T69 | P1 | performance-benchmarker | done | Gzip size-budget headroom optimization (<121 KB / 128 KB) |
| T70 | P1 | architect | done | Agent & Skill Pack v3 synchronization for Phase C, Control Center V3, and Codex Parity |
| T71 | P1 | release-verifier | done | Live Chrome verification, V3 UI dogfooding, and v2.17.0 release packaging |
| T72 | P0 | implementer | done | OpenAI Codex @Chrome (control-chrome) full browser control parity |
| T73 | P0 | architect | done | MCP Server Zod inputSchema & runtime bridge directory synchronization for Phase C & Codex Parity |
| T74 | P0 | implementer | done | Human-like pointer trajectory, typing cadence, scroll physics & mobile touch gestures |
| T75 | P0 | implementer | done | Bot challenge & CAPTCHA QA widget detection, test-mode solver, and HITL handoff |
| T76 | P0 | implementer | done | Multi-app auth state detector, RFC 6238 TOTP generator, and CDP WebAuthn virtual passkey |
| T77 | P1 | performance-benchmarker | done | QA Performance & Core Web Vitals audit (mode=performance) |
| T78 | P1 | architect | done | Control Center V3.5 active tab Performance & Auth/Bot inspectors |
| T79 | P1 | architect | done | MCP Server Zod schemas, capabilities manifest, Skill Pack v3.5 & gzip size-budget optimization |
| T80 | P0 | release-verifier | done | Live Chrome verification (test/live/phase-d.mjs) & v2.18.0 release packaging |
| T81 | P1 | implementer | done | Actionable Selector Diagnostics (B-17 Fuzzy Suggestions) & Screenshot-on-Error |
| T82 | P1 | implementer | done | Complex 5-Archetype Challenge Solver Part 1: Overlay Dismiss, Horizontal Slider & Press-and-Hold |
| T83 | P1 | implementer | done | Complex 5-Archetype Challenge Solver Part 2: Visual Grid 2-Stage Agentic Loop |
| T84 | P1 | implementer | done | Set-of-Mark (SoM) Visual Grounding (screenshot annotate: true) & Post-Action autoScreenshot |
| T85 | P1 | architect | done | Control Center V3.6 Polish (Clear Last Error Banner), MCP Schemas & Skill Pack v3.6 |
| T86 | P0 | release-verifier | done | Live Chrome E2E Verification (test/live/phase-e.mjs) & v2.19.0 Release Packaging |
| T87 | P1 | implementer | done | Gzip Size-Budget Compaction (lib/*.js < 120 KB Gzip) |
| T88 | P1 | implementer | done | Universal Multi-Algorithm TOTP/HOTP, otpauth:// URI Parser, Split-Digit Fill & OTP Extractor |
| T89 | P1 | implementer | done | 7-Archetype Challenge Solver: Rotation (rotate) & Text/Math CAPTCHA (text_captcha) |
| T90 | P1 | implementer | done | Multi-App Storage & PWA Inspector (audit mode='storage') + Enhanced auth_state |
| T91 | P1 | architect | done | Control Center V3.7 (#inspect-storage), MCP Schemas, Skill Pack v3.7 & Unit Suite (test/unit/phase-f.test.mjs) |
| T92 | P0 | release-verifier | done | Live Chrome E2E Verification (test/live/phase-f.mjs) & v2.20.0 Release Packaging |
| T93 | P1 | stealth-fingerprint-engineer | done | CDP Stealth & Anti-Fingerprint Emulation + audit mode='fingerprint' |
| T94 | P1 | captcha-sandbox-engineer | done | 9-Archetype Challenge Solver (coordinates & token_inject) + Universal OOPIF/Shadow Target Resolution |
| T95 | P1 | human-physics-engineer | done | Android MotionEvent Biometric Touch Physics (force, radiusX/Y, twist, tiltX/Y) |
| T96 | P1 | ui-control-center-builder | done | Control Center V3.8 (#inspect-stealth) & 42 OpenCode Subagents |
| T97 | P1 | extension-integrator | done | MCP Schema Sync, Unit Tests, Skill Pack v3.8 & Gate Verification |
| T98 | P0 | release-verifier | done | Live Chrome Multi-Hub & Official Sandbox Benchmark (test/live/phase-g.mjs) & v2.21.0 Release Packaging |
| T99 | P1 | diagnostics-root-cause-engineer | done | 4-Layer Root-Cause Error Engine & History Ring Buffer |
| T100 | P1 | structured-extraction-engineer | done | Structured Multi-Mode Page Extraction (read_text: markdown, tables, links, forms, structured) |
| T101 | P1 | diagnostics-root-cause-engineer | done | Unified QA Flight Recorder & Page Diagnostics (audit mode='diagnostics') |
| T102 | P1 | ui-control-center-builder | done | Control Center V3.9 Red Root-Cause Error Banner, #inspect-diag & 44 OpenCode Subagents |
| T103 | P1 | extension-integrator | done | MCP Schema Sync, Unit Tests, Skill Pack v3.9 & Gate Verification |
| T104 | P0 | release-verifier | done | Live Chrome E2E Verification (test/live/phase-h.mjs) & v2.22.0 Release Packaging |
| T105 | P1 | extension-integrator | done | AST-Safe Gzip Optimization & Headroom Recovery |
| T106 | P0 | extension-integrator | done | Zero Focus Stealing (B-18) & Smart Tab Reuse / Client Working Tab Binding (B-19) |
| T107 | P1 | selector-self-healing-engineer | done | Semantic Self-Healing Selector Engine (heal: true on click & type) |
| T108 | P1 | diagnostics-root-cause-engineer | done | Deep Challenge Parameter Extractor (inspect_params) & Post-Action Delta Diagnostics (audit mode='delta') |
| T109 | P1 | workflow-codegen-architect | done | Trace-to-Workflow & Playwright Codegen Exporter + Control Center V4.0 & 46 Subagents |
| T110 | P0 | release-verifier | done | Live Chrome Zero-Focus-Steal E2E Verification (test/live/phase-i.mjs) & v2.23.0 Release Packaging |
| T111 | P1 | ui-ux-visual-critic | done | UI/UX Visual Layout Critic (audit mode='ui_ux') |
| T112 | P1 | cdp-engineer | done | Background Full-Page Screenshot (screenshot fullPage: true via Page.startScreencast) |
| T113 | P1 | product-evolution-pm | done | Smart Tab Hygiene & Duplicate/Blank Tab Cleanup (cleanup_duplicates) |
| T114 | P0 | release-verifier | done | Control Center V4.1 Bento UI, Command Palette & v2.24.0 Release Packaging |
| T115 | P1 | responsive-matrix-engineer | done | Device Emulation Presets & Orientation Engine (emulate device / devices_list) |
| T116 | P0 | responsive-matrix-engineer | done | Multi-Screen Responsive Matrix Audit & CSS @media Fix Generator (audit mode='responsive') |
| T117 | P1 | responsive-matrix-engineer | done | Custom Viewport & Vivo V2417A Responsive Sweep |
| T118 | P1 | multiscreen-sync-architect | done | Responsively-Style Multi-Tab Synchronized Mirroring (emulate sync_mirror) |
| T119 | P1 | ui-ux-visual-critic | done | Control Center V4.2 Responsive Inspector & Shadow DOM HUD Overlay |
| T120 | P0 | release-verifier | done | Vision-LLM Multi-Viewport Image Blocks in MCP Server & v2.25.0 Release |
| T121 | P0 | cross-platform-os-engineer | done | Universal Cross-OS & Multi-Platform Device Matrix (25+ OS/Devices & 35+ Aliases) |
| T122 | P1 | cross-platform-os-engineer | done | CDP Cross-OS User-Agent Client Hints, Safe-Area Insets & Input-Mode Emulation |
| T123 | P1 | cross-platform-os-engineer | done | 16-OS Cross-Platform Matrix Audit (audit mode='os_matrix') |
| T124 | P0 | autonomous-qa-tester | done | Unified 6-Stage Autonomous QA Tester Engine (audit mode='auto_qa') |
| T125 | P1 | release-verifier | done | Control Center V4.3 6-Card Cross-OS Matrix & 52 OpenCode Subagents (v2.26.0) |
| T126 | P0 | extension-architect | done | AST & Module Offload Gzip Optimization (lib/*.js gzip < 118 KB, >11 KB Headroom) |
| T127 | P0 | css-autofix-engineer | done | Live CDP CSS Patch Injection & Rollback Engine (emulate css_patch / css_patch_clear) |
| T128 | P0 | css-autofix-engineer | done | 4-Stage Closed-Loop Autonomous Self-Healing CSS Fixer (audit mode='auto_fix') |
| T129 | P1 | visual-diff-healer | done | Self-Healing Auto-QA Integration (audit mode='auto_qa' with autoFix: true) |
| T130 | P0 | release-verifier | done | Control Center V4.4 Auto-Fix CTA, 54 OpenCode Subagents & v2.27.0 Release Packaging |
| T131 | P0 | claude-parity-architect | done | Unified Computer Use Action Dispatcher (emulate action='computer', 15 Claude Actions) |
| T132 | P0 | claude-parity-architect | done | Screenshot Region Zoom/Scale, Session Image Store & Sequential browser_batch |
| T133 | P0 | gif-storyboard-engineer | done | Pure-JS Animated GIF89a Creator & Visual Overlay Engine (gif_creator) |
| T134 | P0 | prompt-injection-defender | done | Prompt Injection Defense, Unicode Sanitizer & JS/Network Secret Scrubber |
| T135 | P1 | claude-parity-architect | done | Interactive Plan Approval & Domain Transition Guard (update_plan) |
| T136 | P0 | claude-parity-architect | done | In-Page Agent Visual Indicator (Glow Border + SVG Phantom Cursor + Stop Pill + Hide-Before-Capture) |
| T137 | P1 | shortcuts-workflow-curator | done | Saved /command Shortcuts, Scheduled Workflows & upload_file via imageId/Coordinate Drop |
| T138 | P1 | ui-ux-designer | done | Control Center V4.5 UI: Glow Toggle, Guard Scan, GIF Storyboard & /command Palette |
| T139 | P1 | extension-architect | done | 58 OpenCode Subagents Expansion & MCP Bridge v2.28.0 Sync |
| T140 | P0 | release-verifier | done | Reusable Lessons-Learned Playbooks, 12/12 Gates & v2.28.0 Release Verification |
| T141 | P0 | ai-chat-orchestrator | done | Prompt 1: Reverse-Engineer ChatGPT/Codex & Claude Extensions (Google Workspace & Side-Chat Protocols) |
| T142 | P0 | ai-chat-orchestrator | done | Prompt 2: Master Architecture Plan (docs/PLAN-v2.29.md) & @tab Mentions Search Engine |
| T143 | P0 | oauth-provider-linker | done | Prompt 3: Multi-Provider AI Client & API Key Vault (Gemini AIza*/AQ.*, OpenAI, Claude, OpenRouter) |
| T144 | P1 | oauth-provider-linker | done | Prompt 4: OAuth & Web-Session Account Linker (CODEX_WORK_SIDE_PANEL_AUTH_STATE Parity) |
| T145 | P1 | office-doc-ppt-specialist | done | Prompt 5: Word / Google Docs / Rich-Text Co-Pilot (word_edit & .DOC WordprocessingML Exporter) |
| T146 | P1 | office-doc-ppt-specialist | done | Prompt 6: PowerPoint / Google Slides Presentation Studio (ppt_create & Interactive Deck Viewer) |
| T147 | P1 | web-research-synthesizer | done | Prompt 7: Deep Web Reader & Executive Summary Synthesizer (web_read) |
| T148 | P0 | ai-chat-orchestrator | done | Prompt 8: Autonomous Multi-Step Chat Agent Loop (runAiChatTurn) & 10-Prompt Chained Loop Engine (runPromptChainLoop) |
| T149 | P1 | ui-ux-designer | done | Prompt 9: Control Center V5.0 AI Chat & Productivity Co-Pilot Studio UI |
| T150 | P0 | release-verifier | done | Prompt 10: 62 OpenCode Subagents, MCP v2.29.0 Sync, Lessons-Learned Playbook & Release Verification |
| T151 | P0 | release-verifier | done | M02/M03 release integrity: v2.30.0, 609 tests, .mjs secret/size gates, package verification |
| T152 | P0 | release-verifier | done | P1 runtime integration (M02/M03) + P2 ai-studio split + CAPTCHA/Turnstile live sandbox |
| T153 | P0 | release-verifier | done | CAPTCHA automation: 2captcha API solver, vision-LLM OOPIF grid loop, resilient Cloudflare managed-challenge click |
| T156 | P0 | release-verifier | done | Host-LLM vision loop: challenge_shot downloads PNG + challenge_answer tiles, real 2captcha demo evidence |
| T157 | P0 | release-verifier | done | Generic vision shot for any vendor: challengeRect/selector, real MTCaptcha/Turnstile/GeeTest/KeyCAPTCHA evidence |
| T158 | P0 | release-verifier | done | Pixel/template GeeTest slider offset probe and real vendor test expansion |

## Vong lap gan nhat

- 2026-10-28T09:56:18.081Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-28T08:23:44.379Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-28T07:27:36.592Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-28T07:25:51.431Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-27T20:35:59.515Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-27T20:35:35.763Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-27T19:46:51.618Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-26T21:30:33.844Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-26T21:29:35.456Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-26T20:05:51.867Z — **report** -: d:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-26T17:51:22.947Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md
- 2026-10-26T07:24:55.974Z — **report** -: D:\Tools\opencode-chrome-extension\docs\REPORT.md

## Live test

# Live results - 2026-10-24/25

## T53 - Advanced forms (branch `feat/t53-forms`, runtime v2.15.0)

- **Unit/gate:** 453 test pass (26 test moi trong `test/unit/forms.test.mjs`),
  12/12 gate, 47 tool (khong them tool/quyen).
- **Live `test/live/forms.mjs`** (fixture `127.0.0.1:5193`, extension dang load
  la v2.15.0 nen chi phan nao da co tren build moi duoc tinh PASS):
  - PASS `set_value` text (`applied=Nguyen`).
  - PASS date: `2026-10-25` duoc browser chap nhan, co `input` + `change`.
  - PASS multi-file: 2 file vao `FileList` (`a.txt`, `b.txt`, tong 9 byte).
  - PASS `fill_form` text + time (2/2 field).
  - PARTIAL contenteditable: value duoc set nhung thieu `beforeinput` + `blur`
    (v2.15 dung `el.textContent`). Branch: select-all + `Input.insertText` +
    `change`/`blur` + assert text (unit evidence).
  - PARTIAL `click dragTo`: v2.15 bo qua tham so (`via=dom`, drag log rong).
    Branch: `DragEvent` + `DataTransfer`, `E_UNSUPPORTED` neu khong
    `preventDefault` dragover.
  - PARTIAL `type paste`: v2.15 bo qua `paste` (`via=insertText`, khong co event
    `paste`). Branch: `ClipboardEvent` + insert bang input that, khong clipboard
    permission.
  - PARTIAL invalid date: v2.15 tra `applied=""` (browser xoa value) ma khong
    loi. Branch: `E_BAD_ARGS` + `field`.
  - Tong: **5 PASS, 4 PARTIAL, 0 FAIL**. PARTIAL duoc ghi ro, khong danh dong
    nhu PASS; branch chua duoc load nen khong claim live cho duong moi.

## T52 - Multi-tab workflow (branch `feat/t52-multi-tab`, runtime v2.14.0)

- **Unit/gate:** 328 test pass, 12/12 gate.
- **Live `test/live/workflow-tabs.mjs`:** PASS trên extension v2.14.0 (Chrome 155):
  - 2 tab logic (`login`, `app`) map đúng; 6/6 step (`#login` chỉ ở tab login,
    `#load` chỉ ở tab app).
  - Scenario lỗi: `FAIL tab "app" step 2 (assert): E_ASSERTION_FAILED` — đúng tab
    logic + số thứ tự step.
  - Cleanup đóng 4 tab runner tạo (2 lượt), tab sentinel có sẵn vẫn mở.
- **Scenario library `--all`:** 5/5 file, 18 step (thêm `bench/scenarios/tabs.json`).
- **Ghi chú:** extension đang load là v2.14.0, không reload worktree; T52 chỉ sửa
  Node runner + helper thuần trong `lib/workflow.js`, không đổi quyền/tool.

## v2.13.0 — Phase A: scenario, capabilities, lease, assert kinds, replay

- **Unit/gate:** 227 test pass, 12/12 gate, 43 tool, 23 subagent.
- **Live v2.13.0 (Chrome 155): 23/23 PASS**
  - capability manifest: 43 tool, protocol 2, `tabs_lease` risk write
  - assert network status 200, console error `live-console-error`, url hiện tại
  - trace replay: dry-run 2 executable; execute 2/2, destructive confirm
  - settle/actionability/self-heal/OTel/visual vẫn xanh
- **Scenario library:** 4/4 file, 12 step (login, spa-fetch, iframe-frame,
  download-file).
- **Tab lease live:** 2 WebSocket client; owner thao tác được, client khác
  `E_TAB_LEASED`, unlease mở quyền.
- **Eval:** 10/10, 31 calls, p50 31ms, p95 1273ms.
- **Download:** complete, `oc-v22-1792873792598.txt`.
- **Package:** `dist/opencode-browser-control-v2.13.0.zip`.

## v2.12.0 — Settle + visual mask

- **Unit/gate:** 207 test pass, 12/12 gate, 41 tool, 23 subagent.
- **Live v2.12.0 (Chrome 155): 20/20 PASS**
  - settle `waitedMs=189`, stable=true
  - visual mask `#clock`: mask=1, changed=**0** dù clock đổi
  - assert/actionability/self-heal/OTel/visual vẫn xanh
- **Eval:** 10/10, 31 calls, p50 16ms, p95 672ms.
- **Download:** complete, `oc-v22-1792871615404.txt`.
- **Mask:** ẩn cả baseline/compare; mask khác baseline → `E_BAD_ARGS`.

## v2.11 harness — Scenario JSON + policy eval

- **Unit/gate:** 203 test pass, 12/12 gate, 41 tool, 23 subagent.
- **Scenario JSON:** `login-form` **4/4 step** (set_value ×2, click, assert).
- **Policy eval:** fast/default/strict đều **10/10**.
  - p50: fast 266ms, default 20ms, strict 46ms
  - p95: fast 2908ms, default **472ms**, strict 972ms
  - recommendation: **default** (không đổi default).
- **Extension runtime:** v2.10.0 (không đổi code extension trong T36/T37).

## v2.10.0 — Assert/verify UI

- **Unit/gate:** 203 test pass, 12/12 gate, 41 tool, 23 subagent.
- **Live v2.10.0 (Chrome 155): 18/18 PASS**
  - assert visible/text/count `#hero` PASS
  - assert text sai → `E_ASSERTION_FAILED` sau 150ms
  - actionability, self-heal cache, retry, OTel, visual vẫn xanh
- **Eval harness:** 10/10 = pass@1 100%; 31 calls; p50 **14ms**, p95 **570ms**.
- **Download regression:** complete,
  `oc-v22-1792866392008.txt`, body `downloaded-v22`.

## v2.9.0 — Actionability preset + Agent eval harness

- **Unit/gate:** 200 test pass, 12/12 gate, 40 tool, 22 subagent.
- **Live v2.9.0 (Chrome 155): 16/16 PASS**
  - actionability `policy=fast`, `waitedMs=50`, stable=true
  - self-heal cache `source:"cache"`, retry/OTel/visual vẫn xanh
- **Agent eval harness (10 scenario): 10/10 = pass@1 100%**
  - 30 tool calls; p50 **11ms**, p95 **718ms**
  - scenario: snapshot/click, find, form, SPA wait, iframe, self-heal,
    network HAR, visual diff, download, trace OTel
- **Download regression:** complete,
  `oc-v22-1792865479574.txt`, body `downloaded-v22`.

## v2.8.0 — Ref hint cache tự động self-heal

- **Unit/gate:** 197 test pass, 12/12 gate, 40 tool, 22 subagent.
- **Live v2.8.0 (Chrome 155): 16/16 PASS**
  - self-heal explicit: ref `e999999` → button `OK`, matches=1
  - **self-heal từ cache**: snapshot ref `e15`, reload, `selfHeal:true` →
    `source:"cache"`, button `OK`
  - actionability `waitedMs=56`, stable=true
  - OTel 2 spans, visual diff 47.254 px, trace generation 7
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792864995831.txt`, body `downloaded-v22`.
- **An toàn:** hint chỉ role/name + URL, TTL 10 phút, không text/cookie/token;
  khác URL hoặc nhiều match → dừng.

## v2.7.0 — Self-heal theo role/name

- **Unit/gate:** 193 test pass, 12/12 gate, 40 tool, 22 subagent.
- **Live v2.7.0 (Chrome 155): 15/15 PASS**
  - self-heal ref `e999999` → button `OK`, `matches=1`, click thành công
  - actionability `waitedMs=53`, stable=true
  - retry exhaustion, OTel 2 spans, visual diff 47.254 px vẫn xanh
  - trace generation 5, 1 destructive
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792863288677.txt`, body `downloaded-v22`.
- **An toàn:** 0 match → `E_REF_NOT_FOUND`; >1 match → `E_AMBIGUOUS`,
  không click; chỉ chạy khi `confirmRetry`.

## v2.6.0 — Actionability wait

- **Unit/gate:** 189 test pass, 12/12 gate, 40 tool, 18 subagent.
- **Live v2.6.0 (Chrome 155): 14/14 PASS**
  - `click` + `waitActionable`: `waitedMs=53`, `stable=true`
  - `confirmRetry`: `retryAttempts=1`; exhaustion metadata đúng
  - OTel: 2 spans, traceId 32 hex; visual diff 47.254 px
  - PDF/emulation/offline/audit/highlight/HAR/trace/downloads vẫn xanh
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792862845219.txt`, body `downloaded-v22`.
- **An toàn:** mặc định `waitActionable=false`; timeout trả
  `E_NOT_INTERACTIVE`, không retry sau dispatch.

## v2.5.0 — OTel GenAI export + self-healing retry

- **Unit/gate:** 187 test pass, 12/12 gate, 40 tool, 18 subagent.
- **Live v2.5.0 (Chrome 155): 13/13 PASS**
  - `click` + `confirmRetry` + selector: `retryAttempts=1`, `retried=false`
  - retry exhaustion: `E_REF_NOT_FOUND ... [attempts=3 exhausted]`
  - `trace_otel`: 2 spans, traceId 32 hex, span name `tool.snapshot`
  - PDF/emulation/offline/audit/highlight/HAR/trace/visual vẫn xanh
  - trace: 3 entry, generation 4, 1 destructive
  - visual: 47.254 px, ratio 85.75%, settled=true
  - `downloads_auto_allow` → `setting:"allow"`
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792861534277.txt`, body `downloaded-v22`.
- **OTel privacy:** span chỉ có tool name/latency/status/generation/retry;
  không args, result, text, URL, cookie, token. Export offline, không gửi đi.

## v2.4.0 — Self-healing retry có điều kiện

- **Unit/gate:** 185 test pass, 12/12 gate, 40 tool, 18 subagent.
- **Live v2.4.0 (Chrome 155): 12/12 PASS**
  - `click` + `confirmRetry:true` + selector: `retryAttempts=1`, `retried=false`
  - retry exhaustion: selector sai → `E_REF_NOT_FOUND ... [attempts=3 exhausted]`
  - PDF/emulation/offline/audit/highlight/HAR/trace/visual vẫn xanh
  - trace: 3 entry, generation 4, 1 destructive
  - visual: 47.254 px, ratio 85.75%, settled=true
  - `downloads_auto_allow` → `setting:"allow"`
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792860857777.txt`, body `downloaded-v22`.
- **Retry unit:** 4 test cho `withRetry`; 5 test cho click/type (success,
  thiếu confirmRetry, đã dispatch, exhausted, type).
- **An toàn:** không retry `ref`, không retry sau khi effect bắt đầu; làm mới
  snapshot trước mỗi lần thử lại.

## v2.3.0 — Trace/replay plan + visual regression

- **Unit/gate:** 172 test pass, 12/12 gate, **40 tool**, **18 subagent**.
- **Live v2.3.0 (Chrome 155, extension reload): 10/10 PASS**
  - `pdf` OK (39.186 bytes, header `%PDF-`)
  - `emulate_viewport` 390x844; `emulate_network` offline; reset OK
  - `audit` score 95 (1 error — ảnh cố ý thiếu alt)
  - `highlight` ref `e12` + clear
  - `network_har` HAR 1.2
  - **trace**: 3 entry, snapshot generation **4**, plan có **1 destructive**,
    không lộ `live-secret`/`sid=live`
  - **visual**: baseline settled=true; đổi màu `#hero` → changed **47.254 px**,
    ratio **85.75%**, bbox `8,8 312x152`, có `diffBase64`
  - `downloads_auto_allow` → `setting:"allow"`
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792858049373.txt`, body `downloaded-v22`.
- **Reviewer fixes:** redaction payload (`text/value/fields/expression`),
  generation theo active-tab fallback, bỏ `traceAll` khỏi RPC, baseline
  stale-URL check, diff buffer chỉ tạo khi `includeDiff`, destructive allowlist.
  172 test pass sau fix; live 10/10 vẫn xanh.
- **Benchmark fixture 176 node:** cold p50 **46ms** (p95 61), diff p50
  **31ms** (p95 40), find p50 **30ms** (p95 33) — baseline v1 **2381ms**.
  (Fixture `bench/fixture-server.mjs`; v2.2 dùng trang DrawSI 176 node nên số
  liệu chỉ so trong cùng fixture.)
- **Bridge v2**: extension 2.3.0, kết quả có `browserId`/`browserLabel`.

## v2.2.0 — PDF/emulation/audit/highlight/HAR + full download permission

- **Unit/gate:** 140 test pass, 12/12 gate, 38 tool, 14 subagent.
- **Benchmark (Chrome 155, DrawSI):** cold p50 **96ms** (p95 126), diff p50
  **48ms** (p95 50), find p50 **44ms** — baseline v1 **2381ms**.
- **Live v2.2 (Chrome 155): 8/8 PASS**
  - `pdf` 214.608 bytes, header `%PDF-`
  - `emulate_viewport` 390x844 → `innerWidth/innerHeight` đúng; reset OK
  - `emulate_network` offline → `fetch` trả `offline`; reset OK
  - `audit` score 99 (0 error, 1 warning)
  - `highlight` ref `e22` + clear
  - `network_har` 20 entries HAR 1.2
  - `downloads_auto_allow` → `setting:"allow"`
  - **download qua `chrome.downloads`**: `complete`, file
    `C:\Users\Admin\Downloads\oc-v22-1792851817854.txt`, body `downloaded-v22`
- **Bridge v2 đã chạy** sau restart MCP: schema có `waitUntil`/`timeoutMs`,
  kết quả có `browserId`/`browserLabel`; clientId do bridge tự gán.

## v2.1.0 — iframe/OOPIF, selector, network, downloads

Môi trường: Windows, Cốc Cốc 152 (`oc644bf1376565`, extension 2.1.0), app test
`http://127.0.0.1:5173/` và 2 server tạm (`127.0.0.1:5181`,
`localhost:5182`).

### Kết quả

| Nhóm | Kết quả | Bằng chứng |
|---|---|---|
| OOPIF (cross-site iframe) | **4/4 PASS** | snapshot `f1`, click `f1e10` → server nhận `/hit`, `evaluate/read_text {frame:"f1"}` |
| Selector | **2/2 PASS** | `click {selector:"#top-btn"}` → `window.__top=1`; `screenshot {selector}` 309 B |
| Network | **3/3 PASS** | `network_body` = `REAL-BODY`; mock = `MOCKED-BY-EXTENSION`; `wait_for networkIdle` 328 ms |
| Download (API) | **1 lần PASS đầy đủ** | `oc-api-1792844738401.txt`, body `downloaded-content`; các lần sau bị Chrome multiple-download policy → `E_DOWNLOAD_BLOCKED` |
| Download (link) | INFO | Chrome giữ `in_progress` 20 s; extension báo policy, không treo |
| `tabs_close` | **bug found + fixed** | tab còn command CDP/download → `tabs.remove` treo; nay detach trước rồi mới đóng (test `tabs_close detaches…`) |

### Log tiêu biểu

```
PASS  snapshot sees OOPIF frame (f1)                22ms  {"frameCount":1,"nodes":18}
PASS  click inside OOPIF by f1 ref                 125ms  {"ref":"f1e10","via":"dom","hits":1}
PASS  frame= applies to evaluate/read_text           9ms  {"title":"clicked"}
PASS  click by CSS selector                         27ms  {"via":"dom","tag":"BUTTON"}
PASS  element screenshot by selector               144ms  {"bytes":309}
PASS  wait_for networkIdle                         330ms  {"elapsedMs":326,"inflight":0}
PASS  network body of a real request                48ms  {"requestId":"71448.73","body":"REAL-BODY"}
PASS  network mock replaces the server response     17ms  {"value":"MOCKED-BY-EXTENSION"}
INFO  download from a link (Chrome policy)                in_progress 20/20B
PASS  download a file via chrome.downloads        (một lần)  C:\Users\Admin\Downloads\oc-api-….txt
```

### Hạn chế môi trường (không phải lỗi extension)

Chrome/Cốc Cốc có **multiple-download bubble**: sau vài download liên tiếp,
mọi download mới bị giữ `in_progress` cho đến khi người dùng bấm Allow. Extension
trả `E_DOWNLOAD_BLOCKED` với hint thay vì treo. Với profile sạch, download qua
`chrome.downloads` hoàn tất và trả đường dẫn tuyệt đối (đã quan sát).

Sau nhiều lần reload + download prompt, service worker của 2 browser có thể bị
thay thế/ngắt kết nối (`bridge.superseded`). Cách khôi phục: `chrome://extensions`
→ **Reload** extension (hoặc khởi động lại browser). Đây là hành vi của bridge cũ
đang chạy; bridge v2 (sau restart MCP) có lock + `client.gone` + heartbeat.

---

## v2.0.0 — snapshot, multi-IDE

Môi trường: Windows, Chrome 155 (`oc082872e218b5`) + Cốc Cốc 152
(`oc644bf1376565`), extension **2.0.0**, app test `http://127.0.0.1:5173/`
(DrawSI — Design).

> Lưu ý: process MCP đang chạy được khởi động **trước** khi sửa `bridge.js`.
> Vì vậy các test live dưới đây gửi `clientId` thủ công (bridge cũ forward
> nguyên params). Sau khi restart OpenCode/MCP server, bridge v2 sẽ tự gán
> `clientId` và bật kiểm tra Origin/token.

## 1. Snapshot — trước / sau

| Phép đo | v1.0.0 (GitHub, 3898 node) | v2.0.0 (DrawSI, 178 node) |
|---|---|---|
| cold snapshot | **2381 ms** | **198 ms** (lần đầu) / 132 ms (lần sau) |
| số node hiển thị | 150 / 3898 (cắt, mất thứ tự) | 178 / 178, đúng thứ tự tài liệu |
| box mặc định | 150 lệnh `DOM.getBoxModel` | 0 (chỉ khi `includeBoxes:true`) |
| diff | không có | 132 ms, 1216 ký tự (so với 8875 ký tự full) |
| phân trang | không | `offset/maxNodes` + `nextOffset` |

Trên trang lớn hơn, chênh lệch còn lớn hơn vì v1 trả 150 node × 1 lệnh CDP.

## 2. Dev-server smoke (`test/live/dev-server.mjs`) — 21/21 PASS

```
PASS  bridge                                              2 browser: Chrome(oc082872), CocCoc(oc644bf1)
PASS  target browser                                      CocCoc (oc644bf1376565)
PASS  open scratch tab                             2373ms  waitedMs 2315
PASS  snapshot (cold)                               198ms  nodes 178, gen 1, full
PASS  snapshot (warm)                               132ms  diff, 1216 chars
PASS  snapshot preserves document order               0ms  textNodes 116, buttons 33, 115 text trước button cuối
PASS  snapshot pagination                           207ms  nextOffset 40
PASS  find returns ref + path                       867ms  ref e238
PASS  find rejects invalid regex without touching snapshot  193ms  generation 5 -> 6
PASS  click by ref                                  108ms  via dom, tag BUTTON
PASS  click rejects stale ref                         2ms  E_REF_NOT_FOUND (gen #6)
PASS  type into a real input (clear + slowly)        503ms  via keys, value "OCv2"
PASS  wait_for selector (visible)                     3ms  elapsed 0
PASS  wait_for timeout has code                     486ms  E_TIMEOUT sau 472ms
PASS  dialog is detected and handled               2051ms  E_DIALOG_OPEN -> accept -> evaluate 2
PASS  upload_file sets input.files                   83ms  files[0] = oc-upload.txt
PASS  console has url:line                            4ms  10 messages
PASS  network list does not crash                     4ms
PASS  screenshot jpeg                                61ms  57.552 bytes
PASS  status reports v2 protocol                      3ms  store 1 entry, version 2.0.0
PASS  multi-client ref isolation (live)             527ms  A: ref e701 -> alpha, index -> alpha; B index 0 -> zeta
```

Các lỗi thật được test này phát hiện và đã sửa trong lúc chạy:

1. **Dialog mở giữa command** trả `E_CDP_TIMEOUT` và làm treo mọi lệnh sau →
   nay trả `E_DIALOG_OPEN` + hint `handle_dialog`.
2. **Key event bị bỏ qua ở tab background** (nhưng `insertText` vẫn chạy) →
   `press_key`/`type slowly` tự `Page.bringToFront` và báo `activated:true`;
   có `activate:false` để nhận `E_TAB_BACKGROUND` thay vì “thành công giả”.
3. **Test snapshot cũ** giả định index `[0]`; v2 dùng `[ref=e…]`.

## 3. Multi-IDE + multi-browser (`test/live/multi-client.mjs`) — 13/13 PASS

```
PASS  both IDEs see the same browser list    oc082872=Chrome, oc644bf1=CocCoc
PASS  20 concurrent calls from 2 IDEs        20/20 ok in 16ms
PASS  browser= routes to distinct instances  Chrome 5 tab / CocCoc 5 tab
INFO  scratch tab                            tabId=667590539 in Chrome
INFO  IDE-A snapshot                         Alpha = e6
INFO  IDE-B snapshot                         Zeta  = e15
PASS  IDE-A ref still hits Alpha             ref=e6
PASS  IDE-A index resolves in its own store  index 1 -> Alpha
PASS  IDE-B index 0 is Zeta                  stores are independent
PASS  6 concurrent snapshots on one tab      all succeeded
PASS  tool results identify the browser      present
PASS  cross-browser tabId is rejected        E_TAB_CLOSED / No tab with id
```

### Trước khi sửa (cùng kịch bản, extension 1.0.0)

```
INFO  IDE-A snapshot                         [0] button "Alpha"
INFO  IDE-B snapshot                         [0] button "Zeta"
FAIL  stale ref from IDE-A hits the wrong element
      IDE-A's index 0 meant "Alpha" but the click hit "zeta"
```

Đây là bằng chứng trực tiếp cho câu hỏi “nhiều IDE có conflict không?”:
**có, và đã được sửa** bằng ref theo `backendNodeId` + store theo `clientId`.

## 4. Việc còn phải làm khi restart MCP server

- Bridge v2 tự gán `clientId` cho từng IDE (không cần client sửa).
- Bridge v2 đóng WebSocket có `Origin: http(s)` và kiểm tra pairing token nếu
  có `OPENCODE_CHROME_TOKEN` / `~/.opencode-chrome-token`.
- Sau restart, chạy lại 2 script trên để xác nhận không cần truyền `clientId`
  thủ công.


## T54 - network WS/SSE + HAR replay (`test/live/network-events.mjs`) - PARTIAL

Run 2026-10-25T09:50:30Z. Ket qua 2/8: fixture tab mo duoc, nhung Chrome dang
load extension ban cu (truoc T54), nen `network action=events` tra `E_BAD_ARGS`.
Day la **partial**, khong phai PASS cua T54.

```
INFO  target                         DrawSI Home (imported) oc10f7a8bbd2b8
PASS  open local fixture tab         1443ms  {"tabId":667593768,"url":"http://127.0.0.1:5191/"}
FAIL  capture WebSocket frames       3512ms  E_BAD_ARGS: action khong hop le: events.
FAIL  capture SSE events              739ms  E_BAD_ARGS: action khong hop le: events.
FAIL  events_clear empties buffers     10ms  E_BAD_ARGS: action khong hop le: events_clear.
FAIL  HAR replay serves recorded response with zero origin hits
                                             E_BAD_ARGS: action khong hop le: replay.
FAIL  replay blocks a request that is not in the HAR
                                             unmatched request was not blocked: ok:200
FAIL  replay_stop restores the real network
                                             E_BAD_ARGS: action khong hop le: replay_stop.

2/8 passed, 6 failed
```

Fixture local da chay dung: HTTP 127.0.0.1:5191 phuc vu page/SSE/api, WS
upgrade cung port; WS server nhan message va gui reply (xac nhan bang
connections/messages/replies). Chi thieu extension build co T54.

Bang chung co lap replay nam o unit test (FakeCdp + CdpManager that):
`Fetch.failRequest` cho request ngoai HAR, khong co `Fetch.continueRequest`,
va `test/live/network-events.mjs` se fail neu server hit counter tang khi
replay active.

