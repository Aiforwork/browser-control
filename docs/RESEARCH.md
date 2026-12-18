# Research brief — OpenCode Browser Control v2

## Executive summary — what we must change

1. WebSocket ping every 20 s; the 30 s alarm is only a reconnect watchdog.
2. Remove lifetime hacks: Chrome 116 WebSocket traffic and Chrome 118 debugger sessions pin the worker.
3. Alarms floor at 30 s (Chrome 120); `0.5` min is the minimum, not a tuning knob.
4. `ensureAttached`: one in-flight attach per tab; "already attached" means our stale session.
5. Refs, not indices: document-ordered, generation-scoped, paginated, diffable.
6. One `DOMSnapshot.captureSnapshot` for layout; boxes only on request.
7. Actionability gate (visible/stable/enabled/receives-events); foreground the tab or label a DOM fallback synthetic.
8. `javascriptDialogOpening` is modal state; block other tools until it is handled.
9. Bridge auth: exact Origin + Host + token; LNA is a prompt, not a boundary.
10. 8 intent tools with truthful annotations, `isError` and output caps.

## 1. MV3 service worker lifetime in 2026

Chrome kills an extension worker after 30 s idle, a 5 min request or a 30 s `fetch()`; events and extension APIs reset the timer. Chrome 116: WebSocket send/receive resets it, and the documented keepalive is a message every 20 s. Chrome 118: an attached debugger keeps the worker alive. Chrome 120: alarms floor at 30 s; smaller periods warn and are ignored (unpacked builds exempt).

**Implication:** ping every 20 s and answer in the bridge. Keep one 30 s alarm only while disconnected, with backoff; clear it on connect. `setInterval` is not durable, offscreen documents are unnecessary, and never attach a debugger merely to stay alive.

## 2. chrome.debugger

`attach({tabId},"1.3")` opens one session per target; `detach` closes it. `onDetach` reports `target_closed` (closed/crashed) or `canceled_by_user` (infobar dismissed, DevTools opened). DevTools and `chrome.debugger` are mutually exclusive: opening DevTools ends the extension session. Navigation keeps the session but invalidates contexts and every `backendNodeId`. Chrome 125+ flat sessions (`sessionId`, `Target.setAutoAttach({flatten:true})`) reach OOPIFs/workers without extra attaches. No documented debuggee cap; budget 1–3 hot tabs with LRU detach (Chrome shows a persistent debugging infobar).

"Another debugger is already attached…" comes from `FindClientHost()` when this extension already owns a host on that target — usually a stale session after worker restart.

**Implication:** one in-flight attach per tab, re-check after `await`, generation-stamp sessions, reconcile with `getTargets()` instead of blind `detach`, retry once. `onDetach` drops the session and invalidates refs; never auto-reattach from the event.

## 3. Accessibility snapshot design

Playwright MCP prints `- role "name" [ref=e12]`; refs are per-snapshot (`f1e12` for iframe 1), valid until the page changes, and stale refs fail with `Ref e12 not found in the current page snapshot.` `browser_snapshot` supports `target`, `depth`, `boxes`, `filename`; `--snapshot-mode=none` disables implicit snapshots; `browser_find` returns matches under their ancestor path with `...`.

Full trees blow context: a 50k-character spill threshold, models hitting the limit after 5–10 steps, one ~50.4k-token response. Each action re-emits the tree and old trees stay in context.

**Implication:** compact document-order YAML; keep interactive, landmark, heading and meaningful text; drop `generic`/bare `StaticText`; cap names at ~80 chars. Return `{gen,total,next_cursor}` and require `gen` on actions. Cursor-paginate at ~120 lines/4k tokens, support `depth`/`target`, add `since=gen` diffs (full resync above ~40% churn). Never sort interactive nodes first.

## 4. Actionability and reliability

Playwright checks attached, visible, stable (same bbox two frames), receives events (hit target), enabled. A coordinate click is browser hit-testing: the topmost element wins. Background tabs break it: Chrome may freeze hidden tabs, and freezing suspends "event handlers (for example, input …)"; coordinates become stale or 0×0. CDP has `Page.bringToFront` and `Emulation.setFocusEmulationEnabled` for this.

**Implication:** bring to front, scroll into view, re-read `getBoundingClientRect`, hit-test via `DOM.getNodeForLocation`/`elementFromPoint`, check disabled/readonly and bbox stability before `Input.dispatchMouseEvent`. If the tab cannot be foregrounded, use `DOM.resolveNode` + `Runtime.callFunctionOn({userGesture:true})`, return `synthetic:true`, and never call it a trusted click.

Dialogs: `Page.javascriptDialogOpening` fires before alert/confirm/prompt/beforeunload blocks the renderer; unhandled dialogs hang `Runtime.evaluate`, clicks and screenshots. Playwright MCP refuses other tools and reports `### Modal state`; do the same, storing the dialog and exposing `handle_dialog {accept,promptText}`.

## 5. Local WebSocket security

Any page can open `ws://127.0.0.1:<port>`: WebSocket is not CORS-gated, browsers send `Origin`, and RFC 6455 expects the server to validate it. `ws://127.0.0.1` from HTTPS is not mixed content because loopback is potentially trustworthy. Chrome 142 (Oct 2025) gated fetch/subresources behind Local Network Access; Chrome 147 (Apr 2026) added WebSockets with a permission prompt — granted means allowed. The extension's `chrome-extension://` origin is not public, so LNA is not this bridge's defence.

**Implication:** reject any `Origin` except `chrome-extension://<our-id>` (and missing/`null`); validate `Host` is `127.0.0.1`/`localhost` against DNS rebinding; require a per-install 128-bit token (subprotocol or first frame, not a query string); cap payloads, rate-limit, schema-validate; never expose `cdp_raw` unauthenticated.

## 6. MCP tool-surface design

The spec leaves granularity open; Playwright keeps granular tools, but grouping by intent is acceptable if metadata stays truthful. Required metadata: annotations (`readOnlyHint`, `destructiveHint`), `outputSchema`/`structuredContent`, and `isError:true` for execution errors the model can fix; protocol errors are for unknown tools or malformed requests. Anthropic advises consolidating workflows, namespacing, high-signal fields, pagination/truncation (Claude Code caps at 25k tokens), and onboarding-doc descriptions. Playwright MCP gates capabilities because fewer tools mean smaller schemas and fewer hallucinated calls.

**Implication:** `chrome_page`/`chrome_act` mix reads and writes, so annotations cannot be truthful. Ship ~8 intent tools: `browser_status`, `browser_tabs`, `browser_navigate`, `browser_snapshot`, `browser_find`, `browser_act` (writes), `browser_read` (text/console/network/cookies), `browser_cdp`. Use `ref`+`gen`, not `element_index`. Return `structuredContent` plus a short summary; cap text at ~4k tokens; screenshots as image content only. Errors must state the fix ("ref e12 is from gen 6; call browser_snapshot").

## Design decisions for v2

- **D1 — 20 s WS heartbeat.** Ping/pong keeps the worker alive; the 30 s alarm is only a backoff reconnect watchdog. [WS]
- **D2 — No lifetime hacks.** Chrome 116 WS activity and Chrome 118 debugger sessions suffice. [Lifecycle]
- **D3 — Single-flight attach.** Per-tab promise, generation, `getTargets()` reconciliation, one retry, `onDetach` invalidation. [Debugger]
- **D4 — Flat sessions.** `Target.setAutoAttach({flatten:true})` + `sessionId` for OOPIFs/workers. [Debugger]
- **D5 — Refs + generations.** Document-order refs and a stale-ref error naming the current gen. [Snapshots]
- **D6 — Bounded snapshots.** `depth`, `target`, cursor pagination, `since` diff, 4k soft / 8k hard cap. [Snapshots; #1329]
- **D7 — One-pass layout.** `DOMSnapshot.captureSnapshot`; `boxes:true` opt-in. [CDP]
- **D8 — Actionability gate.** Visible/stable/enabled/hit-test + `bringToFront`; DOM fallback marked `synthetic`. [Actionability; freeze]
- **D9 — Modal state machine.** `javascriptDialogOpening` → block tools → `handleJavaScriptDialog`. [Dialogs]
- **D10 — Bridge auth.** Origin+Host allowlists, 128-bit token, loopback bind, size/rate limits. [RFC 6455; LNA]
- **D11 — Intent tools.** Split read/write; no mega `action` enums. [MCP; Anthropic]
- **D12 — Structured I/O.** `outputSchema`+`structuredContent`, actionable `isError`, image-only screenshots. [MCP; Anthropic]

## Sources

- Chrome: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle · https://developer.chrome.com/docs/extensions/how-to/web-platform/websockets · https://developer.chrome.com/docs/extensions/reference/api/alarms · https://developer.chrome.com/docs/extensions/reference/api/debugger
- Chromium debugger source: https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/extensions/api/debugger/debugger_api.cc
- Playwright MCP: https://playwright.dev/mcp/snapshots · https://playwright.dev/mcp/capabilities · https://playwright.dev/mcp/tools/dialogs · https://playwright.dev/docs/actionability
- Playwright MCP issues: https://github.com/microsoft/playwright-mcp/issues/1329 · https://github.com/microsoft/playwright-mcp/issues/915
- Puppeteer dialog hang: https://github.com/puppeteer/puppeteer/issues/2481
- Freezing on Energy Saver: https://developer.chrome.com/blog/freezing-on-energy-saver
- CDP Emulation: https://chromedevtools.github.io/devtools-protocol/tot/Emulation
- RFC 6455: https://www.rfc-editor.org/rfc/rfc6455
- MDN mixed content: https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Mixed_content
- Local Network Access: https://developer.chrome.com/blog/local-network-access · https://developer.chrome.com/release-notes/147
- DevTools Host-validation issue: https://issues.chromium.org/issues/491555187
- MCP tools spec: https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- Anthropic tool-writing guide: https://www.anthropic.com/engineering/writing-tools-for-agents
