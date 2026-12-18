# Plan v2.13 — Phase A: Replay, protocol, verify

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai + live verify**.
Liên quan: T41, T42, T43, T44, T45.

## 1. Mục tiêu

Đóng Phase A của roadmap: agent tự chạy workflow có kiểm chứng, biết action nào
nguy hiểm, không giẫm chân agent khác, và có bộ scenario thật để regression.

## 2. T41 — Scenario library

File:

- `bench/scenarios/login.json`
- `bench/scenarios/spa.json`
- `bench/scenarios/iframe.json`
- `bench/scenarios/download.json`

Runner hỗ trợ:

- `--scenario <file>` / positional / `--all`
- thay `{{base}}`, `{{now}}`, `{{nowMinus5000}}`, `{{nowMinus30000}}`
- expect theo path: `equals`, `includes`, `matches`, `gte`, `truthy`, `oneOf`
- fixture: login, SPA fetch, iframe OOPIF (localhost khác origin), download.

Kết quả: **4/4 scenario pass**, gồm 12 step.

## 3. T43 — Capability manifest

- Tool extension thứ 42: `capabilities`; MCP tool `chrome_capabilities`.
- `lib/capabilities.js` mô tả tool + action:
  - `risk`: `read | write | destructive`
  - `readOnly`, `destructive`, `idempotent`, `requiresConfirm`
  - action-level cho `downloads`, `network`, `cookies`, `trace`, `visual_diff`,
    `emulate`.
- MCP annotations ở mức tool: `readOnlyHint`, `destructiveHint`,
  `idempotentHint`, `openWorldHint`.
- Gate contract: 43 tool, 43 mapped action, protocol/README khớp.

## 4. T45 — Tab lease

- `lib/leases.js`: lease theo `clientId + tabId`, TTL 1s–24h.
- Enforcement trong `requireTab`, nên mọi tool (trừ `tabs_list`/`status`) đều
  bị chặn khi tab thuộc client khác.
- `tabs_lease`: `lease | unlease | list`; MCP qua `chrome_tab`.
- `E_TAB_LEASED` kèm `owner`, `remainingMs`.
- `tabs_close` xoá lease; `release` xoá lease của client hiện tại.
- Test unit + integration 2 client + live 2 WebSocket.

## 5. T44 — Assert network/console/url

- `assert` thêm `kind=ui|network|console|url` (mặc định ui).
- Network: `urlPattern` glob, `urlRegex`, `method`, `status`, `requestId`.
- Console: `level` (comma), `text`, `regex`.
- URL: `urlPattern`, `urlRegex`, `url`, đọc `location.href` (hỗ trợ frame).
- Fail `E_ASSERTION_FAILED` với actual/candidates.

## 6. T42 — Trace replay executor

- `trace_replay` dry-run mặc định; `confirm:true` + `dryRun:false` để chạy.
- `confirmDestructive:true` khi có click/type/set_value.
- Allowlist tool; chặn `trace`, `status`, `release`, `tabs_close`, `cdp_raw`,
  `evaluate`, `network`, `downloads`, `cookies`, `upload_file`, `emulate`,
  `handle_dialog`, `screenshot`, `visual_diff`.
- Trace đã redact text/value → replay yêu cầu `inputs:{seq:value}`; thiếu input
  thì dừng trước khi chạy bất kỳ bước nào.
- Kết quả từng bước + `passed/failed/skipped/stopped`; ghi trong trace entry.

## 7. Kết quả đo

| Hạng mục | Kết quả |
|---|---|
| Unit/integration | **227 test pass** |
| Gate | **12/12** |
| Tool | **43** |
| MCP | 4 nhóm + `chrome_capabilities` |
| Live features | **23/23** |
| Scenario | **4/4** (12 step) |
| Lease live | 2 client: owner pass, client khác `E_TAB_LEASED` |
| Replay live | dry 2 bước, execute 2 pass, destructive confirm |
| Eval | 10/10, p50 31ms, p95 1273ms |
| Package | `dist/opencode-browser-control-v2.13.0.zip` |

## 8. Tiếp theo

Phase B (v2.14): T46 policy, T47 redaction, T48 workflow recorder, T49 session
state, T50 popup control center. Xem `docs/ROADMAP-2026.md`.
