# WAVE-4 Captcha + human-like completion — plan

Status: proposed 2026-10-31. Nothing below is implemented yet except the items
marked DONE. This plan is written before code; the orchestrator does not edit
product code.

## Scope and safety boundary

Targets are only the three public pages named by the user:

1. `https://2captcha.com/vi/demo/recaptcha-v2`
2. `https://xcaptcha.com/app/demo`
3. `https://2captcha.com/vi/auth/login` (the captcha shown by the Google login
   button; the eval stops at the account chooser and never fills credentials)

Allowed solver backends: a local VLM (Ollama/llama.cpp/OpenAI-compatible
endpoint) or a hosted vision API whose key is supplied only through the
environment. Tokens are never stored; evidence keeps presence, length and a
masked prefix only. No mass targeting, no credential capture, no key in the
repository, logs, JSON, screenshots or commit messages. Respect each site's
terms; this is authorized demo testing on the user's own browser.

## 1. Current evidence (read it, do not trust filenames)

`D:\Tools\opencode-chrome-extension\bench\captcha-eval-gemini-3of3.json` is
named "3of3" but its own summary is:

```json
{"targets":3,"passed":2,"failed":1,"pass":false}
```

- `recaptcha-v2`: pass
- `xcaptcha-demo`: pass
- `login-google-xcaptcha`: **fail** — `E_TILE_SOLVER: pair matcher failed;
  vision=Gemini request failed: fetch failed`

So the login target is unsolved. Target 1 and 2 are proven on the old
`D:\Tools` build (browser `oc10f7a8bbd2b8`), not on the wave4 worktree build.
The misleading name is logged as E-22.

Live re-verification of the worktree build (throwaway Chrome via CDP
`Extensions.loadUnpacked`) on 2026-10-31: pen hover/tap/barrel/stroke, gesture
and mouse are 6/6 PASS with page-observed signals; `sensor.tilt` and `battery`
are BLOCKED with explicit reasons. `wave4-eval --live` reports 6/6 PASS, 0 FAIL
(`docs/human/reports/wave4-observed-build.json`). Tilt is blocked by the
tab-debugger transport (E-23), not by the CPU; battery is a Chrome 156 host
gap.

## 2. DONE — do not redo

- Orchestration contract, 5 wave4 lanes, agent cards on `qoder/dfmodel`,
  backend guard/command denies, hooks, `diag`, `doctor`, `eval`, error log.
- 96 internal tools / 8 device actions; MCP server handshake (5 grouped tools);
  `opencode.json` verified `✓ opencode-chrome connected`.
- Pointer, keyboard, scroll, forms, touch/gesture, pen, mouse and sensor
  surfaces; pen.tap race fixed and live-verified; gesture bounded; mouse live.
- Captcha target 1 and 2 plumbing on the captcha branch (uncommitted): token
  read-back, strict step eval, `challenge_shot`/`challenge_answer`, frame
  targeting, token masking.
- Multi-source captcha research note (14 sources) in `docs/captcha/RESEARCH.md`.
- Throwaway Chrome load path via CDP `Extensions.loadUnpacked` (Chrome 156
  ignores `--load-extension` on the branded binary).

## 3. Gaps

| # | Gap | Consequence |
|---|---|---|
| G1 | Captcha code (16 files, 648 insertions) is uncommitted on `D:\Tools` | wave4 build cannot solve; no reviewable diff |
| G2 | Login target tile solver is unreliable; hosted vision failed | eval is 2/3, not 3/3 |
| G3 | wave4 `program/lanes.json` denies `lib/captcha/**` globally | captcha cannot be landed by any wave4 lane |
| G4 | MCP/protocol enum on the old server lacks captcha actions | normal clients cannot call them |
| G5 | No key-leak check specific to solver keys; bench names can lie | secrets/evidence risk |
| G6 | Live eval has no dependency/step contract in the wave4 eval | a skip could look like a pass |
| G7 | No repeatable skill for the captcha procedure | each run re-learns the flow |
| G8 | Orientation override is not callable through the extension's tab debugger on Chrome 156 | tilt/orientation BLOCKED; browser-level CDP works but the extension does not have it (E-23) |
| G9 | Editing unpacked extension files does not hot-reload the service worker | live tests can run stale code (E-26); reload/relaunch before evidence |
| G10 | A lane edited `test/unit/human-pointer.test.mjs` outside its allowlist | process violation; owner ratification required (E-24) |

## 4. Human-like action set — status

The pasted list after `## Bộ hành động "human-like interaction"` was cut off.
This matrix is reconstructed from the repo; if the user's list differs, it is
the source of truth and this table is updated before coding.

| Group | Actions | Status |
|---|---|---|
| Pointer/mouse | move (min-jerk/Bézier), hover dwell, click, double/triple, right/middle, drag, wheel tilt, pointer lock | DONE (live) |
| Keyboard | type with rhythm, hotkey, key down/up, IME, autocomplete | DONE |
| Scroll | wheel/smooth/inertia, backtrack, until, horizontal, into view | DONE |
| Forms | fill, select, checkbox, date, upload, contenteditable, autofill pick | DONE |
| Touch | tap, swipe, pinch, rotate, long-press, multi-touch, edge gestures, deadline | DONE (live) |
| Pen | hover, down/move/up, tap, stroke, barrel; eraser/pencil hover | DONE; eraser/pencil are E_UNSUPPORTED |
| Sensors | orientation, tilt, shake, magnetometer, ambient light, GPS, battery | orientation/tilt BLOCKED on Chrome 156 tab debugger (-32601, E-23); battery host gap; proximity/barometer E_UNSUPPORTED. Magnetometer/ambient/GPS implemented but not re-verified live on the worktree build |
| Window/tabs | maximize/minimize/restore/close/fullscreen, snap/resize/activate, tabs | DONE |
| Stealth/anti-bot | webdriver flags, canvas/webgl/audio/fonts, UA/timezone, human timing | PARTIAL — `lib/stealth-v2.mjs` changes are uncommitted on `D:\Tools` |
| Captcha | challenge shot/answer, tiles, token, page acceptance, 3-target eval | 2/3; login target open |
| OTP/2FA, credential entry | not in scope; never automated | NOT SUPPORTED by design |

## 5. Workstreams and phases

### P0 — Research delta (running)

Owner: `wave4-research` subagent (Qoder DeepSeek-Flash). Output:
`docs/human/RESEARCH-CAPTCHA-WAVE4.md` + new sources in
`docs/human/SOURCES.md`. Must cover target topology, solver options, ToS, and
the 2/3 truth. No code.

### P1 — Land the proven captcha work (no new features)

- Decide the policy route (section 10, D1).
- Rebase/branch from `integration/wave-4`; apply the `D:\Tools` captcha diff
  file by file, excluding keys and benches.
- Resolve overlaps with the wave4 device changes in `lib/tools-actions.js`,
  `lib/human/touch.mjs`, `lib/capabilities.js`, `lib/protocol.js`.
- Acceptance: full suite green; targets 1 and 2 still pass on the worktree
  build; no key in the diff.

### P2 — Login target solver

- Keep `xcaptcha_pair_match.py` (SIFT/EasyOCR) as the first pass; fail closed on
  low confidence.
- Add a local-first VLM solver behind env config: `CAPTCHA_VLM_URL`,
  `CAPTCHA_VLM_MODEL`, optional `CAPTCHA_VLM_KEY` (local endpoints usually need
  none); hosted fallback via `GEMINI_API_KEY` or an OpenAI-compatible endpoint.
- Prompt contract: return 2 of 8 cell indices plus a confidence; reject if
  confidence < threshold; retry once on transport failure; never guess.
- Acceptance: login target reaches the Google account chooser with the button
  uncovered; `passwordFieldsFilled: 0`.

### P3 — Strict 3/3 eval

- `scripts/captcha-eval.mjs` must assert `summary.passed === summary.targets`
  and `summary.pass === true`; single-target runs report their own summary.
- Step-level evidence: `open`, `widget`, `challenge`, `token`, `page_accept`
  (target 1); frame/cells/confirm/token (target 2); both gates/button/chooser
  (target 3).
- Tokens masked; no keys; the JSON schema `captcha-eval/1` unchanged.
- Offline `--dry-run` in hooks; live run manual/CI only.

### P4 — MCP surface refresh

- Port the captcha actions (`challenge_shot`, `challenge_answer`, `xcaptcha`,
  etc.) into `lib/protocol.js`, `lib/capabilities.js` and the MCP schema.
- Verify `opencode mcp list` and a stdio handshake from the worktree build.

### P5 — Live verification on the worktree build

- Load the worktree build via CDP `Extensions.loadUnpacked` in a throwaway
  profile (never `D:\Tools`), drive the three URLs, record evidence, then close
  the throwaway browser.
- PASS only at 3/3 with page-observed signals. A blocked step stays BLOCKED.

### P6 — Enforcement, hooks, skills, docs

- Key-leak checks: reject `AIza...`, `CAPTCHA_VLM_KEY=...` and generic keys in
  diffs, logs and evidence; keep `docs/captcha/**` out of public output.
- Hooks: pre-commit runs captcha plan/dry-run + secrets; pre-push runs the
  offline dry-run; live eval is never a push hook (network/key).
- Skill: `skills/captcha-e2e/SKILL.md` with the exact procedure and hook
  wiring; repeated procedures become tools (e.g. a "captcha-report" reducer is
  only added if the same 900-line reduction recurs).
- Error log entries for every new failure, including E-22.

## 6. Files and proposed lane

Captcha work continues under the captcha program
(`agents/captcha/lanes.json`), not the wave4 program, because
`program/lanes.json` globally denies `lib/captcha/**`. The integration into
wave4 is a separate, reviewed step.

Proposed integration lane (only if D1 chooses the lane route):

```text
Files:
- lib/captcha/**
- lib/stealth-v2.mjs
- lib/human/pointer.mjs
- lib/human/typing.mjs
- lib/human/touch.mjs
- lib/tools/pointer.js
- lib/tools/keyboard.js
- lib/tools/forms.js
- lib/tools/scroll.js
- lib/tools/actions.js
- lib/tools-extras.js
- lib/protocol.js
- lib/capabilities.js
- test/live/captcha-demo-e2e.mjs
- scripts/captcha-eval.mjs
- scripts/captcha-diag.mjs
- docs/captcha/**
- docs/human/reports/wave4-captcha.md
- opencode.json
```

Forbidden for that lane: captcha keys, `.env`, `node_modules/**`, `D:\Tools`,
`package.json`, `manifest.json`, `README.md`, `scripts/gate.mjs`,
`agents/registry.json`.

## 7. Eval contract

- The only PASS is `summary.pass === true` and `passed === 3` (or the requested
  target count in a single-target run).
- A skipped or handoff step is FAIL in strict mode.
- Target 1 requires a token **and** the page success text (or JSON success).
- Target 2 requires 2 selected cells, Confirm accepted, and the
  `wcaptcha_response` token.
- Target 3 requires both gates, the Google button uncovered by
  `elementFromPoint`, the account chooser visible, and zero password fields
  filled.
- Evidence keeps no raw token/key; timings and browser id are recorded.
- A filename never carries a result claim; E-22.

## 8. Subagents

- `wave4-research` (existing card, Qoder DeepSeek-Flash): research delta — now.
- `wave4-captcha` implementer (create only after D1/D2 approval): allowed files
  as in section 6, plan gate required, no commits.
- `wave4-verify` (existing card): live 3/3 on the worktree build, evidence only.

## 9. Definition of done

1. 3/3 strict live on the worktree build, evidence file with page signals.
2. Full suite + 13/13 gates, no secret in diff/log/evidence.
3. MCP handshake exposes the captcha actions; `opencode mcp list` connected.
4. Hooks reject a key leak and a skipped captcha eval step.
5. Error log includes every incident, including the false "3of3" name.
6. No commit/push/merge without explicit approval.

## 10. Decisions needed before P1

- D1 — Policy route: (a) land captcha in wave4 through a narrow
  `captcha-integration` lane that is explicitly exempted from the global captcha
  deny, or (b) keep the global deny, finish in the captcha program, and have the
  user/integrator merge the reviewed branch. Recommendation: (b) until the
  reviewed diff is stable, then (a) for the final landing.
- D2 — Solver backend: local-first with hosted fallback — **CHOSEN
  2026-10-31**. Local VLM (Ollama `/api/chat` base64 or llama.cpp
  `llama-server --mmproj`), then Gemini/OpenAI-compatible hosted fallback; keys
  env-only. The host solver is built as `scripts/captcha-vlm.mjs` with unit
  tests in the `wave4-captcha-solver` lane, which does not touch
  `lib/captcha/**`; live wiring waits for P1 (captcha integration).
- D3 — Login scope: confirm the eval stops at the Google account chooser and
  never enters credentials (recommended and assumed).

## Appendix — commands

```bash
node scripts/captcha-eval.mjs --dry-run
node scripts/captcha-eval.mjs --target recaptcha-v2
node scripts/captcha-eval.mjs --target xcaptcha-demo
node scripts/captcha-eval.mjs --target login-google-xcaptcha
node scripts/wave4-doctor.mjs --lane wave4-captcha --plan <plan>
node scripts/diag.mjs -- node --test "test/**/*.test.mjs"
node scripts/gate.mjs
```
