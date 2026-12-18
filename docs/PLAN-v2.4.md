# Plan v2.4 — Self-healing retry có điều kiện

Cập nhật: 2026-10-24. Trạng thái: **đã triển khai, chờ live regression**.
Liên quan: T28 trong `agents/tasks.json`, `docs/PLAN-v2.3.md`.

## 1. Vấn đề

Agent chạy vòng lặp gặp `E_STALE_REF`/`E_TIMEOUT` thường tự đoán và retry mù
quáng. Với `click`/`type`, retry sau khi đã dispatch có thể:

- click hai lần (mua hàng, submit form, xóa dữ liệu);
- gõ lặp văn bản;
- che lỗi thật bằng cách tăng timeout vô hạn.

Đồng thời, nhiều lỗi xảy ra **trước khi dispatch** (resolve selector, focus,
lấy box) hoàn toàn có thể phục hồi bằng cách resolve lại selector + snapshot
mới. Đây là phần self-healing an toàn cần tự động hóa có kiểm soát.

## 2. Research

| Nguồn | Kết luận |
|---|---|
| Playwright retries (2026) | Retry chỉ có ý nghĩa khi biết failure là transient; retry không thay thế root-cause fix. |
| Playwright actionability | Action chờ element stable/visible/enabled trước khi dispatch; timeout là tín hiệu, không phải lý do retry mù. |
| Agent observability (OTel GenAI 2026) | Mỗi retry phải có code, attempt, lý do; nếu không, trace không giải thích được hành vi. |

**Quyết định:** retry chỉ khi (1) caller xác nhận, (2) target là `selector`
(resolve lại được), (3) lỗi xảy ra trước dispatch, (4) mã lỗi nằm trong
allowlist. Tối đa 2 retry.

## 3. Thiết kế

### `lib/retry.js`

```js
withRetry(fn, { retries: 2, shouldRetry, beforeRetry })
```

- Trả result + `retryAttempts`, `retried`, `retryCodes`.
- Khi hết lượt: error có `attempts`, `retryCodes`, `retryExhausted`.
- `beforeRetry` được gọi trước mỗi lần thử lại; lỗi refresh không chặn retry.

### `click` / `type`

- Tách `clickOnce`/`typeOnce` khỏi wrapper retry.
- `state.effectStarted` bật **ngay trước** dispatch đầu tiên:
  - click: trước `dom.clickElement` hoặc `Input.dispatchMouseEvent`;
  - type: trước `setNativeValue` (clear), `Input.insertText`, key đầu tiên,
    hoặc Enter submit.
- `shouldRetry` yêu cầu:
  - `confirmRetry:true`;
  - có `selector`;
  - `!state.effectStarted`;
  - code thuộc `E_STALE_REF`, `E_REF_NOT_FOUND`, `E_TIMEOUT`, `E_CDP_TIMEOUT`.
- `beforeRetry`: chạy `snapshot` ở client probe riêng (`__retry_probe`) để làm
  mới dữ liệu, sau đó xoá probe; snapshot/ref của agent không bị thay.
- Nếu đã dispatch mà lỗi: không retry, thêm hint kiểm tra snapshot.
- Mouse fallback: nếu `mousePressed` đã gửi thì không fallback DOM click lần
  hai; chỉ fallback khi lỗi xảy ra trước `mousePressed`.
- `Input.*` không được tầng CDP tự gửi lại khi detach; quyền retry thuộc
  `withRetry`.

### API

```jsonc
chrome_act {
  "action": "click",
  "selector": "#submit",
  "confirmRetry": true
}

chrome_act {
  "action": "type",
  "selector": "#email",
  "text": "a@b.c",
  "confirmRetry": true
}
```

- `ref` không được retry tự động: ref cũ có thể trỏ sang node khác; agent phải
  snapshot lại.
- Không retry `navigate`, `press_key`, `downloads`, `evaluate`, `cdp_raw`.

## 4. Acceptance

- [x] retry tối đa 2 lần cho `E_STALE_REF`/`E_TIMEOUT` + snapshot lại.
- [x] không retry destructive action nếu thiếu `confirmRetry`.
- [x] không retry nếu effect đã bắt đầu.
- [x] dừng sau 2 retry, trả `attempts=3`, `retryExhausted=true`.
- [x] test retry thành công và retry vượt giới hạn.
- [x] trace nhận `retryAttempts`/`retried`.

## 5. Rủi ro & giảm thiểu

| Rủi ro | Giảm thiểu |
|---|---|
| Click hai lần | `effectStarted` + chỉ retry trước dispatch |
| Ref cũ trỏ nhầm node | bắt buộc `selector`, không retry `ref` |
| Agent bật retry vô tội vạ | `confirmRetry` mặc định false; docs nêu rõ |
| Retry che lỗi thật | trả `retryCodes`; trace ghi nhận; gate test max |
| Snapshot refresh chậm | chỉ chạy khi retry, tối đa 2 lần |

## 6. Kết quả

- `lib/retry.js` + `test/unit/retry.test.mjs` (4 test).
- `click`/`type` retry + 5 test trong `test/unit/tools.test.mjs`.
- Tổng: **185 test**, gate 12/12.
- Live v2.4: **12/12** (gồm `click confirmRetry` và exhaustion metadata), download complete.

## 7. Reviewer fixes (sau review độc lập)

- Chặn double-click: không fallback DOM click nếu `mousePressed` đã gửi.
- `type` có hint "text có thể đã được gõ", không retry.
- `toWireError`/trace mang `attempts`, `retryExhausted`, `retryCodes`.
- Retry probe dùng client riêng, không xoá snapshot/iframe refs của agent.
- Clamp retry tối đa 2; `Input.*` không bị CDP transport tự resend.
- Thêm test double-click, type post-dispatch, snapshot isolation, cdp Input.
