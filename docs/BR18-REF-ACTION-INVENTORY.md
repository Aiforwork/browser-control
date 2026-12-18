# BR18: Kiểm kê và Phân rã Ref-Bearing Action (Ref-Identity Audit)

> **Căn cứ**: Nhiệm vụ BR18 theo kế hoạch hoàn thiện browser (`docs/PLAN-BROWSER-COMPLETION.md`), tiếp nối sau BR09 (`click`), BR10 (`child/client frame identity`), và BR11 (`type`).  
> **Nguyên tắc cốt lõi**: Kiểm kê toàn diện các consumer mang `ref`, phân biệt rạch ròi fence ĐÃ CÓ với gap THẬT SỰ, phân rã từng họ action thành acceptance và evidence riêng. **Tuyệt đối không tuyên bố blanket bug và không tuyên bố full D04.**

---

## 1. Phương pháp kiểm kê (Methodology)

### 1.1. Nguồn trích xuất action
Toàn bộ action của extension được kiểm kê từ registry trung tâm và các module đăng ký thành phần:
- **Registry trung tâm**: `lib/tools.js` (hàm `registerTools`, ánh xạ `TOOLS` Map tập trung 97 extension tools).
- **Các module đăng ký chuyên trách**:
  - `lib/tools-actions.js`: `registerActionTools` (`click`, `type`, `ime`, `media`, `resize_window`, `activate_window`, `snap_window`, `alt_tab`, `orientation`, `tilt`, `shake`, `permission`, `biometric`, `select_range`).
  - `lib/tools/forms.js`: `registerFormTools`, `registerFillForm`, `registerSelectOption`, `registerSetValue`, `registerUploadFile` (`focus`, `blur`, `validate`, `toggle`, `radio`, `date`, `slider`, `submit`, `reset`, `clear`, `autofill_pick`, `fill_form`, `select_option`, `set_value`, `upload_file`).
  - `lib/tools/pointer.js`: `registerPointerTools` (`hover`, `mouse_move`, `mouse_out`, `drag`, `drag_handle`, `drag_and_drop`, `touch`, `select_text`, `place_caret`, `exit_intent`).
  - `lib/tools/keyboard.js`: `registerPressKey` (`press_key`, `key_down`, `key_up`, `hotkey`, `autocomplete`).
  - `lib/tools/scroll.js`: `registerScroll` (`scroll`, `scroll_into_view`, `page_scroll`).
  - `lib/tools/inspect.js`: `registerSnapshot`, `registerReadText`, `registerEvaluate`, `registerCdpRaw`.
  - `lib/tools-assert.js`: `registerAssertTool` (`assert`).
  - `lib/tools-extras.js`: `registerExtras` (`audit`, `emulate`, `highlight`).
  - `lib/tools-find.js`: `registerFindTools` (`find`).
  - `lib/tools-trace.js`, `lib/tools-session.js`, `lib/tools-visual.js`, `lib/perf-trace.js`, `lib/webmcp.js`, `lib/tools/tabs.js`, `lib/tools/navigation.js`.
- **Schema wire protocol**: Đối chiếu với `mcp/src/index.js` để đảm bảo không bỏ sót bất kỳ tool nào được phơi ra bên ngoài.
- **Tổng số tool**: Chính xác **97 extension tools** được đăng ký.

### 1.2. Tiêu chí xác định "có mang ref"
Một action được phân loại là **có mang ref** khi thỏa mãn ít nhất một trong các điều kiện:
1. Nhận trực tiếp tham số `ref` (dạng chuỗi `e1`, `e2`,...) hoặc `element_index` (chỉ số phần tử trong snapshot) trong đối tượng `args`.
2. Nhận tham số ref lồng nhau trong các thuộc tính con:
   - `click`: thuộc tính `dragTo` / `drag_to` (dạng chuỗi ref nguồn/đích).
   - `scroll`: thuộc tính `until: { ref: '...' }`.
   - `fill_form`: mảng các trường `fields: [{ ref: '...', ... }]`.
   - `select_range`: nhận `from` (ref) và `to` (ref).
3. Sử dụng các hàm điều hướng target có phân giải ref: `H(args, tabId)` (`resolveAnyTarget`), `W(args, tabId)` (`pointerTarget`), hoặc `G(m, id)` (`resolveAnyTarget` alias trong `tools-actions.js`).

Các action chỉ nhận CSS selector thuần túy, thao tác cấp tab/window/browser, hoặc các lệnh phím toàn cục không gắn ref (`press_key`, `paste` độc lập, `tabs_*`, `cookies`) được phân loại là `OUT_OF_SCOPE`.

### 1.3. Tiêu chí xác định "có fence"
Fence bảo vệ tính đồng nhất tham chiếu (Ref-Identity Fence) được đánh giá theo 2 lớp kiến trúc:

- **Lớp 1: Initial Resolution Fence (Hàng rào phân giải ban đầu)**
  Xảy ra khi action gọi hàm phân giải target `l(args, tabId)` (thông qua `H`, `W`, hoặc `G`):
  1. `store.resolve(clientId, tabId, { ref, element_index })`: Xác định snapshot sở hữu và phần tử `entry`. Bắt buộc ref phải thuộc về snapshot hợp lệ của client hiện tại.
  2. `snapshot.epoch === M.pageEpoch(tabId)`: Kiểm tra epoch của trang; ném `E_STALE_REF` nếu trang đã đổi epoch.
  3. `assertRefIdentity(entry, snapshot, tabId)`: Kiểm tra proof mode (`proof.mode === 'proven'`), đối chiếu `frameId`, `attachEpoch`, và `loaderId` giữa snapshot lúc capture với trạng thái thực tế từ CDP (`M.docIdentity(tabId, frameId)`). Nếu tài liệu đã bị điều hướng hoặc re-attach, ném ngay `E_STALE_REF`.

- **Lớp 2: Mid-Flight / Inter-Step Fence (Hàng rào tái kiểm tra giữa các bước bất đồng bộ)**
  Bảo vệ action trước sự thay đổi của DOM/tài liệu trong quá trình thực thi:
  1. `_mk(entry, snapshot, tabId)`: Gọi tái kiểm tra `assertRefIdentity` sau các điểm dừng `await` (như `waitActionable`, tính toán vị trí, di chuyển chuột) ngay trước khi gửi sự kiện đột biến CDP (`Input.dispatchMouseEvent`).
  2. `beforeCall: fence`: Truyền hàm kiểm tra danh tính vào `dom.runOnElement` để chạy đồng bộ ngay sau khi resolve `backendNodeId` thành `objectId` và trước khi thực thi `Runtime.callFunctionOn`.
  3. `el.isConnected && el.ownerDocument === doc`: Kiểm tra tính toàn vẹn DOM ngay trong ngữ cảnh thực thi của renderer script.

---

## 2. Bảng kiểm kê đầy đủ (Inventory Table)

### 2.1. Các họ action trọng tâm bắt buộc (Primary Target Families)
Bảng dưới đây kiểm kê 9 họ action theo đúng thứ tự quy định trong `docs/PLAN-BROWSER-COMPLETION.md`:

| Action | File:line đăng ký | Có nhận ref? | Có capture snapshot? | Fence hiện có (file:line) | Trạng thái |
|---|---|---|---|---|---|
| **checkbox** | `lib/tools.js:39` | Có (`ref`, `element_index`) | Không | `H(args, id)` tại `lib/tools.js:39` kiểm tra ban đầu (`store.resolve`, `pageEpoch`, `assertRefIdentity`). Không có `beforeCall: fence` trong `dom.runOnElement`. | **PARTIAL** |
| **ime** | `lib/tools-actions.js:14` | Có (`ref`, `element_index`) | Không | `G(m, id)` tại `lib/tools-actions.js:14` kiểm tra ban đầu trước khi focus. Không có recheck giữa 20–50 bước `Input.imeSetComposition` và `Input.insertText`. | **PARTIAL** |
| **set_value** | `lib/tools/forms.js:166` | Có (`ref`, `element_index`) | Không | `H(args, id)` tại `lib/tools/forms.js:26` kiểm tra ban đầu. Không có `beforeCall: fence` qua các bước await `inspectField` và `setFieldValue`. | **PARTIAL** |
| **fill_form** | `lib/tools/forms.js:160` | Có (`fields[].ref`, `element_index`) | Không | `H(field, id)` tại `lib/tools/forms.js:196` kiểm tra riêng từng field. Bắt `E_STALE_REF` vào mảng lỗi thay vì fail-closed transaction; không có fence toàn cục trước/sau form. | **PARTIAL** |
| **upload** (`upload_file`) | `lib/tools/forms.js:169` | Có (`ref`, `element_index`) | Không | `H(args, id)` tại `lib/tools/forms.js:172` kiểm tra ban đầu. Thiếu recheck trước khi dispatch `DOM.setFileInputFiles` qua CDP. | **PARTIAL** |
| **drag family** (`drag`, `drag_and_drop`, `drag_handle`, `click.dragTo`) | `lib/tools/pointer.js:84, 91, 284`, `lib/tools-actions.js:10` | Có (`ref`, `dragTo`, `dropSelector`, `handleRef`, `targetRef`) | Không | `G(m, id)` / `W(args, id)` kiểm tra ban đầu cho nguồn và đích. Thiếu mid-flight recheck trong chuỗi di chuyển chuột đa bước hoặc trước khi thả (drop). | **PARTIAL** |
| **native select** (`select_option`) | `lib/tools/forms.js:163` | Có (`ref`, `element_index`) | Không | `lib/tools/forms.js:163`: `fence()` trước `runOnElement`, `beforeCall: fence` bên trong `runOnElement`, `el.isConnected && el.ownerDocument === doc` trong script, và `fence()` sau. Matched-option xác thực duy nhất/enabled. | **FENCED** |
| **press_key** | `lib/tools/keyboard.js:4` | **Không** | Không | Không nhận ref hay selector; thao tác bàn phím toàn cục qua `Input.dispatchKeyEvent`. Lưu ý: `keyboard.js:10` là `undo`, không phải `press_key`. | **OUT_OF_SCOPE** |
| **selector/heal path** | `lib/tools.js:39`, `lib/tools-actions.js:10` | **Không** (không có snapshot lease) | Không (heal gọi live `find`/cache hint) | Không lấy lease identity từ BR09; truy vấn trực tiếp DOM qua `dom.resolveSelector` hoặc hint cache (`snapshot: null`). | **OUT_OF_SCOPE** |

---

### 2.2. Toàn bộ các action có nhận `ref` (36 Ref-Bearing Consumers)

| # | Action | File:line đăng ký | Có nhận ref? | Có capture snapshot? | Fence hiện có (file:line) | Trạng thái |
|---|---|---|---|---|---|---|
| 1 | `assert` | `lib/tools-assert.js:4` | Có | Không | `H(args, id)` (`lib/tools-assert.js:4`) | **PARTIAL** |
| 2 | `autofill_pick` | `lib/tools/forms.js:124` | Có | Không | `H(args, id)` (`lib/tools/forms.js:127`) | **PARTIAL** |
| 3 | `blur` | `lib/tools/forms.js:18` | Có | Không | `H(args, id)` (`lib/tools/forms.js:18`) | **PARTIAL** |
| 4 | `checkbox` | `lib/tools.js:39` | Có | Không | `H(args, id)` (`lib/tools.js:39`) | **PARTIAL** |
| 5 | `clear` | `lib/tools/forms.js:89` | Có | Không | `H(args, id)` (`lib/tools/forms.js:89`) | **PARTIAL** |
| 6 | `click` | `lib/tools-actions.js:10` | Có | Không | `W(args, id)` + `_mk` tại 4 checkpoints (`lib/tools-actions.js:10`) | **FENCED** |
| 7 | `date` | `lib/tools/forms.js:30` | Có | Không | `H(args, id)` (`lib/tools/forms.js:30`) | **PARTIAL** |
| 8 | `drag` | `lib/tools/pointer.js:84` | Có | Không | `W(args, id)` (`lib/tools/pointer.js:84`) | **PARTIAL** |
| 9 | `drag_and_drop` | `lib/tools/pointer.js:284` | Có | Không | `G(m, id)` cho src & dst (`lib/tools/pointer.js:284`) | **PARTIAL** |
| 10 | `drag_handle` | `lib/tools/pointer.js:91` | Có | Không | `W(args, id)` (`lib/tools/pointer.js:91`) | **PARTIAL** |
| 11 | `fill_form` | `lib/tools/forms.js:160` | Có | Không | `H(field, id)` (`lib/tools/forms.js:196`) | **PARTIAL** |
| 12 | `focus` | `lib/tools/forms.js:15` | Có | Không | `H(args, id)` (`lib/tools/forms.js:15`) | **PARTIAL** |
| 13 | `highlight` | `lib/tools-extras.js:15` | Có | Không | `H(args, id)` (`lib/tools-extras.js:15`) | **PARTIAL** |
| 14 | `hover` | `lib/tools/pointer.js:45` | Có | Không | `W(args, id)` (`lib/tools/pointer.js:45`) | **PARTIAL** |
| 15 | `ime` | `lib/tools-actions.js:14` | Có | Không | `G(m, id)` (`lib/tools-actions.js:14`) | **PARTIAL** |
| 16 | `media` | `lib/tools-actions.js:18` | Có | Không | `G(m, id)` (`lib/tools-actions.js:18`) | **PARTIAL** |
| 17 | `mouse_move` | `lib/tools/pointer.js:82` | Có | Không | `W(args, id)` (`lib/tools/pointer.js:82`) | **PARTIAL** |
| 18 | `mouse_out` | `lib/tools/pointer.js:235` | Có | Không | `W(args, id)` (`lib/tools/pointer.js:235`) | **PARTIAL** |
| 19 | `place_caret` | `lib/tools/pointer.js:312` | Có | Không | `G(args, id)` (`lib/tools/pointer.js:312`) | **PARTIAL** |
| 20 | `radio` | `lib/tools/forms.js:27` | Có | Không | `H(args, id)` (`lib/tools/forms.js:27`) | **PARTIAL** |
| 21 | `read_text` | `lib/tools/inspect.js:95` | Có | Không | `H(args, id)` (`lib/tools/inspect.js:95`) | **PARTIAL** |
| 22 | `reset` | `lib/tools/forms.js:78` | Có | Không | `H(args, id)` (`lib/tools/forms.js:78`) | **PARTIAL** |
| 23 | `screenshot` | `lib/tools.js:39` | Có | Không | `H(args, id)` (`lib/tools.js:39`) | **PARTIAL** |
| 24 | `scroll` | `lib/tools/scroll.js:239` | Có (`until.ref`) | Không | **KHÔNG** (`targetNode` parse `^e(\d+)$` tại `lib/tools/scroll.js:70`) | **GAP** |
| 25 | `scroll_into_view` | `lib/tools/scroll.js:291` | Có (`ref`) | Không | **KHÔNG** (`targetNode` parse `^e(\d+)$` tại `lib/tools/scroll.js:107`) | **GAP** |
| 26 | `select_option` | `lib/tools/forms.js:163` | Có | Không | `fence()` + `beforeCall: fence` (`lib/tools/forms.js:163`) | **FENCED** |
| 27 | `select_range` | `lib/tools-actions.js:68` | Có | Không | `G(from)` và `G(to)` (`lib/tools-actions.js:68`) | **PARTIAL** |
| 28 | `select_text` | `lib/tools/pointer.js:158` | Có | Không | `G(args, id)` (`lib/tools/pointer.js:158`) | **PARTIAL** |
| 29 | `set_value` | `lib/tools/forms.js:166` | Có | Không | `H(args, id)` (`lib/tools/forms.js:26`) | **PARTIAL** |
| 30 | `slider` | `lib/tools/forms.js:34` | Có | Không | `H(args, id)` (`lib/tools/forms.js:34`) | **PARTIAL** |
| 31 | `submit` | `lib/tools/forms.js:68` | Có | Không | `H(args, id)` (`lib/tools/forms.js:68`) | **PARTIAL** |
| 32 | `toggle` | `lib/tools/forms.js:24` | Có | Không | `H(args, id)` (`lib/tools/forms.js:24`) | **PARTIAL** |
| 33 | `touch` | `lib/tools/pointer.js:239` | Có | Không | `W(args, id)` (`lib/tools/pointer.js:239`) | **PARTIAL** |
| 34 | `type` | `lib/tools-actions.js:10` | Có | Không | `G(m, id)` (`lib/tools-actions.js:10`, BR11 pending) | **PARTIAL** |

> **Đo lại độc lập (coordinator, 2026-11-24):** Bảng trên ghi `type` là "BR11 pending" — chính xác. Đo bằng cách tách thân hàm `j()` (handler của `type`) khỏi `lib/tools-actions.js`:
> - Trên **base hiện tại** (`main@861572c`, mà BR18 rẽ từ đó): `j()` có **0** lời gọi `_mk(` và **0** `beforeCall`. Tức `type` **không có** mid-flight fence.
> - Trên **nhánh BR11** (`feat/browser-type-identity-20261112`): `j()` có **19** `_mk(` và **4** `beforeCall`.
> - `click` (`i()`) có **7** `_mk(` trên **cả hai** — fence của click đã ở base, fence của `type` thì chưa.
>
> Hệ quả: `type` chỉ được FENCED **sau khi BR11 merge**. Cho đến lúc đó nó là PARTIAL đúng nghĩa, và nếu ai đọc bảng này trên một cây đã merge BR11 thì phải đọc lại con số. Đây là lý do BR18 ghi rõ "after BR11" trong yêu cầu: kiểm kê phải nêu rõ nó đo trên base nào.
| 35 | `upload_file` | `lib/tools/forms.js:169` | Có | Không | `H(args, id)` (`lib/tools/forms.js:172`) | **PARTIAL** |
| 36 | `validate` | `lib/tools/forms.js:21` | Có | Không | `H(args, id)` (`lib/tools/forms.js:21`) | **PARTIAL** |

---

### 2.3. Các action không nhận ref (58 Out-of-Scope Tools)
Tất cả 58 tool dưới đây thuộc `OUT_OF_SCOPE` đối với ref-identity lease vì không nhận `ref` và không phân giải phần tử thông qua `SnapshotStore`:
`activate_window`, `alt_tab`, `audit`, `autocomplete`, `biometric`, `capabilities`, `cdp_raw`, `console_messages`, `cookies`, `copy`, `cut`, `device`, `downloads`, `emulate`, `evaluate`, `exit_intent`, `find`, `handle_dialog`, `hotkey`, `key_down`, `key_up`, `marquee`, `navigate`, `navigate_back`, `navigate_forward`, `navigate_reload`, `network`, `orientation`, `page_scroll`, `paste`, `pdf`, `perf_trace`, `permission`, `press_key`, `redo`, `release`, `reload_self`, `resize_window`, `session_export`, `session_import`, `set_browser_label`, `shake`, `snap_window`, `snapshot`, `status`, `stop_loading`, `tab_order`, `tabs_activate`, `tabs_close`, `tabs_lease`, `tabs_list`, `tabs_open`, `tilt`, `undo`, `visual_diff`, `voice`, `wait_for`, `webmcp_call`, `webmcp_list`.

---

## 3. Phân biệt Fence Thật vs Gap Thật (Deep Analysis)

### 3.1. Phân tích các action FENCED
- **`native select` (`select_option`)**:
  - *Fence bảo vệ gì*: Bảo vệ toàn diện cả trước, trong và sau khi thực thi DOM.
    1. Trước khi chạy: kiểm tra `fence()` so sánh trực tiếp live identity (`M.docIdentity`) với initial proof từ snapshot.
    2. Trong khi chạy: hàm `beforeCall: fence` được truyền vào `dom.runOnElement`, thực thi ngay sau khi CDP `DOM.resolveNode` lấy được `objectId` và trước khi gọi `Runtime.callFunctionOn`.
    3. Bên trong script DOM: kiểm tra `if (!el.isConnected || el.ownerDocument !== doc) return { __stale: true };` ném `E_STALE_REF`.
    4. Sau khi chạy: kiểm tra `fence()` một lần nữa trước khi trả kết quả.
    5. Ngữ nghĩa nghiệp vụ: xác thực option duy nhất (tránh ambiguous), từ chối option/select disabled, từ chối multiple.
  - *Kết luận*: Được bảo vệ toàn diện, **CẤM** coi là gap hay chưa được cài đặt.

- **`click`**:
  - *Fence bảo vệ gì*: `_mk(entry, _cap, id)` được cắm tại 4 trạm kiểm soát cốt lõi (checkpoints):
    1. Checkpoint 1: Ngay sau khi resolve target box và trước khi xử lý gesture/human move.
    2. Checkpoint 2: Trước khi gọi `clickElement` (DOM click fallback).
    3. Checkpoint 3: Trước khi gọi `moveHumanPointer`.
    4. Checkpoint 4: Ngay trước vòng lặp dispatch CDP `mousePressed` / `mouseReleased`, và bên trong `beforeCall` của `clickElement`.
  - *Kết luận*: Hoàn thành trong BR09 và BR10 cho click.

### 3.2. Phân tích các GAP Thật Sự (True Gaps)
- **`scroll_into_view` (`lib/tools/scroll.js:107, 291`)**:
  - *Hiện trạng*: Trong `targetNode(args, id)` tại `lib/tools/scroll.js:107`:
    ```javascript
    if (args.ref) {
      const m = /^e(\d+)$/.exec(String(args.ref));
      if (m) return { backendNodeId: Number(m[1]), ref: args.ref };
    }
    ```
  - *Bản chất gap*: Hoàn toàn không gọi `SnapshotStore.resolve` hay `assertRefIdentity`. Bất kỳ chuỗi nào khớp định dạng regex `^e(\d+)$` (ví dụ `e99999`) đều được ép kiểu thẳng thành `backendNodeId` và gửi thẳng tới CDP `DOM.resolveNode`.
  - *Bằng chứng thực nghiệm*: Đã chứng minh bằng test `BR18-INV-04` trong `test/unit/br18-ref-consumer-inventory.test.mjs`: Gọi `scroll_into_view` với `ref: "e99999"` khi `SnapshotStore` hoàn toàn rỗng vẫn thực thi thành công mà không hề bị từ chối danh tính tài liệu.
  - *Đánh giá*: Đây là **GAP** tuyệt đối và không thể chối cãi.

- **`scroll` với `until: { ref: '...' }` (`lib/tools/scroll.js:70, 239`)**:
  - *Hiện trạng*: Trong `scroll` tool, khi truyền điều kiện cuộn dừng `until: { ref: 'e123' }`, mã nguồn tại `lib/tools/scroll.js:70` cũng trích xuất trực tiếp `backendNodeId` qua regex `^e(\d+)$` mà không xác thực snapshot lease.
  - *Bản chất gap*: Bỏ qua kiểm tra danh tính tài liệu; đồng thời biểu thức thăm dò `untilProbeExpression` trong `lib/human/scroll.mjs` không hỗ trợ thăm dò ref mục tiêu, dẫn đến việc cuộn liên tục cho đến khi quá hạn `E_TIMEOUT`.
  - *Đánh giá*: Đây là **GAP** thật sự.

### 3.3. Phân tích các action PARTIAL
Tất cả 32 action còn lại đều có điểm chung:
- **Fence đã có**: Đi qua `H(args, id)` / `W(args, id)` / `G(m, id)` nên đều thực hiện lớp bảo vệ ban đầu: kiểm tra tab lease, xác thực quyền client, đối chiếu `pageEpoch`, và gọi `assertRefIdentity` để chứng minh `loaderId`, `frameId`, `attachEpoch`.
- **Gap còn lại**: Giữa thời điểm phân giải ban đầu và thời điểm thực sự phát sinh đột biến DOM hoặc gửi CDP input, action trải qua các lệnh `await` (như `forms.inspectField`, `waitActionable`, `sleep`, chuỗi `imeSetComposition`, hoặc lặp qua các field trong form) mà không gọi lại `_mk` hay truyền `beforeCall: fence`. Nếu renderer điều hướng hoặc reload trong khoảng thời gian await này, lệnh CDP tiếp theo có thể tác động nhầm vào tài liệu mới.
- Cụ thể theo từng họ:
  - `checkbox`: Chỉ gọi `H`, sau đó gọi `dom.runOnElement` không có `beforeCall: fence`.
  - `ime`: Gọi `G`, sau đó gửi liên tiếp 20–50 sự kiện `Input.imeSetComposition` mà không kiểm tra lại danh tính giữa các nhịp gõ.
  - `set_value`: Gọi `H`, sau đó `await inspectField`, rồi mới gọi `setFieldValue`.
  - `fill_form`: Gọi `H` cho từng field nhưng bắt ngoại lệ `E_STALE_REF` vào mảng kết quả từng field thay vì hủy giao dịch toàn form (fail-closed transaction).
  - `upload_file`: Gọi `H`, sau đó `await inspectField` / đọc file, rồi gọi `DOM.setFileInputFiles`.
  - `drag`: Gọi `W`/`G` cho nguồn và đích, sau đó thực hiện di chuyển chuột đa điểm mà không có trạm kiểm soát danh tính ở điểm rơi (drop).

---

## 4. Phân rã thành các Slice Con (Sub-Slice Decomposition)

Để tuân thủ nghiêm ngặt nguyên tắc đóng băng acceptance và bằng chứng trước khi can thiệp mã nguồn, 6 họ action có gap/partial được phân rã thành các slice độc lập:

### 4.1. Slice `BR18-A`: Checkbox & Toggle Mid-Flight Fence
- **Mục tiêu**: Đóng mid-flight fence cho `checkbox` (`lib/tools.js:39`) và `toggle` (`lib/tools/forms.js:24`).
- **Frozen Acceptance**:
  1. Giữ nguyên kiểm tra ban đầu qua `H(args, id)`.
  2. Bổ sung `beforeCall: fence` vào lệnh gọi `dom.runOnElement`. Hàm `fence` phải so sánh trực tiếp danh tính tài liệu hiện tại (`M.docIdentity`) với initial proof; ném `E_STALE_REF` ngay lập tức nếu tài liệu đã thay đổi trước khi `el.click()` được kích hoạt.
  3. Duy trì tính lũy nghiệm (idempotency): nếu trạng thái `checked` đã thỏa mãn `want`, không dispatch click và không gây đột biến DOM thừa.
- **Evidence tối thiểu**:
  - Unit test mô phỏng thay đổi `loaderId` ngay trước khi `beforeCall` chạy, xác nhận trả về `E_STALE_REF` và số lần click thực tế bằng 0.
  - Điều khiển dương (positive control): khi `loaderId` giữ nguyên, thao tác checkbox diễn ra bình thường.
- **Rủi ro**: Gây lỗi trên các component custom toggle (Web Components / Shadow DOM) nếu không xử lý đúng frame session.

### 4.2. Slice `BR18-B`: Separate IME Multi-Step Lease & Commit Fence
- **Mục tiêu**: Bảo vệ chuỗi composition nhiều bước và commit trong `ime` (`lib/tools-actions.js:14`).
- **Frozen Acceptance**:
  1. Kiểm tra ref identity ban đầu trước khi focus vào ô nhập liệu.
  2. Tại mỗi bước lặp của mảng `composition` và trước khi gửi `Input.insertText` commit, phải tái kiểm tra danh tính frame/tài liệu.
  3. Nếu danh tính tài liệu thay đổi tại bước `k` (1 <= k <= N), phải lập tức ngắt vòng lặp, từ chối commit, và ném `E_STALE_REF`.
  4. Tuyệt đối không giả lập phím gõ thông thường nếu host không hỗ trợ giao thức CDP IME.
- **Evidence tối thiểu**:
  - Unit test với kịch bản composition 10 bước, trong đó loaderId bị đổi ở bước 5; xác nhận vòng lặp dừng tại bước 5 với `E_STALE_REF` và `Input.insertText` không bao giờ được gọi.
- **Rủi ro**: Tần suất kiểm tra CDP dày đặc có thể làm tăng độ trễ gõ nếu không tối ưu hóa việc truy vấn đồng bộ trạng thái `docIdentity`.

### 4.3. Slice `BR18-C`: Form Field Value Setters (`set_value`, `upload_file`, `date`)
- **Mục tiêu**: Khép kín khoảng cách await giữa `inspectField` và đột biến giá trị trong `set_value`, `upload_file`, và `date`.
- **Frozen Acceptance**:
  1. Xác thực ref identity ban đầu tại `H(args, id)`.
  2. Tái kiểm tra identity trước khi gọi `forms.setFieldValue` (với `set_value` và `date`) và trước khi gọi `DOM.setFileInputFiles` (với `upload_file`).
  3. Truyền `beforeCall: fence` vào bên trong `setFieldValue` -> `dom.runOnElement`.
- **Evidence tối thiểu**:
  - Unit test làm thay đổi loaderId trong quá trình `inspectField` đang diễn ra; xác nhận lệnh set giá trị bị chặn với `E_STALE_REF`.
- **Rủi ro**: `upload_file` có thể bị ảnh hưởng nếu phần tử `<input type="file">` bị ẩn hoặc nằm trong modal động của một số framework.

### 4.4. Slice `BR18-D`: Batch Form Fill Transactional Policy (`fill_form`)
- **Mục tiêu**: Chuẩn hóa chính sách xử lý lỗi đồng nhất (transactional fail-closed) cho `fill_form` (`lib/tools/forms.js:160`).
- **Frozen Acceptance**:
  1. Kiểm tra danh tính tài liệu toàn thể trước khi bắt đầu duyệt danh sách `fields`.
  2. Nếu bất kỳ trường nào trong form gặp `E_STALE_REF`, toàn bộ lệnh `fill_form` phải lập tức dừng lại và ném `E_STALE_REF` (hoặc trả về trạng thái thất bại giao dịch rõ ràng), không được nuốt lỗi vào mảng `results` rồi tiếp tục điền các trường còn lại trên một trang đã thay đổi.
- **Evidence tối thiểu**:
  - Unit test điền form 3 trường, trong đó trường thứ 2 gây ra điều hướng trang; xác nhận trường thứ 3 không bao giờ được chạm tới và lỗi trả về là `E_STALE_REF`.
- **Rủi ro**: Thay đổi hành vi đối với các client phụ thuộc vào tính năng điền một phần (best-effort partial fill).

### 4.5. Slice `BR18-E`: Pointer Drag Multi-Point Identity Rechecks
- **Mục tiêu**: Bảo vệ chuỗi kéo thả đa điểm trong `drag`, `drag_and_drop`, `drag_handle`, và `click.dragTo`.
- **Frozen Acceptance**:
  1. Cả ref nguồn và ref đích đều phải được xác thực danh tính tại thời điểm bắt đầu.
  2. Tái xác thực danh tính nguồn trước khi nhấn chuột (`mousePressed`).
  3. Tái xác thực danh tính đích ngay trước khi di chuyển vào vùng đích và trước khi nhả chuột (`mouseReleased`).
  4. Nếu tài liệu bị thay đổi giữa chừng, phải nhả chuột an toàn trong khối `finally` và ném `E_STALE_REF`.
- **Evidence tối thiểu**:
  - Unit test mô phỏng đích kéo thả bị unmount giữa hành trình chuột; xác nhận không dispatch drop và trả về `E_STALE_REF`.
- **Rủi ro**: Chuột có thể bị kẹt ở trạng thái nhấn nếu việc xử lý dọn dẹp lỗi (cleanup) không hoàn hảo.

#### Amendment BR18-E-1: điểm nhả chuột khi cleanup (2026-11-25, trước khi code)

Điều khoản 4 ở trên yêu cầu "nhả chuột an toàn trong khối `finally`" nhưng **không xác định toạ độ** của lần nhả đó. Đây là lỗ hổng của acceptance, không phải chi tiết triển khai: cùng một luật "nhả an toàn" cho ra hai hành vi sản phẩm khác nhau tuỳ toạ độ, và một trong hai hành vi đó không thể phân biệt với một cú drop có chủ đích.

Bổ sung, đánh số tiếp theo:

5. Lần nhả chuột cleanup phải dùng **toạ độ hợp lệ cuối cùng** (điểm cuối cùng mà fence đã xác thực thuộc tài liệu gốc), không dùng vị trí con trỏ hiện tại.
6. Lần nhả cleanup phải được báo cáo là cleanup, không phải effect: `data.cleanupRelease: true`. Caller không được đọc nó như một drop thành công.
7. Sau cleanup, con trỏ phải được đặt về cùng toạ độ đó (`setLastCursor`), để lần `movePointerHuman` kế tiếp không animate từ gốc cũ.
8. Bất biến kiểm được: `count(mousePressed) − count(mouseReleased) === 0` sau mọi đường thoát, kể cả đường ném lỗi.

**Lý do chọn toạ độ hợp lệ cuối cùng thay vì vị trí con trỏ hiện tại.** Khi fence phát hiện tài liệu đã đổi, con trỏ đã ở trong tài liệu mới. Nhả tại đó trao cho trang một `mouseReleased` tại toạ độ mà không fence nào từng xác thực thuộc trang đó — đúng loại "thao tác trên tài liệu không phải của mình" mà BR18 tồn tại để chặn. Nhả tại điểm cuối hợp lệ là lựa chọn duy nhất không thể bị đọc nhầm thành ý định drop.

**Phạm vi của amendment này.** Nó chỉ giải quyết điều khoản 4 và chỉ cho nhánh lỗi. Đường thành công không đổi: một `mousePressed`, N `mouseMoved`, một `mouseReleased` tại đích. Nó **không** mở rộng sang `drag_and_drop` (cơ chế `DragEvent`, xem hàng 8 bảng 2.1) và **không** tuyên bố tuân thủ HTML5 drag-and-drop cho đường pointer.

**Ghi nhận trung thực về thời điểm.** Amendment này được viết **trước** khi có code cho BR18-E. Nó không mô tả hành vi đã có; nó ràng buộc hành vi sẽ viết. Một amendment viết sau khi code xong sẽ không phân biệt được với việc hợp thức hoá implementation — đó là lý do nó nằm ở commit riêng, trước slice.

#### Amendment BR18-E-2: phạm vi acceptance (2026-11-25, trước khi code)

Điều khoản "Evidence tối thiểu" ở trên chỉ yêu cầu unit test. Với riêng BR18-E, unit test **không đủ**, và lý do là cấu trúc chứ không phải khẩu vị:

- Unit test khẳng định trên ledger `rawSend` của chính extension. Ba câu hỏi dưới đây không xuất hiện trong ledger đó:
  1. `mousePressed` tổng hợp có thực sự đưa browser vào trạng thái drag hay không.
  2. `mouseReleased` cleanup có thực sự xoá trạng thái đó hay không.
  3. Fence `onPoint` tốn bao nhiêu latency thật trên human path.

Bổ sung:

9. BR18-E cần thêm **3 case live** trên packaged core (theo hình mẫu `test/live/click-identity.mjs`), không thay thế unit test:
   - `unchanged-real-drag` — effect thật tại đích; `count(pressed) − count(released) === 0`.
   - `midpath-nav-cleanup-release` — navigate thật giữa path; `E_STALE_REF`, không drop tại đích, đúng một release, tại điểm cuối hợp lệ (điều khoản 5).
   - `release-always-balanced` — ném lỗi cưỡng bức giữa path; nút không bị kẹt, đo bằng `mouseMoved` với `buttons:0` sau đó vẫn tạo hover thật.

Case thứ ba là case bắt được defect hiện tại, và nó không diễn đạt được thành assertion trên ledger của chính extension.

10. A–D **không** cần live: bốn slice đó cùng đi qua `runOnElement` / `setFieldValue`, thứ mà fake CDP mô phỏng đúng. Đòi live ở đó là đo lại cùng một đường bằng chi phí cao hơn.

**Điều amendment này không nói.** Nó không hạ chuẩn A–D xuống dưới unit + gate, và không nói live thay được gate. Nó chỉ nói: với E, unit + gate là chưa đủ, và tên ba case là phần đóng băng.

#### Amendment BR18-E-3: `cleanupRelease` nằm ở đâu trên wire (2026-11-25, trước khi code)

Điều khoản 6 yêu cầu báo cleanup bằng `data.cleanupRelease = true`. **Không thể thực hiện đúng nguyên văn**, và đây là lỗi của acceptance, không phải của implementation.

Lý do, đo từ source:

- Điều khoản 4 bắt buộc ném `E_STALE_REF`. Một tool ném lỗi thì **không có** `result.data`: `lib/dispatch.js` trả `{text,data}` khi return, và `{error}` khi throw, hai nhánh loại trừ nhau.
- `ToolError` (`lib/errors.js:3`) chỉ mang `{code, message, why, hint, details}`.
- `toWireError` (`lib/errors.js:7`) dựng `error.data` từ allowlist đúng các field đó, nên `error.data.details` **được giữ nguyên**, còn một thuộc tính tuỳ ý kiểu `e.cleanupRelease` sẽ **bị bỏ**.

Nghĩa là đường duy nhất để có `error.data.cleanupRelease` là sửa `lib/errors.js` và mở rộng wire error contract — việc đó không cần thiết, vì `details` đã là chỗ dành riêng cho ngữ cảnh lỗi.

**Tiền lệ đã commit trong repo này:** BR04 ghi `details.effectState` cho đúng tình huống này, và `test/unit/timeout-effects.test.mjs:30-31` khẳng định qua wire:

```js
const wire = toWireError(e);
assert.equal(wire.data.details.effectState, "unknown");
```

Bốn test khác cũng assert trên `wire.data.details.*`. Đây là chuẩn của repo, không phải ngoại lệ.

Sửa điều khoản, đánh số tiếp:

11. Cleanup release được báo bằng **`error.data.details.cleanupRelease === true`**, kèm `error.data.details.cleanupPoint = {x, y}` là toạ độ đã nhả (điều khoản 5). **Không** đổi `lib/errors.js`, **không** thêm field wire mới.
12. Đường **thành công** không được mang `cleanupRelease`: `result.data.cleanupRelease` phải vắng mặt hoặc `false`. Đây là nửa còn lại của clause 6 — "không thể đọc thành drop thành công" được kiểm ở cả hai phía, không chỉ phía lỗi.
13. Vì `asToolError` (`lib/errors.js:5`) **bỏ `details`** khi nhận một `Error` thường, cleanup path phải bọc mọi lỗi không phải `ToolError` thành `ToolError` trước khi ném, nếu không `details.cleanupRelease` sẽ biến mất đúng ở nhánh cần nó nhất.
14. `lib/tools.js` được phép sửa **đúng một chỗ**: truyền `recheckIdentity: _p` vào `registerPointerTools`. Hiện nó không được truyền, nên `lib/tools/pointer.js` không có fence nào để gọi. Không sửa gì khác trong file đó.

**Điều amendment này không nói.** Nó không nới lỏng clause 4: vẫn phải ném `E_STALE_REF`, vẫn `result === undefined`. Nó chỉ định vị `cleanupRelease` vào đúng chỗ hạ tầng đã dành cho ngữ cảnh lỗi, thay vì mở rộng contract cho một field duy nhất.

### 4.6. Slice `BR18-F`: Scroll Ref Integration (`scroll_into_view`, `scroll until.ref`)
- **Mục tiêu**: Xóa bỏ hoàn toàn cơ chế regex `^e(\d+)$` bypass, tích hợp cuộn vào `SnapshotStore` và `assertRefIdentity`.
- **Frozen Acceptance**:
  1. `scroll_into_view` và `scroll` (`until.ref`) phải phân giải ref thông qua `store.resolve(clientId, tabId, { ref })`.
  2. Phải kiểm tra `pageEpoch` và gọi `assertRefIdentity`.
  3. Bất kỳ ref nào không tồn tại trong snapshot hoặc thuộc tài liệu cũ đều phải bị từ chối với `E_REF_NOT_FOUND` hoặc `E_STALE_REF`.
  4. Sửa biểu thức thăm dò `untilProbeExpression` để hỗ trợ kiểm tra hiển thị cho phần tử có ref hợp lệ.
- **Evidence tối thiểu**:
  - Unit test kiểm tra gọi `scroll_into_view` với ref không tồn tại (như `e99999`) phải bị ném `E_REF_NOT_FOUND` (ngược lại hoàn toàn với hành vi lỗi hiện tại trong `BR18-INV-04`).
  - Unit test với ref hợp lệ thực hiện cuộn thành công.
- **Rủi ro**: Các đoạn mã client cũ truyền thẳng backendNodeId dạng chuỗi giả lập có thể bị từ chối; cần thông báo rõ trong release notes.

---

## 5. Tuyên bố rõ ràng về Giới hạn (Boundaries Statement)

### 5.1. Những điều KHÔNG được kết luận từ tài liệu này
- **Không có tuyên bố lỗi hàng loạt (No blanket bug claim)**: Tài liệu này **không** kết luận rằng mọi action có mang ref đều có lỗi. Ngược lại, kiểm tra thực tế chứng minh 32/36 action đã có hàng rào ban đầu (`Initial Resolution Fence`) cực kỳ vững chắc thông qua `H`/`W`/`G` kết hợp với `SnapshotStore.resolve` và `assertRefIdentity`. Hai action `click` và `select_option` đã được bảo vệ toàn diện. Chỉ có duy nhất 2 điểm bypass thực sự là `scroll_into_view` và `scroll.until.ref`.
- **Không có tuyên bố hoàn thành toàn bộ D04 (No full-D04 claim)**: D04 bao hàm tính đồng nhất tham chiếu và ràng buộc vòng đời tài liệu trên toàn bộ sản phẩm. BR09/BR10/BR11 mới chỉ khép lại phạm vi của `click` và `type`. Tài liệu này là bước kiểm kê và phân rã kỹ thuật, **không** đồng nghĩa với việc D04 đã hoàn thành. Toàn bộ D04 đối với extension vẫn ở trạng thái **OPEN**.
- **Không dự đoán kết quả CI tương lai hay mã băm artifact (No future CI result or artifact hash is predicted)**: Mọi kết quả kiểm thử và số liệu trong tài liệu này phản ánh trạng thái mã nguồn tại commit hiện tại (`861572c`), không suy diễn cho các bản phát hành tương lai.

### 5.2. Các chiều kích kỹ thuật còn mở (Open Dimensions)
Các khía cạnh sau đây nằm ngoài phạm vi của BR18 và tiếp tục ở trạng thái mở (OPEN):
1. **OOPIF cross-origin renderer swap**: Quá trình thay đổi renderer process khi iframe điều hướng sang cross-origin trong lúc một tác vụ nhiều bước đang diễn ra.
2. **Multi-click continuous drag**: Kéo thả liên tục với nhiều lần nhấn chuột phức tạp và mô phỏng quỹ đạo chuột người (`moveHumanPointer`).
3. **Dynamic portal / modal render-tree re-attachment**: Hiện tượng các framework hiện đại (React/Vue) unmount và remount lại node DOM trên cùng một tài liệu nhưng khác node instance.
4. **All renderer-event interleavings**: Sự xen kẽ bất đồng bộ của microtask/macrotask trong renderer giữa các sự kiện CDP.
5. **Sandboxed iframe / extension background boundaries**: Các ngữ cảnh iframe bị hạn chế quyền truy cập CDP hoặc không có session binding.

---

## 6. Ma trận D01–D10 theo docs/ERROR-REGISTRY.md §5.1

| Dim | Invariant / Scoped Scope (BR18 Audit & Inventory) | Status | Evidence / Lý do |
|---|---|---|---|
| **D01** | Schema, args shape & tool registration | **COVERED** | Toàn bộ 97 extension tools đã được định danh chính xác, đối chiếu đầy đủ giữa `lib/tools.js` và `mcp/src/index.js`, kiểm chứng bằng test `BR18-INV-01`. |
| **D02** | Offsets, text boundaries, regex patterns | **COVERED** | Định vị chính xác lỗi regex bypass `^e(\d+)$` trong `lib/tools/scroll.js`; các tham số chuỗi ref và selector đều được ràng buộc giới hạn. |
| **D03** | Tab leases, client isolation, auth boundaries | **COVERED** | Mọi action đều qua trạm gác `o(args)` và `leases.assertAccess(id, clientId)`; client mặc định `default` và các client riêng biệt được phân lập qua `SnapshotStore`. |
| **D04** | Document identity & ref lease lifecycle | **SCOPED/PARTIAL** | **Tuyệt đối không ghi FULL/COVERED.** BR18 xác lập: 2 FENCED (`click`, `select_option`), 32 PARTIAL (có initial fence, chờ mid-flight fence), 2 GAP (`scroll_into_view`, `scroll until.ref`), 58 OUT_OF_SCOPE. Toàn bộ product D04 tiếp tục **OPEN**. |
| **D05** | Stale ref lifecycle, epoch, detachment | **COVERED** | `pageEpoch`, `attachEpoch`, `loaderId` được quản lý chặt chẽ trong `SnapshotStore`; `E_STALE_REF` được kích hoạt chính xác khi lệch epoch hoặc đổi document (`BR18-INV-03`). |
| **D06** | Deterministic execution order & async interleaving | **PARTIAL** | Các khoảng dừng await trong 32 action PARTIAL tạo ra khoảng trống tiềm ẩn; đã được phân rã thành các lát cắt độc lập BR18-A..F để xử lý tuần tự. |
| **D07** | Timing, delays, timeout & cancellation | **COVERED** | Quy định rõ thời gian chờ mô hình (Flash ~5s, Pro ~30s), cơ chế `pageSleep`, timeouts có chặn, không có vòng lặp vô hạn hay tiến trình nền chạy ngầm không kiểm soát. |
| **D08** | Error propagation & static codes | **COVERED** | Mã lỗi tĩnh chuẩn mực `E.STALE_REF`, `E.REF_NOT_FOUND`, `E.BAD_ARGS`, `E.NOT_INTERACTIVE`; không bao giờ trả về thành công giả tạo khi thất bại. |
| **D09** | Memory, quota, bounds & payload limits | **COVERED** | Giới hạn mảng bước composition (tối đa 50 bước), snapshot tối đa 200 node, dọn dẹp map khi client giải phóng (`release`). |
| **D10** | Test integrity & non-vacuity | **COVERED** | 4 bài kiểm thử đơn vị phi chân không (non-vacuous) trong `test/unit/br18-ref-consumer-inventory.test.mjs` bảo vệ toàn diện 97 tools, 36 consumers, kiểm tra fence sống và chứng minh gap cuộn. |
