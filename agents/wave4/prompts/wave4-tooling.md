# Lane `wave4-tooling` — backend enforcement, diagnostics, eval

Model: Qoder `dfmodel` (DeepSeek-Flash), thinking max. Mode: subagent.

## Mission

Make the wave-4 bans executable. Prompt text is not enforcement: every ban in
`docs/human/WAVE-4-ORCHESTRATION.md` must fail with a non-zero exit and one
actionable line when violated.

## Start

Print the plan block (section 5 of the orchestration contract), list the exact
files you will create or change, then run
`node scripts/wave4-doctor.mjs --lane wave4-tooling --plan <file>` once it
exists. Until it exists, your plan is the only approval gate.

## Deliverables

1. `program/lanes.json`
   - Add lane `wave4-research`, `wave4-tooling`, `wave4-device`, `wave4-mcp`,
     `wave4-verify` with `allowed`, `forbidden`, `test_owner`, `test` when a
     test file is owned.
   - Add `branch_hints` for `integration/wave-4` and `feat/wave4-*`.
   - Add `test_ownership` for `test/unit/wave4-doctor.test.mjs`,
     `test/unit/wave4-eval.test.mjs`, `test/unit/diag.test.mjs`,
     `test/unit/human-device.test.mjs`.
   - `commands.global_deny`: keep existing entries; add `git switch|checkout
     main`, `gh pr merge`, `git push` to `main`, `rm`/`mv` of `lib/captcha`,
     any path under `D:\Tools`.
   - `commands.lane_allow` for each new lane: only `node -v`,
     `node --check`, its own test file(s), `node scripts/<its tools>.mjs`,
     `git status|diff|log|add|commit|switch -c|fetch|pull --ff-only`.
   - Never grant `**` to a wave4 lane. Only `integrator` keeps `**`.
2. `scripts/diag.mjs` — run a command or read a log, reduce to failing lines.
   - `node scripts/diag.mjs -- <command...>`
   - `node scripts/diag.mjs --log <file> [--context N] [--max N]`
   - `--json`, `--self-test`, `--fail-on-hit`
   - One-line summary: `DIAG <n> fail | first: <file>:<line> <msg> | <total>
     lines -> <kept> kept | raw: <path>`
   - Reuse `isFailureLine`/`scanLines` from `scripts/fail-lines.mjs`; do not
     duplicate the regex table.
   - Exit 0 on scan, 1 when `--fail-on-hit` and hits exist, 2 on usage/IO.
3. `scripts/wave4-eval.mjs` — ordered multi-step eval with dependencies.
   - Steps exactly as named in the orchestration contract section 8.
   - `--offline`, `--live`, `--json`, `--out <file>`, `--self-test`.
   - A step that depends on a failed step is `BLOCKED`, never `PASS`.
   - `evidence` step: every supported registry row needs a non-empty
     `evidence.signal` or `evidence.source`; a `PASS` without it is a failure.
   - `os_honesty`: zero rows with `scope:"os"` and `support:true`; `system`
     action must be declared unsupported in `lib/tools/device.js`.
   - `no_synthetic`: fail on `dispatchEvent(`, `new MouseEvent`, `new
     TouchEvent`, `new PointerEvent`, `.click()` inside `lib/tools/device.js`.
   - `--self-test` must prove a `PASS` row without `observed` fails, and that
     a dependent step becomes `BLOCKED` when its dependency fails.
4. Tests: `test/unit/diag.test.mjs`, `test/unit/wave4-eval.test.mjs`,
   `test/unit/wave4-doctor.test.mjs` — each proves the failure path.
5. `.githooks/pre-commit` and `.githooks/pre-push`
   - On branch `integration/wave-4` or `feat/wave4-*`, or when `AGENT_LANE`
     starts with `wave4-`, run `node scripts/wave4-doctor.mjs --offline`.
   - `pre-push` additionally runs `node scripts/wave4-eval.mjs --offline`.
   - Keep the existing captcha/program dispatch intact; do not reorder it.
   - Never add a `--no-verify` escape hatch.

## Evidence

- `node scripts/diag.mjs --self-test`
- `node scripts/wave4-eval.mjs --self-test`
- `node scripts/wave4-doctor.mjs --self-test`
- `node --test test/unit/diag.test.mjs test/unit/wave4-eval.test.mjs test/unit/wave4-doctor.test.mjs`
- `node scripts/program-guard.mjs --self-test`
- `node scripts/diag.mjs -- node --test "test/**/*.test.mjs"` (912+ pass, 0 fail)

## Allowed / forbidden

Allowed: `program/lanes.json`, `scripts/diag.mjs`, `scripts/wave4-eval.mjs`,
`scripts/wave4-doctor.mjs`, `test/unit/diag.test.mjs`,
`test/unit/wave4-eval.test.mjs`, `test/unit/wave4-doctor.test.mjs`,
`.githooks/pre-commit`, `.githooks/pre-push`, `agents/wave4/**`,
`skills/wave4-orchestration/**`, `docs/human/WAVE-4-EVAL.md`.
Forbidden: `lib/**`, `mcp/**`, `lib/captcha/**`, `program/lanes.json` edits that
remove an existing deny, `package.json`, `README.md`, `scripts/gate.mjs`,
`docs/public-api.json`.

## Rules

- Smallest change that makes the check real. No framework, no dependency.
- One concern per commit, max 3 files and 300 added lines.
- If a check needs product change, stop and hand off to the owning lane.
- Record any agent mistake in `docs/human/WAVE-4-AGENT-ERRORS.md` only when the
  orchestrator asks; otherwise report it in the handoff.

## Handoff

Files, commands run, exact output lines, what is still unenforced and why.
