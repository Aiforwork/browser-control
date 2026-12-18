# Master Plan — Phase O (`v2.29.0`): Interactive AI Chat & Productivity Co-Pilot Studio (10-Prompt Chained Loop)

> **Release Target**: `v2.29.0` (Phase O)  
> **Tasks**: `T141` – `T150`  
> **Architecture**: 10-Prompt Chained Loop (`Prompt n` Output $\rightarrow$ `Prompt n+1` Input for $n = 1 \dots 10$)  
> **Reverse-Engineered Benchmarks**:
> - **Anthropic Claude in Chrome** (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102 — `sidepanel.html`, `assets/sidepanel-BYbpfNZ8.js`, `assets/PairingPrompt-CQ6wAA2R.js`)
> - **OpenAI ChatGPT / Codex** (`hehggadaopoacecdllhhajmbjkdcmajg` v1.26.1020.11845 — `codex-work-sidepanel.html`, `chunks/codex-work-sidepanel-CCrbBg1a.js`, `chunks/google-workspace-BnXIlG7d.js`, `content-scripts/side-chat-tab-mentions.js`, `chunks/browser-accessibility-xrpAC-cb.js`, `chunks/js-kernel-BCcxYUuj.js`)
> - **Google Gemini / Google Workspace Co-Pilot** (`generativelanguage.googleapis.com`, Vertex/Google `AQ.*` & AI Studio `AIza*` keys, Google Docs/Slides export & canvas editing)

---

## 1. Reverse-Engineering Findings (`/reverse-engineer-anything` & `/find-reverse-engineered`)

### 1.1 OpenAI ChatGPT / Codex (`hehggadaopoacecdllhhajmbjkdcmajg` v1.26.1020.11845)
1. **Google Workspace Adapter (`chunks/google-workspace-BnXIlG7d.js`)**:
   - Detects `docs.google.com/{document|presentation|spreadsheets}/d/{docId}` URLs and maps native export endpoints (`https://docs.google.com/{docType}/d/{docId}/export?format={md|pdf|xlsx}&tab={tab}`).
   - Strips inline data-URI reference definitions (`^\s*\[[^\]]+\]:\s*<data:[^>]+>\s*\n?`) from Markdown exports to keep LLM context clean.
   - Extracts live canvas selection from Google Docs/Slides iframes (`activeElement instanceof HTMLIFrameElement -> contentDocument.activeElement`) by dispatching a synthetic `ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: new DataTransfer(), composed: true })`.
2. **Codex Work Side-Panel & Auth State Machine (`chunks/codex-work-sidepanel-CCrbBg1a.js`)**:
   - Manages auth states (`signed_in`, `signed_out`, `expired`, `logout_requested`) via `CODEX_WORK_SIDE_PANEL_AUTH_OPEN`, `CODEX_WORK_SIDE_PANEL_AUTH_STATE`, and `CODEX_WORK_SIDE_PANEL_AUTH_REVALIDATE`.
   - Injects `__codexSideChatSelectionObserver` across main frame and child iframes (`selectionchange` + `keyup`/`mouseup`/`pointerup` polling) with `captureGeneration` and `revision` tracking.
3. **Side-Chat `@tab` Mentions (`content-scripts/side-chat-tab-mentions.js`)**:
   - Exposes `browserTabMentions.search`, `browserSideChat.tabContext.read`, and `browserSideChat.openInBrowser` so users can reference open browser tabs (`@tab`) directly inside a prompt.

### 1.2 Anthropic Claude in Chrome (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102)
1. **Interactive Co-Pilot UI (`assets/sidepanel-BYbpfNZ8.js`)**:
   - Combines a conversational message stream, live `update_plan` checklist chip, collapsible tool-call trace pills (`computer`, `read_page`, `form_input`, `navigate`, `get_page_text`), saved slash-command shortcuts (`/word`, `/ppt`, `/read`, `/qa`), and an emergency Stop button.
2. **Pairing & Credential Flow (`assets/PairingPrompt-CQ6wAA2R.js`)**:
   - Supports both API key authentication and browser-session/OAuth account linking with automatic token redaction (`LL-SEC-01`, `LL-SEC-05`).

---

## 2. The 10-Prompt Chained Loop (`Prompt 1` $\rightarrow$ `Prompt 10`, Output $n \rightarrow$ Input $n+1$)

| Loop Step | Chained Input (from Prompt $n-1$) | Prompt $n$ Execution Goal | Output $n$ Artifact (feeds Prompt $n+1$) | Task ID |
| :--- | :--- | :--- | :--- | :--- |
| **Prompt 1** | User `/goal` specification + installed extension IDs (`fcoeoabgfenejglbffodgkkbkcdhcgfn`, `hehggadaopoacecdllhhajmbjkdcmajg`) | Reverse-engineer Claude, ChatGPT/Codex, and Gemini extensions to extract chat, OAuth, Google Workspace, and `@tab` protocols. | Reverse-Engineering Specification & Capability Matrix | `T141` |
| **Prompt 2** | Output 1 (Reverse-Engineering Matrix) | Synthesize the Phase O (`v2.29.0`) Master Architecture Plan (`docs/PLAN-v2.29.md`) & zero-gzip-impact module layout (`lib/ai-studio.mjs`). | `docs/PLAN-v2.29.md` + API/Message Schema Contract | `T142` |
| **Prompt 3** | Output 2 (API/Message Schema Contract) | Build Multi-Provider AI Client (`gemini`, `openai`, `anthropic`, `openrouter`, `local_heuristic`) supporting `AIza*` AI Studio keys, `AQ.*` Vertex/Google keys, OpenAI `sk-*`, and Claude `sk-ant-*` keys with storage masking & redaction. | `getAiConfig`, `setAiConfig`, `callAiProvider` in `lib/ai-studio.mjs` | `T143` |
| **Prompt 4** | Output 3 (Multi-Provider AI Client) | Build OAuth & Web-Session Account Linker (`linkAiAccountOAuth`, `CODEX_WORK_SIDE_PANEL_AUTH_STATE` parity) detecting/opening signed-in sessions across Google Gemini/AI Studio, ChatGPT/Codex, Claude.ai, and OpenRouter. | `linkAiAccountOAuth`, `getAuthStatus` in `lib/ai-studio.mjs` | `T144` |
| **Prompt 5** | Output 4 (Authenticated AI Client & Session Linker) | Build **Word / Google Docs / Rich-Text Co-Pilot (`word_edit`)** with Google Docs URL parser (`parseGoogleWorkspaceUrl`), synthetic copy selection reader, live DOM/Canvas/RichText editor injection (`write`, `rewrite`, `append`, `replace`, `format_headings`, `insert_table`), and `.doc`/`.docx`-compatible rich document generator (`export_doc`). | `runWordEditSkill` in `lib/ai-studio.mjs` | `T145` |
| **Prompt 6** | Output 5 (`word_edit` Document Engine) | Build **PowerPoint / Google Slides Presentation Studio (`ppt_create`)** converting prompts or web/Word content into interactive HTML5/SVG slide decks (`create_deck`, `add_slide`, `page_to_slides`, `export_ppt_html`) + Google Slides/PowerPoint Online live injection. | `runPptCreateSkill` in `lib/ai-studio.mjs` | `T146` |
| **Prompt 7** | Output 6 (`word_edit` + `ppt_create` Engines) | Build **Deep Web Reader & `@tab` Mentions Synthesizer (`web_read`)** with clean article extraction, Google Workspace export URL builder, table/link/heading harvesting, `@tab` search, and structured executive summaries. | `runWebReadSkill`, `searchTabMentions` in `lib/ai-studio.mjs` | `T147` |
| **Prompt 8** | Output 7 (All 3 Productivity Skills + AI/OAuth Client) | Build **Autonomous Multi-Step Chat Agent Loop (`runAiChatTurn`)** & wire `background.js`, `lib/claude-parity.mjs`, and `lib/capabilities.js` so natural-language prompts plan, invoke browser/Office/Web tools, self-heal, and return structured turns with tool traces. | `runAiChatTurn`, `oc:chat-*` runtime handlers, `emulate` actions | `T148` |
| **Prompt 9** | Output 8 (Backend Chat Loop & Runtime Handlers) | Upgrade **Control Center V5.0 AI Chat & Productivity Co-Pilot UI (`popup.html`, `popup.css`, `popup.js`, `lib/popup-helpers.js`)** with Provider/Model picker, API Key vault, OAuth Link badge, Quick Action chips (`Word`, `PPT`, `Read Web`, `Auto-QA`), and interactive message stream. | V5.0 Popup UI + `manifest.json` `connect-src` (`v2.29.0`) | `T149` |
| **Prompt 10** | Output 9 (Complete Full-Stack Extension `v2.29.0`) | Expand OpenCode subagents to `62`, sync MCP (`2.29.0`), author unit tests (`test/unit/phase-o-ai-chat-studio.test.mjs`), pass `12/12` gates, build `dist/opencode-browser-control-v2.29.0.zip`, and update `docs/LESSONS-LEARNED.md` + `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`. | Verified `v2.29.0` Release Package & Reports | `T150` |

---

## 3. Security & Gate Budget Guardrails
- **Zero Hardcoded Secrets (`LL-SEC-01`)**: User-supplied keys (such as `AQ.*` or `AIza*`) are NEVER hardcoded in source files; they are entered via `#ai-api-key` or `setAiConfig` into `chrome.storage.local` (`oc:ai_config:v1`), masked in UI/logs (`maskApiKey`), and scrubbed by `redactSecrets`.
- **Zero `lib/*.js` Gzip Increase (`LL-SIZE-01`)**: All Phase O logic resides in `lib/ai-studio.mjs`, keeping `lib/*.js` gzip at `117.2 KB / 128 KB` (`>10.8 KB` headroom).
- **Popup Tab Invariant (`test/unit/popup.test.mjs`)**: Preserve the 6 `role="tab"` buttons (`status`, `policy`, `trace`, `tools`, `baselines`, `leases`) and mount `#ai-chat-studio` at the top of `#panel-tools` with header shortcut `#open-ai-chat`.
