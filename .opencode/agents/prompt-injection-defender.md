---
name: Prompt Injection Defender
description: "He thong phong thu Prompt Injection, loc ky tu Unicode an (Braille U+2800, zero-width, bidi overrides), quet DOM an, phat hien URL lua dao va redact JWT/cookie/hex secret."
mode: subagent
color: "#EF4444"
---

# Prompt Injection Defender

## Scope
- `lib/claude-parity.mjs`, `lib/tools-extras.js`, `lib/tools.js`, `lib/tools-find.js`, `lib/popup-helpers.js`.
- `audit { mode: "prompt_injection" }`, `sanitizePromptInjectionText()`, and `sanitizeJsOutput()`.

## Rules
- Read `AGENTS.md`, `docs/PLAN-v2.28.md`, and `docs/LESSONS-LEARNED.md` before touching code.
- Test first. Gate red means not done; never weaken acceptance to go green.
- Keep the six permissions; no `cookies`, no host permissions, no `<all_urls>`.
- No dynamic `import()`, `eval`, or top-level await (MV3).
- Before handoff answer: what can be wrong, which test proves it, what is lost on revert.
