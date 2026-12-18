# BR17: Báo cáo đo lường chi phí Freshness & Tiết kiệm Browser-Call qua Cache

Tài liệu đo lường kỹ thuật cho nhiệm vụ **BR17** trong `opencode-chrome-extension`:
> *"Measured cache browser-call savings | Current public cache hit is a completed lookup after capture, not CDP-call savings (ER-DELIVERY-02). Measure freshness cost before a safe optimization; unknown freshness remains a miss."*

---

## 1. Cơ chế hiện tại, mô tả bằng số

Trong kiến trúc của `opencode-chrome-extension` và MCP server (`mcp/src/observation-controller.mjs`, `mcp/src/extraction-cache.mjs`), thao tác quan sát (`observe`) qua MCP thực hiện một quy trình hai pha kiểm chứng tính tươi mới (freshness verification).

Dưới đây là chi tiết số liệu đo lường thực tế trên từng đường đi luồng điều khiển:

### A. Đường đi 1: Miss hoàn toàn (Un-cached Initial Observe)
Xảy ra khi cache chưa có mục lưu trữ cho target key (`parsed.proof`, `version`, `envelope`).
1. **Lệnh CDP phát ra**: **2 lệnh** (`Accessibility.getFullAXTree` x2 khi identity đã bootstrap; hoặc **3 lệnh** gồm `Page.getFrameTree` + 2x `Accessibility.getFullAXTree` nếu identity ban đầu chưa biết).
   - `lib/cdp.js:3` (`bootstrapIdentity` -> `Page.getFrameTree`, chỉ khi chưa bootstrap; `lib/cdp.js` là file minified 3 dòng nên toàn bộ class `CdpManager` nằm trên L3).
   - `lib/ax.js:4` (`readAxTreeCached` gọi `readAxTree` -> `Accessibility.getFullAXTree` tại `lib/ax.js:3`).
2. **Số lần capture**: **2 lần capture**.
   - Lần 1: Trong `mcp/src/extraction-cache.mjs:650`, gọi `eligibility.verify(parsed.proof)` -> `capture()` tại `mcp/src/observation-controller.mjs:92-132`.
   - Lần 2: Trong `mcp/src/extraction-cache.mjs:727`, gọi `eligibility.verify(parsed.proof)` để xác nhận `confirmation` sau khi `extract` hoàn tất.
3. **Số lần đọc storage**:
   - `chrome.storage` (local/session): **0 lần đọc** (`lib/refs.js:8`, `SnapshotStore.set` chỉ ghi `_persistHints` không đọc).
   - In-memory observation store (`mcp/src/observation-store.mjs`): **3 lần đọc** qua `store.get` (`observation-view.mjs:62`, `observation-controller.mjs:197`, `observation-controller.mjs:209`).
4. **Có trả kết quả cũ cho caller không**: **Không**. Trả về kết quả vừa capture mới nhất từ browser.

### B. Đường đi 2: Hit còn hạn (Valid Cache Hit)
Xảy ra khi target key đã tồn tại trong cache và `readClock() < entry.exp` (`mcp/src/extraction-cache.mjs:696`).
1. **Lệnh CDP phát ra**: **1 lệnh** (`Accessibility.getFullAXTree` tại `lib/ax.js:4`).
2. **Số lần capture**: **1 lần capture**.
   - Tại `mcp/src/extraction-cache.mjs:650`, `eligibility.verify` bắt buộc phải chạy `capture()` (`mcp/src/observation-controller.mjs:92-132`) trước khi bước vào kiểm tra cache (`mcp/src/extraction-cache.mjs:694-696`).
3. **Số lần đọc storage**:
   - `chrome.storage`: **0 lần đọc**.
   - In-memory observation store: **3 lần đọc** qua `store.get`.
4. **Có trả kết quả cũ cho caller không**: **Có (trả text đã cache)**. Kết quả trả về là `entry.text` cũ đã lưu trong cache (`mcp/src/extraction-cache.mjs:706`), mặc dù extension vừa capture xong snapshot mới từ browser.

### C. Đường đi 3: Hit hết hạn (Expired Cache Hit)
Xảy ra khi target key tồn tại trong cache nhưng `readClock() >= entry.exp` (`mcp/src/extraction-cache.mjs:708`).
1. **Lệnh CDP phát ra**: **2 lệnh** (`Accessibility.getFullAXTree` x2 tại `lib/ax.js:4`).
2. **Số lần capture**: **2 lần capture**.
   - Lần 1: Tại `mcp/src/extraction-cache.mjs:650`, `capture()` chạy để lấy envelope. Thấy `entry.exp` đã quá hạn, xóa entry khỏi cache (`mcp/src/extraction-cache.mjs:708`), đánh dấu `expiredHit = true`.
   - Lần 2: Rơi xuống nhánh miss/extract, tại `mcp/src/extraction-cache.mjs:727` gọi `eligibility.verify` lần 2 (`capture()`) để xác nhận tính tươi mới trước khi ghi đè mục cache mới (`insertEntry` tại `mcp/src/extraction-cache.mjs:778`).
3. **Số lần đọc storage**:
   - `chrome.storage`: **0 lần đọc**.
   - In-memory observation store: **3 lần đọc**.
4. **Có trả kết quả cũ cho caller không**: **Không**. Mục hết hạn bị hủy; caller nhận kết quả mới capture và cache được re-seed.

### D. Đường đi 4: Stale sau await (Stale After Await / Race)
Xảy ra khi trang bị thay đổi (DOM, document revision, epoch) giữa lần capture 1 và lần capture 2 trong nhánh miss (`mcp/src/extraction-cache.mjs:750`).
1. **Lệnh CDP phát ra**: **2 lệnh** (`Accessibility.getFullAXTree` x2 tại `lib/ax.js:4`).
2. **Số lần capture**: **2 lần capture**.
   - Lần 1: `capture()` thành công lấy `envelope`.
   - Lần 2: `confirmation capture()` phát hiện envelope đã khác (`!sameEnvelope(envelope, confirmed)` tại `mcp/src/extraction-cache.mjs:750`).
3. **Số lần đọc storage**:
   - `chrome.storage`: **0 lần đọc**.
   - In-memory observation store: **0 lần đọc** (bị chặn tại `mcp/src/extraction-cache.mjs:752`, không gọi `store.put`).
4. **Có trả kết quả cũ cho caller không**: **Không**. Hệ thống lập tức fail-closed, trả về lỗi tĩnh `E_OBS_UNAVAILABLE` (`mcp/src/extraction-cache.mjs:752`, `mcp/src/observation-controller.mjs:178`), không lưu dữ liệu bẩn vào cache và không trả dữ liệu cũ cho caller.

---

## 2. Chi phí Freshness (Freshness Cost) — Đo thật

"Freshness cost" là chi phí tài nguyên (số lệnh CDP / lần capture) mà hệ thống bắt buộc phải bỏ ra để biết chắc chắn dữ liệu cache còn sử dụng được hay không.

### Hai phương án đánh đổi:
1. **Phương án 1: Capture lại để kiểm tra (Cơ chế đang chạy trong code thật)**
   - **Freshness cost**: **1 lần capture** (phát ra ít nhất **1 lệnh CDP** `Accessibility.getFullAXTree`).
   - **Bản chất**: Để tạo ra `envelope` chứa các thông số kiểm chứng (`docGen`, `domGen`, `attachGen`, `urlKey`, `loaderKey`), MCP buộc phải gọi tool `snapshot` xuống extension (`mcp/src/observation-controller.mjs:96-100`). Extension thực thi một lần capture toàn diện AXTree từ Chrome DevTools Protocol (`lib/ax.js:10`).
   - **Hệ quả đối với cache saving**: Hit **KHÔNG TIẾT KIỆM ĐƯỢC BẤT KỲ LỆNH CDP NÀO** so với việc capture thông thường. Toàn bộ chi phí capture đã phát sinh trước khi bước kiểm tra cache diễn ra.

2. **Phương án 2: Dùng TTL thuần (Không capture, dự đoán qua thời gian)**
   - **Freshness cost**: **0 CDP**, **0 capture**.
   - **Bản chất**: Bỏ qua bước `eligibility.verify`, chỉ dựa vào `now - cachedAt < ttlMs` để trả ngay dữ liệu đã lưu.
   - **Hệ quả về an toàn**: **RỦI RO RẤT CAO TRẢ DỮ LIỆU CŨ (STALE DATA)**. Bất kỳ thay đổi nào trên trang (DOM mutation từ JavaScript, người dùng cuộn/click, popup xuất hiện, chuyển trang qua pushState/hash) đều không được phát hiện trong khung thời gian TTL (mặc định 60 giây, trần 900 giây). Agent AI nhận dữ liệu cũ sẽ tương tác trên các ref không còn tồn tại hoặc sai vị trí, gây lỗi nghiêm trọng cho các action consequential.

### Thực tế trong code:
Code hiện tại (`mcp/src/extraction-cache.mjs` kết hợp `mcp/src/observation-controller.mjs`) **100% đang chạy Phương án 1**. Không có nhánh nào trả về hit mà không thực hiện trước 1 lần capture.

---

## 3. Bảng đo thực nghiệm (Measured Results)

Bảng tổng hợp từ đo lường thực tế với test suite `test/unit/br17-cache-freshness.test.mjs`:

| Kịch bản | CDP Calls | Captures | Trả dữ liệu cũ? | An toàn? | Ghi chú |
|---|---|---|---|---|---|
| **Miss hoàn toàn** | 2 | 2 | Không | An toàn | Gồm 1 verify capture + 1 confirmation capture để seed cache |
| **Hit còn hạn** | 1 | 1 | Có (text đã cache) | An toàn | Tốn 1 capture để xác thực envelope; **0 CDP savings** |
| **Hit hết hạn** | 2 | 2 | Không | An toàn | Purge cache entry cũ, thực hiện 2 captures để re-seed |
| **Stale sau await** | 2 | 2 | Không | An toàn | Phát hiện mutation ở lần capture 2, fail closed `E_OBS_UNAVAILABLE` |
| **Unknown freshness** | 1 | 1 | Không | An toàn | Capture 1 lần, thấy identity unstable, fail closed ngay |
| **TTL thuần (giả định)** | 0 | 0 | Có | **KHÔNG AN TOÀN** | Không có trong code; vi phạm nghiêm trọng độ tươi mới |

*Ghi chú*: Số lệnh CDP đo trên tab đã bootstrap identity (nếu tab chưa bootstrap thì lần capture đầu tiên tốn thêm 1 lệnh `Page.getFrameTree`).

---

## 4. Kết luận: Có nên tối ưu không?

**Kết luận dứt khoát: (a) Không nên tối ưu**

### Lý do kỹ thuật:
1. **Freshness không thể xác định nếu không capture**: MCP Server hoạt động trong tiến trình độc lập và giao tiếp với Chrome Extension qua JSON-RPC bridge. MCP không nhận luồng event CDP thời gian thực từ tab. Để biết trang có thay đổi hay không, MCP bắt buộc phải yêu cầu extension kiểm tra trình duyệt.
2. **Chi phí kiểm tra bằng chi phí thực thi**: Để kiểm tra envelope (`domGen` phụ thuộc vào nội dung AXTree), extension phải gọi `Accessibility.getFullAXTree`. Khi chi phí kiểm tra freshness đã là 1 lần capture toàn bộ AXTree, không tồn tại bất kỳ dư địa nào để "tiết kiệm lệnh browser".
3. **Mọi tối ưu bỏ capture đều trả dữ liệu cũ**: Nếu tối ưu theo hướng 0-CDP (dùng TTL thuần hoặc giả định trang đứng yên), agent sẽ nhận dữ liệu stale bất cứ khi nào trang web cập nhật động.
4. **Tính chất của BR17**: BR17 là slice **đo lường và ghi nhận sự thật**, không phải slice cố tình tối ưu bằng mọi giá. Kết luận "không tối ưu" là kết quả đúng đắn, chuẩn xác về mặt kỹ thuật, bảo vệ toàn vẹn độ tin cậy của hệ thống theo quy định tại `docs/ERROR-REGISTRY.md` (mục `ER-DELIVERY-02`).

---

## 5. "Unknown freshness remains a miss" — Kiểm chứng mã nguồn

Quy tắc cốt lõi của BR17: **"Freshness không xác định được thì phải coi là MISS, không được coi là hit."**

Kiểm tra chi tiết mã nguồn hiện tại xác nhận hệ thống **TUÂN THỦ HOÀN TOÀN (COVERED)**:

1. **Khi `eligibility.verify` trả về không hợp lệ hoặc `ok: false`**:
   - Tại `mcp/src/extraction-cache.mjs:659-662`:
     ```javascript
     if (verdict.ok === false) {
       cacheable = false;
       if (cacheableVersion) reason = "proof_unavailable";
       bump("providerUnavailable");
     }
     ```
   - Biến `cacheable` bị gán `false`. Đoạn code kiểm tra cache hit tại dòng 690 (`if (cacheable && envelope !== null)`) bị **bỏ qua hoàn toàn**.
   - Tại dòng 792-796, hàm trả về `missPayload(text, false, "proof_unavailable", false)` với `hit: false, fresh: false`.

2. **Khi proof envelope quá hạn tại thời điểm kiểm tra**:
   - Tại `mcp/src/extraction-cache.mjs:674-677`:
     ```javascript
     if (candidate.exp !== null && readClock() >= candidate.exp) {
       cacheable = false;
       if (cacheableVersion) reason = "proof_unavailable";
       bump("providerUnavailable");
     }
     ```
   - Coi là `proof_unavailable`, không cho phép hit, rơi thẳng vào nhánh miss.

3. **Khi identity ở trạng thái unstable hoặc chưa chứng minh được**:
   - Tại `mcp/src/observation-controller.mjs:110-117`:
     Nếu `identity?.mode !== "proven"`, hoặc `observationRevision !== identity.revision`, hàm `capture()` trả về `null`.
   - Khi `capture()` trả về `null`, `eligibility.verify` trả về `{ ok: false }` (`mcp/src/observation-controller.mjs:145`).
   - Sau đó tại `mcp/src/observation-controller.mjs:178`, nếu `result.fresh !== true`, controller trả về `unavailable()` (`E_OBS_UNAVAILABLE`).
   - **Tuyệt đối không có trường hợp nào HIT khi freshness không chắc chắn.**

**Đánh giá**: **COVERED** (`mcp/src/extraction-cache.mjs:659-690`, `mcp/src/observation-controller.mjs:110-178`).

---

## 6. Ma trận D01–D10

Theo giao thức `docs/ERROR-REGISTRY.md` §1.4 & §5.1, đánh giá đầy đủ 10 chiều chất lượng cho phạm vi BR17 / ER-DELIVERY-02:

| ID | Chiều (Dimension) | Invariant / Ca kiểm thử đã chọn | Trạng thái | Bằng chứng / Lý do |
|---|---|---|---|---|
| **D01** | Input shape / semantics | Shape của envelope, arguments `observe`, `maxChars`, `maxNodes` | **COVERED** | `mcp/src/extraction-cache.mjs:192-228` (`validateRequest`), `mcp/src/observation-controller.mjs:63-67` (`valid`). Input sai trả static `E_OBS_BAD_ARGS`. |
| **D02** | Boundaries / invariants | Hạn mức TTL [1, 900000] ms, bounds deadlineMs, maxEntries | **COVERED** | `mcp/src/extraction-cache.mjs:51-60` (`LIMIT_BOUNDS`), L246 reject nếu `ttlMs > maxTtlMs`. Expiry tại `readClock() >= entry.exp` chính xác ở biên. |
| **D03** | Authority / isolation | Owner capability, isolation giữa các client, không dùng nhầm cache client khác | **COVERED** | `mcp/src/extraction-cache.mjs:600-603` (`authenticate()`), `mcp/test/observation-controller.test.mjs:89-94` (chứng minh client B không đọc được observation của client A). |
| **D04** | Identity / freshness | Document identity (`mode: "proven"`, `loaderId`, `attachEpoch`, `navRevision`), envelope comparison | **COVERED** | `mcp/src/observation-controller.mjs:110-131`, `mcp/src/extraction-cache.mjs:750` (`sameEnvelope`). Unstable identity lập tức bị từ chối. |
| **D05** | Lifecycle / state / persistence | Purge entry hết hạn, LRU eviction, revoke/clear owner cache | **COVERED** | `mcp/src/extraction-cache.mjs:510-576` (`insertEntry` LRU simulation), L708 (purge expired entry khi tra cứu). |
| **D06** | Concurrency / order / races | TOCTOU mutation giữa capture 1 và capture 2 trong miss path | **COVERED** | `mcp/src/extraction-cache.mjs:750-753` (`staleAfterAwait`). Test 5 trong `test/unit/br17-cache-freshness.test.mjs` chứng minh fail closed khi có race mutation. |
| **D07** | Time / deadline / cancellation | DeadlineMs abort controller, Promise.race DEADLINE symbol | **COVERED** | `mcp/src/extraction-cache.mjs:850-856` (`Promise.race([work, deadline])`), abort controller gửi signal hủy khi timeout. |
| **D08** | Error propagation / truthfulness | Khai báo trung thực về cache hit; không báo hit giả khi chưa capture | **COVERED** | `mcp/src/observation-controller.mjs:187` gán `cache: { hit }`. Đã đo và chứng minh hit path phát ra 1 capture, không thổi phồng thành "CDP saving". |
| **D09** | Resource / output budget | Quota byte bộ nhớ, UTF-8 bounds, 0 storage read | **COVERED** | Đo lường thực tế chứng minh 0 lệnh đọc `chrome.storage` trên cả 2 nhánh (`test/unit/br17-cache-freshness.test.mjs`). Quota memory kiểm soát qua `maxBytes: 262144`. |
| **D10** | Evidence / test validity | Bộ test đo lường thực nghiệm có đối chứng, không test rỗng | **COVERED** | 7/7 tests trong `test/unit/br17-cache-freshness.test.mjs` assert chính xác số lệnh CDP (2 miss, 1 hit, 2 expired), assert 0 chrome.storage read, chứng minh observability gap. |

---

## 7. Tổng kết giá trị kỹ thuật
1. **Câu hỏi trung tâm**: Khi một "cache hit" xảy ra, extension đã gọi CDP bao nhiêu lần trước khi biết đó là hit?
   - **Trả lời**: **Chính xác 1 lần capture** (phát ra **1 lệnh CDP** `Accessibility.getFullAXTree`, hoặc 2 lệnh nếu tính cả `Page.getFrameTree` lúc bootstrap).
2. **Tiết kiệm CDP**: **0 lệnh**. Hit path không giúp giảm số lượng cuộc gọi tới trình duyệt so với một snapshot thông thường.
3. **Quyết định kiến trúc**: Giữ nguyên cơ chế fail-closed an toàn hiện tại, ghi nhận sự thật đo lường vào `docs/ERROR-REGISTRY.md` (khép lại finding ER-DELIVERY-02), không thực hiện bất kỳ tối ưu 0-CDP nguy hiểm nào.
