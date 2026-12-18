# Browser integration checkpoint - 2026-11-06

Status: **CLOSED - packaged and committed.** BR01-BR07 are DONE. The runtime/source code is committed
as **C1 `dd659b32d395b0c1a371f038f23dc3bcaf7325cd`**, the release artifact is built and verified, and
the gate, core, focused, memory and owned-Chromium smoke evidence all pass. Later commits are expected
for graph artifacts and this documentation; C1 is the runtime/source commit, **not** the final HEAD.

**This document is source-checkout only and is not shipped in the release ZIP** (`scripts/release.mjs`
`FIXED_FILES` ships `README.md`, `CHANGELOG.md`, `docs/MCP-CONNECT.md` and `docs/PERF-TRACE.md`,
not this file, `PLAN-BROWSER-UPGRADES.md` or `ATTRIBUTION.md`). It is optional background for a
contributor reading the checkout, not a runtime prerequisite. The final source commit and the ZIP
SHA-256 belong **only here**, after the verified code commit and a separate documentation follow-up:
a ZIP cannot contain its own digest, so these values are never written into a shipped file.

Candidate: branch `feat/browser-source-upgrades-20261105`, runtime/source commit
`dd659b32d395b0c1a371f038f23dc3bcaf7325cd` (C1). The previous integration base was `1fe2402`.
`main` and the external MCP mirror are unchanged by this integration; the pre-existing `main`
`lib/ws-client.js` change is excluded from the candidate import, as are `opencode.json` and the user
profile.

**Reproducibility note (byte-only normalization).** Three source files were normalized CRLF -> LF with
no logic change: `lib/tools/inspect.js`, `mcp/src/index.js` and
`mcp/src/perf-insights-controller.js`. Root proved that the normalized content of the previous ZIP
equals the new bytes and that all **133** ZIP entries match the Git index blobs. The reviewer's
functional PASS is retained because the change is byte-only. Consequently those three files have new
source hashes while every other tracked hash is unchanged.

Browser tool surface: **97** internal browser handlers routed through **five** grouped MCP
tools (`chrome_tab`, `chrome_page`, `chrome_act`, `chrome_cdp`, `chrome_capabilities`).
The optional web-memory companion exposes **three** separate read-only tools and is not part
of the browser extension. `manifest.json` still declares exactly **six** permissions:
`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`. No dependency,
permission, desktop helper or model provider was added by this batch.

## 1. Verified PASS slices (all DONE)

- **BR02 - snapshot ambiguity, exact reuse, bounded diff: PASS / DONE.** Per-frame role/name
  ambiguity markers (`[dup=n/N]`, max 40 groups / 200 returned refs), exact-unchanged
  predecessor reuse only for the same `clientId`/`tabId`/epoch/URL/title/scope/stable-ref
  projection, and a bounded `unifiedDiff` (80 ops / 2048 serialized chars) over the existing
  delta. Structural changes the legacy delta cannot represent return `null` with
  `changed:true` instead of a false "unchanged".
- **BR03 - extraction scope, bounded fit, sanitizer: PASS / DONE.** Every successful `read_text`
  branch reports `contentScope` and `scanExhaustive`; `scanExhaustive:true` is scoped to the
  selected extractor's own limits only. Opt-in `mode:"fit"` is a bounded deterministic DOM
  heuristic (5000 visited nodes / 500 candidates / 200000 examined UTF-16 units plus the
  caller cap), not a summary or a completeness guarantee. New advisory fields pass through
  the existing injection sanitizer, and the live invisible-character check passes.
- **BR04 - timeout effect reporting: PASS / DONE, no added retries.** `E_TIMEOUT` /
  `E_CDP_TIMEOUT` carry `details.effectState:"none"` only for explicitly read-only
  capabilities and `"unknown"` for writes/unknown/open-world calls. The real evaluate
  timeout test observed exactly **one** page effect, i.e. the feature did not introduce a
  retry.
- **BR06 - owned performance trace lifecycle: PASS / DONE (independent review, unchanged).**
  `lib/perf-trace.js` SHA-256
  `5e5bf720e20456c101244a2665d32792209a7658cb8914f506ff0a54199cac1f` (11869 bytes);
  `lib/cdp.js` SHA-256
  `166dd84ba0f3a451065d697fc679ec4045b5e729d4d0562a00274a49c4699dcd`. Its own earlier
  independent PASS with 34 focused tests stands and was never downgraded. Storage deadline is
  enforced, late compensation is bounded, a close is attempted only
  for a known handle on a still-owned transport within the remaining deadline (unknown handle or a
  detach fails closed as `interrupted`), and an `IO.close` failure reports `E_TRACE_CLEANUP`
  instead of claiming a fully successful cleanup.
- **BR07 - bounded read-only Insights and strict routing: PASS / DONE (independent review,
  delta).** Final LF-normalized source hashes:
  `mcp/src/bridge.js`
  `790958fc0959fc46d8344cab2a67b450a50ce8f058e347c908f8abd9e44e863a` (37366 bytes, unchanged),
  `mcp/test/bridge-target-pin.test.mjs`
  `d58399b62fb8ac66fdd39daf46f33f37bf5c72ef7c391f44b8f775d88ddb8fdf` (21562 bytes),
  `mcp/src/index.js`
  `96ed358f8930ccdefd4ce8c37b1156048c439fca2877111bf4415a4d4a14f723` (95797 bytes),
  `mcp/src/perf-insights-controller.js`
  `518855d4e18d58504fdaa32d9408ec8606b2b943fc568a0b54672c1b6ea38f18` (9962 bytes).
  Reviewer `497e…` returned **delta PASS** on the bridge and its test; the malformed-reply gap is
  **closed** and no reviewer or source-hash gap remains. `stampExactIdentity` rejects the 7 malformed
  cases at all 3 strict success arms and stamps a valid reply with missing data. Root's independent
  7-case probe returned `E_TARGET_UNAVAILABLE` for every case. Pure analyzer `mcp/perf-insights.mjs`
  is unchanged at 22332 bytes, SHA-256
  `67fbb08c12484ae897745673c9295bdb75708767e3d380838cd50f0237f77ba4`.
- **BR01 - measured size budget: PASS / DONE.** Caps applied at `1fe2402` and unchanged:
  **186 KiB** legacy gzip, **370 KiB** total gzip, **64 KiB** raw for each `.js` file and the
  pre-existing **245 KiB** raw for each `.mjs` file (`MJS_RAW_FILE_BUDGET_KB` in
  `scripts/gate.mjs`). The 64 KiB limit is **not** a blanket per-file limit over all `lib/`
  files. No further cap change after `1fe2402`.
- **BR05 - release packaging: PASS / DONE.** `npm run package` / `release:verify` PASS,
  unsigned, **133** files, **97** tools, **1121** tests, **6** permissions,
  **0 CRLF text entries**.

## 2. Final measured accounting

Exact gate accounting is **level-9 gzip of the concatenated, path-sorted file set**, not the
sum of per-file gzip sizes. The legacy scope is every `.js` file under `lib/` recursively (the
gate's `lib/*.js` label predates nested slices); the total scope adds `.mjs`:

| Scope | Used | Cap | Headroom |
|---|---:|---:|---:|
| Legacy JS (`lib/**/*.js`, 56 files) | 189512 B | 190464 B (186 KiB) | 952 B |
| Total `lib/**/*.js|mjs` (111 files) | 378378 B | 378880 B (370 KiB) | 502 B |

That is **185.1/186 KiB** legacy and **369.5/370 KiB** total. These are the post-LF-normalization
numbers; the earlier 189578/378445 values are superseded history.

Raw per-file limits are separate and per extension: **64 KiB** for a `.js` file, **245 KiB** for a
`.mjs` file. They are not a single 64 KiB rule over all `lib/` files.

Final gate: **13/13 PASS at 2026-11-06T06:27:24.811Z**, **1121** tests. Root-measured scopes,
separate runs and **not** additive:

| Scope | Result | Time |
|---|---|---|
| Core suite | **1121 / 1121 pass, 0 fail, 0 skip** | 11639 ms |
| Focused strict + bridge-security + Insights + stdio | **57 / 57 pass** (latest fresh rerun) | 4923.6 ms |
| Memory companion | **434 / 434 pass, 0 fail, 0 skip** | 9458 ms |

Runtime registry: **97 actual callable handlers**. Public API: **111 modules / 863 exports, no
drift**. Graph AST: **3952** nodes / **10517** edges / **146** communities, built at commit
`dd659b32d395b0c1a371f038f23dc3bcaf7325cd` (C1). Do not sum across these scopes.

## 3. Final release artifact

| Field | Value |
|---|---|
| Package | `opencode-browser-control-v2.42.0.zip` |
| Bytes | **603973** |
| SHA-256 | `e3f7f13dab5ebd3859643f255937982a00c1eda811e838202515f3e7de57c692` |
| Files | **133** |
| Tools | **97** |
| Tests | **1121** |
| Permissions | **6** (`alarms`, `contentSettings`, `debugger`, `downloads`, `storage`, `tabs`) |
| Signature | **unsigned** |
| CRLF text entries | **0** |
| Shipped `docs/PERF-TRACE.md` | **9991 B**, `1fbd280e953ca86333a7d9f9c01e78152ae47dd49cdc0b3c7d841e057bf90ef6` |

The ZIP hash is recorded only here, never in a shipped file.

## 4. Owned-Chromium smoke (final post-strict run)

Real bridge -> owned headless Chromium on port 9335, candidate `2.42.0`, no user Chrome reload:
**9/9 PASS**. This is the final post-strict run, after the `stampExactIdentity` helper fix.

1. table item cap and declared scope;
2. complete table extraction within that scope;
3. fit extraction (954 chars, navigation/footer excluded);
4. duplicate labels with distinct stable refs;
5. exact reuse followed by a real mutation;
6. evaluate timeout `1 ms` -> `E_CDP_TIMEOUT`, `effectState:"unknown"`, exactly one observed
   effect;
7. invisible-Unicode annotation/diff sanitization;
8. real stdio MCP `perf_insights`: target matched, CSS `unavailable` / `unusedRatio:null`,
   resources **unavailable**, **620** serialized chars with an exact payload budget;
9. real `ReturnAsStream` trace download: `complete:true`, **1030** events, **308621** bytes,
   SHA-256
   `1f4625a526d416aaac539238af215c1d4fb46d82fd0389194c00a82ca9dd40e0`,
   artifact in the private temp directory
   `oc-browser-trace-downloads-cRF9Qh/download.json`.

**Why resources are unavailable in this run:** the live port-18760 bridge is still the legacy
server, and it silently ignores the new strict RPC. The controller hit its bounded deadline and
degraded to `coverage.resources.state:"unavailable"` with a warning. It did **not** downgrade to a
fuzzy browser label, retry another browser, or relax the target pin. Therefore this run does **not**
claim that live strict new-server resource collection was observed.

Superseded history, kept only so older numbers are not mistaken for current evidence: the
`9d11f10…` / 308634-byte / 964-char run, and the pre-strict 893-char `resources observed` run.

This is fixture smoke on an owned profile, **not** production-account or full-browser
certification.

## 4.1 Closure state

BR01-BR07 are marked **DONE** on gate closure; their earlier task notes retain the pre-LF checkpoint
context. Runtime/source is committed as C1 `dd659b3`; later commits are expected for graph artifacts
and this documentation. **No further source or ZIP change is planned.**

No BR task is marked done by this document itself, and the ZIP hash or commit self-reference must
never appear in a shipped file.

## 5. So sánh năng lực 14 repo người dùng yêu cầu

Bảng này là **đối chiếu năng lực**, không phải tuyên bố feature parity và không phải bằng
chứng sao chép code. Nguồn pin: `D:\repo\REPOSITORIES.json` (38 repo cha, shallow depth=1);
chi tiết file/HEAD nằm ở [REPO-CAPABILITY-AUDIT.md](REPO-CAPABILITY-AUDIT.md) §1 và
[REPO-FEATURE-BACKLOG.md](REPO-FEATURE-BACKLOG.md) §10. Các audit đó là **static, một phần,
không exhaustive**; giống chức năng không chứng minh ảnh hưởng lịch sử
(`historical-influence: unproven`). License đã được người dùng chấp thuận ở mức quy trình;
ghi công vẫn giữ nguyên, không mở lại cổng pháp lý ở đây.

| # | Repo (pin trong manifest) | Hành vi đáng chú ý ở upstream | Trạng thái trong bản này | Bằng chứng tái sử dụng trực tiếp? |
|---:|---|---|---|---|
| 1 | OpenSelena/omniget `b4c733f` | Extension phát hiện + bàn giao; cookie theo danh sách domain khai báo; engine tải nằm ngoài | **Thiếu**: chỉ theo dõi download (`downloads`), không có engine/handoff đa site | Không thấy bằng chứng trực tiếp; `applied-conceptual` |
| 2 | Panniantong/Agent-Reach `c62128a` | Router nhiều backend, fallback public-first, envelope lỗi + hint | **Đã áp dụng hành vi**: `contentScope` / `scanExhaustive` (BR03) và hint khi timeout (BR04). **Thiếu**: router đa backend (cố ý không thêm) | Không thấy bằng chứng trực tiếp; viết lại |
| 3 | browser-use/browser-use `b49a68e` | Cây DOM rút gọn, prune theo bbox, selector map, ref ổn định | **Đã có tương tự từ trước**: snapshot AX + ref ổn định. **Thiếu**: prune bbox, node ảo select/combobox | Không thấy bằng chứng trực tiếp; `applied-analogous` |
| 4 | vercel-labs/agent-desktop `53e072d` | AX/UIA desktop thật, `ref_id` + `snapshot_id` | **Loại khỏi bản này**: desktop/OS ngoài scope người dùng; không có tiến trình host | Không thấy bằng chứng trực tiếp; `not-implemented` |
| 5 | Tencent/BrowserSkill `c452442` | Observation có cursor + `view`, borrow/return tab, `effect_state: unknown` | **Đã áp dụng hành vi**: reuse "exact unchanged predecessor" (BR02) và `effectState` timeout (BR04). **Thiếu**: cursor store, borrow/return tab (lease hiện chỉ advisory) | Không thấy bằng chứng trực tiếp; `applied-analogous` |
| 6 | vercel-labs/agent-browser `6682da3` | `RoleNameTracker` cảnh báo trùng role/name, unified diff, ref theo document | **Đã áp dụng hành vi**: `[dup=n/N]` theo frame và `unifiedDiff` có cap (BR02). **Thiếu**: Myers port, durable ref theo `loaderId` | Không thấy bằng chứng trực tiếp; `applied-analogous` |
| 7 | steel-dev/steel-browser `d86cc79` | Request interception theo ads/host/bandwidth; chặn `file://` như invariant; session mang cookie/proxy | **Đã có từ trước**: block theo URL pattern. **Thiếu**: block theo resource type, chặn navigation `file://` | Không thấy bằng chứng trực tiếp; `applied-analogous`/`missing` |
| 8 | browserbase/stagehand `5a5b48a` | Tách observe/act, cache sau transport interface, protocol có version | **Đã có tương tự**: `healSelector` (top-1, còn rủi ro ambiguity), AX cache TTL 30 s. **Thiếu**: content-addressed cache | Không thấy bằng chứng trực tiếp; `applied-analogous` |
| 9 | unclecode/crawl4ai `cae74b2` | Markdown cho LLM, pruning density, BM25, citation `⟨n⟩` | **Đã áp dụng hành vi**: `read_text` markdown/article (có trước) + `mode:"fit"` viết lại có biên (BR03). BM25/FTS5 nằm ở memory companion, không phải `read_text`. **Thiếu**: citation, crawl đa trang | Không thấy bằng chứng trực tiếp; heuristic viết lại, không port Python |
| 10 | Skyvern-AI/skyvern `08aba25` | Cache extraction theo nội dung, `ai_validate` là tool riêng, miss taxonomy | **Đã có tương tự**: `assert` kiểm tra trạng thái (DOM/ARIA, không LLM). **Thiếu**: content-addressed cache, hit/miss metric | Không thấy bằng chứng trực tiếp; AGPL chỉ đọc thiết kế |
| 11 | microsoft/UFO `eae3c0a` | DAG đa thiết bị, gán device, dataflow giữa task | **Không có**: `planned`/deferred chờ ADR; hướng desktop/đa thiết bị **loại khỏi bản này** | Không thấy bằng chứng trực tiếp |
| 12 | simular-ai/Agent-S `0fff0e6` | Tách grounding (ACI) khỏi worker; hành vi giống người | **Đã có từ trước**: `lib/human/*` (chuột/phím/touch) viết lại. **Thiếu**: agent loop, "evolve interface" | Không thấy bằng chứng trực tiếp; `applied-conceptual` |
| 13 | OpenInterpreter/open-interpreter `f12ce32` | Safety 3 giá trị, exec policy, approval cache, effect unknown | **Đã có từ trước**: policy + `confirm:true` + dry-run replay. **Đã áp dụng**: `effectState` timeout (BR04). **Thiếu/deferred**: approval cache (B6, cần ADR), sandbox native | Không thấy bằng chứng trực tiếp; `applied-analogous` |
| 14 | microsoft/OmniParser `3540212` | Vision grounding detect + caption + NMS | **Không có**: chỉ SoM/vision handoff cho captcha; vision toàn trang cần companion + weights -> **loại khỏi bản này** | Không thấy bằng chứng trực tiếp; `not-implemented` |

Ghi chú đọc bảng:

- "Đã áp dụng hành vi" nghĩa là hành vi đó **chạy được trong extension** và có test/evidence;
  không có nghĩa là đã đạt parity với upstream.
- Ba repo **bị loại hoàn toàn khỏi bản này** vì lý do phạm vi, không phải vì thiếu chất lượng:
  agent-desktop (desktop thật), UFO (DAG đa thiết bị/desktop), OmniParser (vision cần model +
  companion). Agent-S chỉ được dùng phần hành vi chuột/phím trong trang; phần desktop/agent-loop
  của nó cũng nằm ngoài bản này. Người dùng vẫn có thể yêu cầu các mục đó ở release khác có ADR
  riêng.
- Không có số "tiết kiệm token %", không có benchmark tái lập, không có tuyên bố SOTA.
- `docs/WEB-MEMORY.md` §5 là bảng 14 repo **trước batch này**; các dòng "thiếu contentScope /
  unified diff / effect_state / fit" ở đó đã cũ so với BR02-BR04. Bảng trên là trạng thái
  hiện tại cho phạm vi browser; `WEB-MEMORY.md` không bị sửa bởi worker này.

## 6. Nguồn bổ sung đã thu thập (không tính 14 repo trên)

**Phạm vi bằng chứng của mục này:** đây là **audit tĩnh, một phần**; nó **không tìm thấy bằng chứng
tái sử dụng trực tiếp** từ các nhóm nguồn dưới đây trong phạm vi file đã đọc. Điều đó **không**
chứng minh rằng không có code runtime nào từng được tái sử dụng: clone shallow không có lịch sử,
và thiếu attribution **không** được dùng để suy ra vắng mặt. Mọi dòng dưới đây giữ nhãn
`historical-influence: unproven`; không có `applied-direct` cho bất kỳ upstream nào trong 14 repo.
Bằng chứng byte-exact duy nhất trong batch là bản chuyển giao nội bộ của analyzer Insights
(`mcp/perf-insights.mjs`, SHA-256 `67fbb08c12484ae897745673c9295bdb75708767e3d380838cd50f0237f77ba4`,
22332 B, không đổi), và đó **không** phải một trong 14 repo upstream.

Các nhóm nguồn đã có sẵn và **chỉ được đọc tĩnh** trong các audit trước (không cài, không chạy
script, không tải weights):

- **Devtooling (không ship):** `Graphify-Labs/graphify`, `DeusData/codebase-memory-mcp`.
- **MCP/browser tham chiếu:** `microsoft/markitdown`, `ChromeDevTools/chrome-devtools-mcp`,
  `microsoft/playwright-mcp` (bị từ chối có lý do), `getzep/graphiti`, `mem0ai/mem0`,
  `D4Vinci/Scrapling`, `ethz-spylab/agentdojo`, `ServiceNow/BrowserGym`.
- **Eval/benchmark:** `web-arena-x/webarena`, `beir-cellar/beir`,
  `StonyBrookNLP/musique`, `princeton-nlp/ALCE`.
- **Reverse engineering:** `zhizhuodemao/js-reverse-mcp`, `vmoranv/jshookmcp` (AGPL, chưa
  nhúng), `Mouseww/anything-analyzer`, `greekr4/rever-browser`,
  `DeliciousBuding/codex-browser-bridge`, `alexgaoth/awesome-reverse-engineered`,
  `morluto/rea`.
- **Bổ sung sau:** `thedotmack/claude-mem`, `cloudflare/security-audit-skill`,
  `max-sixty/worktrunk`.

Về phía repo này, root đã hash lại **30** file nguồn so với import manifest và tất cả không đổi;
`main` `lib/ws-client.js` SHA-256
`315c962382bbf890ccf5843f6d6fe6de24ed951e73a4daf1cf1fddd207098efa` vẫn nằm ngoài candidate.
Đó là kiểm tra tính toàn vẹn của **file nội bộ được import**, không phải bằng chứng về nguồn gốc
upstream của chúng.

## 7. Điều checkpoint này KHÔNG tuyên bố

- Source và code đã **hoàn tất, đóng gói và commit** (C1 `dd659b3`); tài liệu này **không** tuyên bố
  PR/push đã xong, và không tự đánh dấu task `done` trong `agents/tasks.json`.
- Không tuyên bố trace/insights hoạt động trên mọi tổ hợp browser/transport; chỉ có fixture
  smoke trên profile sở hữu và một lần chạy MCP stdio thật.
- **Không** tuyên bố đã quan sát resource collection qua strict server mới: lần chạy live dùng
  bridge 18760 legacy, controller timeout có biên rồi báo `resources: unavailable`, không
  downgrade target. Các kết quả `resources observed` trước đó là lịch sử pre-strict.
- **Không** tuyên bố `cdp` có thể huỷ (cancel) một trace/stream đang chạy sau khi đã mất handle;
  đó là giới hạn đã biết và được mô tả trung thực, không phải tính năng đã có.
- Không tuyên bố parity đầy đủ với bất kỳ upstream nào; audit nguồn là static, **một phần**, và
  ma trận nguồn không phải bảng parity đầy đủ.
