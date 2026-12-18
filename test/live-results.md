# Live results - 2026-10-24/25


## TikTok follow/unfollow (`tiktok_follow`, runtime v2.42.0, 2026-11-06)

Tab thật, Chrome thật, tài khoản thật `@hack.ip3` (2 following, 2 followers).

### 1. Dry-run (không đụng tài khoản) — 3/3 PASS

`node test/live/tiktok-follow.mjs`

- PASS mở tab scratch TikTok.
- PASS `tiktok_follow` dry-run: `total=3, done=0`, mọi mục `planned`, không click.
- PASS từ chối tab không phải TikTok (`E_BAD_ARGS`).

### 2. Real round-trip — phát hiện 3 lỗi thật, đã sửa

`node test/live/tiktok-follow-live.mjs --yes`

**Lỗi 1 — báo thành công giả.** Lần đầu tool báo `done` nhưng reload profile
vẫn "Follow". TikTok bật `aria-label` theo optimistic UI và
`/api/commit/follow/user/` trả `status_code:0, follow_status:1` dù không lưu.
→ Sửa: verify bằng `relation` server-render trong
`__UNIVERSAL_DATA_FOR_REHYDRATION__` sau khi tải lại. Không lưu →
`E_ASSERTION_FAILED`.

**Lỗi 2 — probe session sai.** `assertLoggedIn` cũ đọc `document.cookie`, nhưng
`sessionid`/`sid_tt`/`sid_guard`/`uid_tt` đều là **HttpOnly** nên
`document.cookie` không bao giờ thấy → chặn nhầm phiên đã đăng nhập thật.
Ngoài ra `guest_mode_flag=1` vẫn còn sau khi đăng nhập nên không dùng làm tiêu chí.
→ Sửa: đọc cookie qua CDP `Network.getCookies`, xác nhận danh tính qua
`/passport/web/account/info/`.

**Lỗi 3 — click tổng hợp.** `clickFollowButton` cũ chỉ gọi `btn.click()`
(synthetic, `isTrusted=false`). → Sửa: ưu tiên `Input.dispatchMouseEvent`
(trusted), fallback DOM.

### 3. Kết luận về giới hạn (bằng chứng quyết định)

Sau khi sửa, tool **báo đúng sự thật** thay vì báo giả:

```
FAIL follow @nasa [E_ASSERTION_FAILED] TikTok khong luu follow @nasa (server van relation=0)
FAIL unfollow @sharedoancntt [E_ASSERTION_FAILED] ... (server van relation=1)
```

Nguyên nhân không phải extension. Bằng chứng đo được trên cùng phiên:

| Kiểm chứng | Kết quả |
|---|---|
| Request follow (CDP Network) | `200 POST /api/commit/follow/user/` có `X-Bogus=1` + `msToken` (giống request đọc hoạt động) |
| Response body | `{"follow_status":1,"status_code":0}` |
| Danh sách Following (API `/api/user/list/`, server thật) | vẫn `2`: `sharedoancntt`, `share.tai.lieu` — không thêm `nasa` |
| Unfollow tài khoản đang follow thật | `relation` vẫn `1` — không huy được |
| Like (write khác, đo `diggCount`) | `17 → 17` — không đổi |
| **Bấm tay bằng chuột thật, debugger đã tách** | **KHÔNG lưu** (`@nasa` vẫn `relation=0`) |
| `relation` cho tài khoản đang follow thật | `1` (đúng) → field này dùng được làm ground truth |

Vì `relation` trả `1` chính xác cho 2 tài khoản đang follow, còn mọi write mới
đều bị bỏ — kể cả khi bấm tay không có debugger — kết luận là **TikTok đang hạn
chế write trên tài khoản/phiên Chrome này**, không phải lỗi extension.

### 4. Trạng thái tính năng

- Logic extension: đúng và fail-closed (không bao giờ báo thành công giả).
- Chưa chứng minh được follow/unfollow thật lưu thành công, vì môi trường hiện
  tại bị TikTok chặn write.
- Cần: một tài khoản TikTok không bị hạn chế để chạy
  `node test/live/tiktok-follow-live.mjs --yes` (script tự hoàn tác và assert
  `following-count` về giá trị ban đầu).

## T53 - Advanced forms (branch `feat/t53-forms`, runtime v2.15.0)

- **Unit/gate:** 453 test pass (26 test moi trong `test/unit/forms.test.mjs`),
  12/12 gate, 47 tool (khong them tool/quyen).
- **Live `test/live/forms.mjs`** (fixture `127.0.0.1:5193`, extension dang load
  la v2.15.0 nen chi phan nao da co tren build moi duoc tinh PASS):
  - PASS `set_value` text (`applied=Nguyen`).
  - PASS date: `2026-10-25` duoc browser chap nhan, co `input` + `change`.
  - PASS multi-file: 2 file vao `FileList` (`a.txt`, `b.txt`, tong 9 byte).
  - PASS `fill_form` text + time (2/2 field).
  - PARTIAL contenteditable: value duoc set nhung thieu `beforeinput` + `blur`
    (v2.15 dung `el.textContent`). Branch: select-all + `Input.insertText` +
    `change`/`blur` + assert text (unit evidence).
  - PARTIAL `click dragTo`: v2.15 bo qua tham so (`via=dom`, drag log rong).
    Branch: `DragEvent` + `DataTransfer`, `E_UNSUPPORTED` neu khong
    `preventDefault` dragover.
  - PARTIAL `type paste`: v2.15 bo qua `paste` (`via=insertText`, khong co event
    `paste`). Branch: `ClipboardEvent` + insert bang input that, khong clipboard
    permission.
  - PARTIAL invalid date: v2.15 tra `applied=""` (browser xoa value) ma khong
    loi. Branch: `E_BAD_ARGS` + `field`.
  - Tong: **5 PASS, 4 PARTIAL, 0 FAIL**. PARTIAL duoc ghi ro, khong danh dong
    nhu PASS; branch chua duoc load nen khong claim live cho duong moi.

## T52 - Multi-tab workflow (branch `feat/t52-multi-tab`, runtime v2.14.0)

- **Unit/gate:** 328 test pass, 12/12 gate.
- **Live `test/live/workflow-tabs.mjs`:** PASS trên extension v2.14.0 (Chrome 155):
  - 2 tab logic (`login`, `app`) map đúng; 6/6 step (`#login` chỉ ở tab login,
    `#load` chỉ ở tab app).
  - Scenario lỗi: `FAIL tab "app" step 2 (assert): E_ASSERTION_FAILED` — đúng tab
    logic + số thứ tự step.
  - Cleanup đóng 4 tab runner tạo (2 lượt), tab sentinel có sẵn vẫn mở.
- **Scenario library `--all`:** 5/5 file, 18 step (thêm `bench/scenarios/tabs.json`).
- **Ghi chú:** extension đang load là v2.14.0, không reload worktree; T52 chỉ sửa
  Node runner + helper thuần trong `lib/workflow.js`, không đổi quyền/tool.

## v2.13.0 — Phase A: scenario, capabilities, lease, assert kinds, replay

- **Unit/gate:** 227 test pass, 12/12 gate, 43 tool, 23 subagent.
- **Live v2.13.0 (Chrome 155): 23/23 PASS**
  - capability manifest: 43 tool, protocol 2, `tabs_lease` risk write
  - assert network status 200, console error `live-console-error`, url hiện tại
  - trace replay: dry-run 2 executable; execute 2/2, destructive confirm
  - settle/actionability/self-heal/OTel/visual vẫn xanh
- **Scenario library:** 4/4 file, 12 step (login, spa-fetch, iframe-frame,
  download-file).
- **Tab lease live:** 2 WebSocket client; owner thao tác được, client khác
  `E_TAB_LEASED`, unlease mở quyền.
- **Eval:** 10/10, 31 calls, p50 31ms, p95 1273ms.
- **Download:** complete, `oc-v22-1792873792598.txt`.
- **Package:** `dist/opencode-browser-control-v2.13.0.zip`.

## v2.12.0 — Settle + visual mask

- **Unit/gate:** 207 test pass, 12/12 gate, 41 tool, 23 subagent.
- **Live v2.12.0 (Chrome 155): 20/20 PASS**
  - settle `waitedMs=189`, stable=true
  - visual mask `#clock`: mask=1, changed=**0** dù clock đổi
  - assert/actionability/self-heal/OTel/visual vẫn xanh
- **Eval:** 10/10, 31 calls, p50 16ms, p95 672ms.
- **Download:** complete, `oc-v22-1792871615404.txt`.
- **Mask:** ẩn cả baseline/compare; mask khác baseline → `E_BAD_ARGS`.

## v2.11 harness — Scenario JSON + policy eval

- **Unit/gate:** 203 test pass, 12/12 gate, 41 tool, 23 subagent.
- **Scenario JSON:** `login-form` **4/4 step** (set_value ×2, click, assert).
- **Policy eval:** fast/default/strict đều **10/10**.
  - p50: fast 266ms, default 20ms, strict 46ms
  - p95: fast 2908ms, default **472ms**, strict 972ms
  - recommendation: **default** (không đổi default).
- **Extension runtime:** v2.10.0 (không đổi code extension trong T36/T37).

## v2.10.0 — Assert/verify UI

- **Unit/gate:** 203 test pass, 12/12 gate, 41 tool, 23 subagent.
- **Live v2.10.0 (Chrome 155): 18/18 PASS**
  - assert visible/text/count `#hero` PASS
  - assert text sai → `E_ASSERTION_FAILED` sau 150ms
  - actionability, self-heal cache, retry, OTel, visual vẫn xanh
- **Eval harness:** 10/10 = pass@1 100%; 31 calls; p50 **14ms**, p95 **570ms**.
- **Download regression:** complete,
  `oc-v22-1792866392008.txt`, body `downloaded-v22`.

## v2.9.0 — Actionability preset + Agent eval harness

- **Unit/gate:** 200 test pass, 12/12 gate, 40 tool, 22 subagent.
- **Live v2.9.0 (Chrome 155): 16/16 PASS**
  - actionability `policy=fast`, `waitedMs=50`, stable=true
  - self-heal cache `source:"cache"`, retry/OTel/visual vẫn xanh
- **Agent eval harness (10 scenario): 10/10 = pass@1 100%**
  - 30 tool calls; p50 **11ms**, p95 **718ms**
  - scenario: snapshot/click, find, form, SPA wait, iframe, self-heal,
    network HAR, visual diff, download, trace OTel
- **Download regression:** complete,
  `oc-v22-1792865479574.txt`, body `downloaded-v22`.

## v2.8.0 — Ref hint cache tự động self-heal

- **Unit/gate:** 197 test pass, 12/12 gate, 40 tool, 22 subagent.
- **Live v2.8.0 (Chrome 155): 16/16 PASS**
  - self-heal explicit: ref `e999999` → button `OK`, matches=1
  - **self-heal từ cache**: snapshot ref `e15`, reload, `selfHeal:true` →
    `source:"cache"`, button `OK`
  - actionability `waitedMs=56`, stable=true
  - OTel 2 spans, visual diff 47.254 px, trace generation 7
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792864995831.txt`, body `downloaded-v22`.
- **An toàn:** hint chỉ role/name + URL, TTL 10 phút, không text/cookie/token;
  khác URL hoặc nhiều match → dừng.

## v2.7.0 — Self-heal theo role/name

- **Unit/gate:** 193 test pass, 12/12 gate, 40 tool, 22 subagent.
- **Live v2.7.0 (Chrome 155): 15/15 PASS**
  - self-heal ref `e999999` → button `OK`, `matches=1`, click thành công
  - actionability `waitedMs=53`, stable=true
  - retry exhaustion, OTel 2 spans, visual diff 47.254 px vẫn xanh
  - trace generation 5, 1 destructive
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792863288677.txt`, body `downloaded-v22`.
- **An toàn:** 0 match → `E_REF_NOT_FOUND`; >1 match → `E_AMBIGUOUS`,
  không click; chỉ chạy khi `confirmRetry`.

## v2.6.0 — Actionability wait

- **Unit/gate:** 189 test pass, 12/12 gate, 40 tool, 18 subagent.
- **Live v2.6.0 (Chrome 155): 14/14 PASS**
  - `click` + `waitActionable`: `waitedMs=53`, `stable=true`
  - `confirmRetry`: `retryAttempts=1`; exhaustion metadata đúng
  - OTel: 2 spans, traceId 32 hex; visual diff 47.254 px
  - PDF/emulation/offline/audit/highlight/HAR/trace/downloads vẫn xanh
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792862845219.txt`, body `downloaded-v22`.
- **An toàn:** mặc định `waitActionable=false`; timeout trả
  `E_NOT_INTERACTIVE`, không retry sau dispatch.

## v2.5.0 — OTel GenAI export + self-healing retry

- **Unit/gate:** 187 test pass, 12/12 gate, 40 tool, 18 subagent.
- **Live v2.5.0 (Chrome 155): 13/13 PASS**
  - `click` + `confirmRetry` + selector: `retryAttempts=1`, `retried=false`
  - retry exhaustion: `E_REF_NOT_FOUND ... [attempts=3 exhausted]`
  - `trace_otel`: 2 spans, traceId 32 hex, span name `tool.snapshot`
  - PDF/emulation/offline/audit/highlight/HAR/trace/visual vẫn xanh
  - trace: 3 entry, generation 4, 1 destructive
  - visual: 47.254 px, ratio 85.75%, settled=true
  - `downloads_auto_allow` → `setting:"allow"`
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792861534277.txt`, body `downloaded-v22`.
- **OTel privacy:** span chỉ có tool name/latency/status/generation/retry;
  không args, result, text, URL, cookie, token. Export offline, không gửi đi.

## v2.4.0 — Self-healing retry có điều kiện

- **Unit/gate:** 185 test pass, 12/12 gate, 40 tool, 18 subagent.
- **Live v2.4.0 (Chrome 155): 12/12 PASS**
  - `click` + `confirmRetry:true` + selector: `retryAttempts=1`, `retried=false`
  - retry exhaustion: selector sai → `E_REF_NOT_FOUND ... [attempts=3 exhausted]`
  - PDF/emulation/offline/audit/highlight/HAR/trace/visual vẫn xanh
  - trace: 3 entry, generation 4, 1 destructive
  - visual: 47.254 px, ratio 85.75%, settled=true
  - `downloads_auto_allow` → `setting:"allow"`
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792860857777.txt`, body `downloaded-v22`.
- **Retry unit:** 4 test cho `withRetry`; 5 test cho click/type (success,
  thiếu confirmRetry, đã dispatch, exhausted, type).
- **An toàn:** không retry `ref`, không retry sau khi effect bắt đầu; làm mới
  snapshot trước mỗi lần thử lại.

## v2.3.0 — Trace/replay plan + visual regression

- **Unit/gate:** 172 test pass, 12/12 gate, **40 tool**, **18 subagent**.
- **Live v2.3.0 (Chrome 155, extension reload): 10/10 PASS**
  - `pdf` OK (39.186 bytes, header `%PDF-`)
  - `emulate_viewport` 390x844; `emulate_network` offline; reset OK
  - `audit` score 95 (1 error — ảnh cố ý thiếu alt)
  - `highlight` ref `e12` + clear
  - `network_har` HAR 1.2
  - **trace**: 3 entry, snapshot generation **4**, plan có **1 destructive**,
    không lộ `live-secret`/`sid=live`
  - **visual**: baseline settled=true; đổi màu `#hero` → changed **47.254 px**,
    ratio **85.75%**, bbox `8,8 312x152`, có `diffBase64`
  - `downloads_auto_allow` → `setting:"allow"`
- **Download regression:** complete, file
  `C:\Users\Admin\Downloads\oc-v22-1792858049373.txt`, body `downloaded-v22`.
- **Reviewer fixes:** redaction payload (`text/value/fields/expression`),
  generation theo active-tab fallback, bỏ `traceAll` khỏi RPC, baseline
  stale-URL check, diff buffer chỉ tạo khi `includeDiff`, destructive allowlist.
  172 test pass sau fix; live 10/10 vẫn xanh.
- **Benchmark fixture 176 node:** cold p50 **46ms** (p95 61), diff p50
  **31ms** (p95 40), find p50 **30ms** (p95 33) — baseline v1 **2381ms**.
  (Fixture `bench/fixture-server.mjs`; v2.2 dùng trang DrawSI 176 node nên số
  liệu chỉ so trong cùng fixture.)
- **Bridge v2**: extension 2.3.0, kết quả có `browserId`/`browserLabel`.

## v2.2.0 — PDF/emulation/audit/highlight/HAR + full download permission

- **Unit/gate:** 140 test pass, 12/12 gate, 38 tool, 14 subagent.
- **Benchmark (Chrome 155, DrawSI):** cold p50 **96ms** (p95 126), diff p50
  **48ms** (p95 50), find p50 **44ms** — baseline v1 **2381ms**.
- **Live v2.2 (Chrome 155): 8/8 PASS**
  - `pdf` 214.608 bytes, header `%PDF-`
  - `emulate_viewport` 390x844 → `innerWidth/innerHeight` đúng; reset OK
  - `emulate_network` offline → `fetch` trả `offline`; reset OK
  - `audit` score 99 (0 error, 1 warning)
  - `highlight` ref `e22` + clear
  - `network_har` 20 entries HAR 1.2
  - `downloads_auto_allow` → `setting:"allow"`
  - **download qua `chrome.downloads`**: `complete`, file
    `C:\Users\Admin\Downloads\oc-v22-1792851817854.txt`, body `downloaded-v22`
- **Bridge v2 đã chạy** sau restart MCP: schema có `waitUntil`/`timeoutMs`,
  kết quả có `browserId`/`browserLabel`; clientId do bridge tự gán.

## v2.1.0 — iframe/OOPIF, selector, network, downloads

Môi trường: Windows, Cốc Cốc 152 (`oc644bf1376565`, extension 2.1.0), app test
`http://127.0.0.1:5173/` và 2 server tạm (`127.0.0.1:5181`,
`localhost:5182`).

### Kết quả

| Nhóm | Kết quả | Bằng chứng |
|---|---|---|
| OOPIF (cross-site iframe) | **4/4 PASS** | snapshot `f1`, click `f1e10` → server nhận `/hit`, `evaluate/read_text {frame:"f1"}` |
| Selector | **2/2 PASS** | `click {selector:"#top-btn"}` → `window.__top=1`; `screenshot {selector}` 309 B |
| Network | **3/3 PASS** | `network_body` = `REAL-BODY`; mock = `MOCKED-BY-EXTENSION`; `wait_for networkIdle` 328 ms |
| Download (API) | **1 lần PASS đầy đủ** | `oc-api-1792844738401.txt`, body `downloaded-content`; các lần sau bị Chrome multiple-download policy → `E_DOWNLOAD_BLOCKED` |
| Download (link) | INFO | Chrome giữ `in_progress` 20 s; extension báo policy, không treo |
| `tabs_close` | **bug found + fixed** | tab còn command CDP/download → `tabs.remove` treo; nay detach trước rồi mới đóng (test `tabs_close detaches…`) |

### Log tiêu biểu

```
PASS  snapshot sees OOPIF frame (f1)                22ms  {"frameCount":1,"nodes":18}
PASS  click inside OOPIF by f1 ref                 125ms  {"ref":"f1e10","via":"dom","hits":1}
PASS  frame= applies to evaluate/read_text           9ms  {"title":"clicked"}
PASS  click by CSS selector                         27ms  {"via":"dom","tag":"BUTTON"}
PASS  element screenshot by selector               144ms  {"bytes":309}
PASS  wait_for networkIdle                         330ms  {"elapsedMs":326,"inflight":0}
PASS  network body of a real request                48ms  {"requestId":"71448.73","body":"REAL-BODY"}
PASS  network mock replaces the server response     17ms  {"value":"MOCKED-BY-EXTENSION"}
INFO  download from a link (Chrome policy)                in_progress 20/20B
PASS  download a file via chrome.downloads        (một lần)  C:\Users\Admin\Downloads\oc-api-….txt
```

### Hạn chế môi trường (không phải lỗi extension)

Chrome/Cốc Cốc có **multiple-download bubble**: sau vài download liên tiếp,
mọi download mới bị giữ `in_progress` cho đến khi người dùng bấm Allow. Extension
trả `E_DOWNLOAD_BLOCKED` với hint thay vì treo. Với profile sạch, download qua
`chrome.downloads` hoàn tất và trả đường dẫn tuyệt đối (đã quan sát).

Sau nhiều lần reload + download prompt, service worker của 2 browser có thể bị
thay thế/ngắt kết nối (`bridge.superseded`). Cách khôi phục: `chrome://extensions`
→ **Reload** extension (hoặc khởi động lại browser). Đây là hành vi của bridge cũ
đang chạy; bridge v2 (sau restart MCP) có lock + `client.gone` + heartbeat.

---

## v2.0.0 — snapshot, multi-IDE

Môi trường: Windows, Chrome 155 (`oc082872e218b5`) + Cốc Cốc 152
(`oc644bf1376565`), extension **2.0.0**, app test `http://127.0.0.1:5173/`
(DrawSI — Design).

> Lưu ý: process MCP đang chạy được khởi động **trước** khi sửa `bridge.js`.
> Vì vậy các test live dưới đây gửi `clientId` thủ công (bridge cũ forward
> nguyên params). Sau khi restart OpenCode/MCP server, bridge v2 sẽ tự gán
> `clientId` và bật kiểm tra Origin/token.

## 1. Snapshot — trước / sau

| Phép đo | v1.0.0 (GitHub, 3898 node) | v2.0.0 (DrawSI, 178 node) |
|---|---|---|
| cold snapshot | **2381 ms** | **198 ms** (lần đầu) / 132 ms (lần sau) |
| số node hiển thị | 150 / 3898 (cắt, mất thứ tự) | 178 / 178, đúng thứ tự tài liệu |
| box mặc định | 150 lệnh `DOM.getBoxModel` | 0 (chỉ khi `includeBoxes:true`) |
| diff | không có | 132 ms, 1216 ký tự (so với 8875 ký tự full) |
| phân trang | không | `offset/maxNodes` + `nextOffset` |

Trên trang lớn hơn, chênh lệch còn lớn hơn vì v1 trả 150 node × 1 lệnh CDP.

## 2. Dev-server smoke (`test/live/dev-server.mjs`) — 21/21 PASS

```
PASS  bridge                                              2 browser: Chrome(oc082872), CocCoc(oc644bf1)
PASS  target browser                                      CocCoc (oc644bf1376565)
PASS  open scratch tab                             2373ms  waitedMs 2315
PASS  snapshot (cold)                               198ms  nodes 178, gen 1, full
PASS  snapshot (warm)                               132ms  diff, 1216 chars
PASS  snapshot preserves document order               0ms  textNodes 116, buttons 33, 115 text trước button cuối
PASS  snapshot pagination                           207ms  nextOffset 40
PASS  find returns ref + path                       867ms  ref e238
PASS  find rejects invalid regex without touching snapshot  193ms  generation 5 -> 6
PASS  click by ref                                  108ms  via dom, tag BUTTON
PASS  click rejects stale ref                         2ms  E_REF_NOT_FOUND (gen #6)
PASS  type into a real input (clear + slowly)        503ms  via keys, value "OCv2"
PASS  wait_for selector (visible)                     3ms  elapsed 0
PASS  wait_for timeout has code                     486ms  E_TIMEOUT sau 472ms
PASS  dialog is detected and handled               2051ms  E_DIALOG_OPEN -> accept -> evaluate 2
PASS  upload_file sets input.files                   83ms  files[0] = oc-upload.txt
PASS  console has url:line                            4ms  10 messages
PASS  network list does not crash                     4ms
PASS  screenshot jpeg                                61ms  57.552 bytes
PASS  status reports v2 protocol                      3ms  store 1 entry, version 2.0.0
PASS  multi-client ref isolation (live)             527ms  A: ref e701 -> alpha, index -> alpha; B index 0 -> zeta
```

Các lỗi thật được test này phát hiện và đã sửa trong lúc chạy:

1. **Dialog mở giữa command** trả `E_CDP_TIMEOUT` và làm treo mọi lệnh sau →
   nay trả `E_DIALOG_OPEN` + hint `handle_dialog`.
2. **Key event bị bỏ qua ở tab background** (nhưng `insertText` vẫn chạy) →
   `press_key`/`type slowly` tự `Page.bringToFront` và báo `activated:true`;
   có `activate:false` để nhận `E_TAB_BACKGROUND` thay vì “thành công giả”.
3. **Test snapshot cũ** giả định index `[0]`; v2 dùng `[ref=e…]`.

## 3. Multi-IDE + multi-browser (`test/live/multi-client.mjs`) — 13/13 PASS

```
PASS  both IDEs see the same browser list    oc082872=Chrome, oc644bf1=CocCoc
PASS  20 concurrent calls from 2 IDEs        20/20 ok in 16ms
PASS  browser= routes to distinct instances  Chrome 5 tab / CocCoc 5 tab
INFO  scratch tab                            tabId=667590539 in Chrome
INFO  IDE-A snapshot                         Alpha = e6
INFO  IDE-B snapshot                         Zeta  = e15
PASS  IDE-A ref still hits Alpha             ref=e6
PASS  IDE-A index resolves in its own store  index 1 -> Alpha
PASS  IDE-B index 0 is Zeta                  stores are independent
PASS  6 concurrent snapshots on one tab      all succeeded
PASS  tool results identify the browser      present
PASS  cross-browser tabId is rejected        E_TAB_CLOSED / No tab with id
```

### Trước khi sửa (cùng kịch bản, extension 1.0.0)

```
INFO  IDE-A snapshot                         [0] button "Alpha"
INFO  IDE-B snapshot                         [0] button "Zeta"
FAIL  stale ref from IDE-A hits the wrong element
      IDE-A's index 0 meant "Alpha" but the click hit "zeta"
```

Đây là bằng chứng trực tiếp cho câu hỏi “nhiều IDE có conflict không?”:
**có, và đã được sửa** bằng ref theo `backendNodeId` + store theo `clientId`.

## 4. Việc còn phải làm khi restart MCP server

- Bridge v2 tự gán `clientId` cho từng IDE (không cần client sửa).
- Bridge v2 đóng WebSocket có `Origin: http(s)` và kiểm tra pairing token nếu
  có `OPENCODE_CHROME_TOKEN` / `~/.opencode-chrome-token`.
- Sau restart, chạy lại 2 script trên để xác nhận không cần truyền `clientId`
  thủ công.


## T54 - network WS/SSE + HAR replay (`test/live/network-events.mjs`) - PARTIAL

Run 2026-10-25T09:50:30Z. Ket qua 2/8: fixture tab mo duoc, nhung Chrome dang
load extension ban cu (truoc T54), nen `network action=events` tra `E_BAD_ARGS`.
Day la **partial**, khong phai PASS cua T54.

```
INFO  target                         DrawSI Home (imported) oc10f7a8bbd2b8
PASS  open local fixture tab         1443ms  {"tabId":667593768,"url":"http://127.0.0.1:5191/"}
FAIL  capture WebSocket frames       3512ms  E_BAD_ARGS: action khong hop le: events.
FAIL  capture SSE events              739ms  E_BAD_ARGS: action khong hop le: events.
FAIL  events_clear empties buffers     10ms  E_BAD_ARGS: action khong hop le: events_clear.
FAIL  HAR replay serves recorded response with zero origin hits
                                             E_BAD_ARGS: action khong hop le: replay.
FAIL  replay blocks a request that is not in the HAR
                                             unmatched request was not blocked: ok:200
FAIL  replay_stop restores the real network
                                             E_BAD_ARGS: action khong hop le: replay_stop.

2/8 passed, 6 failed
```

Fixture local da chay dung: HTTP 127.0.0.1:5191 phuc vu page/SSE/api, WS
upgrade cung port; WS server nhan message va gui reply (xac nhan bang
connections/messages/replies). Chi thieu extension build co T54.

Bang chung co lap replay nam o unit test (FakeCdp + CdpManager that):
`Fetch.failRequest` cho request ngoai HAR, khong co `Fetch.continueRequest`,
va `test/live/network-events.mjs` se fail neu server hit counter tang khi
replay active.

## NX05 - child-guard crawl scheduling probe (PLATFORM only)

Ngay 2026-11-10. Day la **bang chung nen tang (platform)**, khong phai PASS
cua san pham va khong phai bang chung pairing extension. Probe chay raw CDP
tren mot Chrome scratch profile rieng; khong load extension, khong dung
profile nguoi dung.

- Claim duoc kiem: request `Document` **dau tien** cua mot child frame khac site
  duoc giao duoi dang `Fetch.requestPaused` cho **session cua trang root**
  truoc khi ra network; cac navigation cua child sau khi attach chi bi chan
  khi `Fetch.enable` tren session child duoc bat **truoc**
  `Runtime.runIfWaitingForDebugger`.
- File: `test/live/crawl-child-guard-probe.mjs`. Source `a95955e`
  (branch `feat/browser-crawl-20261110`). Chrome `156.0.8078.74`, protocol 1.3,
  co `--site-per-process`, khong co `--no-sandbox`, profile mkdtemp.
- Ket qua mang tinh thong ke cua **root** tren hash `8aa3c68f...dd39e`
  (do root tu chay, khong phai run nay):
  `node --check` 0; exit 0; runtime 21857ms; JSON
  `C:/Users/Admin/AppData/Local/Temp/crawl-root-verify-1794264680107.json`;
  `realOOPIF=true`; ca 7 case `ok=true`; 8/8 check true; G1..G4 true;
  14 pause / 14 terminal, 0 duplicate/unhandled/terminal/event failure;
  1 enable failure du kien; cleanup `chromeExited=true`, `profileRemoved=true`,
  server closed, 0 process con lai; hash truoc = sau `8aa3c68f`.

### Run cua root tren harness cuoi (hash `aa0e86df`)

- Root tu chay doc lap **dung** file `aa0e86dfaebf2ab22c9b404d62c12a372bd377a7e35f22b2d4a8e87168648a11`,
  tach rieng voi run `8aa3c68f` o tren: `node --check` 0; run exit 0;
  runtime 17443ms; source `a95955e`; JSON
  `C:/Users/Admin/AppData/Local/Temp/crawl-root-final-1794265024881.json`;
  hash truoc = sau `aa0e86df`; Chrome `156.0.8078.74`.
- Root yeu cau va doc lap xac nhan ben ngoai: ca 7 case `ok=true`, ca 10 check
  true, `realOOPIF=true`, integrity ack dung, counter dung, cleanup dung.
- 14 pause / 14 terminal ack; 0 terminal/event/unhandled/duplicate/
  unavailable-resume/unexpected failure; 1 enable failure du kien (case C).
- Cleanup: profile nam trong temp va da xoa, `chromeExited=true`,
  process count 0, server closed.
- Guarantee: ca bon G1..G4 true. Denied destination = 0 request o A, A2, C, N;
  B leak 1 request la **co y** (cua so sau resume truoc Fetch.enable); D khong
  co Fetch control va ca hai origin deu nhan 1 request.
- Bao cao day du nam trong JSON root o tren.

### Run cua QA tren cung harness cuoi (hash `aa0e86df`)

- `status=PASS`, `statusReasons=[]`, `failingGuarantees=[]`,
  `realOOPIF=true`, ca 7 case `ok=true`, runtime ~15802ms.
- Integrity: `pauseCount=14`, `terminalCount=14`, `terminalRowsMatchPauses=true`,
  `allTerminalAcksOk=true`, `doubleTerminals=0`, `unhandledPauses=0`,
  `unavailableResumes=0`, `unexpectedFailures=0`, 1 expected failure
  (case C co y lam `Fetch.enable` that bai).
- Cleanup: `chromeExited=true`, `profileRemoved=true`, `serversClosed=true`,
  0 process Chrome con song voi tag profile.
- Thay doi so voi hash `8aa3c68f`: `PASS` gio **bat buoc** `realOOPIF=true` va
  **moi** `case.ok=true`; integrity doi tu "marker da ghi truoc await" sang
  "so terminal row = so pause" + "moi terminal ack ok"; them
  `statusReasons`/`failingGuarantees`. Khong doi scope/API/dependency/runtime.

Phan loai trang thai: thieu positive control, thieu control
`waitForDebugger` mot minh, hoac bookkeeping terminal hong => `INCONCLUSIVE`
(khong quy duoc cho co che). Linkage OOPIF khong chung minh duoc, hoac bat ky
guarantee/case nao fail => `NO_PASS`. Chi khi tat ca deu dat moi la `PASS`.

### Gioi han (khong phai PASS san pham)

- **Khong** phai readiness san pham hay bang chung pairing extension/service
  worker. Chi mot run packaged-extension moi chung minh duoc zero-request tren
  duong that.
- OOPIF duoc suy ra tu `--site-per-process` + host khac site + `targetId` trung
  `frameId` ma parent quan sat; **khong** phai bang chung cach ly renderer PID.
- Khong claim: HTTPS/HTTP2, service worker, preload, speculative navigation,
  resource khong phai `Document`, iframe cung-site khac origin,
  sandboxed/credentialless/fenced frame, nhieu child dong thoi, Chrome version
  khac.
- Case A co 0 request vi **khong child target nao duoc tao**; do la hanh vi
  nen tang, khong phai child Fetch chan.
- Availability cua session child chi la "session con song/de evaluate", khong
  phai bang chung noi dung trang.
- `resetRoot` detach child truoc khi reset va dung counter theo tung case; day
  **khong** phai bang chung teardown an toan trong san pham hay do on dinh
  tuong lai.
- Chi dung fixture loopback scratch (`127.0.0.1`, `localhost`, `127.0.0.2`,
  `127.0.0.3`), khong co URL that hay secret.

## NX05 follow-up - packaged paired run at `3cba6b4` (INCONCLUSIVE)

Ngay 2026-11-11. Day la run **packaged paired** cua root tren source
`3cba6b40ebba319e96cf6500e02057c654eb68c3` (branch `feat/browser-crawl-20261110`,
`treeDirty=false`, tree `49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb`),
harness `test/live/crawl-guard.mjs` SHA-256
`6adadc4759a5807134359bea6fa0268c792a7f0adb44c86bc817fc5baf7e4be1`, hash truoc = sau
(`unchanged=true`); ADR `docs/ADR-NX05-CHILD-GUARD-CRAWL.md` SHA-256 `95d2dabd…bb453e`.

- Artifact: ZIP canonical sach tai `3cba6b4` van la **146 file / 667129 B**,
  SHA-256 `78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f`,
  tree `49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb` - cung
  bytes voi candidate `087e542`. Khong co artifact moi va khong package lai
  trong buoc nay.
- Run: exit 1 **tu nhien**, khong timeout (`wallMs=38186`, `signal=null`,
  `error=null`). `status=INCONCLUSIVE`,
  `statusReasons=["extension_worker_not_found"]`.
- Launch: worker URL cua chinh extension **duoc tim thay**, nhung identity
  khong duoc xac lap; chi mot attempt (`attempt 0`) va transport tra
  `CDP_TIMEOUT Runtime.evaluate`.
- `cases=[]`: **khong P1-P7 case nao chay**, guard va public deu chua duoc
  danh gia. Day **khong** phai product FAIL va **khong** phai crawl PASS.
- Cleanup duoc quan sat: `cleanup_ok=true`, `chromeExited=true`,
  `serversClosed=true`, `profileRemoved=true`, `profileContained=true`,
  `tabSweep.ok=true`, `reservationClosed=true`, `leftoverProcesses=0`,
  `leftoverVerified=true`, `unresolved=[]`. Khong chay broad cleanup, khong
  sweep TEMP/PID.
- Tach biet lich su: run cu 18840ms bi treo vi bridge client reconnect va bi
  wrapper cat o 360000ms van la **dated history** rieng, khong tron voi run
  nay.

Trang thai: **NOT_READY**, readiness `false`. Can mot run paired thuc su
thiet lap duoc identity va chay du P1-P7 truoc khi co bat ky claim crawl nao.

## NX05 follow-up - hai run packaged tai `3cba6b4` / HEAD `90c4fb5` (INCONCLUSIVE)

Ngay 2026-11-11. Hai run root doc lap voi hai ban harness **chua commit**; artifact van
la ban sach `3cba6b4`, khong package lai, khong co artifact moi.

- Artifact dung chung cho ca hai run: ZIP `opencode-browser-control-v2.43.0.zip`
  **146 file / 667129 B**, SHA-256
  `78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f`, tree
  `49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb`, source
  `3cba6b40ebba319e96cf6500e02057c654eb68c3` `dirty=false`.

### Run `h67fd` - harness SHA-256 `67fdedd343b09dea93edde6f4537f8f180c657f40a78acc01636d0edea64470c`

- `wallMs=30274`, exit 1 **tu nhien** (`signal=null`, `error=null`);
  `status=INCONCLUSIVE`, `statusReasons=["extension_not_paired"]`, `cases=[]`, `failures=[]`.
- Launch: custom bridge connected, config doc lai duoc (`route=storage_verified`,
  `storageWrite.ok=true`, `appliedUrl` = requested URL). `productSetConfig.ok=false`
  (`downloadsOk=false`). Rieng `launch.worker.attempts` chi giu lai lan thu **attempt 0** bi
  fail tam thoi, voi `ready=false` / `worker_runtime_not_ready`; discovery sau do da vuot qua
  strict identity predicate va di tiep den buoc configuration/bridge connected - nen dong nay
  **khong** co nghia worker van o trang thai unready.
- Cleanup `cleanup_ok=true`: `chromeExited=true`, `serversClosed=true`, `profileRemoved=true`,
  `leftoverProcesses=0`, `leftoverVerified=true`, `unresolved=[]`.
- Sau run, root probe truc tiep Bridge prototype: nguyen nhan la thieu `await` cho promise
  `listBrowsers` - **khong** phai loi pairing cua san pham.

### Run `awaited-browsers` - harness SHA-256 `8eb37d25fb661ee36a6cd48f1d7be00df0f56e66a29f75c957e34b79c0dd3813`

- `unchanged=true`; root HEAD `90c4fb5`; artifact van la clean `3cba6b4`, cung bytes.
- `wallMs=28749`, exit 1 **tu nhien**; **ca 7 case da chay**, `owner_identities_distinct=true`.
  `status=INCONCLUSIVE`, `statusReasons=["failures:1","cleanup_unconfirmed"]`.
- Moi endpoint denied cua fixture trong P1-P5 deu **0 request** trong khi positive control van
  co request; P4/P5 child ordering dung, P5 co 2 session long nhau.
- P6 `ok=true`: toan bo check observable capture/read/cite PASS. P7 `ok=true`: toan bo check
  absence/journal/idempotence PASS.
- `guardAcceptance` `evaluated=true` nhung `ok=false`, fail P1-P5: P1-P3 denial co
  `sessionId=null` nen khong dat string predicate hien tai cua harness (dang sua, chua full
  PASS); P4/P5 bao `target_id_not_in_actual_tree` do tree chon tu prefix - binding **chua duoc
  chung minh** va **khong** co claim day la bug san pham.
- Public chua chay: `publicReadiness.evaluated=false` do thieu duong dan module truc tiep cua
  SDK trong goi da giai nen; `crawlStore.status=not_run`.
- Cleanup: Chrome/profile da dong-xoa (`chromeExited=true`, `profileRemoved=true`,
  `serversClosed=true`, `leftoverProcesses=0`) nhung overall `ok=false` vi
  `unresolved=["tabs:not-closed"]` - P7 da co receipt absent nhung tab van duoc track.
- Root xac nhan SDK package exports import duoc **cuc bo**, chua co duong public trong goi;
  owner code dang sua root-emitter/SDK/receipt va binding frame thuc.

Khong nang muc nao tu subcheck len overall: **cleanup, guard, public deu khong phai PASS**,
`ready=false`, khong retro-PASS cho run truoc; counts giu rieng, khong cong don.

## NX05 follow-up - exact-tab observer run tai `3cba6b4` / HEAD `16259b0` (guard PASS, public NOT READY)

Ngay 2026-11-11. Run root doc lap voi harness **chua commit** (other-owner freeze), SHA-256
`11a8ac0d0354fa6758ab3331e65d2c3ee9f0e727ef7290aa76f306733ef7b00c` (242051 B),
`unchanged=true`, `testHarnessUncommitted=true`. Artifact van la ban sach `3cba6b4`:
ZIP `opencode-browser-control-v2.43.0.zip` **146 file / 667129 B**, SHA-256
`78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f`, tree
`49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb`, `dirty=false`.

- Run: `wallMs=36569`, exit 1 **tu nhien**, khong timeout (`signal=null`, `error=null`);
  `deadline.fired=false` (`elapsedMs=33386` tren limit 240000).
- Guard: `guardAcceptance.evaluated=true`, `ok=true`, `failed=[]`. **Ca 7 case P1-P7 deu
  `ok=true`** va ca 11 check cap cao deu true (`all_guard_cases_ok` .. `cleanup_ok`).
- Denied: moi endpoint denied cua fixture trong P1-P5 deu **0 request** (`counts.denied` rong),
  trong khi positive control van co request (`/p1-control`, `/p2-*`, `/p4-allowed`,
  `/p5-child`, `/p5-grandchild`, `/p6-child`).
- P4/P5 binding chat: exact-tab observer khop `requestedTabId` = `observedTabId` voi
  `expectedUrlRegistered=true` / `observedUrlMatches=true`; `targetId` join vao frame tree that
  (`kind=proven`, `actualFrameId` trung `targetId`); P5 co 2 session long nhau voi
  `parentEdges[].proven=true` (root edge va grandchild edge deu `rootEdgeProven` /
  `grandchildEdgeProven` true). Voi P4/P5: `observerDidNotDetachGuard=true`, nen guard session
  van o **cung active epoch** sau khi observer chay.
- P6 `ok=true`: `rootTextCaptured`, `childContentNotCaptured`, `observationHistoricalReadable`,
  `observationUntrusted`, `liveActionRefsAbsent`, `observationRetained` - read/cite deu true,
  `sameObsId=true`, `currentStateUnknown=true`. P7 `ok=true`: tab `absent`, `endedStatus=closed`,
  idempotent, `ownLeaseGone`, journal dong.
- Cleanup: `cleanup_ok=true`, `chromeExited=true`, `serversClosed=true`, `profileRemoved=true`,
  `profileContained=true`, `leftoverProcesses=0`, `leftoverVerified=true`, `unresolved=[]`.
- Overall: `status=INCONCLUSIVE`, `statusReasons=["public_crawl_not_ready"]` - **chi mot ly do**.
  `publicReadiness.evaluated=true`, `ok=false`, `readyMode=refused_not_ready`, `refused=true`,
  `crawlErrorCode=E_OBS_UNAVAILABLE`, failed `public_observation_unavailable`; public crawl tra
  `E_OBS_UNAVAILABLE` dung nghia `ready=false`, khong phai loi guard.
- Public forget **chua chung minh**: owner A baseline observation tra `E_OBS_UNAVAILABLE`
  (`stored=false`, `baselineReadOk=false`, `baselineCiteOk=false`, khong mint cursor), con
  owner B `stored=true`, read/cite true, `textChars=152`. Vi vay **two-owner forget KHONG duoc
  chung minh** va dong nay khong duoc bo qua hay goi la universal PASS; `otherOwnerPreserved`
  van `null`, `crawlStore.status=not_ready`.
- Mot owner moi dang tach rieng viec promote readiness; o day **khong** co claim SHA tuong lai
  hay `ready=true`.

Khong retro-PASS: run `h67fd` (`extension_not_paired`) va run `awaited-browsers`
(`failures:1`, `cleanup_unconfirmed`, `tabs:not-closed`) giu nguyen trang thai that bai cua
chung. Counts giu rieng, khong cong don. Day la guard PASS trong pham vi harness exact-tab
observer, **khong** phai public crawl PASS.

## NX05 final - packaged public crawl PASS tai `30c3cf1` (2026-11-11)

Run root tren artifact sach `30c3cf1`, harness **da commit**
SHA-256 `aaf3e32fb7cbffdb5e4b89800d7591f6977da0456c32665c4975f841dae181ee`,
`unchanged=true`, `testHarnessUncommitted=false`. Source tinh nang `d7dc621` (bat readiness sau
paired guard acceptance), metadata `30c3cf1` (counts/cap). Artifact: ZIP
`opencode-browser-control-v2.43.0.zip` **146 file / 667592 B**, SHA-256
`d428a78c2661419d484efb496d119215ff4ddcfa53f0b2f5ac7a4eec7fe658e3`, tree
`d372a17c933a38790e3e18634484e46954efa03ef117681caeb558800a1cb5b3`, `dirty=false`,
unsigned, 97 tool / 6 quyen; `package` + `release:verify` exit 0.

- Run: **exit 0 tu nhien**, khong timeout (`signal=null`, `error=null`), `wallMs=42065`;
  `deadline.fired=false`.
- Overall **PASS**: `statusReasons=[]`, `failures=[]`.
- Guard: ca 7 case P1-P7 `ok=true`, 11/11 check cap cao true, `owner_identities_distinct=true`.
  Moi endpoint denied trong P1-P5 deu **0 request** trong khi positive control van ra network.
- P4/P5 strict: exact-tab observer khop `requestedTabId` = `observedTabId` va URL
  registered/observed; `targetId` join vao frame that (`kind=proven`); P5 co 2 session long
  nhau voi `rootEdgeProven` / `grandchildEdgeProven` true; `observerDidNotDetachGuard=true`.
- Public: `publicReadiness.evaluated=true`, `ok=true`, `readyMode=ready_complete`,
  `refused=false`, `crawlErrorCode=null`. Crawl `ok=true`, `complete=true`,
  `status=complete`, **1 trang**, `retainedBytes=577`, `cleanup=closed`, `untrusted=true`,
  `liveActionRefs=[]`; `workElapsedMs=100` / `elapsedMs=118` la thoi luong run, **khong** phai
  SLO.
- Store/forget: `crawlStore.status=verified`, `retainedObsIds=1`, read/cite true,
  `ownerForgetDenied=true`. Owner A va B baseline deu read/cite true; A revoke `revoked=2`;
  read/cite cu cua A tra `E_OBS_UNAVAILABLE`; B van doc/cite duoc; observation moi cua A chay
  duoc. **Khong mint cursor nen khong co claim revoke cursor live.**
- Cleanup: `cleanup_ok=true`, `chromeExited=true`, `serversClosed=true`,
  `profileRemoved=true`, `leftoverProcesses=0`, `leftoverVerified=true`, `unresolved=[]`.
- Fixture: DOM-wait `textWaitOk=true`, `tabsOpenTimedOut=false`; `fixtureInit.identityMode=null`
  **khong** phai identity proof. Internal CDP silence sau absence la unit proof rieng, khong
  phai quan sat qua facade.
- Gioi han: PASS chi trong pham vi **Document-origin allowlist + bounded crawl**. Khong phai
  full network sandbox, khong bao dam service-worker restart, khong ky/khong publish.
- CI remote cho runtime head `30c3cf1`: **da quan sat SUCCESS**, run
  [42918645369](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369)
  (`updatedAt` `2026-11-10T22:56:34Z`, head `30c3cf1`), artifact
  [13810303756](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369/artifacts/13810303756)
  (`extension-zip`, outer 661833 B) co inner ZIP 667592 B, SHA-256 `d428a78c…658e3`, byte-equal voi
  ban local. Run 42834745812 la cua `087e542` voi ZIP `78526ccd…` cu, van la lich su rieng. Khong co
  claim CI cho head docs-only ve sau, khong doan hash/run tuong lai.

Khong retro-PASS bat ky run truoc do: `h67fd` (extension_not_paired), `awaited-browsers`
(failures:1 / cleanup_unconfirmed / tabs:not-closed) va run exact-tab observer truoc do giu
nguyen trang thai rieng cua chung. Counts giu rieng, khong cong don.

## BR08 candidate live run at 375d7ac - NOT PASS (2026-11-11)

Root ran the clean, unsigned candidate ZIP (146 files, 674157 bytes), SHA-256
`51872dbbc09763626e21718dac92c82fc550bf04802bd77968c29e96224835b5`.
The frozen harness was `d61d0b14f89737801e70a3f37a478ab4d3748bb1c2b3357e3f8799ac976a188b`;
it was unchanged after execution. Design hash was `b50fd612...a56f0bb`.

- Raw evidence: `dist/br08-acc-2026-11-11T11-00-08-073Z-fde8da.json`.
- Parent metadata: `dist/br08-root-live-1794394808003.meta.json`.
- Natural exit 1, no signal or wrapper timeout, 19104 ms; one authorized startup.
- Offline controls: 238/238. Live subset: 27/32; overall `LIVE_ACCEPTANCE_NOT_PASS`.
- Failed: A1, A3, A2, C1-sum-changed, C1-delta-nonempty. Selection rows reported
  unknown; the C1 exact summary changed but the expected diff was not established.
  Runtime versus apparatus attribution remains under diagnosis at this checkpoint.
- All seven named public projection cases passed, including the positive own-ref
  exact-sum proof required before negative checks; this is not overall acceptance.
- Cleanup observed true: Browser.close dispatched and acknowledged, natural Chrome
  exit, owned PID gone, contained profile removed, npm settled. The directly-owned
  public stdio child had a recorded allocation PID and was closed and proven gone.
- Exact allocation paths/PIDs remain in the private ignored ownership ledger.

This run is separate from the earlier unauthorized stale-artifact startup. Neither
that historical run nor this failed candidate run is promoted to feature PASS.
The unexecuted design cases and inherited D04 identity limitation remain open.

## BR08 second candidate live run at 375d7ac - NOT PASS (2026-11-11)

Root ran a corrected live harness against the same clean unsigned candidate ZIP (146 files, 674157
bytes), SHA-256 `51872dbbc09763626e21718dac92c82fc550bf04802bd77968c29e96224835b5`.

- Raw evidence: `dist/br08-acc-2026-11-11T11-13-19-145Z-ee186c.json`.
- Natural exit, no signal; one authorized startup.
- Offline controls 238/238. Live subset **31/34**; overall `LIVE_ACCEPTANCE_NOT_PASS`.
- Failed: `C1-sum-changed`, `C1-delta-nonempty`, `D1-no-stale-labels`.
- Cleanup observed true with the public stdio child settled.
- This run remains its own dated **NOT PASS** record and is not retro-passed by the later run.

## BR08 third candidate live run at 375d7ac - SCOPED PASS (2026-11-11)

Root ran the frozen harness against the same clean unsigned candidate ZIP and the run passed
within a declared scope.

- Raw evidence: `dist/br08-acc-2026-11-11T11-19-33-546Z-b1bdad.json`.
- Parent metadata `dist/br08-root-live-1794395973480.meta.json`: natural exit 0, no signal, no error,
  18257 ms, `harnessUnchanged:true`. Harness
  `18580f3d35b37788128433e977f386399004ff8867eb4035e6e43a6c851106a5`, committed at `d9df980`.
- **`LIVE_ACCEPTANCE_PASS_SCOPED`**, `productPass:true`: **35/35** required live cases, **238/238**
  offline controls, **7/7** public coverage with `positiveProven:true` and `unbackedNegatives:[]`.
- Cleanup: `cleanupOk:true`, `publicStdioSettled:true`, one authorized startup. Root independent
  settlement `dist/br08-root-live-b1bdad-owned-settlement.json` shows all recorded PIDs gone (`ESRCH`)
  and all four owned paths absent with containment true. No sweep was performed.
- Verified in scope: native single/multiple positives; disabled and missing-`selected` report
  `unknown`; filtered baseline yields a real `~` diff with the exact `sum=`; collapse clears current
  rows and the wire; public header/marker/own-ref/tiny-budget/no-leak cases pass.
- **Scope:** one Chrome 157 build, main AX tree, host plus the named public text surface only. Not all
  of NX04, not relay isolation. Twenty-six design cases remain unexecuted and D04 remains open.
- The two earlier `NOT PASS` runs above stay as their own records; the unauthorized stale-artifact
  startup remains separate and unapproved.

## BR09 - packaged core click identity scoped PASS (2026-11-12)

This is packaged-core host-adapter evidence, not installed-extension, bridge, MCP live or full D04 acceptance.

- Clean source `f79d41f3133e1a0ab666cfebff9e3ea91d915d17`; unsigned ZIP has 146 files / 674539 B, 97 tools and six permissions.
- ZIP SHA-256: `8a30a042c3294528146d4feca9277baf00b3ce455ae31dc62ba468b8e7743c86`.
- Tree SHA-256: `f3f6058807ac517d58a8f1df3a2ce43a1e7ad4810277233a74265d3c5536746d`.
- Pinned probe SHA-256: `cd57b05728dbda5f1a5419af6e75da9824f058b245fdf709c2b7b43c5d13924b`. Root parent exit 0, signal/error null, wall `3585` ms;
  probe unchanged before/after. One allocated startup, Chrome/157.0.8103.50.
- Four strict IDs passed, with no missing/extra/duplicate cases: unchanged click (+1 endpoint count),
  box-interleaved real navigation (E_STALE_REF, no new-document click), old-ref denial followed by
  fresh-snapshot recovery (+1), and movement-interleaved navigation (one move, no subsequent press).
- The box case does not distinguish the identity fence from failed old-node resolution. The movement
  case directly covers the pre-press checkpoint. Post-navigation denial is asserted by the pinned
  harness; its receipt projects the recovery count rather than a separate denial-code field.
- Cleanup: Browser.close dispatched before socket close, natural exit 0/no signal, PS child settled,
  profile/work removed. Root independently proved two allocated PIDs absent (ESRCH) and three exact
  contained paths absent. No broad process/path/lock sweep. Independent raw adjudication PASS_SCOPED.
- Root 11/11 targeted, gate 13/13/core 1340, MCP 365 and memory 434 passed. Initial 6F/1P and later
  8P/3F remain historical REDs, not retroactively passed. The initial memory run lacked SDK dependencies;
  installing its lockfile dependencies resolved that environment failure without source changes.

Receipts (local, gitignored, retained together):

- `dist/br09-click-identity-2026-11-11T17-03-34-395Z.json` and matching `.ledger.json`.
- `dist/br09-root-live-1794416614318.meta.json` and matching stdout/stderr logs.
- `dist/br09-root-owned-settlement.json`;
  raw report SHA-256 `6fd9ad00c1c217b6b0d4cbed2bd57ac4fd82ec770891c394fa5016a8607d3857`.
- `dist/br09-live-tested-8a30a042.zip` and `dist/br09-live-tested-release-manifest.json`.

Full D04 remains OPEN: child-frame and distinct-client interleavings, other action families,
subsequent multi-click effects and broader human movement windows are not claimed. CI is reported
separately through PR checks, without predicting a future head or result.

## BR10 packaged OOPIF verification - NOT_PASS (2026-11-12)

Source57e4f34, ZIP380c3890 /674541B, probe65290518. Raw dist/br10-frame-client-identity-2026-11-12T02-57-47-969Z.json; parent dist/br10-root-live-1794452267898.meta.json. Status NOT_PASS, zero executed cases, all five required ids missing, startups1. The OOPIF session exists but its identity is not proven; no product behaviour verdict is available. Scope is packaged core through a host adapter, not installed extension/bridge/MCP relay.

Natural exit0 and no forced termination; root exact settlement confirms two allocated PIDs absent and three contained owned paths absent. No rerun, sweep or unowned cleanup. Unit/registered evidence remains33/33 and gate13/13/core1373, separate from the unexecuted browser cases.


### BR10 discovery-corrected packaged attempt (2026-11-12)

Source5b9a1b1, clean unsigned ZIP81fdd18f001b58fcba0735691362e955a2952ee691f7dbd421fe69b4e92a6967 (674540B), probeee35a3ad. Raw dist/br10-frame-client-identity-2026-11-12T03-56-50-417Z.json, parent dist/br10-root-live-discovery-1794455810346.meta.json. Discovery now reaches a real OOPIF and all5 cases execute:2pass/3fail, overall NOT_PASS. Unchanged child click lands once on the child session with root stable; client baseline separation and the baseline-less client E_NEED_SNAPSHOT refusal pass. Child navigation and foreign-refresh seams do not fire; fresh-child proof assertion also fails. These failures do not establish a product identity-fence defect. Fixture diagnosis is pending, fired assertions remain intact.

Root allocated exactly one startup for this attempt. Natural exit0/no signal/no force; exact independent settlement dist/br10-root-discovery-owned-settlement.json finds both allocated PIDs absent with ESRCH and all3 contained allocated paths absent. ZIP and manifest archived as dist/br10-live-attempted-81fdd18f.zip and dist/br10-live-attempted-81fdd18f-release-manifest.json. No extra rerun, no broad cleanup. The earlier0-case NOT_PASS stays historical; full D04 remainsOPEN. Deploy service has resumed and read-only diagnosis is assigned.


### BR10 instrumented diagnostic attempt (2026-11-12)

Sourceb1f2023, ZIP4a88a5ed40b04b029436db5588244f3793c08131574aa24c8617ee95d10d387a (674541B), probef5450065. Raw dist/br10-frame-client-identity-2026-11-12T04-09-41-152Z.json and parent dist/br10-root-live-instrumented-1794456581085.meta.json. OverallNOT_PASS,0cases, all5missing: a matching OOPIF session exists but discovery again fails to obtain proven frame identity. No interleave instrumentation was reached, so this run supplies no new product-fence evidence. The earlier2pass/3fail run remains separate.

One root-allocated diagnostic startup; natural exit0/no signal/no force. Independent exact settlement dist/br10-root-instrumented-owned-settlement.json finds both own PIDs ESRCH and all3 contained own paths absent. Archive dist/br10-live-attempted-4a88a5ed.zip and matching release-manifest retained. No further live allocation: first add deterministic coverage for a late matching session that needs bootstrap to obtain its frameId, not just its identity. Root has not confirmed that missing-frameId guard ordering caused this particular timeout. No product FAIL, task completion or full D04 closure.


### BR10 frame-id-matrix packaged run (2026-11-12)

Sourced65de27, ZIP007b17cf7efea33f2d809703bbb06d15260e5896490448a1add8eb4147400412 (674540B), probedc9fc0e6. Raw dist/br10-frame-client-identity-2026-11-12T04-18-55-456Z.json, parent dist/br10-root-live-matrix-1794457135390.meta.json. OverallNOT_PASS,5executed2pass3fail. Unchanged child click and baseline separation pass. Navigation interceptor is now explicitly entered on the captured child session, real box read succeeds, before/after identity remains known with identical child1 loader, and fixtureStage=navigate records real child loader never changed. Fresh-proof assertion cascades; foreign-refresh seam is not reached. This is an explicit fixture/navigation observation failure, not a product-fence failure or pass. Child Page-domain/event enabling and ignored navigation response are under read-only diagnosis.

One root-owned startup, natural exit0/no force. Exact settlement dist/br10-root-matrix-owned-settlement.json confirms2 own PIDs ESRCH and3 contained own paths absent. Archive dist/br10-live-attempted-007b17cf.zip plus matching release manifest retained. No further live allocated; all earlier NOT_PASS records remain. Full D04 OPEN.

### BR10 owned live run on subscription-fixed source (2026-11-24) - PASS_SCOPED

Source `c712519ca848a7fe2cfde2f5ddc45a53b070f7e6` (clean, manifest `dirty:false`), ZIP
`opencode-browser-control-v2.43.0.zip` 674917 B,
sha256 `a9e453824f78770e526f933c9ac54afaa7b2af52f88a3e60b009f9ca785f8c95`, probe
`dc9fc0e689b34949663cef48d12755157cea0b124982d550221a8ac6a9b5ca96`, adapter
`fe810578e255953f5d07c52f8df4bf5610620abbccf497814b134f724c0655a0`, Chrome 158.0.8127.36.
Raw `dist/br10-frame-client-identity-2026-11-24T01-55-55-716Z.json` (9993 B) plus `.ledger.json`.

Overall **PASS_SCOPED, 5 executed / 5 pass / 0 fail**, all five required case ids present exactly once,
no missing/extra/duplicate. `unchanged-child-click` countDelta1 rootLoaderStable; `child-box-interleave-stale`
seamFired with loader `0315FBB9 -> F4B79CCC` and newDocClickDelta0; `child-post-nav-fresh-positive`
countDelta1; `two-client-baseline-separation` separateRecords; `foreign-client-refresh-cannot-validate`
seamFired with loader `F4B79CCC -> 48D8FB24` and newDocClickDelta0. The loaders chain rather than
repeat, so each navigation produced a genuinely new document.

This is the first valid live evidence for BR10. The superseded run at `d65de27` could not reach any
seam because child Page events were not enabled on that source; its three failures are historical and
are not a product finding. Both negatives here reach their real seam and observe a genuinely changed
child loader, which is what the subscription fix was for.

One root-owned startup, `--budget=1`, no retry. Cleanup receipt: exitCode0, signalCode null, pidGone
true, closeDispatched true, settledCleanly true, forcedStop null, retained [], psChildSettled true,
profile and work both removed.

Scope limits, unchanged: packaged core via host adapter with real Chrome CDP; NOT installed extension,
NOT bridge, NOT MCP relay isolation, not all D04, no OOPIF renderer swapping, no other action families.
No merge, tag, sign or publish. Full D04 remains OPEN.

### BR10 owned live run on the built artifact (2026-11-24T04-57-00-919Z) - PASS_SCOPED

Source `bec83511e97f9d0943fe8340077ac9dd2d46b966` (clean, manifest `dirty:false`), ZIP
`opencode-browser-control-v2.43.0.zip` 675002 B,
sha256 `a17472a91cea8df7fc517195d8ad677672ba6dcfd0030de36c22fab84b603a55`, probe
`dc9fc0e689b34949663cef48d12755157cea0b124982d550221a8ac6a9b5ca96`, Chrome 158.0.8127.36.
Raw `dist/br10-frame-client-identity-2026-11-24T04-57-00-919Z.json` (9988 B) plus `.ledger.json`,
retained in the BR10 worktree dist.

Overall **PASS_SCOPED, 5 executed / 5 pass / 0 fail**, `startups: 1`, `--budget=1`, no retry. Ledger
fields: passed 5, failed 0, missingCases [], extraCases [], caseIdDuplicates [], blocker null.

  unchanged-child-click                   countDelta 1
  child-box-interleave-stale              seamFired, loader 5102BD06 -> 7FC2C2B8, newDocClickDelta 0
  child-post-nav-fresh-positive           countDelta 1
  two-client-baseline-separation          separate records
  foreign-client-refresh-cannot-validate  seamFired, loader 7FC2C2B8 -> F2051F95, newDocClickDelta 0

The loader sequence chains rather than repeats: case 2 ends on 7FC2C2B8 and case 5 begins there, so each
navigation produced a genuinely new document and neither negative was measured against a stale read. All
three distinct loaders differ from the root loader.

Cleanup: exitCode 0, signalCode null, pidGone true, closeDispatched true, settledCleanly true,
forcedStop null, retained [], profile and work both removed.

This is the first BR10 live result bound to a built artifact rather than to a source predecessor. The
earlier run below cites source c712519 and artifact a9e45382; both remain valid as behaviour evidence and
neither is superseded.

SCOPE: this certifies the artifact above, not any future release artifact. BR12 adds checks and fixtures
(moving the test count off 1493) and BR13-BR18 touch lib/, so shipped bytes will change. A release live
proof must run again at BR16 against the final artifact, one startup per attempt.

### Background-control W2 local-file screening (2026-12-03) - SCREENED

One isolated Chrome 158.0.8127.89 startup used the pinned candidate runtime source
`a44bb3a537a6e88d475cdead1195d43f38e5bdfd18eb027db2bd3572970bb3ca` and live-runner source
`60ebd970c0ffc62b42024cd608ff4160d68458e61206b3d07fa261906fcae7b4`. Chrome file-URL access was
enabled in the disposable profile. The permitted local HTML fixture opened and passed snapshot, click
and type readback. Removing the `file://` policy allowlist entry returned `E_POLICY_DENIED`. Opening a
missing local file returned `failed=true`, `CONNECTION_ERROR_PAGE`, a failure-shaped response and
`timedOut=false`; the test emitted only a normalized outcome and no local path.

Run report: `D:/T3Data/browser-probes/bg-candidate-l73vGu/report.json`. Cleanup was graceful, the
profile was removed, and the default bridge had zero attempts. The policy-denial report's effect stage
is null; registered dispatcher tests separately assert that the denied handler is not invoked. This
does not cover Chrome file-URL access disabled, PDF/Office viewers, real user-input continuity,
provider authentication, or release acceptance.
