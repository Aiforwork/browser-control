# Plan v2.10 — Assert/verify UI

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T38.

## 1. Vấn đề

Agent thường coi `click`/`type` trả OK là thành công, dù UI có thể chưa đổi,
text chưa cập nhật, hoặc element bị disable. Cần một primitive verify read-only,
có retry, trả evidence rõ ràng.

## 2. Research

- Playwright web-first assertions: tự retry đến timeout; fail phải có
  expected/actual.
- Predicate/AgentRuntime: loop `snapshot → action → verification`.
- Browser agent QA: assertion phải dựa trên UI state thật, không dựa vào
  self-report của agent.

## 3. Thiết kế

`chrome_page { action:"assert", ... }`

- `assertState`: visible | hidden | enabled | disabled | text | value | count |
  attribute.
- Target: `selector` hoặc `ref`/`element_index`; `frame` hỗ trợ.
- Poll mỗi `pollMs` (mặc định 100) đến `timeoutMs` (mặc định 2000).
- `hidden` pass khi selector không tồn tại (đúng semantics Playwright).
- `text`: substring mặc định; `exact:true` để exact.
- `count`: `expectedCount`; `attribute`: `attribute` + optional `attrValue`.
- Fail → `E_ASSERTION_FAILED` + details `{state,actual,expected}`.
- Read-only, không click, không retry action.

## 4. Acceptance

- [x] visible/hidden/enabled/disabled/text/value/count/attribute.
- [x] retry đến timeout; fail có actual.
- [x] không click / không đổi state.
- [x] test unit + live.

## 5. Kết quả

- `lib/tools-assert.js`; 41 tool.
- 3 test unit; live assert UI + assert failure.
- **203 test**, gate 12/12.
- Live v2.10: **18/18**; eval 10/10, p50 14ms, p95 570ms.
- Package: `dist/opencode-browser-control-v2.10.0.zip`.
