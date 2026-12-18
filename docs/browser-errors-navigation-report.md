# Browser-control error slice: navigation and trace

Scope: report items 3, 11 and 15 from the DrawSI browser run. This slice changes only the extension/MCP repository.

## Findings

- `waitForNavigation` previously returned a timeout-shaped result for Chrome's connection-error document. `navigate_reload` then discarded the result and always returned the text `Reloaded`, so command acceptance and page load were indistinguishable.
- The trace ring's `dropped` value was cumulative, while `trace_clear` reset the visible entries. A fresh trace dump could therefore be misread as having dropped entries from the current run.
- The reported 1280x800 page viewport after a requested 1440x900 window resize belongs to the `resize_window` contract, which is implemented in `lib/tools-actions.js`. That file is owned by the parent focus/input slice and remains an explicit follow-up; this slice does not claim to fix it.

## Changes

- `waitForNavigation` recognizes Chrome/Edge error documents and returns `failed`, `failureCode`, and `failureReason` without calling the navigation successful.
- `navigate`, history navigation, and `navigate_reload` now return `loaded`, `failed`, `timedOut`, `navigated`, `urlMatched`, measured `waitedMs`, and the failure fields when present. Reload text names the failure instead of saying it succeeded.
- Trace status now exposes `droppedLifetime`, `droppedSinceClear`, and `clearSeq`. The legacy `dropped` field remains the lifetime value for compatibility. `trace clear` keeps its numeric `removed` contract and reports the new counters in its structured result/text.

## Evidence

Focused tests: `35/35` passed.

- `test/unit/wait.test.mjs`: connection-error page is classified as failed navigation.
- `test/unit/navigation-outcome.test.mjs`: reload command acceptance is separated from failed page load.
- `test/unit/trace.test.mjs`: cumulative and since-clear drop counters remain distinct.
- `test/unit/tools-trace.test.mjs`: trace clear reports sequence and counters.

No live Chrome run was performed in this worker slice. Resize behavior remains open pending the owner of `lib/tools-actions.js`.
