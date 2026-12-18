# BR09 — click identity across awaited preparation

Status: scoped PASS, verified 2026-11-12; full D04 remains OPEN.
Base: BR08 3ff1a94. Full D04/NX01b remains open.

## Scope

Registered click with a ref or legacy element_index. Retain the original entry
and captured snapshot, then recheck existing epoch/document/attachment rules after
awaited preparation immediately before the first pointer dispatch. Recheck after
awaited pointer movement before a press. Do not validate an older operation using
a refreshed client baseline. Changed identity rejects E_STALE_REF and never
retries against a replacement target. Preserve same-document and existing legacy
adapter behavior. Coordinate-only clicks and other actions are outside this slice.

No new public tool, argument, permission, error code or dependency. No unrelated
coordinate fix or ref lifecycle redesign. Release of an already pressed button
is cleanup, not evidence of successful action on a replacement document. No
atomicity across browser event delivery or complete D04 closure is claimed.

## Evidence and acceptance

Root ran the new registered-handler suite before product edits: five failures
because a mid-flight changed identity still reported success, one unchanged
positive passed. Cases cover loader-only ref/index, epoch, attachment and
replacement baseline. Injection must be reached; generic exceptions do not count.
Require existing E_STALE_REF plus zero Input after preparation-time mutation.
Retain the positive press/release control and add a movement-time mutation test.

Ownership: lib/tools.js, lib/tools-actions.js, and the new
 test/unit/action-pipeline-identity.test.mjs only. Root owns docs and metadata.
Measure size under unchanged strict 204800/409600-byte caps; baseline
202292/399987 bytes. Independent review, required suites, full gate and owned
packaged evidence precede completion. Workers have zero Chrome budget.

Graph index excludes this worktree; current source reads are the evidence.
