# Focus Guard orchestration (preventFocusSteal)

Date: 2026-10-31. Orchestrator-owned plan. Agents implement; the orchestrator does not code.

## Goal

No implicit focus steal. Any code reachable from an automation loop must not raise the
Chrome window or move the OS foreground unless the caller explicitly opts in
(`activate_window`, `focusWindow:true`, `bringToFront:true`, or
`preventFocusSteal:false`). Prohibitions are enforced by backend code, not only prompts.

## Current state (do not revert)

- `lib/captcha/challenge.mjs` `ensureTabAwake()` no longer calls
  `chrome.windows.update({focused:true})`; it still activates the tab and enables
  focus emulation + `Page.setWebLifecycleState`.
- Regression test exists in `test/unit/captcha-2captcha.test.mjs`
  ("focus policy: ensureTabAwake wakes the tab but never focuses the OS window").
- Lane `focus-guard` was added to `program/lanes.json` with the allowlist below.
- Uncommitted work from other lanes exists in the worktree. Never reset, checkout,
  clean, stash, or revert anything you did not write. Run `git status` first.

## Known focus surface (auditor must verify, not assume)

| Site | Call | Policy |
|---|---|---|
| `lib/tools.js` `P()` | `Page.bringToFront` | allowed only when `preventFocusSteal!==true` or explicit `focusWindow` |
| `lib/tools/navigation.js` `tabs_open` | `tabs.create/update active` | opt-in only when `active && focusWindow` while policy is on |
| `lib/tools/tabs.js` `tabs_activate` | `tabs.update active`, `windows.update focused` | window focus only when policy is off or `focusWindow:true`; tab activation is tool-explicit |
| `lib/tools-actions.js` `activate_window` | `windows.update focused` | explicit tool; must be marked `// focus-optin:` |
| `lib/tools/keyboard.js` | `P()` calls | inherits `P()` policy |
| screenshot/wait_for | `bringToFront` | default false |
| `lib/captcha/challenge.mjs` `ensureTabAwake` | tab wake | fixed: no OS focus |
| `background.js` `focus_tab` | `tabs.update active` | must honor `preventFocusSteal` |
| `popup.js`, `lib/ai-provider.mjs` | user-initiated open/activate | user gesture; document only |
| `lib/tools/device.js` | window actions | explicit tool; mark opt-in |

## Single source of truth

The implementer must introduce one helper (for example
`lib/policy.js#focusAllowed(args, config)` or a function in `lib/tools.js`) used by every
implicit path. No new ad-hoc checks. Explicit sites must carry `// focus-optin: <reason>`.

## Backend enforcement

1. **Files** - `program/lanes.json` lane `focus-guard`; `scripts/program-guard.mjs`
   rejects any staged file outside the allowlist, global-denied files (README,
   public-api, PERF, gate), and secrets.
2. **APIs** - `scripts/focus-guard.mjs` scans `lib/**`, `background.js`, `popup.js` for
   `windows.update({focused:true})`, `windows.create({focused:true})`,
   `Page.bringToFront`, `tabs.update({active:true})`, `tabs.highlight`. A hit is an error
   unless the enclosing function carries `// focus-optin:` and references
   `preventFocusSteal`. Output is one line per violation (`file:line: code`), exit 1;
   `--staged` scans staged files; full scan otherwise.
3. **Hook** - `.githooks/pre-commit` runs `node scripts/focus-guard.mjs --staged` after
   `program-guard.mjs`. `--no-verify` remains a protocol violation.
4. **Commands** - lane allowlist permits only `node --check`, the focus unit/live tests,
   `scripts/focus-guard.mjs`, and read-only git. No push, merge, package, npm install,
   or gate edits.

## Allowed files (lane focus-guard)

`docs/human/focus/ORCHESTRATION.md`, `docs/human/reports/focus-{research,audit,plan,agent-errors,verify}.md`,
`lib/config.js`, `lib/tools.js`, `lib/tools/navigation.js`, `lib/tools/tabs.js`,
`lib/tools-actions.js`, `lib/tools/device.js`, `lib/captcha/challenge.mjs`,
`background.js`, `popup.js`, `scripts/focus-guard.mjs`,
`test/unit/focus-guard.test.mjs`, `test/live/focus-guard.mjs`, `bench/focus-eval.json`,
`skills/focus-steal-audit/SKILL.md`, `.githooks/pre-commit`.

Forbidden: `program/lanes.json`, `scripts/program-guard.mjs`, `scripts/gate.mjs`,
`manifest.json`, `package.json`, `README.md`, `docs/public-api.json`,
`docs/PERF-BUDGET.md`, `agents/**`, `mcp/**`, `lib/human/**`, `lib/captcha/{solve,probe,answer}/**`,
`bench/gemini-*.json`, `bench/captcha-*.json`, `.env*`, any key/token.

## Shared agent contract

- Read `AGENTS.md`, `program/lanes.json`, this file, then `git status`.
- Plan before code: write the plan file (implementer) or report file (read-only agents)
  first, then act. No plan, no code.
- TDD for code: failing test first, then the smallest fix. Run targeted tests and the
  full gate only when the orchestrator asks (gate is integrator-owned).
- Evidence: record the exact command, exit code, and the failing line only. Use
  `node scripts/fail-lines.mjs` for test output. Do not claim PASS without observed
  output. Unavailable browser/bridge = `BLOCKED`, never PASS.
- Research: at least 6 sources across at least 3 classes (official Chrome/CDP docs,
  Chromium/GitHub source or issues, developer Q&A or engineering blogs, X/community if
  reachable). Cite URL + access date; record conflicting evidence. Skip sources that
  require an API key or login; the user handles keys.
- Write every mistake (wrong assumption, failed command, test flake, retry) to
  `docs/human/reports/focus-agent-errors.md` with: agent, step, error, root cause, fix,
  evidence.
- Commits: only when the prompt says so, with `AGENT_LANE=focus-guard`, at most 3 files
  and 300 added lines per commit. Never push, merge, package, or force.
- Token discipline: no full-file dumps; use `rg`/`grep -n`, `head`/`tail`, targeted tests,
  and one-line diagnostics. Keep reports compact.

## Roster (created in stages; only when the previous deliverable exists)

1. `focus-researcher` (read-only) -> `docs/human/reports/focus-research.md`.
2. `focus-auditor` (read-only) -> `docs/human/reports/focus-audit.md`.
3. `focus-guard-tooling` -> `scripts/focus-guard.mjs`, `test/unit/focus-guard.test.mjs`,
   `test/live/focus-guard.mjs`, `bench/focus-eval.json`, `skills/focus-steal-audit/SKILL.md`,
   `.githooks/pre-commit`.
4. `focus-implementer` -> product fix in the allowed lib/background/popup files +
   unit tests, after reading the research and audit reports.
5. `focus-live-verifier` -> live multi-step eval with the OpenCode Browser Control
   extension, `docs/human/reports/focus-verify.md`, final review and error log.

## Multi-step eval (tooling + verifier)

At least 8 steps, every step with `status`, `evidence`, `durationMs`, `attempt`:

1. bridge/extension availability (BLOCKED if absent).
2. create scratch window + tab; record `chrome.windows.getLastFocused()` and the OS
   foreground window handle (PowerShell `GetForegroundWindow`).
3. `tabs_activate` without `focusWindow` -> tab may activate, OS/chrome focused window
   must not change.
4. `press_key` on a background tab with policy on -> focus emulation only.
5. `screenshot` without `bringToFront` -> no focus change.
6. `tabs_open` background with policy on -> no focus change.
7. explicit `activate_window`/`focusWindow:true` -> focus changes by design; restore.
8. captcha `ensureTabAwake` -> unit-tested only; live step is `N/A` with reason, never PASS.
9. cleanup scratch tabs; write `bench/focus-eval.json`; print only failing lines.

Transparent result: PASS requires the observed signal; FAIL requires a repro; BLOCKED
names the missing dependency. No skipped step counts as PASS.
