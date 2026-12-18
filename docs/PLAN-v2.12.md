# Plan v2.12 — Settle + visual mask

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T39, T40.

## 1. Research

- Networkidle một mình dễ treo; nên kết hợp DOM ổn định + khoảng không request.
- Visual regression: mask **cùng một vùng** ở baseline và compare; mask phần tử
  động nhỏ nhất, giữ layout.

## 2. T39 — Settle sau action

```jsonc
chrome_act { "action":"click", "selector":"#submit", "settle":true,
             "settleTimeoutMs":3000, "settleQuietMs":250 }
```

- Poll DOM signature (`readyState|url|elementCount|textLength`) + `inflightCount`.
- Stable khi signature không đổi trong `quietMs` và inflight=0.
- Timeout → `E_TIMEOUT`, `details.afterEffect=true`, hint “action có thể đã xảy ra”.
- Opt-in; không đổi default.

## 3. T40 — Visual mask

```jsonc
chrome_page { "action":"visual_capture", "name":"dashboard",
              "maskSelectors":["#clock", ".live-chat"] }
```

- Ẩn element bằng `visibility:hidden` (giữ layout) trước khi chụp.
- Baseline lưu `maskSelectors`; compare dùng lại; mask khác → `E_BAD_ARGS`.
- Restore inline visibility trong `finally`.
- Không hỗ trợ mask rect tự do (selector là đủ cho dynamic content).

## 4. Kết quả

- `lib/settle.js`, `lib/mask.js`; 207 test.
- Live: settle `waitedMs=189`; mask clock `changed=0`; 20/20.
- Eval 10/10, p50 16ms, p95 672ms.
- Package: `dist/opencode-browser-control-v2.12.0.zip`.

## 5. Tiếp theo

- T41: scenario library SPA/iframe/download.
- T42: replay executor dry-run có confirm.
