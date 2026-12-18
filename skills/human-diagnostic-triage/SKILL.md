---
name: human-diagnostic-triage
description: Reduce a failed browser run to bounded failure evidence, a reproducible hypothesis and a focused regression without weakening assertions.
---

# Human diagnostic triage

Use when a live step fails, a log is too large, or a proposed fix would weaken
an assertion. Capture the failing commit, browser/build, lane, step, error code
and actual page state before retrying. Redact credentials and private paths in
any shared artifact.

```powershell
rtk proxy node scripts/fail-lines.mjs --self-test
rtk proxy node scripts/fail-lines.mjs --log <run.log> --context 1 --max 20
rtk proxy node scripts/fail-lines.mjs --log <run.log> --json --max 5
rtk proxy node scripts/fail-lines.mjs --log <run.log> --fail-on-hit
rtk proxy node scripts/human-eval.mjs --self-test
```

`--max` bounds matching failure records; surrounding context may increase the
number of printed lines. Inspect truncation and the original local log when a
digest omits relevant evidence. `--fail-on-hit` exits nonzero on a match and
does not modify the log. Self-tests validate the reducer, not a live scenario.

Name one mechanism and the smallest command that can reproduce it. Add a
regression that fails for that mechanism, then change only the owning files.
For timeout/partial-action errors, retain the effect fence and inspect the
page before considering a retry; a failed reply does not prove no mutation.

Update the relevant family in `docs/ERROR-REGISTRY.md` with before/after
evidence. A passing rerun alone, the label "flaky", a larger timeout or a
removed assertion does not close a defect. Run the real lane guard and required
component checks at the integration boundary; hooks do not run every command
in this document automatically.
