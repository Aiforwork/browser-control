# Roadmap 2026 — OpenCode Browser Control

Cập nhật: 2026-10-25. Baseline: **v2.12.0**, 41 tool, 23 subagent, 207 test,
gate 12/12, package ~101KB.

> **Phase A (T41–T45) đã hoàn tất ở v2.13.0**: 43 tool, 226 test, live 23/23,
> scenario 4/4, lease 2-client. Bằng chứng: `docs/PLAN-v2.13.md`.

Mục tiêu: biến extension từ “điều khiển tab” thành **agent-native browser
runtime** có verify, replay, policy, multi-agent safety và observability — vẫn
giữ nguyên tắc: không báo thành công giả, không click mù, không thêm quyền vô ích.

---

## 0. Research đầu vào

| Nguồn | Điều áp dụng |
|---|---|
| Chrome WebMCP (2026, experimental Chrome 145+) | Website có thể expose tool có cấu trúc; extension nên **adapter optional**, không phụ thuộc |
| MCP tool annotations (2026) | `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` để client làm approval workflow |
| Prompt injection browser agent (2026) | Nội dung trang là **untrusted**; containment + origin/action policy + không auto-follow instruction |
| Playwright actionability/assertions | auto-wait, web-first assertion, ambiguity fail |
| BU Bench/WebArena | đo pass@1 + p50/p95 + evidence, không chỉ “chạy được” |
| OTel GenAI | span tool/latency/status; opt-in content; trace local |

---

## 1. Kiến trúc đích

```
Agent / IDE
   │ MCP
   ▼
MCP surface (4 nhóm + capabilities)
   │  annotations + risk + confirm
   ▼
Policy engine (origin, action, secret, lease)
   │
   ▼
Bridge (clientId, token, browserId)
   │
   ▼
Extension core
   ├─ Snapshot/Ref store (per client/tab)
   ├─ Action runtime (actionability/settle/retry/heal)
   ├─ Verify runtime (assert UI/network/console)
   ├─ Replay/Workflow runtime
   ├─ Visual/A11y runtime
   └─ Observability (trace/OTel)
   │
   ▼
Chrome DevTools Protocol
```

Nguyên tắc kiến trúc:

1. **Action → Verification** là một cặp; action quan trọng nên có assert.
2. **Risk metadata** đi cùng action, không chỉ nằm trong prompt.
3. **Policy ở server/extension**, không chỉ ở UI.
4. **Replay là opt-in có confirm**, không tự chạy destructive.
5. **Page content là untrusted**, không đưa nguyên văn vào instruction.
6. **Mọi feature mới** phải có gate + test + live evidence + docs.

---

## 2. Nguyên tắc ưu tiên

1. Không làm sai / không mất dữ liệu.
2. Agent tự phục hồi và tự verify.
3. Ít token, ít round-trip.
4. Nhiều IDE, nhiều browser, nhiều agent không xung đột.
5. Ít quyền Chrome.
6. Có số liệu để cải tiến.

---

## 3. Danh mục chức năng theo phase

### Phase A — v2.13 “Replay, protocol, verify” (P0)

| ID | Chức năng | Vì sao | Agent |
|---|---|---|---|
| T41 | Scenario library SPA/iframe/download | eval app thật | `@live-qa-verifier` |
| T42 | Replay executor dry-run + confirm | trace hiện chỉ plan | `@trace-replay-engineer` |
| T43 | Capability manifest + MCP annotations | client biết action nào nguy hiểm | `@mcp-contract-guardian` |
| T44 | Assert network/console/url | verify cả backend, không chỉ UI | `@verification-engineer` |
| T45 | Tab lease cho multi-agent | tránh 2 agent click cùng tab | `@multi-agent-architect` |

### Phase B — v2.14 “Safety & workflow” (P1)

| ID | Chức năng | Vì sao | Agent |
|---|---|---|---|
| T46 | Origin/action policy + confirm | chặn navigate/download/upload ngoài phạm vi | `@extension-security-auditor` |
| T47 | Sensitive screenshot redaction | password/CC không lọt ảnh | `@verification-engineer` |
| T48 | Workflow recorder → scenario | biến trace thành test tái sử dụng | `@trace-replay-engineer` |
| T49 | Session state export/import | login/session cho workflow | `@cdp-engineer` |
| T50 | Popup control center | policy, lease, trace, baseline | `@agent-ux-engineer` |

### Phase C — v3.0 “Agent-native web” (P1/P2)

| ID | Chức năng | Vì sao | Agent |
|---|---|---|---|
| T51 | WebMCP adapter | website expose tool chuẩn | `@webmcp-specialist` |
| T52 | Multi-tab workflow + tab groups | workflow nhiều tab | `@extension-architect` |
| T53 | Advanced forms | contenteditable/date/drag/multi-file | `@cdp-engineer` |
| T54 | Network WS/SSE + HAR replay | app realtime | `@cdp-engineer` |
| T55 | Visual baseline persistence + mask rects | diff ổn định lâu dài | `@visual-regression-engineer` |
| T56 | A11y audit nâng cao (axe bundle) | audit sâu hơn custom scan | `@accessibility-auditor` |
| T57 | Incremental snapshot/perf | trang lớn, token thấp | `@performance-benchmarker` |

### Phase D — v3.1 “Distribution & scale” (P2)

| ID | Chức năng | Vì sao | Agent |
|---|---|---|---|
| T58 | Chrome Web Store package/privacy | phát hành công khai | `@release-manager` |
| T59 | CI matrix + benchmark regression | Chrome/Cốc Cốc, flaky | `@release-manager` |
| T60 | Docs/skill/agent pack v3 | người dùng tự chạy loop | `@technical-writer` |
| T61 | Migration v2→v3 | không phá client cũ | `@mcp-contract-guardian` |

---

## 4. Đặc tả chi tiết Phase A (làm ngay)

### T41 — Scenario library
- Thêm `bench/scenarios/spa.json`, `iframe.json`, `download.json`.
- `scenario-runner --scenario <file>` chạy subset.
- Mỗi scenario có `name`, `url`, `steps`, assert cuối.
- Acceptance: 3 file chạy pass; không hard-code secret; output `last-scenario.json`.
- Files: `bench/scenarios/`, `bench/scenario-runner.mjs`.
- Không đổi extension.

### T42 — Replay executor
- Trace hiện có `trace_plan` (plan-only).
- Thêm `trace_replay`:
  - `dryRun:true` mặc định → trả plan + risk.
  - `confirm:true` + `maxSteps` → chạy từng bước **không destructive**; destructive phải có `confirmDestructive:true`.
  - Không replay `ref` cũ; resolve lại bằng `healRole/healName`/selector đã lưu; nếu không unique → dừng.
  - Mỗi step ghi trace mới.
- Acceptance: dry-run không đổi trang; destructive thiếu confirm bị chặn; replay 5 bước form pass.
- Risk: replay sai → chỉ cho confirm từng bước.

### T43 — Capability manifest + annotations
- Thêm MCP tool `chrome_capabilities`:
```jsonc
{
  "version":"2.13",
  "actions":[
    {"name":"click","readOnly":false,"destructive":true,"idempotent":false,"requiresConfirm":false},
    {"name":"assert","readOnly":true,"destructive":false,"idempotent":true}
  ]
}
```
- Mọi action có `risk: read|write|destructive`, `requiresConfirm`.
- MCP tool descriptions có annotation tương ứng (ở mức tool; action map chi tiết).
- Acceptance: contract test so khớp 41 action; client đọc được manifest; docs.
- Lưu ý: MCP annotation chỉ theo tool, nên manifest action-level là nguồn chi tiết.

### T44 — Assert network/console/url
Mở rộng `assert`:
```jsonc
chrome_page {
  "action":"assert",
  "kind":"network",           // ui | network | console | url
  "urlPattern":"**/api/checkout",
  "status":200,
  "timeoutMs":5000
}
```
- `kind:ui` giữ API hiện tại.
- `network`: tìm request trong buffer `cdp.getRequests`; assert status/method/urlPattern; optional body includes (cap 50KB).
- `console`: assert có/không console message theo level/text trong window.
- `url`: assert location URL regex.
- Read-only; fail `E_ASSERTION_FAILED`.
- Acceptance: 4 kind; network 200/404; console error; url.
- Files: `lib/tools-assert.js`, `lib/cdp.js`.

### T45 — Tab lease
- Thêm API:
```jsonc
chrome_tab { "action":"lease", "tabId":1, "ttlMs":60000 }
chrome_tab { "action":"unlease", "tabId":1 }
```
- Lease theo `clientId + tabId`; hết TTL tự hết.
- Client khác thao tác tab đang lease → `E_TAB_LEASED` + owner + remaining.
- `release` không xoá lease của client khác.
- Acceptance: 2 client integration; lease hết hạn; tabs_close xoá lease.
- Files: `lib/refs.js` hoặc `lib/leases.js`, `lib/tools.js`, bridge test.

---

## 5. Đặc tả chi tiết Phase B

### T46 — Origin/action policy
- Policy JSON:
```jsonc
{
  "allowedOrigins":["https://app.company.com"],
  "deny":["navigate:*","upload_file:*"],
  "requireConfirm":["downloads","upload_file","click:submit"]
}
```
- Lưu `chrome.storage.local`; popup sửa; bridge không bypass.
- Action vi phạm → `E_POLICY_DENIED` + reason.
- `requireConfirm` trả `E_CONFIRM_REQUIRED`, agent phải gọi lại với `confirm:true` (không tự động).
- Acceptance: deny origin, confirm download, no bypass via `cdp_raw`.
- Risk: policy chỉ ở extension, không chống user root; ghi rõ.

### T47 — Sensitive screenshot redaction
- `screenshot`/visual tự mask `input[type=password]`, `[autocomplete^=cc-]`,
  `[data-sensitive]` nếu `redactSensitive:true` (default true).
- Trả `redactedCount`.
- Trace không lưu base64.
- Acceptance: password pixel bị che; ảnh vẫn đúng vùng; test.

### T48 — Workflow recorder
- `trace` action `workflow_export`:
  - map `click/type/set_value` thành step selector/role/name.
  - bỏ args secret; gắn assert gợi ý từ trace.
- Output scenario JSON chạy được bởi T41 runner.
- Không auto chạy.
- Acceptance: record 5 bước form → export → runner pass.

### T49 — Session state export/import
- `session_export {origins, includeLocalStorage}` → JSON (cookies + localStorage).
- `session_import {data, confirm:true}`; chặn nếu thiếu confirm.
- Không log giá trị; file export do user chủ động.
- Acceptance: export/import login state trên fixture; cookie không lọt trace.
- Risk cao: mặc định tắt; policy.

### T50 — Popup control center
- Tab: Status, Policy, Trace, Baselines, Leases.
- Nút: export trace, clear trace, set policy, revoke lease, clear baselines.
- Hiển thị version, client count, last error.
- Không dùng inline script; CSP.
- Acceptance: UI thao tác được; self-test vẫn pass.

---

## 6. Đặc tả Phase C (tóm tắt)

### T51 — WebMCP adapter
- Detect `navigator.modelContext`/`window.agentTools` (feature-detect, không giả định).
- `webmcp_list`/`webmcp_call`; chỉ gọi tool do page expose; validate schema.
- Nếu không có → `E_UNSUPPORTED` + hint.
- Không thay thế CDP fallback.

### T52 — Multi-tab workflow + tab groups
- Step có `tab` logical name; runner map sang tabId.
- Tab group bằng `chrome.tabs.group` (tabs permission).
- Cleanup tab do workflow tạo.

### T53 — Advanced forms
- contenteditable, date/time input, drag/drop, multiple file, clipboard paste.
- `fill_form` field `kind` + `files`.
- Assert value sau set.

### T54 — Network WS/SSE + HAR replay
- Capture WebSocket frames/SSE events (cap, redact).
- HAR replay qua Fetch mock (không gửi request thật khi replay).
- `network_events` tool.

### T55 — Visual persistence + mask rects
- Baseline lưu `chrome.storage.session` (không đĩa) + export/import.
- `maskRects` hỗ trợ vùng không có selector.
- Popup diff viewer.

### T56 — A11y nâng cao
- Bundle axe-core (MIT) nếu license/size OK; inject qua Runtime.evaluate.
- Không thêm host permission.
- So sánh custom audit vs axe; báo giới hạn.

### T57 — Incremental snapshot/perf
- Cache AX tree, chỉ gửi delta; benchmark 200/1000/5000 node.
- Budget p50 < 120ms với 200 node.

---

## 7. Phase D — Distribution

### T58 — Store readiness
- Privacy policy, data flow, permission justification.
- Optional permissions nếu bỏ được `contentSettings`.
- Store screenshots/icons/version.

### T59 — CI matrix
- Chrome 155 + Cốc Cốc; Windows; live tests selective.
- Benchmark regression thresholds.
- Flaky quarantine.

### T60 — Docs/skill/agent pack v3
- README, SKILL.md, AGENTS.md, roadmap, migration.
- Agent roster 27 (thêm WebMCP/policy/prompt-injection/workflow).

### T61 — Migration v2→v3
- Protocol version negotiation; bridge backward compatibility.
- Deprecation table; no breaking without major.

---

## 8. Ưu tiên/RICE (tóm tắt)

| Feature | Reach | Impact | Confidence | Effort | Ưu tiên |
|---|---|---|---|---|---|
| T45 tab lease | 5 | 5 | 5 | 2 | **P0** |
| T43 annotations | 5 | 4 | 5 | 2 | **P0** |
| T42 replay | 4 | 5 | 3 | 4 | **P0** |
| T44 network assert | 4 | 4 | 4 | 3 | **P0** |
| T46 policy | 5 | 5 | 3 | 4 | P1 |
| T48 workflow recorder | 4 | 4 | 3 | 4 | P1 |
| T51 WebMCP | 3 | 4 | 2 | 4 | P1 |
| T49 session state | 3 | 5 | 2 | 4 | P1 (risk) |
| T56 axe | 3 | 3 | 4 | 3 | P2 |
| T58 store | 5 | 3 | 4 | 4 | P2 |

---

## 9. Test & measurement

- Unit/integration: tất cả feature mới.
- Live: `features.mjs` + `eval` + `scenario`.
- Eval mở rộng lên 15–20 scenario: form, SPA, iframe, stale ref, download,
  visual mask, network assert, console assert, replay dry-run, lease conflict.
- Metrics: pass@1, p50/p95, calls, timeout rate, retry rate, secret leaks = 0,
  destructive actions without confirm = 0.
- Gate bổ sung: annotation coverage, replay guard, policy tests.

---

## 10. Vai trò agent (mở rộng lên 27)

Thêm 4 agent:
- `@webmcp-specialist`
- `@policy-engineer`
- `@prompt-injection-auditor`
- `@workflow-replay-engineer`

Phân công:
- Orchestrator + loop supervisor: chọn task, gate, báo cáo.
- Architect: T42, T45, T52, T57.
- Implementer: T41, T43, T44, T46, T47, T48, T49, T51, T53, T54, T55.
- QA: scenario/eval/live; security: T46/T49/prompt injection.
- Release: T58/T59.

---

## 11. Thứ tự thực thi đề xuất

1. T41 scenario library.
2. T43 capability manifest (unblocks policy/annotations).
3. T45 tab lease.
4. T44 assert network/console/url.
5. T42 replay dry-run (sau T43/T41).
6. T46 policy + T47 redaction.
7. T48 workflow recorder.
8. T49 session state (sau policy).
9. T50 popup control center.
10. T51 WebMCP; T52/T53/T54; T55/T56/T57.
11. T58/T59/T60/T61.

Mỗi task theo loop:
`research → plan/ADR → test fail → code → gate → self-review → live evidence → report`.

---

## 12. Non-goals

- Không giải CAPTCHA / né anti-bot.
- Không lưu credential/CC trong repo.
- Không cloud sync cookie/session.
- Không tự động chạy replay destructive.
- Không thêm `<all_urls>/scripting` nếu không có use case + test.
- Không đảm bảo chống prompt injection tuyệt đối; containment + policy là chính.

---

## 13. Definition of done cho mọi feature

- [ ] API + schema + annotation (nếu có action mới).
- [ ] Test unit + integration/live.
- [ ] Gate 12/12 (hoặc gate mới), docs/README/skill.
- [ ] Live evidence + package.
- [ ] Không lộ secret; destructive phải confirm.
- [ ] Task có notes/evidence; report cập nhật.

---

## 14. Milestones

| Milestone | Nội dung | Điều kiện |
|---|---|---|
| M1 | v2.13 Replay/protocol/verify | T41–T45 done, 210+ test |
| M2 | v2.14 Safety/workflow | T46–T50 done, policy tests |
| M3 | v3.0 Agent-native | T51–T57 done, WebMCP optional |
| M4 | v3.1 Distribution | T58–T61 done, store-ready |

---

*Roadmap này là nguồn ưu tiên; task queue chỉ chứa batch gần nhất. Mọi thay đổi
scope phải cập nhật file này + `agents/tasks.json`.*
