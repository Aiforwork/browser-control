# Plan v2.3 — Observability & Visual Regression

Cập nhật: 2026-10-24. Trạng thái: **plan đã chốt, bắt đầu triển khai**.
Nguồn: `docs/PLAN.md`, `docs/RESEARCH.md`, graph `D-Tools-opencode-chrome-extension`
(704 node / 1.861 edge), và 3 vòng research bên dưới.

## 1. Vì sao làm v2.3

v2.2 đã đủ tin cậy cho vòng `snapshot -> action -> verify`, nhưng agent vẫn
không trả lời được 3 câu khi chạy dài:

1. **Đã làm gì?** Không có trace tool call + snapshot generation + lỗi.
2. **Thay đổi giao diện có đúng không?** Chỉ có screenshot rời, không so sánh.
3. **Lỗi này có lặp lại?** Không có dữ liệu để đưa cho agent tự sửa.

v2.3 giải quyết bằng 2 capability mới, **không thêm quyền Chrome**:

- `trace`: ring buffer tool call, redaction, xuất JSON/plan replay (không tự chạy).
- `visual_diff`: baseline + so sánh vùng ảnh, ratio/bbox/diff PNG, cảnh báo
  animation/anti-alias.

## 2. Research (2026-10)

| Nguồn | Kết luận dùng cho thiết kế |
|---|---|
| MDN Compression Streams (2026-09) | `DecompressionStream("deflate")` / `CompressionStream("deflate")` có trong worker và Chrome 80+; đủ để đọc/ghi PNG **không cần thư viện ảnh**. |
| Can I use OffscreenCanvas (2026-03) | OffscreenCanvas hỗ trợ từ Chrome 69; nhưng không cần cho diff nếu tự decode PNG. |
| OpenTelemetry GenAI observability (2026) | Trace tool call nên có `tool name`, args/result (opt-in), latency, error, correlation id; mặc định **không ghi content nhạy cảm**. |
| Playwright visual comparisons | `threshold` per-pixel (0–1), `maxDiffPixels`, `maxDiffPixelRatio`; phải ổn định animation trước khi chụp; diff image là bằng chứng. |
| Playwright best-practices visual regression | Anti-alias/font hinting gây false positive; nên cảnh báo “scattered diff” thay vì tự động fail. |

**Quyết định:** không thêm dependency `pngjs`/`pixelmatch`; tự viết decoder/encoder
PNG trong `lib/png.js`, dùng Web Compression Streams có sẵn.

## 3. Phạm vi v2.3

### T24 — Trace & replay plan

**API**

```jsonc
chrome_page { "action": "trace_status" }
chrome_page { "action": "trace_dump", "traceLimit": 100 }
chrome_page { "action": "trace_clear" }
chrome_page { "action": "trace_plan", "traceLimit": 100 }
```

Tool nội bộ: `trace { action: "status" | "dump" | "clear" | "plan" }`.

**Dữ liệu mỗi entry**

```jsonc
{
  "seq": 12,
  "at": "2026-10-24T...",
  "tool": "click",
  "clientId": "ide-a",
  "tabId": 123,
  "browserId": "oc...",
  "generation": 42,
  "args": { "ref": "e123", "button": "left" },
  "ok": true,
  "ms": 18,
  "code": null,
  "result": { "ref": "e123", "count": 1 }
}
```

- `generation` lấy từ snapshot store của đúng `clientId` + `tabId`, không
  dùng generation toàn cục.
- Ring buffer 300 entry; drop entry cũ nhất; `dropped` đếm.
- `dump`/`clear`/`plan` chỉ trả entry của client hiện tại. Popup dùng message
  handler riêng (`oc:trace-dump`) để xem toàn bộ; RPC không có `all`.
- **Không lưu** `text`, `value`, `fields`, `expression`, `base64`, HAR, response
  body, cookie value.
- `replay` chỉ trả **plan**; mỗi bước đánh dấu `destructive`; không tự chạy.

**Redaction**

- Key nhạy cảm: `token`, `password`, `secret`, `authorization`, `cookie`,
  `apiKey`, `credential`, `session`.
- URL: bỏ query/hash; chỉ giữ origin + pathname.
- String: cắt 400 ký tự; object depth 4, tối đa 40 key, array 20 phần tử.
- Không lưu `text`, `base64`, `har`, `body`, `diffBase64`.

**Tích hợp**

- `lib/dispatch.js` gọi `trace.record(...)` sau mỗi lần gọi tool, cả success
  và error; nhận `getSnapshotGeneration` từ background.
- `lib/trace.js` là singleton; `background.js` bật/tắt theo config
  `traceEnabled` (default true).
- Popup: checkbox “Ghi trace tool call” + nút “Tải trace JSON” (Blob, không
  cần quyền).

**Acceptance**

- [ ] click thành công và click lỗi đều có entry.
- [ ] entry có `generation` đúng của client/tab.
- [ ] dump/plan không chứa token/cookie/secret.
- [ ] plan không tự thực thi; destructive steps được đánh dấu.
- [ ] trace/clear/plan của client A không lẫn hay xóa entry của client B.

### T25 — Visual regression theo vùng

**API**

```jsonc
chrome_page { "action": "visual_capture", "name": "checkout", "selector": "#form" }
chrome_page { "action": "visual_compare", "name": "checkout", "selector": "#form",
              "threshold": 0.1, "includeDiff": true }
chrome_page { "action": "visual_list" }
chrome_page { "action": "visual_clear", "name": "checkout" }
```

Tool nội bộ: `visual_diff { action: "capture" | "compare" | "list" | "clear" }`.

**Luồng**

1. `capture`: chụp vùng theo `ref`/`selector`/`clip` (fallback viewport), chờ
   ổn định tối đa 3 lần (2 ảnh giống nhau), lưu baseline **theo client + tab + name**.
2. `compare`: chụp lại, decode PNG, so pixel với `threshold` 0–1; trả:
   - `ratio` (changed / total), `changed`, `total`, `bbox`, `meanDelta`
   - `identical`, `settled`, `settleAttempts`
   - `scattered` + warning nếu diff nằm rải rác (nghi anti-alias/animation)
   - `diffBase64` chỉ khi `includeDiff=true`.
3. `list` / `clear`: quản lý baseline; giới hạn 20 baseline/client/tab.

**PNG**

- Hỗ trợ PNG 8-bit, color type 2 (RGB) / 6 (RGBA) / 0 (gray) / 4 (gray+alpha),
  filter 0–4, không interlace. Chrome screenshot thỏa điều kiện này.
- Decode: `DecompressionStream("deflate")`; encode diff: `CompressionStream("deflate")`.
- CRC32 tự tính; không thêm dependency.

**Chống false positive**

- Stabilization: chụp 2 lần, so fingerprint; nếu khác, thử lại (tối đa 3,
  delay 120ms) và trả `settled=false` nếu vẫn chưa ổn định.
- `threshold` mặc định **0.1** (10% channel delta).
- `scattered = changed / bboxArea < 0.08`; warning rõ, không tự fail.
- Dimension mismatch → `E_BAD_ARGS` + hint chụp cùng vùng.

**Acceptance**

- [ ] capture/compare cùng vùng, ảnh giống → `ratio=0`.
- [ ] đổi màu nền → `ratio>0`, `bbox` đúng.
- [ ] threshold cao bỏ qua khác biệt nhỏ.
- [ ] dimension mismatch báo lỗi có hint.
- [ ] baseline của client A không dùng được cho client B.
- [ ] diff PNG decode lại được bằng chính `lib/png.js`.

### T26 — Mở rộng đội agent lên 18

Thêm 4 subagent (adapt từ `agency-agents` MIT, không copy nguyên văn):

| Agent | Trách nhiệm |
|---|---|
| `trace-replay-engineer` | schema trace, redaction, replay an toàn |
| `visual-regression-engineer` | PNG diff, threshold, stabilization |
| `observability-engineer` | trace/metrics, map OTel GenAI, privacy |
| `self-healing-agent-engineer` | dùng trace/lỗi để đề xuất retry/self-fix |

Cập nhật `AGENTS.md`, `README.md`, `agents/registry.json`, skill.

### T27 — Live verification v2.3

- `test/live/features.mjs` thêm trace + visual.
- `test/live/downloads-v22.mjs` giữ nguyên (regression download).
- Benchmark snapshot vẫn phải ≤ 120ms p50 (không regression).
- Gate 12/12, package v2.3.0.

## 4. ADR

### D11 — Trace là ring buffer theo client, không phải audit log toàn cục
Lý do: tránh lộ dữ liệu giữa các IDE; ring buffer đủ cho debug vòng gần nhất.
Không dùng `chrome.storage.local` để tránh ghi secret xuống đĩa. Giới hạn đã
biết: trace mất khi service worker restart; ghi rõ trong docs.

### D12 — Replay chỉ là plan
Lý do: tự chạy lại click/type có thể mua hàng, gửi form, xóa dữ liệu. Plan
giữ được giá trị debug mà không tạo hành vi nguy hiểm. Người dùng/agent phải
chủ động gọi từng bước với snapshot mới.

### D13 — PNG decoder tự viết, không thêm dependency
Lý do: extension load-unpacked, không build step; `DecompressionStream` đã có.
Chỉ hỗ trợ subset Chrome screenshot tạo ra; từ chối PNG lạ với lỗi rõ.

### D14 — Visual baseline session-only
Lý do: baseline ảnh có thể chứa dữ liệu nhạy cảm; không ghi xuống đĩa.
Giới hạn 20 baseline/client/tab; mất khi SW restart; tool trả `E_NO_BASELINE`
với hint capture lại.

## 5. Rủi ro & giảm thiểu

| Rủi ro | Giảm thiểu |
|---|---|
| Trace ghi secret | key redaction + URL sanitize + không lưu result payload |
| Trace phình bộ nhớ | ring 300 + string/array caps |
| Replay gây tác dụng phụ | chỉ plan, đánh dấu destructive, không auto-run |
| PNG decoder sai | unit test roundtrip + ảnh Chrome thật; giới hạn subset |
| Animation gây diff giả | stabilization + `scattered` warning + threshold |
| SW restart mất baseline | trả lỗi có hint, không cache ngầm |
| Tăng tool count phá contract | cập nhật protocol + MCP + README + gate cùng lúc |

## 6. Thứ tự thực thi

1. `lib/png.js` + test (tĩnh, không phụ thuộc Chrome).
2. `lib/trace.js` + test redaction/ring/plan.
3. `lib/tools-trace.js`, `lib/tools-visual.js`.
4. Refactor `captureScreenshot` thành helper dùng chung.
5. Dispatch + background + popup + config.
6. Protocol/MCP/README/gate.
7. 4 agent + skill.
8. Live v2.3 + benchmark + package.

## 7. Kết quả

- **Unit:** 172 test pass (PNG filters 0-4/color type 0/2/4/6, trace redaction,
  generation, visual scoping, dispatcher).
- **Gate:** 12/12; 40 tool; 18 agent; size budget OK.
- **Live:** 10/10 feature pass; trace plan 1 destructive và không lộ secret;
  visual diff 47.254 px / 85.75%; download complete.
- **Benchmark fixture 176 node:** cold p50 46ms, diff 31ms, find 30ms.
- **Reviewer:** đã sửa redaction payload, generation active-tab, traceAll,
  baseline stale URL, diff buffer optional, destructive allowlist.
