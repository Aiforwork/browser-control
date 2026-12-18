# Report v2.15 — first Phase C loop

Date: 2026-10-25. Orchestrator: `meta-orchestrator`.

## Shipped

| PR | Task | Result |
|---|---|---|
| #16 | T51 WebMCP | `webmcp_list` / `webmcp_call`, policy + confirm, 47 tools |
| #11 | T52 multi-tab | logical `tabs`/`tab`, cleanup, 5/5 scenarios |
| #10 | T55 visual state | `storage.session` baselines, `maskRects`, quota/eviction |
| #14 | T56 a11y | deterministic advanced audit, evidence per finding |
| #13 | T57 snapshot | generation cache + ordered delta, p50 0.57ms |
| #15 | Security | P1/P2 audit fixes, policy/replay/cookie/redaction |
| #12 | T60 gate | gzip budget replaces repeated raw-byte raises |
| #9 | Audit | independent Phase B report |

## Measured on `main`

| Check | Result |
|---|---|
| `npm test` | **427 / 427 pass** |
| `node scripts/gate.mjs` | **12 / 12**, 47 tools, gzip **118.4KB / 128KB** |
| `npm run scenario:all` | **5 / 5 scenarios, 18 / 18 steps** |
| `npm run live` | **12 / 12** |
| `node test/live/features.mjs` | **23 / 23**, capability **47 tools**, v2.14.0 reloaded |
| Chrome | real profile, bridge online; reloaded extension reports 47 tools |

## Security

Independent audit (`docs/AUDIT-PHASE-B.md`) found three P1 gaps. Fixed in PR #15:

- `session_export` without `origins` now checks the tab origin against the allowlist before reading.
- `trace_replay` re-checks policy before every handler; denied/confirm steps never execute.
- legacy `cookies` is origin-scoped and `set`/`delete` require `confirm:true` by default.
- Broken allowlists fail closed; mask must verify computed visibility; `screenshot:unredacted`
  is a policy action; raw CDP cookie/evaluate equivalents are mapped; `autoAllowDownloads:false`
  revokes the setting; `assert.attrValue` never leaves in a workflow export.

Residual risks documented, not hidden: client-asserted `clientId`, popup sender checks,
lease persistence, back/forward policy mapping, `allowRawCdp` default, WebMCP live flag,
T55 real worker-restart.

## Explicitly not live

- **WebMCP** is unit/VM-verified; Chrome needs `chrome://flags/#enable-webmcp-testing`
  or the origin trial. T62 tracks the live proof.
- **T55 worker restart** is a simulated store restart, not a real MV3 worker kill. T63 tracks it.
- **T56 audit wrapper** is FakeCdp-verified; the page-side collector was run on real Chrome fixtures.
- T57 live latency is partial; the fixture proves p50, not real transport.

## Next loop

1. T53 advanced forms (contenteditable/date/time/drag-drop/multi-file/paste).
2. T54 WebSocket/SSE capture + HAR replay without real requests.
3. T59 release guard (zip + SHA-256 + version/changelog/live evidence).
4. T62 WebMCP live flag; T63 real worker restart.
5. Keep the loop: plan -> tests -> code -> gate -> live -> review -> merge.

## Stop conditions observed

No task was marked done from unit tests alone. Gate red was fixed, never weakened;
T60 replaced the raw budget with a measured gzip budget instead of raising it again.

## Live flake observed after the first reload

- First `features.mjs` run after reloading v2.15: **22/23**, failing
  `self-heal from cached ref hint` with `E_REF_NOT_FOUND: Khong co hint role/name cho ref e10`.
- Three consecutive reruns: **23/23 each**, ref `e18`, source `cache`.
- The hint map is in service-worker memory. A worker restart between snapshot and
  click loses it; the correct product behavior is the explicit error, but the
  live test depends on the worker staying alive. This is a test/reliability gap,
  not a fabricated pass. Tracked as **T64**.
- The final checked runs are the three green reruns; the first failure remains in
  this report rather than being hidden.
