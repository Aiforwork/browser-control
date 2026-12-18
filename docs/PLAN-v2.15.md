# Plan v2.15 — Agent-native control plane

Date: 2026-10-25. Owner: meta-orchestrator. Status: approved for the first loop.

## 1. Baseline measured now

| Check | Result |
|---|---|
| `npm test` | **318/318 pass** |
| `node scripts/gate.mjs` | **12/12**, 45 tools, lib 321.6KB, largest 64.0KB |
| `npm run scenario:all` | **4/4 scenarios**, 12/12 steps |
| `npm run live` | **12/12 checks** |
| `node test/live/features.mjs` | **23/23** on the loaded v2.14 extension |
| Real Chrome reload | `v2.14.0`, bridge online |

The live feature harness still hard-codes `v2.13.0`; after the v2.14 reload it
refuses to run. That is a test-infrastructure defect, not a product pass. It is
tracked as **T58**.

## 2. Research inputs

- Chrome MV3 is event-driven; the service worker can be stopped between tool
  calls. State that must survive belongs in `chrome.storage.session` or
  `chrome.storage.local`, not module memory. Never assume a permanent worker.
- Chrome's WebMCP proposal exposes page-declared tools through
  `navigator.modelContext` (imperative and declarative APIs). It is a
  progressive enhancement, not a replacement for CDP: tool discoverability is
  per-site, the origin trial is current, and page tools are untrusted input.
  Extensions can query/execute tools via content scripts; this repo has no host
  permission and no content scripts, so the safe path is `Runtime.evaluate` on
  the already-attached tab. No new Chrome permission is needed.
- MCP 2026 standardises tool annotations, structured results, and elicitation
  (a server can pause and ask the user). The existing extension already emits
  readOnly/destructive/idempotent/openWorld annotations; the next step is
  explicit user-elicitation for sensitive page tool calls, not a silent call.
- The product's core differentiators are: real user Chrome, stable refs,
  deterministic replay, policy/consent, redaction and measurable evidence. New
  features must strengthen those, not add a parallel automation stack.

Sources:

- https://developer.chrome.com/docs/ai/webmcp
- https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3
- https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro
- https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices.md

## 3. Architecture decision

The extension becomes an **agent-native control plane** with five layers:

1. **Transport** — local WebSocket bridge, origin check, pairing token,
   protocol version. Unchanged.
2. **Capability** — `capabilities` manifest and `lib/protocol.js` as the single
   source of truth for tools/actions/risk. Every new action updates both.
3. **Governance** — origin/action policy, confirm gates, redaction, session
   confirm, lease ownership. Server-side enforcement, never UI-only.
4. **Actuation** — CDP/ref/snapshot path, plus **progressive WebMCP** through
   `Runtime.evaluate`; CDP remains the fallback and the only path for sites that
   do not expose tools.
5. **Evidence** — trace (redacted), scenario runner, live harness, OTel export,
   visual baselines. A feature is not done without measured evidence.

### Non-negotiable constraints

- Keep the six permissions: `debugger`, `tabs`, `storage`, `alarms`,
  `downloads`, `contentSettings`. No `cookies`, no host permissions, no
  `<all_urls>`.
- No remote code, no dynamic `import()`, no `eval`, no top-level await.
- Page content and page-declared tools are untrusted. Never auto-execute a
  sensitive tool; require `confirm:true` and policy.
- Service worker memory is a cache, not durable state. Persist only bounded,
  non-secret state; clear on reload.
- One feature = one worktree + branch + Draft PR + gate + live evidence. No
  auto-merge and no direct push to `main`.

## 4. Loop protocol

Each iteration is bounded and evidence-driven:

```text
research -> ADR -> task split -> tests-first
  -> implement -> self-review -> gate
  -> live/scenario -> independent review
  -> merge (or block)
  -> update backlog/report -> next iteration
```

Rules:

- Maximum 3 attempts per task. After 3 failures, the loop supervisor blocks the
  task and writes a finding; it does not weaken the test.
- `node scripts/gate.mjs` must be 12/12; gate red means the task is not done.
- Live evidence is required for browser-touching features; if Chrome is not
  available, the task is `partial`, not `done`.
- Self-prompt before every handoff: (a) what can be wrong? (b) which test
  proves it? (c) what is lost on revert?
- A feature that adds a tool updates `lib/tools*.js`, `lib/protocol.js`,
  `mcp/src/index.js`, `lib/capabilities.js`, README and contract tests in the
  same PR.
- Revert is a valid outcome; a smaller safe feature beats a large unverified
  one.

## 5. Agent team (coordination + workers)

| Agent | Layer | Responsibility |
|---|---|---|
| `meta-orchestrator` (primary) | coordination | selects the next task, owns scope and stop conditions; never codes |
| `loop-supervisor` | coordination | enforces attempts/evidence; blocks a red loop |
| `research-scout` | discovery | checks current specs/APIs, writes sourced findings |
| `product-strategist` | discovery | turns findings into measurable, small features |
| `test-architect` | quality | test pyramid, fixtures, failure injection |
| `failure-analyst` | self-fix | reads gate/live logs, finds root cause, writes the fix brief |
| `protocol-guardian` | contract | extension <-> MCP schema, counts, annotations |
| `webmcp-engineer` | actuation | WebMCP discovery/call via CDP, no new permission |
| `workflow-engineer` | workflow | multi-tab scenario, logical tab names, replay |
| `forms-engineer` | actuation | contenteditable/date/time/drag-drop/multi-file |
| `visual-state-engineer` | state | storage.session baselines, mask rects, export/import |
| `network-engineer` | evidence | WS/SSE capture, HAR replay without real requests |
| `release-verifier` | release | package, version, changelog, live-test gate |
| `accessibility-engineer` | quality | custom a11y audit, no axe dependency unless justified |

The existing 23 specialists remain available; these roles add the coordination
and the Phase C ownership that did not exist.

## 6. Backlog

### T58 — live harness version gate (P0, small)

Replace the hard-coded `v2.13.0` check with the protocol/version contract; add a
test that a v2.14+ status selects the browser and a v3 is not silently accepted.
Acceptance: `npm run live` and `node test/live/features.mjs` run after a reload;
no version-specific literal.

### T51 — WebMCP adapter (P0)

- `webmcp_list`: feature-detect `navigator.modelContext`; return page-declared
  tools with JSON schemas, annotations and source.
- `webmcp_call`: validate against the declared schema; require boolean
  `confirm:true` for write/sensitive tools; enforce policy; return structured
  result/error.
- No content script, no host permission; use `Runtime.evaluate` in the attached
  tab. Page tools are untrusted.
- Acceptance: list/call on a fixture page; feature-absent returns
  `E_UNSUPPORTED` with hint; no auto-call; invalid args and non-confirmed calls
  are refused; trace/session redaction.

### T52 — multi-tab workflow (P1)

- Scenario step `tab` logical name; runner maps to tabId and cleans up tabs it
  created. No `tabGroups` permission unless a separate ADR proves it.
- Acceptance: 2-tab fixture, each step lands on the intended tab; failure names
  the logical tab.

### T53 — advanced forms (P1)

- contenteditable, date/time, drag/drop, multiple files, paste; assert value
  after set. No new permission.
- Acceptance: unit + live fixture; no plain `Input.insertText` for fields that
  need events.

### T54 — network WS/SSE + HAR replay (P2)

- Capture WebSocket frames/SSE with caps/redaction; HAR replay via Fetch mock,
  never hit the real origin during replay.
- Acceptance: fixture server; no real request in replay; trace has no secrets.

### T55 — visual persistence + mask rects (P1)

- Baselines in `chrome.storage.session`, bounded and non-secret; export/import;
  `maskRects` for regions without selectors.
- Acceptance: reload worker -> baseline restored; quota failure is explicit.

### T56 — a11y advanced (P1)

- Custom audit for labels/roles/keyboard/contrast/iframe title; optional
  axe-core only with license/size ADR.
- Acceptance: fixture with known defects; no false pass.

### T57 — incremental snapshot/perf (P2)

- Cache AX tree by generation; delta output; p50 < 120ms for 200 nodes.
- Acceptance: benchmark and regression floor; no stale ref reuse.

### T59 — release guard (P1)

- `npm run package` writes the zip and SHA-256; version/changelog/test count
  checked; unsigned boundary unchanged.
- Acceptance: package + manifest + gate; no secret.

## 7. First loop (this session)

1. T58 (bootstrap fix) — small, measurable.
2. T51 + T52 + T53 in parallel worktrees, each with its own agent and Draft PR.
3. Independent review + live verification; merge only green.
4. T55/T56 next loop; T54/T57/T59 after.

## 8. Stop conditions

Stop the loop and report when:

- three tasks are merged with green gate + live evidence, or
- a task is blocked after three attempts, or
- Chrome/bridge is unavailable for live evidence.

No task is marked done from a local unit test alone when it touches the browser.

## 9. First loop result (2026-10-25)

- Merged: T51 (PR #16), T52 (PR #11), T55 (PR #10), T56 (PR #14), T57 (PR #13), security (PR #15), T60 (PR #12).
- Main: 427 tests, 47 tools, gate 12/12, gzip 118.4/128KB.
- Live: 23/23 features, 5/5 scenarios (18/18 steps), extension reports 47 tools.
- Still open: T53 advanced forms, T54 WS/SSE+HAR, T59 release guard, T62 WebMCP live flag, T63 real worker restart.
- Live gaps are explicit; no unit-only claim is called live.
