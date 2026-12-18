# Snapshot cache & delta (T57)

Mục tiêu: giữ nguyên định dạng snapshot cũ, nhưng không đọc lại toàn bộ
accessibility tree cho mỗi lần gọi, và chỉ in phần thay đổi khi agent lặp
`snapshot -> action -> snapshot`. Budget: **p50 < 120ms cho 200 node**.

## 1. Cache AX tree

`lib/axcache.js` (gắn vào `SnapshotStore.axCache`) giữ cây
`Accessibility.getFullAXTree` đã đọc, key theo:

```
clientId | tabId | frame alias | frame sessionId | page epoch | attach epoch
```

`SnapshotStore` tách theo `clientId`, nên hai IDE không bao giờ dùng chung cây
snapshot. Trong cùng một client, cache chỉ tái sử dụng khi **tất cả** điều kiện
sau còn đúng:

| Tín hiệu | Nguồn | Ý nghĩa |
|---|---|---|
| `pageEpoch` | `Page.frameNavigated` (frame chính) | tài liệu mới |
| `attachEpoch` | `CdpManager.attachOnce` | debugger vừa attach lại; trang có thể đã chạy tiếp |
| `domSeq` | event `DOM.*` (insert/remove/attribute/text/setChildNodes/documentUpdated) | DOM đã đổi từ lần đọc trước |
| `sessionId` | `Target.attachedToTarget` | OOPIF detach/attach lại |
| TTL (30s) | đồng hồ | chặn trên cho event bị lỡ |

Ngoài ra cache bị xoá khi:

- `store.invalidateTab(tabId)` — `navigate`, `back/forward`, `reload`;
- `store.forgetTab(tabId)` — `tabs_close` / `chrome.tabs.onRemoved`;
- `store.clear()` — `release`;
- `store.invalidateClient(clientId)` — IDE ngắt kết nối;
- một `store.set()` **không** đến từ snapshot/find (writer lạ) → cache của
  `(client, tab)` bị bỏ, vì store và cây có thể không còn khớp.

`find` dùng chung đường đọc này, nên chuỗi `find -> snapshot` cũng được hưởng
cache mà không phải đọc lại cây.

### Ref an toàn

Cache **không** lưu/tái sử dụng ref. Mỗi lần `store.set()` vẫn tạo generation
mới và tính ref từ `backendNodeId` (`e<id>`, frame: `f1e<id>`). Vì vậy:

- ref của generation cũ không bao giờ được "mượn" từ cache;
- sau navigate/attach, ref cũ trả `E_REF_NOT_FOUND` hoặc `E_NEED_SNAPSHOT`,
  không bị remap âm thầm sang node khác;
- entry ghi bởi writer lạ làm cache bị bỏ, nên không có chuyện store mới + cây cũ.

### Giới hạn bộ nhớ

- `maxEntries` (mặc định 8) — LRU theo `(client, tab, frame, generation)`.
- `maxBytes` (mặc định 8 MiB, ước tính 256 B/AX node) — cây lớn hơn ngân sách
  **không được giữ**, snapshot vẫn chạy bình thường (chỉ chậm hơn).
- `ttlMs` (mặc định 30s).
- `store.stats().cache` trả `{entries, bytes, hits, misses, evictions,
  invalidations, refused, maxEntries, maxBytes, ttlMs}` để kiểm tra rò rỉ.

Có thể chỉnh khi tạo store (test/bench):

```js
new SnapshotStore({ cache: { maxEntries: 2, maxBytes: 200 * 1024, ttlMs: 5000 } });
```

## 2. Delta có thứ tự

`renderSnapshot(entries, { diff: true, prev, epoch })`:

- chỉ diff khi cùng `url` **và** cùng `page epoch` (khác epoch ⇒ full);
- tính trên toàn bộ entries, rồi mới phân trang;
- node bị xoá được chèn ngay **trước node sống kế tiếp trong cây cũ**, nên thứ
  tự đọc của delta khớp thứ tự tài liệu, không dồn xuống cuối;
- node thêm/đổi nằm đúng vị trí của nó trong cây mới;
- node bị xoá **không in `[ref=…]`** — ref đó không còn trong store, in ra sẽ
  mời agent click vào ref chết;
- nếu tỉ lệ thay đổi > 60% thì fallback về full snapshot (như trước).

Phân trang của delta đếm **số thay đổi**, không phải số node:

```
Diff vs snapshot #7: +2 -1 ~3 | hien 1-6/6 thay doi
Snapshot #8 | hien 1-6/6 thay doi | ref on dinh theo node (e<backendNodeId>)
```

`offset=6` (kèm `diff:true`) đọc tiếp danh sách thay đổi; header trả
`nextOffset` khi còn. Trang không đổi ⇒ `(khong doi)`, không có dòng node nào.
Response thêm `data.delta = {added, removed, changed, total}` và
`data.cache = "hit" | "miss"`; text của cold snapshot không đổi.

## 3. Latency: đo và budget

`bench/bench-snapshot.mjs` dựng fixture tất định (200 / 1000 / 5000 node) và
chạy `captureSnapshot` thật với `FakeCdp` — không cần Chrome/bridge:

```bash
npm run bench:snapshot          # hoac: node bench/bench-snapshot.mjs
node bench/bench-snapshot.mjs --json
```

Mỗi lần đọc AX đi qua một vòng async (`setImmediate`) để giữ đúng cấu trúc
await của CDP, nhưng **không** mô phỏng độ trễ/băng thông Chrome thật. Kết quả
ghi `bench/last-snapshot.json` (gitignored). Bench trả exit code 1 nếu p50 vượt
budget.

Số đo trên máy phát triển (Windows, Node 24), `reps=12`, ms:

| nodes | cold p50 | cold p95 | warm p50 | delta p50 | cold/warm | chars |
|---|---|---|---|---|---|---|
| 198 | 0.59 | 1.40 | 0.15 | 0.32 | 3.8x | 8928 |
| 998 | 1.65 | 2.29 | 0.58 | 1.18 | 2.9x | 9082 |
| 4998 | 10.63 | 14.92 | 3.33 | 7.58 | 3.2x | 9083 |

Số giữa các lần chạy dao động khoảng ±30% (JIT, GC, CPU); budget còn cách
ngưỡng hơn 100 lần nên kết luận không phụ thuộc vào dao động này.

Trước T57 (cùng fixture, cùng máy): cold = warm = delta (mỗi snapshot đọc lại
cây). Sau T57, warm/delta không đọc lại cây (`axReads = 13` cho 12 reps: 1
warmup + 1 cold/rep). Chênh lệch cold/warm ở đây chỉ là chi phí engine
(`buildEntries`, store, render); trên Chrome thật, phần đọc
`Accessibility.getFullAXTree` mới là khoản tiết kiệm lớn, và nó **không** nằm
trong con số fixture này.

**Trạng thái budget:** `p50 < 120ms @ 200 node` — **đã chứng minh trên fixture**
(0.59ms cho phần engine + một vòng async). **Chưa chứng minh trên Chrome thật**
trong môi trường này: transport thật (thường 10–50ms cho vài trăm node), CPU
throttling và trang thật khác fixture. Coi phần live là `partial`, không phải
pass.

Một thay đổi latency quan trọng khác: `CdpManager.settleFrames()` trước đây
`sleep(180ms)` trên **mọi** snapshot không có OOPIF — tức gần như mọi trang.
Nay nó chỉ chờ tối đa 40ms, một lần cho mỗi `(attachEpoch, pageEpoch)`, và bỏ
qua khi đã có frame hoặc khi cây chính được lấy từ cache. Frame đến muộn sẽ
được snapshot sau nhận; ref không bao giờ trỏ sai.

## 4. Test

`test/unit/snapshot-cache.test.mjs` (17 test):

- cache hit/miss, hit không đọc lại CDP, output cold không đổi;
- miss khi `pageEpoch` / `attachEpoch` / `domSeq` / frame session đổi;
- ref cũ bị từ chối sau navigation, không remap;
- `invalidateTab`, `forgetTab`, `clear`, writer lạ xoá cache;
- LRU theo `maxEntries`, từ chối cây vượt `maxBytes`, TTL chặn dữ liệu cũ khi
  không có event;
- delta đúng thứ tự tài liệu, không in ref của node đã xoá, mọi ref in ra đều
  resolve được;
- delta phân trang theo danh sách thay đổi (`offset`, `nextOffset`, `total`);
- delta rỗng khi trang không đổi; fallback full khi khác epoch hoặc đổi > 60%.

## 5. Persistent Ref Hints Across MV3 Service Worker Restart (T64)

MV3 service workers can suspend after ~30 seconds of inactivity or restart on reload. Previously, `SnapshotStore.hints` (`clientId:ref -> {role, name, frame, url, tabId, clientId, generation, at}`) lived only in memory, so if the service worker restarted between a `snapshot` and a `click`/`type` with `confirmRetry: true, selfHeal: true`, `hintFor()` missed and self-healing failed on the first call after restart.

### Session-backed Hint Persistence

`SnapshotStore` (`lib/refs.js`) now persists ref hints per `(clientId, tabId)` in `chrome.storage.session` under the key prefix `oc:hints:v1:`:

```
oc:hints:v1:<encodeURIComponent(clientId)>:<tabId>
```

Each stored record has schema `{ v: 1, clientId, tabId, hints: { [ref]: { role, name, frame, url, tabId, clientId, generation, at } } }`:

1. **Write-through on `store.set()`**: Whenever a snapshot is recorded (excluding internal `__retry_probe` snapshots), non-expired hints for `(clientId, tabId)` are written to `chrome.storage.session`.
2. **Lazy Hydration on Miss (`hintForAsync` / `ensureHintsLoaded`)**: When `healTarget` looks up a stale ref via `store.hintForAsync(clientId, ref)` and misses in memory, `SnapshotStore` lazily reads `oc:hints:v1:*` keys from `chrome.storage.session` once per worker lifecycle, restores any hints within `hintTtlMs` (10 minutes), and sweeps expired/excess entries (`maxHints = 2000`).
3. **No Stale Ref Reuse**: Persisting hints never reuses stale refs across generations. The ref still fails normal resolution (`E_NEED_SNAPSHOT` or `E_REF_NOT_FOUND`), and the restored hint is only used by `healTarget` (`confirmRetry: true, selfHeal: true`) to take a fresh snapshot, verify that the page URL still matches `hint.url`, and require a **unique** `(role, name, frame)` match (`matches === 1`, otherwise `E_AMBIGUOUS`).
4. **Cleanup & Privacy**:
   - Hints store only `{role, name, frame, url, tabId, clientId, generation, at}` — never input values, cookies, or tokens.
   - `forgetTab(tabId)` (on `tabs_close` / `chrome.tabs.onRemoved`), `invalidateClient(clientId)` (on IDE disconnect), and `clear()` (on `release`) remove the corresponding `oc:hints:v1:*` keys from `chrome.storage.session`.
   - `chrome.storage.session` is in-memory only and cleared when the browser closes.

## 6. Giới hạn đã biết

- Cache là **read-through**, không phải nguồn sự thật: nếu một mutation xảy ra
  mà không có event `DOM.*`/navigation (hiếm; ví dụ trang bị đóng băng rồi tiếp
  tục), snapshot warm có thể cũ tới TTL 30s. Ref cũ khi đó trỏ tới node đã mất
  → CDP báo lỗi, không click nhầm node khác.
- `backendNodeId` không được tái sử dụng trong cùng một tài liệu; đổi tài liệu
  luôn làm tăng `pageEpoch`.
- Cây AX trong cache chỉ nằm trong bộ nhớ của service worker: không ghi
  `chrome.storage`, không gửi ra ngoài, và bị xoá khi đóng tab/`release`/TTL.
- Chưa đo trên Chrome thật/Cốc Cốc; xem mục 3.
