# Subagent protocol

Use this protocol for every delegated task. If a task cannot fill it, split the
task before starting.

## Task contract

```text
Task:
Lane:
Module:
Allowed paths:
Forbidden paths:
Public API change: no
Max files: 3
Max diff: 300 lines
Worktree:
Branch:
Targeted test:
Gate:
Gzip delta:
Rollback:
```

## Worker rules

1. Read only the lane manifest, module, contract, one test, and public API
   snapshot if exports are involved.
2. Do not scan the whole repository.
3. Do not edit shared files; ask the integrator.
4. Do not change public exports.
5. Do not add a dependency.
6. Run targeted test + `npm run gate -- --no-tests`.
7. Stop on: >3 files, >300 lines, new cycle, export drift, mysterious failure.
8. Return: plan <=200 words, files, test, gate, gzip, risks.

## Integrator rules

0. Push `integration/wave-N`; `batch-gate.yml` runs one full gate for the wave.
1. One writer per lane.
2. Merge lanes into `integration/wave-N`.
3. Resolve conflicts; never let a worker resolve a shared-file conflict.
4. Run full `npm run gate` once per wave.
5. Update version, changelog, `docs/public-api.json`, and `docs/PERF-BUDGET.md`.
6. Open one PR per wave; use the merge queue.
7. Delete worktrees after merge.

## Stop conditions

```text
shared file needed
public export change
new import cycle
gzip > cap
targeted test fails twice
more than one lane touching the same path
```

## Handoff format

```text
Lane:
Status: done | blocked
Files changed:
Targeted test:
Gate --no-tests:
Gzip delta:
Risks:
Next:
```
