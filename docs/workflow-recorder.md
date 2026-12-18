# Workflow recorder (T48)

Biến một phiên trace đã ghi thành scenario JSON chạy lại được bằng
`bench/scenario-runner.mjs`. Mục tiêu: một lần agent làm đúng form/flow thì lần
sau có test tái sử dụng, không phải viết tay selector.

- Action: `chrome_page { "action": "trace_workflow" }` (tool `trace`,
  `action: "workflow_export"`).
- Không tự chạy, không ghi file: JSON nằm trong `data.scenario` và trong text
  (fenced `json`).
- Code thuần: `lib/workflow.js` (`buildWorkflowScenario`, `validateScenario`).

## Quy trình

```jsonc
// 1. ghi workflow bằng tool thật (ví dụ trên fixture login)
chrome_page { "action": "snapshot" }
chrome_act  { "action": "set_value", "selector": "#email", "value": "agent@test.dev" }
chrome_act  { "action": "set_value", "selector": "#password", "value": "..." }
chrome_act  { "action": "click", "selector": "#login", "waitActionable": true }
chrome_page { "action": "assert", "selector": "#status", "assertState": "text", "text": "welcome" }

// 2. export
chrome_page { "action": "trace_workflow", "name": "login-form", "maxSteps": 50 }
```

Kết quả rút gọn:

```json
{
  "name": "login-form",
  "url": "http://127.0.0.1:5194/login",
  "steps": [
    { "tool": "set_value", "args": { "selector": "#email" }, "needsInput": true, "inputKey": "value" },
    { "tool": "set_value", "args": { "selector": "#password" }, "needsInput": true, "inputKey": "value", "sensitive": true },
    { "tool": "click", "args": { "selector": "#login", "waitActionable": true } }
  ]
}
```

`note`, `needsInput`, `inputKey`, `sensitive`, `sourceSeq` là metadata
comment-safe; runner bỏ qua field lạ.

## Chạy scenario

Lưu JSON thành file (ví dụ `bench/scenarios/login.recorded.json`) rồi:

```powershell
# file trực tiếp
node bench/scenario-runner.mjs bench/scenarios/login.recorded.json

# hoặc qua npm script
npm run scenario -- bench/scenarios/login.recorded.json

# chỉ định browser khi có nhiều Chrome
node bench/scenario-runner.mjs --scenario bench/scenarios/login.recorded.json --browser oc1

# chạy toàn bộ scenario
node bench/scenario-runner.mjs --all
```

Runner tự mở tab, chạy từng step, ghi `bench/last-scenario.json`, đóng tab.
Scenario có `url` thì runner mở URL đó trước; không có thì dùng `{{base}}/`.

## needsInput: điền trước khi chạy

Trace **không lưu** `text`/`value`/`fields` (xem `lib/trace.js`), nên export
không thể khôi phục giá trị đã nhập. Step thiếu payload có `needsInput: true`
và `inputKey`; runner sẽ lỗi `E_BAD_ARGS` cho tới khi bạn điền:

```json
{ "tool": "set_value", "args": { "selector": "#email", "value": "agent@test.dev" } }
```

- `sensitive: true` = target là password/CC/token/OTP. **Không** điền secret
  thật vào file được commit; dùng tài khoản fixture hoặc biến môi trường ở CI.
- `fill_form` bị drop cả mảng `fields`: `needsInput` + `inputKey: "fields"`,
  điền `[{ "selector": "#email", "value": "..." }]`.

## Cái gì được map

| Trace entry | Step |
|---|---|
| `navigate` (http/https) | `url` của scenario nếu là bước đầu, còn lại giữ thành step |
| `click`, `hover`, `set_value`, `type`, `select_option`, `checkbox`, `press_key` | step cùng tên, cần `selector` |
| `fill_form` | step `fill_form`, field an toàn được giữ, field redact → `needsInput` |
| `wait_for` | step khi có `selector` hoặc `networkIdle:true` |
| `assert` | step nếu payload còn (visible/hidden/count/attribute/url/network/console) |
| `snapshot`, `find`, `screenshot`, `trace`, ... | bỏ qua (`data.skipped`) |

- `navigate` đầu tiên thành `url`; nếu trace lẫn nhiều trang, các `navigate` sau
  vẫn là step.
- Trace đã `sanitizeUrl` nên query/hash bị mất; thêm lại query param thủ công.
- Entry chỉ có `ref`/`element_index` **không** map được (ref gắn với snapshot
  generation, không ổn định giữa các lần chạy). Chúng nằm trong `data.unmapped`
  kèm gợi ý `role`/`name`; hãy ghi lại bằng `selector`.
- Bước ghi lỗi (`ok:false`) bị bỏ qua để scenario không replay lỗi cũ.

## Assert

- Assert có payload sống được copy nguyên (không bịa giá trị) — **trừ**
  `assertState:"attribute"`: `attrValue` luôn là payload và **không bao giờ**
  được copy, kể cả khi selector/attribute trông vô hại. Trace cũng drop
  `attrValue`; entry thành `unmapped` với `needsInput:["attrValue"]` và
  recommendation còn `attribute` (tên attribute, không phải giá trị).
- Assert `text`/`value` bị trace drop → vào `data.recommendations` với
  `needsInput` và args còn lại; bạn tự thêm text đúng.
- Không có assert nào trong trace → chỉ có recommendation nhắc chạy
  `assert`/`read_text` rồi export lại. Export không tự sinh assert chung chung.

## Giới hạn

- Tối đa **50 step** (`maxSteps`, clamp 1..50) và **60.000 ký tự** JSON; khi
  vượt, các bước **đầu** bị cắt và `data.trimmed`/`warnings` báo số lượng.
- Ring buffer trace là 300 entry, session-only; service worker restart là mất.
- `frame` alias (`f1`) phụ thuộc snapshot của lần chạy; workflow nhiều iframe có
  thể cần chỉnh tay.
- Không hỗ trợ multi-tab/workflow tab group (T52), upload file, download,
  `evaluate`, `cdp_raw`, cookie/network.
- Export chỉ là bản nháp read-only; không có confirm vì không thực thi gì.

## Test

```powershell
node --test test/unit/workflow.test.mjs
node --test test/unit/tools-trace.test.mjs
npm test
node scripts/gate.mjs
```
