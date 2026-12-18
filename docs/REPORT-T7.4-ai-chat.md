# REPORT - T7.4 split AI chat/AGI (v2.39.13)

Date: 2026-10-29. Branch: `feat/ai-chat-split`. Base: `43350e9`.

## Scope

Move-only split of `lib/ai/chat.mjs` (81.4KB):

```text
lib/ai/agi.mjs          runUniversalAgiFeatureSkill + AGI-local state
lib/ai/chat-turn.mjs    runAiChatTurn + streaming loop
lib/ai/chat-history.mjs runPromptChainLoop, getChatHistory, clearChatHistory, stopAiChat
lib/ai/chat-state.mjs   shared activeStopped flag
lib/ai/chat.mjs         facade
```

Dependency direction is acyclic:

```text
chat-turn -> agi -> chat-history
chat-turn -> chat-history
chat-history -> office/automation/state
```

The earlier AGI<->chat concern was narrower than expected: AGI calls
`runPromptChainLoop` only, not `runAiChatTurn`, so no bridge was needed.

## Contract

- 42 `ai-studio` exports unchanged.
- 47 tools / 6 permissions / 637 tests.
- Public API snapshot refreshed for 4 new modules.

## Verification

```text
public-api: 85 modules, no drift
cycles: 0
gate: 13/13
size: 264.2KB / 266KB
largest module: 48.7KB (was 81.4KB)
```

## Size

- `lib/ai/chat.mjs`: 81.4KB -> 0.1KB facade
- `lib/ai/agi.mjs`: 45.1KB raw / 12.9KB gzip
- `lib/ai/chat-turn.mjs`: 31.9KB raw / 9.3KB gzip
- `lib/ai/chat-history.mjs`: 5.3KB raw / 2.4KB gzip
- total lib: 264.1 -> 264.2KB gzip (+0.1KB)

## Package

- v2.39.13, ****95** files, **405576** bytes, unsigned,
  SHA-256 `cae8bfef95d234d456c479ba30712d54d7aae8d95bbf3e4fd58b8da576af1d4d`.

## Next

T7.5: split `lib/tools.js` (48.7KB) while preserving 47 mapped actions and the
MCP protocol mirror.
