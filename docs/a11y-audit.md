# Accessibility audit (T56)

`chrome_page { "action": "audit" }` chạy một bộ rule tất định trên tab hiện tại
(không bundle axe-core) và trả về finding có `rule`, `severity`, `status`,
`selector`, `evidence`, `why`. Đây là bản mở rộng của audit cơ bản trước T56;
tool name, `maxIssues`, `counts`, `score`, `issues` và format text vẫn giữ để
client cũ không phải đổi.

## 1. Kiến trúc: collector + rule thuần

```
Runtime.evaluate (collector, bounded)  ->  lib/a11y.js (rules, thuần)  ->  text/data
```

- **Collector** (`collectExpression(maxNodes)`) chỉ gửi *hình dạng* của trang:
  tag, role attr, `tabIndex`, `label`/`aria-label`/`aria-labelledby` (độ dài),
  `title`/`alt` (độ dài), heading level, `id`, ARIA reference, và màu
  chữ/nền/font khi có text trực tiếp. Nó **không** gửi text content, form value,
  cookie, URL của iframe hay HTML. Pass 2 ghi thêm phần tử chỉ có text trực
  tiếp (để rule contrast có dữ liệu) trong phần budget còn lại.
- **Rules** (`runRules(inventory)`) chạy trong extension. Vì không chạm DOM,
  mỗi rule test được bằng fixture thuần (`test/unit/a11y.test.mjs`), không cần
  trình duyệt.
- `evaluateAudit(value)` biến kết quả `Runtime.evaluate` thành audit; value
  rỗng/lạ tạo finding `inventory` (error), **không** trả “sạch”.

## 2. Rule

`status = fail` là lỗi đã xác định. `status = unknown` là không kết luận được —
được đếm riêng trong `counts.unknown`, không bị tính là pass và không trừ điểm.

| Rule | Severity | Kiểm tra | Evidence |
|---|---|---|---|
| `html-lang` | error | `<html lang>` có giá trị | `lang=missing` |
| `title` | error | `document.title` không rỗng | `document.title=empty` |
| `img-alt` | error | `img` có attribute `alt` (alt rỗng = decorative) | `tag=img; alt=missing` |
| `label` | error | form control có name từ `aria-labelledby` → `aria-label` → `<label>` → `title` → `value`/`alt` | độ dài từng nguồn |
| `name` | error | phần tử interactive có name từ `aria-labelledby` → `aria-label` → text → alt ảnh con → `title` | độ dài từng nguồn |
| `role` | error | phần tử có inline handler nhưng không có role/implicit role | `tag`, `role=none`, `inline-handler=yes` |
| `focusable` | error | phần tử interactive không native và `tabindex < 0` (không tới được bằng keyboard) | `tag`, `role`, `tabindex` |
| `focus-visible` | warning / unknown | inline style bỏ `outline` mà không thay `box-shadow` (fail); widget custom không xác minh được `:focus` (unknown) | `outline`, `box-shadow`, nguồn |
| `heading-order` | warning | level tăng > 1 (vd h2 → h4), tính theo document order | level trước/sau, số level bị nhảy |
| `heading-empty` | warning | heading không có text | `heading`, `textLen=0` |
| `h1` | warning | trang không có `h1` (heuristic, không phải WCAG fail cứng) | `h1=0` |
| `iframe-title` | warning | `iframe` không có `title` | `titleLen=0` |
| `contrast` | warning / unknown | tỉ lệ tương phản chữ/nền; 4.5:1, 3:1 nếu ≥24px hoặc ≥18.66px bold | `ratio`, `size`, `weight`, màu |
| `duplicate-id` | warning | cùng `id` xuất hiện > 1 lần | `id`, `count` |
| `aria-ref` | error | `aria-labelledby/describedby/controls/owns/activedescendant` trỏ tới id không tồn tại hoặc rỗng | attr + danh sách id thiếu/rỗng |
| `tabindex` | warning | `tabindex > 0` phá thứ tự focus | `tabindex` |
| `inventory` | error | không thu được inventory (collector lỗi/value lạ) | thông điệp lỗi, `sel=html` |

Mọi finding đều có `selector` do collector tạo (ổn định theo document order;
`#id` khi có). Finding không có selector bị **loại và đếm** (`data.dropped`),
không bao giờ xuất hiện trong output.

## 3. Sử dụng

```jsonc
chrome_page { "action": "audit" }

// chỉ chạy một nhóm rule, giới hạn output
chrome_page { "action": "audit", "rules": ["label", "name", "contrast"], "maxIssues": 20 }

// trang lớn: giảm số node quét
chrome_page { "action": "audit", "maxNodes": 150, "maxFindings": 50 }
```

Tham số:

| Arg | Default | Max | Ý nghĩa |
|---|---|---|---|
| `maxNodes` | 400 | 2000 | số element được ghi vào inventory (không phải số element quét) |
| `maxFindings` | 200 | 1000 | số finding tối đa sau khi chạy rule |
| `maxIssues` | 40 | 200 | số finding hiển thị trong text/`issues` |
| `rules` | all | — | danh sách rule id; id lạ → `E_BAD_ARGS` |

`rules` nhận array hoặc chuỗi phân cách bởi dấu phẩy. `maxNodes`/`maxFindings`
ảnh hưởng `data.coverage` và `data.truncated`.

## 4. Response

```jsonc
{
  "text": "Accessibility audit: 1 errors, 1 warnings, 1 unknown (score 94/100).\n  [error] label #email ... | why: WCAG 4.1.2 ... | evidence: ...",
  "data": {
    "tabId": 1,
    "mode": "inventory",          // inventory | error
    "score": 94,                  // 100 - 5*errors - warnings (giữ như trước T56)
    "url": "https://...",
    "title": "...",
    "counts": { "errors": 1, "warnings": 1, "unknown": 1, "total": 3 },
    "issues": [ /* finding đã cắt theo maxIssues; giữ tên cũ */ ],
    "findings": [ /* cùng mảng */ ],
    "totalFindings": 3,
    "shown": 1,
    "truncated": true,
    "dropped": 0,
    "coverage": {
      "nodesScanned": 812, "nodesRecorded": 400, "nodesTruncated": true,
      "skippedHidden": 3, "skippedDisabled": 1, "idsTruncated": false, "textTruncated": true
    },
    "limits": { "maxNodes": 400, "maxFindings": 200, "maxIssues": 40 },
    "rules": null
  }
}
```

`issues[].type` vẫn tồn tại (alias của `rule`) để client cũ lọc theo `type`
không bị vỡ. `severity` mới có thể là `info` cho finding `unknown`. Payload
`{counts, issues}` của audit trước T56 vẫn được chuẩn hoá (`mode: "legacy"`),
nên stub/test cũ không gãy.

## 5. Bounded và read-only

- Chỉ một CDP call: `Runtime.evaluate`. Không `DOM.*`, `Overlay.*`, `Input.*`,
  không focus, không click, không đổi style → audit không làm thay đổi trang.
- Collector dừng khi đủ `maxNodes`; `ids` dừng ở 400; mỗi ARIA attribute chỉ
  đọc 20 token đầu; selector tối đa 180 ký tự; evidence tối đa 200 ký tự.
  Text pass dùng phần budget còn lại; hết budget → `coverage.textTruncated`
  (không phải pass ngầm).
- Khi vượt `maxFindings`, errors được giữ trước warnings rồi tới `unknown`
  (sort ổn định theo severity); phần bị cắt nằm trong `data.dropped`.
- Không dump HTML, không gửi text hiển thị, không đọc `value`, `innerHTML`,
  `outerHTML`. Test `test/unit/a11y.test.mjs` kiểm tra điều này.
- Phần tử `display:none` / `visibility:hidden` / `aria-hidden=true` bị bỏ qua
  và **đếm** trong `coverage.skippedHidden` (“không tính là pass”).
  Control `disabled` vẫn được kiểm tra name nhưng bỏ qua rule focus, đếm trong
  `skippedDisabled`.

## 6. Giới hạn đã biết

- Không bundle axe-core. Lý do: bundle MIT nhưng ~400KB minified + rule set
  lớn, làm tăng size extension và tạo version drift; license/size chưa có ADR.
  Rule ở đây là subset tất định, không tương đương axe.
- Không kiểm tra: state ARIA (`aria-checked`, `aria-expanded`), table/grid
  semantics đầy đủ, landmark uniqueness, autocomplete token, target size,
  animation, reflow, text spacing.
- Contrast chỉ tính khi nền là màu đặc lấy được từ phần tử/ancestor. Nền
  gradient/ảnh/`background-blend` → `unknown`. Text có alpha, màu lạ → `unknown`.
- `focus-visible` là best-effort: audit không focus thật (read-only), nên chỉ
  kết luận khi inline style bỏ outline; trường hợp còn lại là `unknown`.
- Chỉ audit document của frame đang thao tác (`args.frame`); ruột cross-origin
  iframe không đọc được — chỉ kiểm tra `iframe title` của frame cha.
- Không đi vào shadow DOM; open shadow root chưa được thu thập.
- Accessible name dựa trên `aria-labelledby`/`aria-label`/`label`/text/alt/title;
  không tính `aria-describedby` là name, không tính placeholder (đúng spec).
- Selector fallback dùng `tag:nth-of-type`, có thể trùng khi `id` bị lặp — đó
  chính là trường hợp rule `duplicate-id` báo.
- `role` không validate danh sách role hợp lệ của ARIA; chỉ bắt trường hợp
  thiếu role ở phần tử có handler.
- Inventory được giới hạn theo số element ghi lại; trang rất lớn có thể bỏ sót
  finding (xem `coverage.nodesTruncated` / `coverage.textTruncated`).

## 7. Test và gate

- `test/unit/a11y.test.mjs`: fixture sạch (0 finding), fixture lỗi đủ rule,
  hidden/disabled không silent-pass, ARIA ref hỏng, contrast `unknown`,
  bounds/dropped, rule filter, không lộ HTML/text/value, collector bound,
  integration qua `FakeCdp` (chỉ `Runtime.evaluate`), response tương thích.
- `npm test`: 340 test. `node scripts/gate.mjs`: 12/12.
- Gate `size-budget`: tổng `lib/` tăng cho subsystem này, ngưỡng aggregate
  nâng 340KB → 350KB trong `scripts/gate.mjs`; giới hạn 64KB/file **không đổi**.
  Không thêm permission, không thêm host permission.

## 8. Vì sao không dùng axe (ADR ngắn)

| | Custom (T56) | axe-core bundle |
|---|---|---|
| License | repo | MIT (phải kèm notice) |
| Size | ~24KB source, không dependency | ~400KB+ minified |
| Chạy | rule trong extension, test thuần | inject bundle qua `Runtime.evaluate` |
| Kết quả | deterministic, bounded, selector + evidence | nhiều rule hơn, phụ thuộc version |
| Rủi ro | bỏ sót rule ngoài subset | CSP/size/version drift |

Nếu sau này cần axe: tạo ADR riêng (license notice, kích thước bundle, cách
pin version, cách map rule id) trước khi thêm dependency.
