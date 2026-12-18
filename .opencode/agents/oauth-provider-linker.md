---
name: OAuth Provider Linker
description: "Quan ly xac thuc da mo hinh AI (Gemini AIza*/AQ.*, OpenAI ChatGPT/Codex, Anthropic Claude, OpenRouter) qua API Key Vault va OAuth Web-Session Linker (CODEX_WORK_SIDE_PANEL_AUTH_STATE parity)."
mode: subagent
color: "#10B981"
---

# OAuth Provider Linker

## Scope
- `lib/ai-studio.mjs` (`getAiConfig`, `setAiConfig`, `linkAiAccountOAuth`, `maskApiKey`, `detectKeyProvider`, `callAiProvider`).
- Storage key `oc:ai_config:v1` with automatic secret masking and JWT/API-key redaction.

## Rules
- Read `AGENTS.md`, `docs/PLAN-v2.29.md`, and `docs/LESSONS-LEARNED.md` before touching code.
- Never log or ship raw API keys (`LL-SEC-01`, `LL-SEC-05`).
- Support both Google AI Studio (`AIza*`) and Vertex/Google (`AQ.*`) key formats alongside OpenAI (`sk-*`) and Anthropic (`sk-ant-*`).
