# Popup Control Center V3 (T50 / T61+)

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai (V3)**.
Liên quan: T46 (policy), T45 (lease), T48 (trace), T51 (WebMCP), T54 (WS/SSE & HAR mock), T55 (baseline persistence), `docs/UI-CONTROL-CENTER-V3.md`.

## 1. Mục tiêu

Control Center V3 biến popup thành giao diện vận hành và quan sát toàn diện (Dual-Mode Workspace) cho extension:

- **Compact Popup (`390px`)**: Can thiệp nhanh ngay trên thanh công cụ trình duyệt.
- **Full-Tab Dashboard (`popup.html?view=dashboard`)**: Không gian đa cột rộng tới `1440px` hiển thị đồng thời mọi panel.
- **Giao diện Sáng / Tối / Hệ thống (`#theme-toggle`)**: Lưu trong `chrome.storage.local` (`opencodeUiTheme`).

Ràng buộc:

- Vanilla JS module, không framework, không build step.
- Không inline `<script>`, không inline `on*=` handler, không `<style>`; CSP của MV3 giữ nguyên.
- Popup rộng `390px` ở chế độ mặc định; tự động mở rộng khi `?view=dashboard`.

## 2. Sáu tab ARIA (`role="tablist"`)

| Tab | Nội dung | Hành động |
|---|---|---|
| **Status** | version, trạng thái bridge (có nhịp xung live), tabs, attached, snapshots, clients, snap generation (`#meta-gen`), ref hints (`#meta-hints`), dialogs (`#meta-dialogs`), last error | Kết nối lại, Release khẩn cấp (`oc:release-all`), lưu tên browser, cấu hình bridge/quyền, self-test |
| **Policy** | allowedOrigins, denied, requireConfirm (giữ nguyên editor T46) | Lưu chính sách (`oc:set-policy`) |
| **Trace** | Trace & Replay Studio: bảng timeline lọc theo từ khoá & trạng thái (`OK`/`ERR`/`retried`), chi tiết bước, Dry-Run Replay, OTel export | Lọc/xem chi tiết entry, Dry-run Replay (`oc:trace-replay-dryrun`), tải OTel JSON (`oc:trace-otel`), tải trace JSON (`oc:trace-dump`), xoá trace (`oc:trace-clear`) |
| **Tools** | Active Tab Quick Inspector (WebMCP / WS-SSE-Mock / A11y Audit) + Danh mục 47 Agent Tools kèm bộ lọc rủi ro | Quét WebMCP, kiểm tra WS/SSE & Mock, chạy Audit (`oc:inspect-active`), tìm kiếm trong 47 tool (`oc:capabilities`) |
| **Baselines** | Thanh dung lượng session storage (`0..8MB`), bộ lọc nhanh, bảng baseline theo tab + tên + kích thước | Chụp baseline nhanh trên tab hiện tại (`oc:baselines` action=capture), xoá tất cả (`oc:baselines` action=clear) |
| **Leases** | Bảng lease đang giữ theo tab, owner, thời gian còn lại (cảnh báo vàng khi `< 15s`) | Thu hồi từng lease (`oc:leases` action=release) hoặc thu hồi toàn bộ (`oc:leases` action=release-all) |

Tab dùng ARIA tabs pattern: `role="tablist"`, mỗi tab `role="tab"` +
`aria-selected` + `aria-controls`, panel `role="tabpanel"` +
`aria-labelledby`. Điều hướng bằng `ArrowLeft` / `ArrowRight` / `Home` / `End`;
roving `tabindex` để chỉ tab đang chọn nằm trong tab order.

## 3. Message contract (popup → service worker)

| Message | Trả về | Ghi chú |
|---|---|---|
| `oc:get-status` | `{ ok, status }` | gồm `clients`, `lastError`, `visualStorage`, `leasesCount`, `snapshots` (`entries`, `generation`, `hints`) |
| `oc:set-policy` | `{ ok, policy }` | không đổi semantics của `lib/policy.js` |
| `oc:trace-dump` | `{ ok, trace, status }` | `all:true`, tối đa 300 entry |
| `oc:trace-clear` | `{ ok, removed, status }` | xoá toàn bộ, có confirm ở UI |
| `oc:trace-replay-dryrun` | `{ ok, plan }` | gọi `trace.plan({ all: true, limit })` |
| `oc:trace-otel` | `{ ok, otel }` | xuất OpenTelemetry GenAI spans (`trace.otel({ all: true, limit })`) |
| `oc:capabilities` | `{ ok, capabilities }` | trả manifest 47 tool từ `buildCapabilities()` |
| `oc:inspect-active` | `{ ok, tabId, url, kind, result }` | kiểm tra không phá huỷ trên tab HTTP(S) đang mở (`webmcp` \| `network` \| `audit`) |
| `oc:release-all` | `{ ok, detached: true }` | tháo toàn bộ `chrome.debugger` session và thu hồi mọi lease |
| `oc:baselines` `{action:"list"}` | `{ ok, baselines, count, storage }` | gọi `visual.listAll()` + `visual.status()` |
| `oc:baselines` `{action:"capture"}` | `{ ok, captured, baselines, count, storage }` | chụp nhanh baseline `"popup-check"` trên tab đang mở |
| `oc:baselines` `{action:"clear"}` | `{ ok, removed, baselines:[], storage }` | gọi `visual.clearAll()` |
| `oc:leases` `{action:"list"}` | `{ ok, leases, count }` | dùng `TabLeases.list()` |
| `oc:leases` `{action:"release", tabId}` | `{ ok, released, owner, administrative:true }` | thu hồi 1 lease bất kỳ |
| `oc:leases` `{action:"release-all"}` | `{ ok, releasedCount, administrative:true }` | thu hồi toàn bộ lease đang hoạt động |

## 4. Pure Helpers (`lib/popup-helpers.js`)

Tất cả hàm định dạng và lọc dữ liệu được tách thuần trong `lib/popup-helpers.js` (không chạm `chrome.*` hay DOM):

- `splitLines`, `formatRemaining`, `formatLease`, `leaseRows`, `baselineRows`, `summarizeBaselines`, `formatLastError`
- V3 bổ sung: `formatTraceRow`, `filterTraceEntries`, `formatQuota`, `filterToolsCatalog`, `formatReplayPlan`.

## 5. Accessibility & CSP

- Không inline script: chỉ `<script src="popup.js" type="module"></script>`.
- Không `onclick=`/`onchange=`; mọi handler gắn bằng `addEventListener`, bảng
  lease và bảng trace dùng event delegation.
- `:focus-visible` cho tab, button, input, select, textarea, panel.
- `@media (prefers-reduced-motion: reduce)` tắt hiệu ứng xung nhịp.
- `aria-live="polite"` cho message của từng panel, `role="alert"` cho last error.
- `caption` + `scope="col"` cho mọi bảng; `.sr-only` cho nhãn không hiển thị.
- `manifest.json` không đổi: vẫn 6 quyền, không `<all_urls>`, không permission mới.
