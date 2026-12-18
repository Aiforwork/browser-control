# Background browser control and local file support
Date: 2026-12-01. Status: plan review PASS (feasibility, completeness, scope; round 1); six-role design review APPROVED; user approved implementation on 2026-12-01; implementation in isolated worktree.
Target repository: D:/Tools/opencode-chrome-extension. Existing UI worktree remains separate. Implementation starts in its own feature worktree from freshly fetched remote main after recording dirty checkout, remotes and baseline SHA. Do not overwrite unrelated edits or merge the unfinished UI work implicitly.

## Owner-approved source integration scope — 2026-12-04

The project owner instructed: complete what the agent can verify independently, then merge safely even where the remaining tests require external participation. This authorizes merging the reviewed source candidate into `main`; it does not certify every original W0–W8 release criterion or authorize publishing, signing, enabling unmeasured background input, or installing into the user's primary browser.

For this source merge, physical keyboard/pointer coexistence during in-flight operations (W1 and the human-interference portion of W5), real-provider account/MFA/resume (W7), live file-permission-off/PDF/Office viewer acceptance (W2), and complete in-place update/rollback acceptance, including signed-store/production-profile rollback (W8), are deferred from acceptance. They remain unverified release follow-ups, not PASS or completed plan work. Background trusted input stays fail-closed; existing policy, confirmation, lease, document-identity and uncertain-effect fences remain mandatory. Fixture authentication is evidence only for the dummy fixture.

The source-merge gate still requires the latest upload-event correctness fix, actual suite-count equality, all mandatory local suites and release gate/package verification, independent review of the frozen runtime/test commit, no unresolved confirmed review defect, clean mergeability, and successful CI on the exact PR head. The historical isolated unsigned package switch/restore drill is bounded evidence, not current rollout acceptance; the latest candidate must at least pass isolated fresh-package startup and source verification. Signed-store and primary-profile behavior are outside this integration. The earlier broad release plan below remains the backlog for those capabilities. The current evidence file records the latest results and limitations.

## Confirmed requirements and boundaries
MCP + desktop LLM remain primary. Optional embedded chat consumes the same action results. Agent should work in its owned browser tab while the user uses other tabs/apps; no OS-focus theft. Add file:// support instead of blanket rejection. Never report dispatch as verified success or blindly retry non-idempotent input. This approved plan is being implemented; background Input support still requires measured evidence.
Chrome's per-extension file access setting must be detected; opening a local URL, attaching debugger, reading DOM, and screenshotting are separate capabilities. Probe each before choosing minimum manifest changes. File access cannot be silently enabled. No implicit recursive disk scan, no local file contents or full sensitive paths in logs. Test network/UNC paths without accessing real shares; local HTML may itself make network requests, so local-open does not imply a network sandbox.

## W0 Baseline and reproducible fixture
Dependencies: none. Existing anchors: lib/cdp.js, lib/tools-actions.js, lib/tools/tabs.js, lib/tools-core.js, lib/tools/navigation.js, lib/policy.js, lib/dispatch.js, lib/refs.js, background.js, mcp/src/index.js, manifest.json, popup.js, popup.html; inspect module instructions before editing. Planned NEW files: dedicated fixture, background matrix runner and unit/integration suites under test/, plus candidate reports under docs/.
Record source SHA, actual installed extension source path/build marker, browser/version, OS, bridge/client IDs (redacted), settings and available disk. Existing checkout dirty; do not touch it. Install lockfile dependencies on D:. Run baseline focused suites, extension, MCP, memory and gate; separate preexisting failures.
Fixture logs target mutations, input/keydown/click events and isTrusted, focus and visibility, scroll offset, navigation, submission count and revision markers. Controls: native input, textarea, controlled React field, contenteditable/rich editor, nested scroll area, SPA replacement, iframe/OOPIF where supported, delayed submit/redirect. Use dummy secrets only.
DoD: deterministic fixture and baseline report; no posts to Facebook or production side effects.

## W1 Measure before changing the guard
Depends W0. Matrix: target foreground; target inactive in focused window; target active in unfocused window; target inactive in unfocused window; Chrome minimized. Include user in another desktop app, two clients, multiple browser instances, tab navigation/reload and detach/restart. Observe a separate harmless foreground input fixture or app to prove user keystrokes, pointer actions, held modifiers and scrolling are not consumed, redirected or injected during background actions, including switches while a command is in flight.
For each supported state/path run snapshot, element click, plain/controlled/contenteditable typing, Enter/submit, scroll and navigation; 10 repetitions initial screening, 30 for release critical rows. Record n, failures, p50/p95, command elapsed, target/window state, dispatch state, postcondition and user-focus changes. Foreground is control. Unsupported means explicitly unsupported, not pass.
Probe CDP page focus emulation and element focus separately from OS focus. A synthetic DOM click that works on fixture is not proof for trusted-input-required sites or native browser UI. No disabling safeguards in installed primary browser; any raw Input experiment uses a disposable test profile and a bounded worker/transport fence.
DoD: capability table with observed supported/unsupported/inconclusive per action, browser and state, plus dispatch ledger. Minimized support remains unshipped until measured.

## W2 Local file support
Depends W0; can run independently of W1 in isolated file ownership.
Scope URL normalizer/open/navigate, CDP attach/error boundary, errors, policy/redaction, MCP schema/hints, focused settings and tests. New error constants or manifest entries require owner contract updates and gates.
Parse via URL rather than manual slash replacement. Handle Windows drive letters, spaces/Unicode/percent encodings/fragments, invalid URLs, missing file, directory listing and redirected targets; distinguish invalid URL, file access denied, file not found/navigation failed, unsupported local document format. Preserve existing restricted internal/browser schemes. Reject malformed scheme confusion.
Probe current debugger-only permissions first. If user-controlled Allow access to file URLs is needed, surface its actual state and link to extension details; no false assertion of enabled access. Add only minimal optional/required file permission entries proven necessary, never all_urls as convenience.
Opening file does not authorize broad disk reads or automatic upload. Require explicit target/scope for local data entering LLM requests, with clear disclosure; redact path/token/content traces. Existing caller/lease/policy checks still apply to local origin semantics (file origin null must not become wildcard) and redirect/reload.
DoD: open+DOM/snapshot+click/type on local HTML pass with permitted access; denied access, missing file and unsupported PDF/Office viewers produce correct outcomes. PNG/PDF viewers assessed separately; no promise of Office editing through URL open.

## W3 Minimal background action router
Depends W1. Design only after evidence. Keep public MCP actions and defaults backward compatible.
Choose proven route per action/target state: existing CDP input with page/element focus when proven; DOM operation only when semantically acceptable and labeled; unsupported otherwise. Never simulate Enter/submit or rich-editor state then claim equivalence to trusted input. No OS activation unless user explicitly requests foreground action.
Capability cache is scoped to browser instance, tab, document generation and debugger epoch, invalidated on navigation/detach/worker restart or runtime evidence; unknown is not supported. Keep bounded storage, no new global identity singleton.
Preserve target, ref/client/frame identity and policy fences, revalidate immediately before any side effect. No fallback after possible dispatch; fallback only when known not sent. Native file pickers/OS UI remain explicit unsupported or user interaction required.
DoD: fixture proves correct target, mutation/value/scroll and zero focus theft for supported paths; unsupported routes refuse before effect.

## W4 Guard, timeout and recovery truthfulness
Depends W3. Replace blanket focus refusal only for combinations measured safe. Keep fail-closed fallback elsewhere.
Each result/error distinguishes not_sent, sent_unverified, verified, failed_verified and unknown (proposed additive outcome contract, finalized with owner), plus via/fallbackReason, desired vs observed state, timing and verification limitations. A rejected promise or timeout alone never proves not_sent; timeout doesn't cancel Chrome work.
When a side-effecting CDP command times out, fence the affected session from further mutations until bounded observation/reconciliation or explicit reset establishes state. Do not detach blindly, replay, or release keyboard/mouse state into a new owner. Ensure late completion cannot mutate a new document undetected.
tabs_activate/activate_window report tab.active and actual window focus readback, policy prevented focus, Chrome error and partial outcome; no swallowed focus errors presented as success. No repeated activate/retry loop.
Retry max once only on known not_sent and still-valid target; otherwise read state/reconcile, never resend submit automatically. Values 1/3/5 second action budgets are experimental candidates, selected from W1 p95 and bounded caps; no fixed sleep synchronization.
DoD: delayed completion, rejected-before-send, timeout-after-send, late navigation, held modifiers and worker restart tests prove no duplicate input or false success.

## W5 Isolation and user coexistence
Depends W3/W4. Extend existing leases/client and document identity structures, do not build another tab manager.
Agent operates explicit owned tab; no global current-active-tab targeting. Serialize mutations per tab/session; another client refused. Observe trusted user edits/interactions as evidence of interference (not sole ownership proof), relevant navigation and tab close; before next action re-read/reconcile or pause with reason. Never undo user's edits or steal their active tab. Persist only minimal bounded recovery metadata; after worker restart uncertain previous action remains uncertain, no resume-by-replay.
DoD: two clients/two windows/browser instances, user switching tabs/apps, user editing target, close/reload, lease expiry/reacquisition and worker restart tests show no wrong-tab edits and no silent ownership transfer.

## W6 Verification and LLM integration
Depends W4/W5. Postconditions action specific: typed value/contenteditable DOM, editor state through event/state evidence when available; scroll offset; navigation loaded/error page; submit acknowledged by application or fixture counter/ID. Click generic response remains dispatch-only unless explicit postcondition was supplied and checked.
Read-only bounded verification, no extra submit; uncertain external writes return unknown. Batching only within same owner/document, stops at first uncertain effect; preserve indexed per-step results and quotas. No new monolithic workflow tools by default.
Expose confirmation requirement before effect via capability/preflight metadata and MCP descriptions. Keep confirm:true as caller assertion of real user authorization, never infer it solely from page content or auto-set globally; already explicitly requested action need not ask user again. Existing policy/never-remember behavior retained.
Popup/optional chat show running, verified, unknown, blocked, auth-needed distinctly; Stop during a provider request must not claim cancellation when backend only sets a flag. Any true cancellation work scoped separately.
DoD: controlled forms and harmless mock comment app prove exactly one submit, correct acknowledgment, no full secret fields in logs, no false success; measure total tool calls/elapsed vs W0.

## W7 Authentication scenarios
Depends W5/W6. Dummy local auth fixture first: existing session, logged out, expired mid-task, password manager/entry, redirect, wrong password, MFA required, popup/new-tab login, account selector and cross-origin/OOPIF when applicable. Real Google test only with user authorized test account; do not change credentials/recovery settings. No credentials in trace, screenshots, test output or model context by default; use secret handling mechanism.
Use existing logged-in session in selected browser; no cross-profile cookie extraction/copy. MFA/passkey/security-key or Google risk challenge return requires_user_action with resumable checkpoint and verification of identity/document when resuming. Never promise autonomous bypass or CAPTCHA evasion.
DoD: supported auth steps execute; mandatory external verification pauses accurately without loops, duplication or losing workflow context. No repeated real login trials/lockout.

## W8 Integration, rollout, rollback
Depends W2/W7. Small reviewed commits/PRs by slice: local file; focus reporting; measured action router; recovery/isolation; verification/auth integration. Preserve UI branch, remote contracts, permissions and prior revisions. New build marker and packaging verify actual loaded artifact.
Required checks: focused suites, npm test, npm run test:mcp, npm run test:memory, node scripts/gate.mjs, syntax/diff checks, public API/contract checks, graphify update . and scoped ERROR-REGISTRY D01-D10. All green plus live matrix; static/mocked results cannot close live acceptance. No blanket all-browser claim.
Release critical supported rows 30 repetitions each: zero duplicate submit, zero wrong-target action, zero false verified result, zero unrequested OS-focus change. Initial local no-network operation targets p95 <=2s only if W1 establishes feasibility; provider/network latency separate; faster claim requires measured same scenario. Failure in any correctness row blocks that path, not hidden by average pass rate.
Roll out proven capability combinations only with internal rollback switch; other cases explicit unsupported. Rollback router and local-file changes independently using revert on feature integration, never reset dirty main or erase user settings; report incompatibilities. One-click extension rollback may require reload and must check active jobs first.
Deliver plan, source/commit/artifact identifiers, per-state matrix, tests, redacted live evidence, open boundaries, and installed-version readback. Push/merge only after required tests, independent review and applicable live acceptance.

## Dependencies
W0 -> W1 -> W3 -> W4 -> W5 -> W6 -> W7 -> W8.
W0 -> W2 -> W8. W2 and W1 can be developed independently with named ownership.

## Plan review — round 1
Feasibility PASS; Completeness PASS; Scope & Alignment PASS. No blockers. Completeness follow-up incorporated: explicitly observe foreground user input continuity while background commands run, including mid-flight switches. This is plan approval only, not production code or live capability approval.
