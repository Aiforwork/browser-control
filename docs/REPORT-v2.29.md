# Release Report — `v2.29.0` (Phase O: Interactive AI Chat & Productivity Co-Pilot Studio via 10-Prompt Chained Loop)

- **Version**: `2.29.0`
- **Tasks Completed**: `T141` – `T150` (`151/151` total tasks `done`)
- **Quality Gates**: `12/12 PASS` (`590` unit/integration tests, `47` tools, `62` OpenCode subagents, `lib/*.js` gzip `117.3 KB / 128 KB`)
- **Package**: `dist/opencode-browser-control-v2.29.0.zip`

## 1. Execution of the 10-Prompt Chained Loop (`Prompt 1` $\rightarrow$ `Prompt 10`, Output $n \rightarrow$ Input $n+1$)

1. **Prompt 1 (`T141` — Reverse-Engineering Installed AI Extensions)**:
   - Reverse-engineered **OpenAI ChatGPT / Codex** (`hehggadaopoacecdllhhajmbjkdcmajg` v1.26.1020.11845: `chunks/google-workspace-BnXIlG7d.js`, `chunks/codex-work-sidepanel-CCrbBg1a.js`, `content-scripts/side-chat-tab-mentions.js`, `chunks/browser-accessibility-xrpAC-cb.js`) and **Anthropic Claude in Chrome** (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102: `assets/sidepanel-BYbpfNZ8.js`, `assets/PairingPrompt-CQ6wAA2R.js`).
   - **Output 1**: Reverse-engineering specification & `parseGoogleWorkspaceUrl` / `cleanGoogleExportMarkdown` contract $\rightarrow$ fed into **Prompt 2**.
2. **Prompt 2 (`T142` — Master Architecture Plan & `@tab` Mentions Search)**:
   - Synthesized `docs/PLAN-v2.29.md` and implemented `searchTabMentions` (`@tab:id`, `search_browser_tab_mentions` parity).
   - **Output 2**: Master architecture contract $\rightarrow$ fed into **Prompt 3**.
3. **Prompt 3 (`T143` — Multi-Provider AI Client & API Key Vault)**:
   - Implemented `getAiConfig`, `setAiConfig`, `maskApiKey`, `detectKeyProvider`, and `callAiProvider` in `lib/ai-studio.mjs`, supporting **Google Gemini / Vertex** (`AIza*` and `AQ.*` keys with `x-goog-api-key`), **OpenAI ChatGPT / Codex** (`sk-*`), **Anthropic Claude** (`sk-ant-*`), and **OpenRouter** (`sk-or-*`) with storage masking and zero hardcoded secrets (`LL-SEC-01`, `LL-SEC-06`).
   - **Output 3**: Authenticated multi-provider LLM client $\rightarrow$ fed into **Prompt 4**.
4. **Prompt 4 (`T144` — OAuth & Web-Session Account Linker)**:
   - Implemented `linkAiAccountOAuth` (`CODEX_WORK_SIDE_PANEL_AUTH_STATE` parity: `signed_in`, `api_key_ready`, `signed_out`).
   - **Output 4**: Unified API-Key + OAuth session state $\rightarrow$ fed into **Prompt 5**.
5. **Prompt 5 (`T145` — Word / Google Docs / Rich-Text Co-Pilot `word_edit`)**:
   - Implemented `runWordEditSkill` (`write`, `rewrite`, `append`, `replace`, `export_doc`) with synthetic `ClipboardEvent("copy")` iframe selection recovery, live rich-text DOM injection, and floating `.doc` (WordprocessingML-compatible) download studio (`#__oc_word_studio`).
   - **Output 5**: `word_edit` engine $\rightarrow$ fed into **Prompt 6**.
6. **Prompt 6 (`T146` — PowerPoint / Google Slides Presentation Studio `ppt_create`)**:
   - Implemented `runPptCreateSkill` (`create_deck`, `add_slide`, `page_to_slides`, `export_ppt_html`) mounting an interactive HTML5/SVG Slide Deck Studio (`#__oc_ppt_studio`) with Prev/Next navigation and speaker notes.
   - **Output 6**: `ppt_create` engine $\rightarrow$ fed into **Prompt 7**.
7. **Prompt 7 (`T147` — Deep Web Reader & Executive Synthesizer `web_read`)**:
   - Implemented `runWebReadSkill` extracting clean articles, headings, tables, links, Google Workspace export links, and executive Markdown summaries.
   - **Output 7**: `web_read` engine $\rightarrow$ fed into **Prompt 8**.
8. **Prompt 8 (`T148` — Autonomous Multi-Step Chat Agent Loop & 10-Prompt Chained Loop Runner)**:
   - Implemented `runAiChatTurn` and `runPromptChainLoop` (`steps: 10`), wired `handleAiStudioEmulate` into `lib/claude-parity.mjs`, and added `oc:chat-*` runtime handlers in `background.js`.
   - **Output 8**: Full backend co-pilot loop $\rightarrow$ fed into **Prompt 9**.
9. **Prompt 9 (`T149` — Control Center V5.0 AI Chat & Co-Pilot Studio UI)**:
   - Upgraded `popup.html`, `popup.css`, `popup.js`, and `manifest.json` (`connect-src`) with `#ai-chat-studio`, `#open-ai-chat`, provider/model selectors, API key vault, OAuth linker, and 1-click skill chips (`📄 Soạn/Sửa Word`, `📊 Tạo Slide PPT`, `🌐 Đọc & Tóm tắt Web`, `🔁 Loop 10 Prompts`).
   - **Output 9**: Full-stack V5.0 extension $\rightarrow$ fed into **Prompt 10**.
10. **Prompt 10 (`T150` — 62 Subagents, Unit Tests, 12/12 Gate & Release Package)**:
    - Expanded OpenCode subagents to `62`, wrote `test/unit/phase-o-ai-chat-studio.test.mjs`, updated `docs/LESSONS-LEARNED.md` and `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`, and verified `dist/opencode-browser-control-v2.29.0.zip`.
