# REPO CAPABILITY AUDIT — đối chiếu 33 repo đã clone với extension

> **Loại tài liệu**: khảo sát năng lực (capability inventory). Không phải ADR, không phải
> tuyên bố "đã copy", không phải ý kiến pháp lý.
>
> **Ngày khảo sát**: 2026-11-05 (+07).
> **Baseline repo này**: nhánh `docs/repo-capability-audit`, HEAD
> `0022574ae0391b7859955c54edaa1df9210fc09c`, package `2.41.0`, 96 tool / 6 quyền.
> **Manifest nguồn**: `D:\repo\REPOSITORIES.json` — **33 repo**, tất cả `status: ok`,
> `shallow: true` (depth=1), `lfs_smudge: false`. `dirty_files: 0` là **snapshot lúc
> acquisition ban đầu**, không phải trạng thái hiện tại. Hiện tại: **32/33 worktree sạch**;
> `morluto/rea` có `M third_party/unblob` do checkout failure trên Windows (nội dung pinned
> được lưu trong TAR byte-exact — xem §27.1). Clone như *dữ liệu không tin cậy*, **không cài,
> không chạy script của repo**.
> **Phạm vi ghi**: chỉ file này. Không sửa code/config/test/dependency; không commit/push/PR;
> không chạy gate/test.
>
> **Giới hạn độ bao phủ — đọc trước khi trích dẫn**:
> 1. **Không** tuyên bố "đã audit toàn bộ source" của bất kỳ repo nào. Với mỗi repo chỉ đọc
>    **entrypoint/config + tối đa một module liên quan trực tiếp** tới năng lực đang đối
>    chiếu. Cột *Level* ở §1 ghi rõ mức bằng chứng.
> 2. Nguồn ngoài: README gốc + GitHub REST API (license, stars, commit) **trước** khi clone;
>    sau đó đọc file local trong `D:\repo\...`. Mọi đường dẫn local dưới đây là **đường dẫn
>    thật đã kiểm tra tồn tại**, không phải suy đoán.
> 3. `aidev.edu.vn/repos` **không đọc được**: trang trả bảng rỗng nạp động, không có dữ liệu
>    tĩnh. **Không** có mục nào trong tài liệu này lấy từ nguồn đó.
> 4. Hacker News / X: **đã tìm kiếm hạn chế** (không phải khảo sát đầy đủ). HN có 2 thread
>    liên quan dùng làm *bối cảnh/khám phá*, **không** phải bằng chứng feature/benchmark. X:
>    truy vấn `codebase-memory-mcp` trả kết quả không liên quan, **không** xác nhận được post
>    nào. Không trích "cộng đồng đánh giá".
> 5. Benchmark trong README upstream (OSWorld, WebVoyager, Stealth Bench, ScreenSpot-Pro…)
>    là **tự công bố của vendor, chưa tái lập**. Không dùng để so sánh "SOTA". Không có
>    benchmark/token claim về model trong tài liệu này.
> 6. **Không kết luận pháp lý.** §23 chỉ ghi *file license quan sát được* và *nghĩa vụ tái sử
>    dụng còn phải xử lý theo từng thành phần*.
> 7. **Không suy đoán lịch sử.** Giống chức năng **không** chứng minh ảnh hưởng; mọi dòng
>    như vậy mang nhãn `historical-influence: unproven`.
> 8. Skill đã đọc: `reverse-engineer-anything` — dùng **nguyên tắc** evidence/coverage; target
>    ở đây là source đầy đủ nên **không** chạy REA/binary provider. `find-reverse-engineered`
>    — tra index `awesome-reverse-engineered`; **không** cài gì, chỉ đọc.

---

## 0. Nhãn trạng thái và mức bằng chứng

### 0.1 Trạng thái

| Nhãn | Nghĩa chính xác |
|---|---|
| `applied-direct` | Có **phụ thuộc trực tiếp** hoặc code chép/adapt **có attribution**. |
| `applied-analogous` | Repo này **tự viết lại** cùng ý tưởng; không copy code. |
| `applied-conceptual` | Chỉ lấy *khái niệm/thiết kế*; implementation khác hẳn. |
| `prototype` | Có code chạy được nhưng chưa phải đường mặc định / chưa phủ đủ case. |
| `planned` | Có trong plan/ADR, **chưa** có code chạy. |
| `not-implemented` | Không có code, không có plan đã duyệt. |
| `rejected` | Đã cân nhắc và **cố ý không làm** (ghi lý do). |

Quy tắc phân biệt (theo `docs/ATTRIBUTION.md`): **trùng chức năng ≠ copy**. Chỉ
`applied-direct` khi có import/dependency hoặc bằng chứng chép/adapt code kèm nguồn. Chỉ ghi attribution ý tưởng không đủ.

### 0.2 Mức bằng chứng (áp dụng cho cột *Level* ở §1)

| Level | Nghĩa |
|---|---|
| `E1-readme` | Chỉ đọc README + metadata API. |
| `E2-static` | Đã đọc **nội dung** entrypoint/config/module của chính repo đó (đường dẫn ghi kèm). |
| `E3-runtime` | Đã chạy thử repo để quan sát hành vi. **Không có repo nào ở mức này** — theo chỉ đạo không chạy script repo ngoài. |

Với extension này, bằng chứng có thêm một mức riêng: **test/gate của repo này** (do
coordinator sở hữu việc chạy).

---

## 1. Ma trận 33 repo

Cột *HEAD* là commit **đã pin trong manifest** (không phải "commit mới nhất trên GitHub").
Cột *License file* là **file thực tế đọc được trong bản clone**.

| # | Repo | HEAD (manifest) | License file quan sát | Level | Trạng thái trong repo này |
|---:|---|---|---|---|---|
| 1 | OpenSelena/omniget | `b4c733f` | `LICENSE` = GPL-3.0 | E2-static | `applied-conceptual` |
| 2 | Panniantong/Agent-Reach | `c62128a` | `LICENSE` = MIT | E2-static | `applied-conceptual` |
| 3 | browser-use/browser-use | `b49a68e` | `LICENSE` = MIT | E2-static | `applied-conceptual` |
| 4 | vercel-labs/agent-desktop | `53e072d` | `LICENSE` = Apache-2.0 | E2-static | `not-implemented` (desktop thật) |
| 5 | Tencent/BrowserSkill | `c452442` | `LICENSE` = MIT | E2-static | `applied-analogous` |
| 6 | vercel-labs/agent-browser | `6682da3` | `LICENSE` = Apache-2.0 | E2-static | `applied-analogous` |
| 7 | steel-dev/steel-browser | `d86cc79` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 8 | browserbase/stagehand | `5a5b48a` | `LICENSE` = MIT | E2-static | `applied-analogous` |
| 9 | unclecode/crawl4ai | `cae74b2` | `LICENSE` = Apache-2.0 | E2-static | `applied-analogous` |
| 10 | Skyvern-AI/skyvern | `08aba25` | `LICENSE` = AGPL-3.0 | E2-static | `applied-conceptual` |
| 11 | microsoft/UFO | `eae3c0a` | `LICENSE` = MIT | E2-static | `planned` |
| 12 | simular-ai/Agent-S | `0fff0e6` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 13 | OpenInterpreter/open-interpreter | `f12ce32` | `LICENSE` = Apache-2.0 (+`NOTICE`) | E2-static | `applied-conceptual` |
| 14 | microsoft/OmniParser | `3540212` | `LICENSE` = **CC BY 4.0** (README badge ghi MIT) | E2-static | `not-implemented` |
| 15 | Graphify-Labs/graphify | `59b5ab1` | `LICENSE` Apache-2.0 **+** `LICENSE-MIT` (MIT) **+** `NOTICE` | E2-static | `applied-direct` (tooling) |
| 16 | DeusData/codebase-memory-mcp | `e0c7a1d` | `LICENSE` = MIT | E2-static | `applied-direct` (tooling) |
| 17 | microsoft/markitdown | `7482c09` | `LICENSE` = MIT | E2-static | `planned` |
| 18 | ChromeDevTools/chrome-devtools-mcp | `0877ee0` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 19 | microsoft/playwright-mcp | `50b004f` | `LICENSE` = Apache-2.0 | E2-static | `rejected` |
| 20 | getzep/graphiti | `fb60e59` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 21 | mem0ai/mem0 | `ed1f10f` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 22 | D4Vinci/Scrapling | `6384909` | `LICENSE` = BSD-3-Clause | E2-static | `applied-conceptual` |
| 23 | ethz-spylab/agentdojo | `089ed46` | `LICENSE` = MIT | E2-static | `planned` |
| 24 | ServiceNow/BrowserGym | `27a90ce` | `LICENSE` = Apache-2.0 (text); API báo NOASSERTION | E2-static | `planned` |
| 25 | web-arena-x/webarena | `dce0468` | `LICENSE` = Apache-2.0 | E2-static | `planned` |
| 26 | beir-cellar/beir | `ef83d29` | `LICENSE` = Apache-2.0 (+`NOTICE.txt`) | E2-static | `planned` |
| 27 | zhizhuodemao/js-reverse-mcp | `bf7dc50` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 28 | vmoranv/jshookmcp | `0002c79` | `LICENSE` = **AGPL-3.0** | E2-static | `planned`/not-implemented (chưa nhúng/sao chép; cần đánh giá AGPL) |
| 29 | Mouseww/anything-analyzer | `6ae7bec` | `LICENSE` = Apache-2.0 | E2-static | `applied-conceptual` |
| 30 | greekr4/rever-browser | `9782d04` | `LICENSE` = MIT (+`NOTICE`) | E2-static | `applied-conceptual` |
| 31 | DeliciousBuding/codex-browser-bridge | `b80eb52` | `LICENSE` = MIT | E2-static | `applied-conceptual` |
| 32 | alexgaoth/awesome-reverse-engineered | `239895f` | `LICENSE` = MIT (+`LICENSE-DATA`) | E2-static (index) | `applied-direct` (tra index) |
| 33 | morluto/rea | `982e750` | `LICENSE` = MIT | E2-static | `applied-conceptual` |

Không repo nào đạt `E3-runtime`. Không repo nào bị đánh giá "không bao giờ bị chặn",
"trending #1" hay "SOTA".

---

## 2. Đường dẫn clone (manifest, read-only)

Tất cả dưới `D:\repo\<Owner>__<Repo>`, shallow depth=1, single-branch:

`OpenSelena__omniget`, `Panniantong__Agent-Reach`, `browser-use__browser-use`,
`vercel-labs__agent-desktop`, `Tencent__BrowserSkill`, `vercel-labs__agent-browser`,
`steel-dev__steel-browser`, `browserbase__stagehand`, `unclecode__crawl4ai`,
`Skyvern-AI__skyvern`, `microsoft__UFO`, `simular-ai__Agent-S`,
`OpenInterpreter__open-interpreter`, `microsoft__OmniParser`, `Graphify-Labs__graphify`,
`DeusData__codebase-memory-mcp`, `microsoft__markitdown`,
`ChromeDevTools__chrome-devtools-mcp`, `microsoft__playwright-mcp`, `getzep__graphiti`,
`mem0ai__mem0`, `D4Vinci__Scrapling`, `ethz-spylab__agentdojo`, `ServiceNow__BrowserGym`,
`web-arena-x__webarena`, `beir-cellar__beir`, `zhizhuodemao__js-reverse-mcp`,
`vmoranv__jshookmcp`, `Mouseww__anything-analyzer`, `greekr4__rever-browser`,
`DeliciousBuding__codex-browser-bridge`, `alexgaoth__awesome-reverse-engineered`,
`morluto__rea`.

Lưu ý: shallow clone ⇒ **không có lịch sử git**. Vì vậy mọi câu hỏi "tính năng này có từ
commit nào / có phải copy từ repo X không" đều **không thể trả lời** bằng bản clone này.
Đây là lý do nhãn `historical-influence: unproven` xuất hiện ở nhiều mục.

---

## 3. Trạng thái nền của extension

### 3.1 Bề mặt tool

- **96 tool** trong `lib/protocol.js` (`TOOL_NAMES`) — đếm lại bằng regex trên file, khớp
  3 view MCP và `lib/tools.js`.
- Risk model: `lib/capabilities.js` — `read` / `write` / `destructive` / `idempotent` /
  `requiresConfirm` / `openWorld`, có nhóm con cho `emulate`, `device`, `network`, `trace`,
  `visual_diff`, `downloads`.

### 3.2 Gate / test (coordinator sở hữu)

- **Core gate**: **13/13 gate** và **1018 core test** — chỉ phạm vi core. Đây là số do
  coordinator chạy, không phải số tài liệu này tự đo (phiên này **không** chạy lại gate/test
  theo chỉ đạo).
- **Memory suite (tách biệt với core gate)**: **27 pure-chunk** (`a27`) + **26 pure-link**
  (`a26`) + phần có trước → **combined 264 pass**. Con số 264 **không** nằm trong 13/13 gate.
  WM04 **chưa accepted**: candidate isolated hiện **317/317 memory (53 store)**, StageC path/quota đã sửa; còn independent review; WM05/07/09/10/11 **not done**. Suite memory
  **nằm ngoài** glob `test/**/*.test.mjs` của `npm test` → gate xanh **không** chứng minh
  memory xanh.
- Tài liệu cũ ghi "12 gate / 37 agent / 318 test / 427 test" là **lịch sử**, không dùng.

### 3.3 Graph evidence (bắt buộc theo `AGENTS.md`)

- `graphify query` chạy **trước** lần đọc source đầu tiên. Graph **trong worktree này** tại
  thời điểm truy vấn: **3105 node** (`graphify-out/graph.json`) — đây là **baseline audit
  ban đầu**, **tách biệt** với graph đã tích hợp. Graph tích hợp hiện tại: **3173 node /
  8351 edge** tại commit `a7a8f74` (chunks `b155c07`, links `a7a8f74`); coordinator xác nhận,
  **tài liệu này không tự xác minh** (worktree đang ở `0022574`). Chưa merge/push `main`.
- CBM project `D-Tools-opencode-chrome-extension`, generation `2026-11-03T23:40:16Z`;
  `search_graph` cho `capture`, `webmcp`, `workflow`, `stealth`.
- `check_index_coverage` — **số liệu đã sửa**: gọi 2 lần, lần 1 trả 20/32 path
  (`path_has_more: true`), lần 2 trả 12 path còn lại. Tổng **32 path**:
  **28 `metadata_match` + 4 `missing` = 32**. Bốn path `missing` là
  `memory/src/cache.mjs`, `memory/src/capture.mjs`, `memory/bench/relay-probe.mjs`,
  `docs/PLAN-WEB-MEMORY.md` → theo `AGENTS.md` đã **đọc source trực tiếp** cho cả 4.
  (Bản trước của tài liệu ghi "29 match + 4 missing" là **sai số học**; đã sửa.)
- Bản clone `D:\repo\*` **không** được index vào graph nào; đây là khảo sát source trực tiếp
  có biên, không phải graph query.

---

## 4. Repo #1 — OpenSelena/omniget

- **Pinned**: `https://github.com/OpenSelena/omniget/blob/b4c733f5a8a699634845e445fc8f162acde547c9/README.md`
  · `https://github.com/OpenSelena/omniget/blob/b4c733f5a8a699634845e445fc8f162acde547c9/browser-extension/chrome/manifest.json`
  · `https://github.com/OpenSelena/omniget/blob/b4c733f5a8a699634845e445fc8f162acde547c9/browser-extension/chrome/src/background.js`
  · `https://github.com/OpenSelena/omniget/blob/b4c733f5a8a699634845e445fc8f162acde547c9/browser-extension/chrome/src/cookies.js`
- **License file**: `LICENSE` = GNU GPL v3.
- **Level**: E2-static. Đã đọc `manifest.json` (MV3, tên "OmniGet", version 0.4.1,
  description "Detect supported media pages and send them to OmniGet with one click"),
  `src/background.js` (765 dòng, import `./cookies.js`, `./detect.js`,
  `./action-feedback.js`), và `src/cookies.js` (hằng `DEFAULT_PLATFORM_COOKIE_DOMAINS` map
  youtube/instagram/tiktok/twitter… → danh sách domain cookie).
- **Năng lực**: download manager (Tauri 2 + Svelte), extension **cầu cookie** cho tiến trình
  desktop, 158 tiện ích, MCP server + plugin Claude Code, hàng đợi resume/retry/backoff.
- **Bài học cụ thể**: (a) extension chỉ **phát hiện + bàn giao**, engine tải nằm ngoài;
  (b) cookie đi theo **danh sách domain khai báo**, không "mọi trang"; (c) MCP server là
  *một* mặt tiêu thụ, không phải lõi.
- **Đối chiếu trong repo này**: `lib/downloads.js`, `lib/tools-extras.js` (action set
  `downloads`), test `test/unit/downloads.test.mjs`, live `test/live/downloads-v22.mjs`.
  Repo này **chỉ theo dõi** download (trạng thái/đường dẫn), không đọc nội dung file, không
  có hàng đợi đa site.
- **Trạng thái**: `applied-conceptual`. **Không** copy; xem §23 cho nghĩa vụ còn phải xử lý.
- **Giới hạn / ưu tiên**: ngoài scope browser-control → ưu tiên thấp.
- `historical-influence: unproven`.

---

## 5. Repo #2 — Panniantong/Agent-Reach

- **Pinned**: `https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/README.md`
  · `https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/agent_reach/cli.py` · `https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/pyproject.toml`
- **License file**: `LICENSE` = MIT (Copyright 2025 Agent Eyes).
- **Level**: E2-static. `pyproject.toml`: name `agent-reach`, version **1.6.1**, requires
  Python >=3.10, license text MIT, description "one CLI with JSON output to search and read
  the web, YouTube, GitHub, V2EX and more". `agent_reach/cli.py` (48 dòng) chỉ là entrypoint
  console: `_ensure_utf8_console()` + ghi chú "all commands live in `agent_reach.runtime.cli`".
- **Năng lực**: router 16 nền tảng, nhiều backend mỗi nền tảng, `doctor --json`, quy ước
  read-only, không tự đăng nhập, không đọc cookie trình duyệt.
- **Bài học**: (a) **doctor trước khi làm**, phân biệt "không có backend" vs "chưa xác minh";
  (b) tách đọc/ghi ở mức *skill*; (c) doctor là **ảnh chụp một thời điểm**.
- **Đối chiếu**: `scripts/human-doctor.mjs`, `lib/errors.js` (`E_*` + `hint`),
  `scripts/gate.mjs`, `AGENTS.md` §5.
- **Trạng thái**: `applied-conceptual`.
- **Giới hạn**: repo này không có lớp "nhiều backend cho cùng năng lực đọc web" — chỉ CDP.
  Ưu tiên: **không** thêm backend (tăng bề mặt tấn công).

---

## 6. Repo #3 — browser-use/browser-use

- **Pinned**: `https://github.com/browser-use/browser-use/blob/b49a68e4060acb226da8f784194fef301c53a6d7/README.md`
  · `https://github.com/browser-use/browser-use/blob/b49a68e4060acb226da8f784194fef301c53a6d7/browser_use/agent/service.py` · `https://github.com/browser-use/browser-use/blob/b49a68e4060acb226da8f784194fef301c53a6d7/browser_use/mcp/manifest.json`
  · `https://github.com/browser-use/browser-use/blob/b49a68e4060acb226da8f784194fef301c53a6d7/pyproject.toml`
- **License file**: `LICENSE` = MIT (Copyright 2024 Gregor Zunic).
- **Level**: E2-static. `pyproject.toml`: name `browser-use`, version **0.13.14**, Python
  >=3.11,<4.0, classifier "License :: OSI Approved :: MIT License".
  `browser_use/agent/service.py` = **4189 dòng** (agent loop thật).
  `browser_use/mcp/manifest.json` = DXT manifest v0.1, name "browser-use", version 0.5.0.
  **Anchor do coordinator cung cấp (đã kiểm chứng)**: `browser_use/tokens/views.py` dòng
  **65** — `class CachedPricingData(BaseModel): """Cached pricing data with timestamp"""`
  → chi phí token được **cache có timestamp**, không tính lại mỗi bước.
- **Năng lực**: agent loop LLM trên browser; index phần tử cho model; toolset; cloud; CLI +
  skill; replay cùng flow với giá trị mới không gọi model mỗi bước.
- **Bài học**: (a) index ổn định trong một snapshot là điều kiện để không bấm nhầm;
  (b) replay không-model là tính năng hạng nhất; (c) tách agent loop khỏi transport.
- **Đối chiếu**: `lib/snapshot.js`, `lib/perception.js`, `lib/axcache.js`,
  `lib/refs.js`; test `test/unit/snapshot.test.mjs`, `snapshot-cache.test.mjs`,
  `test/unit/m02-perception.test.mjs`.
- **Trạng thái**: `applied-conceptual` — repo này **không** nhúng LLM vào extension
  (lý do ở `README.md` mục "Vì sao cần").
- **Giới hạn**: không agent loop nội bộ; replay có nhưng ở mức tool
  (`lib/tools-trace.js`), chưa có "workflow replay với giá trị mới".
- `historical-influence: unproven`. Số 90.5% Stealth Bench trong README upstream là
  self-report, **không** dùng.

---

## 7. Repo #4 — vercel-labs/agent-desktop

- **Pinned**: `https://github.com/vercel-labs/agent-desktop/blob/53e072dc6e2024e29d80b31b58065aa36be1900f/README.md`
  · `https://github.com/vercel-labs/agent-desktop/blob/53e072dc6e2024e29d80b31b58065aa36be1900f/crates/core/src/lib.rs` · `https://github.com/vercel-labs/agent-desktop/blob/53e072dc6e2024e29d80b31b58065aa36be1900f/crates/core/src/refs/mod.rs`
  · `https://github.com/vercel-labs/agent-desktop/blob/53e072dc6e2024e29d80b31b58065aa36be1900f/crates/core/src/snapshot/mod.rs`
- **License file**: `LICENSE` = Apache-2.0.
- **Level**: E2-static. `crates/core/src/lib.rs` khai báo module thật:
  `actionability`, `actions`, `adapter`, `commands`, `context`, `cursor_overlay`, `input`,
  `locator`, `notifications`, `ref_action`, `refs`, `response`, `session`, `snapshot`,
  `storage`, `system`, `trace`, `tree`, `wait`. `refs/mod.rs` dùng `RefEntry`, `RefMap`,
  `SmallVec`; `snapshot/mod.rs` kéo `AccessibilityNode`, `PlatformAdapter`, `TreeOptions`,
  `CommandContext`.
- **Năng lực**: computer-use **không screenshot**: AX tree của app desktop, `ref_id` gắn
  `snapshot_id`, lỗi `STALE_REF`/`AMBIGUOUS_TARGET`, mặc định không cướp focus.
- **Bài học**: (a) ref mang snapshot id; (b) envelope JSON thống nhất; (c) chỉ retry khi
  `disposition.retry == safe`; (d) headless mặc định.
- **Đối chiếu**: `lib/tools/device.js` + `lib/device-registry.mjs` mô phỏng **device surface
  trong trang**, `lib/leases.js`; test `test/unit/device-registry.test.mjs`,
  `test/unit/wave4-chrome.test.mjs`. **Không** có AX/UIA desktop thật.
- **Trạng thái**: `not-implemented` cho desktop thật; phần device-in-page là
  `applied-analogous`.
- **Giới hạn**: muốn desktop thật phải là tiến trình host riêng. Ưu tiên thấp (ngoài product
  goal "một browser thật").

---

## 8. Repo #5 — Tencent/BrowserSkill

- **Pinned**: `https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/README.md`
  · `https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/crates/bsk-protocol/src/lib.rs` · `https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/crates/bsk-protocol/Cargo.toml`
- **License file**: `LICENSE` = MIT (Copyright 2026 Tencent).
- **Level**: E2-static. `crates/bsk-protocol/Cargo.toml`: description "browser-skill wire
  protocol — JSON-RPC frames, tool payloads, and JSON Schemas", keywords
  `browser/automation/json-rpc/protocol/websocket`. `src/lib.rs` khai báo module:
  `cancel`, `error`, `frame`, `method`, `system`, `tools`. → xác nhận kiến trúc
  **JSON-RPC trên WebSocket**, không phải REST.
- **Năng lực**: CLI + daemon + extension; **Agent Window** riêng; **borrow/return tab**;
  shared control; export bảng JSON/CSV có coverage; nối action ↔ network ↔ console; record
  MP4; wait-for-element; **save observation rồi `view` lại**; operation audit.
- **Bài học**: (a) borrow/return tab là mô hình đúng khi dùng tab thật; (b) coverage tường
  minh khi extract; (c) observation cache tách khỏi capture; (d) correlation action ↔
  network ↔ console là tính năng, không phải log phụ.
- **Đối chiếu**: `lib/leases.js` + tool `tabs_lease` (`test/unit/leases.test.mjs`),
  `lib/workflow.js` (`test/unit/workflow-tabs.test.mjs`), `lib/tools/inspect.js`
  (read_text modes + `truncated`/`totalChars`), `lib/trace.js`, `lib/network-events.js`.
- **Trạng thái**: `applied-analogous`.
- **Giới hạn**: **không** Agent Window tách biệt, **không** record MP4 (chỉ GIF
  `gif_creator`), **không** reconcile sau khi người dùng sửa.
- **Ưu tiên kế**: observation cache có `view` (hiện `lib/axcache.js` chỉ cache theo
  generation, mất khi service worker restart).

---

## 9. Repo #6 — vercel-labs/agent-browser

- **Pinned**: `https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/README.md`
  · `https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/cli/src/main.rs` · `https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/cli/Cargo.toml`
- **License file**: `LICENSE` = Apache-2.0.
- **Level**: E2-static. `cli/Cargo.toml`: crate `agent-browser` version **0.41.2**,
  description "Fast browser automation CLI for AI agents", keywords include `cdp`, `chrome`.
  `cli/src/main.rs` = **3312 dòng**, khai báo module `browser_security`, `ca_bundle`, `chat`,
  `color`, `commands`, `connection`, `doctor`, `doctor/chrome`, `doctor/daemon`,
  `doctor/environment`, `doctor/ffmpeg`, `doctor/fix`.
- **Năng lực**: CLI one-command-one-step; `snapshot` text có `@e1`; **click fail thay vì báo
  thành công** khi hidden/disabled/ngoài viewport/bị che; session riêng mỗi `--session`;
  nhiều engine; `diff`, `record`, `profiler`, `vitals`, `react`, `a11y`; `webmcp`; skill
  lấy từ binary theo version.
- **Bài học**: (a) fail loud khi target không actionable; (b) skill phải khớp version binary;
  (c) daemon giữ browser sống giữa các lệnh; (d) `diff` là lệnh hạng nhất.
- **Đối chiếu**: `lib/snapshot.js` (`diff`/`offset`/`maxNodes`/`interactiveOnly`),
  `lib/actionability.js` + `test/unit/actionability.test.mjs` (5-point `elementsFromPoint`
  occlusion), `skills/opencode-browser-control/SKILL.md`.
- **Trạng thái**: `applied-analogous`.
- **Giới hạn**: không daemon/CLI (MCP + WS bridge thay thế); không nhiều engine; không
  `profiler`/`react` chuyên biệt.
- **Ưu tiên kế**: versioned skill pack — **drift đã tồn tại** (xem §24 mục 4).

---

## 10. Repo #7 — steel-dev/steel-browser

- **Pinned**: `https://github.com/steel-dev/steel-browser/blob/d86cc79917f53e00c7158cd639781b944354d06c/README.md`
  · `https://github.com/steel-dev/steel-browser/blob/d86cc79917f53e00c7158cd639781b944354d06c/api/src/index.ts` · `https://github.com/steel-dev/steel-browser/blob/d86cc79917f53e00c7158cd639781b944354d06c/api/src/modules/actions/actions.controller.ts`
  · `https://github.com/steel-dev/steel-browser/blob/d86cc79917f53e00c7158cd639781b944354d06c/api/package.json`
- **License file**: `LICENSE` = Apache-2.0.
- **Level**: E2-static. `api/package.json`: `@steel-browser/api` v0.5.4, `type: module`,
  export `./plugin`. `api/src/index.ts` = 89 dòng, bootstrap Fastify + CORS + sensible +
  `steel-browser-plugin` + `ui-plugin` + `ShutdownReason` từ `services/cdp/plugins/core`.
  Module `actions` có `actions.controller.ts` / `.routes.ts` / `.schema.ts` (Actions API thật).
- **Năng lực**: browser-as-API tự host; session/page lifecycle giữ cookie + localStorage;
  proxy chain; load extension; logging + UI debug; stealth; API chuyển trang → markdown /
  readability / screenshot / PDF.
- **Bài học**: (a) tách session khỏi page; (b) API đọc nội dung là primitive; (c) UI xem lại
  session giảm chi phí debug.
- **Đối chiếu**: `lib/tools/inspect.js` (`read_text` mode markdown/article/tables/links/forms
  + `structured_query`), `lib/session.js`, `test/unit/session.test.mjs`,
  `test/integration/session-policy.test.mjs`.
- **Trạng thái**: `applied-conceptual`.
- **Giới hạn**: không self-host, không proxy, không UI session → **cố ý** (mô hình profile
  sạch trái mục tiêu).

---

## 11. Repo #8 — browserbase/stagehand

- **Pinned**: `https://github.com/browserbase/stagehand/blob/5a5b48acfadf637f2243233745fc5fc277b89b34/README.md`
  · `https://github.com/browserbase/stagehand/blob/5a5b48acfadf637f2243233745fc5fc277b89b34/packages/extension/manifest.json` · `https://github.com/browserbase/stagehand/blob/5a5b48acfadf637f2243233745fc5fc277b89b34/packages/extension/runtime.ts`
  · `https://github.com/browserbase/stagehand/blob/5a5b48acfadf637f2243233745fc5fc277b89b34/packages/protocol/schemas.ts` · `https://github.com/browserbase/stagehand/blob/5a5b48acfadf637f2243233745fc5fc277b89b34/package.json`
- **License file**: `LICENSE` = MIT (Copyright 2024 Browserbase Inc.).
- **Level**: E2-static. `packages/extension/manifest.json`: MV3, name "Stagehand Runtime",
  `minimum_chrome_version: "137"`, permissions `debugger`, `offscreen`, `scripting`, `tabs`,
  `declarativeNetRequest`, `host_permissions: ["<all_urls>"]`, service worker module,
  content script `<all_urls>`. `packages/extension/runtime.ts` import
  `DEFAULT_LOCATOR_TIMEOUT_MS` từ `@browserbasehq/stagehand-protocol/schemas`,
  `runWithProgress`, `ShadowRootEvaluationUnavailableError`. Có
  `packages/protocol/stagehand.v4.json` + `schema-registry.ts` → protocol có version.
  **Anchor do coordinator cung cấp (đã kiểm chứng bằng đọc file)**:
  `packages/extension/clients/cacheClient.ts` dòng **118** — `export class CacheClient {
  constructor(readonly transport: CacheTransport) {}` → cache được **tách sau một
  transport interface**, không gắn cứng vào browser.
  **Lưu ý**: không có thư mục `packages/core`; SDK nằm ở `packages/sdk-ts` / `sdk-python`.
- **Năng lực**: `observe()` trả selector thật (credential không vào model), `act()` self-heal
  khi site đổi form, `extract()` schema-validated, `cache=True`, local browser `userDataDir`.
- **Bài học**: (a) observe tách khỏi act; (b) heal theo role/name; (c) extract phải validate
  schema; (d) cache theo call identity.
- **Đối chiếu**: `lib/dom.js` — symbol **`healSelector`**, khai báo ở **dòng 12**, cùng
  `resolveSelector` trong cùng file; `lib/tools-actions.js` (`heal:true`),
  `lib/tools/inspect.js` (`structured_query`);
  test `test/unit/dom.test.mjs`, `test/unit/forms.test.mjs`,
  `test/unit/phase-i-focus-tab-healing.test.mjs`.
- **Trạng thái**: `applied-analogous`.
- **Giới hạn**: heal chọn top-1 theo điểm, **không** dừng khi hai ứng viên sát nhau →
  rủi ro click nhầm. Xem §22 mục 1.
- `historical-influence: unproven`.

---

## 12. Repo #9 — unclecode/crawl4ai

- **Pinned**: `https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/README.md`
  · `https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/crawl4ai/__init__.py` · `https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/crawl4ai/async_webcrawler.py` · `https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/pyproject.toml`
- **License file**: `LICENSE` = Apache-2.0.
- **Level**: E2-static. `pyproject.toml`: name `Crawl4AI`, dynamic version, Python >=3.10,
  license Apache-2.0. `crawl4ai/__init__.py` (238 dòng) re-export `AsyncWebCrawler`,
  `CacheMode`, `BrowserConfig`, `CrawlerRunConfig`, `HTTPCrawlerConfig`, `LLMConfig`,
  `ProxyConfig`, `GeolocationConfig`, `SeedingConfig`, `VirtualScrollConfig`,
  `LinkPreviewConfig` → xác nhận cấu hình theo *config object*, không phải tham số rời.
- **Năng lực**: crawl → Markdown sạch cho LLM; deep crawl BFS có giới hạn; extract schema;
  search/SERP/answer (cloud); MCP.
- **Bài học**: (a) markdown là định dạng trao đổi mặc định; (b) depth/maxPages là tham số
  **bắt buộc**, không tuỳ chọn; (c) coverage/partial trả về cùng nội dung.
- **Đối chiếu**: `lib/tools/inspect.js` (`read_text mode:"markdown"` / `mode:"article"` qua
  `articleTextProbeExpr` trong `lib/tools-extras.js`), `test/unit/tools.test.mjs`.
- **Trạng thái**: `applied-analogous`.
- **Giới hạn**: không crawl, không BFS, không extract đa trang. Crawl nằm ở
  `docs/PLAN-WEB-MEMORY.md` §5 dạng policy opt-in depth 1/maxPages 5 — **chưa duyệt**.

---

## 13. Repo #10 — Skyvern-AI/skyvern

- **Pinned**: `https://github.com/Skyvern-AI/skyvern/blob/08aba256bc51f33487ea58e4e9b41d8476a8fc8d/README.md`
  · `https://github.com/Skyvern-AI/skyvern/blob/08aba256bc51f33487ea58e4e9b41d8476a8fc8d/skyvern/__init__.py` · `https://github.com/Skyvern-AI/skyvern/blob/08aba256bc51f33487ea58e4e9b41d8476a8fc8d/skyvern/forge/agent.py`
  · `https://github.com/Skyvern-AI/skyvern/blob/08aba256bc51f33487ea58e4e9b41d8476a8fc8d/skyvern/browser_extension/extension/manifest.json`
- **License file**: `LICENSE` = **AGPL-3.0**.
- **Level**: E2-static. `skyvern/__init__.py` (87 dòng) lazy-export `SkyvernPage`, `cached`
  qua `__getattr__`; `skyvern/forge/agent.py` tồn tại (agent chính);
  `browser_extension/extension/manifest.json`: MV3, name "Skyvern Agent" v0.2.15,
  description "Connects explicitly shared Chrome tabs to a local Skyvern browser session",
  `minimum_chrome_version: "138"` → **cùng ý tưởng "chia sẻ tab tường minh"** như
  BrowserSkill/lease của repo này.
- **Năng lực**: workflow browser bằng LLM + vision; SDK tương thích Playwright
  (`act/extract/validate/prompt`); no-code builder; action caching; self-host + cloud.
- **Bài học**: (a) selector truyền thống + fallback AI; (b) `validate` là tool riêng;
  (c) cache hành động đã thành công.
- **Đối chiếu**: `lib/captcha/*` (archetype/challenge/som), `lib/os-matrix/audits.mjs`
  (`auto_qa`, `diagnostics`), `lib/tools-assert.js` +
  `test/unit/assert-kinds.test.mjs`.
- **Trạng thái**: `applied-conceptual`. Xem §23 cho nghĩa vụ AGPL.
- **Giới hạn**: không vision model nội bộ — repo này **handoff** ảnh cho host LLM
  (`challenge_shot` → `challenge_answer`).

---

## 14. Repo #11 — microsoft/UFO

- **Pinned**: `https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/README.md`
  · `https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/galaxy/__init__.py` · `https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/galaxy/agents/constellation_agent.py`
- **License file**: `LICENSE` = MIT (Copyright Microsoft).
- **Level**: E2-static. `galaxy/__init__.py` (58 dòng) docstring: "UFO Galaxy Framework —
  A comprehensive framework for DAG-based task orchestration and device management", exports
  Constellation. Thư mục `galaxy/agents/` có `constellation_agent.py`,
  `constellation_agent_states.py`, `processors/strategies/{constellation_creation,
  constellation_editing,constellation_factory}_strategy.py` → xác nhận **DAG + strategy tạo/sửa
  constellation** là code thật, không chỉ slide.
- **Năng lực**: ConstellationAgent chia yêu cầu thành DAG nhiều device, gán thiết bị theo
  platform/resource/history, chạy song song, dataflow giữa task; device agents qua MCP.
- **Bài học**: (a) task DAG + gán thiết bị; (b) dataflow first-class; (c) mỗi device agent là
  tiến trình riêng.
- **Đối chiếu**: chỉ ở mức `docs/PLAN-WEB-MEMORY.md` §6 (task nhỏ, allowlist, checkpoint);
  `lib/workflow.js` là scenario nhiều tab, **không** phải DAG đa thiết bị.
- **Trạng thái**: `planned` (không có DAG engine).
- **Giới hạn**: không scheduler/device assignment. Ưu tiên thấp.

---

## 15. Repo #12 — simular-ai/Agent-S

- **Pinned**: `https://github.com/simular-ai/Agent-S/blob/0fff0e634869dab72027435b4586e62300185d41/README.md`
  · `https://github.com/simular-ai/Agent-S/blob/0fff0e634869dab72027435b4586e62300185d41/setup.py` · `https://github.com/simular-ai/Agent-S/blob/0fff0e634869dab72027435b4586e62300185d41/gui_agents/s3/agents/agent_s.py`
- **License file**: `LICENSE` = Apache-2.0.
- **Level**: E2-static. `setup.py`: package name **`gui-agents`**, version **0.3.2**,
  description "A library for creating general purpose GUI ag[ents]"; có rewrite link README
  sang GitHub blob. `gui_agents/s3/agents/agent_s.py` import
  `from gui_agents.s3.agents.grounding import ACI` và `...worker import Worker`
  → xác nhận **tách grounding (ACI) khỏi worker**.
- **Năng lực**: computer-use agent S1→S4; S4 "evolves the interfaces its agents work through
  from task experience"; grounding + hành vi giống người; macOS/Windows/Linux.
- **Bài học**: (a) tool surface cũng là thứ tối ưu được; (b) hành vi giống người cải thiện
  tỉ lệ thành công trên UI chống bot; (c) đo theo task, không theo bước.
- **Đối chiếu**: `lib/human/kinematics.mjs`, `human/mouse.mjs`, `human/typing.mjs`,
  `human/touch.mjs`, `human/scroll.mjs`, `lib/tools/pointer.js`; 13 file
  `test/unit/human-*.test.mjs`, `test/live/human-interaction.mjs`, `docs/human/WAVE-1.md`.
- **Trạng thái**: `applied-conceptual` (động học viết lại, không port).
- **Giới hạn**: không "evolve interface". Số OSWorld trong README là self-report.

---

## 16. Repo #13 — OpenInterpreter/open-interpreter

- **Pinned**: `https://github.com/OpenInterpreter/open-interpreter/blob/f12ce327eeee679d2f2f22ce23018b0db9ae092f/README.md`
  · `https://github.com/OpenInterpreter/open-interpreter/blob/f12ce327eeee679d2f2f22ce23018b0db9ae092f/codex-rs/core/src/lib.rs` · `https://github.com/OpenInterpreter/open-interpreter/blob/f12ce327eeee679d2f2f22ce23018b0db9ae092f/codex-rs/acp-server/Cargo.toml`
- **License file**: `LICENSE` = Apache-2.0, kèm `NOTICE`.
- **Level**: E2-static. `codex-rs/core/src/lib.rs` (257 dòng) là root của crate `codex-core`,
  `#![deny(clippy::print_stdout, clippy::print_stderr)]`, khai báo `mod apply_patch;`,
  `mod apps;`… → xác nhận đây là **bản Rust dựa trên Codex**, không phải Python cũ.
  `codex-rs/acp-server/Cargo.toml` tồn tại → ACP là crate riêng.
- **Năng lực**: harness emulation (`/harness`: claude-code, kimi-code, swe-agent, minimal…),
  ACP-compatible, Codex SDK compatible, sandbox native, skill dirs dùng chung
  (`AGENTS.md`, `.agents/skills`), MCP, hooks, permissions.
- **Bài học**: (a) portability qua chuẩn chung; (b) harness là biến số; (c) tách config
  riêng khỏi dữ liệu người dùng.
- **Đối chiếu**: `AGENTS.md`, `.opencode/agents/` (70 file sinh từ `agents/registry.json`),
  `skills/opencode-browser-control/SKILL.md`, `agents/tasks.json`.
- **Trạng thái**: `applied-conceptual`.
- **Giới hạn**: không nhiều harness, không ACP. Ưu tiên **không** (MCP stdio đủ).

---

## 17. Repo #14 — microsoft/OmniParser

- **Pinned**: `https://github.com/microsoft/OmniParser/blob/354021201345a96178360b28733573e27269f2de/README.md` (branch `master`)
  · `https://github.com/microsoft/OmniParser/blob/354021201345a96178360b28733573e27269f2de/util/utils.py` · `https://github.com/microsoft/OmniParser/blob/354021201345a96178360b28733573e27269f2de/requirements.txt`
- **License file**: `LICENSE` = **Creative Commons Attribution 4.0 International**
  ("Attribution 4.0 International … Creative Commons Corporation"). README badge ghi MIT →
  **hai nguồn không khớp**; tài liệu này ghi theo **file LICENSE quan sát được**.
  License của **model weights** trên HuggingFace **chưa kiểm tra** → unknown.
- **Level**: E2-static. `util/utils.py` = 550 dòng, có `get_caption_model_processor`
  (caption model), import `easyocr`, `ultralytics`, `supervision`, `transformers`.
  `requirements.txt`: `torch`, `easyocr`, `torchvision`, `supervision==0.18.0`, `openai==1.3.5`,
  `transformers`, `huggingface_hub`, `ultralytics==8.3.70`, `azure-identity`, `numpy==1.26.4`,
  `opencv-python`… → xác nhận phụ thuộc nặng, cần GPU/sidecar.
- **Năng lực**: parse screenshot thành element (icon detect + caption), "interactable"
  prediction, OmniTool điều khiển Windows 11 VM.
- **Bài học**: (a) vision grounding cần cả detect *và* caption; (b) "interactable?" là nhãn
  riêng; (c) model nặng → phải là sidecar.
- **Đối chiếu**: **không có**. Repo này đi hướng ngược: AX tree + `ref` (rẻ, xác định), chỉ
  vision khi bắt buộc (`challenge_shot` + host LLM); OCR nội bộ duy nhất là EasyOCR pair
  matcher cho xCaptcha (`lib/captcha/answer/*`).
- **Trạng thái**: `not-implemented` (cố ý).
- **Giới hạn**: thêm model = tăng size + quyền + latency. Ưu tiên thấp.

---

## 18. Graphify-Labs/graphify (riêng)

- **Pinned**: `https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/README.md` (branch `v8`)
  · `https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/graphify/__init__.py` · `https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/graphify/cli.py` · `https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/pyproject.toml`
  · `https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/LICENSE-MIT`
- **License files**: `LICENSE` = Apache License 2.0; **`LICENSE-MIT`** = MIT
  ("Copyright (c) 2026 Safi Shamsi"); `NOTICE` tồn tại (đã đọc nguyên văn bởi coordinator).
  Phạm vi **theo từng thành phần**: sản phẩm là Apache-2.0; các phần được đóng góp dưới MIT
  **trước khi** relicensing vẫn giữ MIT. **Không** phải "dual-license toàn bộ". Xem
  [NOTICE](https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/NOTICE)
  và [LICENSE-MIT](https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/LICENSE-MIT)
  (pinned); nghĩa vụ phụ thuộc **thành phần nào** được dùng (xem §23).
- **Level**: E2-static. `pyproject.toml`: name `graphifyy`, version **0.9.102**, build
  setuptools>=83. `graphify/__init__.py` dùng `__getattr__` lazy-import
  (`extract`, …) để `graphify install` chạy được trước khi có heavy deps.
  `graphify/cli.py` docstring: "graphify command dispatch — every non-install subcommand.
  Extracted verbatim from `__main__.main()` … Kept out of `__main__` to shrink the CLI entry
  module" → xác nhận **dispatch tách khỏi entry**.
- **Năng lực**: codebase → knowledge graph local deterministic AST (tree-sitter, ~40 ngôn
  ngữ), **không vector store**; edge `EXTRACTED`/`INFERRED`; `query`/`path`/`explain`;
  god nodes; community; `graph.html`; `graph.schema_version` + `graphify_version`.
- **Bài học**: (a) phân biệt extracted vs inferred là điều kiện để tin graph; (b) query trả
  subgraph có ngân sách token; (c) graph là artifact có version; (d) hook git để graph không
  lệch.
- **Đối chiếu**: `graphify-out/graph.json` — **baseline audit ban đầu 3105 node**, và graph
  **hiện tại đã tích hợp** 3173 node / 8351 edge tại commit `a7a8f74` (khác baseline, xem
  §26.1); `graphify-out/GRAPH_REPORT.md`, `graphify-out/wiki/`, `.graphifyignore`,
  `AGENTS.md` (luật "query trước grep").
- **Trạng thái**: `applied-direct` — **công cụ phát triển**, không ship vào extension.
- **Giới hạn**: **không** còn tuyên bố chung "graph stale". Con số 3105 là baseline của audit
  này; graph tích hợp hiện tại 3173/8351 @ `a7a8f74`. CBM index vẫn là generation gốc của
  main (chưa có path memory mới) — điều này **không** đồng nghĩa "global graph corrupt".
  Không dùng graph để khẳng định "không còn chỗ khác".

---

## 19. DeusData/codebase-memory-mcp (riêng)

- **Pinned**: `https://github.com/DeusData/codebase-memory-mcp/blob/e0c7a1da6c067149716afad5a06f2465c114840d/README.md`
  · `https://github.com/DeusData/codebase-memory-mcp/blob/e0c7a1da6c067149716afad5a06f2465c114840d/src/main.c` · `https://github.com/DeusData/codebase-memory-mcp/blob/e0c7a1da6c067149716afad5a06f2465c114840d/pkg/go/go.mod` · `https://github.com/DeusData/codebase-memory-mcp/blob/e0c7a1da6c067149716afad5a06f2465c114840d/internal/cbm/ac.c`
- **License file**: `LICENSE` = MIT (Copyright 2025 DeusData).
- **Level**: E2-static. `src/main.c` header: "main.c — Entry point for codebase-memory-mcp.
  Modes: …". `pkg/go/go.mod`: `module github.com/DeusData/codebase-memory-mcp/pkg/go`,
  `go 1.26.1`. `internal/cbm/` có `ac.c/ac.h` (Aho-Corasick), `arena.c/arena.h`
  → xác nhận engine C thật (search text + arena alloc).
  **Anchor do coordinator cung cấp (đã kiểm chứng bằng đọc đúng dòng)**:
  - `src/mcp/mcp.c:4102–4138` — `bm25_build_match` phát ra **token ASCII có giới hạn**
    (`[A-Za-z0-9_]`) nối bằng `OR`; guard `if (!query || !out || out_size < BM25_MIN_BUF)
    return 0;` → **bounded buffer**, **không** phải chuỗi term có trích dẫn.
  - `src/mcp/mcp.c:4494–4571` — `bm25_search(...)` nhận `project/file_pattern/label/kind`;
    **inner candidate cap diễn ra trước** các filter project/file/kind trong SQL được xem.
    **Không** khẳng định CBM lọc mọi namespace trước candidate cap.
  - `src/store/store.c:573–591` — comment "FTS5 contentless virtual table for BM25 full-text
    search. Contentless (content='') means FTS5 stores only the inverted index, not a copy of
    the source text" + `CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(name,
    qualified_name, label, file_path, body, content='', ...)` → **contentless FTS5**.
  - `src/store/store.c:837` — "camelCase splitter for FTS5 indexing … Emits the original
    identifier plus a space-separated split version" → **index cả identifier gốc và bản tách
    camelCase**, để query kiểu "bm25 search" khớp `bm25Search`.
  → CBM hỗ trợ **term ASCII nối OR có giới hạn buffer + BM25**; đây **không** phải runtime
  integration của repo này — chỉ là tham chiếu thiết kế cho WM07 (sparse retrieval).
  WM07 với **Unicode / quoted terms** là **adaptation do mình dự kiến**, **không** phải code
  upstream chính xác.
- **Năng lực**: graph symbol/edge bền; MCP tools `search_graph`, `trace_path`,
  `get_code_snippet`, `query_graph`, `get_architecture`, `check_index_coverage`; CBM Lens;
  change-aware test selection.
- **Bài học**: (a) coverage API buộc phải nói rõ chỗ **không** có dữ liệu; (b) generation/
  freshness trả kèm kết quả; (c) graph-first giảm token so với grep toàn repo.
- **Đối chiếu**: `docs/ATTRIBUTION.md` (commit `10ab613`, 2026-10-22), `docs/GRAPH-AUDIT.md`,
  `AGENTS.md` (priority order + evidence tiers Scout/Verify/Auditor).
- **Trạng thái**: `applied-direct` — công cụ phát triển, **không** dependency runtime.
- **Giới hạn**: generation `2026-11-03T23:40Z` **chưa có** `memory/*`; đã đọc source trực
  tiếp. Cần re-index sau merge.

---

## 20. Repo bổ sung (8) — nhóm 17–24

Tiêu chí: memory/retrieval, doc extraction, browser control, desktop orchestration, eval —
**không** chọn theo độ nổi tiếng.

### 20.1 microsoft/markitdown (#17)

- **Pinned**: `https://github.com/microsoft/markitdown/blob/7482c092d9c0074a89803c9fdb63a969e7fe17fc/README.md`
  · `https://github.com/microsoft/markitdown/blob/7482c092d9c0074a89803c9fdb63a969e7fe17fc/packages/markitdown/src/markitdown/_markitdown.py` · `https://github.com/microsoft/markitdown/blob/7482c092d9c0074a89803c9fdb63a969e7fe17fc/packages/markitdown/pyproject.toml`
- **License file**: MIT (Copyright Microsoft). **Level**: E2-static.
- `_markitdown.py` bắt đầu bằng `import mimetypes, os, re, sys, shutil` → dispatcher theo
  MIME/extension thật; repo có `packages/markitdown-mcp`, `markitdown-ocr`,
  `markitdown-sample-plugin` → kiến trúc **plugin theo converter**.
- **Bài học**: (a) một hàm convert hẹp (`convert_stream`, `convert_local`) thay vì "đọc mọi
  thứ"; (b) README cảnh báo chạy với quyền tiến trình → phải sanitize input.
- **Đối chiếu**: `read_text mode:"markdown"` chỉ cho trang đang mở; **không** convert file.
- **Trạng thái**: `planned` (chỉ khi cần ingest tài liệu offline). **Giới hạn**: thêm Python
  sidecar → ưu tiên thấp.

### 20.2 ChromeDevTools/chrome-devtools-mcp (#18)

- **Pinned**: `https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/0877ee00d2e43c1c04bba275e7d08cc1033e36e9/README.md`
  · `https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/0877ee00d2e43c1c04bba275e7d08cc1033e36e9/src/index.ts` · `https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/0877ee00d2e43c1c04bba275e7d08cc1033e36e9/src/tools/performance.ts`
- **License file**: Apache-2.0. **Level**: E2-static (header
  `Copyright 2026 Google LLC / SPDX-License-Identifier: Apache-2.0`, tool `performance` riêng).
- **Bài học**: (a) performance *insight* khác metrics thô; (b) source map cho console;
  (c) telemetry **mặc định bật** + CrUX gọi dịch vụ ngoài → repo này **không** làm vậy.
- **Đối chiếu**: `lib/trace.js` + `trace{action:"otel"}`, `lib/os-matrix/audits.mjs`
  (`mode:"performance"`), `console_messages`.
- **Trạng thái**: `applied-conceptual`. **Không** dùng Puppeteer (dùng `chrome.debugger`).
- **Giới hạn**: không CrUX/field data, không source map đầy đủ.

### 20.3 microsoft/playwright-mcp (#19)

- **Pinned**: `https://github.com/microsoft/playwright-mcp/blob/50b004fb3d3ee17f9710f067ed1b6d59fd16e4a1/README.md`
  · `https://github.com/microsoft/playwright-mcp/blob/50b004fb3d3ee17f9710f067ed1b6d59fd16e4a1/index.js` · `https://github.com/microsoft/playwright-mcp/blob/50b004fb3d3ee17f9710f067ed1b6d59fd16e4a1/package.json`
- **License file**: Apache-2.0. **Level**: E2-static (`index.js` entrypoint, header
  Microsoft).
- **Trạng thái**: `rejected`. Lý do: browser tách rời/Playwright trái mục tiêu "profile thật";
  đã có bảng so sánh trong `README.md`. Chỉ dùng làm **đối chứng hành vi** (ref/snapshot).
  `historical-influence: unproven`.

### 20.4 getzep/graphiti (#20)

- **Pinned**: `https://github.com/getzep/graphiti/blob/fb60e59d4a208c99e7d0186ee6335d2a257f17f2/README.md`
  · `https://github.com/getzep/graphiti/blob/fb60e59d4a208c99e7d0186ee6335d2a257f17f2/graphiti_core/graphiti.py`
- **License file**: Apache-2.0. **Level**: E2-static (`graphiti.py` header Zep Software,
  Apache-2.0).
- **Bài học**: (a) bitemporal (valid time vs ingest time); (b) provenance tới nguồn;
  (c) cập nhật tăng dần không recompute.
- **Đối chiếu**: `docs/PLAN-WEB-MEMORY.md` §4–5 (revision digest, `observedAt`, freshness
  unknown/stale, edge `sourceRevision → targetURL`) — **cùng ý tưởng, chưa code**.
- **Trạng thái**: `applied-conceptual`. WM04 **vẫn đang triển khai** → giữ `planned`.

### 20.5 mem0ai/mem0 (#21)

- **Pinned**: `https://github.com/mem0ai/mem0/blob/ed1f10fc87080f0b67f99be370817504888462ab/README.md`
  · `https://github.com/mem0ai/mem0/blob/ed1f10fc87080f0b67f99be370817504888462ab/mem0/memory/main.py`
- **License file**: Apache-2.0. **Level**: E2-static (`mem0/memory/main.py` entrypoint chính,
  import `concurrent.futures`, `hashlib`…).
- **Bài học**: (a) API memory tối giản (add/search/get); (b) namespace theo user/agent/session;
  (c) tránh biến memory thành chat log.
- **Đối chiếu**: `memory/src/cache.mjs` — `createMemoryCache`,
  `MemoryCacheError`, giới hạn `maxEntries=64`, `maxBytes=8MiB`, `maxEntryBytes=256KiB`,
  `ttlMs=5 phút`, `enabled=false` mặc định, copy bất biến (dùng `getOwnPropertyDescriptor`),
  mã lỗi `E_BAD_ARGS` / `E_CACHE_ENTRY_TOO_LARGE`.
- **Trạng thái**: `applied-conceptual` (WM01 đã code).

### 20.6 D4Vinci/Scrapling (#22)

- **Pinned**: `https://github.com/D4Vinci/Scrapling/blob/6384909076f541651b6c465d73aa372e824eb280/README.md`
  · `https://github.com/D4Vinci/Scrapling/blob/6384909076f541651b6c465d73aa372e824eb280/scrapling/parser.py` · `https://github.com/D4Vinci/Scrapling/blob/6384909076f541651b6c465d73aa372e824eb280/scrapling/engines/toolbelt/__init__.py`
- **License file**: BSD-3-Clause (Copyright 2024 Karim shoair). **Level**: E2-static
  (`parser.py` import `SequenceMatcher` từ `difflib` → adaptive matching thật).
- **Bài học**: (a) adaptive selector phải có ngưỡng và phải báo khi không chắc;
  (b) fingerprint đổi theo trang.
- **Đối chiếu**: `lib/dom.js` `healSelector` (dòng 12) — tokenize + score role/name + ngưỡng
  `0.5`, trả `confidence`.
- **Trạng thái**: `applied-conceptual`. Rủi ro thiếu ambiguity-stop (xem §22 mục 1).

### 20.7 ethz-spylab/agentdojo (#23)

- **Pinned**: `https://github.com/ethz-spylab/agentdojo/blob/089ed468cf3ed0322acc66b0211f26d9d90dbf60/README.md`
  · `https://github.com/ethz-spylab/agentdojo/blob/089ed468cf3ed0322acc66b0211f26d9d90dbf60/src/agentdojo/task_suite/task_suite.py`
- **License file**: MIT. **Level**: E2-static (`task_suite` package + `load_suites.py`,
  `task_combinators.py` → suite/combinator thật).
- **Bài học**: (a) đo **utility và attack success cùng lúc**; (b) defense là biến số thử được;
  (c) suite tách theo domain.
- **Đối chiếu**: `audit { mode:"prompt_injection" }` trong `lib/os-matrix/audits.mjs`,
  `sanitizePromptInjectionText` (`lib/tools-extras.js`), `lib/claude/sanitize.mjs`,
  `test/unit/phase-n-claude-parity.test.mjs` — **có detector, chưa có harness eval**.
- **Trạng thái**: `planned` cho eval.

### 20.8 ServiceNow/BrowserGym (#24)

- **Pinned**: `https://github.com/ServiceNow/BrowserGym/blob/27a90ce815098f43414e93491e06907af468e45b/README.md`
  · `https://github.com/ServiceNow/BrowserGym/blob/27a90ce815098f43414e93491e06907af468e45b/browsergym/core/src/browsergym/core/env.py` · `https://github.com/ServiceNow/BrowserGym/blob/27a90ce815098f43414e93491e06907af468e45b/browsergym/core/pyproject.toml`
- **License file**: `LICENSE` text = **Apache-2.0** ("Copyright 2024 ServiceNow … Apache
  License, Version 2.0"); GitHub API trước đó báo `NOASSERTION` → **API và file không khớp**;
  ghi theo file.
- **Level**: E2-static. `browsergym/core/.../env.py` là env core; monorepo có
  `assistantbench`, `miniwob`, `webarena`, `visualwebarena`, `webarenalite` → xác nhận
  **mỗi benchmark là package riêng**.
- **Bài học**: (a) cùng interface observation/action cho nhiều benchmark; (b) reset/cleanup
  là một phần contract.
- **Đối chiếu**: `bench/scenario-runner.mjs`, `bench/agent-eval.mjs`,
  `bench/eval-policies.mjs`, `bench/mcp-rigorous-eval.mjs`, `test/live/features.mjs`.
- **Trạng thái**: `planned` (eval nội bộ có, chưa tích hợp BrowserGym).

---

## 21. Phần còn lại của manifest (25–33)

### 21.1 web-arena-x/webarena (#25)

- **Pinned**: `https://github.com/web-arena-x/webarena/blob/dce04686a56253aefba7b18a4fa0937cf1dc987b/README.md`
  · `https://github.com/web-arena-x/webarena/blob/dce04686a56253aefba7b18a4fa0937cf1dc987b/browser_env/envs.py` · `https://github.com/web-arena-x/webarena/blob/dce04686a56253aefba7b18a4fa0937cf1dc987b/setup.py`
- **License file**: Apache-2.0. **Level**: E2-static (`browser_env/envs.py` import
  `json`/`re`/`time`; package `browser_env`, `evaluation_harness`, `agent` tồn tại).
- **Năng lực**: môi trường web thật + evaluation harness cho agent.
- **Đối chiếu**: nêu trong `docs/PLAN-WEB-MEMORY.md` §8 như **phương pháp** cho eval memory;
  `ROADMAP-2026.md`, `PLAN-v2.9.md` có nhắc. **Trạng thái**: `planned`.

### 21.2 beir-cellar/beir (#26)

- **Pinned**: `https://github.com/beir-cellar/beir/blob/ef83d29307061c65d04b035b4f4e7c18bd8374af/README.md`
  · `https://github.com/beir-cellar/beir/blob/ef83d29307061c65d04b035b4f4e7c18bd8374af/beir/retrieval/evaluation.py` · `https://github.com/beir-cellar/beir/blob/ef83d29307061c65d04b035b4f4e7c18bd8374af/pyproject.toml`
- **License file**: Apache-2.0 (+`NOTICE.txt`). **Level**: E2-static
  (`evaluation.py` import `pytrec_eval`, các metric `mrr`, `recall_cap`, `top_k_accuracy`).
- **Bài học**: metric retrieval phải chuẩn hoá theo qrels; nDCG@10/Recall@k/MRR là bộ tối
  thiểu.
- **Đối chiếu**: `docs/PLAN-WEB-MEMORY.md` §8 (BEIR là 1 trong 5 nguồn eval). **Trạng thái**:
  `planned` — chưa có harness.

### 21.3 zhizhuodemao/js-reverse-mcp (#27)

- **Pinned**: `https://github.com/zhizhuodemao/js-reverse-mcp/blob/bf7dc506e8743ba1ec5bd3325c91818b9192e40e/README.md`
  · `https://github.com/zhizhuodemao/js-reverse-mcp/blob/bf7dc506e8743ba1ec5bd3325c91818b9192e40e/src/index.ts` · `https://github.com/zhizhuodemao/js-reverse-mcp/blob/bf7dc506e8743ba1ec5bd3325c91818b9192e40e/package.json`
- **License file**: Apache-2.0 (header `Copyright 2025 Google LLC /
  SPDX-License-Identifier: Apache-2.0` trong `src/index.ts`). **Level**: E2-static.
- **Năng lực**: MCP cho debug JavaScript trong Chrome — breakpoint, network, console.
- **Bài học**: (a) debugger surface nên tách khỏi automation surface; (b) cần eval/`evals`
  riêng cho tool debug.
- **Đối chiếu**: repo này **không** có breakpoint API; chỉ `cdp_raw` escape hatch +
  `console_messages` + `network`. `docs/ATTRIBUTION.md` ghi đã đối chiếu ý tưởng
  network/console và **không clone** (quyết định giữ nguyên).
- **Trạng thái**: `applied-conceptual`. Không copy.

### 21.4 vmoranv/jshookmcp (#28)

- **Pinned**: `https://github.com/vmoranv/jshookmcp/blob/0002c79aeaa33864b115296bb270a026fd1662a4/README.md`
  · `https://github.com/vmoranv/jshookmcp/blob/0002c79aeaa33864b115296bb270a026fd1662a4/src/index.ts`
- **License file**: AGPL-3.0. **Level**: E2-static (`src/index.ts` bootstrap
  `MCPServer`, `getConfig`, `validateConfig`).
- **Năng lực**: MCP server cho hook/instrument JS runtime.
- **Trạng thái**: `planned` / **not-implemented** cho runtime integration — chưa chọn nhúng
  hoặc sao chép code; cần đánh giá nghĩa vụ AGPL và phạm vi component trước quyết định
  phân phối. Ý tưởng/chức năng tương tự **không** tự bị loại chỉ vì license upstream; xem §23.
- `historical-influence: unproven`.

### 21.5 Mouseww/anything-analyzer (#29)

- **Pinned**: `https://github.com/Mouseww/anything-analyzer/blob/6ae7becb256428407e3297f9fa35611ef8711e01/README.md`
  · `https://github.com/Mouseww/anything-analyzer/blob/6ae7becb256428407e3297f9fa35611ef8711e01/src/main/index.ts` · `https://github.com/Mouseww/anything-analyzer/blob/6ae7becb256428407e3297f9fa35611ef8711e01/package.json`
- **License file**: Apache-2.0. **Level**: E2-static. `src/main/index.ts` là Electron main:
  `app`, `BrowserWindow`, `crashReporter`, `initLogger`, `getDatabase`, `runMigrations`
  → xác nhận app desktop có DB + migration.
- **Năng lực**: phân tích trang (Electron), lưu kết quả vào DB local, migration schema.
- **Bài học**: (a) migration schema tường minh ngay từ đầu; (b) DB local + log tách khỏi UI.
- **Đối chiếu**: `memory/` **chưa** có DB (SQLite vẫn pending); `lib/visual-store.js` dùng
  `chrome.storage.session`, không migration. → **Bài học chưa áp dụng**.
- **Trạng thái**: `applied-conceptual`.

### 21.6 greekr4/rever-browser (#30)

- **Pinned**: `https://github.com/greekr4/rever-browser/blob/9782d041c02258b0414ec651e2b90560502fbc48/README.md`
  · `https://github.com/greekr4/rever-browser/blob/9782d041c02258b0414ec651e2b90560502fbc48/src/main/acp-session.ts` · `https://github.com/greekr4/rever-browser/blob/9782d041c02258b0414ec651e2b90560502fbc48/skills/rever/SKILL.md`
- **License file**: MIT (Copyright 2026 TaeVirus) + `NOTICE`. **Level**: E2-static.
  `acp-session.ts` dùng `spawn`/`ChildProcessByStdio` + `delimiter`, `isAbsolute` → ACP
  session thật (spawn agent CLI), `skills/rever/SKILL.md` tồn tại.
- **Năng lực**: Electron browser + ACP agent session + skill pack trong app.
- **Bài học**: (a) ACP cho phép cắm agent ngoài vào app desktop; (b) skill nằm trong app,
  version theo app.
- **Đối chiếu**: repo này dùng MCP stdio; **không** ACP. Skill pack có nhưng **drift**
  (§24 mục 4).
- **Trạng thái**: `applied-conceptual`.

### 21.7 DeliciousBuding/codex-browser-bridge (#31)

- **Pinned**: `https://github.com/DeliciousBuding/codex-browser-bridge/blob/b80eb52d01c4750a63d395d95c8dbecb1b4172f9/README.md`
  · `https://github.com/DeliciousBuding/codex-browser-bridge/blob/b80eb52d01c4750a63d395d95c8dbecb1b4172f9/src/main.rs` · `https://github.com/DeliciousBuding/codex-browser-bridge/blob/b80eb52d01c4750a63d395d95c8dbecb1b4172f9/Cargo.toml`
- **License file**: MIT. **Level**: E2-static. `src/main.rs` khai báo crate modules
  `cli, client, config, discovery, doctor, logging, mcp, session`; dùng `clap` `ValueEnum`
  → xác nhận **discovery + doctor + session** là module riêng.
- **Năng lực**: bridge giữa Codex và browser, có discovery/doctor.
- **Bài học**: (a) **discovery** (tìm browser/daemon) là module riêng, không nhét vào client;
  (b) doctor tách khỏi runtime; (c) bridge viết bằng Rust, không Node.
- **Đối chiếu**: repo này có `lib/ws-client.js` + `lib/browser-id.js` + lock theo port +
  `scripts/human-doctor.mjs`; **không** có module `discovery` riêng cho browser instance.
  → **Bài học một phần chưa áp dụng** (multi-browser discovery đang nằm trong bridge.js).
- **Trạng thái**: `applied-conceptual`.

### 21.8 alexgaoth/awesome-reverse-engineered (#32)

- **Pinned**: `https://github.com/alexgaoth/awesome-reverse-engineered/blob/239895f122fe38d27c7d5def6469fcb789214748/README.md`
  · `https://github.com/alexgaoth/awesome-reverse-engineered/blob/239895f122fe38d27c7d5def6469fcb789214748/data/entries.json` · `https://github.com/alexgaoth/awesome-reverse-engineered/blob/239895f122fe38d27c7d5def6469fcb789214748/mcp/pyproject.toml`
- **License files**: `LICENSE` MIT + `LICENSE-DATA` (dữ liệu) → **hai phạm vi license khác
  nhau**; dùng `data/entries.json` phải xử lý theo `LICENSE-DATA`.
- **Level**: E2-static (đọc `data/entries.json` + README; **không** chạy `re_index.py`).
- **Vai trò**: index 12.000+ project reverse-engineered; là nguồn của skill
  `find-reverse-engineered`.
- **Đối chiếu**: `docs/ATTRIBUTION.md` ghi đã tra index và tìm `js-reverse-mcp`,
  `ios-webkit-debug-proxy`; quyết định **không clone** vì đã có CDP layer.
- **Trạng thái**: `applied-direct` (dùng như **index tra cứu**, không ship).

### 21.9 morluto/rea (#33)

- **Pinned**: `https://github.com/morluto/rea/blob/982e750a7079dd7bad41a1cb2919b5438fdb2d7f/README.md`
  · `https://github.com/morluto/rea/blob/982e750a7079dd7bad41a1cb2919b5438fdb2d7f/src/cli.ts` · `https://github.com/morluto/rea/blob/982e750a7079dd7bad41a1cb2919b5438fdb2d7f/package.json`
- **License file**: MIT. **Level**: E2-static. `src/cli.ts` là entrypoint thật (import
  `node:fs`, `node:os`, `writeAmpRegistrationBackup` từ `./cli/ampRegistrationBackup.js`);
  repo có `bridge/`, `tests/conformance/readiness/{electron,javascript-cli}` → có bộ
  conformance cho target Electron/JS CLI.
- **Năng lực**: reverse-engineering có kiểm chứng (evidence + coverage), nhiều provider
  (native/managed/Electron/browser), conformance tests cho target.
- **Bài học**: (a) **evidence + coverage** phải là output hạng nhất; (b) phân loại target
  (native/Electron/JS CLI) quyết định công cụ; (c) **source đầy đủ thì không cần REA** —
  đúng như skill nói.
- **Đối chiếu**: `AGENTS.md` (evidence tiers Scout/Verify/Auditor + `check_index_coverage`),
  `docs/ATTRIBUTION.md` (evidence > inference, coverage caveat).
- **Trạng thái**: `applied-conceptual` (mượn **quy trình**, không dùng tool).
- **Ghi chú**: skill `reverse-engineer-anything` **đã được gọi/đọc** và đã **route đúng**:
  target ở đây là source đầy đủ nên chuyển sang phân tích source thông thường; **các binary
  engine không được chạy**.

---

## 22. Đã học → đã code → chưa áp dụng → thiếu

### 22.1 Đã code và có test (applied)

| Năng lực | File neo | Test |
|---|---|---|
| Snapshot AX + ref ổn định + diff + cache theo generation | `lib/snapshot.js`, `lib/ax.js`, `lib/axcache.js`, `lib/refs.js` | `test/unit/snapshot.test.mjs`, `snapshot-cache.test.mjs`, `refs.test.mjs` |
| Actionability 5-point occlusion + fail-closed | `lib/actionability.js`, `lib/dom.js` | `test/unit/actionability.test.mjs` |
| Retry có điều kiện + settle | `lib/retry.js`, `lib/settle.js`, `lib/wait.js` | `retry.test.mjs`, `settle.test.mjs`, `wait.test.mjs` |
| Human layer | `lib/human/*` (9 file), `lib/tools/{pointer,keyboard,scroll,device}.js` | 13 `test/unit/human-*.test.mjs`, `test/live/human-interaction.mjs` |
| Captcha | `lib/captcha/*` (12 file) | `captcha-2captcha`, `captcha-governance`, `captcha-orchestration`, `captcha-vlm` |
| Audit | `lib/os-matrix/audits.mjs`, `lib/a11y.js` | `phase-j-uiux-audit`, `phase-k-responsive-mcp`, `a11y.test.mjs` |
| Emulation/device | `lib/os-matrix/browser.mjs`, `lib/device-registry.mjs` | `device-registry.test.mjs`, `phase-k-responsive-mcp.test.mjs` |
| Network HAR/WS/mock/replay | `lib/network-events.js`, `lib/tools-extras.js` | `network-events.test.mjs` (+ integration) |
| Trace/OTel/replay-plan | `lib/trace.js`, `lib/tools-trace.js` | `trace.test.mjs`, `tools-trace.test.mjs`, `test/integration/trace-replay-policy.test.mjs` |
| Visual regression | `lib/visual-store.js`, `lib/tools-visual.js`, `lib/png.js`, `lib/mask.js` | `visual.test.mjs`, `visual-state.test.mjs`, `screenshot-redaction.test.mjs` |
| WebMCP | `lib/webmcp.js` | `webmcp.test.mjs` + integration |
| Workflow nhiều tab | `lib/workflow.js` | `workflow.test.mjs`, `workflow-tabs.test.mjs` |
| Session/policy | `lib/session.js`, `lib/policy.js` | `session.test.mjs`, `test/integration/session-policy.test.mjs`, `policy.test.mjs` |
| TOTP/HOTP/WebAuthn | `lib/auth.js` | `auth.test.mjs` |
| Leases | `lib/leases.js` | `leases.test.mjs`, `test/live/lease.mjs` |
| Memory V1 | `memory/src/cache.mjs` (286 dòng), `memory/src/capture.mjs` (732), `memory/bench/relay-probe.mjs` (987), `memory/test/fixtures/capture.html` (48) | `memory/test/cache.test.mjs` (593), `capture.test.mjs` (938), `relay-probe.test.mjs` (1148) |

### 22.2 Trạng thái memory theo xác nhận của coordinator

| Task | Trạng thái xác nhận | Ghi chú |
|---|---|---|
| WM01 cache RAM | **đã triển khai** (host-only, fixture) | `memory/src/cache.mjs` |
| WM02 relay probe | **đã triển khai** | `memory/bench/relay-probe.mjs` |
| WM03 capture + provenance | **đã triển khai** | `memory/src/capture.mjs` |
| WM06 chunk planner | **27 pure-chunk test pass** (`a27`) — **chưa** mark full done khi index API còn thiếu | coordinator xác nhận |
| WM08 link/revision | **26 pure-link test pass** (`a26`) — **chưa** mark full done khi index API còn thiếu | coordinator xác nhận |
| WM06+WM08 combined | **264 pass** | pure memory suite **tích hợp**, gộp hai phần trên |
| Core gate | **13/13 pass**, chỉ chạy **1018 core test** | **độc lập** với memory suite 264; gate xanh **không** bao hàm memory |
| WM04 persistence SQLite + grant | **đang review** — candidate isolated hiện tại: **317/317 memory test** (**53 store**); StageC path/quota đã sửa; còn independent review | **chưa accepted**; giữ `planned` |
| WM05 forget/revoke, WM07 search, WM09 MCP, WM10 eval, WM11 docs | **not done** | chưa có diff/verify |

Ghi chú trung thực: bản trước ghi suite "211 test" (đo trước WM06) và liệt kê WM06 là
`planned`; hai điểm đó **đã sửa**. **Không** mark full WM06/WM08 là "done" trong khi index
API (SQLite) chưa có. **Không** suy rộng cho WM04–WM11.

Hai con số memory **phải tách biệt**: **264** = suite tích hợp (WM06 27 pure-chunk +
WM08 26 pure-link và các test hiện có); **317** = candidate WM04 trong worktree isolated
(53 store test), **chưa** merge/accepted. Core gate 1018 test là phạm vi khác.

### 22.3 Học nhưng **chưa** áp dụng (`planned` / `prototype`)

| Ý tưởng | Nguồn | Vì sao chưa |
|---|---|---|
| Persistence SQLite + grant/ACL | graphiti, mem0, WM04 | WM04 đang triển khai, chưa verify |
| Forget/revoke + tombstone | mem0, WM05 | phụ thuộc WM04 |
| Sparse retrieval FTS5/BM25 | BEIR, WM07, **CBM** (`src/mcp/mcp.c:4102–4138,4494–4571`; `src/store/store.c:573–591,837`) | phụ thuộc schema; CBM chỉ là **tham chiếu thiết kế** (contentless FTS5 + camelCase split + term ASCII nối OR có bounded buffer), **không** phải runtime integration. WM07 Unicode/quoted term là adaptation dự kiến của mình |
| Graph link + revision | graphiti, WM08 | phụ thuộc capture/search |
| Companion MCP memory | mem0, WM09 | chưa mở, không đổi MCP hiện có |
| Eval web-memory (nDCG/Recall/citation) | BEIR, webarena, BrowserGym, WM10 | chưa freeze qrels/heldout |
| Crawl có policy (depth 1/maxPages 5) | crawl4ai | chưa duyệt policy; rủi ro SSRF/redirect |
| Desktop AX control thật | agent-desktop, UFO | ngoài mục tiêu, cần tiến trình host riêng |
| Vision grounding nội bộ | OmniParser, Skyvern | tăng size/quyền/latency |
| Multi-device DAG | UFO | không cần cho "một browser thật" |
| Harness emulation / ACP | open-interpreter, rever-browser | đã có MCP stdio |
| Observation cache + `view` | BrowserSkill, **stagehand** (`packages/extension/clients/cacheClient.ts:118`) | `axcache` mất khi SW restart; stagehand tách cache sau transport interface |
| Agent window + reconcile | BrowserSkill | hiện dùng lease |
| Record MP4 | BrowserSkill, agent-browser | chỉ có GIF |
| File → Markdown offline | markitdown | ngoài scope, cần sidecar |
| DB + migration cho memory | anything-analyzer | WM04 chưa xong |
| Module `discovery` riêng cho browser instance | codex-browser-bridge | đang nằm trong `bridge.js` |
| CrUX/field performance | chrome-devtools-mcp | không gọi dịch vụ ngoài |

### 22.4 **Thiếu** đã xác định (missing) — liệt kê tường minh

1. **Ambiguity-stop khi self-heal.** `lib/dom.js` `healSelector` (dòng 12) chọn top-1 theo
   điểm, ngưỡng `0.5`, **không** so top-2. → Đề xuất `E_AMBIGUOUS_TARGET` + danh sách ứng
   viên khi `top1 - top2 < ngưỡng`. **Chưa có test.**
2. **Memory chưa persist.** Capture mất khi process dừng (đúng thiết kế V1). SQLite vẫn
   pending (WM04).
3. **Graph/index so với feature worktree.** CBM index **generation gốc của `main`
   `2026-11-03`** chưa có các path memory của feature worktree → đã **đọc source trực tiếp**
   làm fallback. Graphify **đã được tích hợp/cập nhật** tại `a7a8f74` (**3173 node / 8351
   edge**); **baseline audit 3105 node là con số riêng, tách biệt** — không mâu thuẫn.
4. **Skill pack drift.** `skills/opencode-browser-control/SKILL.md` ghi "v4.5" và
   "47 tool" (và "58 subagent" trong frontmatter), trong khi package `2.41.0`, **96 tool**,
   **70** subagent. Gate `docs` chỉ kiểm README, **không** kiểm SKILL.md.
5. **Không có eval chống prompt injection end-to-end.** Có detector
   (`audit{mode:"prompt_injection"}`), chưa có harness kiểu AgentDojo.
6. **Không có benchmark retrieval cho memory** → chưa thể nói memory tốt hơn đọc trực tiếp.
7. **`E_*` coverage chưa đều.** Một số nhánh `device`/`human` trả lỗi chung, thiếu `hint`
   (trái LL-CORE-02 trong `docs/LESSONS-LEARNED.md`).
8. **Không có module discovery riêng** cho nhiều browser instance.

### 22.5 **Chưa triển khai** (not-implemented) — liệt kê tường minh

Các năng lực **không** có trong repo này, không có plan đã duyệt:

- Desktop/AX control (macOS AX, Windows UIA, Linux AT-SPI).
- Vision grounding nội bộ / OCR toàn trang (chỉ EasyOCR pair matcher cho xCaptcha).
- Crawl đa trang, BFS, extract đa trang.
- Proxy chain / IP rotation.
- Self-host browser sandbox.
- Record MP4.
- ACP server; nhiều harness.
- Agent loop LLM nội bộ.
- Multi-device DAG / scheduler.
- Temporal knowledge graph (bitemporal) — chỉ có trong plan.
- File → Markdown offline cho PDF/DOCX/PPTX.
- Field performance (CrUX) / source map đầy đủ cho console.
- JS breakpoint/instrumentation API.

### 22.6 **Cố ý** không làm (rejected)

| Ý tưởng | Nguồn | Lý do |
|---|---|---|
| Playwright/Puppeteer làm transport | playwright-mcp, chrome-devtools-mcp | **Chưa** thay transport CDP hiện có để tránh thêm stack trùng lặp; **khả năng attach profile thật phụ thuộc chế độ** (các tool này có thể attach Chrome thật) |
| `<all_urls>` + content script | stagehand manifest, nhiều repo | tăng quyền + bị anti-bot; đã bỏ (`README.md`) |
| Nhúng LLM/vision vào extension | browser-use, skyvern, OmniParser | size + CSP + quyền |
| Self-host sandbox | steel-browser | mô hình profile sạch trái mục tiêu |

**Chưa quyết định (pending), không nằm trong bảng rejected**: code từ repo AGPL (§21.4
jshookmcp, skyvern) — chưa quyết định nhúng/sao chép; cần đánh giá nghĩa vụ **theo component**.
Không loại ý tưởng tương tự chỉ vì license.

---

## 23. License — file quan sát được và nghĩa vụ còn phải xử lý

Đây **không** phải kết luận pháp lý. Bảng ghi: (a) file license thực tế đọc được trong bản
clone; (b) nghĩa vụ **có thể** phát sinh nếu tái sử dụng **từng thành phần**; (c) việc cần
làm trước khi dùng.

| Repo | File license quan sát được | Nếu tái sử dụng code, nghĩa vụ cần xử lý | Trạng thái xử lý |
|---|---|---|---|
| omniget | `LICENSE` GPL-3.0 | GPL-3.0 có điều khoản copyleft mạnh; **chưa** có quyết định dùng code | không dùng code |
| skyvern | `LICENSE` AGPL-3.0 | AGPL có điều khoản mạng; **chưa** có quyết định dùng code | không dùng code |
| jshookmcp | `LICENSE` AGPL-3.0 | như trên | `planned`/not-implemented — chưa nhúng/sao chép; cần đánh giá AGPL + phạm vi component trước khi phân phối |
| OmniParser | `LICENSE` CC BY 4.0 | CC BY yêu cầu attribution + chỉ rõ thay đổi; **weights** license chưa kiểm tra | không dùng |
| graphify | `LICENSE` Apache-2.0 **+** `LICENSE-MIT` + `NOTICE` | sản phẩm Apache-2.0; phần đóng góp MIT **trước** relicensing giữ MIT → xác định **thành phần** dùng theo license nào; nếu Apache-2.0 thì giữ `NOTICE` | dùng như tool, không ship |
| CBM | `LICENSE` MIT | giữ copyright + permission notice nếu copy | dùng như tool |
| markitdown, BrowserSkill, browser-use, stagehand, UFO, agentdojo, rea, rever-browser, codex-browser-bridge, awesome-reverse-engineered | MIT | giữ copyright + permission notice | chưa copy |
| agent-desktop, agent-browser, steel-browser, crawl4ai, Agent-S, open-interpreter, chrome-devtools-mcp, playwright-mcp, graphiti, mem0, BrowserGym(file), webarena, beir, anything-analyzer, js-reverse-mcp | Apache-2.0 | giữ `NOTICE`/attribution, kèm điều khoản patent | chưa copy |
| Scrapling | BSD-3-Clause | attribution + không dùng tên tổ chức để quảng cáo | chưa copy |
| awesome-reverse-engineered | MIT + `LICENSE-DATA` | dữ liệu (`data/entries.json`) theo `LICENSE-DATA`, **khác** code | chỉ tra cứu |

**Việc còn phải làm (componentwise, trước khi copy bất kỳ dòng nào)**: xác định thành phần →
đọc license file tương ứng → thêm attribution/NOTICE vào `docs/ATTRIBUTION.md` → ghi rõ
"adapted from" trong commit message. Hiện **chưa** có copy code nào từ 33 repo.

---

## 24. Unknown / chưa xác minh

1. `aidev.edu.vn/repos` — bảng rỗng nạp động, **không** trích được; không dùng.
2. HN/X — **đã tìm kiếm hạn chế**, không phải khảo sát đầy đủ. HN: 2 thread liên quan
   (`news.ycombinator.com/item?id=49301201` — thảo luận Graft vs Graphify, gồm **self-report
   của tác giả**, chưa kiểm chứng; `news.ycombinator.com/item?id=41378691` — Graphiti Show HN,
   tổng quan từ tác giả nguồn) → dùng làm **bối cảnh/khám phá**, **không** phải bằng chứng
   feature/benchmark. X: truy vấn `codebase-memory-mcp` trả kết quả không liên quan; **không**
   xác nhận được post đáng tin nào. Không đưa ra tuyên bố về chất lượng nguồn.
3. Benchmark trong README upstream — vendor self-report, chưa tái lập.
4. **Skill drift** đã xác nhận bằng đọc file: `SKILL.md` ghi "v4.5", "47 tool", "58 subagent";
   `package.json` 2.41.0; `lib/protocol.js` 96 tool; `agents/registry.json` 70 agent.
5. `OmniParser`: file `LICENSE` = CC BY 4.0 nhưng README badge MIT → **mâu thuẫn chưa giải
   quyết**; weights chưa kiểm tra.
6. `BrowserGym`: GitHub API báo `NOASSERTION`, file `LICENSE` là text Apache-2.0 → ghi theo
   file nhưng **chưa** có xác nhận từ maintainer.
7. `graphify`: `NOTICE` **đã được đọc nguyên văn** (coordinator): sản phẩm Apache-2.0; các
   phần đóng góp dưới MIT **trước** khi relicensing vẫn giữ MIT → **không** phải blanket
   dual-license. Đã link pinned `NOTICE` + `LICENSE-MIT` và qualify theo từng component (§18).
8. Lịch sử: shallow clone (depth=1) ⇒ **không** thể chứng minh/bác bỏ ảnh hưởng lịch sử.
9. WM04–WM05, WM07–WM11: chưa có diff/verify; **WM04 vẫn đang triển khai**.
10. Chưa đo lại gate/test sau khi viết tài liệu này (coordinator sở hữu).
11. Không có repo nào ở mức `E3-runtime`.

---

## 25. Ưu tiên đề xuất

| # | Việc | Vì sao | Loại |
|---:|---|---|---|
| 1 | Re-index CBM + `graphify update` sau merge memory | graph hiện thiếu `memory/*`; kết luận dựa trên graph đang rủi ro | `tooling` |
| 2 | Ambiguity-stop cho `healSelector` | chống click nhầm — ưu tiên #1 sản phẩm | `code` |
| 3 | Đồng bộ `SKILL.md` (96 tool / 2.41.0 / 70 agent) + thêm gate check | drift đã tồn tại | `docs` + `gate` |
| 4 | Harness eval prompt-injection (AgentDojo subset) | có detector nhưng chưa chứng minh hiệu quả | `eval` |
| 5 | Eval retrieval memory (BEIR-style, 60 câu VN/EN) | không có số thì không được tuyên bố tốt hơn | `eval` — sau WM07 |
| 6 | Observation cache có `view` | giảm token/latency | `feature` |
| 7 | Rà `E_*` cho `device`/`human` | mọi lỗi phải có code + hint | `quality` |
| 8 | Tách module `discovery` cho nhiều browser instance | theo codex-browser-bridge | `refactor` |

---

## 26. Độ sâu bằng chứng theo từng repo (**partial**, không phải full audit)

Bảng này nói rõ **đã đọc gì** trong mỗi bản clone. Không dòng nào nghĩa là "đã đọc toàn bộ".

| Repo | File đã đọc trong clone | Độ sâu |
|---|---|---|
| omniget | `manifest.json`, `src/background.js`, `src/cookies.js` | manifest + 2 module |
| Agent-Reach | `pyproject.toml`, `agent_reach/cli.py` | config + entrypoint |
| browser-use | `pyproject.toml`, `agent/service.py` (header/size), `mcp/manifest.json`, `tokens/views.py:65` | config + entrypoint + 1 anchor |
| agent-desktop | `crates/core/Cargo.toml`, `src/lib.rs`, `refs/mod.rs`, `snapshot/mod.rs` (header) | module headers |
| BrowserSkill | `bsk-protocol/Cargo.toml`, `bsk-protocol/src/lib.rs` | config + module list |
| agent-browser | `cli/Cargo.toml`, `cli/src/main.rs` (header/size) | config + entrypoint |
| steel-browser | `api/package.json`, `api/src/index.ts`, `modules/actions/*` (đường dẫn) | config + entrypoint |
| stagehand | `package.json`, `extension/manifest.json`, `runtime.ts` (imports), `clients/cacheClient.ts:118`, `protocol/stagehand.v4.json` | manifest + 2 anchor |
| crawl4ai | `pyproject.toml`, `crawl4ai/__init__.py` | config + entrypoint |
| skyvern | `skyvern/__init__.py`, `browser_extension/.../manifest.json`, `forge/agent.py` | manifest + entrypoint |
| UFO | `galaxy/__init__.py`, `galaxy/agents/constellation_agent.py` + strategies (đường dẫn) | package docstring + file list |
| Agent-S | `setup.py`, `gui_agents/s3/agents/agent_s.py` (imports) | entrypoint + module header |
| open-interpreter | `codex-rs/core/src/lib.rs`, `codex-rs/acp-server/Cargo.toml` | entrypoint |
| OmniParser | `LICENSE`, `util/utils.py` (header/size), `requirements.txt` | license + util + deps |
| graphify | `LICENSE`, `LICENSE-MIT`, `pyproject.toml`, `graphify/__init__.py`, `graphify/cli.py` | license + config + 2 entrypoint |
| CBM | `src/main.c`, `pkg/go/go.mod`, `src/mcp/mcp.c:4102/4494`, `src/store/store.c:573–591/837` | entrypoint + 2 module anchor |
| markitdown | `packages/markitdown/pyproject.toml`, `_markitdown.py` (header) | config + entrypoint |
| chrome-devtools-mcp | `src/index.ts`, `src/tools/performance.ts` (header) | entrypoint + 1 tool |
| playwright-mcp | `index.js`, `package.json` | entrypoint + config |
| graphiti | `graphiti_core/graphiti.py` (header) | entrypoint |
| mem0 | `mem0/memory/main.py` (header) | entrypoint |
| Scrapling | `scrapling/parser.py` (imports), `engines/toolbelt/__init__.py` | module |
| agentdojo | `task_suite/task_suite.py`, `load_suites.py` (tồn tại) | module list |
| BrowserGym | `browsergym/core/.../env.py`, `core/pyproject.toml` | module + config |
| webarena | `browser_env/envs.py` (header), `setup.py` | module |
| beir | `beir/retrieval/evaluation.py` (header), `pyproject.toml` | module |
| js-reverse-mcp | `src/index.ts` (license header), `package.json` | entrypoint header |
| jshookmcp | `src/index.ts` (bootstrap imports) | entrypoint header |
| anything-analyzer | `src/main/index.ts` (imports), `package.json` | entrypoint |
| rever-browser | `src/main/acp-session.ts` (imports), `skills/rever/SKILL.md` | module |
| codex-browser-bridge | `src/main.rs` (imports), `Cargo.toml` | entrypoint |
| awesome-reverse-engineered | `README.md`, `data/entries.json`, `LICENSE-DATA` | data index |
| rea | `src/cli.ts` (imports), `package.json` | entrypoint |

Tổng: **33/33** repo có ≥1 file **thực** trong clone được đọc (không chỉ README).
**14/14** repo yêu cầu có **entrypoint/config thật** được đọc.
**Nhưng chỉ 6 repo** đọc tới *module logic* (omniget, stagehand, CBM, agent-desktop, Agent-S,
UFO); phần còn lại dừng ở entrypoint/header → toàn tài liệu là **partial audit**.
Độ sâu này **không** phải đọc logic đầy đủ cho cả 33 repo — không suy rộng thành "đã hiểu
hết logic".

### 26.1 Trạng thái graph/index (phân biệt nguồn)

| Nguồn | Trạng thái | Ai xác nhận |
|---|---|---|
| Graphify baseline audit (worktree này) | **3105 node** — baseline ban đầu, **tách biệt** với graph tích hợp | tự đọc file lúc truy vấn |
| Graphify tích hợp hiện tại | **3173 node / 8351 edge**, commit `a7a8f74` (chunks `b155c07`; links `a7a8f74`) | coordinator xác nhận — **chưa** xác minh trong worktree này |
| CBM index của extension | vẫn generation gốc của main `2026-11-03T23:40:16Z`; chưa có path memory mới (`memory/*` báo `missing`) | tự gọi `check_index_coverage` |

Không suy diễn thêm từ các con số này. CBM index cũ **không** đồng nghĩa graph toàn cục
"corrupt"; chỉ là chưa re-index theo path mới. Không merge/push lên `main`.

## 27. Handoff

```
Task: repo-capability-audit (docs/REPO-CAPABILITY-AUDIT.md) — PARTIAL audit, có biên
Đã làm:
  - 33/33 repo trong D:\repo\REPOSITORIES.json có mặt trong ma trận §1 (HEAD pin từ manifest).
  - 14/14 repo yêu cầu: có entrypoint/config thật được đọc (Level E2-static) + pinned blob URL.
  - 108 pinned URL đã kiểm **độc lập bởi root**: 0 sai SHA, 0 sai path (đối chiếu tồn tại
    file trong clone). Coordinator đã đối chiếu ngữ nghĩa: 8/8 README riêng (§20.1–20.8) thuộc đúng repo.
  - Sửa lỗi coordinator nêu: symbol healSelector (lib/dom.js:12), coverage 28+4=32,
    thêm anchor CBM (mcp.c:4102/4494; store.c:573-591,837), stagehand cacheClient.ts:118,
    browser-use tokens/views.py:65.
  - Memory: WM06 27 pure-chunk (`a27`) + WM08 26 pure-link (`a26`), **memory suite tích hợp
    264 pass** — **tách biệt** với **core gate 13/13 chạy 1018 core test**. **WM04 chưa
    accepted**: candidate isolated hiện 317/317 memory (53 store), còn StageC path/quota
    correction + independent review. **WM05/07/09/10/11 not done**; **không** mark full
    WM06/08 khi index API (SQLite) chưa có.
  - Ghi rõ 26.1: graphify baseline audit 3105 node (tách biệt) vs tích hợp 3173/8351 @ a7a8f74;
    CBM index vẫn generation gốc main (không phải "global graph corrupt").
  - Acquisition bổ sung: 9 submodule cấp 1 + 7 nested chromium.googlesource.com (đã authorize)
    + archive nguồn unblob byte-exact (xem §27.1).
Bằng chứng:
  - 96 tool đếm từ lib/protocol.js (không đổi).
  - CBM coverage 32 path = 28 metadata_match + 4 missing (4 path memory/* đọc source trực tiếp).
  - Không repo nào E3-runtime; không chạy script repo ngoài; không chạy gate/test.
Rủi ro còn lại:
  - PARTIAL: chỉ 6 repo đọc tới module logic (không phải đọc logic đầy đủ cả 33); còn lại
    entrypoint/header.
  - aidev.edu.vn không đọc được; HN/X chỉ tìm hạn chế (context, không benchmark);
    benchmark là self-report.
  - OmniParser license mâu thuẫn (file CC BY 4.0 vs badge MIT); weights chưa kiểm tra.
  - BrowserGym: API NOASSERTION vs file Apache-2.0.
  - Shallow clone => không kết luận lịch sử/ảnh hưởng.
  - unblob không checkout được vì fixture có tên chứa ký tự `?` không hợp lệ trên Windows
    (không phải do Unicode nói chung) → giữ nguyên là failure, nội dung pinned lưu trong TAR
    byte-exact.
  - WM04/WM05/WM07-WM11 chưa verify.
Task tiếp theo đề xuất: (1) re-index graph, (2) ambiguity-stop, (3) sync SKILL.md.
Không commit / không push / không sửa ngoài docs/REPO-CAPABILITY-AUDIT.md.
```

### 27.1 Kết quả acquisition (submodule + nested + archive)

Nguồn sự thật: `D:\repo\REPOSITORIES.json` (cùng lúc cập nhật). Tất cả shallow `depth=1`,
LFS smudge tắt, hooks tắt, không cài/chạy gì từ repo.

**33 repo cha** — HEAD **không đổi**, 32/33 worktree sạch. `morluto/rea` hiện `M
third_party/unblob` (xem dưới); **HEAD commit không đổi**.

**9 submodule cấp 1**: 8/9 checkout đúng pinned gitlink.

| Parent | Path | Pinned = actual |
|---|---|---|
| Skyvern-AI/skyvern | integrations/n8n | ok `c0400660` |
| ChromeDevTools/chrome-devtools-mcp | third_party/devtools-frontend | ok `473d7d4f` |
| mem0ai/mem0 | evaluation | ok `4b61c5d3` |
| beir-cellar/beir | examples/…/beir-ColBERT | ok `1bf6fdad` |
| morluto/rea | third_party/jadx-headless-mcp | ok `5844800a` |
| morluto/rea | third_party/binwalk | ok `4fdab3d4` |
| **morluto/rea** | **third_party/unblob** | **failed** — xem dưới |
| morluto/rea | third_party/ghidra-nativeaot | ok `effeb734` |
| morluto/rea | third_party/wakaru | ok `8219bf50` |

**unblob — failure thật, không workaround NTFS.** Pinned `1fcc7a0a…` chứa fixture mà **tên
file trong source không tương thích trên Windows** — cụ thể có tên chứa ký tự `?`
(`.HFS+ Private Directory Data?`), là ký tự **không hợp lệ** trên Windows. Checkout vì vậy
**không hoàn tất**; `core.protectNTFS` **không** bị tắt. Lưu ý: tên Unicode bình thường
(ví dụ tên tiếng Hungary `árvíztűrő tükörfúrógép`) **không** tự nó là không hợp lệ — nguyên
nhân là các tên fixture không tương thích ở trên, không phải "mọi Unicode đều bất khả thi
trên NTFS". Nội dung pinned được bảo toàn nguyên byte trong
**`D:\repo\unblob-1fcc7a0a-source.tar`**:
- tạo bằng `git archive` trên đúng object pinned, chạy qua git Linux (WSL) với
  `-c core.autocrlf=false -c core.eol=lf` — **không** đổi config persisted.
- **5.427.200 byte**, SHA256 `1661E27582B46B902DD4816B51FFD603D2F45CE73D63B0AE019A8B927F3ACEEC`.
- Kiểm **từng blob**: SHA1(`blob <len>\0<payload>`) cho **3086/3086** regular file + symlink
  so với `git ls-tree` → **0 mismatch**, 0 CRLF-explained, 0 member lạ. Kết quả: `EXACT_BYTE_OK`.
- Bản archive đầu tiên (280 MB, SHA256 `705D15…`) bị CRLF và đã bị **thay** bởi bản exact-byte.

**7 nested submodule** (đã được coordinator authorize đúng 7 URL
`chromium.googlesource.com`; GitHub-only được nới **chỉ** cho các URL này): **7/7** checkout
đúng pinned gitlink — `build` `bc700b75`, `buildtools` `885ac570`,
`lldb-eval/src` `e87123a7`, `llvm/src` `3c51ea36`, `clang-format/script` `9f796802`,
`depot_tools` `006c1455`, `inspector_protocol` `e7943497`. Không clone recursive thêm URL nào
chưa review. `core.longpaths=true` chỉ đặt local cho `devtools-frontend` (đường dẫn dài);
không đổi thiết lập an toàn NTFS.

**Đĩa**: ~3.42 TB free trước/sau. Không ghi ngoài `D:\repo` và file doc này. Không commit/push.
## 28. Hai nguồn eval bổ sung sau bản khảo sát 33 repo

Coordinator đã bổ sung source của hai repo từng được dẫn trong PLAN-WEB-MEMORY. Manifest hiện có 35 repo cha, 34 worktree sạch; morluto/rea vẫn có checkout unblob chưa hoàn tất và archive nguyên byte đã xác minh. Các bảng 33 repo và mức E2 phía trên là snapshot của nhóm khảo sát ban đầu.

| Nguồn | Commit đã pin | Đã đọc | Bài học / trạng thái |
|---|---|---|---|
| StonyBrookNLP/musique | 922ac98f19a201998dbdae6d7f2887a5258dbdeb | README, LICENSE (CC BY 4.0) | Tách chất lượng câu trả lời, supporting evidence và answer sufficiency; giữ document/question family cùng split để giảm leakage. Tham chiếu phương pháp, chưa chạy benchmark hoặc tải dataset/model. |
| princeton-nlp/ALCE | 246c476a4edfc564266b7346b6e29ef4861ae937 | README, LICENSE (MIT) | Tách fluency, correctness và citation quality; đánh giá citation cần supporting passage thay vì chỉ đếm URL. Tham chiếu phương pháp, chưa chạy benchmark hoặc tải dataset/model. |

Nguồn pin: [MuSiQue README](https://github.com/StonyBrookNLP/musique/blob/922ac98f19a201998dbdae6d7f2887a5258dbdeb/README.md), [MuSiQue LICENSE](https://github.com/StonyBrookNLP/musique/blob/922ac98f19a201998dbdae6d7f2887a5258dbdeb/LICENSE), [ALCE README](https://github.com/princeton-nlp/ALCE/blob/246c476a4edfc564266b7346b6e29ef4861ae937/README.md), [ALCE LICENSE](https://github.com/princeton-nlp/ALCE/blob/246c476a4edfc564266b7346b6e29ef4861ae937/LICENSE).

Đây là bằng chứng README/license, không nâng hai repo này lên mức audit logic hoặc E3-runtime. Dataset, weights, external indexes và dependencies không tự có chỉ vì đã git clone. Harness nội bộ/adapted subset phải ghi đúng phạm vi, không nhận điểm leaderboard hoặc chứng nhận của hai benchmark.

## 29. Live AIDev follow-up and three additional references

Coordinator follow-up, 2026-11-05: the earlier static-page limitation is superseded for this observation. OpenCode Browser Control opened an owned scratch tab at https://aidev.edu.vn/repos, read the rendered accessibility tree and its first table, then closed that tab. This was a bounded catalog sample, not an exhaustive scrape. Catalog descriptions and star counts were not treated as proof of functionality.

The selected source collection is now 38 parent repositories. The coordinator verified all 38 HEADs and remotes; 37 parent worktrees are clean and the previously documented REA/unblob checkout remains incomplete. The three new clones have no .gitmodules, use depth 1, and were not installed or executed.

| Repository | Pinned source | Observed license file | Lesson and current status |
|---|---|---|---|
| thedotmack/claude-mem | [README](https://github.com/thedotmack/claude-mem/blob/d8bf121ae98063e5e3158befff33a9d635c0246b/README.md) | Apache-2.0; NOTICE present | Layered retrieval: compact result IDs, timeline context, then selected observations. Conceptual reference only; no runtime integration. README says four tools but its visible list has three, so exact server parity is unverified. Its token-saving estimate is upstream self-report, not our measurement. |
| cloudflare/security-audit-skill | [README](https://github.com/cloudflare/security-audit-skill/blob/c1c8a8c1471069fb0e188eeaff69b8e8db6564a8/README.md) | MIT | Separate candidate discovery, independent validation, structured confirmed/needs_validation/rejected records and coverage accounting. Reference for process improvements; skill not installed and upstream validators not executed. |
| max-sixty/worktrunk | [README](https://github.com/max-sixty/worktrunk/blob/78e1357583f1cc6bdfd29ae34f177430244b5e9c/README.md) | MIT OR Apache-2.0 as stated in LICENSE | Branch-addressed worktrees and workflow hooks. Reference for repeated task automation; current isolation continues through Paseo/Git, with no new Worktrunk dependency. |

Evidence depth for these three references is README/license inspection only. Their implementation logic, runtime behavior and all-feature inventories have not been audited. Sources were treated as untrusted data; no install commands, hooks or external scripts were run.
