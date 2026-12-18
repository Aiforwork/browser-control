---
name: human-interaction-e2e
description: Repeatable, evidence-gated loop for human-like browser interaction in OpenCode Browser Control — pointer, hover, click variants, drag, scroll, keyboard, forms, touch, media and realism. Use when testing or extending human actions. Captcha solving is a separate program and out of scope.
---

# Human-like Interaction E2E

## When to use

- Adding or changing pointer, scroll, keyboard, form, touch, media or realism
  behavior in `D:\Tools\opencode-chrome-extension`.
- Running the human-interaction eval.
- Diagnosing a failed live step without reading a 900-line log.

## Preconditions

```text
extension version 2.39.18+ loaded in Chrome
MCP bridge reachable; schema has the actions under test
node 24+, repo at main or the lane branch
no secret in env
```

## Loop

1. **Route the lane.** Pick one lane from `program/lanes.json`; never edit a file
   outside it.
2. **Guard before commit.**
   ```powershell
   node scripts/program-guard.mjs --lane <lane> --staged
   ```
3. **Targeted test only.**
   ```powershell
   node --test test/unit/<lane-test>.mjs
   ```
4. **Live check with the real browser**, one scenario at a time:
   ```text
   chrome_tab  action=browsers
   chrome_tab  action=list
   chrome_page action=navigate url=<target>
   chrome_page action=snapshot
   chrome_act   action=... human=true
   chrome_page action=assert kind=ui|url|network|console
   ```
5. **Evidence.** Record target, step, status, duration, `via`, `points`,
   `dwellMs`, screenshot hash. A pass needs an observed page signal.
6. **Diagnose failures with the filter, not the full log.**
   ```powershell
   node scripts/fail-lines.mjs --log <run.log> --context 1
   ```
7. **Promote repetition.** If the same command or sequence is used twice in one
   task, move it into `scripts/` with `--self-test` and reference it here.
8. **Report.** Standard handoff:
   ```text
   PLAN (<=200 words)
   FILES CHANGED
   BEHAVIOR (before/after)
   TESTS (command + result)
   GUARD (command + result)
   GZIP DELTA
   ERRORS (link to docs/human/reports/<lane>.md)
   RISKS / UNVERIFIED
   NEXT
   ```

## Human groups (the only acceptance surface)

| Group | Required signal |
|---|---|
| A Pointer | tooltip, selected word, context menu, moved item, non-empty selection |
| B Scroll | element centered, dwell honored, backtrack, horizontal offset, bounce |
| C Keyboard | exact final text, clipboard, undo, suggestion accepted |
| D Forms | validation message, state match, file listed, submit payload, reset |
| E Navigation | URL/history, tab count, download, print preview |
| F Touch | touch events, zoom change, rotation, deceleration |
| G Media | time advanced, volume change, fullscreen, copied text |
| H Realism | non-collinear path, dt variance, overshoot, typing variance, pauses |

Captcha is **not** part of this list. Do not add captcha steps and do not block
the human eval on a captcha result.

## Hard stops

- need a file outside the lane
- >3 files or >300 added lines in one commit
- gzip delta > +1KB
- same test fails 3 times
- any secret-looking value in a diff
- a pass with no page-visible signal
- a "human" claim with `points < 4` or `durationMs = 0`

Report the stop; do not bypass with `--no-verify`, do not widen a timeout to hide
a failure, do not disable a test.
