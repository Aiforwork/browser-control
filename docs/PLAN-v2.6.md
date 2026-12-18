# Plan v2.6 — Actionability wait

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T31.

## 1. Vấn đề

`click`/`type` có thể chạy khi element còn disabled, bị ẩn, hoặc đang chuyển
động. Agent thấy “thành công” nhưng UI chưa sẵn sàng, dẫn đến retry mù hoặc
click sai thời điểm.

## 2. Research

- Playwright actionability: visible, stable, enabled, receives events.
- Không dùng sleep thay cho trạng thái: poll trạng thái thật, chỉ sleep giữa
  các lần đo.
- Retry sau dispatch là nguy hiểm; actionability phải chạy **trước** dispatch và
  không tự retry khi timeout.

## 3. Thiết kế

### `lib/dom.js: waitActionable`

- Poll `getBoundingClientRect` + `getComputedStyle`.
- Điều kiện:
  - `visible`: width/height > 0, display != none, visibility != hidden,
    opacity > 0, pointer-events != none;
  - `enabled`: không `disabled`, không `aria-disabled=true`;
  - `stable`: box giống lần đo trước (sai số ≤1px).
- Timeout mặc định 2000ms, gap 100ms; timeout → `E_NOT_INTERACTIVE` +
  details visible/disabled/rect.

### API

```jsonc
chrome_act {
  "action": "click",
  "selector": "#submit",
  "waitActionable": true,
  "actionableTimeoutMs": 2000,
  "actionableStableMs": 100
}
```

- Mặc định **tắt** để không phá hành vi cũ (hidden tab/DOM fallback).
- Kết quả có `actionable.waitedMs`, `actionable.stable`.
- Không retry sau dispatch; không thay đổi `confirmRetry`.

## 4. Acceptance

- [x] visible + enabled + stable trước click/type.
- [x] timeout `E_NOT_INTERACTIVE` + hint.
- [x] không retry sau dispatch.
- [x] test disabled/hidden/animation-like box.

## 5. Kết quả

- 2 test actionability trong `test/unit/tools.test.mjs`.
- **189 test**, gate 12/12.
- Live v2.6: **14/14**, `waitedMs=53`, `stable=true`.
- Package: `dist/opencode-browser-control-v2.6.0.zip`.
