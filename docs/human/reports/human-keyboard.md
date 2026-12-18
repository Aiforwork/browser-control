# human-keyboard — worker report

Branch `feat/human-keyboard` (base `feat/human-slices` @ `32e01cf`), worktree
`D:\wt\occ\human-keyboard`. No files outside the lane allowlist were touched:
`lib/tools.js`, `lib/human/index.mjs` and `test/unit/human-core.test.mjs` are
untouched.

## Commits

| Commit | Change | Guard |
|---|---|---|
| `4c6b821` | register `key_down/key_up`, `hotkey`, `copy/cut/paste/undo/redo/select_all`, `autocomplete` inside `registerPressKey` | 1 file / 227 lines |
| `9a78a14` | FakeCdp unit test for every new action | 1 / 232 |
| this report | evidence, gaps | 1 / - |

## Behavior

- `key_down`: `parseKey` on the key plus optional `modifiers` (string, array or
  bitmask) → one `keyDown`. Held keys are tracked per tab, capped at 8. Held
  modifier bits apply to later `key_down`/`key_up`/`hotkey` (Shift+a types `A`).
- `key_up`: releases the matching held key (or the last one), removes the
  released modifier's bit from the payload (Chrome/Puppeteer semantics), then
  clears the entry. No key and nothing held → `E_BAD_ARGS`. Explicit key after a
  worker recycle → still sends `keyUp`, reports `held:false`.
- `hotkey`: `["A","Control"]` and `"Ctrl+A"` both normalize to `Control+A`;
  modifier order is fixed Control, Alt, Shift, Meta; `repeat`, `holdMs`.
- `copy/cut/undo/redo/select_all`: real `Control+C/X/Z/Y/A` chords; `meta:true`
  swaps Control for Meta.
- `paste`: `ref/selector` is rejected with `E_UNSUPPORTED` (no silent focus
  guess). With text: `navigator.clipboard.writeText` in the page under
  `userGesture:true, awaitPromise:true`, then `Control+V` (`via:"clipboard"`);
  on failure `Input.insertText` with `via:"insertText"` and `fallbackReason`.
  Without text: `Control+V` only.
- `autocomplete`: `tab` → Tab, `enter` → Enter, `escape`, `arrowup`, default
  `arrowdown` → ArrowDown+Enter; records `sent`, `acceptedWith`, `keyDelayMs`.
- Every event is built with `parseKey` + `keyEventPayloads`; Ctrl/Alt/Meta
  chords are sent as `rawKeyDown` so a shortcut never arrives as text; every
  tool activates the tab through `P` and reports `activated`.
- `press_key` is byte-identical (`git diff` = 220 insertions, 0 deletions);
  H2.11 and human-core H1.4 assert its payload, repeat and text.

## Evidence

```text
node --test test/unit/human-keyboard.test.mjs  -> 12/12 pass
node --test test/unit/human-core.test.mjs      -> 6/6 pass
node --check lib/tools/keyboard.js             -> clean
node scripts/program-guard.mjs --lane human-keyboard --staged
  commit 1: OK 1 file(s), 227 added line(s)
  commit 2: OK 1 file(s), 232 added line(s)
gzip lib *.js|*.mjs, level 9, path order       -> 265.69 -> 269.16 KB (+3.47 KB)
  legacy *.js scope                            -> 120.42 -> 123.89 KB / 128 KB
no new dependency, no package.json/manifest change
```

## Known gaps

1. `paste` cannot resolve `ref`/`selector`: `registerPressKey` gets no target
   resolver (it lives in `lib/tools.js`, out of lane scope). MCP must document
   "focus first" or the integrator passes one; until then the tool fails loudly.
2. `copy`/`cut` are trusted chords, but the clipboard is not read back (a
   read-back can prompt). Group C proves it by pasting into a scratch field.
3. Ctrl+Alt (AltGr) text is suppressed because those chords are `rawKeyDown`;
   layouts that type through AltGr must use `type`/`insertText`.
4. Held-key state is per service-worker instance. After a recycle, `key_up`
   without `key` throws `E_BAD_ARGS`; pass the key to release. No stuck browser
   modifier is possible because CDP modifiers are carried per event.
5. This lane adds 10 tools. `lib/protocol.js` (`TOOL_NAMES`, 47) and the README
   tool count are now stale, so gate `contract`/`docs` and
   `test/unit/release.test.mjs` (toolCount 47) stay red until `human-mcp` maps the
   actions 1:1 and the integrator refreshes protocol/README/public API.
6. Clipboard write needs a secure context and a live user gesture; `http://`
   pages fall back to `insertText` by design.
7. No live browser run in this lane (rule); live eval group C is the proof.
8. `autocomplete` also accepts `enter`/`escape`/`arrowup` beyond the contract's
   ArrowDown+Enter and Tab; the default is ArrowDown+Enter.
9. Legacy `*.js` gzip headroom is now 4.1 KB; the remaining `.js` lanes
   (forms/pointer/scroll) can exceed 128 KB, so the integrator cut list applies.
