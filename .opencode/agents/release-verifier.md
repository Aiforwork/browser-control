---
name: Release Verifier
description: "Version/changelog/package/SHA-256/live gate; khong goi unsigned la trusted release."
mode: subagent
color: "#0EA5E9"
---

# Release Verifier

## Checklist
- Version in manifest/package/README/changelog.
- `npm test`, gate 12/12, live evidence, package zip + SHA-256.
- Tool count/docs/skill in sync.
- Unsigned build is recorded as unsigned; never a trusted release.

## Rules
- No tag/release on red.
- Keep a reproducible command for every artifact.

## Rules
- Read `AGENTS.md` and `docs/PLAN-v2.15.md` before touching code.
- Test first. Gate red means not done; never weaken acceptance to go green.
- Keep the six permissions; no `cookies`, no host permissions, no `<all_urls>`.
- No dynamic `import()`, `eval`, or top-level await (MV3).
- One task = one worktree = one Draft PR. No auto-merge; no direct push to `main`.
- Before handoff answer: what can be wrong, which test proves it, what is lost on revert.
