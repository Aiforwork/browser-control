# REPORT - T6/T7 split AI studio (v2.39.9)

Date: 2026-10-29. Branch: `feat/ai-studio-split`. Base: `main` @ `2b01073`.

## Scope

Move-only feature split of `lib/ai-studio.mjs` (235KB) behind the existing
facade:

```text
lib/ai/state.mjs        shared chatHistory + uploadedFiles
lib/ai/office.mjs       Word/Docs, Office metadata, PowerPoint/Canva, web read
lib/ai/automation.mjs   DOM inspect, browser actions, email, CAPTCHA, upload, model switch
lib/ai/chat.mjs         AGI dispatch, chat turn/stream, prompt chain, history
lib/ai/ui.mjs           side-panel models, showcase cards, tab groups, dock
lib/ai/emulate.mjs      AI studio emulation dispatcher
```

The old cyclic pair (AGI dispatch and chat) stays in one module, so there is no
circular import. `lib/ai-studio.mjs` is now a 598-byte facade that re-exports
the same 42 names.

State that is shared across modules (`memoryChatHistory`,
`memoryUploadedFiles`) moved to the `aiState` object; chat-only state stays
local to `lib/ai/chat.mjs`.

## Contract

Unchanged:

- 47 tools / 47 mapped actions
- 6 permissions
- **637 tests**
- **42 public exports** from `ai-studio` (verified old vs new key sets)
- all existing imports of `lib/ai-studio.mjs`

## Verification

```text
old vs new export keys              -> 42/42, no missing, no extra
node --test captcha-2captcha        -> 24 passed
npm run gate                        -> 12/12
size-budget: total lib 263.0KB / 266KB
largest module: 81.4KB (was 235.0KB)
```

## Size

- `lib/ai/office.mjs`: 37.6KB raw / 11.3KB gzip
- `lib/ai/automation.mjs`: 57.7KB raw / 15.1KB gzip
- `lib/ai/chat.mjs`: 81.4KB raw / 23.1KB gzip
- `lib/ai/ui.mjs`: 51.9KB raw / 13.1KB gzip
- `lib/ai/emulate.mjs`: 7.1KB raw / 1.9KB gzip
- `lib/ai-studio.mjs`: 235.0KB -> 0.6KB raw
- total lib: 261.9 -> 263.0KB gzip (+1.1KB; 3.0KB headroom)

## Package

- v2.39.9, **81** files, **396920** bytes, unsigned,
  SHA-256 `be311cf8dd9665505d74f4c1bffb30966de383b91124a407d32364883b7a2af3`.

## Next

No remaining monolith from the original split plan. Optional follow-ups:
split `lib/ai/automation.mjs`/`chat.mjs` further only if a real ownership
boundary appears; keep the facade and export-key check in CI.
