# Browser-only source upgrades - bounded implementation plan

Date: 2026-11-05 (status refreshed 2026-11-06). Status: contracts plus a **closed** verified
checkpoint. BR01-BR07 are DONE, the runtime/source code is committed as C1
`dd659b32d395b0c1a371f038f23dc3bcaf7325cd`, and the release artifact is built and verified. Later
commits are expected for graph artifacts and this documentation, so C1 is the runtime/source commit,
not the final HEAD. See [REPORT-BROWSER-UPGRADES-CHECKPOINT.md](REPORT-BROWSER-UPGRADES-CHECKPOINT.md)
for the per-slice review record, artifact values and the 14-repository capability comparison.

## 1. Scope and authority

The user's latest instruction excludes vercel-labs/agent-desktop and all desktop/OS-control development. This phase improves the existing browser extension only. Browser source reuse is authorized; retain attribution when code is adapted. License discussion is not an approval blocker in this phase.

The new browser instruction supersedes the older memory-only write-scope hold in REPO-FEATURE-BACKLOG. It does not supersede ref/client isolation, policy/confirmation, size budgets, public API checks or browser live evidence. No new permission, dependency, background network request, LLM, desktop helper, automatic action retry or confirmation cache.

The reverse-engineer-anything skill was read. Its route for complete source repositories is ordinary focused source analysis, not artificial binary decompilation or REA setup. The selected upstream functions were read without installing/building/executing those repositories. Static evidence below does not establish upstream runtime performance or full feature parity.

Implementation order: complete the coordinator's dedicated measured size-budget chore before feature work; B1/B7/B8 snapshot slice; B2 honest extraction scope; B5 timeout effect reporting; B3 opt-in fit extraction after its bounded traversal is reviewed. Each slice can be delivered independently. B4 resource interception, B6 approval cache, B9 tab moving, B10 persistence/cache policy and full vision are outside this implementation batch.

## 2. Source ledger and adaptation

| Slice | Pinned source and actual behavior read | Local adaptation |
|---|---|---|
| B1 | [agent-browser snapshot.rs](https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/cli/src/native/snapshot.rs#L288), RoleNameTracker.track/get_duplicates and take_snapshot caller L476-526 | Count visible role/name ambiguity with tuple JSON, frame scope and existing stable refs. Upstream colon concatenation is not copied. |
| B7 | [BrowserSkill observation_view.rs](https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/crates/bsk-cli/src/cli/observation_view.rs#L51), attach(), digest() and dispatch(); [observation.rs](https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/crates/bsk-protocol/src/tools/observation.rs#L73), ObserveParams/ObserveResult | Exact unchanged predecessor only; no action rebase or cross-client reuse. Extension does not copy file-based observation loading. |
| B8 | [agent-browser diff.rs](https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/cli/src/native/diff.rs#L103), diff_snapshots() with identical fast path, Myers via similar, plus diff_text/diff_unified wrappers | Reuse existing stable-ref ops; bounded small presentation, no Rust dependency or general Myers port. |
| B2 | [Agent-Reach public_web.py](https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/agent_reach/runtime/public_web.py#L48), attempt() and _readable(); [result.py](https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/agent_reach/runtime/result.py#L116), envelope() | Report extractor scope and observed clipping. Its public-route access claim does not apply to an arbitrary already-open user tab and is not copied. |
| B3 | [crawl4ai content_filter_strategy.py](https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/crawl4ai/content_filter_strategy.py#L542), PruningContentFilter init, filter_content(), _prune_tree(), _compute_composite_score() and _compute_class_id_weight() through L819 | Reimplement a smaller bounded DOM heuristic. No BeautifulSoup/lxml/rank_bm25/LLM dependency. Current upstream labels this BeautifulSoup class deprecated; its performance claims were not verified. |
| B5 | Agent-Reach classify()/DEFAULT_HINTS(result.py L33-81) explain timeout without blind loops; BrowserSkill observation attach requires exact previous context | Central capability-based effect-state reporting is a local safety design, not a claim that these functions implement identical timeout semantics. |

Local read-only clone roots: D:/repo/vercel-labs__agent-browser, D:/repo/Tencent__BrowserSkill, D:/repo/Panniantong__Agent-Reach and D:/repo/unclecode__crawl4ai. HEADs above were obtained with git rev-parse HEAD during this task. No new upstream acquisition was needed.

Internal source evidence: lib/snapshot.js buildEntries/buildDelta/renderSnapshot; lib/ax.js captureSnapshot; lib/refs.js SnapshotStore.set/get; lib/tools/inspect.js registerSnapshot/registerReadText; lib/dispatch.js registerDispatcher; lib/capabilities.js capabilityFor; lib/retry.js withRetry. Graphify targeted query preceded source reads. CBM search/trace/snippet found captureSnapshot callers and renderSnapshot/readAxTreeCached/buildEntriesCached/boxesFor callees. Tier 2 coverage generation 2026-11-05T12:31:15Z reports metadata_match on all seven runtime paths. The new worktree is not the indexed root, so actual worktree source is the final authority; this is best-effort evidence, not completeness proof. REPO-FEATURE-BACKLOG is missing in that index and was read directly.

## 3. B1 - duplicate labels without changing selectors

Add advisory duplicates metadata to snapshot output and [dup=n/N] to applicable full-render lines. Existing ref, order, role/name values and nth-independent action resolution remain unchanged.

Grouping is within the selected filtered observation, separately per frame. The key is JSON.stringify([frame ?? null, role, name]); never delimiter concatenation. Name means the display name actually present in entries, including existing clipping, so two distinct long names with identical displayed prefixes may be conservatively marked ambiguous. No claim of DOM-wide identity is made.

data.duplicates is a bounded array of {frame, role, name, refs, count}: at most40groups/200refs. nth in text is1-based document order within the selected-observation group. Metadata includes only returned-page groups; duplicatesTruncated reports omission. No hidden full-page payload. Keep grouping/numbering stable across pagination; scope is selected_observation, not wholeDOM. Frame null is the main frame. Empty labels are allowed if the role is action-bearing. Non-interactive text need not receive action ambiguity markers.

Acceptance: two same-name buttons => 1/2 and 2/2; one button => no marker; same name in two frames => no cross-frame duplicate; different delimiter-containing tuples => separate; filters/depth/pagination have declared scope; e<backendNodeId> and per-client refs unchanged. A marker must not silently grant an action target uniqueness.

Rollback: remove advisory fields/markers; no stored browser state or data migration.

## 4. B7 - exact unchanged predecessor

Only snapshot diff:true can reuse the immediately preceding observation for the same clientId, tabId, URL and known navigation epoch. A capture still observes the current AX state through the existing cache invalidation path; reuse is not an excuse to skip all change detection.

Normalize and retain observation options: interactiveOnly, depth, includeText, frames, maxFrames and includeBoxes. Presentation identity additionally includes maxNodes/offset/ref_id/maxChars if those can affect the returned reuse claim. A safe implementation may refuse reuse for boxes/ref filtering instead of comparing them incompletely.

Compare exact stable projections including ref, frame, role, name, value, flags, depth and path. Frame identities, URLs, selection and errors must also match. Avoid hash-only equality: compare canonical strings directly, or hash then exact compare. Missing predecessor, frame capture error, unknown/changed epoch, option difference or any delta means reuse is false and normal rendering applies.

data.reused = {used:false} or {used:true, reason:"exact_unchanged_predecessor", sourceGeneration:number}. reason only describes this observation pair. No execution approval, action rebase or durable cache validity is implied. Generation may still advance for the new observation; sourceGeneration identifies the actual prior record. Backend refs/ref count do not grow on unchanged node sets.

Acceptance: identical predecessor => reused true and short unchanged diff; different client/tab/epoch/options/title/frame metadata/entry field => false; worker restart => no predecessor => false. Existing stored refs remain action-valid only under existing epoch/actionability checks.

Rollback: remove metadata/short-path; existing capture behavior remains.

## 5. B8 - bounded diff presentation

The coordinator selects a small additive data.unifiedDiff field when diff:true and the existing renderer has selected diff mode. It is a convenience presentation of the current paginated diff ops, not a second full snapshot, not an independent line-matching algorithm.

Hard caps: <= 80 represented ops and <= 2048 UTF-16 code units. Existing primary text remains the current diff. Use before/after headers plus -/+ lines; a changed op becomes one old removal and one new addition. Do not include full merkle.text or full snapshots again. Do not expose a second new full ops array merely to produce this field.

data.unifiedDiffTruncated explicitly reports cap omission; overflow returns unifiedDiff:null instead of a misleading partial operation. No comparable predecessor also returns null, with changed:null; a comparable unchanged predecessor has changed:false. Empty unchanged diff => unifiedDiff:"", unifiedDiffTruncated:false. If cap omits anything, the existing nextOffset/primary diff remains the navigation path. A bounded convenience duplicate of <=2048 chars is the explicit tradeoff accepted here; there is no general payload duplication license.

Acceptance: one added node => one + line; removal => one - line; modification => paired lines; unchanged => empty; 81 ops/oversized line => cap marker and no uncapped duplicate; pagination reflects current page only.

Rollback: remove the two advisory fields without changing the existing diff.

## 6. B2 - honest extraction scope and clipping

All successful text extraction branches return contentScope and scanExhaustive. Suggested contentScope vocabulary: page_text, article, markdown, table, links, forms, structured, extract; element-info branch uses element_info. Mode aliases map to their actual extractor scope. Fit adds fit only when implemented.

scanExhaustive:true means the selected extractor completed its declared scope with no known omission from its own limits. It does not mean all page content is visible or complete. Closed shadow DOM, unattached frames, virtual lists, lazy content, OCR text and content behind interactions remain unknown. Never add public/authenticated claims.

Set false on every known clipping event, including:
- top-level maxItems and outer maxChars/max_chars;
- table count, headers/cells/captions, 50-row cap;
- form count and 40-field cap;
- structured headings/tables/forms/links and markdownPreview limits;
- markdown per-block/pre/link text limits and embedded table row/count limits;
- extract item/field text/HTML/attribute clipping;
- bounded fit traversal and candidate/text limits if enabled.

Check actual over-limit existence; exactly N items under a cap N is not truncated merely because equality holds. Clipping detection must compare normalized original length before slice. Flag nested omissions even if the final text is short.

Add no duplicated text payload. Existing output text and legacy truncated retain current behavior; scanExhaustive is additive and stricter. If a branch cannot prove all its internal cap decisions, conservatively false is preferable to true. Sanitization may alter output for safety; do not interpret absence of a prompt-injection phrase as scope completeness.

Acceptance includes 0/1/2 tables at maxItems1; exactly50/51rows; exactly40/41formfields; long cell/attribute; structured 4000-preview; markdown nested table clipping; selector/frame/includeShadow branches; alias/max_chars; outer truncation. Assert contentScope and scanExhaustive independently of counts/text. Zero tables means no tables within this extractor's scope, not a page-wide absence assertion.

Rollback: remove additive fields/tracking; preserve extraction text/ref behavior.

## 7. B5 - report ambiguous timeout effects

On E_TIMEOUT/E_CDP_TIMEOUT at the central dispatcher error path, add details.effectState without replacing existing details. Derive it from capabilityFor(tool) and resolved action/subaction metadata. Use "none" only for an explicitly readOnly capability; writes, unknown capabilities and open-world calls use "unknown". A read-labelled open-world action is still conservative unknown.

This is observed certainty about the failed operation, not a claim that all page state is unchanged. User pages can mutate autonomously. Authorization errors before invocation are not fabricated timeout effects.

No automatic retry is added. Existing action retry policy must remain unchanged; tests must show that a click/evaluate timeout makes at most the attempts already permitted by that tool and does not gain retries from this feature. Error hint for unknown effect directs the agent to inspect current state before considering any retry. Do not echo raw arguments, selectors or page content into a new hint.

Acceptance: snapshot timeout => none; click/evaluate => unknown; grouped network list => none, block => unknown; nested destructive action => unknown; unknown capability => unknown; original error code/details preserved. Add a real integration assertion through tool.call, not only a standalone helper test.

Rollback: remove advisory error field; no policy or action behavior changes.

## 8. B3 - opt-in bounded fit text

New read_text mode:"fit" is optional. Existing mode defaults and extraction modes are unchanged. It is a deterministic content-pruning heuristic, not article completeness, semantic truth, BM25, summary or quality guarantee.

Hard limits proposed for review: 5000 visited DOM nodes, 500 candidate blocks, 200000 examined UTF-16 characters, plus existing outer maxChars. Traverse selected root in document order; exclude nav/footer/aside/script/style/noscript and hidden subtrees. Do not mutate DOM. A bounded walker should avoid first materializing an unbounded querySelectorAll result or repeatedly scanning whole descendant text per candidate.

Candidates are nonoverlapping text-owning blocks from p/pre/blockquote/li/td/th/h1..h6, with a simple fallback for text not inside one of those blocks. Text units are emitted once; no parent/child repeated paragraphs. Aggregate lengths and link-owned text during the bounded traversal. No language-specific word splitting is required.

Pinned fixture heuristic: 0.4*textDensity +0.4*(1-linkDensity)+0.2*tagWeight, normalized score threshold0.45, linkDensity >0.5 rejected; blocks under20 normalized chars rejected except headings. Semantic ARTICLE/MAIN ancestry may increase weight. Keep accepted blocks in source order, never score-sort. textDensity=min(1,normalizedTextLength/(examinedBlockChars+12*elementCount)); tagWeight is1 forparagraph/pre/headings,0.9blockquote,0.7listitems,0.6fallback, with0.15 semantic ARTICLE/MAIN bonus capped at1. These coefficients describe a local heuristic, not proven general quality.

Return primary text only, not an additional fitText copy. Add contentScope:"fit", threshold:0.45, removedBlocks and scanExhaustive. removedBlocks counts evaluated candidate blocks rejected by pruning, not unseen DOM nodes; excluded structural subtrees may be a separate excludedBlocks counter if useful. Hitting any traversal/candidate/text/output bound makes scanExhaustive:false. Exactly at a bound requires checking whether any next unit exists. Outer truncated remains the existing output flag.

Acceptance: owned fixture with article plus20link navigation blocks keeps >=90% article sentences and no navigation text; pure article fixture has removedBlocks0; nested blocks not duplicated; empty/hidden-only root yields empty evidence without completeness claim; adversarial deep/wide DOM terminates at declared bounds with scanExhaustivefalse; no network/LLM/DOM mutation; Vietnamese and surrogate text remain valid; live scratch page confirms browser execution. The >=90% threshold applies only to that fixture, not arbitrary sites.

This is the largest slice and can remain planned if bounded traversal or live verification is incomplete. Do not label it shipped based on unit mocks alone.

## 9. Gates, sequencing and evidence

Before adding feature bytes, complete and separately review the coordinator's measured size-budget chore: legacy186KiB/total370KiB gzip, an8KiB increase each, with raw per-file limits unchanged at **64KiB per `.js`** and the pre-existing **245KiB per `.mjs`** (`MJS_RAW_FILE_BUDGET_KB`). Those raw limits are per extension, not one blanket 64KiB rule over every `lib/` file. That chore is now committed as `1fe2402` and must not be raised again in this batch. Measure baseline and final gzip, retain headroom evidence, and revert the budget chore if unused. Do not delete green tests, change public API guard snapshots blindly or weaken confirmation/policy. Coordinator reproduced the pre-feature baseline: core1018 and13/13gate, API110modules861exports/no drift; gzip177.4KBlegacy and361.9KBtotal under the then-current178/362 limits. Original backlog's43B/583B exact headroom is a warning, not available capacity for six features.

Current exact accounting on the candidate is level-9 gzip over the concatenated, path-sorted file set (not a sum of per-file gzip): legacy `lib/**/*.js` (56 files) **189512/190464 B** and total `lib/**/*.js|mjs` (111 files) **378378/378880 B**, i.e. **952 B** and **502 B** headroom (185.1/186 KiB and 369.5/370 KiB). Any further byte must be measured and documented; a feature that exceeds 186/370 needs its own approved cap change.

For each slice: add a genuine failing behavior test; run focused suite; implement minimally; rerun focused suite and core gate; independently inspect diff; run scratch browser evidence for browser-touching behavior. Any changed public parameter/schema must be intentionally reflected in the protocol/MCP contract and API guard. BR06 added the `perf_trace` handler, taking the internal browser surface from 96 to **97** handlers routed through five grouped MCP tools; that count is intentional and must stay in sync with the protocol, MCP schema and docs. New mode values such as `read_text {mode:"fit"}` are additive but still visible to schema validation.

Required final evidence: actual test counts, public API result, gate13/13, byte/gzip sizes, live extension version and owned scratch checks, no unexpected permission/dependency changes, graphify update after code, source attribution, branch/worktree and candidate diff. Snapshot capture internals and read_text share no author ownership unless coordinator explicitly assigns it.

Rollback is slice-level revert of feature commits on the candidate branch after review, not destructive reset or stash manipulation. All fields/modes are additive; no storage migration or user-tab rearrangement is required. Removing fit restores ordinary text extraction; removing reuse only increases ordinary rendering work.

## 10. Status boundary

This document defines suitable browser work and its acceptance. Sections 1-11 describe contracts and
slice-level implementation history; section 13 records the final verified, packaged and committed
state, and section 13.1 the remaining graph/docs commits. The plan is not itself a release signoff.
Source audit is focused and partial, and the source matrix is not a full parity table.
Desktop/OS automation is excluded by the user, regardless of what those repositories support.
Existing browser features can remain useful without copying every upstream architecture.


## 11. BR03 implementation history

BR03 implements B2/B3 in lib/tools/inspect.js and passes snapshot advisory fields from BR02. New test/unit/browser-read-text.test.mjs executes actual generated Runtime.evaluate expressions in a minimal DOM via node:vm and uses production truncate/num/bool utilities. Business RED was8/8 on missing metadata/modefit after fixing two fixture-only preparation errors (PowerShell encoding, missing document.querySelectorAll); source implementation made8/8 green. Self-review then added a real Unicode outer-truncation RED (8pass/1fail) and a fit-only code-point-safe truncation correction;9/9 nowgreen. Existing modes still use the untouched production truncation helper. Existing extraction/snapshot/parity selection passed83/83. Project gate13/13 passed at2026-11-05T15:06:03.123Z with1040tests before the final Unicode boundary correction; final rerun and actual scratch browser evidence remain coordinator-owned. No schema enum change was needed: MCP mode is already z.string(); no new public export/tool. No commit/push by this worker.

## 12. Snapshot metadata sanitizer correction

The new unifiedDiff and duplicates role/name fields pass through the existing sanitizePromptInjectionText boundary; refs and identity metadata are preserved. The promptInjectionSanitizedCount field retains its pre-existing meaning: primary snapshot text only. It does not sum duplicate presentations of the same label. The unified diff is remeasured after sanitization as JSON.stringify(diff).length, including quotes/escapes, and is omitted with unifiedDiffTruncated:true above2048chars. Renderer-side caps remain in force. Production sanitizer behavior is unchanged. Actual-sanitizer tests reproduced two business failures before the correction (11tests/9pass/2fail), then21/21 snapshot+read-text tests passed. Final gate/live evidence is coordinator-owned.

## 13. Final verified checkpoint (2026-11-06)

This section records the final evidence. Source and code are complete, independently reviewed,
packaged and committed; BR01-BR07 are DONE.

- **BR02**: duplicate guidance, exact-predecessor reuse and bounded `unifiedDiff` **PASS / DONE**.
  Frame scope, JSON-tuple grouping, 40-group/200-ref caps, conservative no-reuse for boxes/unknown
  epoch/frame errors, and the 80-op/2048-char diff cap are implemented. Structural changes the
  legacy delta cannot represent return `null` with truthful `changed:true`.
- **BR03**: `contentScope`/`scanExhaustive` and opt-in `mode:"fit"` **PASS / DONE**. Fit is a bounded
  deterministic heuristic (5000 nodes / 500 candidates / 200000 UTF-16 units plus caller cap),
  not a summary or completeness guarantee. Advisory snapshot/diff fields pass the production
  injection sanitizer; the live invisible-character check passes.
- **BR04**: `details.effectState` on `E_TIMEOUT`/`E_CDP_TIMEOUT` **PASS / DONE, no added retries**.
  Only explicitly read-only capabilities report `"none"`; writes/unknown/open-world stay `"unknown"`.
  The live evaluate timeout observed exactly one page effect.
- **BR06**: trace lifecycle **PASS / DONE (independent review, unchanged)**.
  `lib/perf-trace.js` SHA-256
  `5e5bf720e20456c101244a2665d32792209a7658cb8914f506ff0a54199cac1f` (11869 B) and
  `lib/cdp.js` SHA-256
  `166dd84ba0f3a451065d697fc679ec4045b5e729d4d0562a00274a49c4699dcd`. Its own earlier
  independent PASS with **34** focused tests stands on its own and was never downgraded. Storage
  deadline, bounded late compensation, fail-closed handling for a completion timeout before a handle
  arrives or a transport detach, and `E_TRACE_CLEANUP` when a known handle's close cannot be
  confirmed are all in place. No close success is claimed for a handle the extension never received,
  and the extension still cannot cancel a stream whose handle was already lost.
- **BR07**: strict routing and bounded Insights **PASS / DONE (independent review, delta)**.
  LF-normalized source hashes:
  `mcp/src/bridge.js` SHA-256
  `790958fc0959fc46d8344cab2a67b450a50ce8f058e347c908f8abd9e44e863a` (37366 B, unchanged),
  `mcp/test/bridge-target-pin.test.mjs` SHA-256
  `d58399b62fb8ac66fdd39daf46f33f37bf5c72ef7c391f44b8f775d88ddb8fdf` (21562 B),
  `mcp/src/index.js` SHA-256
  `96ed358f8930ccdefd4ce8c37b1156048c439fca2877111bf4415a4d4a14f723` (95797 B),
  `mcp/src/perf-insights-controller.js` SHA-256
  `518855d4e18d58504fdaa32d9408ec8606b2b943fc568a0b54672c1b6ea38f18` (9962 B). Pure analyzer
  `mcp/perf-insights.mjs` unchanged at 22332 B, SHA-256
  `67fbb08c12484ae897745673c9295bdb75708767e3d380838cd50f0237f77ba4`. `stampExactIdentity`
  rejects the 7 malformed cases at all 3 strict success arms and stamps a valid reply with missing
  data; root's independent 7-case probe returned `E_TARGET_UNAVAILABLE` every time. Source tests
  enforce case-sensitive ID matching, zero probe on a foreign-label disconnect, single-attempt
  audit, relay identity, and legacy-timeout no-downgrade. The malformed-reply gap is **closed**.
  The two latest non-shipped tests seed their fixture token from `randomBytes(24)` instead of a
  literal; no assertion, count or runtime behavior changed.
- **CRLF -> LF normalization**: `lib/tools/inspect.js`, `mcp/src/index.js` and
  `mcp/src/perf-insights-controller.js` were renormalized with **no logic change**. Root proved the
  previous ZIP's normalized bytes equal the new bytes and that all **133** entries match Git index
  blobs, so the reviewer's functional PASS is retained and only these three hashes moved.
- **Gate**: final root run at **2026-11-06T06:27:24.811Z** -> **13/13 PASS**, **1121** passed,
  **97** tools, six MV3 permissions, size legacy **189512/190464 B** (952 B headroom, 185.1/186 KiB)
  and total **378378/378880 B** (502 B headroom, 369.5/370 KiB).
  Graph AST: **3952** nodes / **10517** edges / **146** communities, built at commit
  `dd659b32d395b0c1a371f038f23dc3bcaf7325cd` (C1).
- **Live smoke**: final post-fix run on real bridge -> owned headless Chromium (`2.42.0`, port
  9335) **9/9 PASS**; trace 1030 events / **308621** bytes / `complete:true`, SHA-256
  `1f4625a526d416aaac539238af215c1d4fb46d82fd0389194c00a82ca9dd40e0`. Insights returned **620**
  serialized chars with the target matched and CSS `unavailable`/`null`, but resources
  **unavailable**: the live 18760 bridge is legacy and silently ignores the strict RPC, so the
  controller hit its bounded deadline and degraded honestly without changing target. Live strict
  new-server resource collection is therefore **not observed**. Owned-profile fixture smoke, not
  production certification.
- **Suites**: core **1121/1121 pass** (11639 ms); focused strict + bridge-security + Insights +
  stdio **57/57 pass** (latest fresh rerun, 4923.6 ms); memory **434/434 pass, 0 skip** (9458 ms).
  Runtime registry **97** callable handlers; public API **111 modules / 863 exports, no drift**.
- **BR05 packaging**: `npm run package` / `release:verify` PASS, unsigned,
  `opencode-browser-control-v2.42.0.zip`, **603973 B**, SHA-256
  `e3f7f13dab5ebd3859643f255937982a00c1eda811e838202515f3e7de57c692`, **133** files, **97** tools,
  **1121** tests, **6** permissions, **0** CRLF text entries. Shipped `docs/PERF-TRACE.md` is
  **9991 B**, SHA-256 `1fbd280e953ca86333a7d9f9c01e78152ae47dd49cdc0b3c7d841e057bf90ef6`.

### 13.1 Release state

BR01-BR07 are **DONE** on gate closure, and the closure is packaged and committed. Their earlier task
notes retain the pre-LF checkpoint context. Remaining work is only later commits for graph artifacts
and this documentation; no further source or ZIP change is planned.

The ZIP hash and commit self-reference are recorded only in the unshipped
REPORT-BROWSER-UPGRADES-CHECKPOINT.md and never in a shipped file.
