# PROGRAM — Human-like Interaction (captcha is external)

Status: active. Coordinator: OpenCode (this program). Program guard:
`scripts/program-guard.mjs` + `program/lanes.json` + `.githooks/pre-commit`.
Runtime target: `D:\Tools\opencode-chrome-extension`.
Baseline: `main @ a5bc1c2`, v2.39.18, 637 tests, 13/13 gates, 47 tools,
6 permissions, 90 modules, 264.9KB gzip / 280KB.

## 1. Final objective

This program owns **Track A only**. Track B (captcha) is owned by the separate
captcha platform program (`feat/captcha-platform`, `captcha-runtime`,
`captcha-demo-e2e`); it is a downstream consumer, not part of this program's
acceptance. Do not edit captcha runtime or captcha eval here.

### Track A — full human-like interaction surface
Every action in the user's 8 groups is reachable through the extension and
exposed over MCP, with a deterministic and a human profile:

1. Pointer: move, hover (+dwell/leave), click, double/triple/right/middle,
   drag, drag-and-drop, select-text, mouse-out.
2. Scroll: wheel, smooth, inertia/flick, scroll-then-pause, backtrack,
   scroll-into-view, page-up/down, horizontal/pan, overscroll bounce.
3. Keyboard: type with variable speed, key press, key down/up, hotkey,
   paste/cut/copy, undo/redo, select-all, tab/enter/escape/backspace/delete,
   arrows/space, autocomplete accept.
4. Form & control: focus, blur, fill, clear, check/uncheck, select, radio,
   toggle, slider drag, date picker, file upload/drop, submit, reset, validate.
5. Navigation: navigate, back, forward, reload, stop, new/close/switch tab,
   bookmark, history, download, print.
6. Touch/mobile: tap, double tap, long press, swipe, pinch, rotate, touch drag,
   scroll fling.
7. Media/content: play/pause/seek/volume/fullscreen/zoom, copy text,
   screenshot, dwell-read.
8. Realism layer: bezier, jitter, overshoot+correct, variable typing,
   typo+correct, dwell, think pause, randomized delay, scroll backtrack,
   fatigue/deceleration, focus switching, resize/activate window.

### Track B — captcha demo targets (EXTERNAL, not acceptance)
Owned by the separate captcha program. This program only provides the human
pointer/scroll/keyboard surface those targets consume. Do not solve captcha,
add captcha tools, or edit `lib/captcha/**` here.

The external program tracks these targets:

1. `https://2captcha.com/vi/demo/recaptcha-v2`
2. `https://xcaptcha.com/app/demo`
3. `https://2captcha.com/vi/auth/login` → `Đăng nhập bằng Google` → solve the
   xCaptcha widget → stop at the Google account chooser.

If the human layer is correct, those targets become solvable, but their pass/fail
is reported by the captcha program, not by this one.

## 2. Non-negotiable rules

- No fake tokens, no bypass of the page's verification, no credential capture.
- No secret in source, logs, screenshots, eval JSON, or commit messages.
- Humans keep the only merge decision; workers never merge or push `main`.
- Worktree per task; one writer per file; max 3 files / 300 added lines per
  commit; split larger work.
- `npm test`, full gate, package, version, README, public API snapshot and
  `lib/tools.js` are integrator-only.
- Runtime agents never edit eval/guard files; eval agents never edit runtime.
- Every claim needs evidence: command, timestamp, target, observed signal.
- Human timing is measured wall time; a clamped sleep or an intended `dtMs` is
  not evidence of human pacing.

## 3. Architecture to implement

```text
lib/human.js                 compatibility facade (re-export only)
lib/human/
  index.mjs                  public surface (integrator wires, lanes do not edit)
  pointer.mjs                path, move, hover, click, drag, select-text, leave
  scroll.mjs                 wheel, smooth, inertia, backtrack, into-view, pan
  typing.mjs                 schedule v2, hotkeys, clipboard, undo/redo
  touch.mjs                  tap, long press, swipe, pinch, rotate, fling
lib/tools/
  pointer.js                 move/hover/click variants/drag/select/leave
  scroll.js                  scroll/page/into-view/pan
  keyboard.js                type/press/keydown-up/hotkey/clipboard
  forms.js                   existing forms + focus/blur/validate/toggle/date
mcp/src/index.js             chrome_act / chrome_page / chrome_tab / capabilities
```

Rules:
- Move-only first. `lib/tools.js` stays 3 exports (`TOOLS`, `registerTools`, `te`).
- Existing public exports must not change; `check-public-api.mjs` must stay green.
- Every action accepts `human` and a profile; default profile stays compatible.
- Every action returns structured data (`via`, `points`, `durationMs`, `dwellMs`,
  `fallbackReason`) so eval can prove what actually happened.

## 4. Lanes and order

| Batch | Lane | Owns (summary) | Depends |
|---|---|---|---|
| 0 | `human-research` | `docs/human/RESEARCH.md`, `SOURCES.md`, `PLAN-NOTES.md` | — |
| 1 | `human-slices` | extraction only: `lib/tools.js`, `lib/tools/{pointer,scroll,keyboard}.js`, `lib/human/*`, `lib/human.js` facade, core test | research plan |
| 1 | `human-eval` | eval runner, evidence, `fail-lines`, guard, hook, skill | — |
| 2 | `human-pointer` | `lib/human/pointer.mjs`, `lib/tools/pointer.js`, `lib/dom.js`, `lib/perception.js` | slices merged |
| 2 | `human-scroll` | `lib/human/scroll.mjs`, `lib/tools/scroll.js` | slices merged |
| 2 | `human-keyboard` | `lib/human/typing.mjs`, `lib/tools/keyboard.js`, `lib/keyboard.js` | slices merged |
| 2 | `human-forms` | `lib/forms.js`, `lib/tools/forms.js` | slices merged |
| 2 | `human-touch` | `lib/human/touch.mjs`, `lib/tools/pointer.js` | slices merged |
| 3 | `human-mcp` | `mcp/src/index.js`, `lib/protocol.js`, `lib/capabilities.js` | batch 2 merged |
| 4 | `captcha-integration` (external) | not owned here | captcha program |
| 9 | `integrator` | merge, gate, package, snapshot, version | all |

Serialization: `human-slices` and `human-mcp` are single-writer. In batch 2,
five lanes may run in parallel only because each owns a distinct file; they must
not edit `lib/human/index.mjs`, `lib/tools-core.js`, or each other's tests.

`lib/tools/pointer.js` is shared by pointer and touch. Touch may edit only the
`dispatchTouchGesture` branch, pointer may edit only the pointer branch; if both
need the same function, the integrator splits the file first.

## 5. Tool contract (names are fixed; agents must not invent aliases)

`chrome_act` actions to add or complete:

```text
mouse_move      x,y | dx,dy | ref; human, durationMs, steps, windMouse, jitter
hover           ref|x,y; human, dwellMs, leaveAfter, windMouse
click           existing + button:left|right|middle, clickCount:1..3,
                human, holdMs, windMouse, actionability5
drag            from:{ref|selector|x,y} to:{ref|selector|x,y}; human, steps, holdMs
drag_and_drop   existing DOM path + human:true pointer path
select_text     ref|selector, startRef/endRef or anchor/focus; human
mouse_out       ref|selector|x,y; human
scroll          deltaX,deltaY, x,y, human, mode:wheel|smooth|inertia,
                until:{ref|selector|text}, pauseMs, backtrack, horizontal
page_scroll     direction:up|down, count
scroll_into_view ref|selector; human, align
key_down        key, modifiers
key_up          key, modifiers
hotkey          keys:["Control","A"] or "Ctrl+A"
paste|cut|copy  ref optional; text for paste
undo|redo|select_all
focus|blur|validate  ref|selector
toggle|radio|date|slider  ref|selector, value
media           action:play|pause|seek|volume|fullscreen|zoom; ref optional
resize_window   width,height
activate_window
```

MCP mapping rules:
- Every runtime action must have exactly one `chrome_act` action string.
- `chrome_capabilities` must report each action's risk: `readOnly`,
  `destructive`, `idempotent`, `openWorld`.
- `mcp/src/index.js` is the only schema source; no duplicate schema in docs.
- The MCP process must be restarted/reloaded before live eval; eval asserts the
  tool surface, not just the extension version.

## 6. Definition of done

```text
[ ] human-slices merged, public API unchanged, 0 cycles
[ ] 8 human groups implemented with unit tests
[ ] every action exposed over MCP and listed by chrome_capabilities
[ ] live eval: human interaction groups A-H pass on real Chrome
[ ] strict human eval exits 0 only on 8/8; forced failure exits non-zero
[ ] 637+ tests, 13/13 gates, 0 cycles, 6 permissions
[ ] lib gzip <= 280KB; no cap raise inside a feature PR
[ ] package rebuilt, unsigned, no secrets, evidence JSON committed
```

## 7. Token discipline

Each worker reads only: its lane entry, its owned module(s), one test, and the
research note section for its group. No full-repo scan. No broad `npm test`.
No reading `lib/tools.js` unless the lane owns it. Output format is fixed in
`docs/human/PROMPTS.md`.

## 8. Current status

- Baseline verified on 2026-10-30: 637 tests, 13/13 gates, 47 tools,
  264.9/280KB, 0 cycles.
- Captcha runtime/guard work is active in `D:\wt\occ\captcha-platform`,
  `captcha-runtime`, `captcha-demo-e2e`; it is a separate program. Do not edit
  those worktrees, do not solve captcha here, and do not treat its eval as this
  program's acceptance.
- This program's worktrees: `human-program` (coordination), `human-research`,
  `human-runtime` (`feat/human-slices`), `human-eval`.
