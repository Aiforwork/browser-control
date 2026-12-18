# WAVE-1 — human-like interaction integration

Date: 2026-10-30. Branch: `integration/wave-1`. Base: `main` v2.40.0 (captcha
program) + cap PR #68. Release: **v2.41.0**.

## Scope

Human-like interaction only. No captcha code, no captcha eval.

## Lanes merged

| Lane | Tools | Tests | Evidence |
|---|---:|---:|---|
| `human-slices` | 0 (move-only) | 6 | `docs/human/reports/human-slices.md` |
| `human-pointer` | 4 (`mouse_move`, `drag`, `select_text`, `mouse_out`) | 8 | `docs/human/reports/human-pointer.md` |
| `human-scroll` | 2 (`page_scroll`, `scroll_into_view`) | 11 | `docs/human/reports/human-scroll.md` |
| `human-keyboard` | 10 (+5 chord aliases) | 12 | `docs/human/reports/human-keyboard.md` |
| `human-forms` | 9 | 7 | `docs/human/reports/human-forms.md` |
| `human-touch` | 1 (`touch`: tap/double/long/swipe/pinch/rotate/drag/fling) | 14 | `docs/human/reports/human-touch.md` |
| `human-mcp` | 32 actions mapped 1:1 (26 + the 6 late ones) | 8 | `docs/MCP-HUMAN-TOOLS.md` |
| `human-eval` | — | 16 | `docs/human/EVAL.md` |

Total registry: **79 tools** (47 existing + 32 human actions; the six late
actions `drag_and_drop`, `media`, `resize_window`, `activate_window`, `clear`
and `stop_loading` landed in `integration/human-v2`).

## Measurements

```text
lib/*.js gzip        139.2KB / 144KB
total lib gzip       295.6KB / 304KB
raw                  1004.7KB
modules              99
largest file         57.9KB
tests                753 passed
gates                13/13
```

The caps were raised in PR #68 (separate measured chore PR): 128/280 -> 144/304.

## Release

```text
v2.41.0
109 files, 445,827 bytes
sha256 c2c1c64bb79c3ed9117ed31dc9709ef8db921399df1b2e4b6b92fb962337b17e
unsigned (not signed, not tagged, not published)
```

## Verification

```text
npm run gate            13/13 (753 tests)
npm run package         OK
npm run release:verify  OK
node scripts/program-guard.mjs --self-test   17 checks
node scripts/fail-lines.mjs --self-test       5 checks
node scripts/human-eval.mjs --self-test      12 checks
```

Live Chrome eval (8 groups A-H) is still **pending**: the loaded extension in
Chrome is v2.39.18, so the new tools are not in the live registry yet. After the
wave merges: reload the unpacked extension, restart the MCP server, then run
`node scripts/human-eval.mjs --target all`.

## Merge history

```text
#63  program guardrails + policy          MERGED
#66  research + sources + plan            MERGED
#67  captcha v2.40.0 (external program)   MERGED
#68  cap 144/304                          MERGED
#64  human slices                         superseded by wave-1
#65  human eval                           superseded by wave-1
```
