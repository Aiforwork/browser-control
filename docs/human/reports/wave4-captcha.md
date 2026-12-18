# wave4-captcha research lane report

Date: 2026-10-31. Lane: `wave4-captcha` (research only). Worktree
`D:\wt\occ\integration-wave4`, branch `integration/wave-4`.

## Scope

Docs only. No code, no test, no commit, no write to `D:\Tools`, no key or token
recorded. Allowed lane: `docs/human/RESEARCH*.md`, `docs/human/SOURCES.md`,
`docs/human/reports/`.

## Files written

| File | Change |
|---|---|
| `docs/human/RESEARCH-CAPTCHA-WAVE4.md` | new. Status table (2/3), target-3 failure anatomy (3 modes), observed-vs-documented per target, solver recommendation, eval requirements, legal boundary, gaps/stop conditions, delta vs `docs/captcha/RESEARCH.md`, 17 new sources |
| `docs/human/SOURCES.md` | amended header + appended "Captcha delta — wave 4" section, C01–C17 (17 sources, 4 types, 9 domains). S01–S20 untouched |
| `docs/human/reports/wave4-captcha.md` | this report |

## Findings that change decisions

1. **`bench/captcha-eval-gemini-3of3.json` is 2/3, not 3/3** — its own summary is
   `passed:2, failed:1`. The login target is unsolved; the filename is not evidence.
2. **`docs/captcha/RESEARCH.md` has 17 sources, not 14.** Nothing was duplicated;
   the delta is listed explicitly.
3. **Target 3 has three distinct failure modes**, needing different fixes:
   `E_TILE_SOLVER` + `fetch failed` (hosted transport), `E_UNSOLVED`
   `xcaptcha_panel_closed` (challenge expired during 154 s of inaction), and
   `E_TILE_CONFIDENCE` distance 8 > 3 (stylized login glyphs beat local OCR).
4. **The extension is not the blocker.** `challengeTiles:[i,j]` works end to end
   (target 2 closed the same widget in 35.3 s). The missing piece is the host-side
   chooser.
5. **Recommended stack:** deterministic SIFT → local EasyOCR → **local VLM**
   (Ollama `/api/chat` base64, Ollama OpenAI shim base64/data-URI — remote image
   URLs are unsupported — or llama.cpp `llama-server --mmproj`) → hosted Gemini
   flash fallback. Gates unchanged: OCR distance ≤ 3, hosted confidence ≥ 0.5, two
   distinct indices, `solved && tokenPresent`, 2 attempts, fail closed.
6. **Two new signals worth adding to the eval:** challenge liveness before submit
   (`E_CHALLENGE_GONE`) and per-solver provenance + elapsed ms on every solve step.
   Mode A's 211 s reads as one opaque bump precisely because the local chain
   reports nothing.

## Evidence used

`bench/captcha-eval-gemini-3of3.json` (read-only), `bench/gemini-target3.json`,
`docs/captcha/{REPORT,EVAL,GEMINI,EVAL-STABILITY,AGENT-ERRORS,RESEARCH}.md`,
`scripts/xcaptcha_pair_match.py`, `test/live/captcha-demo-e2e.mjs`, plus 17 fetched
sources (9 domains) recorded in the research note §9 and `SOURCES.md` C01–C17.

## Risks / not verified

- No local VLM was run here; accuracy and latency on the login glyph set are
  unmeasured (§7 G5, §10 Q1).
- The audio-reCAPTCHA path has snippet-only provenance and is not used as a design
  input.
- No Reddit or X source is included; both were blocked or empty (recorded as dropped).
- Login-page two-gate ordering (xCaptcha pair vs invisible reCAPTCHA anchor) is
  inferred from one passing and two failing runs, not isolated.

## Next lane

Implement §3.1 step 3 behind the existing `challengeTiles` contract, then rerun
strict 3/3 twice on `oc10f7a8bbd2b8`.
