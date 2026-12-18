# Sensitive screenshot redaction (T47)

Mục tiêu: ảnh chụp không vô tình chứa password hoặc số thẻ, kể cả khi agent
không biết trang đang có form thanh toán.

## Hành vi

`chrome_page {action:"screenshot"}` (và các đường gọi nội bộ từ `visual_*`)
ẩn các element khớp selector nhạy cảm **trước** `Page.captureScreenshot`:

| Selector mặc định | Che gì |
|---|---|
| `input[type="password"]` | ô mật khẩu |
| `[autocomplete^="cc-" i]` | số thẻ, ngày hết hạn, CVV (autocomplete `cc-*`) |
| `[data-sensitive]` | vùng trang tự đánh dấu |

- `redactSensitive` mặc định `true`. Chỉ `false` mới tắt; mọi giá trị khác
  (kể cả chuỗi `"false"`) vẫn bật.
- `sensitiveSelectors: string[]` gộp thêm selector của caller. Danh sách được
  trim, bỏ rỗng, dedupe và giới hạn **20 selector** tổng cộng (kể cả mặc định).
- Ẩn bằng `visibility:hidden !important` + `data-oc-mask-visibility` nên layout
  và kích thước ảnh không đổi; priority và giá trị inline cũ được khôi phục.
- Sau khi ẩn, tool đọc `getComputedStyle(el).visibility` cho **từng** element.
  Chỉ element thực sự `hidden` mới được đếm vào `redactedCount`; nếu còn element
  nhìn thấy được (rule `!important` của trang, shadow DOM, …) tool **fail closed**
  và không chụp.
- Mỗi lần mask có token riêng (`data-oc-mask-tokens`), nên visual mask
  (`maskSelectors`) và sensitive mask chồng nhau vẫn restore đúng thứ tự.

## Kết quả

```jsonc
{
  "text": "Anh chup tab 1 (...)\n[redacted] Da an 2 phan tu nhay cam ...",
  "data": {
    "base64": "...",
    "bytes": 123456,
    "redacted": true,
    "redactedCount": 2
  }
}
```

`redactedCount` là số **element duy nhất đã được xác minh là `visibility:hidden`**;
selector chồng nhau không bị đếm hai lần. `redacted` là `redactedCount > 0` và
không bao giờ `true` khi còn element nhìn thấy được.

## Fail closed

Nếu `Runtime.evaluate` của mask lỗi (tab đóng, trang chặn, selector không hợp
lệ) **hoặc** verification thấy element vẫn hiển thị, tool ném `E_INTERNAL` với
hint và **không chụp, không trả ảnh**. Restore vẫn được gọi trong `finally` để
dọn phần đã ẩn dở. `visual_diff` dùng cùng mask nên cũng fail closed.

Đây là lựa chọn có chủ ý: thà mất một ảnh còn hơn trả ảnh có thể chứa dữ liệu
nhạy cảm. `redactSensitive:false` là một quyết định **có thể bị policy chặn**:
action `screenshot:unredacted` được thêm cho `screenshot`, `visual_diff` và
`cdp_raw Page.captureScreenshot`, nên operator có thể `denied` hoặc
`requireConfirm` nó mà không tắt toàn bộ screenshot.

## Trace

Trace không lưu base64 (`SAFE_RESULT_KEYS` chỉ giữ `format`, `bytes`,
`redacted`, `redactedCount`, ...). Regression test:
`test/unit/trace.test.mjs` — "screenshot trace keeps redaction counts but never
base64".

## Giới hạn

- Chỉ che element khớp selector. Ảnh canvas, ảnh chụp webcam, iframe
  cross-origin hoặc text đã render thành pixel không tự động bị che; dùng
  `sensitiveSelectors` cho vùng bao ngoài nếu cần.
- Không thay đổi permission hay `host_permissions`; không thêm `<all_urls>`.
- Mask chỉ tồn tại trong lúc chụp; không sửa DOM lâu dài.
