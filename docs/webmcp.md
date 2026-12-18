# WebMCP adapter (T51)

Trạng thái: implemented + unit/integration evidence. Live Chrome chỉ chứng minh
được khi trình duyệt bật WebMCP và trang thật expose tool (xem
[Live status](#live-status)).

WebMCP là **progressive enhancement**: website tự khai báo tool có cấu trúc;
extension chỉ đọc/gọi khi trang thật sự expose. CDP (`snapshot` → `click` →
`assert`) vẫn là đường duy nhất cho mọi trang khác và vẫn là fallback khi tool
sai/không tương thích.

## 1. API được dùng

Adapter chỉ chạm đúng hai method của imperative API:

```js
const mc = document.modelContext ?? navigator.modelContext; // feature-detect
const tools = await mc.getTools();                           // same-origin mặc định
const result = await mc.executeTool(tool, args, { signal }); // cần đúng object tool
```

- Không có `mc` hoặc `mc.getTools`/`mc.executeTool` → `E_UNSUPPORTED` kèm hint
  quay lại CDP.
- Tool object có thể chứa `window` và function. Extension **không bao giờ**
  serialize cả object: code trong page map sang plain object chỉ gồm
  `name/title/description/inputSchema (chuỗi JSON)/annotations/origin/executable`.
  Sau đó extension map lại lần hai (defense in depth) — chỉ 6 field được ra wire.
- Không content script, không `host_permissions`, không `<all_urls>`, không
  permission mới. Chỉ `Runtime.evaluate` trên tab đã attach bởi `chrome.debugger`.
- Args được nhúng bằng `JSON.stringify` vào expression; không `eval`, không
  `new Function`, không chạy chuỗi do page cung cấp.

## 2. Tool surface

| Tool | Risk | Input | Output |
|---|---|---|---|
| `webmcp_list` | read-only | `tabId?` | `tools[]` (6 field), `rejected[]`, `count`, `total`, `truncated` |
| `webmcp_call` | write | `tabId?`, `name`, `arguments`, `confirm?`, `timeoutMs?` | `tool`, `readOnly`, `destructive`, `consequential`, `kind`, `resultText`, `bytes`, `truncated` |

Qua MCP (nhóm `chrome_page`):

```jsonc
chrome_page { "action": "webmcp_list", "tabId": 1 }
chrome_page { "action": "webmcp_call", "name": "search", "toolArgs": { "q": "boots" } }
chrome_page { "action": "webmcp_call", "name": "delete_all", "toolArgs": {}, "confirm": true }
```

`toolArgs` được map sang `arguments` của extension. `name` phải khớp **chính
xác**; không fuzzy, không case-insensitive.

## 3. Bounds (fail closed)

| Thành phần | Giới hạn |
|---|---|
| Số tool trả về | 200 (`truncated:true` nếu page nhiều hơn) |
| `name` | `[A-Za-z0-9_.:-]{1,120}`; sai → tool vào `rejected[]` |
| `title` / `description` | 200 / 2000 ký tự |
| `inputSchema` | 16KB JSON, depth ≤ 8, ≤ 50 property, enum ≤ 100, oneOf ≤ 10, pattern ≤ 200 |
| Tổng schema trong 1 lần list | 256KB (vượt → `truncated`) |
| `arguments` | JSON object ≤ 128KB |
| Result | 64KB (UTF-8); cắt theo codepoint, `truncated:true` |
| Timeout | mặc định 30s, min 1s, max 60s; page `AbortController` + CDP timeout |

Tool sai `name`/schema/`execute` không làm hỏng cả list: nó vào `rejected[]`
với lý do cụ thể. Gọi đúng tool đó trả lỗi tường minh (`E_BAD_ARGS` hoặc
`E_UNSUPPORTED`), không im lặng.

## 4. JSON Schema subset

Hỗ trợ:

- `type`: `object|array|string|number|integer|boolean|null`
- `properties`, `required`, `additionalProperties:false`
- `enum`, `oneOf`
- `items` (một schema, không phải tuple)
- `minimum`, `maximum`, `minLength`, `maxLength`, `minItems`, `maxItems`
- `pattern`
- metadata: `title`, `description`

Mọi keyword khác (`anyOf`, `allOf`, `not`, `$ref`, `format`, tuple `items`,
`additionalProperties:true`, …) → **fail closed** với `E_UNSUPPORTED` và lý do.
Không tự nới schema, không bỏ qua validation để “chạy được”.

Arg không khai báo trong `properties` bị từ chối (`unknown_property`), kể cả khi
schema không ghi `additionalProperties`.

## 5. Confirm và policy

Một tool cần `confirm:true` khi:

```text
annotations.readOnlyHint !== true  OR  annotations.consequentialHint === true
```

Thiếu confirm → `E_CONFIRM_REQUIRED` **trước** `executeTool`; `details` có
`tool`, `annotations`, `confirmArg:"confirm:true"`. Không auto-call, không
“confirm hộ”, không retry sau khi đã execute.

Policy được enforce server-side trong `lib/dispatch.js`, trước handler:

```jsonc
// popup/policy hoặc chrome.storage.local
{
  "denied": ["webmcp_call:delete_all"],       // chặn đúng 1 tool
  "requireConfirm": ["webmcp_call:*"]         // mọi page tool cần confirm
}
```

`actionsFor("webmcp_call", {name})` sinh `["webmcp_call", "webmcp_call:<name>"]`,
nên glob `webmcp_call:*`, base `webmcp_call`, và exact name đều hoạt động.
`denied` thắng `requireConfirm`; cả hai đều chạy trước khi page bị chạm.

## 6. Trace và redaction

`webmcp_call`/`webmcp_list` là **metadata-only** trong trace:

- args chỉ giữ `tabId`, `name`, `confirm` (list: `tabId`);
- result chỉ giữ counts/`truncated`/`bytes` (whitelist của `safeResult`);
- schema, page args, `resultText` không bao giờ vào ring buffer.

Regression test (`test/integration/webmcp.test.mjs`) gọi thật qua
`RpcServer → dispatch → TOOLS`, rồi dump trace và assert chuỗi secret của args,
schema và result không xuất hiện. Kết quả vẫn đến caller bình thường — chỉ trace
bị giới hạn.

## 7. Lỗi và cách tự sửa

| Code | Nghĩa | Bước tiếp |
|---|---|---|
| `E_UNSUPPORTED` | không có modelContext, payload sai, schema ngoài subset | dùng CDP `snapshot`/`click`; hoặc thu hẹp schema |
| `E_BAD_ARGS` | name sai/không tồn tại, args sai schema/không phải object | `webmcp_list` rồi sửa args |
| `E_CONFIRM_REQUIRED` | tool write/consequential chưa confirm | kiểm tra tool, gọi lại `confirm:true` khi người dùng đồng ý |
| `E_POLICY_DENIED` | policy chặn base/exact name/origin | sửa policy, không bypass bằng `cdp_raw` |
| `E_AMBIGUOUS` | page expose trùng tên | dùng CDP fallback, không đoán tool |
| `E_INTERNAL` | `executeTool` throw | lỗi từ page; đọc message (bounded 500 ký tự) |

## 8. Giới hạn đã biết

- WebMCP là API thử nghiệm (Chrome 145+ origin trial). Chrome không bật API thì
  tool trả `E_UNSUPPORTED` — đúng thiết kế, không phải lỗi extension.
- Chỉ thấy tool **same-origin** mà `getTools()` trả về. Tool cross-origin,
  declarative markup không được API phơi ra, hay tool chỉ tồn tại sau tương tác
  người dùng đều có thể không thấy.
- Không thay thế CDP: không snapshot/ref, không actionability, không verify.
  Sau `webmcp_call`, agent vẫn nên `assert`/`snapshot` nếu cần bằng chứng.
- Kết quả > 64KB bị cắt; dùng tool hẹp hơn hoặc CDP `read_text`/`network_body`.
- Không chạy được trong `chrome://`, Web Store, hay tab không attach được
  debugger (lỗi chuẩn `E_BLOCKED_PAGE`/`E_DEBUGGER_BUSY`).

## 9. Bằng chứng

- `test/unit/webmcp.test.mjs`: list strip `window`/function, feature-absent,
  malformed tool/schema, schema subset, args validation, confirm cho write và
  consequential, read-only không confirm, invalid args không execute, result
  bound, page error bounded, expression chỉ dùng `modelContext`.
- `test/integration/webmcp.test.mjs`: dispatcher + policy thật (deny base/exact
  name, requireConfirm), confirm qua toàn stack, capabilities (47 tool),
  trace redaction.
- Gate: `node scripts/gate.mjs` — contract 47 tool, docs 47, size budget.

### Live status

Live verification script: [`test/live/webmcp.mjs`](../test/live/webmcp.mjs) (T62).

Chạy trên Chrome thật (`v2.16.0`, protocol v2, 47 tools) qua bridge `ws://127.0.0.1:18760`:

```bash
node test/live/webmcp.mjs
```

Các kịch bản được kiểm chứng trực tiếp trên tab Chrome thật:
1. **Clean tab không có WebMCP**: `webmcp_list` trả `E_UNSUPPORTED` kèm `hint` rõ ràng, không crash.
2. **Discovery (`webmcp_list`)**: Trên trang có `document.modelContext` / `navigator.modelContext`, `webmcp_list` trả về đúng các tool hợp lệ (`search_catalog`, `delete_item`), strip toàn bộ `window` và `execute` function khỏi payload, đồng thời đưa tool sai định dạng tên vào `rejected[]` (`rejectedCount: 1`).
3. **Read-only call (`webmcp_call`)**: Gọi `search_catalog` (`readOnlyHint: true`) thành công ngay không cần `confirm: true`.
4. **Schema argument validation**: Truyền property lạ (`unknownKey`) bị chặn ngay với `E_BAD_ARGS` trước khi chạm `executeTool`.
5. **Write / Destructive guard (`E_CONFIRM_REQUIRED`)**: Gọi `delete_item` (`readOnlyHint: false, destructiveHint: true, consequentialHint: true`) khi thiếu `confirm: true` bị chặn với `E_CONFIRM_REQUIRED` và DOM trang không bị thay đổi; gọi lại với `confirm: true` thực thi thành công và cập nhật DOM.
