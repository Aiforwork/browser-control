# AGENTS.md - module ai

## Purpose

AI Studio: provider routing, AGI dispatch, chat/stream, browser tools, state,
and side-panel UI.

## Public API (must stay stable)

`lib/ai-studio.mjs` is a facade. It re-exports **42 names** from
`lib/ai-provider.mjs`, `lib/ai-catalog.mjs`, and `lib/ai/*`. The full frozen list
is `docs/public-api.json`; do not read every module to discover it.

Key entrypoints:

- chat: `runAiChatTurn`, `runUniversalAgiFeatureSkill`, `runPromptChainLoop`
- tools: `executeBrowserActionsOnTab`, `runFileUploadSkill`, `runEmailComposeSkill`
- UI: `runSidePanelDockSkill`, `getShowcaseInteractiveCards`
- emulation: `handleAiStudioEmulate`

## Owned paths

```text
lib/ai/**
lib/ai-studio.mjs       (facade only)
agents/modules/ai/AGENTS.md
```

## Module map

| File | Responsibility |
|---|---|
| `lib/ai/state.mjs` | shared `chatHistory` + `uploadedFiles` |
| `lib/ai/office.mjs` | Word/Docs/Office/PowerPoint/Canva/web-read |
| `lib/ai/automation.mjs` | facade for DOM/automation slices |
| `lib/ai/agi.mjs` | AGI dispatch |
| `lib/ai/chat-turn.mjs` | chat turn + streaming |
| `lib/ai/chat-history.mjs` | prompt chain + chat history |
| `lib/ai/ui.mjs` | side panel, showcase, tab group, dock |
| `lib/ai/emulate.mjs` | AI studio emulation dispatcher |

## Forbidden

- `background.js`, `popup.js`, `popup.html`, `popup.css`
- `mcp/**`
- `lib/tools.js` unless the task explicitly touches tool registration
- `lib/captcha/**`, `lib/os-matrix/**`
- editing `scripts/gate.mjs` or `docs/public-api.json` without an intentional
  API-change task

## Test

```powershell
node --test "test/unit/*ai*.test.mjs"
node --test test/unit/tools.test.mjs
node scripts/check-public-api.mjs
node scripts/audit-modules.mjs --check
node scripts/gate.mjs
```

## Budget

- 47 tools, 6 permissions.
- **637 tests**.
- Total lib gzip <= **280KB**; current 264.9KB.
- Largest AI module: `lib/ai/agi.mjs` 45.1KB raw / 12.9KB gzip.
- Do not add a new AI state singleton; use `aiState` or local module state.
- Do not create a cycle between `chat.mjs` and `automation/ui`; chat may import
  them, they must not import chat.

## Context pack

Read only:

1. this file
2. `docs/MODULE-CONTRACTS.md` (`ai/*` sections)
3. the one `lib/ai/*.mjs` file being changed
4. the owning test file
5. `docs/public-api.json` only if exports change
6. `docs/PERF-BUDGET.md` only if size changes

Output: plan <= 200 words, files changed, targeted test, gate, gzip delta.
