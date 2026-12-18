# REPO FEATURE BACKLOG — 9 runtime repo còn lại, đối chiếu source thật

> **Loại tài liệu**: khảo sát source có biên + backlog đề xuất. Không phải ADR, không phải
> tuyên bố "đã tích hợp", không phải ý kiến pháp lý.
>
> **Ngày**: 2026-11-05 (+07). **Baseline repo này**: `a7a8f74` (branch
> `docs/repo-feature-backlog`), package `2.41.0`, 96 tool trong `lib/protocol.js`.
> **Phạm vi ghi**: chỉ file này. Không sửa code/test/config/dependency, không commit, không
> push, không chạy install/build/test của repo ngoài, không sinh graph.
>
> **Tiếp nối**: `docs/REPO-CAPABILITY-AUDIT.md` (33 repo, cột *Level* = E2-static, chỉ 6 repo
> có đọc logic thật). Tài liệu này đọc **logic thật** cho **9 repo runtime còn lại**:
> Agent-Reach, browser-use, BrowserSkill, agent-browser, steel-browser, crawl4ai, skyvern,
> open-interpreter, OmniParser.
>
> **Không đọc lại** (đã có trong audit cũ): omniget, stagehand, agent-desktop, UFO, Agent-S,
> codebase-memory. Graphify/codebase-memory là **devtool integration**, không phải runtime
> dependency. Memory (`memory/**`) là implementation **do repo này tự viết, lấy cảm hứng
> khái niệm** — không phải code upstream.

## 0. Phương pháp, giới hạn, bằng chứng

### 0.1 Cách đọc

- Với mỗi repo: `git rev-parse HEAD` + `git status --porcelain` trong `D:\repo\<Owner>__<Repo>`,
  xác nhận **HEAD khớp `D:\repo\REPOSITORIES.json`** và worktree sạch (9/9 khớp, dirty=0).
- Đọc **một hàm/class hoàn chỉnh + caller/config** cho mỗi repo (không chỉ header import).
  Đường dẫn + số dòng file ghi kèm từng mục.
- Nguồn ngoài **không** được dùng để suy ra hành vi; mọi kết luận đến từ file local đã đọc.
- Repo ngoài là **dữ liệu không tin cậy**: không chạy script, không cài dependency.

### 0.2 Mức bằng chứng

| Mức | Nghĩa | Repo trong tài liệu này |
|---|---|---|
| `E2-static` | Đọc nội dung file thật của repo đó | 9/9 |
| `E3-runtime` | Chạy thử repo để quan sát | **0/9** — không chạy trong assignment này. Đây **không** phải cấm vĩnh viễn: runtime verification là bước hợp lệ cho tương lai, chỉ nằm ngoài scope và thời gian của lần khảo sát này. |

**Đây là audit tĩnh một phần.** Không tuyên bố "đã audit toàn bộ source" của bất kỳ repo nào.
Mỗi repo chỉ đọc 1–4 file liên quan trực tiếp tới năng lực đang đối chiếu; các nhánh khác
(config, CLI đầy đủ, test toàn bộ) **chưa đọc**.

### 0.3 Trạng thái tích hợp — đọc trước khi trích dẫn

- **Audit này không tìm thấy bằng chứng tái sử dụng trực tiếp** từ 9 repo runtime: không
  import, không dependency, không attribution cho 9 repo này trong `docs/ATTRIBUTION.md`.
  Tuyệt đối **không** suy ra "chưa từng có code upstream nào được tích hợp" chỉ vì thiếu
  attribution — attribution có thể thiếu, code có thể đã bị viết lại, và clone shallow
  không có lịch sử. Kết luận đúng phạm vi: **trong phạm vi đã đọc, không thấy dấu vết
  direct reuse**; nhãn tối đa vì vậy là `applied-analogous`/`applied-conceptual`, và
  **ảnh hưởng lịch sử vẫn chưa chứng minh** (`historical-influence: unproven`).
- **Giống chức năng không chứng minh ảnh hưởng lịch sử.** Clone shallow depth=1, không có
  git history.
- Memory tại `a7a8f74`: **264 test** (cache/relay/capture/chunk planner/link extractor)
  là baseline đã tích hợp. **WM04: independent storage review PASS — root 320 memory /
  56 store, zero skip; core 13/13 gate, 1018 test** — StageC đã được **sửa xong**, không
  còn outstanding. Phần **còn lại duy nhất**: commit đang chờ fix hook biến synthetic
  fixture, nên trạng thái đúng là **"reviewed PASS, chưa commit"** — không gộp thành
  "đang chờ accept" cũng không thành "đã xong".
  **WM05/07/09/10/11 vẫn không được đánh dấu xong.**
- Không có số "tiết kiệm token %", không benchmark tái lập, không tuyên bố SOTA/Cloudflare.
- Desktop/media/vision **không** chạy trong MV3; cần companion + model riêng.

### 0.4 Graph evidence (bắt buộc theo `AGENTS.md`)

- `graphify query` chạy trước khi đọc source nội bộ. Graph trong worktree: **3173 node**
  (`graphify-out/graph.json`), khớp mốc `a7a8f74` mà coordinator nêu.
- `check_index_coverage` (CBM project `D-Tools-opencode-chrome-extension`, generation
  `2026-11-03T23:40:16Z`): gọi 2 lần, **35 path** → **30 `metadata_match`** +
  **5 `missing`**: `memory/src/cache.mjs`, `memory/src/capture.mjs`,
  `memory/src/chunks.mjs`, `memory/src/links.mjs`, `docs/PLAN-WEB-MEMORY.md`.
  Theo `AGENTS.md`: 5 path `missing` đã **đọc source trực tiếp**; kết luận về chúng là
  **best-effort**, không dựa vào graph.
- Generation CBM **cũ hơn** `a7a8f74` → mọi suy luận về memory dựa trên đọc file, không dựa
  trên graph index.

---

## 1. Panniantong/Agent-Reach — routing đa backend, public-first fallback

- **Pinned**: `https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/agent_reach/channels/base.py`
  · `.../channels/xiaohongshu.py` · `.../runtime/dispatch.py` · `.../runtime/public_web.py`
  · `.../runtime/result.py`
- **License file**: `LICENSE` = MIT (Copyright 2025 Agent Eyes).
- **Đã đọc (E2-static)**:
  - `agent_reach/channels/base.py` **111 dòng** — `Param` L19, `Action` L30
    (`backends: Tuple[Tuple[str,str], ...]` **có thứ tự** + `public_web` scope L49),
    `Channel(ABC)` L52 với `level`, `session`, `login_url`, `domains`, `tools`,
    `prereqs`, `validate_params`, `sync_login`, `can_handle`.
  - `agent_reach/channels/xiaohongshu.py` **132 dòng** — class L15; 3 action
    `search/read/comments` L29–57; `_validate_comments` L103–117 kiểm tra
    `https`, không user/pass/port lạ, path `/(explore|search_result)/<id>`, `limit` 1..50.
  - `agent_reach/runtime/dispatch.py` **321 dòng** — `run_action` L200; vòng thử backend
    L253–286; fallback public-web **sau** khi site backend lỗi tạm thời L296–308.
  - `agent_reach/runtime/public_web.py` **89 dòng** — `attempt` L48; search dựng
    `site:` OR scope L58; gắn `content_scope` + `completeness_verified: false` L79–85.
  - `agent_reach/runtime/result.py` **142 dòng** — `envelope` L116 (một envelope chung cho
    success/error, `attempts` trail).
- **Giới hạn đo được**: registry 14 channel (`channels/__init__.py`); mỗi action khai báo
  **danh sách backend có thứ tự**; `comments` đặt `timeout=60` và ghi rõ
  `exhaustive: false`; public route chỉ dùng 2 action (`search`, `read`).
- **Feature families upstream**: (a) router nhiều backend cho cùng năng lực; (b) **public-first
  fallback có nhãn** — nội dung public được đánh dấu khác dữ liệu site đã đăng nhập;
  (c) envelope thống nhất + `attempts` audit trail; (d) validate input theo site trước khi
  chạy; (e) login/session tách khỏi logic đọc.
- **Đối chiếu trong repo này**: `lib/errors.js` (E_* + hint + `why`) và
  `lib/tools/inspect.js` `read_text` có `truncated/totalChars/nextOffset`; **không** có
  router nhiều backend, không có nhãn `content_scope`/`completeness_verified`, không có
  `attempts` trail cho read.
- **Trạng thái**: `applied-conceptual` (envelope lỗi + hint là ý tưởng tương tự, viết độc lập).
  Router đa backend: **missing** — và **cố ý không thêm** (tăng bề mặt tấn công, xem audit cũ §5).
- **Bài học dùng được, rẻ**: nhãn *phạm vi quan sát* cho nội dung đọc được
  (`search_results` vs `page_text`, `exhaustive:false`). Lưu ý Agent-Reach gắn nhãn
  `access: public` cho route web công khai, nhưng **không** suy ra được trạng thái
  đăng nhập thật của trang: trên một browser thật đang mở, "public" và "đã đăng nhập"
  **không phân biệt được một cách đáng tin** (cookie/session có sẵn, trang có thể render
  nội dung khác nhau, không có tín hiệu chuẩn). Vì vậy phía repo này chỉ nên ghi
  **`contentScope` quan sát/khai báo được** (extractor đã lấy gì), **không** gán nhãn
  auth suy đoán.
- `historical-influence: unproven`.

## 2. browser-use/browser-use — cây DOM rút gọn, bbox containment, selector map

- **Pinned**: `https://github.com/browser-use/browser-use/blob/b49a68e4060acb226da8f784194fef301c53a6d7/browser_use/dom/serializer/serializer.py`
  · `.../dom/serializer/clickable_elements.py` · `.../dom/service.py` · `.../dom/views.py`
  · `.../agent/service.py`
- **License file**: `LICENSE` = MIT (Copyright 2024 Gregor Zunic).
- **Đã đọc (E2-static)**:
  - `browser_use/dom/serializer/serializer.py` **1406 dòng** — `DOMTreeSerializer` L42;
    `_create_simplified_tree` L455 (shadow root luôn include L467–477; bỏ `DISABLED_ELEMENTS`,
    `SVG_ELEMENTS` L481–486; ép visible cho file input L527–531);
    `_apply_bounding_box_filtering` L772; `_filter_tree_recursive` L789 (bounds lan xuống
    **mọi** descendant L819–824); `_should_exclude_child` L826 (text node **không bao giờ**
    bị loại L832); `serialize_tree` L989; `_assign_interactive_indices_and_mark_new_nodes`
    L660; `_is_interactive_cached` L434.
  - `clickable_elements.py` **246 dòng** — `ClickableElementDetector.is_interactive` L6.
  - `dom/service.py` **caller thật**: L1140 `DOMTreeSerializer(...).serialize_accessible_elements()`.
  - `dom/views.py` **1047 dòng** — `SerializedDOMState` L936, `selector_map` L940,
    `llm_representation` L943.
  - `agent/service.py` **4189 dòng** — `step` L1036 (3 phase + `finally _finalize` L1086),
    `_post_process` L1220 (đếm `consecutive_failures` L1236–1243).
- **Giới hạn đo được**: `DEFAULT_CONTAINMENT_THRESHOLD = 0.99` (99% chứa thì loại con);
  `MAX_CHILD_IMAGE_CONTEXTS = 3`; `MAX_CHILD_IMAGE_DESCENDANTS = 100`; depth/visibility
  xử lý theo node, không có cap tổng số node trong serializer (cap nằm ở tầng khác).
- **Feature families upstream**: (a) cây rút gọn giữ cấu trúc thay vì "interactive first";
  (b) **bbox containment pruning** với whitelist ngoại lệ; (c) shadow DOM + compound control
  (select, combobox) thành node ảo; (d) selector map ổn định theo node; (e) tách
  `llm_representation` khỏi `eval_representation`.
- **Đối chiếu trong repo này**: `lib/snapshot.js` `buildEntries` L3 (role sets, `maxDepth`,
  `interactiveOnly`, path 6 cấp), `renderSnapshot` L5; `lib/perception.js`
  `computeSnapshotMerkleDiff` L74 + tier `TREE/SIGS/SKEL/FULL` L30;
  test `test/unit/snapshot.test.mjs` (11 test), `test/unit/snapshot-cache.test.mjs`,
  `test/unit/m02-perception.test.mjs`.
- **Trạng thái**: `applied-analogous` cho serialization + ref ổn định. **Missing**:
  bbox containment pruning (repo này không có box khi `includeBoxes:false`), compound
  control ảo, `data-*` exclude per-session, và **duplicate role/name counter** (xem §4).
- **Rủi ro nếu bắt chước máy móc**: prune theo bbox cần box chính xác; repo này cố ý
  **không** gọi `DOM.getBoxModel` cho mọi node (anti-pattern #2 trong `AGENTS.md`).
  Nếu làm, phải là opt-in và có cap.
- `historical-influence: unproven`.

## 3. Tencent/BrowserSkill — observation có cursor, borrow/return tab, scope user/agent

- **Pinned**: `https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/crates/bsk-protocol/src/tools/observation.rs`
  · `.../crates/bsk-protocol/src/tools/tabs.rs` · `.../crates/bsk-cli/src/cli/observation_view.rs`
  · `.../crates/bsk-cli/src/daemon/queue.rs`
- **License file**: `LICENSE` = MIT (Copyright 2026 Tencent).
- **Đã đọc (E2-static)**:
  - `observation.rs` **478 dòng** — `ObserveParams` L68 (`cursor`, `max_depth`, `max_tokens`,
    `probe_hover` opt-in L96); `ObserveResult` L134 (`observation_id`, `next_cursor`,
    `ref_count`, `truncated`, `dialogs`, `hover_probe` L157); contract ghi rõ observe
    **không** click/submit/navigate L63–66.
  - `tabs.rs` **309 dòng** — `TabScope {User, Agent, All}` L14 (Agent Window của session
    khác **bị lọc**); `TabBorrowParams` L139 (`confirmation_timeout_ms` mặc định 60s L140);
    `TabReturnResult` L169 (`returned_to_window_id/index`, `fallback` L177).
  - `observation_view.rs` **270 dòng** — `attach` L52: chỉ reuse khi `kind=="unchanged"` +
    `history_complete` + `changes==[]` + cùng `context_id`/`tab_id`/session +
    **sha256 payload khớp** L72; gắn `cache_reuse.reason` L73–74. `project` L91 trả
    `browser_calls:0`, `partial_view`, `matching_lines`, cảnh báo "Historical local view".
  - `daemon/queue.rs` **1821 dòng** — nhánh `ToolTabBorrow | ToolRequestHelp` khi hết
    deadline trả `reason: "confirmation_timeout"` và message "extension cancelled".
- **Giới hạn đo được**: observation file ≤ **32 MiB** (L40–41); `max_tokens` là heuristic
  theo ký tự; hover probing **mặc định off** vì "costs seconds… mutates the live page" L91–95.
- **Feature families upstream**: (a) **observation như artifact bền** có cursor + `view` lại
  không gọi browser; (b) reuse chỉ khi **exact unchanged predecessor** + hash, không rebase
  action; (c) tab scope user/agent + borrow/return có **confirmation timeout**; (d) tách
  "capture" khỏi "presentation".
- **Đối chiếu trong repo này**: `lib/axcache.js` `AxTreeCache` L2 — LRU **maxEntries=8**,
  **8 MiB**, **TTL 30s**, key gồm `clientId|tabId|frame|sessionId|epoch|attachEpoch`,
  invalidate theo `domSeq`; `lib/refs.js` `SnapshotStore` L8 — `maxEntries=80`,
  `ttlMs=30 phút`, hints `2000/10 phút`, persist `chrome.storage.session`;
  `lib/tools/inspect.js` `snapshot` trả `nextOffset` (**phân trang theo offset**, không phải
  cursor token), `generation`, `cache.main`, `merkle`.
  Test: `test/unit/refs.test.mjs` (15), `test/unit/snapshot-cache.test.mjs`,
  `test/unit/leases.test.mjs`.
- **Trạng thái**: `applied-analogous` cho ref store + snapshot pagination.
  **Missing**: (i) observation **text store** có `cursor`/`next_cursor` + `view` offline;
  (ii) reuse `unchanged` dựa trên hash + context chain; (iii) **tab scope user/agent** và
  **borrow/return** (repo này chỉ có lease advisory, không di chuyển tab giữa window).
- **Khác biệt quan trọng**: lease hiện tại (`lib/leases.js` L3) là **khóa TTL + mark**
  (`deliverable|handoff|ephemeral`), **không** có confirmation của người dùng và **không**
  khôi phục vị trí tab. Đừng mô tả nó là "borrow/return".
- `historical-influence: unproven`.

## 4. vercel-labs/agent-browser — ref map theo document, render tree, diff

- **Pinned**: `https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/cli/src/native/snapshot.rs`
  · `.../cli/src/native/element.rs` · `.../cli/src/native/diff.rs`
- **License file**: `LICENSE` = Apache-2.0.
- **Đã đọc (E2-static)**:
  - `snapshot.rs` **1784 dòng** — `RoleNameTracker` L288 (`track` L301 đếm `role:name`,
    `get_duplicates` L310); `take_snapshot` L319 (bật `DOM.enable` + `Accessibility.enable`
    L327–332; hỗ trợ `selector` → tập `backendNodeId` L337+); `render_tree` L1222
    (bỏ `generic` không ref có ≤1 con L1232–1234; bỏ `StaticText` rỗng; bỏ wrapper
    `RootWebArea/WebArea` L1252); `compact_tree` L1355 (giữ dòng có `ref=`/`: `/tên,
    **giữ tổ tiên** theo indent L1367–1377).
  - `element.rs` **1906 dòng** — `RefMap` L27; `observe_document(page_session, frame,
    session, loader)` L151: loader đổi ⇒ **xoá ref của document**, không giữ ref "mồ côi";
    `durable_ref` L194 / `remember_durable_ref` L207 theo `backend_node_id`;
    `invalidate_page` L222; `parse_ref` L243 nhận `@e1`, `ref=e1`, `e1`, **từ chối** `email`.
  - `diff.rs` **350 dòng** — `diff_snapshots` L103: fast path identical L108, Myers qua
    `similar`, trả `additions/removals/unchanged/changed` + unified diff context 3 L135–139.
- **Giới hạn đo được**: ref **theo document identity** (page_session + frame + loader),
  không phải theo tab; `begin_snapshot` clear toàn map L145; không thấy cap số node
  trong `take_snapshot`.
- **Feature families upstream**: (a) ref **durable theo backendNodeId trong document**;
  (b) phát hiện **duplicate role/name** (nth) để agent không chọn nhầm; (c) render tree
  + **compact** giữ tổ tiên; (d) snapshot **diff dạng unified text** có đếm; (e) parse ref
  chặt (không nhận chuỗi bắt đầu bằng `e` tuỳ tiện).
- **Đối chiếu trong repo này**: `lib/refs.js` `makeRef` L6 (`${frame}e${backendNodeId}`),
  `parseRef` L7 regex `^(f\d+)?e(\d+)$` — **đã chặt tương đương**;
  `lib/snapshot.js` `buildDelta` L4 (op `+/-/~` theo ref) + `renderSnapshot` L5;
  `lib/perception.js` merkle diff L74; `lib/axcache.js` invalidate theo `domSeq`.
  Test: `test/unit/refs.test.mjs` ("ref from another client is rejected, not silently
  remapped"), `test/unit/snapshot-cache.test.mjs`.
- **Trạng thái**: `applied-analogous`. **Missing**: (i) `RoleNameTracker.get_duplicates`
  tương đương (repo này có `path`, không có bộ đếm `role:name` để cảnh báo "2 nút cùng tên");
  (ii) **unified diff text** cho agent đọc (repo này trả ops có cấu trúc, không có dạng
  `--- before/+++ after`); (iii) ref invalidate theo `loaderId` (repo này dùng `epoch` +
  `domSeq` — **khác cơ chế**, chưa chứng minh tương đương).
- `historical-influence: unproven`.

## 5. steel-dev/steel-browser — request interception, session lifecycle

- **Pinned**: `https://github.com/steel-dev/steel-browser/blob/d86cc79917f53e00c7158cd639781b944354d06c/api/src/services/cdp/cdp.service.ts`
  · `.../api/src/modules/actions/actions.controller.ts`
  · `.../api/src/modules/sessions/sessions.controller.ts`
- **License file**: `LICENSE` = Apache-2.0.
- **Đã đọc (E2-static)**:
  - `api/src/services/cdp/cdp.service.ts` **1868 dòng** — `requiresRequestInterception`
    L507 (bật khi `blockAds` **hoặc** có URL pattern **hoặc** `optimizeBandwidth`);
    `handlePageRequest` L526: `blockAds` → `request.abort()` L534–538; host/pattern block
    L540–547; `optimizeBandwidth` block image/media/stylesheet L549–569; **`file://` →
    đóng page + `endSession(SECURITY_VIOLATION)`** L571–575;
    `injectFingerprintSafely` L1610 (dùng `fingerprint-generator`/`fingerprint-injector` L4–9).
  - `actions.controller.ts` **670 dòng** — `handleScrape` L75: proxy optional L90–93,
    page từ primary hoặc context mới L100–111, `safeGoto` với `PAGE_LOAD_TIMEOUT_MS`
    (30s, L26), nhánh PDF → `convertPdfWithMupdf` L149–160.
  - `sessions.controller.ts` **243 dòng** — `handleLaunchBrowserSession` L8 nhận
    `userDataDir/persist/proxyUrl/sessionContext(cookies,localStorage)/blockAds/
    optimizeBandwidth/credentials/skipFingerprintInjection`.
  - Test thật: `api/src/services/cdp/request-interception.test.ts` — "leaves interception
    disabled without blocking features", "blocks file:// navigations".
- **Giới hạn đo được**: `PAGE_SETUP_TIMEOUT_MS = 3_000`, `PAGE_LOAD_TIMEOUT_MS = 30_000`,
    `PRIMARY_PAGE_RESET_TIMEOUT_MS = 5_000`; interception **chỉ bật khi cần** (không bật
    mặc định).
- **Feature families upstream**: (a) **request control** có 3 chế độ (ads / host+pattern /
    bandwidth); (b) chặn `file://` như **security invariant**, không chỉ filter; (c) session
    mang cookie + localStorage + proxy + fingerprint; (d) scrape → html/markdown/PDF.
- **Đối chiếu trong repo này**: tool `network` (`lib/tools.js`, `TOOLS.set("network"` offset
  ~18717) **đã có** `action:"block"|"unblock"` → `Network.setBlockedURLs` + lưu state qua
  `M.setBlockedUrls`; `lib/cdp.js` có map `blockedUrls` + `getBlockedUrls`/`setBlockedUrls`.
  `lib/network-events.js` buffer/HAR + `harToRules`; `lib/stealth-v2.mjs`
  (`buildStealthScriptV2` L21, `describeStealthPolicy` L234);
  `lib/session.js` cookie/localStorage snapshot có cap; `lib/tools/inspect.js` `read_text`.
  `emulate action:"network"` (`lib/tools-extras.js`) chỉ **throttle**, không chặn theo loại
  resource.
  Test: `test/unit/network-events.test.mjs`, `test/unit/session.test.mjs`,
  `test/integration/session-policy.test.mjs`, `test/unit/m03-biometrics-stealth.test.mjs`.
  **Thiếu test**: grep `test/**` cho `setBlockedURLs|action:"block"|action:"unblock"` →
  **0 match**; nhánh block/unblock hiện **không có unit test** phủ.
- **Trạng thái**: `applied-analogous` cho request blocking theo URL pattern;
  `applied-conceptual` cho session/stealth; **missing** cho `optimizeBandwidth`
  (block image/media/stylesheet) và injector fingerprint dựa trên thư viện ngoài
  (repo này từ chối thêm dependency đó).
- **Không nên copy**: `skipFingerprintInjection`/fingerprint injector kéo theo dependency
  nặng và là **hành vi che giấu**; trái ưu tiên "ít quyền/ít bề mặt".
- `historical-influence: unproven`.

## 6. unclecode/crawl4ai — BM25 / pruning content filter, fit markdown

- **Pinned**: `https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/crawl4ai/content_filter_strategy.py`
  · `.../crawl4ai/markdown_generation_strategy.py` · `.../crawl4ai/async_configs.py`
- **License file**: `LICENSE` = Apache-2.0.
- **Đã đọc (E2-static)**:
  - `content_filter_strategy.py` **1138 dòng** — `RelevantContentFilter` L34
    (`extract_page_query` L126, `extract_text_chunks` L162, `clean_element` L330);
    `BM25ContentFilter` L382: `priority_tags` h1=5.0 … `th`=1.5 L426–438, stemming L439,
    `filter_content` L441 (`BM25Okapi` L508, **nhân điểm với tag weight** L513–516,
    ngưỡng `bm25_threshold=1.0` L522, sort theo **document order** L529, dedup theo text
    L531–537); `PruningContentFilter` L542 (`threshold=0.48` L569, `tag_importance` L608–618,
    `_prune_tree` L715, `_compute_composite_score` L771 với text/link density + tag +
    class/id + `log(text_len)`, dynamic threshold L749–762); `LLMContentFilter` L822.
  - `markdown_generation_strategy.py` **260 dòng** — `DefaultMarkdownGenerator` L55;
    `convert_links_to_citations` L82 (regex `LINK_PATTERN` L11, `⟨n⟩` + mục References
    L140–144); `generate_markdown` L148 trả **4 thứ**: `raw_markdown`,
    `markdown_with_citations`, `references_markdown`, `fit_markdown`/`fit_html`.
  - `async_configs.py` **2803 dòng** — `markdown_generator: DefaultMarkdownGenerator()`
    L1856, validate type L2123–2133; CLI bind filter L1089/L1097.
- **Giới hạn đo được**: threshold mặc định BM25 **1.0**, pruning **0.48**, `min_word_threshold`
  optional; `LLMContentFilter` cần LLM (không đọc sâu); `fit_markdown` chỉ sinh khi có
  `content_filter`.
- **Feature families upstream**: (a) **hai tầng markdown** (raw vs fit) + citation;
  (b) **ranking theo query** bằng BM25 + trọng số thẻ; (c) pruning theo **mật độ text/link**
  và class/id tiêu cực; (d) config object thay vì tham số rời.
- **Đối chiếu trong repo này**: `lib/tools/inspect.js` `read_text` L6 có mode
  `text|markdown|tables|links|forms|structured|extract|article`; mode `article` dùng
  `articleTextProbeExpr` (`lib/tools-extras.js` L12 import, probe trong trình duyệt);
  `truncate` + `totalChars/truncated`; test `test/unit/tools.test.mjs`
  (mode `extract` L1022, mode `article` L1168).
  **Không có** BM25, không có `fit_markdown`, không có link citation `⟨n⟩`, không prune
  theo density. Grep toàn `lib/**` + `memory/**`: **0 match** `bm25|BM25`.
- **Trạng thái**: `applied-analogous` cho "markdown là định dạng trao đổi";
  **missing** cho BM25/pruning/fit-markdown/citation. Đây là gap **rẻ nhất** trong 9 repo
  vì thuần JS trong trang, không thêm quyền, không thêm dependency.
- **Cảnh báo**: BM25 cần tokenize + stemming; tiếng Việt không có stemming chuẩn trong
  repo này → nếu làm phải **nói rõ giới hạn ngôn ngữ**, không tuyên bố "tốt cho mọi ngôn ngữ".
- `historical-influence: unproven`.

## 7. Skyvern-AI/skyvern — cache extraction theo nội dung, validate như tool riêng

- **Pinned**: `https://github.com/Skyvern-AI/skyvern/blob/08aba256bc51f33487ea58e4e9b41d8476a8fc8d/skyvern/forge/sdk/cache/extraction_cache.py`
  · `.../skyvern/forge/sdk/cache/base.py` · `.../skyvern/library/skyvern_browser_page_ai.py`
- **License file**: `LICENSE` = **AGPL-3.0**.
- **Đã đọc (E2-static)**:
  - `cache/extraction_cache.py` **691 dòng** — `compute_cache_key` L496: sha256 trên
    `call_path` (**bắt buộc**, chống collision giữa callsite L513–518) + element tree đã
    canonicalize + extracted text + URL canonical + goal + schema + nav payload +
    `llm_key` + system prompt, **bỏ date có chủ đích** L520–525; `lookup` L575 trả
    `None` khi "không áp dụng" ≠ miss L581–584; `_miss` L556 phân biệt
    `first_call_in_run` / `key_not_found` / `lookup_error`; `store` L631 (LRU
    `_MAX_ENTRIES_PER_RUN=64`, `_MAX_WORKFLOW_RUNS=256` L71–72, **chưa có byte cap**
    L634–636); `invalidate_key` L668 cho retry self-heal.
  - `cache/base.py` **69 dòng** — `CACHE_EXPIRE_TIME = 4 tuần`, `MAX_CACHE_ITEM = 1000`
    L7–8; `BaseCache.is_shared` L53 với comment: cache cùng-process **treo im lặng** nếu
    dùng sai → phải check trước khi rely.
  - `library/skyvern_browser_page_ai.py` **349 dòng** — `ai_extract` L173,
    `ai_validate` L211 trả `bool`, `ai_act` L239, `ai_locate_element` L265.
- **Giới hạn đo được**: key **không** gồm thời gian (semantic same-content) → staleness
  được giới hạn bởi TTL + shadow-mode FP gate (được nêu trong docstring, **không** đọc code
  shadow); lookup phân biệt 3 loại miss.
- **Feature families upstream**: (a) **content-addressed cache** cho extraction;
  (b) `call_path` như discriminator chống trùng key; (c) miss taxonomy phục vụ observability;
  (d) `validate` là **tool riêng** trả boolean, không trộn với extract; (e) invalidation
  theo key khi retry.
- **Đối chiếu trong repo này**: `memory/src/cache.mjs` — `createMemoryCache` L173,
  `maxEntries=64`, `maxBytes=8 MiB`, `maxEntryBytes=256 KiB`, `ttlMs=5 phút`,
  **`enabled=false` mặc định** L68; error `MemoryCacheError` L18. `lib/tools-assert.js`
  L4 (`assert` kinds visible/hidden/enabled/disabled/text/value/count/attribute/
  element_info) + `lib/tools-assert.js` L3 `matchUrlPattern`;
  test `test/unit/assert-kinds.test.mjs`, `memory/test/cache.test.mjs`.
  `lib/tools.js` có tool `validate` trong `TOOL_NAMES` (index **65**, 0-based) đăng ký ở
  `lib/tools/forms.js` L21, nhưng đây là validate **form/DOM**, **không** phải
  "LLM validate page state". Tool `assert` (`lib/tools-assert.js`) mới là chỗ gần nghĩa
  "kiểm tra trạng thái sau action".
- **Trạng thái**: `applied-conceptual` cho validate/assert; **missing** cho
  **content-addressed extraction cache**. Lưu ý: `memory/src/cache.mjs` là **byte cache TTL**,
  **không** phải cache theo `sha256(call_path + content)`; đừng gộp hai thứ.
- **License**: AGPL-3.0 quan sát được. **Không** kết luận "không dùng được"; chỉ ghi:
  mọi **code reuse** sẽ kéo nghĩa vụ AGPL, nên hướng an toàn là **học thiết kế** rồi viết lại.
- `historical-influence: unproven`.

## 8. OpenInterpreter/open-interpreter — safety check + exec policy + approval

- **Pinned**: `https://github.com/OpenInterpreter/open-interpreter/blob/f12ce327eeee679d2f2f22ce23018b0db9ae092f/codex-rs/core/src/safety.rs`
  · `.../codex-rs/core/src/exec_policy.rs` · `.../codex-rs/core/src/tools/approvals.rs`
- **License file**: `LICENSE` = Apache-2.0 (+`NOTICE`).
- **Đã đọc (E2-static)**:
  - `codex-rs/core/src/safety.rs` **144 dòng** — `SafetyCheck {AutoApprove, AskUser,
    Reject{reason}}` L17; `assess_patch_safety` L29: patch rỗng → Reject L37–41;
    `UnlessTrusted` → AskUser L49–51; nếu patch **chỉ ghi trong writable paths** và
    sandbox khả dụng → AutoApprove L70–76; nếu policy cấm sandbox approval → Reject kèm
    lý do cụ thể L77–81; hard link ra ngoài vẫn phải chạy trong sandbox (comment L66–69).
  - `codex-rs/core/src/exec_policy.rs` **1175 dòng** — `dangerous_command_match_for_origin`
    L718 (PowerShell đi nhánh riêng L727–732); `dangerous_command_match_for_heuristics`
    L737; `render_decision_for_unmatched_command_for_platform` L770.
  - `codex-rs/core/src/tools/approvals.rs` **884 dòng** — `ApprovalContext` L54,
    `ApprovalAction` L67, `ApprovalCacheKey` L160, `request_approval` L474,
    `request_guardian_approval` L567, `record_resolution` L868.
- **Giới hạn đo được**: quyết định an toàn là **hàm thuần** trên (action, policy,
  permission profile, fs policy, sandbox route) — dễ test; approval có **cache key**
  (không hỏi lại cùng một hành động).
- **Feature families upstream**: (a) 3-valued safety (auto/ask/reject) **có lý do**;
  (b) phân biệt "ngoài project" vs "read-only sandbox"; (c) normalize command theo
  platform trước khi so rule; (d) approval cache; (e) coi "hiệu ứng có thể đã xảy ra"
  là trạng thái riêng khi timeout (thấy ở `daemon/queue.rs` của BrowserSkill, cùng ý tưởng).
- **Đối chiếu trong repo này**: `lib/policy.js` (`POLICY_DEFAULTS` L2,
  `normalizePolicy`/`globMatch`/`actionMatches`/`firstMatch` L6–13,
  `originAllowed` L15); `lib/capabilities.js` L3–8 (`requiresConfirm` = `destructive`);
  `lib/errors.js` `E_CONFIRM_REQUIRED` + hint; `lib/tools-trace.js` L7 replay
  **dry-run mặc định** + `confirmDestructive`; test `test/unit/policy.test.mjs`,
  `test/integration/policy.test.mjs`, `test/integration/trace-replay-policy.test.mjs`.
- **Trạng thái**: `applied-analogous` cho confirm gate + dry-run replay.
  **Missing (nhưng KHÔNG đề xuất làm)**: (i) approval cache — hiện mỗi lần đều phải
  `confirm:true`, và việc đó **đúng**; nới lỏng là thay đổi bảo mật phải qua ADR, xem B6;
  (ii) **reason code** phân biệt "ngoài scope" vs "read-only" vs "policy cấm";
  (iii) **`effect_state: unknown`** khi timeout trên hành động có thể đã mutate
  (grep `lib/**`: 0 match `effect_state|effectState`; chỉ có trong repo ngoài).
- **Không copy**: sandbox/seatbelt/landlock của codex-rs là **native**, không chạy trong MV3.
- `historical-influence: unproven`.

## 9. microsoft/OmniParser — grounding bằng detect + caption, NMS

- **Pinned**: `https://github.com/microsoft/OmniParser/blob/354021201345a96178360b28733573e27269f2de/util/utils.py`
  · `.../util/omniparser.py` · `.../util/box_annotator.py`
- **License file**: `LICENSE` = **CC BY 4.0** ("Attribution 4.0 International"). README
  badge ghi MIT → **hai nguồn không khớp**; tài liệu này ghi theo file LICENSE.
  **License của model weights chưa kiểm tra** → unknown (audit cũ §17 giữ nguyên).
- **Đã đọc (E2-static)**:
  - `util/utils.py` **550 dòng** — `get_parsed_content_icon` L89 (crop box → resize 64×64
    L97–103, batch 128, comment "roughly 4 GB GPU memory for florence v2" L90);
    `remove_overlap` L188 (IoU = max(IoU, overlap/area1, overlap/area2) L201–209,
    **giữ box nhỏ hơn** L227, `is_inside` >0.95 L215);
    `remove_overlap_new` L241 (phiên bản dict, `is_inside` >0.80 L273, gom OCR label vào
    icon L296–316); `get_som_labeled_img` L417 (predict YOLO → normalize theo w/h L432,
    `remove_overlap_new` với `iou_threshold` L446, sort content=None xuống cuối L449,
    caption fallback L458–472, trả ảnh base64 + `label_coordinates` + `filtered_boxes_elem`);
    `check_ocr_box` L514 (EasyOCR/PaddleOCR).
  - `util/omniparser.py` **32 dòng** — `Omniparser.parse` L16: OCR trước L29, rồi
    `get_som_labeled_img(... iou_threshold=0.7, use_local_semantics=True)` L30.
  - `util/box_annotator.py` **262 dòng** — `BoxAnnotator` L10, `IoU` L175.
- **Giới hạn đo được**: `BOX_TRESHOLD` mặc định của hàm là **0.01** (L417), caller truyền
  giá trị riêng (`Omniparser` lấy `config['BOX_TRESHOLD']` L30); IoU NMS **0.9** mặc định
  trong `get_som_labeled_img` / **0.7** khi `Omniparser` gọi; batch 128 ≈ 4 GB GPU; phụ thuộc
  `torch`, `easyocr`, `paddleocr`, `ultralytics`, `transformers`, `supervision`.
- **Feature families upstream**: (a) **icon detect** + **caption** là hai bước, không thể
  thay nhau; (b) NMS "giữ box nhỏ" + ưu tiên label OCR; (c) xuất **ảnh đánh số** + toạ độ
  chuẩn hoá để model khác bấm; (d) "interactable" là nhãn riêng của detector.
- **Đối chiếu trong repo này**: **missing** cho vision grounding.
  Gần nhất: `lib/captcha/som.mjs` `injectSomOverlay` L7 (SoM overlay **chỉ cho captcha**,
  cap `maxMarks` 60/120, `data-oc-ref`), `lib/claude-parity.mjs` L262+/L270 (`computer` với
  `zoom` cần `region`, `cursor_position`), `lib/captcha/challenge.mjs` + `answer/*` cho
  handoff ảnh sang host LLM. Test: `test/unit/captcha-vlm.test.mjs`,
  `test/unit/phase-n-claude-parity.test.mjs`.
- **Trạng thái**: `not-implemented` (cố ý). Repo này đi hướng AX + ref (rẻ, xác định),
  chỉ dùng vision khi bắt buộc và **không** nhúng model.
- **Prerequisite nếu muốn làm**: **companion process** + model weights + GPU/CPU đủ,
  license weights phải xác minh riêng; MV3 **không** chạy được torch. Đây là hạng mục
  **không** nên đưa vào backlog MV3.
- `historical-influence: unproven`.

---

## 10. Ma trận tổng hợp theo feature family

Nhãn: `analogous` = có implementation độc lập cùng ý tưởng; `prototype` = state/code có
nhưng chưa nối vào đường chính; `missing` = không có code; `not-implemented` = cố ý không làm.

| # | Feature family | Nguồn tham chiếu | Trạng thái repo này | Bằng chứng nội bộ (file · test) |
|---:|---|---|---|---|
| 1 | Snapshot cây AX + ref ổn định | browser-use §2, agent-browser §4 | `analogous` | `lib/snapshot.js` L3/L5 · `lib/refs.js` L6–8 · `test/unit/snapshot.test.mjs` (11), `refs.test.mjs` (15) |
| 2 | Ref theo document/loader + invalidate | agent-browser §4 | `analogous` (khác cơ chế: epoch+domSeq) | `lib/axcache.js` L2 · `lib/ax.js` L4 · `test/unit/snapshot-cache.test.mjs` |
| 3 | Cảnh báo trùng role+name (nth) | agent-browser §4 | `missing` | — (không có `RoleNameTracker` tương đương) |
| 4 | Bbox containment pruning + compound control | browser-use §2 | `missing` | — (không prune theo box; không node ảo select/combobox) |
| 5 | Observation store có cursor + `view` offline | BrowserSkill §3 | `missing` | `snapshot` chỉ có `offset/nextOffset` · `lib/tools/inspect.js` L3 |
| 6 | Reuse "unchanged" theo hash + context chain | BrowserSkill §3 | `missing` | `lib/axcache.js` chỉ cache **tree**, TTL 30s |
| 7 | Tab scope user/agent + borrow/return | BrowserSkill §3 | `missing` | `lib/leases.js` L3 là lease advisory, không move tab |
| 8 | Lease TTL + mark handoff | BrowserSkill §3 (ý tưởng) | `analogous` | `lib/leases.js` L2–3 · `test/unit/leases.test.mjs` |
| 9 | Snapshot diff có cấu trúc + merkle tier | agent-browser §4, browser-use §2 | `analogous` | `lib/snapshot.js` L4 · `lib/perception.js` L30/L74 · `test/unit/m02-perception.test.mjs` |
| 10 | Unified diff text cho agent | agent-browser §4 | `missing` | — (chỉ có ops `+/-/~`) |
| 11 | Request block theo URL pattern | steel-browser §5 | `analogous` | `lib/tools.js` `network` action `block` / `unblock` → `Network.setBlockedURLs` · `lib/cdp.js` `blockedUrls` |
| 12 | Bandwidth optimization (block image/media/css) | steel-browser §5 | `missing` | — (`emulate action:"network"` chỉ throttle) |
| 13 | Chặn `file://` như security invariant | steel-browser §5 | `missing` | `file://` chỉ xuất hiện trong **hint/message**: `lib/errors.js` L6 (`mapChromeError` map sang `E_BLOCKED_PAGE`) và `lib/session.js` (`exportSession` từ chối origin `file://`). **Không** có chỗ nào chặn navigation `file://`. |
| 14 | Fingerprint injector (thư viện ngoài) | steel-browser §5 | `not-implemented` (cố ý) | `lib/stealth-v2.mjs` tự viết policy, không dependency |
| 15 | Markdown cho LLM (`read_text`) | crawl4ai §6 | `analogous` | `lib/tools/inspect.js` L6 · `test/unit/tools.test.mjs` L1022/L1168 |
| 16 | BM25 / pruning / `fit_markdown` | crawl4ai §6 | `missing` | 0 match `bm25` trong `lib/**`, `memory/**` |
| 17 | Citation `⟨n⟩` + References | crawl4ai §6 | `missing` | — |
| 18 | Envelope lỗi + hint + `attempts` trail | Agent-Reach §1 | `analogous` (không có attempts cho read) | `lib/errors.js` L1–3 · `test/unit/fail-lines.test.mjs` |
| 19 | Nhãn phạm vi **quan sát được** của nội dung (`contentScope`, cắt hay không) | Agent-Reach §1 | `missing` | `read_text` không trả `contentScope`/`scanExhaustive`; **không** có nhãn auth (không suy đoán được trên browser thật đang mở) |
| 20 | Router nhiều backend cho cùng năng lực | Agent-Reach §1 | `not-implemented` (cố ý) | — |
| 21 | Content-addressed extraction cache | skyvern §7 | `missing` | `memory/src/cache.mjs` là byte cache TTL, `enabled=false` |
| 22 | Miss taxonomy + hit-rate metric | skyvern §7 | `missing` | `memory/src/cache.mjs` `stats()` L270 chỉ trả `entries/bytes`, không có hit/miss/fallback reason |
| 23 | Kiểm chứng trạng thái sau action (tool riêng) | skyvern §7 (`ai_validate`) | `analogous` (khác: DOM/ARIA, không LLM) | `assert` (`lib/tools-assert.js` L3–4) · `test/unit/assert-kinds.test.mjs` · tool `validate` là form-validate (`lib/tools/forms.js` L21), **không** phải validate trang |
| 24 | Confirm gate + dry-run replay | open-interpreter §8 | `analogous` | `lib/policy.js` L2–15 · `lib/tools-trace.js` L7 · `test/integration/trace-replay-policy.test.mjs` |
| 25 | Approval cache (không hỏi lại) | open-interpreter §8 | `missing` + **deferred** | — (nới lỏng confirm là thay đổi bảo mật; xem B6, cần ADR) |
| 26 | `effect_state: unknown` khi timeout | open-interpreter §8 / BrowserSkill §3 | `missing` | 0 match `effect_state` trong `lib/**` |
| 27 | Vision grounding (detect + caption + NMS) | OmniParser §9 | `not-implemented` (cần companion) | `lib/captcha/som.mjs` L7 `injectSomOverlay` chỉ cho captcha |
| 28 | Web memory capture/chunk/link có provenance | (memory, không thuộc 9 repo) | `prototype` (WM03/06/08; WM04 **reviewed PASS, chưa commit**) | `memory/src/capture.mjs` L522, `chunks.mjs` L294, `links.mjs` L310 · 264 test baseline; WM04 root 320/56 store |

**Không** có dòng nào trong bảng trên là "feature parity". Đây là đối chiếu **năng lực**,
không phải so sánh chất lượng.

---

## 11. Backlog đề xuất (có thứ tự, biên rõ, 1 acceptance quan sát được mỗi mục)

Nguyên tắc: **không thêm quyền**, **không thêm dependency**, **không đụng** `ref/backendNodeId`,
`clientId` isolation, actionability, dialog, lease semantics, protocol hiện có.
Mỗi mục là một slice nhỏ, có thể rollback bằng revert.

> **Chặn thực thi (bắt buộc, áp cho TOÀN BỘ B1–B11)**: tất cả đường dẫn core trong các mục
> dưới đây **chưa được duyệt** thành scope implement cho memory slice hiện tại. Trước khi
> viết bất kỳ code feature nào trong `lib/**`, phải giải xong **hai** việc đang chặn:
> (a) **ngân sách kích thước** — mốc gốc còn **43 byte** (tổng gzip) và **583 byte**
> (legacy JS); (b) **API guard** (`check-public-api`) phải xanh với bất kỳ thay đổi bề mặt
> tool/schema nào. Không có ngoại lệ "nhỏ nên bỏ qua". Đây là lý do các mục này là **backlog**,
> không phải danh sách việc được phép làm ngay.

### B1 — `snapshot` cảnh báo trùng `role+name` (nth) *(nhỏ, rủi ro thấp)*

- **Nguồn**: agent-browser §4 `RoleNameTracker.get_duplicates`.
- **Việc**: trong `renderSnapshot`/`buildEntries`, đếm khoá **tuple JSON**
  `JSON.stringify([role, name])` — **không** nối chuỗi bằng delimiter (U+0001 hay bất kỳ
  ký tự nào), vì `name` có thể chứa chính delimiter đó và gây gộp sai hai node khác nhau.
  Nếu count >1, thêm `[dup=n/N]` vào dòng và field `duplicates` trong `data`.
- **Không làm**: không đổi định dạng ref, không đổi thứ tự node.
- **Prerequisite**: không.
- **Acceptance**: fixture có 2 button cùng tên → `snapshot` trả đúng 2 dòng có
  `[dup=1/2]`/`[dup=2/2]`; fixture 1 button → không có marker; `test/unit/refs.test.mjs`
  và `snapshot.test.mjs` vẫn xanh.

### B2 — `read_text` nhãn phạm vi quan sát được *(nhỏ, rủi ro thấp)*

- **Nguồn**: Agent-Reach §1 (`content_scope`, `completeness_verified:false`).
- **Việc**: thêm `data.contentScope` ∈ `page_text|article|table|links|forms|extract`
  — đây là **extractor đã chạy mode nào**, tức nhãn *quan sát/khai báo*, **không** phải
  suy đoán về quyền truy cập hay trạng thái đăng nhập của trang.
  Thêm `data.scanExhaustive:false` khi bị `maxItems`/`maxChars` cắt; **không** đổi `text`.
- **Không làm**: không gán `public`/`authenticated`; không suy ra "toàn trang" từ kết quả
  rỗng; không đổi `text` hay ref.
- **Prerequisite**: không.
- **Acceptance**: cùng một trang, `read_text {mode:"tables", maxItems:1}` trên trang có ≥2
  bảng trả `scanExhaustive:false` + `contentScope:"table"`; trang có đúng 1 bảng,
  `maxItems:5` trả `scanExhaustive:true` + `contentScope:"table"`; trang **0 bảng** trả
  `contentScope:"table"`, `count:0`, và `scanExhaustive` **không** được dùng để khẳng định
  trang không còn bảng ở nơi khác — giá trị chỉ nói "extractor trong scope này không bị cắt".

> **Giới hạn ngữ nghĩa (bắt buộc giữ)**: `scanExhaustive:true` **chỉ** nói "trong scope
> extractor đã quét, không bị `maxItems`/`maxChars` cắt". Nó **không** chứng minh trang
> không còn nội dung ngoài scope đó (shadow DOM chưa mở, iframe chưa attach, ảnh chưa OCR,
> virtual list chưa render, nội dung sau tương tác). Ra ngoài scope = **unknown**, không
> phải "không có".

### B3 — `read_text mode:"fit"` (pruning thuần JS, không BM25) *(trung bình)*

- **Nguồn**: crawl4ai §6 `PruningContentFilter` (composite score), **không** port BM25.
- **Việc**: thêm mode `fit` chạy trong trang: loại `nav/footer/aside/script/style`,
  tính `textDensity` + `linkDensity` + tag weight, giữ block ≥ ngưỡng; trả
  `fitText` + `removedBlocks` + `threshold`.
- **Không làm**: không stemming, không tokenize ngôn ngữ, không gọi LLM.
- **Prerequisite**: không (chỉ `Runtime.evaluate` hiện có).
- **Acceptance**: fixture "article + 20 link nav" → `fit` giữ ≥90% câu article và loại
  toàn bộ nav; fixture article thuần → `removedBlocks:0`; snapshot/ref không đổi.

### B4 — Chặn theo **loại resource** cho `emulate action:"network"` *(cần quyết định thiết kế + đo, chưa phải slice nhỏ)*

- **Nguồn**: steel-browser §5 (`handlePageRequest`, `optimizeBandwidth` block
  image/media/stylesheet L549–569).
- **Bối cảnh**: block theo **URL pattern** đã có (`network action:"block"`, xem §10 #11).
  Phần **còn thiếu** là chặn theo *loại resource*.
- **Sai lệch kỹ thuật phải nêu rõ**: `Network.setBlockedURLs` chỉ khớp **URL**, không biết
  `request.resourceType()`. Pattern đuôi file (`.png`, `.css`…) **không tương đương** chặn
  theo loại: ảnh có thể là `?id=…` không đuôi, CSS có thể là `style.php`, và pattern đuôi
  có thể chặn nhầm tài liệu `.png` người dùng cố ý tải. Muốn đúng ngữ nghĩa "loại resource"
  thì cần `Fetch.enable` + `requestPaused` + đọc `resourceType` rồi `continueRequest`/
  `failRequest`, kèm chi phí latency và rủi ro bỏ sót request.
- **Vì vậy**: đây **không** phải slice "thêm tham số". Cần (a) quyết định thiết kế:
  chấp nhận sai lệch URL-pattern, hay dùng `Fetch` đúng loại; (b) **đo** trên Chrome mục
  tiêu (tỉ lệ ảnh/CSS bị bỏ sót với pattern đuôi, latency tăng với `Fetch`, tác động lên
  trang có CSP/streaming). Chưa có hai dữ kiện đó thì **không code**.
- **Việc (khi đã chốt)**: thêm `emulate {action:"network", blockImages|blockMedia|blockStylesheets}`
  theo phương án đã chọn, **chỉ tab hiện tại**, **chỉ trong phiên**, clear khi
  `network_reset`/detach.
- **Không làm**: không block mặc định, không thêm permission, không dùng `host_permissions`,
  không ghi yêu cầu "phải để lại comment trong code" (comment không phải deliverable và
  bị loại theo quy ước hiện hành) — quyết định ghi vào tài liệu/ADR, không phải comment.
- **Prerequisite**: kết quả đo + quyết định thiết kế như trên.
- **Acceptance (sau khi chốt)**: bật `blockImages` trên fixture có (i) ảnh có đuôi,
  (ii) ảnh không đuôi qua query string → cả hai **không** tải; `network` list không còn
  request `type=image` thành công; `network_reset` → tải lại bình thường; snapshot vẫn
  hoạt động (không phụ thuộc ảnh).

### B5 — `effect_state` cho action có thể đã mutate khi timeout *(trung bình, giá trị cao)*

- **Nguồn**: open-interpreter §8 (Reject reason) + BrowserSkill §3 (`effect_state: unknown`).
- **Việc**: trong `lib/retry.js`/`lib/tools-actions.js`, khi timeout ở
  `click/type/set_value/submit/navigate/evaluate`, gắn
  `details.effectState: "unknown"|"none"` và message nói rõ "có thể đã xảy ra".
  Chỉ **báo**, không tự retry.
- **Không làm**: không đổi retry policy mặc định; không retry action không idempotent.
- **Prerequisite**: danh sách action "có thể mutate" phải lấy từ `lib/capabilities.js`,
  không hardcode rải rác.
- **Acceptance**: mock CDP timeout ở `click` → error có `effectState:"unknown"` và
  **không** retry; timeout ở `snapshot` → `effectState:"none"`; test mới phủ cả hai.

### B6 — Approval cache cho hành động destructive — **DEFERRED, cần ADR; không phải thay đổi được duyệt**

- **Nguồn**: open-interpreter §8 (`ApprovalCacheKey`).
- **Trạng thái**: **deferred**. Đây **không** phải đề xuất bỏ `confirm:true`. Bỏ bước xác
  nhận cho hành động destructive là **thay đổi bảo mật chưa được duyệt**, làm yếu đúng
  ranh giới mà `lib/policy.js` + `E_CONFIRM_REQUIRED` đang bảo vệ. Mô tả cũ (miễn xác nhận
  ở lần lặp lại cùng args) **bị bác bỏ**, không được triển khai.
- **Việc (chỉ sau ADR được duyệt)**: nếu có ADR, cache phải bind **tường minh** và **thu hẹp**
  phạm vi, không phải "cùng args là bỏ qua":
  - `clientId` + `tabId` + **origin hiện tại** + `navigationEpoch` (đổi trang là mất hiệu lực);
  - `tool` + hash args **đã normalize** + `policyVersion` + **grantId/quyền hiện hành**;
  - **revocation tường minh**: thu hồi được theo client/tab/origin, và tự mất khi
    policy đổi, grant bị thu hồi, tab navigate/close, hoặc hết TTL rất ngắn;
  - **không bao giờ** áp cho `evaluate`, `cdp_raw`, `upload_file`, hay bất kỳ tool
    `openWorld`.
- **Không làm**: không mặc định tắt confirm; không cache xuyên client/tab/origin; không
  biến "đã xác nhận một lần" thành "miễn xác nhận toàn phiên".
- **Prerequisite**: ADR bảo mật được duyệt + policy/grant versioning chốt + test thu hồi.
- **Acceptance (chỉ khi ADR được duyệt)**: đổi origin hoặc navigate → lần kế tiếp **vẫn**
  yêu cầu `confirm:true`; `policyVersion` đổi → vẫn yêu cầu; grant bị thu hồi → vẫn yêu cầu;
  client/tab khác → vẫn yêu cầu. Nếu không đáp ứng đủ các điều kiện này thì **không code**.

### B7 — Observation reuse "unchanged" (không cần cursor store đầy đủ) *(trung bình)*

- **Nguồn**: BrowserSkill §3 (`attach` + sha256 + `cache_reuse.reason`).
- **Việc**: khi `snapshot {diff:true}` và entries **giống hệt** snapshot trước (cùng
  `clientId/tab/epoch`), trả `text` rút gọn + `data.reused:{used:true, reason:"exact_unchanged_predecessor", sourceGeneration}`,
  **không** cấp ref mới.
- **Không làm**: không reuse khi có bất kỳ delta, không reuse xuyên client, không rebase action.
- **Prerequisite**: cần `epoch` + hash entries (đã có `perception.js` fnv1a; nên dùng
  sha256 nếu muốn khớp ngữ nghĩa, nhưng **không bắt buộc** — phải ghi rõ thuật toán).
- **Acceptance**: 2 snapshot liên tiếp không đổi → lần 2 `reused.used=true` và **không**
  tăng ref count; thêm 1 node → `reused.used=false`, ref count tăng như hiện tại.

### B8 — Unified diff text cho `snapshot` *(thấp)*

- **Nguồn**: agent-browser §4 `diff_snapshots`.
- **Việc**: thêm `data.unifiedDiff` (chỉ khi `diff:true` và có thay đổi ≤ N dòng) dạng
  `-`/`+` với header `before/after`; **giữ** `ops` hiện có.
- **Prerequisite**: cap kích thước để không phá token budget (`PERF-BUDGET`).
- **Acceptance**: fixture +1 node → `unifiedDiff` có đúng 1 dòng `+`; fixture không đổi →
  `unifiedDiff:""` và `changed:false`.

### B9 — Tab scope + borrow/return *(cao, cần thiết kế riêng — chưa nên code ngay)*

- **Nguồn**: BrowserSkill §3 (`TabScope`, `TabBorrowParams`, `TabReturnResult`).
- **Lý do trì hoãn**: cần `chrome.windows` + di chuyển tab người dùng + confirmation
  timeout + khôi phục vị trí; rủi ro "làm sai" cao nhất trong 9 repo.
- **Điều kiện vào backlog thật**: ADR mô tả (a) không bao giờ move tab không có
  confirmation; (b) fallback khi window gốc đã đóng; (c) cleanup khi service worker chết.
- **Acceptance (khi đã có ADR)**: borrow 1 tab → `tabBorrow` trả `original_window_id/index`;
  return → tab về đúng index; đóng window gốc trước khi return → `fallback:true` + tab
  vẫn tồn tại; timeout confirmation → `E_CONFIRM_REQUIRED`/`timeout` với reason rõ,
  **không** move tab.

### B10 — Content-addressed extraction cache *(cao, phụ thuộc quyết định memory)*

- **Nguồn**: skyvern §7 (`compute_cache_key`).
- **Lý do trì hoãn**: thuộc `memory/**` (WM07/09 chưa xong), cần grant/namespace +
  quyết định lưu gì; **không** được tự ý mở persistence.
- **Điều kiện**: WM04 **đã review PASS nhưng chưa commit** (chờ fix hook biến synthetic
  fixture) + WM07 design chốt. Chưa commit thì **không** coi là nền đã ổn định.
- **Acceptance (khi mở)**: cùng `call_path + content digest` → hit, **không** gọi lại
  extraction; đổi 1 ký tự nội dung → miss; khác `clientId` → miss (không rò namespace).

### B11 — Vision grounding *(không đưa vào backlog MV3)*

- **Nguồn**: OmniParser §9.
- **Lý do**: cần companion + torch + weights + license weights chưa xác minh; MV3 không chạy.
- **Trạng thái**: `rejected` cho MV3; chỉ mở khi có companion process và ngân sách riêng.

**Thứ tự thực thi đề xuất (sau khi gỡ chặn 43B/583B + API guard)**: B1 → B2 → B5 → B3 →
B7 → B8 → (B4 sau đo + quyết định thiết kế) → (B9/B10/B6 sau ADR) → B11 (không).
Ghi chú thứ tự: **B4 và B6 không còn nằm trong chuỗi thực thi mặc định** — B4 chờ dữ kiện
đo/thiết kế, B6 chờ ADR bảo mật; đưa chúng vào "làm tiếp" sẽ là hiểu sai tài liệu này.

---

## 12. Điều kiện tiên quyết về license/runtime (theo repo)

| Repo | License file quan sát | Nghĩa vụ / ràng buộc khi **tái sử dụng code** | Runtime |
|---|---|---|---|
| Agent-Reach | MIT | giữ copyright + license notice | Python ≥3.10, CLI ngoài; **không** cần cho hướng hiện tại |
| browser-use | MIT | giữ copyright + license notice | Python ≥3.11; Playwright/CDP; nặng |
| BrowserSkill | MIT | giữ copyright + license notice | Rust CLI + daemon + extension; **không** nhúng |
| agent-browser | Apache-2.0 | NOTICE + attribution nếu copy file | Rust CLI; **không** nhúng |
| steel-browser | Apache-2.0 | NOTICE + attribution; dependency `fingerprint-*` riêng | Node + Playwright, self-host |
| crawl4ai | Apache-2.0 | NOTICE + attribution | Python, `lxml`, `rank_bm25`… |
| skyvern | **AGPL-3.0** | **mọi code reuse kéo nghĩa vụ AGPL** → ưu tiên học thiết kế, viết lại | Python + Playwright + LLM |
| open-interpreter | Apache-2.0 (+NOTICE) | NOTICE + attribution | Rust codex-rs; sandbox native |
| OmniParser | **CC BY 4.0** (README ghi MIT — không khớp) | attribution bắt buộc; **weights license chưa kiểm tra** | Python + torch + GPU |

**Không** kết luận "AGPL không dùng được" hay "CC BY không tương thích". Chỉ ghi: license
quan sát được + nghĩa vụ **còn phải xử lý theo từng thành phần** nếu có ý định copy code
hoặc model. Với các mục **không deferred** (B1, B2, B3, B5, B7, B8), hướng đề xuất là
**viết lại từ mô tả hành vi**, không copy file; B4/B6/B9/B10 nằm ngoài câu này vì chưa được
duyệt để code.

---

## 13. Tóm tắt thay đổi & nguồn đã đọc

- **Diff**: thêm **1 file mới** `docs/REPO-FEATURE-BACKLOG.md`. Không sửa file nào khác;
  `git status` chỉ có `?? docs/REPO-FEATURE-BACKLOG.md`. Không commit, không push.
  **Kích thước + SHA-256 cuối cùng** được báo trong handoff ngoài file này (nhúng hash vào
  chính file sẽ làm hash đổi — self-reference).
- **Nguồn ngoài đã đọc (local, read-only)** — 9 repo, mỗi repo ≥1 hàm/class đầy đủ:
  - `D:\repo\Panniantong__Agent-Reach\agent_reach\{channels\base.py, channels\xiaohongshu.py, runtime\dispatch.py, runtime\public_web.py, runtime\result.py}`
  - `D:\repo\browser-use__browser-use\browser_use\{dom\serializer\serializer.py, dom\serializer\clickable_elements.py, dom\service.py, dom\views.py, agent\service.py}`
  - `D:\repo\Tencent__BrowserSkill\crates\{bsk-protocol\src\tools\{tabs.rs, observation.rs}, bsk-cli\src\cli\observation_view.rs, bsk-cli\src\daemon\queue.rs}`
  - `D:\repo\vercel-labs__agent-browser\cli\src\native\{snapshot.rs, element.rs, diff.rs}`
  - `D:\repo\steel-dev__steel-browser\api\src\{services\cdp\cdp.service.ts, modules\actions\actions.controller.ts, modules\sessions\sessions.controller.ts}`
  - `D:\repo\unclecode__crawl4ai\crawl4ai\{content_filter_strategy.py, markdown_generation_strategy.py, async_configs.py}`
  - `D:\repo\Skyvern-AI__skyvern\skyvern\{forge\sdk\cache\{extraction_cache.py, base.py}, library\skyvern_browser_page_ai.py}`
  - `D:\repo\OpenInterpreter__open-interpreter\codex-rs\core\src\{safety.rs, exec_policy.rs, tools\approvals.rs}`
  - `D:\repo\microsoft__OmniParser\util\{utils.py, omniparser.py, box_annotator.py}`
- **Nguồn nội bộ đã đọc** (ghi đúng mức, không suy rộng):
  - **Toàn văn**: `lib/snapshot.js` (6 dòng), `lib/refs.js` (8), `lib/axcache.js` (2),
    `lib/actionability.js` (3), `lib/tools-find.js` (4), `lib/captcha/som.mjs` (22).
  - **Đọc theo symbol + đọc nguyên hàm** (không đọc hết file): `lib/{dom.js, leases.js, policy.js, capabilities.js, errors.js, protocol.js, tools.js, tools/inspect.js, tools-extras.js, tools-trace.js, tools-assert.js, cdp.js, ax.js, perception.js, workflow.js, trace.js, network-events.js, session.js, stealth-v2.mjs, claude-parity.mjs, wait.js}`,
    `test/unit/{refs,snapshot,tools,leases,actionability}.test.mjs`,
    `memory/src/{cache.mjs, capture.mjs, chunks.mjs, links.mjs}`,
    `docs/PLAN-WEB-MEMORY.md`, `docs/public-api.json`.
  - Các file trong nhóm thứ hai **không** được dùng để khẳng định hành vi chi tiết ngoài
    điều đã trích dẫn kèm số dòng; phần còn lại của chúng **chưa đọc**. Đây là lý do
    tài liệu này tự nhận là **audit tĩnh một phần**.
- **Kiểm chứng manifest**: 9/9 `HEAD` khớp `D:\repo\REPOSITORIES.json`; 9/9 worktree sạch.
- **Không tái lập**: không chạy `npm test`/gate (theo phân công); số test nội bộ là **trích
  dẫn** từ baseline coordinator, không phải đo trong phiên này.

### Điều **không** được suy ra từ tài liệu này

1. Không suy ra "đã copy code" hay "bị ảnh hưởng lịch sử" từ bất kỳ mục nào.
2. Không suy ra "feature parity" với 9 repo.
3. Không suy ra license incompatibility từ việc thấy AGPL-3.0/CC BY 4.0.
4. Không suy ra "WM05/07/09/10/11 đã xong"; WM04 **reviewed PASS nhưng chưa commit** —
   đừng gọi là đang chờ duyệt lẫn đã hoàn tất.
5. Không suy ra tiết kiệm token %, hay benchmark/SOTA/Cloudflare nào.
6. Không suy ra desktop/media/vision chạy được trong MV3.

## 14. Coordinator verification after the research snapshot

WM04 was committed locally as 1c57823 after the synthetic fixture variable was renamed and the pre-commit hook passed. The coordinator reproduced 320 passing memory tests with zero failures/skips; core acceptance was 13/13 with 1018 core tests. Earlier text saying the commit was pending records the prior snapshot. WM05a is in implementation; SQLite chunk indexing is at tests-only Stage A. No full upstream feature parity is claimed. The coordinator independently verified all nine pinned blob URLs against repository HEADs and file objects.
