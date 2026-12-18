> **Cap nhat v2.0.0:** surface hien tai la 33 tool / 33 action; gate
> `scripts/gate.mjs` kiem tra contract `lib/tools.js` <-> `lib/protocol.js`
> <-> MCP `src/index.js` va fail neu lech. Cac gap da dong: dialog, upload,
> load/network waiting, ref theo tab, diff snapshot; con lai: iframe, download,
> response body.
# Contract audit — MCP surface vs extension `TOOLS`

Scope: extension (31 flat methods), MCP server (4 tools / 36 action entries). No source modified.

## Contract drift summary

|action|method|exists?|args OK?|problem|
|---|---|---|---|---|
|tab/browsers|listBrowsers|n/a|partial|`browser` filters "all browsers" (index.js:150, doc :124)|
|tab/list|tabs_list|yes|ignored|`tabId` advertised (index.js:140), handler takes none (tools.js:170)|
|tab/open|tabs_open|yes|OK|url/active correct (tools.js:185)|
|tab/close|tabs_close|yes|OK|—|
|tab/activate|tabs_activate|yes|OK|tab id used as window id; catch hides it (tools.js:204)|
|tab/navigate|navigate|yes|OK|fixed 1.2 s sleep (tools.js:217)|
|tab/back|navigate_back|yes|OK|index 0 no-ops, claims success (tools.js:227)|
|tab/forward|navigate_forward|yes|OK|same at history end (tools.js:239)|
|tab/reload|navigate_reload|yes|OK|no `ignoreCache` (tools.js:250)|
|tab/status|status|special|OK|intercepted, correct (index.js:170)|
|tab/release|release|yes|OK|ignores tabId, detaches all (tools.js:1096)|
|tab/set_label|set_browser_label|yes|OK|no `browser` → newest (index.js:144)|
|tab/reload_extension|reload_self|yes|OK|replies before worker dies (tools.js:1088)|
|page/snapshot|snapshot|yes|OK|`maxNodes`/`interactiveOnly` unreachable (ax.js:86); cap 150 (ax.js:32)|
|page/find|find|yes|OK|rewrites snapshot map (tools.js:826)|
|page/read_text|read_text|yes|OK|truncation disclosed (tools.js:721)|
|page/screenshot|screenshot|yes|OK|no clip/element; empty capture = success (tools.js:700)|
|page/console|console_messages|yes|OK|silent `limit`; empty until attach (tools.js:777)|
|page/wait_for|wait_for|yes|OK|`isError` dropped (tools.js:874, index.js:49)|
|page/evaluate|evaluate|yes|**NO**|`awaitPromise` has no schema field (tools.js:729 vs index.js:233)|
|page/cookie_get|cookies|yes|OK|—|
|page/cookie_set|cookies|yes|partial|`url` ignored when `domain` set (tools.js:1017)|
|page/cookie_delete|cookies|yes|partial|needs url or domain, schema doesn't (tools.js:1026)|
|page/network_list|network|yes|OK|`patterns` ignored; silent limit (tools.js:1057)|
|page/network_block|network|yes|OK|—|
|page/network_unblock|network|yes|OK|exact-string removal only (tools.js:1046)|
|act/click|click|yes|OK|no modifiers; DOM fallback = success (tools.js:323)|
|act/hover|hover|yes|OK|no coords → raw CDP error (tools.js:349)|
|act/type|type|yes|OK|inserts at caret, no key events (tools.js:371)|
|act/set_value|set_value|yes|OK|input/textarea only (tools.js:385)|
|act/fill_form|fill_form|yes|partial|`value: z.string()` (index.js:283); field failures hidden (tools.js:910)|
|act/select_option|select_option|yes|OK|label beats value; single select (tools.js:942)|
|act/checkbox|checkbox|yes|OK|success when toggle impossible (tools.js:979)|
|act/press_key|press_key|yes|**NO**|reads `key` (index.js:286), description says `text` (:278)|
|act/scroll|scroll|yes|OK|fixed 400,400; fallback masks no-op (tools.js:667)|
|chrome_cdp|cdp_raw|yes|OK|payload dropped unless `{result:{value}}` (tools.js:766)|

**11 contract drifts**: browsers, list, activate, snapshot, find, evaluate, cookie_set, cookie_delete, fill_form, press_key, cdp_raw.

## B. Reachability, fragile actions

Zero orphans: 31/31 methods reachable (verify-extension.mjs:92-101); `browsers` is the only action not forwarded (index.js:150). Fragile: `activate` never focuses the window (tools.js:204); history actions claim movement they skipped (227, 239); `console`/`network` are blind until attach (784, 1061); `find` invalidates earlier indexes, and validation is index-only, never identity (135, 826); `press_key` sends keyCode 0 for F-keys (65-74); bridge replays failed calls on another browser on "No tab with id" (bridge.js:463).

## C. Docs vs reality

- "29 tool" is stale; registry is 31 (extension README.md:131, src/index.js:13 vs verify-extension.mjs:92).
- README.md:37 lists `console_messages`, `network`, `cookies` as actions; real keys are `console`, `network_list|block|unblock`, `cookie_get|set|delete` (index.js:80-94).
- Port comments say `8765` (background.js:4, bridge.js:4); code uses 18760 (background.js:16, bridge.js:23).
- `OPENCODE_CHROME_PORT` cannot move the extension — its URL is hardcoded (background.js:16 vs extension README.md:44).
- Test counts off: isolation doc 9 vs 7 `t()`; reconnect doc 7 vs 8 `check()` (README.md:138-139). e2e "74" = 37 × browsers (test-extension-e2e.mjs:68).
- `verify-extension.mjs` is said to check action mapping (README.md:114) but omits `browsers`, `set_label`, `reload_extension` (114-119).
- File tables accurate; `test-server.mjs 18799`, `--watch`, `--install-startup` exist (test-server.mjs:5, bridge-daemon.mjs:19,52).

## D. Reference delta

Only console, log and two network events are handled (cdp.js:56-83); only `Runtime` + `Log` are enabled (147-153), never `Page`. Snapshots are AX-only (ax.js:87), indexes one flat namespace (tools.js:11), screenshots full-viewport only (tools.js:700).

## E. False success / silent truncation

1. `wait_for` sets `isError:true` (tools.js:874) but `call()` ignores it (index.js:31-49).
2. `cdp_raw` skips `exceptionDetails`, and MCP discards `data.result` (tools.js:760-773, index.js:41): a throwing `Runtime.evaluate` reads as success.
3. `fill_form` resolves despite failed fields (tools.js:910-923).
4. DOM-click fallback and typing into an unfocused page report success (tools.js:323, 373).
5. Navigate/back/forward/reload confirm after sleeps, not load events (tools.js:217-252).
6. `scroll` falls back only when the call throws, not when it scrolls nothing (tools.js:667).
7. `console`/`network` truncate with no marker (cdp.js:109, tools.js:1057) and drop past 500 entries (cdp.js:96,104).
8. `wait_for` timeout is unbounded (index.js:236) but the bridge caps at 90 s (bridge.js:474), masking the real timeout.

## Top 8 capability gaps

1. **Dialogs** — one alert/confirm freezes the renderer; no `Page.javascriptDialogOpening` handler (cdp.js:56-83), so a modal ends the session.
2. **Load/network-idle waiting** — actions confirm on timers (tools.js:217-252) and `Page.enable` is never called (cdp.js:149), so reads race the page.
3. **Tab-scoped, generation-validated refs** — indexes are map positions rewritten by snapshot/find (tools.js:262, 826), so stale refs click the wrong node.
4. **File upload** — no `DOM.setFileInputFiles` anywhere; a file input opens an OS dialog the extension cannot see.
5. **Downloads** — no `setDownloadBehavior` (only a raw-CDP example, index.js:299); downloads may be blocked and paths unknowable.
6. **Frames/OOPIF** — no `frameId` in any path (tools.js:438, 733); interaction always hits the top frame.
7. **Response bodies/mocking** — network records URL+status only (cdp.js:68-82); no `getResponseBody`/`Fetch.fulfillRequest`, and raw CDP output is discarded (E2).
8. **Diff snapshots** — every snapshot re-renders 150 nodes (ax.js:32,129) with no delta, wasting context and hiding click effects.

