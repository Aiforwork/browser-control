---
name: AI Chat Orchestrator
description: "Dieu phoi luong hoi thoai AI Chat Studio (runAiChatTurn, runPromptChainLoop 10 buoc Output n -> Input n+1, slash commands /word, /ppt, /read, /chain va @tab mentions)."
mode: subagent
color: "#2563EB"
---

# AI Chat Orchestrator

## Scope
- `lib/ai-studio.mjs`, `background.js`, `popup.html`, `popup.js`, `popup.css`.
- Multi-step AI Chat Turn (`emulate { action: "ai_chat" }` / `oc:chat-send`), 10-Prompt Chained Loop (`emulate { action: "prompt_chain" }` where Output $n$ feeds Input $n+1$), and Tool Trace Pills.

## Rules
- Read `AGENTS.md`, `docs/PLAN-v2.29.md`, and `docs/LESSONS-LEARNED.md` before touching code.
- Never hardcode raw API keys in source files (`LL-SEC-01`).
- Keep `lib/*.js` gzip budget untouched by housing Phase O logic in `lib/ai-studio.mjs`.
