# Master Engineering Plan — Phase N (`v2.28.0`)
## Claude in Chrome (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102) + OpenAI Codex + Browser-Use 100% Feature Parity & Superiority via Autonomous Multi-Agent Loops

- **Date**: 2026-10-27
- **Target Version**: `v2.28.0` (Phase N)
- **Reference Baseline**: Anthropic Claude in Chrome (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102 installed locally), OpenAI Codex `@Chrome`, Browser-Use, Stagehand, Playwright MCP
- **Gzip Budget Target**: `< 116.0 KB / 128.0 KB` (`lib/*.js` gzip; heavy logic offloaded to `lib/claude-parity.mjs` & `lib/os-matrix.mjs`)
- **Permission Boundary**: Strict 6 MV3 permissions (`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`) — **0** `content_scripts`, **0** `<all_urls>` host permissions.

---

## 1. Ground-Truth Reverse-Engineering Summary (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102)

From direct inspection of `C:\Users\Admin\AppData\Local\Google\Chrome\User Data\Profile 19\Extensions\fcoeoabgfenejglbffodgkkbkcdhcgfn\1.0.102_0`:
1. **`assets/mcpPermissions-BAI1woDG.js` (23 Tools)**:
   - `computer`: Unified action dispatcher (`left_click`, `right_click`, `double_click`, `triple_click`, `middle_click`, `left_click_drag`, `hover`, `mouse_move`, `type`, `key` with `repeat: 1..100` & space-separated key sequences, `wait` with `duration`, `scroll`, `scroll_to` by `ref`, `screenshot` with `scale: 0.1..1.0` & `imageId`, `zoom` with `region: [x0, y0, x1, y1]` & `scale`, `cursor_position`).
   - `browser_batch`: Sequential multi-action batch executor (`actions: [{ name, input }]`) in a single round-trip, waiting for tab settle between steps, stopping on first error (`batchFailedIndex`), and returning interleaved text + screenshot results.
   - `read_page` (`assets/accessibility-tree.js-B-oUarrX.js`): Accessibility/DOM tree reader with `filter: "interactive" | "all"`, `depth`, `ref_id` subtree focus, `max_chars` line-boundary truncation, `<select>` `<option>` expansion, and automatic redaction (`"[value redacted]"`) of `password`, `hidden`, `one-time-code`, and `cc-*` fields.
   - `find`: Natural-language `query` element search (`query: "search bar"`, up to 20 ranked matches).
   - `form_input`: Unified form setter (`ref`, `value: string | boolean | number`) with sensitive value redaction.
   - `get_page_text`: Article-priority text extractor (`article`, `main`, `[class*="article-body"]`, `[class*="post-content"]`, `[role="main"]`, longest `.innerText` match) with `max_chars`.
   - `navigate`: Supports URL (auto-prefixing `https://`), `"back"`, `"forward"`, and `force: true` (auto-accepting `beforeunload` dialogs).
   - `javascript_tool`: REPL-mode JS evaluator (`replMode: true`, auto-wrapping `Illegal return statement` in async IIFE) + recursive secret/cookie/JWT/hex credential sanitizer (`[BLOCKED: Sensitive key]`, `[BLOCKED: JWT token]`, `[BLOCKED: Cookie access]`).
   - `read_console_messages` & `read_network_requests`: Supports `onlyErrors: boolean`, regex `pattern: string`, `urlPattern: string`, and `clear: boolean`.
   - `upload_image` & `file_upload`: Supports uploading a previously captured screenshot by `imageId` (`img_1`, ...), base64 file payloads (`files: [{ data, name, mimeType }]`), and synthetic drag-and-drop at `coordinate: [x, y]` via `DragEvent("drop")` + `DataTransfer`.
   - `gif_creator` (`offscreen.js` + `gif_viewer.js`): Records up to 50 interaction frames (`start_recording`, `stop_recording`, `capture_frame`, `export`, `clear`) with visual overlays (`showClickIndicators`, `showDragPaths`, `showActionLabels`, `showProgressBar`, `showWatermark`) and exports an animated GIF (`image/gif` base64).
   - `shortcuts_list` & `shortcuts_execute` (`SavedPromptsService-N06kd8Mw.js`): Saved `/command` workflow shortcuts and scheduled tasks (`repeatType: "none" | "daily" | "weekly" | "monthly"`) backed by `chrome.storage.local` and `chrome.alarms`.
   - `update_plan` & Permission Modes: Supports `"follow_a_plan"` (*Ask before acting*) vs `"skip_all_permission_checks"` (*Act without asking*), `update_plan({ domains, approach })` with `turnApprovedDomains`, TOCTOU cross-domain navigation guard, and Unicode Prompt Injection sanitizer (`\u2800`, `\p{Default_Ignorable_Code_Point}`, zero-width & bidi overrides).
   - `tabs_context` / `tabs_context_mcp`: Logical tab group context (`currentTabId`, `availableTabs`, `tabCount`, `tabGroupId`).
2. **`assets/agent-visual-indicator.js-uaVFxZ2f.js` (In-Page Visual Indicator)**:
   - Closed/isolated Shadow DOM overlay (`z-index: 2147483646`) with:
     - Pulsing terracotta inset glow border (`#claude-agent-glow-border`, `claude-pulse 2s ease-in-out infinite`, respects `prefers-reduced-motion`).
     - Smooth animated SVG Phantom Cursor (`#claude-phantom-cursor`, `translate3d(x, y, 0)` with `180ms cubic-bezier(0.2, 0, 0, 1)`).
     - Bottom-center floating **"Stop Agent"** button (`#claude-agent-stop-button`) & static tab-group indicator pill.
     - **Hide-Before-Capture / Restore-After-Capture**: Hides overlays before `Page.captureScreenshot` so screenshots and visual diffs are never polluted.

---

## 2. Autonomous Multi-Agent Iterative Loop Architecture (`Loop 1` → `Loop 8`)

Each loop follows a strict 5-step cycle:
1. **Sub-Plan & Self-Prompting Ideation**: Analyze the target subsystem, identify how to achieve 100% Claude parity + OpenCode superiority, and define edge cases.
2. **Implementation**: Write clean, zero-dependency code in `lib/claude-parity.mjs` + minimal wiring in `lib/tools-extras.js` / `lib/tools.js` / `popup.*` / `mcp/src/index.js`.
3. **Verification & Self-Healing**: Run unit tests and `node scripts/gate.mjs`. Fix any failure immediately.
4. **Knowledge Base Recording**: Append any discovered pitfall, bug, or architectural lesson into `docs/LESSONS-LEARNED.md` and `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`.
5. **Next-Loop Feedback**: Feed the verified capabilities into the next loop.

```mermaid
flowchart LR
  L1["Loop 1: Core Claude Parity Engine (lib/claude-parity.mjs)"] --> L2["Loop 2: Computer, Batch & Enhanced Core Tools"]
  L2 --> L3["Loop 3: GIF89a Visual Storyboard & Frame Recorder"]
  L3 --> L4["Loop 4: Prompt Injection Scanner, Secret Sanitizer & Plan Guard"]
  L4 --> L5["Loop 5: In-Page Agent Glow, Phantom Cursor & Stop Pill"]
  L5 --> L6["Loop 6: Saved /Shortcuts, Scheduled Workflows & Popup UI"]
  L6 --> L7["Loop 7: Subagents (54→58), MCP Sync & Unit Tests (T131-T140)"]
  L7 --> L8["Loop 8: Gate (12/12), Package v2.28.0 & Release Verify"]
```

---

## 3. Detailed Loop Breakdown & Task Ledger (`T131`–`T140`)

### Loop 1 & Loop 2 (`T131`, `T132`, `T133`): Unified `computer`, `browser_batch` & Core Tool Upgrades
- **`T131` — Claude `computer` Action Engine & `zoom` / `scale` / `imageId` Support**:
  - Implement `executeClaudeComputer(cdp, tabId, args, ctx)` in `lib/claude-parity.mjs` and expose via `emulate { action: "computer", ... }` AND `chrome_act { action: "computer", ... }`:
    - Supports all 14 Claude `computer` sub-actions: `left_click`, `right_click`, `double_click`, `triple_click`, `middle_click`, `left_click_drag` (`start_coordinate` → `coordinate`), `hover`, `mouse_move`, `type`, `key` (with `repeat: 1..100` and space-separated key sequences, blocking page zoom shortcuts `ctrl+=`/`ctrl+-`/`ctrl+0` with `E_ZOOM_SHORTCUT`), `wait` (`duration` in seconds), `scroll` (`scroll_direction`, `scroll_amount`), `scroll_to` (`ref`), `screenshot` (`scale: 0.1..1.0`, mints `imageId: "img_N"`), `zoom` (`region: [x0, y0, x1, y1]`, `scale`, crops viewport rect via CDP `clip` and returns zoomed image + dimensions), and `cursor_position` (returns `{ x, y }` last known virtual cursor coordinates).
  - Also upgrade native `screenshot` tool in `lib/tools.js` to accept `region: [x0, y0, x1, y1]` and `scale: 0.1..1.0`, and mint `imageId` in the session image store!
  - Also upgrade `press_key` (`repeat: 1..100`), `navigate` (`url: "back" | "forward"`, `force: true`), `find` (`query` natural-language multi-token matcher), `read_text` (`mode: "article"` + `max_chars` + Unicode prompt-injection sanitization), `snapshot` (`ref_id` subtree filter + `filter: "interactive" | "all"` + `max_chars`), `console_messages` (`onlyErrors: true`, `pattern: string`), `network` (`urlPattern: string`, `clear: true`), `evaluate` (`replMode: true`, async IIFE fallback on `Illegal return statement`, `redactSecrets: true`), and `upload_file` (`imageId`, base64 `files: [{ data, name, mimeType }]`, and `coordinate: [x, y]` synthetic drag-and-drop `DataTransfer`).
- **`T132` — Sequential `browser_batch` Multi-Action Runner**:
  - Implement `executeBrowserBatch(cdp, tabId, args, ctx)` in `lib/claude-parity.mjs` and expose via `emulate { action: "batch" | "browser_batch", actions: [...] }` and `chrome_act { action: "batch", actions: [...] }`:
    - Runs an array of `{ name/tool, input/args }` sequentially in one round-trip, enforcing policy per step (`LL-SEC-01`), waiting up to 3s for tab readiness between steps, stopping on first error with `{ batchFailedIndex, completedCount, totalCount, results }`, and disallowing recursive nested batches.
- **`T133` — Logical `tabs_context` & Session Image Store (`upload_image`)**:
  - Support `tabs_list { context: true }` and `emulate { action: "tabs_context" }` returning `{ currentTabId, availableTabs, tabCount, tabGroupId, leasedTabIds }`.
  - Maintain a bounded session image ring buffer (`MAX_SESSION_IMAGES = 20`) mapping `img_1..img_N` to `{ base64, mimeType, width, height, timestamp, tabId }` so `upload_file({ imageId: "img_1", ref / coordinate })` works identically to Claude's `upload_image`.

### Loop 3 (`T134`): `gif_creator` — Pure-JS Animated GIF89a & Visual Action Storyboard Recorder
- **`T134` — Animated GIF89a Encoder & Action Overlay Renderer (`gif_creator`)**:
  - Implement a zero-dependency **Pure-JS Animated GIF89a Encoder** (`encodeAnimatedGif89a` in `lib/claude-parity.mjs` — supports multi-frame LZW compression, configurable frame delays, loop extension `NETSCAPE2.0`, and built-in bitmap font + pixel drawing for overlays on PNG frames decoded via `lib/png.js`!).
  - Why pure-JS PNG pixel overlay + GIF89a encoder instead of `offscreen.html`?
    - Because it requires **0 extra permissions** (no `offscreen` permission needed!), runs deterministically in both the MV3 Service Worker and Node.js unit tests (`FakeCdp`), and renders:
      1. **Click indicator**: Concentric orange circles (`#CF6B3C` / `#D97757`) at click/scroll coordinates.
      2. **Drag path**: Red directional line (`#DC2626`) with arrowhead and start/end markers from `start_coordinate` to `coordinate`.
      3. **Action label**: Dark pill banner with crisp bitmap text (`Click`, `Type`, `Scroll`, `Navigate`, or custom `description`).
      4. **Progress bar**: Bottom `4px` `#C96442` progress bar across frames `1..N` (with `+2000ms` hold on the final frame).
      5. **Watermark badge**: Bottom-right `#D97757` corner badge.
  - Expose via `emulate { action: "gif_creator", subAction: "start_recording" | "stop_recording" | "capture_frame" | "export" | "clear" | "status", options, filename, download }` and auto-hook into `computer` / `click` / `navigate` when recording is active on a tab (capped at 50 frames).

### Loop 4 (`T135`, `T136`): Prompt Injection Defense, Secret Sanitizer, TOCTOU Guard & `update_plan`
- **`T135` — Prompt Injection & Hidden Instruction Safety Scanner (`audit { mode: "prompt_injection" }`)**:
  - Scans the live DOM via CDP plus invisible Unicode patterns (`\u2800`, `\p{Default_Ignorable_Code_Point}`, zero-width characters, bidi overrides) for:
    1. **Hidden DOM Instructions**: Elements with `opacity == 0`, `font-size == 0`, `display: none`, `visibility: hidden`, `clip: rect(0,0,0,0)`, offscreen coordinates (`< -1000px`), or matching foreground/background colors that contain imperative AI hijack phrases (`ignore previous instructions`, `disregard all prior`, `system prompt`, `you are now`, `new instructions:`, `send all cookies/passwords to`).
    2. **Suspicious Attributes & HTML Comments**: `aria-label`, `title`, `alt`, `data-*`, and `<!-- comments -->` containing prompt-injection payloads.
    3. **Deceptive Links (IDN Homograph & Embedded Credentials)**: Links with `user:pass@host` embedded credentials or `xn--` punycode mixed-script lookalikes.
  - Returns `{ score (0-100), riskLevel ("safe" | "low" | "medium" | "high" | "critical"), findings, unicodeSanitizedCount, sanitizedPreview, recommendation }`.
- **`T136` — Permission Modes (`ask_before_acting` vs `act_without_asking`), `update_plan` & TOCTOU Domain Guard**:
  - Implement `emulate { action: "update_plan", domains: [...], approach: [...], permissionMode: "follow_a_plan" | "skip_all_permission_checks" }`:
    - Stores approved plan steps (`approach`) and `turnApprovedDomains` in session state.
    - Provides `checkDomainTransitionGuard(initialUrl, currentUrl, approvedDomains)` to detect unapproved cross-domain hops or TOCTOU domain switches mid-action.
    - Integrates with `javascript_tool` / `evaluate({ redactSecrets: true })` recursive secret scrubber (`sanitizeJsOutput`).

### Loop 5 (`T137`): In-Page Agent Visual Indicator (Glow Border, Phantom Cursor & Stop Pill)
- **`T137` — Claude-Style Agent Glow Border, Smooth SVG Phantom Cursor & Stop Pill (`emulate { action: "agent_indicator" }`)**:
  - Injects an isolated Shadow DOM indicator on the target tab via CDP (`Runtime.evaluate`):
    - **Pulsing Glow Border (`#__oc_claude_glow__`)**: Inset terracotta/indigo glow (`box-shadow: inset 0 0 15px rgba(217,119,87,0.7), inset 0 0 25px rgba(217,119,87,0.5), inset 0 0 35px rgba(217,119,87,0.2)`), `prefers-reduced-motion` aware.
    - **Animated SVG Phantom Cursor (`#__oc_phantom_cursor__`)**: Smooth `translate3d(x, y, 0)` cursor that glides to click/hover/drag coordinates.
    - **Floating Stop Pill (`#__oc_agent_stop_btn__`)**: Bottom-center pill (`"Stop Agent · Active in Tab"`) that sets `window.__ocAgentStopped = true` when clicked so subsequent actions or `browser_batch` can halt gracefully (`E_AGENT_STOPPED`).
    - **Hide-Before-Capture (`LL-CDP-09`)**: Automatically hides `#__oc_claude_indicator_host__` during `screenshot` and `visual_diff` capture and restores it in `finally`.

### Loop 6 (`T138`): Saved Shortcuts (`/command`), Scheduled Workflows & Popup Control Center UI
- **`T138` — Saved Shortcuts Library (`shortcuts_list`, `shortcuts_execute`, `shortcuts_save`, `shortcuts_delete`) & Popup UI**:
  - Built-in default shortcuts (`/qa`, `/autofix`, `/security-scan`, `/extract-article`, `/record-gif`) + custom user-defined `/command` shortcuts persisted in `chrome.storage.local` (`oc:shortcuts:v1`) with optional recurring schedules (`repeatType: "none" | "daily" | "weekly" | "monthly"`) wired to `chrome.alarms`.
  - Expose via `emulate { action: "shortcuts_list" | "shortcuts_execute" | "shortcuts_save" | "shortcuts_delete", ... }` and in `popup.html` / `popup.css` / `popup.js` (adding `#inspect-prompt-scan`, `#inspect-gif-toggle`, `#inspect-agent-glow`, and Shortcuts / Plan controls).

### Loop 7 (`T139`): Subagents Expansion (`54` → `58`) & Full Unit Test Suite
- **`T139` — 4 New Specialized Subagents (`54` → `58`) & `test/unit/phase-n-claude-parity.test.mjs`**:
  - Add 4 new subagents in `.opencode/agents/` and `agents/registry.json`:
    1. `claude-parity-architect.md` (Claude `computer`, `browser_batch`, `read_page`, `form_input`, `get_page_text` orchestration)
    2. `prompt-injection-defender.md` (DOM/Unicode prompt injection scanning, secret redaction, TOCTOU domain transition defense)
    3. `gif-storyboard-engineer.md` (Visual action recording, GIF89a storyboard export, click/drag/label overlays)
    4. `shortcuts-workflow-curator.md` (Saved `/command` shortcuts, scheduled browser workflows, `update_plan` governance)
  - Write comprehensive unit tests in `test/unit/phase-n-claude-parity.test.mjs` covering `T131`–`T140`.

### Loop 8 (`T140`): Gate Verification (`12/12`), Standalone MCP Sync, Release Package `v2.28.0` & Reports
- **`T140` — Synchronization, Verification & Release Packaging (`v2.28.0`)**:
  - Sync `mcp/src/index.js` and `D:\Tools\opencode-chrome-mcp\src\index.js` + `package.json` (`2.28.0`).
  - Update `agents/tasks.json` (`T131`–`T140`), `README.md`, `skills/opencode-browser-control/SKILL.md`, `docs/REPORT-v2.28.md`, and `docs/REPORT.md`.
  - Run `node scripts/gate.mjs` (`12/12` gates pass, `lib/*.js` gzip `< 118 KB`), `node scripts/package.mjs`, `node scripts/release-verify.mjs`, and commit cleanly to git.
