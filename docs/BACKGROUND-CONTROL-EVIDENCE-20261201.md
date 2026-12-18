# Background control implementation evidence

Source baseline: `68b6ad6f83e4394eaa347ceb23167f587fd57912` (`origin/main` = `org/main`, fetched 2026-12-01). Candidate branch: `feat/background-control-20261201`, isolated worktree `D:/wt/occ/background-control-20261201`. The primary checkout and separate UI worktree were preserved.

## Baseline and integrated validation

- Baseline before changes: extension 1842/1842, MCP 399/399, memory 434/434, gate 13/13.
- Previously reported candidate checkpoint: extension 1862/1862, MCP 399/399, memory 434/434, gate 13/13; public API check 117 modules / 956 exports. These counts predate the currently in-flight dispatcher and effect-fence integration fixes and are **not final validation for the present tree**.
- Graphify's last recorded snapshot: 5,628 nodes, 15,645 edges. It predates the current source edits. Existing extractor warnings: `tree_sitter_sql` unavailable and test files without extracted symbols.
- MetaSwarm plan review 3/3 PASS and six-role design review 6/6 APPROVED. W0, W2, and W4 implementation slices had independent review checkpoints; subsequent adversarial findings reopened W2/W4 integration. Fresh validation and review are still required before integration.
- Installed extension build/source identity and file-scheme permission state remain unverified. No user permission was changed, and no browser guard was relaxed.

## Implemented slices

- **W0 — fixture:** local dummy controls, bounded content-free event ledger, delayed same-origin acknowledgement navigation with a dummy marker, reset/cancellation, SPA replacement, same-document iframe readiness, and dummy auth states. The acknowledgement redirect removes prior query and fragment data. Fixture unit tests cover blank and late-loading iframe cases.
- **W2 — local files:** accept only normalized local `file:///` URLs; reject authorities, UNC, malformed escapes, encoded controls/separators and ambiguous paths. A file navigation requires both the exact `file://` policy entry and Chrome's `isAllowedFileSchemeAccess()` result `true`; unknown/false fails closed. `cdp_raw` checks and dispatches the same normalized URL. Trace output redacts local paths and omits malformed or unsupported URLs. No manifest-wide permission was added.
- **W4a — activation reporting:** `tabs_activate` and `activate_window` read back tab/window state, report partial/unknown/failure outcomes, and recheck target ownership before window focus. Tests include rejected update calls and tab moves.

## Preliminary live background probe

Scope: harmless loopback fixture in Chrome 156, a background tab in an unfocused Chrome window. This is screening evidence, not the full W1 matrix or release acceptance.

- Plain-input attempt: **10/10** returned `E_TAB_BACKGROUND` for `Input.insertText`; fixture field length remained 0 and no text was entered. Tool-call elapsed time for the nine repeated attempts ranged 482–606 ms; the first attempt was measured separately and is excluded from that range.
- Nested scroll: **1/1** returned `E_TAB_BACKGROUND` for `Input.dispatchMouseEvent`. No input guard was changed.
- Element click: **10/10** dispatched through the DOM path and the fixture counter reached 10. All 10 click events were `isTrusted=false`. The tool response correctly marked these as dispatched but postcondition-unverified.
- The extension reported the target inactive with its window unfocused. A page-side evaluation later reported `visibilityState=visible` and `document.hasFocus()=true` while the Chrome tab list still showed the tab inactive. Page focus/visibility telemetry is therefore inconclusive under this debugger path; Chrome tab/window state is retained as the authoritative state observation.
- No submit, real login, external site, foreground user input, minimized-window or second-client probe was run. The temporary fixture tab was closed after the probe.

## Scoped D01–D10 checkpoint

These statuses are bounded to the implemented W0/W2/W4a slices and do not close W1 or the overall plan.

| Dimension | Status | Evidence / remaining probe |
|---|---|---|
| D01 Input shape | COVERED | URL edge-case tests; malformed and unsupported trace URLs are omitted. |
| D02 Boundary / invariant | COVERED | Local-only file URL normalization; authority, UNC, control and encoded-separator rejection tests. |
| D03 Authority / isolation | COVERED | Exact opaque `file://` allowlist and fail-closed Chrome permission unit tests; installed permission state remains unverified. |
| D04 Identity / freshness | OPEN | W4a stale/moved-tab unit coverage exists; run the W1 browser-instance, tab and document-generation matrix. |
| D05 Lifecycle / state | OPEN | Fixture redirect/reset and activation readback covered; file-missing, permission-change and worker-restart live cases remain. |
| D06 Concurrency / race | OPEN | Activation rechecks ownership; W1/W5 two-client and midflight-user-interaction probes remain. |
| D07 Time / deadline | OPEN | No background Input path is enabled; delayed/cancelled/late CDP completion matrix remains W4. |
| D08 Error propagation / truthfulness | COVERED | Background Input returns explicit error; DOM click says dispatch-only; activation distinguishes observed partial/unknown outcomes. |
| D09 Resource / output budget | COVERED | Fixture event ledger bounded to 200 entries; URL trace path redaction tests and existing output gates pass. |
| D10 Evidence / test validity | OPEN | Unit/gate/review evidence passes; live matrix, actual installed build identity and file permission readback remain. |

## Remaining plan work

W1 is only partially screened. W3 is intentionally blocked on a complete measured capability matrix; W5–W8 remain pending. The current evidence does not support background trusted typing, minimized-window support, or unattended local-file access claims. Continue with `docs/PLAN-BACKGROUND-CONTROL-20261201.md` and `.beads/context/execution-state.md`.


## W1 extended live screening (2026-12-01)

Scope: dummy localhost fixture in the user's existing Chrome window; target tab remained inactive in a window Chrome reported focused. The currently installed extension build identity was not verified, so these are live baseline observations, not proof of the candidate branch.

- DOM click: 30/30 calls dispatched with no tool error. A fixture readback showed exactly 30 click-handler increments and 30 recorded click events, all isTrusted=false; each response said application state was unverified. Measured tool-call latency: p50 581 ms, p95 617 ms, range 564–672 ms. Chrome's active tab remained unchanged.
- Typing: 10/10 attempts returned E_TAB_BACKGROUND; p50 485 ms, p95 507 ms. The field value stayed empty and no beforeinput/input event was recorded. However, the fixture recorded a focusout from the click target and focusin to the input before the denial. This exposed a focus-before-guard defect.
- The page-side visibilityState/document.hasFocus readings conflicted with Chrome's inactive-tab observation and are not treated as authoritative. The tab/window state reported by Chrome is the retained evidence.
- Candidate fix: CdpManager.assertInputAllowed() now fails closed unless both tabs.get().active and windows.get().focused are true. type, IME and select_range check before focus, with a second type check immediately before focus; raw CDP Input keeps the central check. Unit regression tests verify no focus or Input dispatch after refusal. Focused suite passed 103/103.
- Not tested live: foreground control, active tab in an unfocused window, minimized Chrome, a second populated browser, mid-flight human typing/pointer input, actual worker restart during a dispatched command, and the candidate build itself. The second Chrome instance had no window; no user window was focused to create one. These remain OPEN for W1 live acceptance.

### W1 action/state matrix (screening evidence only)

The two live runs used an installed extension whose source/build identity was not verified. They are baseline observations, not candidate acceptance. “Not measured” means no result was recorded; it does not mean the action passed or failed.

| Chrome/tab state | Snapshot/read | DOM click | Plain typing | Controlled/contenteditable typing | Enter/submit | Scroll | Navigation | Foreground input continuity |
|---|---|---|---|---|---|---|---|---|
| Target foreground in focused window | Not measured as a W1 row | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured |
| Target inactive; Chrome window focused | Not measured as a W1 row | 30/30 dispatched; fixture counted 30 events; all `isTrusted=false`; response was dispatch-only | 10/10 refused with `E_TAB_BACKGROUND`; p50 485 ms / p95 507 ms; live run also observed focusout/focusin before refusal | Not measured | Not measured | Not measured in this run | Not measured | Not measured |
| Target active; Chrome window unfocused | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured |
| Target inactive; Chrome window unfocused | Not measured | 10/10 dispatched in preliminary screen; fixture counter reached 10; events untrusted and response dispatch-only | 10/10 refused with `E_TAB_BACKGROUND`; field stayed empty; elapsed range 482–606 ms (initial attempt excluded from range; p50/p95 not recorded) | Not measured | Not measured | 1/1 refused with `E_TAB_BACKGROUND` | Not measured | Not measured |
| Chrome minimized | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured | Not measured |

Additional W1 conditions not measured in either live run: switching to another desktop app while a command is in flight; user typing, pointer movement, held modifiers and scrolling during that command; two clients; two populated browser instances; worker restart while a command is pending; page/element focus emulation; tab navigation/reload/detach behavior across the matrix. The candidate's focused unit tests for the focus-before-guard fix are not live evidence for the installed candidate.

Environment gaps: browser used for screening was reported as Chrome 156; OS build, extension source path/build marker, bridge/client IDs, and extension file-access setting were not recorded. Candidate build identity and live permission readback remain prerequisites for candidate acceptance.

W1 status remains **OPEN**. The current evidence supports only: (a) the tested background Input paths were refused, and (b) the tested DOM click path dispatched untrusted events without changing Chrome's active tab. It does not establish safe trusted typing, submit behavior, user-input continuity, minimized support, or support in other browser/client states. Keep the guard fail-closed until an isolated candidate build and the missing matrix rows are measured.

## Candidate live screening after W5/W7 pre-effect fix (2026-12-02)

Both runs used the disposable Chrome profile and exact staged candidate source. The runner verified the unpacked extension ID and loaded source hashes against source fingerprint `c159ee2c9c02329566fd0e41af6e07c391de5483967cf5a6c13078062683a926`; runner fingerprint was `4747d1d4eba6e8f17f78341cc7c0e7b32c67659e8dff1fde219db084c035ce7a`. Chrome reported `Chrome/158.0.8127.89`. File-scheme permission readback was `true` in that temporary profile; no file URL was opened and no user permission was changed. Browser shutdown was acknowledged, the process exited gracefully, and the temporary profile was removed in both runs.

| Target state | Action | Result | p50 / p95 (ms) | Notes |
|---|---|---:|---:|---|
| Foreground tab, focused window | snapshot | 10/10 supported | 8 / 66 | Fixture snapshot postcondition observed. |
| Foreground tab, focused window | click | 10/10 supported | 18 / 56 | Routed through CDP; application effects were counted on the fixture. This is not proof of uninterrupted human-input continuity. |
| Foreground tab, focused window | type | 10/10 supported | 205 / 233 | Dummy text read back in the fixture; no secret values used. |
| Foreground tab, focused window | scroll | 10/10 supported | 940 / 981 | Routed through CDP in the fixture. |
| Foreground tab, focused window | navigate | 10/10 supported | 167 / 206 | Loopback fixture destination read back. |
| Inactive tab, unfocused window | snapshot | 10/10 supported | 7 / 63 | Chrome target remained inactive and window unfocused. |
| Inactive tab, unfocused window | click | 10/10 supported | 11 / 22 | DOM path; events were untrusted (`isTrusted=false`). The response remains dispatch-only semantics. |
| Inactive tab, unfocused window | type | 10/10 refused | 7 / 10 | `E_TAB_BACKGROUND`; no fixture field mutation observed. |
| Inactive tab, unfocused window | scroll | 10/10 supported | 22 / 91 | DOM fallback; page scroll postcondition observed. This does not establish native wheel input. |
| Inactive tab, unfocused window | navigate | 10/10 supported | 175 / 191 | Loopback fixture destination read back; focus state stayed unchanged. |

The foreground runner required the explicit test-focus option and used only its disposable profile. These 10 repetitions are screening evidence, not the 30-repeat release-critical sample. No minimized window, active-but-unfocused window, independent browser instance, worker restart, mid-flight app switch, native user input continuity, controlled editor, submit/acknowledgement, or file URL operation was exercised. The sentinel saw zero candidate default-bridge attempts; the foreground run saw one other-extension handshake and 23 unclassified TCP connections, which are not attributed to this candidate.

W5 was screened with two logical client IDs over one isolated fixture bridge session: the contender received `E_TAB_LEASED` before page effect (`wrongClientEffects=0`), then the owner clicked and the fixture read back the expected increment. This exposed and fixed a real fence bug: lease refusal had been recorded as an unknown mutation, blocking the rightful owner's next action. `requireTab` now marks that lease authorization rejection explicitly `not_sent`; a regression proves the owner can continue and only its page evaluation reaches CDP. This is not evidence for two independent MCP sockets, two windows, user edits, lease expiry, or restart recovery.

W7 transitioned the dummy auth fixture through `logged_out`, `authenticated`, `expired`, `wrong_password`, and `mfa_required`, and read each state back. No credentials/provider request were used. Redirect, popup, password manager, resumable checkpoint, external MFA handoff, and real login behavior remain untested.

Artifacts: inactive run [report.json](</D:/T3Data/browser-probes/bg-candidate-DlANkr/report.json>); foreground run [report.json](</D:/T3Data/browser-probes/bg-candidate-AVgcFY/report.json>). Both are screening reports, not a release acceptance report.

## Current integrated validation (2026-12-02)

- Extension suite: **2,044/2,044 PASS** (`npm test`).
- MCP suite: **399/399 PASS** (`npm run test:mcp`).
- Memory suite: **434/434 PASS** (`npm run test:memory`, run separately).
- Gate: **13/13 PASS** (`node scripts/gate.mjs --json`).
- Public API snapshot: **121 modules / 964 exports**, no drift after refreshing the checked-in snapshot for the new authorization, console-command gate, effect-fence, and file-scheme modules.
- Tool registry: **100 tools**, no missing, extra, or invalid mappings.
- Focused fence/reconciliation/multi-client/timeout batch: **44/44 PASS**. Runner suite: **22/22 PASS**. `node --check` on changed JavaScript and `git diff --check` passed.

These checks do not close the unmeasured W1/W5/W6/W7 dimensions or replace fresh independent review. Candidate source is verified in the two isolated screening runs; source identity of any pre-existing user-installed extension remains unverified.

## Expanded live state matrix and 30-repeat screening — 2026-12-02

The exact candidate source identity is `c159ee2c9c02329566fd0e41af6e07c391de5483967cf5a6c13078062683a926`; the expanded runner is `1da7ce7e194c8801f9b4bd6b4b82322c2c08d07095ae12133687e53387eae77d`. All runs used isolated disposable Chrome profiles on D:, Chrome 158.0.8127.89, no real accounts, and exact source/runner pins. Each state has 30 repetitions of snapshot, click, type, scroll, and navigation. W5/W7 fixture probes also ran, but retain their limited scope described above. Every candidate closed gracefully and its temporary profile was removed.

| Target/window state | Snapshot | Click | Type | Scroll | Navigation | p50/p95 ms, in action order |
|---|---:|---:|---:|---:|---:|---|
| Foreground, active tab, focused normal window | 30/30 supported | 30/30 supported | 30/30 supported | 30/30 supported | 30/30 supported | 9/13; 20/30; 199/212; 937/952; 162/175 |
| Inactive tab, unfocused normal window | 30/30 supported | 30/30 supported | 30/30 refused | 30/30 supported | 30/30 supported | 7/12; 13/21; 8/15; 7/10; 153/163 |
| Active tab, unfocused normal window | 30/30 supported | 30/30 supported | 30/30 refused | 30/30 refused | 30/30 supported | 6/13; 9/16; 5/29; 5/21; 159/174 |
| Inactive tab, focused normal window | 30/30 supported | 30/30 supported | 30/30 refused | 30/30 supported | 30/30 supported | 6/16; 10/31; 6/12; 6/10; 155/173 |
| Active tab, minimized window | 30/30 supported | 30/30 supported | 30/30 refused | 30/30 supported | 30/30 supported | 6/18; 17/46; 6/13; 6/22; 165/212 |

These are deterministic fixture screenings, not broad release acceptance. They support keeping background typing refused. They do not test Enter/submit exactly-once behavior, controlled React/contenteditable state, OS user-input continuity, a real switch to another desktop application while an action is in flight, actual service-worker restart during a pending mutation, or file URL operations. The runner samples target/window state before and after each action; it does not continuously sample OS focus. The minimized, active-unfocused, and inactive-focused runs were the newly added cases and each returned `SCREENED`.

Reports: [foreground](</D:/T3Data/browser-probes/bg-candidate-J7MUNF/report.json>), [inactive/unfocused](</D:/T3Data/browser-probes/bg-candidate-Lk8fHT/report.json>), [active/unfocused](</D:/T3Data/browser-probes/bg-candidate-YWACjQ/report.json>), [inactive/focused](</D:/T3Data/browser-probes/bg-candidate-8QG25x/report.json>), and [minimized](</D:/T3Data/browser-probes/bg-candidate-sqaLTx/report.json>).

**Still open:** W1 physical user-input continuity and in-flight worker restart; W5 independent MCP sessions/two browser instances/user-edit interference/lease expiry; W7 redirect, popup, real MFA handoff and resumable checkpoint; W8 exactly-once submit and independent comprehensive final review. Do not mark the plan complete from this screening.

## Final candidate retest — 2026-12-02

This section supersedes the older candidate test counts and live-screening runner results above. Candidate source was pinned to `230b4abc5560edbac6396d23041e30c4e86f8c9caa2eac8c0ed24509f73dff20`; final runner SHA-256 was `bec250436e814c04c0fd976cd89f4e059d65fb8798ec0d02f77218aa1387f44c`. All runs used Chrome 158.0.8127.89, the actual candidate extension loaded from the pinned source in a disposable profile on D:, and the isolated bridge alias. Each completed run recorded zero attempts to the user's default bridge, closed its owned Chrome process gracefully, and removed its temporary profile.

### W1 five-state, 30-repeat action screen

| State | Snapshot | Click | Type | Scroll | Navigate | Result |
|---|---:|---:|---:|---:|---:|---|
| Foreground, active and focused | 30/30 | 30/30 | 30/30 | 30/30 | 30/30 | All supported |
| Inactive tab, unfocused window | 30/30 | 30/30 | 30/30 refused | 30/30 | 30/30 | Type stays fail-closed |
| Active tab, unfocused window | 30/30 | 30/30 | 30/30 refused | 30/30 refused | 30/30 | Type and scroll stay fail-closed |
| Inactive tab, focused window | 30/30 | 30/30 | 30/30 refused | 30/30 | 30/30 | Type stays fail-closed |
| Active tab, minimized window | 30/30 | 30/30 | 30/30 refused | 30/30 | 30/30 | Type stays fail-closed |

For every background state, the runner rechecked the exact requested Chrome window/tab state before and after each action. It aborts a row as inconclusive when the state changes; a local-file test is restricted to the foreground control so its deliberate activation cannot contaminate a background measurement. This corrected a prior harness issue where the file probe could focus a disposable window during a minimized-state row.

Foreground p50/p95 action time in milliseconds: snapshot 6/20, click 13/27, type 204/222, scroll 13/19, navigate 180/193. Inactive/unfocused: 8/13, 11/15, 7/11 (refused), 10/32, 154/176. Active/unfocused: snapshot/click/navigation 30/30; type and scroll 30/30 refused. Inactive/focused: snapshot/click/scroll/navigation 30/30; type 30/30 refused. Minimized: snapshot/click/scroll/navigation 30/30; type 30/30 refused. These results support the current fail-closed background typing policy; they do not establish trusted input equivalence on arbitrary sites.

Reports: foreground [report.json](</D:/T3Data/browser-probes/bg-candidate-AeBHHw/report.json>), inactive/unfocused [report.json](</D:/T3Data/browser-probes/bg-candidate-aWYTWb/report.json>), active/unfocused [report.json](</D:/T3Data/browser-probes/bg-candidate-3LBoZB/report.json>), minimized [report.json](</D:/T3Data/browser-probes/bg-candidate-Wz6D8r/report.json>), and inactive/focused [report.json](</D:/T3Data/browser-probes/bg-candidate-WrbaL0/report.json>).

### W2, W5, W6 and W7 live evidence

- **W2:** On the disposable profile, Chrome reported file-scheme access enabled. A local fixture was opened, read through the registered snapshot tool, clicked, and typed into; DOM readback matched both effects. No local file path was retained in the dispatch ledger. The live test covered only permitted local HTML; denied-permission and missing-file behavior remain test-only evidence, and PDF/Office viewers were not tested.
- **W5:** Two independent MCP WebSocket sockets received distinct relay client identities against the same isolated bridge and candidate browser. A competing client was refused with `E_TAB_LEASED` and caused zero fixture effects; the lease owner clicked successfully. This is not a second Chrome/browser instance and does not cover a human editing the target, lease expiry/reacquisition, or service-worker restart.
- **W6:** In the foreground run, 30 submit calls produced 30 unique fixture acknowledgement IDs, with zero duplicate acknowledgements. Readback verified each acknowledgement after its same-origin delayed redirect. This is a local fixture, not an external purchase, post, or provider workflow.
- **W7:** The isolated fixture exercised logged-out, authenticated, expired, wrong-password and MFA-required states; a same-origin redirect to MFA; a wait that paused while MFA was pending; reconciliation after two post-settlement snapshots; and checkpoint-identity verification on resume. No provider credentials or real account were used. External Google login/MFA and popup/new-tab behavior remain unverified.

### Regression and release checks

- The focused final regression batch passed **112/112** across authorization, stop/cancel, CAPTCHA, Office readback, file/history policy, selection partial effects, effect-fence recovery, and trace redaction. The candidate-runner suite passed **25/25** after adding requested-state matching and isolating file probes to the foreground row.
- `npm test`: **2048/2048**; `npm run test:mcp`: **399/399**; `npm run test:memory`: **434/434**; `node scripts/gate.mjs --json`: **13/13**.
- Public API check: **121 modules / 964 exports**, no drift. Tool registry: **100/100**, no missing, extra or invalid mappings. Focused JavaScript syntax checks and `git diff --check` passed.
- `npm run package` and `npm run release:verify` passed for unsigned `v2.43.0`: **163 files, 811,303 bytes**, SHA-256 `7580cb2be6560ef188be505b0118b8b23abb6c3a00490a2327763a395e030d72`, **2048 tests**. It is a local candidate only; not signed, published, merged, or installed into the user's primary profile.

### Remaining acceptance boundaries

W1 still needs physical user-input continuity while a command is in flight; minimized-window behavior and worker restart during an unresolved mutation have bounded fixture screenings. W5 separate-browser and lease-expiry/reacquisition behavior have bounded fixture screenings, while human edits and tab/app switching during an in-flight action remain unmeasured. W7 real-provider authentication requires an authorized test account and a user-controlled MFA checkpoint. W8 has a disposable unpacked-profile package switch/rollback screening; a comprehensive independent review and production-like signed-store rollback remain open. The background Input guard remains fail-closed, the candidate is committed and pushed to its PR branch, and `main` has not been changed. This evidence does not certify release completion.

## Additional live checks — 2026-12-02

### W5 separate browser instances

The candidate runner launched two separate Chrome processes with distinct disposable user-data directories, loaded the same pinned unpacked extension into both, and routed calls through two distinct bridge browser IDs. The primary browser's lease owner acquired a lease; a second MCP caller was refused on that browser with `E_TAB_LEASED` and caused zero page effects. That caller then clicked the fixture in the other browser, and the owner clicked in the primary browser. Both browser-local readbacks increased exactly once. The run reported `SCREENED`, zero wrong-browser effects, zero requests to the default bridge, and graceful cleanup with both temporary profiles removed.

Candidate source SHA-256: `230b4abc5560edbac6396d23041e30c4e86f8c9caa2eac8c0ed24509f73dff20`. Runner SHA-256: `f2f9fb6ed8bfafdf9b808aa6dbaaf988c7795aedd04cad6d5b4009eb6955fdc0`. Chrome: `158.0.8127.89`. Report: [two-browser report.json](</D:/T3Data/browser-probes/bg-candidate-vT105Z/report.json>).

This closes the separate-browser-instance screening row only. It does not cover a human editing either target, lease expiry/reacquisition, a concurrent user tab switch, or extension-worker restart.

### W4 live worker restart attempt

The isolated runner attempted to stop the candidate service worker while an `evaluate` mutation was pending, wake the extension, and verify a new paused worker session before checking the durable fence. Chrome did not produce an observable new candidate worker session, so the run is **INCONCLUSIVE**; no restart-recovery claim is made. Chrome and its disposable profile closed gracefully, and the default bridge saw zero attempts. Report: [worker-restart report.json](</D:/T3Data/browser-probes/bg-candidate-w19blS/report.json>). Runner SHA-256 for that attempt: `559a2d509fdc5402f2bf195367a50eaecbbca477f8ea4fe2a80b0ffdb537ec22`.

### Remaining W1/W7/W8 boundaries

W1 still lacks physical keyboard/pointer continuity while a command is pending. W7 still lacks real-provider login and a user-controlled MFA checkpoint. W8 still lacks a rollback drill and a fresh comprehensive independent review. No candidate build was installed into the user's primary browser or merged into `main`; therefore the disposable-profile cleanup is not represented as a production rollback drill.


## Current verified update — W4 restart and W5 separate-browser retest — 2026-12-03

This section supersedes earlier W4 and W5 OPEN notes. The production candidate source SHA-256 is 230b4abc5560edbac6396d23041e30c4e86f8c9caa2eac8c0ed24509f73dff20. The live runner SHA-256 is 61b0471c99f695180869288eaa50a0ec76df8166526123dfa80b00a16b9fbf25. Both runs used Chrome 158.0.8127.89 and isolated D-drive profiles, blocked access to the user's default bridge, and completed graceful cleanup with temporary profile removal.

### W4: service-worker restart during an unresolved mutation

Report: D:/T3Data/browser-probes/bg-candidate-91cO1B/report.json

The runner observed both a durable in-flight effect-fence record and a started-but-unresolved fixture mutation before stopping the exact candidate service-worker version. It detached the debugger session, observed the worker stop, woke a new worker session, and verified that session's loaded source bytes against the pinned candidate. After the original page timer completed, the fixture showed exactly one delayed click (0 -> 1); the mutation call itself returned a rejected/unknown outcome. A subsequent click was blocked by E_ACTION_UNCERTAIN. Reconciliation refused to clear at the first baseline, required two snapshots captured after transport settlement, then cleared the fence; a recovery click advanced the fixture count from 1 to 2. The report records W4 as SCREENED, not full release acceptance.

### W5: two browser instances and lease lifecycle

Report: D:/T3Data/browser-probes/bg-candidate-voK5Rf/report.json

Two separate Chrome processes and disposable profiles loaded the pinned extension and connected to the isolated bridge with distinct browser IDs. A competing client was denied on the leased primary tab with E_TAB_LEASED and zero effects; it then acted in the second browser, while the rightful owner acted in the primary browser. The lease-expiry row observed the lease disappear from the registry, denied the new client before expiry, allowed reacquisition by a new owner, continued denying the stale owner, and observed exactly one action from the new owner. This does not cover a human editing the leased target or switching tabs/apps during a pending action.

### Current validation and release artifact

- Candidate runner behavior tests: 29/29; syntax check and git diff --check passed.
- Full gate at this earlier checkpoint: 13/13, including 2,053 tests and bridge-security checks. The combined test:all run completed core, MCP and memory suites; MCP and memory counts were 399 and 434.
- The unsigned 163-file package (811,317 bytes, SHA-256 `33659436ae1c533f379e0e2a760c2537297c8e235c5af8b84038a6be9887407c`; source tree SHA-256 `d5f8de56b5657f9a1ac253fae9de7fda0c16015e9e070b5d2448eb164ad52fe2`) belongs to that earlier checkpoint. It predates the final AI and effect-fence changes and is not the artifact for the current pull request.
- Earlier unsigned ZIP before the current file-read permission check: 163 files, 811,302 bytes, SHA-256 `5cf154e286e2000fd239227fe5ea7c16afabbb63cdf6ebba90377b08620958ce`; superseded by the current artifact above. The checked-in dist artifact was left untouched.

### Remaining scope

W1 physical keyboard/pointer continuity during an in-flight operation remains unmeasured. W2 permitted local HTML, allowlist denial, and missing-file failure now have live Chrome screenings; Chrome file-URL access disabled and PDF/Office viewer behavior remain untested. W5 two-browser and lease lifecycle checks are screened, while human-edit and active user-switch races remain unmeasured. W7 real-provider login and user-controlled MFA were not performed. W8's disposable unpacked-profile package switch/rollback is screened; comprehensive independent review and a production-like signed-store rollback remain open. These remain release blockers even though the candidate branch is committed and pushed.


### W8 rollback drill — scoped result, not full acceptance

The first disposable Git drill reverted the whole dispatcher file with the local-file slice and failed one router assertion (45/46) because it also removed effect-fence integration. A follow-up split assigned the shared dispatcher to the router/core slice and used a hunk-level router rollback that preserved the local-file policy hunk. The router suite after local-file rollback passed 46/46; the local-file/policy/trace suite after the hunk-level router rollback passed 55/55 using the current dispatcher and file-policy tests. This closes the bounded code-slice rollback procedure. It does not close W8 release acceptance: no packaged extension was installed and rolled back, and independent review remains bounded. The drills touched only the disposable clone on D:, not the candidate worktree, main checkout, or user profile.


### Independent review checkpoint — 2026-12-03

A fresh bounded review of AI authorization, password handling in DOM summaries, CAPTCHA truthfulness, Word/PPT postconditions, raw CDP local-file/history navigation, chat Stop boundaries, effect-fence reconciliation, tab grouping and trace redaction found no confirmed P0/P1 issue in the reviewed paths. The reviewer did not reproduce every asynchronous race or audit every mutation route end-to-end; this is not a complete release sign-off. The earlier W4 runner false-positive was separately corrected and covered by 29/29 runner tests plus a live exact-once Chrome retest.


### Current file-read permission regression — 2026-12-03

An already-open `file://` document now checks both the explicit `file://` policy and Chrome's per-extension “Allow access to file URLs” setting before current-document tools dispatch. Policy denial runs first. The regression failed before the dispatcher change and now passes with zero page/CDP reads when Chrome reports access disabled. This covers registered/mock behavior; live toggling of this setting for current-document reads was not performed.

- `test:all`: core 2,053/2,053, MCP 399/399, memory 434/434.
- `node scripts/gate.mjs --json`: 13/13, including bridge-security.
- `test/integration/navigation-file-policy.test.mjs`: 34/34.
- At that earlier checkpoint, the package manifest's source tree and ZIP hashes identified the then-current candidate; it had not been installed into the primary browser.


## Candidate branch and draft PR checkpoint — 2026-12-03

The candidate is committed on `feat/background-control-20261201` through `13e824e` and pushed to the `AI-CODE-AGENT/opencode-chrome-extension` remote. Draft PR [#114](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/114) targets `main`. The main branch has not been changed, and this candidate has not been installed into the user's primary browser.

Final verification on the committed candidate: extension tests 2,055/2,055; MCP tests 399/399; memory tests 434/434; release gate 13/13, including bridge security. The candidate remains a draft because W1 physical user-input continuity, W2 live denied/missing-file and viewer outcomes, W5 human-edit/tab-switch races, W7 real-provider login/MFA/resume, and W8 packaged-install rollback plus comprehensive independent review remain open. Generate a fresh package from this PR head before any install or release; the earlier ZIP above is not current.

## Merge-readiness retest — 2026-12-03

This update supersedes the earlier note that a packaged install/rollback drill had not been run. It does not claim full acceptance for dimensions that were not exercised.

- Candidate PR #114 is still open as a draft at head `b21775d5f1f48743e95f1424bb2457e57f4f07ed`; required GitHub gate run `47069012055` passed. The built unsigned ZIP is SHA-256 `dbf9ea7d3999c7736f7c99ccc46bbb97e922de46535f6169c31f504722e17a1e`, 163 files, 2,055 tests; manifest source tree SHA-256 `47b4ac0d725de2d0d472b9ebaccd4971101661a3e2bb7f5ad0a2ad5f44d8d129`. The CI artifact was built from PR merge-test commit `f988b60780426852234350a451a8b4c8a1b02b7e`, not the head commit.
- Chrome 158.0.8127.89 packaged-install/rollback drill used one disposable D-drive profile and one extension path. It loaded the base package (159 files), replaced it with the PR ZIP's unpacked candidate (163 files), then restored the base package. All three launches reported the same extension ID `iogmiemplalnphepebkojlaeofpncmea`, version 2.43.0, and service worker `background.js`; all three Chrome processes exited cleanly. Candidate and restored base both installed successfully. The base package was produced from a disposable copy of `68b6ad6f83e4394eaa347ceb23167f587fd57912` after correcting its stale README test-count metadata from 1,834 to 1,842 so the packaging script could complete; neither the candidate worktree, user's main checkout, nor the user's Chrome profile was changed. This proves an unpacked package switch and restoration in an isolated profile; it does not prove signed-store update/rollback or recovery of a live production session.
- Latest pinned Chrome screenings used runtime source SHA-256 `a44bb3a537a6e88d475cdead1195d43f38e5bdfd18eb027db2bd3572970bb3ca` and runner SHA-256 `61b0471c99f695180869288eaa50a0ec76df8166526123dfa80b00a16b9fbf25`. They cover 30 repetitions per operation for foreground, inactive, active-unfocused, inactive-focused, and minimized window states; W4 restart during a pending mutation; W5 two independent Chrome processes with lease expiry/reacquisition; W6 exactly-once submit acknowledgement; permitted local HTML open/snapshot/click/type; and W7 dummy redirect/MFA handoff/resume. These are fixture screenings, not a complete capability matrix or real-account acceptance. Reports are under `D:/T3Data/browser-probes/bg-candidate-*/report.json`, including `0wFA6c`, `HAiIw8`, `nQA7Og`, and `i3vUyA`.
- **W3 scoped live matrix:** five Chrome states × five actions (snapshot, click, type, scroll, navigate), 30 repetitions per cell (750 operations total). Snapshot, DOM click, DOM scroll, and navigation returned supported in all five states. Type returned supported 30/30 in the foreground and was refused with `E_TAB_BACKGROUND` 30/30 in each of inactive, active-unfocused, inactive-focused, and minimized states; the fixture field stayed empty on refusal. DOM click events were untrusted (`isTrusted=false`), and scroll used the DOM route with a measured scroll postcondition. Before/observed Chrome readbacks showed no change to active tab, target active state, window focus, or minimized state in all 750 operations. This closes W3's fixture DoD for these measured routes and states; it does not map every MCP action or continuously sample OS focus.
- W8 packaged install/rollback is now SCREENED. The bounded independent review remains a useful checkpoint and found no confirmed P0/P1 issue in the reviewed paths, but did not audit every mutation route or asynchronous race end-to-end.

### Still blocking full release acceptance (source-merge scope superseded below on 2026-12-04)

- **W1:** Physical keyboard/pointer continuity while a mutation is in flight remains unmeasured. Minimized-window and worker-restart cases have screening evidence; they do not prove that real user input remains uninterrupted.
- **W2:** Live Chrome now screens permitted local HTML, a `file://` policy-allowlist denial, and a missing-file navigation outcome. Chrome's file-URL permission toggled off, PDF/Office viewer behavior, and signed/production profile behavior remain untested. Automated registered-tool policy tests pass; this is not the same as live browser evidence.
- **W5:** Two independent browser instances and lease lifecycle are screened; human edits to the target and switching tabs/apps during a pending action remain unmeasured.
- **W7:** Redirect and MFA behavior was tested only with the dummy fixture. No real provider account, real MFA checkpoint, or provider session-resume was used.
- **W8:** The packaged switch/restore was performed in a disposable unpacked Chrome profile. A signed-store or production-profile rollback and comprehensive end-to-end independent review remain open.

Keep the PR in Draft until the listed acceptance gaps are either measured or explicitly removed from release scope by the project owner. Do not merge based only on the green gate or these fixture screenings. The owner's 2026-12-04 instruction below supplies that scope decision for source integration only; these gaps still block a claim of full release acceptance.

### W2 local-file denial and missing-file retest - 2026-12-03

One foreground run of the pinned candidate on Chrome 158.0.8127.89 used an isolated D-drive profile, candidate source SHA-256 `a44bb3a537a6e88d475cdead1195d43f38e5bdfd18eb027db2bd3572970bb3ca`, and runner SHA-256 `60ebd970c0ffc62b42024cd608ff4160d68458e61206b3d07fa261906fcae7b4`. The profile reported Chrome file-URL access enabled. The run used one startup, completed graceful cleanup, removed its temporary profile, and recorded zero attempts to the user's default bridge. Report: `D:/T3Data/browser-probes/bg-candidate-l73vGu/report.json`.

| W2 scenario | Observed result | Evidence boundary |
|---|---|---|
| Permitted local HTML | `SCREENED`: open, snapshot, click, and type postconditions observed | Local fixture only; one W2 run in this 10-repeat foreground screen |
| Current local file without `file://` allowlist | `SCREENED`: returned `E_POLICY_DENIED`; the emitted row retained no local path | Live report has null `effectState`/`stage`; registered dispatcher tests separately assert the handler is not invoked |
| Missing local file | `SCREENED`: `failed=true`, `failureCode=CONNECTION_ERROR_PAGE`, `replyKind=failure`, `timedOut=false`; no local path retained | Verifies truthful failure on this Chrome/file case, not all viewers or error codes |

The runner's new pure classification helper is covered by `test/unit/background-candidate-runner.test.mjs`; it accepts only the two observed missing-file failure codes when the navigation is marked failed and the user-facing response is a failure. A success-shaped response or unrecognized error remains `INCONCLUSIVE`. This retest does not toggle Chrome's file-URL permission off, test PDF/Office viewers, or close W2's remaining release boundary.

### Independent review follow-up — 2026-12-03

The fresh review at PR head `e608906a8c19ade154d2b9897057168eb16b8b5a` found two P1 issues in AI routes. The follow-up candidate now keeps panel-selected files in AI context, gates website uploads behind explicit confirmation and a selector that must resolve to exactly one file input, and confirmation-gates selector-only AI clicks because the resolved element may submit a form. Regressions also verify ambiguous selectors do not touch any file input, missing selectors fail before opening a mutation fence, and a missing page transport cannot claim success. A subsequent read-only review of PR head `e9e7c9928cdee1f93143c48fd51493c02cc7a7ac` found that a page event failure after assigning `input.files` could be returned as success. The next candidate propagates that as an unknown partial effect and retains the durable mutation fence. Focused coverage is 59/59 across AI authorization, browser postconditions, effect-stop, emulate authorization, and Phase O chat tests. Full core validation is 2068/2068; the latest full gate/package and review must be repeated against the resulting commit before considering the PR ready.

### Repository runner re-registration — 2026-12-03

The repo-scoped Windows x64 runner was re-registered from the verified GitHub runner 2.338.2 archive (SHA-256 `a1f17aa987fc8158bc7521d284912267a0d01b7c2c4684b33c86783b5e8221cc`) under `D:/T3Data/gh-runner-opencode-chrome-extension`. It appears in the private repository runner list as `opencode-chrome-pr114-persistent`, online and idle, with labels `self-hosted, Windows, X64, chrome`. It is started by a scheduled task at this Windows user's interactive logon; it is not installed as a Windows service and will not run while the user is logged out. A repo-scoped registration token was used and not stored in the repository.

Gate run `47127552782`, attempt 2, completed successfully at PR head `e608906a8c19ade154d2b9897057168eb16b8b5a` on the new runner (GitHub conclusion: `success`, completed `2026-12-03T15:33:27Z`). This verifies that predecessor commit only; the follow-up candidate still needs its own pushed-head CI result. The runner setup changes no candidate source.

### Follow-up validation — 2026-12-04

GitHub run `47157626538` on PR head `e9e7c9928cdee1f93143c48fd51493c02cc7a7ac` passed the core, MCP, memory, native form/iframe and gate steps, then failed in packaging because the 2.43.0 README validation count was stale (`2056` claimed versus `2067` actual at that SHA). The follow-up adds one regression for partial page-file upload notification failure, bringing the core suite to 2068, and updates both current-version README counts to 2068. The upload helper now reports `effectState: unknown` when the page throws after the file assignment begins; the regression verifies the effect fence remains closed. On the follow-up working tree, `npm run test:all` passed (core 2068, MCP 399, memory 434), `node scripts/gate.mjs --json` passed 13/13, and `node scripts/package.mjs` completed (163 files, 812686 bytes, 100 tools, 2068 tests; SHA-256 `d00522876622dd848511aa5c0f40d8788e96031c6d0455d793a71589a3024eaa`). The local package is unsigned and unpublished. These results are local candidate evidence; the pushed follow-up commit still needs its own CI and an independent review of its exact SHA.

### Owner-approved source merge — 2026-12-04

The owner directed the agent to finish independently executable checks and then merge safely, deferring the remaining work that needs human participation. This is a source-integration scope change, not proof that the full plan is 100% complete. The authoritative boundary is now the dated source-integration scope in `PLAN-BACKGROUND-CONTROL-20261201.md`. No guard is relaxed and no unmeasured feature is enabled by this decision. Physical-input continuity, user-interference races, real-account/MFA, the remaining file-viewer/permission live cases, and signed-store/production-profile rollback stay unverified follow-ups before broader release claims.

The freshly fetched PR head `2e53c6f291908c958ef4fbf1bb4e44581f6affe7` passed GitHub gate run `47172873120`; that head contains the 2067 metadata correction but not the partial-upload notification fix. The follow-up preserves both changes, adds the upload regression, and updates the current README claim to 2068. The latest local `test:all` output records 2068 core, 399 MCP and 434 memory passes with zero failures (`D:/T3Data/pr114-final-test-all-20261204.log`). The PowerShell wrapper returned a nonzero status because RTK emitted a warning on stderr; the individual suite summaries all report zero failures. The independent gate and final CI remain required.

Fresh Chrome 158.0.8127.89 screening pins runtime source `fb87ce6f6dbe1357e943eff78516bcbcb7dae82c8972fbad7241146059319705` and runner `60ebd970c0ffc62b42024cd608ff4160d68458e61206b3d07fa261906fcae7b4`. The minimized run completed as SCREENED (`D:/T3Data/browser-probes/bg-candidate-4WjqLb/report.json`), with 30 repetitions per matrix action, graceful shutdown, profile removal and zero default-bridge attempts. The following foreground startup was INCONCLUSIVE because the isolated candidate bridge did not connect (`D:/T3Data/browser-probes/bg-candidate-My9KS4/report.json`); it also closed gracefully and removed its profile without reaching the default bridge. This failed startup is retained as evidence and is not counted as a successful foreground row.

### Post-review source checkpoint — 2026-12-04

Independent merge review found two additional P2 defects: production file-permission false/null returns were ignored by the dispatcher, and MCP chat Stop queued behind the turn awaiting a provider. Both were reproduced by new integration regressions before their fixes and now pass. Only the exact Stop control bypasses mutation serialization; policy, confirmation and lease authorization still apply. The first review also verified the partial-upload fix. A fresh reviewer then passed 95 focused tests plus independent policy/confirmation, neighboring-write classification and real registered Stop/lease probes, finding no remaining confirmed blocker in the reviewed scope. This is source review, not physical-input/real-provider release certification.

The code is committed as `cab70cdb14ee0a0ae87677ccc3057720b829672f` (partial upload) and `cef0f5b424d08a458ba0018f5286c4cd359fec00` (permission and Stop). Final post-review suites passed **2071 core, 399 MCP, 434 memory**, zero failures/cancellations/skips (`D:/T3Data/pr114-postreview-test-all-20261204.log`); independent gate passed **13/13** including bridge security (`D:/T3Data/pr114-postreview-gate-20261204.json`). A synthetic test-key string was shortened to the literal `fixture` to satisfy the existing secret scanner; the Stop tests passed again after this test-only change. No scanner or guard was weakened.

The final runtime pin is `f7325e84ae16773c3d7747cd3f8e3898ece29837a2d129db0faeac41bdea775d`, runner unchanged at `60ebd970c0ffc62b42024cd608ff4160d68458e61206b3d07fa261906fcae7b4`. New minimized (`D:/T3Data/browser-probes/bg-candidate-k5scq8/report.json`) and foreground+worker-restart (`D:/T3Data/browser-probes/bg-candidate-Suym5x/report.json`) runs are both SCREENED on Chrome 158.0.8127.89, with 30 repetitions per matrix action, graceful shutdown, profile removal and zero default-bridge attempts. The restarted worker loaded the pinned source; the delayed mutation occurred exactly once (0 -> 1), a subsequent mutation was blocked, reconciliation required post-settlement snapshots, and the recovery click advanced the count to 2. The same runner exercises only dummy redirect/MFA/checkpoint handoff. No physical input or real provider is claimed.

Graphify AST update completed (5897 nodes, 16353 edges); the optional SQL parser was unavailable, so SQL coverage is not claimed. The updated graph is navigation metadata; direct current source and tests support the review findings. The final clean-head package/manifest verification and remote CI are recorded separately by their source identifiers; a package made before committing the source is not represented as a clean-commit artifact.

The freshly built unsigned candidate ZIP (`a68a66fcfcc84fa7f9949dcfad3a0eb971b6421c633bb82bbf378562b73eecfb`, 813037 bytes, 163 files, 2071 tests) passed a fresh isolated Chrome install with all seven loaded runtime anchors matching the extracted bytes, graceful process exit, profile removal and zero default-bridge attempts (`D:/T3Data/pr114-rollback-final-20261204-r6/report.json`). The package was built from the same final runtime bytes before committing the source; its manifest correctly records that earlier dirty source state. Rebuilding after the metadata commit is required for a clean source identifier.

The new same-profile base/candidate/restore harness did **not** complete: initial runs lacked a ready seed context or expected a module absent in the old baseline; later runs could not observe a fresh candidate worker/anchors after the same-version directory switch or requested reload. The r5 run recorded one default-port WebSocket creation attempt (not a proven server connection) and was correctly INCONCLUSIVE; Chrome was closed gracefully. Reports `D:/T3Data/pr114-rollback-final-20261204[-r2..-r5]/report.json` are failed/inconclusive harness evidence, not rollback passes or proof of candidate failure. Fresh package startup and the separately pinned source restart screening passed, but complete in-place update/rollback acceptance remains deferred for this source merge. Do not use these results to authorize an automatic update of the user's primary profile.

The mandatory PR-comment script was attempted but could not parse because `jq` is absent. Direct GitHub GraphQL verification returned zero review threads, `hasNextPage: false`; REST returned zero inline comments. This checks the actual remote state without changing any review or approval requirement.

Final independent commit-bound recheck: **PASS** at `cef0f5b424d08a458ba0018f5286c4cd359fec00`, with runtime/tests verified equal to the committed SHA and parent `cab70cdb14ee0a0ae87677ccc3057720b829672f`. The fresh reviewer independently passed **106/106** tests for file policy, permission returns, cancellation, Stop, authorization, leases and partial uploads, finding no confirmed blocker in those final fixes and relevant integration paths. Subsequent changes are documentation and graph metadata only. CI for the final PR head is still required before the SHA-locked merge; this review does not certify the deferred release dimensions.
