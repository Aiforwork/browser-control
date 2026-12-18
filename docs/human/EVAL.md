# Human interaction eval — runner contract

Source of truth for pass/fail: `program/EVAL.md` (human-like interaction only).
This file fixes the names, evidence rules and commands used by this lane.

## Targets

| CLI value | What runs | Pass gate |
|---|---|---|
| `human` | groups A–H on the local fixture + real Chrome | 8/8 groups |
| `all` | same as `human`; one value for wrappers/CI | 8/8 groups |

Captcha targets are a separate program and must not be added to
`test/live/human-interaction.mjs`. A captcha skip is not a human-eval failure.

## Live step IDs

| Group | Steps |
|---|---|
| A Pointer | `A1-hover-tooltip`, `A2-click-variants`, `A3-middle-click-tab`, `A4-drag-and-drop`, `A5-select-and-out`, `A6-blur-validation` |
| B Scroll | `B1-wheel-5-steps`, `B2-dwell-backtrack`, `B3-scroll-into-view`, `B4-page-down-up`, `B5-horizontal-overscroll` |
| C Keyboard | `C1-type-typos`, `C2-copy-paste`, `C3-undo-redo`, `C4-tab-enter`, `C5-autocomplete-key-up` |
| D Forms | `D1-focus-fill`, `D2-blur-validate`, `D3-toggle-radio`, `D4-date-slider`, `D5-file-upload`, `D6-submit-reset` |
| E Navigation | `E1-navigate-back-forward`, `E2-reload`, `E3-tab-lifecycle`, `E4-download`, `E5-print-pdf` |
| F Touch | `F1-touch-tap-double`, `F2-long-press`, `F3-swipe-fling`, `F4-pinch`, `F5-rotate` |
| G Media | `G1-play-pause`, `G2-seek-volume`, `G3-fullscreen`, `G4-zoom-screenshot`, `G5-copy-dwell` |
| H Realism | `H1-bezier-path`, `H2-overshoot-correct`, `H3-variable-typing`, `H4-think-pause`, `H5-focus-switching`, `H6-resize-activate` |

A failed step stops the target; later steps are not recorded as passes.

## Action names (extension tool surface)

Canonical names below exist in `lib/protocol.js` `TOOL_NAMES`; the runner asserts
each against `capabilities` before use (a missing tool is `E_SCHEMA_DRIFT`).

- Pointer: `hover`, `mouse_move`, `click` (`button`, `clickCount`), `drag`,
  `select_text`, `mouse_out`.
- Scroll: `scroll` (`deltaX`/`deltaY`, `steps`, `pauseMs`, `backtrack`,
  `horizontal`), `page_scroll`, `scroll_into_view`.
- Keyboard: `type` (`typoRate`, `correctTypos`, `thinkPause`, `pauseMs`),
  `press_key`, `hotkey`, `copy`, `paste`, `undo`, `redo`, `key_down`, `key_up`.
- Forms: `focus`, `blur`, `validate`, `toggle`, `radio`, `date`, `slider`,
  plus the existing `upload_file`.
- Touch: `emulate {action:"touch"}`; `click {gesture:"tap"|"double_tap"|
  "long_press"}`; `scroll {gesture:"swipe"|"pinch"|"rotate"|"fling"}`;
  `emulate {action:"touch_reset"}`.
- Media/realism: `screenshot`, `emulate {action:"viewport"}`,
  `tabs_activate`, `mouse_move {human,windMouse,jitter,overshoot}`, `focus`.

### Alias and unsupported policy

- `drag_and_drop` is **not** a tool. `drag` is the canonical name; an alias may
  only be added with a contract test in `test/unit/human-eval-contract.test.mjs`.
- `media`, `resize_window`, `activate_window` are **not** tools. They were
  phantom names; the runner no longer calls them. Media steps drive the fixture
  video through the page DOM (`evaluate`), resizing uses
  `emulate {action:"viewport"}`, and activation uses `tabs_activate`.
- A fallback is allowed only when it is explicit: `via: "dom"` plus
  `fallbackReason` naming the missing tool, with a page-observed signal. A
  silent DOM path, a skip, or "no exception" is a failure, not a pass.
- A genuinely unsupported capability is recorded as a failed step with
  `E_UNSUPPORTED` (or the explicit fallback above). It is never recorded as
  `pass`, never as `skip`.

The contract test reads the runner statically and fails on any `T("name")` that
is not in `TOOL_NAMES`, so a phantom name cannot reach a live run.

## Evidence

Every record carries `target`, `group`, `step`, `action`, `status`,
`startedAt`, `durationMs`, `attempt`, `evidence`, `error`.

- `pass` requires `evidence.signal` and `evidence.observed`: a page-visible
  signal (text, selection, scroll offset, trusted event, URL, payload).
- Human actions require `evidence.via` from the closed enum `cdp`, `dom`,
  `touch`; a missing or unknown value is `E_NO_VIA`.
- A page-DOM fallback also requires `evidence.fallbackReason` naming the tool
  that is missing. `scripts/human-eval.mjs` rejects a pass without it.
- Every required step id in the table above must appear at least once
  (`E_STEP_MISSING`). One passing step does not complete a group.
- `skip` is `E_SKIP`; `handoff`/`blocked`/`partial` is `E_HANDOFF`; an unknown
  status is `E_STATUS_UNKNOWN`. None of them can be converted to a pass.
- No token, cookie, password, email or API key is stored. `bench/human-eval.json`
  is sanitized again by the wrapper before the atomic write.

## Commands

```powershell
node scripts/fail-lines.mjs --self-test
node scripts/program-guard.mjs --self-test
node --test test/unit/fail-lines.test.mjs test/unit/program-guard.test.mjs
node --test test/unit/human-eval-contract.test.mjs
node scripts/human-eval.mjs --self-test
node scripts/human-eval.mjs --target all
node scripts/human-eval.mjs --results <run.json> --out bench/human-eval.json
node scripts/fail-lines.mjs --log bench/human-eval.log --context 1 --max 20
```

`--target all` needs Chrome with the extension loaded and the human runtime
merged. Unit tests and `--self-test` are fixture-only and never live evidence.
Exit 0 means 8/8 groups and every step passed; a forced failure must exit 1 and
print one actionable `FAIL human-eval [E_*] ...` line.
