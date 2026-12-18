# REPORT — human-research (research + plan, no runtime change)

Date: 2026-10-30. Branch: `research/human-interaction`. Base: `main @ a5bc1c2`,
v2.39.18. Lane: `human-research`. Scope change applied the same day: human-like
interaction only; captcha material removed from every deliverable.

## Scope

- `docs/human/SOURCES.md` — 20 dated sources, 7 types, each URL fetched.
- `docs/human/RESEARCH.md` — current behaviour, 8-group gap matrix, algorithms,
  risk register, open questions.
- `docs/human/PLAN-NOTES.md` — ordered tasks, serialization, budget cuts.
- No file outside `docs/human/**` was written. No runtime code, no test, no
  script, no worktree.

## Method

Read-only review of `lib/human.js`, the `hover`/`scroll`/`press_key` handlers in
`lib/tools.js`, and the `click`/`type` paths in `lib/tools-actions.js`, against
`program/PROGRAM.md` §1 and §5 and `program/ERRORS.md` E-H001…E-H015. Web
research on 2026-10-30: CDP Input, Playwright actionability, MV3 worker
lifecycle, MDN `isTrusted`, devtools-protocol, four human-input libraries/blog,
four papers (Fitts, min-jerk, bot-detection measurement, keystroke biometrics),
three Stack Overflow threads, three X posts, one Chromium issue.

## Findings

1. The layer is **opt-in and partially inert**: `human` defaults to `false`
   (E-H001), and the parts that do exist are clamped — `sleep(min(dtMs,25))` in
   `moveHumanPointer`, `min(flightMs,45)`/`min(dwellMs,35)` in typing. A path can
   report 900 ms and finish in ~300 ms, so "human" is currently a claim the result
   data cannot support.
2. Pointer has no canonical WindMouse integration (no inertia, no velocity clip)
   and no hover dwell/leave, no multi-click cycles, no pointer drag, no
   `mouse_out`. Overshoot exists only as appended homing steps.
3. Scroll wheels at a fixed `(400,400)`, never moves the pointer first, has no
   momentum/pause/backtrack/`until`, and silently falls back to
   `window.scrollBy` — an untrusted path that the result does not fail on.
4. Keyboard and forms are the strongest areas but the contract actions are
   missing: `key_down`/`key_up`/`hotkey`/`cut`/`copy`/`undo`/`redo`/`select_all`,
   `focus`/`blur`/`validate`/`toggle`/`date`/`slider`/`reset`. `checkbox` uses
   `el.click()`, which is always untrusted (S04).
5. 51 named capabilities from PROGRAM §1 have no `chrome_act` action string
   today; the capability often exists behind `computer` + `computerAction` or as
   a `chrome_page` action, which breaks the "one action string per runtime
   action" rule that the MCP lane is supposed to enforce.

## Verification (commands actually run)

```text
git status --short                 -> clean before this lane; only docs/human/** added
Select-String lib/human.js ^export -> 14 exported functions, facade currently inline
Select-String lib/tools.js hover|scroll|press_key -> 3 handlers located, quoted in RESEARCH §2
Select-String mcp/src/index.js ACT_ACTIONS -> 16 actions, no mouse_move/drag/key_down
node -e "<snowflake id>"           -> S14 2026-07-22, S15 2026-03-14, S16 2026-04-20
webfetch (20 URLs)                 -> 200; 3 candidates dropped, see SOURCES.md
node scripts/program-guard.mjs --lane human-research --staged   -> run before commit
```

No live browser page was driven; no form was submitted; no credential, cookie or
token was read. Nothing in this report is a runtime claim.

## New ERRORS (move to `program/ERRORS.md` in the integrator lane)

- **E-H016** — research read order points at `docs/captcha/AGENT-ERRORS.md`,
  which does not exist; the registry is `program/ERRORS.md`. Fix the prompt, not
  the reader.
- **E-H017** — PROGRAM §5 names `clickCount` and `deltaX`/`deltaY`, the wire uses
  `click_count` and `delta_x`/`delta_y`. One name must win in the schema lane
  before any doc is generated from it.
- **E-H018** — human pacing truncates every sleep to 25/35/45 ms, so reported
  `durationMs` is intended, not measured. Any eval that trusts it can pass a
  burst as human.
- **E-H019** — `scroll` swallows a CDP failure and falls back to
  `window.scrollBy`; the untrusted path is recorded in `how` but never fails the
  step, which is the "no fake success" invariant applied to input trust.

## Risks carried forward

R1 bot detection is environmental (S12) · R2 timing clamps (E-H018) ·
R3 untrusted fallbacks (E-H019, S04) · R4 background-tab key loss ·
R8 280 KB budget with 15 KB headroom. Full table in `RESEARCH.md` §5.

## Next

T01 `human-slices` (move-only extraction, net-zero gzip), then T03 `human-pointer`.
Live browser verification is not part of this lane and was not performed.
