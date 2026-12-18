---
name: wave4-orchestration
description: "Run WAVE-4 human-like interaction lanes: multi-source research, plan, scoped implementation, diagnostic reduction, evidence-based multi-step eval, and hooks. Use when coordinating or implementing any wave-4 device/human surface, adding a new lane, or turning a repeated manual check into a backend tool."
---

# WAVE-4 orchestration

Contract: `docs/human/WAVE-4-ORCHESTRATION.md`. Enforcement:
`program/lanes.json` + `scripts/program-guard.mjs` + `.githooks/*`. This skill
is the procedure; it is not the authority.

## When to use

- Starting or continuing a `wave4-*` lane.
- A wave-4 check failed twice and you need root cause.
- The same manual verification appears a third time.
- Someone asks "can the agent really do X in the browser?" and there is no
  observed evidence yet.

## Procedure

### 1. Scope before work

```bash
node scripts/program-guard.mjs --lane wave4-<lane> --worktree
```

The lane id must exist in `program/lanes.json`. If it does not, the answer is
no: the integrator adds the lane first. Copy the allowlist into your plan; do
not infer it from the prompt.

### 2. Research (three sources, two domains)

- one practitioner source: X/Twitter thread, GitHub issue/discussion, Reddit,
  StackOverflow;
- one primary source: MDN, Chrome DevTools Protocol reference, WHATWG/W3C spec,
  Chromium bug;
- one confirming source that is independent of the first two.

Record `url | accessed | claim | primary|practitioner | applies` in
`docs/human/SOURCES.md`. One source = assumption. Do not build on an
assumption; run the smallest experiment or mark it `BLOCKED`.

### 3. Plan, then get it checked

```bash
node scripts/wave4-doctor.mjs --lane wave4-<lane> --plan plan.md
```

A plan whose files fall outside the allowlist is rejected. No edits before a
green plan check.

### 4. Test first, reduce logs

Write the failing assertion before the implementation. Run tests through the
reducer, never paste a 900-line log into the context:

```bash
node scripts/diag.mjs -- node --test test/unit/<lane>.test.mjs
node scripts/diag.mjs --log gate.log --context 1 --max 20
```

`DIAG n fail | first: file:line msg | total lines -> kept | raw: path`.

### 5. Evidence, not exit codes

`PASS` only with a page or OS event read back after the action. `N/A` is never
`PASS`. Native/OS surfaces are `BLOCKED` with `E_UNSUPPORTED`, `scope:"os"`,
`missing[]`, and no dispatched event. Emulated values are labelled and
restored.

### 6. Repeat three times, then build a tool

Same manual sequence on three occasions: stop, and build `scripts/<name>.mjs`
with `--json`, `--self-test`, one-line failures, and `0/1/2` exit codes. Add
its test, add it to `program/lanes.json` allowlists, and hook it in
`.githooks/pre-commit` (offline, fast) or `pre-push` (full). Record it here.

Current tools: `fail-lines` (noise), `diag` (run + reduce), `wave4-doctor`
(contract drift), `wave4-eval` (multi-step proof), `program-guard` (lanes and
commands).

### 7. Verify independently

```bash
node scripts/wave4-eval.mjs --offline
node scripts/gate.mjs
```

Then drive a scratch Chrome tab through the OpenCode Browser Control extension
(`device`, `snapshot`, `click`) and screenshot. No bridge means `BLOCKED`.

### 8. Handoff

`Goal | Files | Tests run | Observed signal | Size delta | Still unenforced |
Next lane`. An agent mistake goes into `docs/human/WAVE-4-AGENT-ERRORS.md` with
the check that now catches it.

## Anti-patterns (real, from this program)

- Removing a schema key because it "looks duplicated" without checking which
  tool owns the enclosing object.
- Asserting a scope set from memory instead of from the registry.
- A mock that answers whatever the test expects, so the test proves itself.
- Raising a size cap inside a feature change.
- Reporting `PASS` for a capability whose only evidence is a green unit test
  against a fake CDP.
- Editing `lib/captcha/**` for convenience. It is frozen.

## Hooks

- `pre-commit`: lane guard on staged files and commands; `wave4-doctor
  --offline` on wave-4 branches.
- `pre-push`: guard self-test, human doctor offline, `wave4-eval --offline`.
- Bypassing with `--no-verify` is a protocol violation and is denied by the
  command policy.
