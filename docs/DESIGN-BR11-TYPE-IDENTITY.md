# BR11 - captured type identity across awaits

Status: bounded acceptance frozen; baseline reproduction pending. Base: 5286eea.

## Contract

Registered type with ref or element_index retains its original entry and snapshot. A refreshed store baseline never validates an older in-flight operation. Reuse the existing synchronous epoch/document/attachment recheck and private midflight marker; do not alter shared retry policy.

Before focus and before each subsequent text-changing primitive after an await, validate the captured proof. A DOM helper that awaits node resolution must validate immediately before its dispatched effect using the existing beforeCall seam where available. A changed observed identity yields exact E_STALE_REF and cannot trigger healing into a replacement target.

Pre-effect failure: no focus or text-changing dispatch after the mutation seam. If the mutation happens after a legitimate focus, that focus remains recorded; no subsequent text write may occur. Mid-effect failure may leave already-issued text, but cannot claim full success or continue new writes. Key-up for an already-issued key-down is cleanup and may complete; a test must not forbid that cleanup. Preserve existing effect metadata, no new public error contract.

Positive controls must prove unchanged ref/index typing and current selector behavior still perform effects. Mutation seams must fire and ledgers must observe actual dispatch, not a bypassed mock. Tests cover plain insert, clear followed by insert, DOM helper resolution, and multi-step typing as supported by current source. Never weaken a failed seam to match the implementation.

## Boundaries

press_key has no captured ref and is not a missing D04 ref fence. Separate ime/checkbox/select/form/upload/drag actions, continuous renderer-event atomicity, and later multi-click effects are outside this type slice. Selector/healed targets with no captured snapshot retain existing behavior; this slice does not invent a selector identity lease.

No new tool, argument, permission, error code, dependency, CDP call or await for identity checks. Keep strict legacy/total gzip below 245760/491520 bytes (240/480 KiB, user-approved 2026-11-24; supersedes the earlier 204800/409600 figures). Independent review, required component suites, full gate and root-owned packaged browser evidence precede done. Workers have zero test/harness/live/Chrome/package/npm budget; parse-only execution and assigned-file edits only.

## Packaged browser acceptance (root freeze, 2026-11-12)

Expected result on the reviewed candidate is all GREEN; earlier business REDs remain recorded unit evidence. Scope: shipped core via host adapter, one real Chrome main-frame tab/client, not installed extension, bridge, MCP, relay or full D04.

Strict seven IDs, no missing/extra/duplicates: unchanged-plain-insert; inspect-nav-denied; snippet-post-first-down; paste-helper-second-inspect-focus; paste-postwrite-submit-no-enter; contenteditable-postwrite-submit-no-enter; fresh-snapshot-recovery.

Use real Page/DOM/Runtime/Input, AX and geometry with exact packaged source/ZIP/probe pins and a separately recorded adapter hash. No mutation of document identity maps. Each negative requires a reached real CDP seam and a genuinely changed loader. Inspect denial allows no new focus/Input/text after change; helper inspect case must prove occurrence2 and preserve earlier legitimate focus. Snippet permits matching key-up cleanup for keys already pressed, forbids new key-downs and inserts. Both postwrite submit cases preserve proof of the old-document text write BEFORE navigation, then forbid Enter/new writes in the NEW document. Do not assert that old-document text survives navigation: record its raw value before the seam, verify the new document remains at its fresh baseline afterward, and keep per-document endpoint counters separate.

Every unchanged/recovery positive must actually type and verify exact DOM value over the independent raw probe socket plus page/endpoint observation. Use fresh snapshots and fresh nonce navigation for each case; no cascading case dependency or stale-ref reuse. Fail-closed evaluator requires all seven cases and cleanup evidence, never absence-only positives. Record fixture entry/failure stages independently of product error swallowing.

Lifecycle must reuse the hardened BR10 guarantees: durable per-path allocation receipts gate subsequent allocation/effects; own unzip/Chrome PID evidence at allocation, immediate error listeners, bounded waits, exact-child settlement, Browser.close truthfully dispatched, no PASS on forced termination, no deletion without proven ownership/containment/settlement, final persistence failure denies PASS. Probe imports are inert. Root alone may run tests/refusals/package/live; workers have zero execution/live budget. Initial root live allocation at most one startup after source/probe review and all gates; no automatic retries.

### Verdict vs deliverable: final persistence and final receipt are distinct (root freeze, 2026-11-24)

This amendment exists because the two failure modes were previously conflated into one sentence,
which let a later review escalate an in-chat statement into a blocking requirement the frozen
design never contained. They are now separated by name.

Two independent signals, two independent meanings:

| Signal | What it measures | Failure means | Effect on emitted status |
|---|---|---|---|
| **final persistence** (`receipts.finalPersisted`) | the durable evidence artifact was written | the run has no auditable record | **denies PASS**: status becomes `NOT_PASS` with reason `final-persist-failed` |
| **final receipt** (`receipts` ledger phase) | the lifecycle ledger phase was recorded | the run's measurement is intact but its bookkeeping is incomplete | **keeps the product verdict** as measured, but sets `deliverable:false` and forces exit code 1 |

Rules:

1. A failed **final persistence write** can never emit `PASS_SCOPED`. This is unchanged and remains
   the stricter of the two. Implemented as the two-phase write already reviewed at `b6fa8292`.
2. A failed **final receipt** must not rewrite the measured product verdict. The status reflects what
   the seven cases actually did. Reporting `NOT_PASS` because a ledger phase failed would state
   something false about the product.
3. A failed **final receipt** must still be unable to escape as a clean deliverable: the run returns
   `deliverable:false`, and the process exit code is 1. A green CI run therefore cannot be produced
   from a run whose ledger is incomplete.
4. `deliverable` is a separate field from `status`. Neither may be derived from the other, and no
   caller may treat `status === "PASS_SCOPED"` alone as permission to integrate, package or release.
5. Both signals are already surfaced to the caller (`persisted`, `receipt`); `deliverable` composes
   them rather than replacing either.

Consequence for future review: the frozen assertion "a receipt failure is separate from the product
verdict" stays correct and is **not** to be rewritten. Any claim that a receipt failure must force
`NOT_PASS` is a scope change to this document, and must be proposed here first, not asserted as an
existing requirement.

Approved QA files: test/live/type-identity.mjs and test/unit/type-identity-probe.test.mjs. No cross-worktree dependency or generic helper outside those files. Add meaningful injected failure controls at actual lifecycle/evaluator seams. All seven live cases start unexecuted; no browser acceptance until raw evidence exists.

### Acceptance amendment: snippet old-document value (root freeze, 2026-11-24)

This records an acceptance change that was applied to the `snippet-post-first-down` case but was
previously described only in review prose and never written into this document. It is called out
explicitly here because a silently loosened assertion is indistinguishable from a defect.

**Was asserted:** `oldValue === ""` — the pre-navigation document received **no** committed text.

**Is asserted:** exactly one prior press exists, it is printable, it matches the first trigger
character, and the committed old value equals that text.

**Why the change is required by this document, not a relaxation of it.** Two clauses already frozen
in this design, both present in the committed revision, make the old assertion stricter than the
contract:

1. Section "Contract": *"Mid-effect failure may leave already-issued text, but cannot claim full
   success or continue new writes."* The old assertion forbids exactly the text this clause permits.
2. Section "Packaged browser acceptance": *"Do not assert that old-document text survives
   navigation: record its raw value before the seam, verify the new document remains at its fresh
   baseline afterward."* The old assertion tested the complement — that nothing was committed —
   which the document never required.

The new assertions test what the contract actually specifies: the permitted residue is bounded to
the single legitimately-issued trigger character, and the new document is at its fresh baseline.
Unchanged and still required: exact `E_STALE_REF`, zero new key-downs after the seam, zero inserts
after the seam, cleanup key-ups must match an earlier press, `valuePosts === 0` on the new document,
and the new field empty.

**What must not be inferred from this amendment.** It does not authorise tolerating arbitrary
leftover text, a prefix of the target string, or any generic key concession. It does not cover any
other case. The two postwrite submit cases keep their own proof of the old-document write before
navigation and are unchanged.

**Provenance.** The narrower predicates were introduced by the QA round that added
`validateFirstTriggerKeyCase` and are pinned by ten offline controls in
`test/unit/type-identity-probe.test.mjs`. The live case still has not executed on the current
source; this amendment changes the acceptance text, not the evidence status.
