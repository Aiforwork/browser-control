# Project status

## Remaining-source integration checkpoint — 2026-12-04

PR #114 is merged at `35dadb6b95fdfad4535df021dfd9a44f03dba6ca`. The follow-up
integration selectively restores the approved MCP-primary popup, safe draw
style setup, corrected-token/explicit bridge reconnect, truthful battery host
claims and four missing skill documents. Old memory/observation/native-select
worktree copies were compared and superseded versions retained on main. See
[the source inventory and verification scope](REMAINING-INTEGRATION-20261204.md).

Current local full-suite evidence: **2089 core**, **421 MCP**, **434 memory**,
zero failed/skipped/cancelled tests. Compatible MCP/memory lock updates remove
the known cross-spawn and WebSocket audit findings. **13/13 gates**, package and
release verification passed. Independent integration and final draw reviews
passed 148 and 66 focused tests respectively. Actual isolated popup screening
passed six checks; native-select/form/iframe screening passed 29/29. The linked
inventory records reviewed file identities and evidence. Final pushed-head CI
and SHA-locked merge remain required before GitHub main is updated.
This is source integration; physical-input/real-MFA/production-rollout acceptance
limits from PR #114 remain explicit.

## Source integration checkpoint — 2026-12-04, PR #114

The owner approved a limited source merge of the background-control candidate after independently executable checks, deferring tests that require physical user input, a real test account/MFA, or a signed-store/production-profile rollout. This supersedes older Draft-only statements for this PR, while the broader release acceptance remains incomplete. See [the exact source-merge scope](PLAN-BACKGROUND-CONTROL-20261201.md) and [dated evidence](BACKGROUND-CONTROL-EVIDENCE-20261201.md).

Runtime fixes through `cef0f5b424d08a458ba0018f5286c4cd359fec00` include the production file-permission return contract, immediate MCP chat Stop, and unknown/partial upload notification errors. Current validation: **2,071 core**, **399 MCP**, **434 memory**, **13/13 gate**; no failed, skipped or cancelled tests. Focused independent re-review found no confirmed remaining blocker in the reviewed fixes. Final PR-head CI and SHA-locked merge are still required at this checkpoint. The candidate remains unsigned, unpublished, and uninstalled in the user's primary profile; background trusted input remains blocked. The sections below are earlier dated milestones.

> Latest verified checkpoint: **Wave 1–3 + Live Chrome QA sync, 2026-11-26**, `org/main` at `90d1b4b` (PR #110 merged). Full D04 remains OPEN as a broad product claim; 31 of 36 ref-bearing consumers carry a mid-flight identity fence, `fill_form` Layer 1/2/3 is individually measured, and the 5 exclusions carry enforcing guard tests.

This is the canonical navigation and evidence page. Page updated 2026-11-26 (Asia/Bangkok). Earlier
sections below keep their own run clock and are retained as dated history, not restated as current.

## Status refresh, 2026-11-26

PRs `#85`–`#110` have landed on `org/main` (`90d1b4b`). Summary of the Browser Next & Wave 1–3 milestones:

| PR | Merge commit | Scope |
|---|---|---|
| #85 | `c0383a8` | Browser Next BR10-BR18 plus 13 measured defect fixes |
| #86 | `1b7f5ed` | All 16 NX04 OPEN rows closed, BR18-A..E fences, `click.dragTo` |
| #87 | `2974170` | `scroll{until:{ref}}` store-backed, `set_value`/checkbox, `select_range`, `slider`, `scroll_into_view` |
| #88 | `bd6f9a8` | EXCLUDED D04 rows enforced by test, BR18-E live case 3, one refuted hypothesis |
| #89 | `07f749c` | Status pages refreshed against `bd6f9a8` |
| #93/#95/#97 | `1afa5e1`/`292d359`/`34d2a23` | BR15 Wave 1 state machine, harness events, BR15 Wave 2 (`tabs_lease` borrow actions) + B6 session approval memory |
| #104/#105 | `a322fe1`/`86dbced` | MCP `chrome_tab` borrow schema & discovery (gated behind `unlock_capabilities`) |
| #108 | `e1370b6` | Wave 1: `media`/`permission` parity, `scroll` ref/identity fences, `file://` guard, `fill_form` Layer 1 isolated proof |
| #109 | `2014bb0` | Wave 2: B6 Layer 1 payment gating (`DEFAULT_NEVER_REMEMBER`, expanded `DEFAULT_REQUIRE_CONFIRM`) + popup approval-memory UI |
| #110 | `90d1b4b` | Wave 3: BR15 real `chrome.tabs.move`, neighbor-anchored restore, vanished-window fallback, popup `borrow_mint` UI, runtime borrow dispatch fencing |

Measured at `90d1b4b` (PR #110) and verified in off-screen live Chrome (`Chrome/158.0.8127.38`) on the Wave 4 QA pass:

```
extension tests   1791   (1653 at bd6f9a8; 1570 at c0383a8)
mcp tests         375
gate              13/13
lib/*.js gzip     215.3KB / 240KB
total lib gzip    409.2KB / 480KB
tools             98, permissions 6
```

**D04 state:** 31 of 36 ref-bearing consumers carry a mid-flight identity fence, and `fill_form` Layer 1 (`recheck(...)` before `H()`), Layer 2 (`beforeCall` inside `setFieldValue`), and Layer 3 (`E_STALE_REF` rethrow) are separately measured by `test/unit/d04-fill-form-layer-measurement.test.mjs`. The 5 exclusions (`assert`, `read_text`, `highlight`, `media`, `scroll`) are read-only or viewport-scoped and each has a guard test that fails the moment it gains a write primitive. Full D04 stays OPEN as a broad claim.

**BR15 & B6 state:** **Implemented (ADR + Waves 1–3 + Live Chrome QA PASS).** `lib/leases.js` (v2 schema) implements `mintBorrowGrant`, `borrow` (real `chrome.tabs.move` + active/pinned/incognito/grouped/non-normal guards), `returnBorrow` (neighbor-anchored restore + `window_gone` fallback), `borrowState`, `markBorrowMoved`, `assertOwnerMayDispatch`, and `onTabMoved`/`onWindowRemoved`. `background.js`, `popup.html`/`popup.js`/`lib/popup-helpers.js`, `lib/dispatch.js`, `lib/tools.js`, `lib/tools/tabs.js`, and `lib/tools/navigation.js` enforce popup `borrow_mint`, listener fencing, and owner/borrower dispatch separation. Live Chrome (`Chrome/158.0.8127.38`) verified Wave 0 `tabs.onRemoved(isWindowClosing)` vs `windows.onRemoved` ordering, real 2-window borrow/move/restore, vanished-window fallback, B6 payment gating + `oc:clear-approvals`, `file://` rejection, `fill_form`, and `scroll_into_view`.

**Not done and not claimed:** no tag, no signature, no publish. The `v2.43.0` tag (`e77bdf1`) points at `c0383a8` and predates PRs #86–#110.

---

_The section below is the 2026-11-11 record of the `feat/browser-next-delivery-20261108` branch and
is kept as dated history._


## Current delivery

Branch: `feat/browser-next-delivery-20261108`, based on `6045d86`. Source commits:
`ac111bd` (NX05 ADR before code), `21acb91` (CI/release), `63eb30d`
(observation/native select), `86bd62d` / `c95c07c` (user-approved total 400 KiB),
`54b6807` (observation outer-return deadline correction),
`63cc7c942a68118701d5d5ed361fcd0b3858996a` (NX05 Fetch arbiter source), metadata
`30dc370` (source code still `63cc7c9`; no forms edits), and
`b2ec5b27d5961fea5d48935173229a624b1e64d1` (accepted release source: graph + docs, with the
release-accepted code bytes unchanged).
Resolve locally with `git show <sha>`; online links require the branch to be pushed.
Remote `main` was read on 2026-11-09 as `1e91dc9`; it is the same baseline ancestor and contains
none of this delivery. Against `origin/main` the branch is 0 behind / 62 ahead, so no rebase content
is pending. The branch below is not merged, tagged or released; it was pushed only to open draft PR 81.

> This section describes the earlier delivery branch. The **Public crawl — 2026-11-11** block below
> supersedes the crawl status that used to live here; the guarded-crawl candidate block that follows it
> is retained as dated history only.

| Remote check (2026-11-10) | Observed |
|---|---|
| Repo-level `actions/runners` | `.runners` empty: 0 repo-scoped runners |
| Org-level `actions/runners` (6 listed) | `drawsi-gpu-01` online with `[self-hosted, Windows, X64, chrome]`; `oc-chrome-01` offline; others not matching |
| Org runner group `3` (`gpu-windows`) | Selected repositories **include** `AI-CODE-AGENT/opencode-chrome-extension`; `drawsi-gpu-01` is in it and online |
| Org runner group `5` (`ocChrome`) | Also allowed for this repository; runner currently offline |
| Workflow page for this branch | [gate.yml filtered to this branch](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/workflows/gate.yml?query=branch%3Afeat%2Fbrowser-next-delivery-20261108) — dynamic list; the recorded PASS is run [42707745104](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104) |
| Consequence | CI availability was resolved, and remote run [42707745104](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104) later completed **SUCCESS** for head `21d77b1` (see the dated evidence below) |

The earlier discovery step (repo-level runner list only) was insufficient and is corrected here. Both
allowed groups are recorded so a future reader does not re-derive availability from the repo list. No
billing conclusion is drawn either way.

| Requested item | Delivered | Remaining acceptance |
|---|---|---|
| CI and standard status | Both workflows install and run core, MCP and memory; this page identifies current source, plans and evidence | Remote run [42707745104](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104) completed **SUCCESS** on head `21d77b1`; every step passed. Merge, publish and signing remain separate and unperformed |
| Observation | Exact browser identity adapter → capture/store → historical read/cite → cache; per-session ownership and owner-wide store/cache/cursor forget | Snapshot-only, root document; arbitrary extractors and persistent memory grants are outside this API |
| NX04a native select | Effective-selector ambiguity, disabled/multiple refusal, matched-option identity, frozen intent and pre/post-await identity fences | ARIA/autofill and option-count snapshots remain separate work |
| NX05 then crawl | Fetch arbiter source committed (`63cc7c9`); focused suite 95/95 at 3229.2718 ms; later readiness commit `d7dc621` enabled public runs and the root packaged paired run at `30c3cf1` returned overall **PASS** with 1 retained page and cleanup closed | Scoped to Document-origin allowlist and bounded crawl — see the public-crawl block below. Remaining limits are a separate network sandbox, service-worker restart guarantees, signing and publishing |
| Repeatable tasks | Real native DOM/form/iframe harness; actual MCP stdio/bridge multi-owner observation tests | Actual packaged-browser multi-client acceptance is verified separately and is not implied by the harnesses |
| Release | Version 2.43.0 aligned; explicit runtime allowlist; clean `b2ec5b2` build with source and shipped-tree digest; installed and exercised by the root | Signing, tagging and publishing remain separate steps. Remote CI is recorded below; release still cannot claim crawl |

Planned work, implemented scope and measured evidence are three different things in this page.
The "Delivered" column states implementation; the dated table below states what was actually run.
A row without a dated run is a plan, not evidence.

Implemented API: [OBSERVATION.md](OBSERVATION.md). Current enforced budget is **240 KiB legacy /
480 KiB total**, user-approved 2026-11-24 to fund the remaining Browser Next slices; see the
amendment in [the delivery budget ADR](ADR-DELIVERY-TOTAL-BUDGET.md), and note that `scripts/gate.mjs`
is authoritative if any document disagrees. The `48424b0` constants chore and the earlier 200/400
figure remain dated history in [ADR-DELIVERY-TOTAL-BUDGET.md](ADR-DELIVERY-TOTAL-BUDGET.md) and
[NX05 child-guard ADR](ADR-NX05-CHILD-GUARD-CRAWL.md). Network contract:
[NX05 coexistence](ADR-NX05-FETCH-COEXISTENCE.md).

### Public crawl — 2026-11-11 (READY, scoped paired PASS)

Root-observed authoritative evidence: `dist/crawl-public-root-30c3cf1.json` (plus `.meta.json` and
`.stderr.log`, untracked). Source `d7dc621` (enables public runs after paired guard acceptance) with
metadata/counts `30c3cf1`; committed harness `aaf3e32f…ae181ee`, `unchanged=true`.

| Field | Root-verified value |
|---|---|
| Overall | **PASS**, `statusReasons=[]`, `failures=[]`; natural **exit 0**, no timeout, `wallMs=42065` |
| Guard | all 7 cases P1–P7 `ok=true` and all 11 top checks true; `denied` endpoints in P1–P5 = **0**, positive controls still reached the network |
| P4/P5 strict linkage | exact-tab observer binds `requestedTabId = observedTabId` with matching registered/observed URL; `targetId` joins actual frames (`kind=proven`); P5 two nested sessions with `rootEdgeProven` and `grandchildEdgeProven` true; `observerDidNotDetachGuard=true` |
| Public readiness | `evaluated=true`, `ok=true`, `readyMode=ready_complete`, `refused=false`, `crawlErrorCode=null` |
| Public crawl | `ok=true`, `complete=true`, `status=complete`, **1 page**, `retainedBytes=577`, `cleanup=closed`, `untrusted=true`, `liveActionRefs=[]`; `workElapsedMs=100` / `elapsedMs=118` is a run duration, **not** an SLO |
| Store / forget | `crawlStore.status=verified`, `retainedObsIds=1`, `readOk`/`citeOk` true, `ownerForgetDenied=true`; A and B baselines read/cite true, A revoke `revoked=2`, A's old read/cite → `E_OBS_UNAVAILABLE`, B still readable, A's new observation works. **No cursor was minted, so no live cursor-revocation claim** |
| Cleanup | `cleanup_ok=true`, `chromeExited=true`, `serversClosed=true`, `profileRemoved=true`, `leftoverProcesses=0`, `unresolved=[]` |
| Gate / suites (same source) | gate **13/13** at `2026-11-10T20:09:17.374Z`, core **1297**; full MCP **365/365** in 14138.9796 ms. Memory **434/434** is prior evidence, separate and **not** re-run |
| Graph | **4659 nodes / 12360 edges**, AST over 8 files; the known SQL extractor gap remains, no full-coverage claim |
| Artifact | clean source `30c3cf1`, `dirty:false`, tree `d372a17c…cb5b3`; v2.43.0 unsigned ZIP **146 files / 667592 B**, SHA-256 `d428a78c…658e3`, 97 tools / 6 permissions; `package` + `release:verify` exit 0 |
| Remote CI (runtime head) | run [42918645369](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369) **SUCCESS** on head `30c3cf1147c12fe2379bce34afc99a316a1f77ab`, `updatedAt` `2026-11-10T22:56:34Z`; all core/MCP/memory/native/gate/package/verify jobs passed. Artifact [13810303756](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369/artifacts/13810303756) (`extension-zip`, outer 661833 B) downloads to an inner ZIP of **667592 B**, SHA-256 `d428a78c…658e3`, byte-equal to the local artifact with the same content tree `d372a17c…cb5b3`; CI manifest source `bb4c75591828bf6ecd10851d402290db0efbf8f3` (test merge), `dirty:false`, 1297 tests, 97 tools |

Limits carried, not waived: this PASS covers a **Document-origin allowlist and bounded crawl**. It is
**not** a full network sandbox, **not** a service-worker-restart guarantee, and **not** signed,
Web-Store-published or otherwise released. Fixture DOM-wait ran (`timedOut=false`), but
`fixtureInit.identityMode` is `null` — that is **not** identity proof; identity through the public
facade remains unobservable and internal CDP silence rests on a separate unit proof.

**Remote CI for the runtime head `30c3cf1` is observed SUCCESS** (run 42918645369, see the table row
above); its artifact is byte-identical to the local build. That is CI/packaging evidence for this
runtime head only — it is **not** a CI claim for a later docs-only head. The older SUCCESS run
[42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812)
belongs to `087e542` and its `78526ccd…` ZIP and remains dated history.

### BR08 control-summary candidate — 2026-11-11 (scoped live PASS)

Artifact: clean unsigned v2.43.0 ZIP, **146 files / 674157 B**, SHA-256
`51872dbbc09763626e21718dac92c82fc550bf04802bd77968c29e96224835b5`, tree
`801af7e77d05a1138f88d5037ee62a14bf4e80abf923eb3659686a6d494be715`, source `375d7ac`, `dirty:false`.
Runtime bytes are unchanged from the pre-live candidate; shipped file set verified identical.

Root final live proof: `dist/br08-acc-2026-11-11T11-19-33-546Z-b1bdad.json` —
**`LIVE_ACCEPTANCE_PASS_SCOPED`**, `productPass:true`, **35/35** required live cases, **238/238**
offline controls, **7/7** public projection cases with `positiveProven:true` and
`unbackedNegatives:[]`. Parent metadata `dist/br08-root-live-1794395973480.meta.json`: natural exit
0, no signal, no error, 18257 ms, `harnessUnchanged:true`. Harness
`18580f3d35b37788128433e977f386399004ff8867eb4035e6e43a6c851106a5` committed at `d9df980`.

Cleanup: `cleanupOk:true`, `publicStdioSettled:true`, one authorized startup. Root independent exact
ownership check `dist/br08-root-live-b1bdad-owned-settlement.json`: all three recorded PIDs gone
(`ESRCH`) and all four owned paths (work/profile/unpacked/entry) absent with containment true. No
sweep was performed.

Verified behaviour in this scope: native single (1) and multiple (2) positives; disabled and
missing-`selected` report `unknown` correctly; the filtered-baseline case produces a real `~` diff
with the exact `sum=`; collapse clears both current rows and the wire. Historical removed-diff text is
allowed and not a leak. Public text-only cases pass: header on, markers, own-ref exact `sum=`, off ⇒
no header, off ⇒ no summary, tiny budget, and no internal-field leak.

**Scope and limits.** One Chrome 157 build, main AX tree, host plus the named public text surface
only. Not all of NX04 and not relay isolation. **Twenty-six design cases remain unexecuted** and
**D04 remains open**; no dimension row is converted and no D04 waiver is granted. The two earlier root
runs (`27/32` `fde8da`, `31/34` `ee186c`) stay **NOT PASS** as their own records, and the earlier
unauthorized stale-artifact startup remains separate and is not retro-approved. Remote CI for this
final head is not claimed here; it is reported separately through PR checks, and no future run or hash
is predicted.

### Guarded-crawl candidate — 2026-11-10 (NOT READY; retained as dated history)

This block is the pre-readiness checkpoint. It is **superseded** by the public-crawl PASS block above
and is kept because it documents how the guard was proven: it does not replace any dated baseline, and
at the time it was written it was **not** a release, an installed-artifact PASS or a crawl PASS. It
lives on branch `feat/browser-crawl-20261110` at HEAD `087e542`; the branch/PR description in "Current
delivery" below still describes the earlier delivery branch and is kept as that branch's history.

| Candidate field | Root-verified value |
|---|---|
| Feature source | `319cee1` — guarded crawl candidate; all new crawl code is guarded and `crawl.ready` stays `false` |
| Separate budget constants | `48424b0` — legacy **190 → 200 KiB only**, total stays **400 KiB**; no other gate semantics changed |
| README counts | `087e542` — test/tool counts aligned to the verified candidate suites |
| Full gate, `2026-11-10T14:03:58.342Z` | **13/13**; core **1296**; **97** tools / **97** mapped / **3** views; 70 agents; API stable and acyclic; secrets and real bridge Origin/token reject PASS |
| Full MCP suite | **364/364**, 14160.1986 ms |
| Memory suite | **434/434**, 9946.8261 ms, after the locked `npm ci` restored a missing worktree dependency |
| Root scoped guard suite | **83/83**, 3150.96 ms |
| Root scoped MCP suite | **128/128**, 20098.9923 ms — 47 crawl + 13 real stdio + 10 observation + 58 store; this is a narrowed selection, **not** extra tests added to any total |
| Root source review | Startup counterexample now has **zero** pre-hydrate writes; the persisted closing **7** survives; storage failure is retryable |
| Self-check harness `b9e4fbe0d88e760136f57ede2e7f3301b543506e0694d90eb5d35286762d19de` | PASS on **all offline checks only** — 7 fixtures, 27 fault checks, cleanup true; it is not Chrome proof |
| Paired P1–P7 live attempt | **INCONCLUSIVE**, apparatus-side: `extension_not_paired` + `cleanup_unconfirmed`, zero cases executed, guard/public unevaluated; not a cleanup PASS and not a guard FAIL |
| Exact size | legacy **198671 / 204800 B**, total **396310 / 409600 B**, **113** files / **56** JS, sorted gzip level 9; strict `<`, usable **6128 / 13289 B** (`cap − size − 1`) |
| Candidate artifact | canonical `package` + `verify` exit 0 at source `087e542`, `dirty:false`; tree `49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb`; `v2.43.0` unsigned ZIP **146 files / 667129 B**, SHA-256 `78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f`, `testCount` 1296, `toolCount` 97 |
| Remote branch / PR | `087e542` pushed; draft [PR 82](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/82), base `feat/browser-next-delivery-20261108` (stacked on PR 81). Remote CI for this head: run [42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812) **SUCCESS**, observed `updatedAt` `2026-11-10T14:33:20Z`, head `087e542d5b8a8cc8c6cf218f9865818c12008f42` |
| CI artifact identity | Downloaded artifact [13774165409](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812/artifacts/13774165409) (`extension-zip`): inner ZIP **667129 B**, SHA-256 `78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f`, **byte-identical** to the local `087e542` candidate. CI manifest source `b4c64dcc79513a63ae95f6f031078c5c29924c65` (test merge), `dirty:false`, tree `49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb` — same tree as local; `testCount` 1296, `toolCount` 97 |
| Graph, AST-only (no LLM) | **4628 nodes / 12272 edges** vs `4324 / 11458`; **304 added IDs / 0 removed**, graph commit `319cee1`; retains 1 SQL extractor gap / 15 unsupported; no completeness or CBM index-refresh claim |

Counts are per suite and never summed. Scoped numbers (83, 128 and the 128 breakdown) are narrower than
the full suites and are not added to them.

The candidate ZIP in this table is a **clean-build candidate**, not the installed artifact: the old
`4dedf16c…` install below remains the dated actual-install baseline. `dist/` stays untracked, so no
Markdown link to a tracked ZIP or manifest is added. Remote CI reproduced this exact ZIP and tree (run
42834745812), which is a packaging/provenance PASS only; at that checkpoint the candidate stayed
**NOT READY** because no paired live crawl proof existed yet — that proof is the PASS block above.

Real paired P1–P7 live validation was attempted and returned **INCONCLUSIVE**: the harness reported
`extension_not_paired` plus `cleanup_unconfirmed`, and **no P1–P7 case executed** (`cases` empty; guard
and public crawl stayed unevaluated / `false`). The run's JSON elapsed was 18840 ms, but the process did
not exit because of bridge client reconnect spam, so the root wrapper hit `ETIMEDOUT` at 360000 ms.
Cleanup reported `chromeExited:false` and `profileRemoved:false`, with `chrome:alive` and
`workdir:child-not-settled` left unresolved. That is an **apparatus** outcome, not a product verdict:
**no cleanup PASS and no guard FAIL is recorded**, and readiness stays `false`. A root narrow direct
child-Chrome query for harness Node 24024 after the timeout returned **none**, which is **not** a
universal cleanup proof; no TEMP/PID sweep or deletion was performed. The root then assigned a fresh
harness-only correction (`020b1f4d`, Deep) ahead of any re-run; that assignment produced no new artifact
or source claim by itself. Raw generated evidence lives in untracked
`dist/crawl-guard-candidate-evidence.json` and `dist/crawl-guard-candidate-stderr.log`, so no Markdown
link to it is added.

A **second, independent root run of the unchanged `mcp/live-install.mjs` also exited 1** because the
worker's **discovery step did not establish identity**, even though `Target.getTargets` **does** list the
extension's own service worker. That is **not** a confirmed product startup failure, and it does **not**
claim that every worker startup succeeded — only that this check did not identify the target it needed.
Diagnosis of identity/discovery and the cleanup/CLI settlement continued under the fresh `020` assignment.

That `020` bounded diagnostic has since confirmed the **actual first-worker failure**: `Runtime.evaluate`
threw `ReferenceError: chrome is not defined` in a **transient context** while the target was present.
The `chrome` binding is not defined in that transient execution context, so the failure is at the
identity-envelope probe boundary rather than in product startup. A fix is **under review**, and the root
also found that the **raw-CDP identity-envelope helper needs `result.value`**. **No new live case has been
run**, so nothing here reopens P1–P7; the earlier 18840 ms / 360000 ms `ETIMEDOUT` apparatus outcome
remains historical INCONCLUSIVE. The harness file is being changed by another owner, so its current bytes
are not read or re-measured here. P1–P7 remain **unexecuted**, and the candidate stays **NOT_READY** until
a real paired proof exists.

| Dated source scope | Check | Observed result |
|---|---|---|
| `63cc7c9` (2026-11-09) | Core | 1232/1232 |
| `63cc7c9`, 2026-11-09T21:34:19.331Z | Gate | 13/13, core 1232; 97 tools / 97 mapped / 3 views; 70 agents; API stable and acyclic; secrets, least permissions, real bridge Origin+token reject PASS |
| `63cc7c9` | NX05 focused suite | 95/95; 3229.2718 ms |
| Same source | Full MCP suite | 308/308; 5781.2187 ms; no failures, cancellations, skips or todos |
| Same source | Memory companion | 434/434; 9439.5811 ms; separate from core |
| Same MCP run | Two real stdio sessions → WebSocket → registered dispatcher; mocked Chrome transport | Owner isolation, citation, cache and forget pass; 3 captures / 2 observes, 1 hit (0.5); output 633 chars |
| `63cc7c9` | NX05 live Fetch, direct isolated Chrome 156 | Actual denied redirect / JS / meta, **0** destination requests each, 0 total; `blockedStats` 3; `Fetch.enable` 1 / disable 1; `pausefailures` empty; same-origin redirect reached final title/final page; `Image` blocked 0 on the image-to-server case; `Document` loaded |
| Delivery through `c95c07c` (2026-11-09) | Core | 1221/1221; 13526.7134 ms |
| `c95c07c`, 2026-11-09T11:13:15.102Z | Gate | 13/13, core 1221; API stable; real bridge rejection PASS |
| `54b6807` (2026-11-09) | Full MCP suite | 308/308; 5809.5049 ms; no failures, cancellations, skips or todos |
| `63cc7c9` + metadata `30dc370` | Native-select integrated rerun, real Chrome 156 | 29 passed / 0 failed; p50 **2.16 ms**, p95 **29.02 ms**; incorrect selections 0, false successes 0, model calls 0, model tokens 0 |
| Native-select delivery source (2026-11-09) | Real isolated Chromium DOM/form/iframe harness | 29/29; p50 2.40 ms, p95 28.84 ms; zero failed wrong-selection/false-success assertions |
| `87a45a7` (2026-11-09) | Release/packaging regression tests | 34/34, root-reported 5627.3043 ms; the retained local log of the same scope shows 34/34 in 6315.1513 ms — same count, different run |

The newest block in this dated table is the `63cc7c9` source and it supersedes the earlier `c95c07c` /
`54b6807` rows there. Rows are kept because they document an earlier checkpoint. Core rose from 1221 to
1232 with the arbiter tests; counts are per-suite and never summed across suites. The public-crawl PASS
block at the top of this page is newer than any row here; the guarded-crawl candidate block below it is
the dated NOT-READY checkpoint that preceded that PASS.

The MCP output estimate is 159 tokens using characters/4, not model billing.
Both task harnesses use zero model calls. Native timings are local observations,
not a latency SLO or a population error rate. The current native-select numbers are
p50 2.16 ms / p95 29.02 ms from the `63cc7c9` + `30dc370` rerun; the earlier
2.40 / 28.84 ms row is retained only as dated history. That rerun's scope is the
actual select handler plus DOM wrapper with no extension pairing, and iframe identity
events are fed manually — not installed-extension/OOPIF proof.
A separate root rerun of only the observation controller reported 6/6 in 153.7958 ms;
that is a narrower scope than the 308-test full suite and is not summed with it.

The NX05 live Fetch run is **top-level direct CDP in an isolated Chrome**. It proves the guard
behaviour of the source, not the extension's runtime pairing path, not OOPIF, and not crawl. It is
deliberately reported with its exact counters rather than as "blocking works".

Two real outer-return regressions failed before `54b6807`: deadline crossing returned
text, and cache TTL crossing claimed public freshness/retention. After correction,
the original deadline yields static `E_OBS_UNAVAILABLE` without text. Public `cache.hit`
records only the lookup event; historical results have `currentState:"unknown"`.
Independent bounded actual-module probes confirmed both corrections. Cache verification
still captures the browser; no CDP-call savings are claimed.

### Installed artifact — accepted baseline clean build (dated history)

This accepted artifact was built clean and then actually installed and exercised by the root
with the final harness at `b2ec5b2`; it is the dated actual-install baseline, not the newer
guarded-crawl candidate described above. Values below come from the root's runs of
`scripts/package.mjs --json` (exit 0) and `scripts/release-verify.mjs` (exit 0) on a clean worktree,
plus the harness result JSON.

| Field | Value |
|---|---|
| Source | `b2ec5b27d5961fea5d48935173229a624b1e64d1`, `dirty: false` |
| Tree SHA-256 | `ed6ad11c91970d1dc1b5216a916e6533d74cddbb25461f19eeaa7ef03a4148af` |
| ZIP | `opencode-browser-control-v2.43.0.zip`, 144 files, 640182 B |
| Artifact SHA-256 | `4dedf16c31bf91e0d44abf1a59e4c6d66d927c7131d0278a551d2802d0a9e38c` |
| Manifest counts | `testCount` 1232, `toolCount` 97 |
| Harness | `mcp/live-install.mjs`, `4ed3d8eb999d9e15f54ddd813271c9809a07929c9c6ab9efb001c578c2a3f31d` |
| Browser | Chrome 156.0.8078.74; 6948 ms of measured tasks. That is a run duration, not an SLO |
| Result | `ok: true`, exit 0 |

The root ran the final harness against **this** ZIP. All checks returned true: installed,
`pairedClients` 2, `formValue`, `uniqueLabelDuplicateValue`, `historicalRead`, `citation`,
`cacheHit`, `crossOwnerDenied`, `forgottenIdCursorCitationDenied`, `otherOwnerPreserved`. Cleanup
completed with exit 0, so the scratch profile and temp install tree are gone.

`scripts/package.mjs` and `scripts/release-verify.mjs` are the canonical source for manifest values
here. They are plain-code commands, not a tracked manifest file: `dist/` is an ignored local build
output, so this page deliberately does not link into it and a reader must not expect
`dist/release-manifest.json` to exist in Git. After any later docs-only commit the root rebuilds
clean and re-checks ZIP byte identity; no future artifact SHA is predicted here.

### Remote CI and artifact byte identity — 2026-11-10

Coordinator-observed remote evidence, not a local rerun claim. Draft PR
[81](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/81) triggered workflow run
[42707745104](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104),
which started 2026-11-09T22:00:08Z, ran on head
`21d77b16ec34410af35d10d72c31a76c3a2265db`, and completed **SUCCESS** (around 22:02:35Z; no exact
completion timestamp is asserted). Every step passed: core, MCP, memory, the real native
form/iframe tasks, gate 13/13, package, release verify, artifact upload and cleanup. Core 1232,
MCP 308 and memory 434 remain separate suite results and are not summed.

The downloaded artifact
[13713794009](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104/artifacts/13713794009)
contains the inner ZIP with SHA-256
`4dedf16c31bf91e0d44abf1a59e4c6d66d927c7131d0278a551d2802d0a9e38c` — byte-identical to the
installed local ZIP above: 640182 B, 144 files, 97 tools, `testCount` 1232. That CI build was the
clean GitHub test merge `db3190b55f17a3ad4db14e085f80baf3a4361ff4` with tree
`ed6ad11c91970d1dc1b5216a916e6533d74cddbb25461f19eeaa7ef03a4148af`. The local final clean source
`21d77b1` rebuilt with package and release verify both at exit 0 and produced the same ZIP and tree.
The earlier `b2ec5b2` run above stays the dated record of an actual install; the installer did not
run on the later commits — only ZIP byte identity was checked. Merge, signing and publishing remain
unperformed. At that 2026-11-10 baseline checkpoint public crawl was still **NOT READY**; it later
reached a scoped PASS at `30c3cf1` (top block). This whole section is **baseline evidence**: run
42707745104 predates `319cee1` / `48424b0` / `087e542`, so it says nothing about the guarded-crawl
candidate and is not a remote CI result for it.

### Earlier debug install — dated history, superseded

The previous run used artifact `a8016e7d…` built from `87a45a7`, which predated both the `54b6807`
deadline correction and the `63cc7c9` Fetch source, and it used an earlier harness image. It is kept
only as history for the packaging pipeline; it is not a statement about the current artifact. Its
Chrome was 156.0.8078.74 over a 17857 ms run with 2 packaged stdio owners and the same task set.

Neither run proves public crawl, extension OOPIF behaviour or anything beyond the scope named in the
result JSON. The harness loads the extension with `Extensions.loadUnpacked` rather than
`--load-extension` / `--disable-extensions-except`, which is the approach exercised by the
[official chrome-launcher test](https://github.com/GoogleChrome/chrome-launcher/blob/main/test/load-extension-test.ts).

Still unsigned, untagged and unpublished.

Extension bytes at the accepted baseline source (`b2ec5b2`, code bytes identical to `63cc7c9`), measured
against the then-enforced 190 KiB legacy cap: legacy **193881 / 194560 B**, total
**385437 / 409600 B**, strict `<`, so usable was **678 / 24162 B**. Those 190 KiB figures are kept as
dated history; the current enforced cap is 240 KiB legacy / 480 KiB total (see the amendment in the
delivery budget ADR). Runtime
inventory at that baseline is 112 files, 56 of them JS; the ZIP's 144 files also include docs, tests and
manifests, so the two counts measure different things and must not be compared as a discrepancy.
The preceding pre-NX05 checkpoint measured legacy 194277 / 194560 B and total
383138 / 409600 B with usable 282 / 26461 B; that checkpoint had grown 534/536 B from the accepted
baseline, and total reserve does not fund legacy growth. Raw caps, strict comparison, security gates
and permissions are unchanged. Every number here is root-measured on the sorted gzip of its source.

The public API snapshot for this source differs from the previous one by exactly one item: the new
`fetchArbiter` export. No other public export was added, removed or renamed, which is why the gate's
API-stability and acyclicity checks still pass.

`dist/` is generated locally and is not tracked. The accepted **baseline** artifact is the clean build
described above. A newer guarded-crawl candidate build exists (see the top table); it is not installed
or released. Release commands (`node scripts/package.mjs`, `node scripts/release-verify.mjs`) recreate
and verify either from a clean checkout. All artifacts remain unsigned, untagged and unpublished.

### Graph state at `b2ec5b2`

The tracked [graph report](../graphify-out/graph.html) was rebuilt with the docs commit:
**4324 nodes / 11458 edges** against a baseline of 4249 / 11218. Actual ID churn is **78 added and 3
removed** (`lib_cdp_k`, `lib_cdp_l`, `mcp_package_json_ref_modelcontextprotocol_sdk`); all 295 code
files keep the same SHA, so the update did not move code. Extraction caveats are stated rather than
hidden: the SQL extractor reports 1 gap with 15 unsupported items, there was no LLM label repair, and
no completeness claim is made.

The following baseline sections are dated history; their remaining-work rows do
not override the delivered scope and evidence above.

## Source and plans

- Accepted starting source: [`6045d864fd09bd5457c4e1cbc9f7fbde96768523`](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/commit/6045d864fd09bd5457c4e1cbc9f7fbde96768523). This local integration commit was not published when audited on 2026-11-07; the link becomes available after delivery.
- Current implementation plan: [Browser Next](PLAN-BROWSER-NEXT.md).
- Detailed scoped findings and evidence: [error registry](ERROR-REGISTRY.md); [handoff](HANDOFF-BROWSER-NEXT.md).
- Accepted contracts: [identity and budget ADR](ADR-BROWSER-IDENTITY-BUDGET.md), [extraction cache](DESIGN-NX03-CACHE.md), [native select](DESIGN-NX04-NATIVE-SELECT.md).
- Delivery instructions: [unsigned release](release/extension-release.md).

## Scope at the accepted starting source (dated baseline — superseded above)

These rows describe the `6045d86` baseline as audited on 2026-11-07. Several "remaining delivery"
cells were subsequently implemented in this branch; use the current delivery table at the top, not
this table, for capability status. The table is kept as the dated before-picture.

| Area | Implemented and verified at baseline | Remaining delivery at baseline |
|---|---|---|
| Owner leases and document identity | Scoped identity source accepted; captured alias must bind its own proof to the live frame | Live browser evidence is separate from harness acceptance |
| Observation store, historical view, citation and extraction cache | Private MCP primitives tested | Production adapter, grouped MCP wiring and coordinated owner forget |
| Native select | Design accepted | Implementation and measured budget |
| Fetch/HAR and crawl | Existing HAR/mock support | Coexistence ADR, interception/redirect proof, then crawl |
| Web memory | Separate opt-in companion implemented | CI and release lifecycle evidence; intentional package separation |

The rule this baseline table was written to enforce still holds: a snapshot-only adapter does not
establish eligibility for arbitrary evaluation or other extractors. A cache that re-verifies using a
real snapshot does not establish CDP-call savings. Crawl stays gated on browser interception and
redirect evidence.

## Test evidence (dated history)

This section is the earlier dated record. The current delivery results are in the dated table at the
top of this page; if the two ever disagree, the newer dated table wins and this one stays as history.

The following is dated evidence, not a claim that remote CI or a live installation ran today:

| Source | Date | Check | Result |
|---|---|---|---|
| `e21be00da420036e09a15de670f9b58150d6b3a0` | 2026-11-07 | Root gate | 13/13, core 1193; API stable and real bridge rejection pass |
| Same source | 2026-11-07 | All 11 MCP test files | 301/301, no failures, skips or todos |
| Web memory accepted checkpoint | 2026-11-05 | Memory suite | 434/434, historical evidence; not added to the core count |
| CI/release delivery worktree, base `6045d86` with release changes | 2026-11-08 | Core suite | 1195/1195, 12164.4412 ms; includes two new release regression tests |
| Same delivery worktree | 2026-11-08 | All 11 MCP files | 301/301, 5267.8429 ms |
| Same delivery worktree | 2026-11-08 | Memory suite | 434/434, 9768.9506 ms |

The three delivery runs had zero failures, cancellations, skips or todos. They are local observations, not remote CI results. Their logs were retained locally as `nx-delivery-core.log`, `nx-delivery-mcp.log` and `nx-delivery-memory.log`. They precede integration of the observation controller and native-select implementation; the integrator must refresh counts and evidence for that combined source.

`6045d86` only adds accepted graph/docs changes after `e21be00`; these source test results apply to that starting source. Test scopes are reported separately rather than summed.

For current reproducible execution:

```sh
npm --prefix mcp ci
npm --prefix memory ci
npm test
npm run test:mcp
npm run test:memory
node scripts/gate.mjs --json
```

`npm run test:all` runs the same three suites in sequence. Both `gate.yml` and `batch-gate.yml` run all three; the core gate remains an additional check. CI availability was resolved: org runner group `3` (`gpu-windows`) is allowed for selected repositories including this one, and `drawsi-gpu-01` is online with `[self-hosted, Windows, X64, chrome]`; group `5` (`ocChrome`) is also allowed but its runner is offline. The actual PR run for this source is recorded above as run 42707745104. An ancestor PR (79) had green CI but is history, not evidence for this code.

## Artifacts and live acceptance

Release manifests bind the Git base commit, tracked-dirty flag and digest of actual shipped file bytes. A dirty build must be described as dirty even when its base commit is known. `release:verify` compares provenance and ZIP runtime bytes against the checkout. The manifest itself lives under `dist/`, which is generated and **not tracked**, so the authoritative values are whatever `scripts/package.mjs --json` and `scripts/release-verify.mjs` report on the clean checkout; the current candidate values are in the guarded-crawl table near the top, and the dated installed-baseline values are in the installed-artifact table below. Do not treat a manifest file in a working tree as a durable record.

An unsigned ZIP and a green harness do not prove installation, extension/bridge pairing or browser task success. Record those separately using scratch tabs, with source SHA, artifact SHA, expected/observed outcome and cleanup. Never reuse the older v2.42 ZIP as evidence for a later NX source revision.

### Explicitly still pending

- BR08 control summary: **scoped live PASS** at the clean unsigned candidate above. Outside that
  scope: 26 unexecuted design cases, the inherited **D04** identity dependency, relay isolation, and
  any claim beyond one Chrome 157 build with the main AX tree and the named public text surface.
- Public crawl: **READY and PASS in the scoped packaged run** at `30c3cf1` (see the block at the top of
  this page). What remains outside that PASS: a full network sandbox beyond the Document-origin
  allowlist, a service-worker-restart guarantee, signing, and publishing.
- Remote CI for head `30c3cf1`: **observed SUCCESS** — run
  [42918645369](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369)
  at `updatedAt` `2026-11-10T22:56:34Z`, artifact
  [13810303756](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369/artifacts/13810303756)
  inner ZIP byte-equal to the local build. That covers the **runtime** head only; this docs-only change
  has no observed CI run, and no future run or hash is predicted.
- Cursor revocation: **not claimed live**. The PASS minted no cursor, so only store/read/cite and
  owner-wide forget over observation ids are exercised.
- Public-facade identity: **unobservable**. `fixtureInit.identityMode` was `null`, which is not identity
  proof; internal CDP silence after absence rests on a separate unit-level proof.
- Guarded-crawl candidate (`319cee1` → `087e542`): dated **NOT READY** checkpoint, superseded by the
  PASS above. Its paired attempt returned `extension_not_paired` / `cleanup_unconfirmed` with zero cases;
  it is preserved as history, not retro-passed.
- Earlier baseline CI: the draft PR [81](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/81)
  run [42707745104](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104)
  completed **SUCCESS** on head `21d77b1` and remains baseline-only evidence. The `087e542` run
  42834745812 is likewise its own dated record for that ZIP.
- Signing, tagging and publishing: none performed.
- A post-docs-commit clean rebuild with a ZIP byte-identity check: done for `21d77b1` — package and
  release verify exited 0 and reproduced the installed ZIP and tree (see the remote CI section). No
  future artifact SHA is predicted.
- Remote CI for this branch: the draft PR [81](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/81)
  triggered run [42707745104](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42707745104),
  which completed **SUCCESS** on head `21d77b1`. Merge, tagging and publishing are not performed.
- Signing, tagging and publishing: none performed.

## BR09 - click identity checkpoint (2026-11-12)

**Scoped PASS:** captured ref/index identity is rechecked across awaited click preparation,
including both DOM fallbacks. A scoped stale error cannot heal/retry into a replacement target.
Independent source/delta review and raw-result adjudication passed. Root verification is
11/11 targeted, 1340 core, MCP 365, memory 434 and gate 13/13.
Clean source `f79d41f` produced 146 files / 674539 B, unsigned, 97 tools and six permissions;
ZIP SHA-256 `8a30a042c3294528146d4feca9277baf00b3ce455ae31dc62ba468b8e7743c86`.
Owned Chrome 157 packaged-core host-adapter probe: 4/4, one startup, natural exit 0;
root independently confirmed two allocated PIDs absent and three contained paths absent.
The tested ZIP and manifest are preserved separately in `dist/`. Full D04 remains OPEN;
this does not claim installed-extension/bridge/MCP live coverage or a release. CI is recorded
separately when observed for the final PR head.

## BR10 verification attempt and BR11 candidate (2026-11-12)

BR10 is BLOCKED, not done. Registered child/client controls12/12 and apparatus lifecycle controls21/21 pass (33 focused); core1373, MCP365, memory434 and gate13/13 pass. The clean source57e4f3479193d19e7e856e8f6b612078c486e6a9 produced an unsigned146-file674541B ZIP, SHA256380c3890065547542941f69887dda55da57e0e7cc92efbca4a61bd854b9ac344. Package and release verification passed.

Owned packaged-core host-adapter run dist/br10-frame-client-identity-2026-11-12T02-57-47-969Z.json returned NOT_PASS before any of the five cases executed. One real OOPIF target/session was observed, but child document identity never became proven. This is an adapter-readiness blocker, not evidence that a product click failed. One authorized startup was consumed; no rerun was made. Parent meta is dist/br10-root-live-1794452267898.meta.json; probe65290518 stayed unchanged.

Cleanup was recorded natural exit0/no signal, Browser.close dispatched, no forced stop, no retained paths. Root independently verified both allocated PIDs absent with ESRCH and all three allocated paths absent and contained: dist/br10-root-owned-settlement.json. This is exact owned-resource evidence, not a process or TEMP sweep. Attempted ZIP and manifest are archived separately in dist/br10-live-attempted-380c3890.zip and dist/br10-live-attempted-release-manifest.json.

BR11 is a separate unintegrated candidate in browser-type-identity-20261112. Root observed baseline5positive/9stale failures, then14/14 targeted pass after the first correction. Core1354, MCP365, memory434 and gate13/13 pass on that branch. Independent all-branch review, including declared contenteditable/gesture boundaries, and owned live proof are still pending. The delegated review service reported Organization paused; BR11 is BLOCKED rather than done. Full D04 remains OPEN and the BR09 accepted baseline is not replaced by this candidate.

Remaining work is tracked in PLAN-BROWSER-COMPLETION.md and BR12-BR18; no family or dimension row is closed by this checkpoint.


### BR10 discovery-corrected packaged attempt (2026-11-12)

Source5b9a1b1, clean unsigned ZIP81fdd18f001b58fcba0735691362e955a2952ee691f7dbd421fe69b4e92a6967 (674540B), probeee35a3ad. Raw dist/br10-frame-client-identity-2026-11-12T03-56-50-417Z.json, parent dist/br10-root-live-discovery-1794455810346.meta.json. Discovery now reaches a real OOPIF and all5 cases execute:2pass/3fail, overall NOT_PASS. Unchanged child click lands once on the child session with root stable; client baseline separation and the baseline-less client E_NEED_SNAPSHOT refusal pass. Child navigation and foreign-refresh seams do not fire; fresh-child proof assertion also fails. These failures do not establish a product identity-fence defect. Fixture diagnosis is pending, fired assertions remain intact.

Root allocated exactly one startup for this attempt. Natural exit0/no signal/no force; exact independent settlement dist/br10-root-discovery-owned-settlement.json finds both allocated PIDs absent with ESRCH and all3 contained allocated paths absent. ZIP and manifest archived as dist/br10-live-attempted-81fdd18f.zip and dist/br10-live-attempted-81fdd18f-release-manifest.json. No extra rerun, no broad cleanup. The earlier0-case NOT_PASS stays historical; full D04 remainsOPEN. Deploy service has resumed and read-only diagnosis is assigned.


### BR10 instrumented diagnostic attempt (2026-11-12)

Sourceb1f2023, ZIP4a88a5ed40b04b029436db5588244f3793c08131574aa24c8617ee95d10d387a (674541B), probef5450065. Raw dist/br10-frame-client-identity-2026-11-12T04-09-41-152Z.json and parent dist/br10-root-live-instrumented-1794456581085.meta.json. OverallNOT_PASS,0cases, all5missing: a matching OOPIF session exists but discovery again fails to obtain proven frame identity. No interleave instrumentation was reached, so this run supplies no new product-fence evidence. The earlier2pass/3fail run remains separate.

One root-allocated diagnostic startup; natural exit0/no signal/no force. Independent exact settlement dist/br10-root-instrumented-owned-settlement.json finds both own PIDs ESRCH and all3 contained own paths absent. Archive dist/br10-live-attempted-4a88a5ed.zip and matching release-manifest retained. No further live allocation: first add deterministic coverage for a late matching session that needs bootstrap to obtain its frameId, not just its identity. Root has not confirmed that missing-frameId guard ordering caused this particular timeout. No product FAIL, task completion or full D04 closure.


### BR10 frame-id-matrix packaged run (2026-11-12)

Sourced65de27, ZIP007b17cf7efea33f2d809703bbb06d15260e5896490448a1add8eb4147400412 (674540B), probedc9fc0e6. Raw dist/br10-frame-client-identity-2026-11-12T04-18-55-456Z.json, parent dist/br10-root-live-matrix-1794457135390.meta.json. OverallNOT_PASS,5executed2pass3fail. Unchanged child click and baseline separation pass. Navigation interceptor is now explicitly entered on the captured child session, real box read succeeds, before/after identity remains known with identical child1 loader, and fixtureStage=navigate records real child loader never changed. Fresh-proof assertion cascades; foreign-refresh seam is not reached. This is an explicit fixture/navigation observation failure, not a product-fence failure or pass. Child Page-domain/event enabling and ignored navigation response are under read-only diagnosis.

One root-owned startup, natural exit0/no force. Exact settlement dist/br10-root-matrix-owned-settlement.json confirms2 own PIDs ESRCH and3 contained own paths absent. Archive dist/br10-live-attempted-007b17cf.zip plus matching release manifest retained. No further live allocated; all earlier NOT_PASS records remain. Full D04 OPEN.
