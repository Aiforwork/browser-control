# Captcha Demo E2E - Integration Report

Date: 2026-10-30. Branch: `feat/captcha-demo-e2e`.
Base: `main @ a5bc1c2` (v2.39.18). Extension tested: unpacked worktree,
temporary version bump to 2.39.19 during live runs.

## Results

| Target | Result | Evidence |
|---|---|---|
| `2captcha.com/vi/demo/recaptcha-v2` | **PASS** | 5-step live eval, 33.6s; real token + exact `Captcha đã được thông qua thành công!` after trusted `Kiểm tra` click |
| `xcaptcha.com/app/demo` (Text-and-Click v.2) | **PASS** | 7-step live eval, 49.9s; OOPIF `api.xcaptcha.com`, 8 cells, local OCR tiles `[6,2]` (0-based), Confirm, token length 69, `__wcaptcha.solved()=true` |
| `2captcha.com/vi/auth/login` -> Google | **PARTIAL** | xCaptcha panel opens on Google click; extension can solve it with host tiles, but the login challenge's stylized code made the local OCR confidence too low (`distance 8 > 3`), so strict eval fails closed before Google. No local VLM/API key was configured. |

The eval remains strict: target 3 is recorded as FAIL, not skipped. This is the
honest result. The extension primitive itself is shared by targets 2 and 3.

## Architecture changes

- `lib/captcha/probe/frame.mjs`: OOPIF frame resolver
  (`Page.getFrameTree` + `Page.createIsolatedWorld`), ids/urls only on failure.
- `lib/captcha/probe/xcaptcha.mjs`: frame-local probe/click/token expressions;
  legacy `xCaptchaProbeExpression` kept byte-identical.
- `lib/captcha/challenge.mjs`: xCaptcha resolves same-origin first, then OOPIF;
  opens a closed panel through `_2cFrame1`; success is only
  `input[name=wcaptcha_response]` (or `__wcaptcha.solved()===true`), never a
  checkbox heuristic; `challenge_shot`/`challenge_answer` work over the frame.
- `scripts/xcaptcha_pair_match.py`: host-side local solver. SIFT prototype plus
  optional EasyOCR pair matching (`--ocr`); no network/API call.
- `test/live/captcha-demo-e2e.mjs`: strict 3-target eval, trusted page verify,
  OCR handoff, fail-closed on `E_HANDOFF`/`E_NO_TILES`/low confidence.
- `scripts/agent-policy.mjs`, `agent-run.mjs`, `captcha-diag.mjs`,
  `.githooks/pre-commit`: backend file/command/test-owner guard; failure-only
  log reader (900-line log -> matching failure lines).
- `docs/captcha/RESEARCH.md`: 17 dated sources, four categories.

## Contract

```text
91 modules
671 tests
13/13 gates
47 tools / 6 permissions
0 import cycles
lib gzip 270.3KB / 280KB
```

## Known gaps / next actions

1. **Target 3 tile solver**: local EasyOCR is not reliable on every stylized
   login challenge. Add a local VLM endpoint (Ollama/llama.cpp) or an
   OpenAI-compatible vision endpoint behind an env/config key. The extension
   already accepts `challengeTiles`; only the host choice is missing.
2. **Target 1 risk escalation**: repeated runs can replace the checkbox with an
   image grid. The 2captcha API fallback exists but needs an explicitly
   configured key; without it the eval correctly reports `E_HANDOFF`.
3. **Running MCP is stale**: `D:/Tools/opencode-chrome-mcp` is 2.29.0 and its
   enum lacks `xcaptcha`/`challenge_shot`. Raw bridge calls work; the installed
   connector must be refreshed before normal MCP clients can use the new
   actions.
4. **Extension reload**: the loaded unpacked path must be reloaded after code
   changes. Version alone does not prove the service worker updated.
5. `lib/tools.js` remains frozen and is not part of this change.
