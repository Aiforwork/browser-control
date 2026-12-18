# Plan v2.9 — Actionability preset + Agent eval harness

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T33, T35.

## 1. Mục tiêu

1. Chuẩn hoá actionability timeout/stable thành preset để agent không tự chọn
   tham số tuỳ tiện.
2. Có harness đo **pass@1, p50/p95, round-trip** trên 10 scenario thay vì chỉ
   “cảm thấy chạy được”.

## 2. Research

- Playwright actionability: visible, stable, receives events, enabled.
- BU Bench/WebArena: đo end-state + latency/token; một run mỗi task, có judge.
- Agent eval thực dụng: scenario cố định, output máy đọc, tách lỗi agent với
  lỗi runner/browser.

## 3. T35 — Policy preset

```jsonc
chrome_act {
  "action": "click",
  "selector": "#submit",
  "waitActionable": true,
  "actionabilityPolicy": "fast"
}
```

| Preset | timeout | stable |
|---|---|---|
| fast | 500ms | 60ms |
| default | 2000ms | 100ms |
| strict | 5000ms | 200ms |

`actionableTimeoutMs` / `actionableStableMs` override preset. Default policy
không đổi hành vi hiện tại.

## 4. T33 — Agent eval harness

`bench/agent-eval.mjs` + `npm run eval`:

- Local HTTP fixture (form, SPA, iframe cross-origin, `/api`, `/download`).
- 10 scenario:
  1. snapshot + click ref + actionability
  2. find role/name
  3. form set_value
  4. SPA wait_for
  5. iframe read_text
  6. self-heal cache
  7. network HAR
  8. visual diff
  9. download
  10. trace OTel
- Output `bench/last-eval.json`: pass@1, calls, p50/p95, rows.
- Không lưu secret; fixture local.

## 5. Kết quả

- 200 test, gate 12/12.
- Live v2.9: 16/16.
- Eval: **10/10**, 30 calls, p50 **11ms**, p95 **718ms**.
- Package: `dist/opencode-browser-control-v2.9.0.zip`.

## 6. Tiếp theo

- T36: scenario library + custom JSON.
- T37: auto-tune fast/default/strict từ eval, chỉ đề xuất khi có evidence.
