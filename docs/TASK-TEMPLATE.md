# Task template

Copy this into the task/PR description. A task that cannot fill this form is
too large; split it first.

```text
Task:
Module contract:
Allowed paths:
Allowed public API change: no
Max files touched: 3
Max diff: 300 lines
Baseline commit:
Worktree:
Targeted test:
Gate:
Package check:
Rollback:
```

## Rules

1. One task = one module contract.
2. One worktree, one writer. No parallel edits to the same module.
3. Read only the context pack, the module file, the owning test, and the
   contract. Do not scan `lib/` wholesale.
4. Move-only refactors must not change behavior, public exports, tool count,
   permissions, or test expectations.
5. Public API changes are a separate task and must update
   `docs/public-api.json` in the same PR.
6. Stop and report if a task needs more than 3 files or 300 changed lines.
7. Never raise the gzip cap inside a feature/refactor task. A cap change is its
   own PR with measured evidence.
8. Worktree cleanup is part of done:
   `node scripts/audit-worktrees.mjs`, then remove the worktree.

## Required commands

```powershell
# before editing
git worktree add -b <type>/<task> D:\wt\occ\<task> origin/main

# during
node --test <owning test>
node scripts/gate.mjs --no-tests
node scripts/check-public-api.mjs
node scripts/audit-modules.mjs --check

# done
node --test <owning test>
npm run gate
npm run package
npm run release:verify
node scripts/audit-worktrees.mjs
```

## Stop conditions

- more than 3 files or 300 changed lines
- unexpected export drift
- new import cycle
- gzip over 266KB
- unexplained test failure
- needing to read more than the context pack
- any temptation to "fix while refactoring"

## Completion checklist

- [ ] targeted tests pass
- [ ] 13/13 gates pass
- [ ] public API snapshot unchanged (or intentionally refreshed)
- [ ] no cycles
- [ ] gzip measured
- [ ] package/release-verify pass when version changes
- [ ] worktree removed
- [ ] report in `docs/REPORT-<task>.md`
