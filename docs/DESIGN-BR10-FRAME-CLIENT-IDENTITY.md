# BR10 - captured click identity: frame and client verification

Status: acceptance frozen; verification pending. Base: BR09 e0840fc.

## Scope

Registered click with ref or legacy element_index, preserving the captured entry and snapshot across awaits. Extend BR09 evidence to observed child-frame identity and distinct client stores. No broader D04 closure is implied. A candidate gap is not a confirmed bug before a meaningful RED.

## Acceptance

1. A target child loader/session/attachment change during preparation rejects E_STALE_REF before a press or DOM click, with a reached mutation seam and per-session dispatch ledger. Root loader stability must not hide target-child staleness.
2. An unrelated frame change must not be mistaken for a target loader change; any tab-wide epoch rejection must be reported as the existing conservative rule, not silently relaxed.
3. Refreshing another client snapshot cannot replace the proof captured for an in-flight operation. Separate clients retain their own snapshots; cross-client-only refs must not resolve by borrowing another baseline.
4. Unchanged documents, same-document cases, and fresh valid snapshots have positive effect controls so unconditional rejection cannot pass. No replacement click through healing retries.
5. Registered unit/integration evidence is separate from real browser evidence. A host adapter is not public-MCP relay isolation or an installed extension.

## Verification and boundaries

Root owns all test/live/package execution and Git. Workers have zero Chrome startup budget and parse-only execution. Product edits are authorized only after root reproduces a business failure and assigns exact files. Preserve 97 tools, six permissions, no public argument/error/dependency change, unchanged strict 245760/491520-byte gzip caps (240/480 KiB, user-approved 2026-11-24; supersedes the earlier 204800/409600 figures).

Required: independent scoped review; required component suites and full gate at the integration checkpoint; for browser claims, verified clean packaged input and root-owned scratch resources with allocation and settlement evidence.

Still outside this slice: other action families, human-path continuous identity leases, later multi-click effects, OOPIF renderer swapping unless expressly measured, and the rest of D04. G1b borrow/move and release are independent tasks.

## Child Page subscription amendment (root freeze, 2026-11-12)

The real registered-manager regression at tests830cc458, root dist/br10-root-child-page-red-1794457470738.log/meta.json, is14pass/1businessfail: attached child receives no Page.enable. This establishes a subscription gap, not a measured wrong-target click or proof that it alone caused the prior live failure. Navigation response/event evidence remains incomplete.

Authorize a bounded product correction in lib/cdp.js only after subscription/failure controls are frozen and RED. For each actual attached iframe session whose attachment is accepted, enable Page on that exact session once; do not duplicate or contaminate root Page/DOM domain bookkeeping. One per-attachment Page.enable is an explicit new subscription cost needed for child navigation observations; identity checks stay synchronous with no new per-action CDP or await. No public tool/arg/error/permission/dependency or cap changes.

Child identity cannot be known/proven while the owning session subscription is pending, absent or failed; reuse the existing unknown-identity result/reason. Bootstrap may learn a loader but cannot convert failed/unobserved subscription into proven event observability. Success permits the normal real frame-event/bootstrap identity path, not a fabricated loader. Coordinate-only behavior and unrelated frame/root identity remain unchanged.

Use minimal private per-session state, not a tab-level Page flag. Deduplicate actual session enable, clean it on child detach/frame detach/tab dispose/attachment reset; an old async settlement must not restore or validate a detached/replaced session. Pending promise completion must check ownership/generation or record identity before mutating current state. No permanent retry loop or new global store.

Registered controls must prove exact-session enable, unchanged root positive/no duplicate root, pending and failed subscriptions refuse known identity even after bootstrap, successful subscription permits real child loader-event change with root stable, duplicate attachment is deduped, and detached/replaced late settlement cannot revalidate the old proof. Preserve existing15 registered and39 apparatus controls unless a genuinely incompatible fixture setup is documented; do not weaken business assertions. Root alone runs checks and packaged browser proof. All prior live runs remain NOT_PASS; full D04 stays OPEN.
