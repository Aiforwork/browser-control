# Advanced forms (T53)

Hợp đồng cho `contenteditable`, `date/time/month/week`, nhiều file, drag/drop và
paste. **Không thêm quyền, không thêm tool**: mọi thứ đi qua `set_value`, `type`,
`click`, `upload_file`, `fill_form` (47 tool giữ nguyên).

Nguyên tắc: không báo thành công giả. Mỗi đường đều đọc lại trạng thái trang
(text/value/`FileList`) và ném `ToolError` kèm `details.field` khi không đạt.

## 1. Bề mặt API

| Gọi | Tham số mới | Dùng cho |
|---|---|---|
| `set_value` | `kind?` | input/textarea/contenteditable/date/time/select/checkbox |
| `type` | `paste?`, `slowly?` (đã có) | gõ hoặc paste vào field đang focus |
| `click` | `dragTo?`, `dropSelector?` | kéo nguồn (`ref`/`selector`) thả vào đích |
| `upload_file` | `files: string[]` (đã có) | 1 hoặc nhiều file (cần `multiple` nếu >1) |
| `fill_form` | `fields[].kind?`, `fields[].files?` | điền nhiều field, mỗi field verify riêng |

Ví dụ:

```jsonc
// contenteditable
{ "action": "set_value", "ref": "e3101", "value": "Noi dung moi" }

// date (ISO)
{ "action": "set_value", "ref": "e3102", "value": "2026-10-25" }

// nhiều file
{ "action": "upload_file", "ref": "e3103", "files": ["C:/tmp/a.pdf", "C:/tmp/b.png"] }

// drag/drop: ref hoặc CSS selector, không toạ độ
{ "action": "click", "ref": "e3104", "dragTo": "e3105" }
{ "action": "click", "selector": "#card", "dropSelector": "#column" }

// paste bounded (không clipboard permission)
{ "action": "type", "ref": "e3106", "text": "dan vao day", "paste": true }

// fill_form: kind chỉ để xác nhận, sai kind -> E_BAD_ARGS
{
  "action": "fill_form",
  "fields": [
    { "ref": "e3201", "value": "Nguyen" },
    { "ref": "e3202", "value": "2026-10-25", "kind": "temporal" },
    { "ref": "e3203", "value": "ghi chu", "kind": "contenteditable" },
    { "ref": "e3204", "value": "ignored", "kind": "file", "files": ["C:/tmp/a.pdf"] }
  ]
}
```

## 2. Contenteditable

Thứ tự cố định trong `lib/forms.js#setEditableText`:

1. `DOM.focus` (focus thật, không chỉ set selection).
2. Select-all bằng `Range.selectNodeContents` + `Selection.addRange`.
3. `Input.insertText` (hoặc từng phím khi `slowly:true`) — đây là input thật nên
   Chrome tự phát `beforeinput` + `input` (thay thế vùng chọn).
4. Dispatch `change` rồi `el.blur()` (blur thật, có `blur`/`focusout`).
5. Đọc `innerText`/`textContent`, chuẩn hoá `\u00a0`/CRLF, so với text mong đợi.
   Lệch -> `E_NOT_INTERACTIVE` + `{field, expected, applied}`.

Hệ quả: `set_value`/`type` trên contenteditable **thay toàn bộ** nội dung
(ngữ nghĩa "set"), không append. Kết quả trả `data.via = "contenteditable"` và
`data.events = {beforeinput:"native", input:"native", change:true, blur:true}`.

## 3. Date / time / month / week

- Kiểm tra định dạng trước khi chạm trang (bảng dưới). Sai -> `E_BAD_ARGS` ngay,
  không gửi lệnh CDP nào.
- Set qua native setter `HTMLInputElement.prototype.value`, rồi dispatch
  `input` + `change`.
- Đọc lại `el.value` + `el.validity.badInput`. Browser **tự xoá value** khi chuỗi
  không hợp lệ, nên `applied === ""` với giá trị khác rỗng bị coi là thất bại:
  `E_BAD_ARGS` + `{field, expected, applied, format}`.
- Nếu browser chuẩn hoá (ví dụ khác cách viết nhưng cùng nghĩa) thì trả
  `mismatch:true` thay vì im lặng.

| type | Định dạng | Ví dụ |
|---|---|---|
| `date` | `YYYY-MM-DD` | `2026-10-25` |
| `month` | `YYYY-MM` | `2026-10` |
| `week` | `YYYY-Www` (ISO week) | `2026-W43` |
| `time` | `HH:MM` hoặc `HH:MM:SS[.mmm]` | `09:30` |
| `datetime-local` | `YYYY-MM-DDTHH:MM[:SS[.mmm]]` | `2026-10-25T09:30` |

`min`/`max`/`step` của trang vẫn do browser quyết định; extension không nới.

## 4. Nhiều file

- Vẫn dùng debugger path `DOM.setFileInputFiles` (không mở file dialog, không
  thêm quyền).
- Sau khi set, đọc `el.files` và so `FileList.length` với số file yêu cầu.
  Lệch -> `E_INTERNAL` + `{field, expected, applied, names, files}`.
- `files.length > 1` trên input không có `multiple` -> `E_BAD_ARGS` **trước khi**
  gọi CDP.
- Target không phải `<input type=file>` -> `E_NOT_INTERACTIVE` + `field`.

## 5. Drag/drop bounded

```jsonc
{ "action": "click", "ref": "e100", "dragTo": "e200" }        // ref
{ "action": "click", "selector": "#card", "dropSelector": "#col" } // CSS
```

- `dragTo` nhận ref (`e123`) hoặc CSS selector; `dropSelector` luôn là CSS.
  Chỉ một đích; truyền cả `x`/`y` -> `E_BAD_ARGS` (không đoán toạ độ).
- Primitive `lib/dom.js#dragDropBetween`: resolve **cả hai** node, truyền node
  đích làm argument của `Runtime.callFunctionOn`, tạo `DataTransfer`, dispatch
  `dragstart -> dragenter -> dragover -> drop -> dragend` trên page.
- Nếu `dragover`/`drop` không `preventDefault` (page dùng pointer-based DnD)
  -> `E_UNSUPPORTED` + `{source, target, stage:"dragover", events}`.
- Không cross-iframe: resolve đích ở session khác -> `E_UNSUPPORTED` +
  `stage:"resolve"`.
- Không khẳng định "trang đã đổi"; chỉ khẳng định chuỗi event đã tới và dragover
  được chấp nhận. Agent phải `assert`/`read_text` để xác nhận kết quả.

## 6. Paste bounded

```jsonc
{ "action": "type", "ref": "e300", "text": "noi dung", "paste": true, "clear": true }
```

- Bắt buộc có `ref`/`selector` (không đoán `document.activeElement`).
- Focus target, (tuỳ chọn `clear`) xoá nội dung, đưa caret về cuối.
- Tạo `DataTransfer('text/plain')` + dispatch `ClipboardEvent('paste')`.
- Nếu page **không** `preventDefault`: chèn text bằng `Input.insertText` (input
  thật, có `beforeinput`/`input`). Nếu page đã xử lý: không chèn lần hai.
- Đọc lại value/text; text không xuất hiện -> `E_NOT_INTERACTIVE` +
  `{field, expected, applied, preventedByPage}`.
- Không đọc clipboard của người dùng, không cần `clipboardRead`/`clipboardWrite`.

## 7. `fill_form`

- Mỗi field tự phân loại: file/checkbox/select/temporal/contenteditable/native.
- Kết quả từng field: `{ok, path, applied, expected, mismatch}` hoặc
  `{ok:false, code, error}`. Tổng hợp có `okCount`, `failed`, `allOk`; text hiển
  thị `THAT BAI n/m` và từng dòng `LOI ... [E_CODE]`. Không có "thành công một
  phần" bị che.
- `kind` (tuỳ chọn) xác nhận loại field; lệch -> field đó `E_BAD_ARGS`.
- Field file phải có `files: []`; `value` bị bỏ qua.

## 8. Mã lỗi

| Code | Khi nào | `details` |
|---|---|---|
| `E_BAD_ARGS` | sai định dạng date/time, thiếu `files`, >1 file cho input 1-file, sai `kind`, drag có toạ độ | `field`, `expected`, `format`/`count`/`kind` |
| `E_NOT_INTERACTIVE` | không phải ô nhập, disabled/readOnly, text contenteditable không khớp, paste không vào | `field`, `expected`, `applied`, `tag`/`type` |
| `E_UNSUPPORTED` | drag/drop cross-iframe hoặc page không nhận drop, ClipboardEvent không tạo được | `source`, `target`, `stage` |
| `E_INTERNAL` | `FileList` ít hơn số file yêu cầu | `field`, `expected`, `applied`, `names` |
| `E_STALE_REF` | ref cũ/không resolve được | `ref` / `source`, `target` |

## 9. Giới hạn đã biết

- **MCP schema chưa mở** `dragTo`/`dropSelector`/`paste`: `chrome_act` (MCP
  `src/index.js`) chưa khai báo các tham số này nên hiện chúng chỉ gọi được ở
  tầng extension (test/unit + script nội bộ). Việc thêm vào zod schema là thay
  đổi MCP riêng, không thuộc T53; khi đó không tăng số tool.
- Drag/drop chỉ hỗ trợ HTML5 `DragEvent` cùng document; thư viện pointer-based
  (dnd-kit, SortableJS ở chế độ pointer) trả `E_UNSUPPORTED`.
- Paste cần target rõ ràng; không hỗ trợ paste ảnh/file vào `contenteditable`.
- `contenteditable` là "set", không phải "append".
- Date/time vẫn phụ thuộc validate của browser (min/max/step của trang).

## 10. Bằng chứng

- Unit: `test/unit/forms.test.mjs` (26 test) — mỗi đường có ca dương + ca lỗi,
  assert cả `functionDeclaration` gửi xuống page (native setter, select-all,
  DragEvent/DataTransfer, ClipboardEvent, FileList) chứ không chỉ kết quả cuối.
- Live: `test/live/forms.mjs` (fixture `127.0.0.1:5193`). Build đang load là
  v2.15 nên chỉ `PASS` cho đường đã có (text/date/multi-file/fill_form); các
  đường mới được ghi `PARTIAL` kèm bằng chứng thiếu (`input/change/blur`,
  `via=dom`, `via=insertText`, date rỗng không lỗi).
- Gate: `npm test`, `node scripts/gate.mjs` (size-budget, contract 47 tool).
