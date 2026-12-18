# Plan v2.11 — Scenario JSON + policy auto-tune

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T36, T37.

## 1. Mục tiêu

- Biến eval từ code cứng thành **scenario JSON** để thêm test app thật.
- So sánh actionability policy `fast/default/strict` bằng dữ liệu, không đổi
  default cảm tính.

## 2. T36 — Scenario runner

`bench/scenario-runner.mjs`:

```json
{
  "name": "login-form",
  "url": "http://127.0.0.1:5194/",
  "steps": [
    {"tool":"set_value","args":{"selector":"#email","value":"agent@test.dev"}},
    {"tool":"set_value","args":{"selector":"#password","value":"secret"}},
    {"tool":"click","args":{"selector":"#login","waitActionable":true}},
    {"tool":"assert","args":{"selector":"#status","assertState":"text","text":"welcome"}}
  ]
}
```

- Fixture local (form/status) để chạy độc lập.
- Hỗ trợ `--browser`; output `bench/last-scenario.json`.
- Fail step → dừng, exit 1.

## 3. T37 — Policy auto-tune

`bench/eval-policies.mjs` chạy cùng 10 scenario với `EVAL_POLICY=fast/default/strict`:

- so sánh pass@1, p50/p95, timeoutRate, calls.
- output `bench/policy-eval.json`.
- chỉ **recommendation**, không tự đổi default.

## 4. Kết quả

- Scenario login-form: **4/4**.
- 3 policy: đều **10/10**; p95: default **472ms**, strict 972ms, fast 2908ms
  (nhiễu network/visual lần chạy).
- Recommendation: **default**.
- 203 test, gate 12/12 (không đổi extension runtime).

## 5. Tiếp theo

- T39: post-action settle DOM/network.
- T40: visual diff mask vùng động.
