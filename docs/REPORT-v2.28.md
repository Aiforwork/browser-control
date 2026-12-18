# OpenCode Browser Control — Release Report v2.28.0 (Phase N: Claude in Chrome 100% Parity + Superiority)

- **Version**: `2.28.0` (`manifest.json`, `package.json`, `mcp/package.json`, `opencode-chrome-mcp/package.json`)
- **Tasks Completed**: `T131`–`T140` (`100%` of Phase N)
- **Verification Gate**: `12/12 PASS` (`node scripts/gate.mjs`)
- **Test Suite**: `581 passed, 0 failed`
- **Subagents**: `58 OpenCode Subagents` (`+claude-parity-architect`, `+prompt-injection-defender`, `+gif-storyboard-engineer`, `+shortcuts-workflow-curator`)
- **MV3 Size Budget**: `lib/*.js` gzip `117.2 KB / 128.0 KB` (`>10.8 KB` headroom)

## Highlights of v2.28.0 (8-Loop Autonomous Engineering Cycle)

1. **Loop 1 (`T131`, `T132`) — Unified Computer Use (`computer`), Region Zoom/Scale & `browser_batch`**:
   - Implemented `emulate { action: "computer" }` supporting all 15 Claude in Chrome (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102) actions (`left_click`, `right_click`, `double_click`, `triple_click`, `middle_click`, `left_click_drag`, `hover`, `mouse_move`, `type`, `key` with `repeat` and `Ctrl/Cmd + +/-/0` zoom-shortcut guard, `wait`, `scroll`, `scroll_to`, `screenshot`, `zoom` `[x0, y0, x1, y1]`, and `cursor_position`).
   - Added `screenshot { region, scale }` and in-memory session image store (`imageId: "img_1".."img_25"`).
   - Implemented `emulate { action: "batch" | "browser_batch", actions }` sequential multi-action runner with stop-on-error and in-page Stop button check.
2. **Loop 2 (`T133`) — Pure-JS Animated GIF89a Creator & Visual Overlay Engine (`gif_creator`)**:
   - Implemented `emulate { action: "gif_creator", gifAction: "start_recording" | "stop_recording" | "capture_frame" | "export" | "clear" | "status" }`.
   - Encodes multi-frame GIF89a with LZW compression and renders concentric orange click rings, red drag arrows, 3x5 bitmap action labels, `#C96442` progress bar, and corner watermark.
3. **Loop 3 (`T134`) — Prompt Injection Defense, Unicode Sanitizer & Secret Scrubber**:
   - Implemented `sanitizePromptInjectionText` (scrubs Braille `\u2800`, zero-width spaces, directional overrides, and `\p{Default_Ignorable_Code_Point}` across `snapshot`, `read_text`, and `find`), `sanitizeJsOutput` (redacts JWTs, 32+ hex secrets, cookies, and sensitive keys), and `audit { mode: "prompt_injection" }`.
4. **Loop 4 (`T135`, `T136`) — Plan Governance (`update_plan`) & In-Page Agent Visual Indicator (`agent_indicator`)**:
   - Implemented `emulate { action: "update_plan", domains, approach, permissionMode }` and `checkDomainTransitionGuard`.
   - Implemented Shadow DOM `#claude-agent-glow-border`, smooth SVG `#claude-phantom-cursor`, `#claude-agent-stop-button`, and automatic hide-before-capture restoration.
5. **Loop 5 (`T137`) — Saved `/command` Shortcuts, Scheduled Workflows & Coordinate File Drop**:
   - Implemented `emulate { action: "shortcuts_list" | "shortcuts_save" | "shortcuts_delete" | "shortcuts_execute" }` (`/qa`, `/autofix`, `/security-scan`, `/extract-article`, `/record-gif` + custom `chrome.alarms` workflows).
   - Extended `upload_file` with `imageId`, base64 `files`, and synthetic `DragEvent("drop")` at `coordinate: [x, y]`; added `read_text { mode: "article" }` and `emulate { action: "tabs_context" }`.
6. **Loops 6–8 (`T138`–`T140`) — Control Center V4.5, 58 Subagents, Reusable Lessons-Learned Playbooks & Release Package**:
   - Added `#agent-glow-toggle`, `#inspect-prompt-scan`, and `#inspect-gif-export` in `popup.*`.
   - Documented cross-project lessons in `docs/LESSONS-LEARNED.md` and `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`.
