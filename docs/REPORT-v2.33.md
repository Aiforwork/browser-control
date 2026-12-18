# REPORT - v2.33.0 host-LLM vision loop (T156)

Date: 2026-10-28. Branch: `feat/t156-vision-loop`. Base: `main` @ `81c7311` (v2.32.0).

## Scope

- `challenge_shot`: capture the live challenge region; save PNG to
  `Downloads/opencode-captcha/<challengeId>.png`; return **path**, prompt,
  `challengeTiles`, `challengeRect`, `challengeGridCols/Rows`. Base64 is opt-in
  (`challengeShotBase64:true`) to avoid ~230KB of tokens.
- `challenge_answer {challengeId, challengeTiles}`: click tiles with trusted CDP
  input, press the real verify button, poll token, reject stale/foreign
  `challengeId`s (per-tab cache, 120s TTL).
- 3x3 and 4x4 geometric support (`geometricGridFromRect`); geometric verify
  button fixed to the real bottom-right position.
- Page overlay removed: it stalled `Page.captureScreenshot` on real bframes.
  Host maps tile indexes from the image.

## Real 2captcha demo evidence (no API, no local model)

All images were read by the host LLM (Claude) from the saved PNG; the extension
only typed/clicked.

| Demo | Challenge | Host answer | Result |
|---|---|---|---|
| `/demo/normal` | distorted text image | `W9H5K` | **"Captcha đã được thông qua thành công!"** |
| `/demo/clickcaptcha` | click bike → key → bone | 3 image points | **success** |
| `/demo/recaptcha-v2` | "xe hơi" 3x3 | tiles 4,7,8 | `solved:true, tokenPresent:true` |
| `/demo/recaptcha-v2` | "xe mô tô" 3x3 | tiles 2,3,5,6 | `solved:true`, token 2,489 chars, page success |

Cloudflare real-world from v2.32.0 still holds: "Một bước cuối cùng" on Bing
solved in the user's profile, challenge cleared (`cfStill=false`).

### Token profile

- One `challenge_shot` returns a small JSON + a **path**; no base64 by default.
- One `challenge_answer` returns compact status + next grid if any.
- Host sees one screenshot per round (typically 1–3 rounds).
- No 2captcha spend; no local model.

## Regression

- `npm test`: **635 passed, 0 failed**.
- `node scripts/gate.mjs`: **12/12**; `.js` 123.4KB/128KB; total lib
  **258.2KB/259KB**; largest `.mjs` 235.0KB.
- Package: v2.33.0, **62 files**, 378,063 bytes, unsigned,
  SHA-256 `1673bcfcdd1f5f70778c454d8016abd2921cf543c1bc53b7db56111352cbece9`.

## Limits

- Grid size varies (3x3/4x4); host must pass `challengeGridCols/Rows` when the
  image is not 3x3. Default geometric is 3x3.
- Small browser viewport can put the verify button off-screen; live automation
  set viewport 1200x900. `ensureTabAwake` handles background tabs, not tiny
  viewports.
- Google risk engine may reject valid answers; retries/handoff or 2captcha key
  remain fallbacks.
- Release unsigned; six Chrome permissions; no paid API used in this evidence.
