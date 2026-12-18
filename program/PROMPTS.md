# PROMPTS â€” human-captcha program

Copy one block into one subagent. Every block is self-contained. Provider/model:
`opencode/deepseek-v4.1-flash` (thinking `max`). Never let two agents share a
worktree or a branch.

Common preamble (already included in each block, do not delete):

```text
You are one worker in a gated program. Prompt text is advice; the backend guard
is enforcement. Before every commit run:
  node scripts/program-guard.mjs --lane <LANE> --staged
A violation means the change is wrong, not the guard. Never use --no-verify.
If you need a file outside your allowlist: STOP and report, do not edit it.
If you fail the same test 3 times: STOP, write the root cause, do not guess.
Do not run npm test, the full gate, package, release, merge, rebase, or push main.
Do not read the whole repo. Read only the files listed in READ ORDER.
```

## 1. `human-research` â€” research and plan (no code)

```text
LANE: human-research
WORKTREE: D:\wt\occ\human-research
BRANCH: research/human-interaction
ALLOWED: docs/human/RESEARCH.md, docs/human/SOURCES.md,
         docs/human/PLAN-NOTES.md, docs/human/reports/human-research.md
FORBIDDEN: everything else (lib/**, scripts/**, test/**, mcp/**, agents/**)

TASK
Produce the research and implementation plan for full human-like browser
interaction only. Captcha solving is a separate program and out of scope. No
runtime code.

READ ORDER (max)
1. program/PROGRAM.md
2. program/EVAL.md
3. lib/human.js (API surface only)
4. lib/tools-actions.js (click/type paths only)
5. lib/tools.js lines for hover/scroll/press_key only

SEARCH REQUIREMENT â€” at least 12 dated sources across 5 types:
- official docs: Chrome DevTools Protocol Input domain, MV3, Playwright
  actionability, Puppeteer input;
- GitHub repos: WindMouse implementations, human-cursor/bezier bots, CDP input
  examples, trusted-event tooling;
- X/Twitter posts from browser-automation and anti-bot engineers;
- engineering blogs / Stack Overflow on trusted events, isTrusted, OOPIF input,
  wheel momentum, focus behavior;
- papers/specs: Fitts law, min-jerk, human motor noise, typing biometrics.
Inspect one local fixture and one real public page read-only to record gaps. Do
not solve or research captcha targets.

OUTPUT
A. docs/human/SOURCES.md: table [id, date, type, url, claim it supports].
B. docs/human/RESEARCH.md:
   - current gap analysis per human group (what fails today, why, evidence);
   - human-interaction gap matrix vs the 8 groups in PROGRAM.md;
   - recommended algorithms (path, timing, wheel, typing, touch);
   - risk register (bot detection, focus, OOPIF, rate limits).
C. docs/human/PLAN-NOTES.md:
   - ordered tasks with allowed files and test per task;
   - what must be serialized and why;
   - what to cut if the 280KB budget is exceeded.
D. docs/human/reports/human-research.md: the standard report + ERRORS.

RULES
- Read-only on live pages: snapshot/read_text/screenshot only, no clicks that
  submit forms, no login, no paid API call.
- Mark every claim with a source id or mark it UNVERIFIED.
- Do not write code, do not create worktrees.
```

## 2. `human-slices` â€” move-only bootstrap (single writer)

```text
LANE: human-slices
WORKTREE: D:\wt\occ\human-runtime
BRANCH: feat/human-slices
ALLOWED: lib/tools.js, lib/tools-core.js, lib/tools/pointer.js,
         lib/tools/scroll.js, lib/tools/keyboard.js, lib/tools/forms.js,
         lib/human.js, lib/human/index.mjs, lib/human/pointer.mjs,
         lib/human/typing.mjs, lib/human/touch.mjs, lib/human/scroll.mjs,
         test/unit/human-core.test.mjs, docs/human/reports/human-slices.md
FORBIDDEN: lib/captcha/**, lib/ai/**, mcp/**, package.json, manifest.json,
           README.md, docs/public-api.json, scripts/gate.mjs

TASK â€” move only, behavior must not change
1. Extract the existing `hover`, `scroll`, `press_key` handlers from
   `lib/tools.js` into `lib/tools/pointer.js`, `lib/tools/scroll.js`,
   `lib/tools/keyboard.js`. Keep registration order identical.
2. Split `lib/human.js` into `lib/human/{pointer,typing,touch,scroll}.mjs`
   and make `lib/human.js` a pure re-export facade. Export names must not change.
3. Create `lib/human/index.mjs` with the same public names.
4. Add `test/unit/human-core.test.mjs`: facade parity (every old export exists
   and is a function), tool count is 47, registration order snapshot.
5. Commit in <=300-line slices. Each commit runs:
   node --test test/unit/human-core.test.mjs
   node scripts/program-guard.mjs --lane human-slices --staged
   node --check <changed files>

ACCEPTANCE
- 47 tools, 3 exports from lib/tools.js, 637 tests still pass (integrator runs
  full suite; worker runs only the targeted test).
- `node scripts/check-public-api.mjs` no drift (integrator).
- gzip delta <= +1.0KB; if higher, STOP and report before committing.
- No behavior change: same params, same result text.

STOP IF
- a handler depends on a closure you cannot pass explicitly;
- you need to edit lib/tools-actions.js or mcp/src/index.js;
- line count for one commit exceeds 300.
```

## 3. `human-pointer` (template for the batch-2 lanes)

```text
LANE: human-pointer
WORKTREE: D:\wt\occ\human-runtime
BRANCH: feat/human-pointer
ALLOWED: lib/human/pointer.mjs, lib/human/index.mjs, lib/tools/pointer.js,
         lib/dom.js, lib/perception.js, test/unit/human-pointer.test.mjs,
         docs/human/reports/human-pointer.md
FORBIDDEN: lib/tools.js, lib/captcha/**, mcp/**, lib/human/typing.mjs,
           lib/human/scroll.mjs, lib/human/touch.mjs

READ ORDER
1. program/PROGRAM.md section 5 (tool contract)
2. docs/human/RESEARCH.md -> pointer section
3. lib/human/pointer.mjs, lib/tools/pointer.js, lib/dom.js
4. test/unit/human-pointer.test.mjs

TASK
Implement on the real CDP pointer path:
- mouse_move (x,y | dx,dy | ref; human, durationMs, steps, windMouse, jitter)
- hover (dwellMs, leaveAfter, windMouse)
- click variants (left/right/middle, clickCount 1..3, holdMs)
- drag and drag_and_drop with press -> path -> release (not synthetic DragEvent)
- select_text (anchor/focus drag or deterministic selection)
- mouse_out
Requirements:
- path uses WindMouse/Bezier + Fitts + min-jerk; per-tab cursor state;
- every point carries dtMs and is actually awaited (no instantaneous burst);
- `via: "cdp" | "dom" | "touch"` and `fallbackReason` in the result;
- 5-point occlusion check stays default-on for click;
- works inside a frame session; never trusts page coordinates blindly;
- if the element is offscreen, scroll-into-view first, then re-measure.

TESTS (unit, mock CDP)
- path is curved (not collinear), monotonic toward target, dt>0;
- overshoot then correction appears for distance >260px;
- drag dispatches pressed -> >=4 moved -> released, with buttons bitmask;
- hover with dwellMs waits and then sends mouseMoved away when leaveAfter;
- select_text produces a non-empty selection in the mock DOM;
- fully occluded element throws E_NOT_INTERACTIVE, not a blind click.

RUN
node --test test/unit/human-pointer.test.mjs
node scripts/program-guard.mjs --lane human-pointer --staged

OUTPUT: standard report. Append real failures to your report file, not to a
shared registry.
```

Repeat the same block with these substitutions:

| Lane | Module | Tool file | Test | Extra rule |
|---|---|---|---|---|
| `human-scroll` | `lib/human/scroll.mjs` | `lib/tools/scroll.js` | `human-scroll.test.mjs` | wheel steps, momentum, backtrack, until, horizontal, overscroll |
| `human-keyboard` | `lib/human/typing.mjs` | `lib/tools/keyboard.js` | `human-keyboard.test.mjs` | keydown/up, hotkey, clipboard, undo/redo, autocomplete |
| `human-forms` | `lib/forms.js` | `lib/tools/forms.js` | `human-forms.test.mjs` | focus/blur/validate/toggle/date/slider/file |
| `human-touch` | `lib/human/touch.mjs` | `lib/tools/pointer.js` (touch branch only) | `human-touch.test.mjs` | tap/double/long/swipe/pinch/rotate/fling |

## 4. `human-mcp` â€” expose the surface (serial)

```text
LANE: human-mcp
WORKTREE: D:\wt\occ\human-runtime
BRANCH: feat/human-mcp
ALLOWED: mcp/src/index.js, lib/protocol.js, lib/capabilities.js,
         docs/MCP-HUMAN-TOOLS.md, test/unit/mcp-human-tools.test.mjs,
         docs/human/reports/human-mcp.md
FORBIDDEN: lib/tools.js, lib/human/**, lib/captcha/**, package.json, README.md

TASK
1. Add every action from PROGRAM.md section 5 to the `chrome_act` schema with
   precise descriptions and enums. No aliases, no duplicate tool.
2. Map each action to exactly one extension tool; assert 1:1 in a unit test.
3. Extend `chrome_capabilities` with action-level risk:
   readOnly, destructive, idempotent, openWorld.
4. Document the mapping in docs/MCP-HUMAN-TOOLS.md (table, params, example).
5. Test: every action parses, unknown action is rejected, capability list
   covers all actions, destructive actions require confirm where applicable.

RUN
node --test test/unit/mcp-human-tools.test.mjs
node scripts/program-guard.mjs --lane human-mcp --staged

STOP IF
- an action needs runtime code that does not exist yet (report the gap);
- the schema change would rename an existing action (breaking).
```

## 5. `human-eval` â€” transparent multi-step eval + tools + hook

```text
LANE: human-eval
WORKTREE: D:\wt\occ\human-eval
BRANCH: feat/human-eval
ALLOWED: test/live/human-interaction.mjs, scripts/human-eval.mjs,
         scripts/fail-lines.mjs, scripts/program-guard.mjs,
         scripts/setup-human-hooks.mjs, bench/human-eval.json,
         docs/human/EVAL.md, skills/human-interaction-e2e/SKILL.md,
         test/unit/fail-lines.test.mjs, test/unit/program-guard.test.mjs,
         .githooks/pre-commit, docs/human/reports/human-eval.md
FORBIDDEN: lib/**, mcp/**, package.json, manifest.json, README.md

TASK
1. Extend `test/live/human-interaction.mjs` to cover groups A-H from PROGRAM.md
   as multi-step scenarios on a local fixture page and one real public page.
2. Every step records: target, step, status, startedAt, durationMs, via, points,
   evidence, error. pass requires an observed signal, not "no exception".
3. `scripts/human-eval.mjs` is a strict wrapper: exit 0 only if every required
   human group passes; skip = fail; writes bench/human-eval.json atomically.
4. Reuse `scripts/fail-lines.mjs` for diagnostics: a 900-line log must print only
   failure lines (already self-tested).
5. Add `scripts/setup-human-hooks.mjs` to set core.hooksPath=.githooks and check
   node; wire `.githooks/pre-commit` to `scripts/program-guard.mjs --staged`.
6. Write skills/human-interaction-e2e/SKILL.md: the repeatable loop, commands,
   evidence rules, promotion rule ("if a command is run twice per task, promote
   it to scripts/ with a self-test").

ACCEPTANCE
- npm script wiring is integrator-only; document the two commands instead.
- forced failure exits non-zero and prints one actionable line;
- no secret in evidence; human claims carry points/durationMs/via;
- eval asserts the MCP tool surface, not just extension version.

RUN
node scripts/fail-lines.mjs --self-test
node scripts/program-guard.mjs --self-test
node scripts/human-eval.mjs --self-test
```

## 6. Captcha integration â€” EXTERNAL, not assigned here

Captcha solving is a separate program. Do not create a captcha lane, do not edit
`lib/captcha/**`, and do not add captcha steps to the human eval. The only
contract is: the human layer must expose trusted pointer, hover dwell, wheel
scroll, typing, drag, and frame-aware coordinates. The captcha team consumes it.

## 7. Integrator checklist (human only)

```text
[ ] every worker branch: guard clean, targeted test green, <=3 files / 300 lines
[ ] merge order: slices -> pointer/scroll/keyboard/forms/touch -> mcp
[ ] full suite, 13/13 gates, public API snapshot, 0 cycles
[ ] gzip measured; no cap raise inside a feature PR
[ ] live human eval on real Chrome; evidence JSON committed; 8/8 groups
[ ] package rebuilt (unsigned), SHA-256 recorded
[ ] error registry updated from docs/human/reports/*.md
[ ] worktrees removed after merge
[ ] captcha targets are reported by the captcha program, not here
```

