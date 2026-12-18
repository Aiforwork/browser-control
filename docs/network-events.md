# Network events + HAR replay (T54)

Tài liệu cho `network` action `events` / `events_clear` / `replay` /
`replay_status` / `replay_stop`.

Không thêm permission: tất cả dùng `chrome.debugger` (CDP `Network` + `Fetch`)
đã có sẵn. Số tool giữ nguyên **47**.

## 1. Vì sao không thêm tool mới

`network` đã là tool quan sát mạng. Thêm action vào tool này giữ contract
`lib/protocol.js` ↔ MCP ổn định và không làm tăng bề mặt quyền. MCP map:

| MCP action | Extension action |
|---|---|
| `network_events` | `events` |
| `network_events_clear` | `events_clear` |
| `network_replay` | `replay` |
| `network_replay_status` | `replay_status` |
| `network_replay_stop` | `replay_stop` |

## 2. WebSocket + SSE

### Nguồn dữ liệu

`CdpManager` bật `Network.enable` khi attach. Các event được ghi vào buffer
theo tab:

| CDP event | Dữ liệu |
|---|---|
| `Network.webSocketCreated` | `requestId`, URL socket (query nhạy cảm bị bỏ) |
| `Network.webSocketFrameSent` | frame gửi đi (`dir: "sent"`) |
| `Network.webSocketFrameReceived` | frame nhận (`dir: "received"`) |
| `Network.webSocketClosed` | đánh dấu socket đóng |
| `Network.eventSourceMessageReceived` | `eventName`, `eventId`, `data` của SSE |

### Giới hạn (bounded buffer)

Mặc định trong `lib/network-events.js`:

| Giới hạn | Giá trị |
|---|---|
| socket / tab | 40 |
| frame / tab | 200 |
| payload / frame | 4096 ký tự |
| tổng payload frame / tab | ~200 KB |
| event SSE / tab | 200 |
| payload / event SSE | 4096 ký tự |
| tổng payload SSE / tab | 64 KB |

Khi vượt cap, entry cũ nhất bị bỏ và `counts.*.dropped` tăng. Buffer là
session-only: mất khi service worker restart, tab đóng, hoặc điều hướng chính
(`Page.frameNavigated`).

`action: "events"` trả:

```jsonc
{
  "kind": "all",              // all | ws | sse
  "count": 12,                // số entry trả về (bị cắt theo limit)
  "total": 120,               // số entry còn trong buffer
  "truncated": true,
  "events": [ /* frame + sse, sắp theo thời gian */ ],
  "frames": [],
  "sse": [],
  "sockets": [],
  "bytes": { "frames": 1200, "sse": 300 },
  "counts": {
    "frames": { "total": 100, "sent": 40, "received": 60, "dropped": 0, "truncated": 0, "redacted": 3 },
    "sse":    { "total": 20, "dropped": 0, "truncated": 0, "redacted": 1 },
    "sockets": { "created": 2, "closed": 0, "active": 2 }
  },
  "limits": { /* caps ở trên */ }
}
```

### Redaction

Redaction chạy **trước khi lưu**, không phải lúc in:

- Field JSON có tên khớp `authorization`, `cookie`, `set-cookie`, `*token*`,
  `password`, `secret`, `api_key`, `credential`, `*session*`, `csrf`, `xsrf`
  → `"[redacted]"`.
- Text không phải JSON: `Bearer ...`, `Authorization: ...`, `Cookie: ...`,
  `token=...` → `[redacted]`.
- Query param nhạy cảm trong payload/URL socket bị thay/bỏ.
- Payload vượt cap bị cắt, có marker `…[truncated]` và `truncated: true`.

Vì redaction xảy ra trước khi lưu, kể cả khi đọc buffer nội bộ hay dump lỗi thì
secret cũng không còn. Test quét toàn bộ `JSON.stringify` của output để chứng
minh.

## 3. HAR replay

### Cách chạy

```jsonc
chrome_page {
  "action": "network_replay",
  "har": { "log": { "version": "1.2", "entries": [ /* ... */ ] } }
}
// hoặc chỉ entries
chrome_page { "action": "network_replay", "entries": [ /* log.entries */ ] }

chrome_page { "action": "network_replay_status" }
chrome_page { "action": "network_replay_stop" }
```

HAR nhận object hoặc JSON string. Entry cần `request.url`, `request.method`,
`response.status`, `response.headers`, `response.content.text` (và
`content.encoding: "base64"` nếu binary).

### Cơ chế

1. `harToRules()` đổi entry thành rule `Fetch` mock với **URL chính xác**
   (`urlExact`, gồm cả query). Không dùng glob vì `?`/`*` trong URL sẽ match
   sai.
2. `Fetch.enable` chặn request ở stage `Request`.
3. Request khớp rule → `Fetch.fulfillRequest` với status/header/body đã ghi.
4. Request **không** khớp → `Fetch.failRequest` (`BlockedByClient`).

Bước 4 là điểm mấu chốt: replay **strict** không có nhánh `continueRequest`,
nên không thể phát sinh request thật ra origin. Đây là khác biệt có chủ đích so
với `network_mock_*` (mock thường: request không khớp vẫn đi ra mạng).

`network_replay_stop` xoá rule, tắt `Fetch` và trả network về bình thường.

### Giới hạn body

| Giới hạn | Giá trị |
|---|---|
| entry / lần replay | 200 (`maxEntries`) |
| body / entry | 512 KB (`maxBodyBytes`) |
| tổng body | 4 MB |

Entry vượt cap vẫn replay được status/header nhưng body rỗng; số lượng ghi ở
`bodyOmitted` và cảnh báo trong `warnings`.

## 4. Bảo mật & trace

- `trace` chỉ giữ `count`/`truncated` cho `network` events; **không** giữ
  `events`, `frames`, `payload`, `sockets`, `counts`.
- `args.har` bị `redactArgs` thay bằng `"[dropped]"` (khớp `DROP_KEY` trong
  `lib/trace.js`), nên HAR không vào trace.
- Tool output của `events` chứa payload **đã redact** để agent đọc được nội
  dung nghiệp vụ; secret không nằm trong output.
- Không có request nào ra origin khi replay active; test unit assert
  `Fetch.continueRequest` không xuất hiện và server hit counter không tăng.

## 5. Test

| File | Nội dung |
|---|---|
| `test/unit/network-events.test.mjs` | redaction, cap frame/SSE, clear, HAR rules, replay không continue, trace |
| `test/integration/network-events.test.mjs` | `RpcServer → dispatch → TOOLS`, output không secret, replay/stop |
| `test/live/network-events.mjs` | fixture local HTTP + WS + SSE; replay hit counter phải bằng 0 |

Chạy live:

```bash
node test/live/network-events.mjs
```

Live cần extension bản có T54 đang được load. Nếu Chrome vẫn load bản cũ,
`events`/`replay` trả `E_BAD_ARGS`; khi đó ghi **partial**, không claim PASS.

## 6. Giới hạn đã biết

- Chỉ áp dụng cho tab đang attach debugger, không phải proxy toàn hệ thống.
- Buffer session-only; service worker restart làm mất dữ liệu.
- SSE phụ thuộc việc Chrome phát `Network.eventSourceMessageReceived`; nếu
  trang tự parse stream bằng `fetch` thì không có event SSE (vẫn thấy request).
- WebSocket binary frame được lưu dạng chuỗi CDP trả về, bị cắt theo cap, không
  decode.
- Replay strict chặn cả ảnh/script không có trong HAR; HAR phải được record từ
  đầu phiên nếu muốn replay cả trang.
- Header CORS trong HAR được giữ nguyên; nếu HAR thiếu header CORS thì trình
  duyệt vẫn áp policy như response thật.
