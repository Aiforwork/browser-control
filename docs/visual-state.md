# Visual baselines + maskRects (T55)

`visual_diff` lưu baseline (metadata + PNG) trong `chrome.storage.session` thay
vì biến global của service worker, và hỗ trợ `maskRects` cho vùng động không
có selector. Không thêm quyền Chrome, không thêm tool.

## 1. Vì sao `storage.session`

MV3 service worker có thể bị Chrome kill bất kỳ lúc nào. Baseline trong biến
global sẽ mất, khiến agent phải capture lại giữa một regression run.

| Lựa chọn | Vấn đề |
|---|---|
| biến global | mất khi worker restart |
| `chrome.storage.local` | ghi xuống disk; ảnh có thể chứa dữ liệu nhạy cảm |
| `localStorage` | không có trong service worker |
| **`chrome.storage.session`** | trong bộ nhớ profile, xoá khi đóng browser, mặc định chỉ extension page đọc được |

`storage.session` không tồn tại trên disk và content script không đọc được
(access level mặc định `TRUSTED_CONTEXTS`), nên đây là nơi phù hợp cho ảnh
baseline tạm thời. Quyền `storage` đã có sẵn trong `manifest.json`.

## 2. Vòng đời baseline

| Sự kiện | Kết quả |
|---|---|
| `visual_capture` | ghi metadata + PNG vào session, trả `persisted:true` |
| service worker restart | lần gọi visual kế tiếp restore **lazy** từ session |
| tab đóng | `visual.clearTab(tabId)` xoá baseline của tab đó |
| `visual_clear` | xoá 1 hoặc toàn bộ baseline của `clientId + tabId` |
| đóng browser | toàn bộ session storage bị xoá (không thể khôi phục) |
| reload extension | session storage còn; worker mới restore lại |

Restore chỉ đọc đúng prefix `oc:visual:v1:` (không đụng key session của module
khác) và chỉ chạy một lần cho mỗi worker.

## 3. Khoá và dữ liệu lưu

```
oc:visual:v1:<encodeURIComponent(clientId)>:<tabId>:<encodeURIComponent(name)>
```

Mỗi value gồm:

```jsonc
{
  "v": 1,
  "name": "hero",
  "clientId": "…",
  "tabId": 7,
  "width": 1280,
  "height": 720,
  "at": 1760000000000,
  "ref": "e123",              // null nếu capture toàn viewport
  "url": "https://app.test/",
  "settled": true,
  "attempts": 2,
  "maskSelectors": ["#clock"],
  "maskRects": [{ "x": 24, "y": 120, "width": 480, "height": 200 }],
  "maskCount": 2,
  "png": "iVBORw0KGgo…"        // base64
}
```

`visual_list` và popup chỉ nhận metadata (kèm `fingerprint`), **không** có
`png`/`bytes`/`base64`. PNG chỉ được decode khi compare.

## 4. Ngân sách, eviction và lỗi

| Giới hạn | Giá trị | Hành vi khi vượt |
|---|---|---|
| mỗi baseline | 2MB (record đã serialize) | `E_UNSUPPORTED`, `details.kind="item"` |
| tổng session của visual | 8MB | evict baseline cũ nhất; nếu vẫn không đủ → `E_UNSUPPORTED`, `details.kind="total"` |
| mỗi `clientId + tabId` | 20 baseline | evict baseline cũ nhất trong scope |
| quota thật của Chrome | 10MB/session | evict hết baseline khác, thử lại **một lần**; vẫn lỗi → `E_UNSUPPORTED`, `details.kind="storage"` |

Điểm quan trọng: capture **không** báo thành công khi không ghi được. Nếu
`chrome.storage.session.set` lỗi, tool ném `ToolError` với hint và
`details.evicted`; baseline không xuất hiện trong `visual_list` và baseline cũ
cùng tên vẫn còn nguyên (ghi đè chỉ xảy ra khi set thành công).

`data.evicted` của capture liệt kê tên các baseline bị đẩy ra để lấy chỗ.

## 5. `maskRects`

Dùng khi vùng động không có selector ổn định: `<canvas>`, `<video>`, iframe
cross-origin, widget trong shadow DOM, hoặc toạ độ do agent tự tính.

```jsonc
chrome_page {
  "action": "visual_capture",
  "name": "chart",
  "maskRects": [
    { "x": 24, "y": 120, "width": 480, "height": 200 },
    { "x": 520, "y": 120, "width": 240, "height": 200 }
  ]
}
```

Quy tắc:

1. Tối đa **20** rect; `x/y/width/height` phải là số hữu hạn; `width/height > 0`.
2. Toạ độ là **CSS px trong viewport**. Rect bị clamp; phần giao < 1px hoặc
   rect hoàn toàn ngoài viewport → `E_BAD_ARGS`.
3. Mỗi rect được vẽ thành `div` `position:fixed`, `background:#ff00ff`,
   `z-index:2147483647`, `pointer-events:none`, gắn vào `documentElement`.
4. Overlay được chèn **trước** mọi lần chụp (kể cả các lần stabilization) và
   gỡ trong `finally` — kể cả khi `Page.captureScreenshot` lỗi.
5. Overlay có token riêng (`data-oc-mask-rect="ocmrN"`) nên không xoá nhầm lớp
   mask khác.
6. `maskRects` được lưu cùng baseline và áp lại khi compare. Baseline lưu rect
   đã normalize (**chưa clamp**) để lần compare truyền cùng toạ độ vẫn khớp;
   overlay luôn được clamp lại theo viewport hiện tại. Truyền rect khác baseline
   → `E_BAD_ARGS`; bỏ trống → dùng lại rect đã lưu.
7. Kết quả capture/compare có `mask.rects` (toạ độ đã clamp), `mask.rectCount`
   và `mask.count` (selector + rect).

`maskSelectors` giữ nguyên semantics cũ (`visibility:hidden`, giữ layout) và
được áp trước `maskRects`. Screenshot redaction (`password`, `cc-*`,
`[data-sensitive]`) không thay đổi: `visual_diff` vẫn đi qua `captureScreenshot`
nên mask nhạy cảm vẫn chạy.

## 6. Lỗi thường gặp

| Mã | Nguyên nhân | Cách sửa |
|---|---|---|
| `E_BAD_ARGS` | rect sai kiểu/không dương/quá 20/ngoài viewport | sửa toạ độ hoặc dùng `maskSelectors` |
| `E_BAD_ARGS` | `maskRects`/`maskSelectors` khác baseline | capture lại với cùng mask |
| `E_UNSUPPORTED` | baseline > 2MB hoặc session hết chỗ | chụp vùng nhỏ hơn, `visual_clear` baseline cũ |
| `E_NO_BASELINE` | chưa capture, sai `clientId/tabId/name`, hoặc browser đã đóng | capture lại |
| `E_STALE_BASELINE` | tab đổi URL | capture lại |

## 7. Giới hạn đã biết

- Baseline **không** sống qua lần đóng browser (bản chất `storage.session`).
- Chưa có export/import baseline ra file; đây là chủ ý để không ghi ảnh xuống
  disk trong task này.
- `maskRects` chỉ phủ viewport. Ảnh `fullPage` cao hơn viewport cần
  `maskSelectors` hoặc `clip` để che chính xác.
- Baseline là PNG trong bộ nhớ browser, không mã hoá; chỉ extension context đọc
  được nhưng vẫn nên tránh capture trang chứa dữ liệu nhạy cảm chưa redact.
- Rect dựa trên `window.innerWidth/innerHeight`; nếu trang có transform trên
  `html`/`body` thì overlay có thể lệch — dùng selector khi có thể.

## 8. Test & Live Verification (T63)

### Unit tests

`test/unit/visual-state.test.mjs` (13 test) phủ:

- persistence + lazy restore sau restart, key chứa `clientId/tabId/name`;
- `list` không trả bytes (trước và sau restore);
- per-item quota, tổng ngân sách, quota thật của `storage.session` đều lỗi rõ;
- evict baseline cũ và xoá key khỏi storage;
- `maskRects` chèn trước capture, gỡ sau success/error, clamp viewport;
- validate 20 rect / số / ngoài viewport;
- baseline/compare dùng cùng rect, lệch → `E_BAD_ARGS`;
- `maskSelectors` + `maskRects` cùng tồn tại và restore đúng thứ tự;
- `clear` xoá cả storage.

### Live Chrome verification (`test/live/visual-state.mjs`)

Chạy trên Chrome thật (`v2.16.0`) qua bridge `ws://127.0.0.1:18760`:

```bash
node test/live/visual-state.mjs
```

Kết quả kiểm chứng trực tiếp (7/7 PASS):
1. **Session-backed capture + `maskRects`**: `visual_diff { action: "capture", maskRects: [{x:36,y:76,width:148,height:68}] }` trả `persisted: true` và `mask.rectCount: 1`.
2. **Metadata-only list & quota telemetry**: `visual_diff { action: "list" }` trả danh sách baseline và `storage` telemetry (`usedBytes`, `maxTotalBytes: 8388608`, `maxItemBytes: 2097152`) mà không rò rỉ PNG bytes/base64.
3. **Dynamic region masked by `maskRects`**: Thay đổi màu nền và text bên trong vùng `maskRects`, gọi `compare` trả `changed: 0, identical: true`.
4. **Mismatched `maskRects` rejected**: Gọi `compare` với `maskRects` khác baseline trả `E_BAD_ARGS`.
5. **Unmasked region detected**: Thay đổi màu nền bên ngoài `maskRects` được phát hiện chính xác (`changed > 0, identical: false`).
6. **Session cleanup**: `visual_diff { action: "clear" }` xoá baseline khỏi `chrome.storage.session` (`removed: 1, remaining: 0, usedBytes: 0`).
