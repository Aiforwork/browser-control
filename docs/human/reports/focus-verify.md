# Báo cáo Kiểm chứng Focus Guard (`focus-verify.md`)

- **Ngày kiểm chứng**: `2026-10-31`
- **Agent**: `focus-live-verifier` (lane `focus-guard`)
- **Căn cứ**: `docs/human/focus/ORCHESTRATION.md`, `docs/human/reports/focus-plan.md`, `docs/human/reports/focus-agent-errors.md`, `bench/focus-eval.json`

---

## 1. Kết quả Static Guard (`scripts/focus-guard.mjs` & `.githooks/pre-commit`)

### 1.1. Lệnh kiểm tra & Kết quả

| Lệnh | Exit Code | Output thực tế | Đánh giá |
|---|---:|---|---|
| `node scripts/focus-guard.mjs --self-test` | `0` | `OK focus-guard self-test` | **PASS** |
| `node scripts/focus-guard.mjs` | `0` | `OK focus-guard: 107 files scanned, 0 violations` | **PASS** |

### 1.2. Phạm vi & Cơ chế Bảo vệ

- **Static Scanner (`scripts/focus-guard.mjs`)**:
  - Quét toàn bộ `lib/**`, `background.js`, `popup.js` (107 file) phát hiện 5 mẫu API có khả năng đánh cắp focus:
    1. `chrome.windows.update(..., { focused: true })`
    2. `chrome.windows.create({ ..., focused: true })`
    3. `Page.bringToFront`
    4. `chrome.tabs.update(..., { active: true })` (bao gồm cả spread ternary `...(_Q?{active:true}:{})`)
    5. `chrome.tabs.highlight(...)`
  - Bắt buộc mọi hàm chứa lệnh nhạy cảm phải có đồng thời chú thích `focus-optin:` và kiểm tra chính sách `preventFocusSteal` / `focusAllowed`.
- **Pre-commit Hook (`.githooks/pre-commit`)**:
  - Chạy `node scripts/focus-guard.mjs --staged` ngay sau `scripts/program-guard.mjs --staged` và chặn commit (exit `1`) nếu có bất kỳ vi phạm nào.

---

## 2. Kết quả Unit Tests (`test/unit/focus-guard.test.mjs`)

- **Lệnh**: `node --test test/unit/focus-guard.test.mjs`
- **Exit Code**: `0`
- **Tổng kết**: `18/18 PASS` (`fail: 0`)

| STT | Tên Unit Test | Kết quả | Thời gian |
|---:|---|---|---:|
| 1 | `focus-guard: detects all 5 unguarded focus-stealing API patterns` | **PASS** | `1.91ms` |
| 2 | `focus-guard: detects tabs.update with spread ternary active:true` | **PASS** | `0.17ms` |
| 3 | `focus-guard: ignores focus API mentions inside comments` | **PASS** | `0.12ms` |
| 4 | `focus-guard: rejects opt-in comment without preventFocusSteal reference` | **PASS** | `0.14ms` |
| 5 | `focus-guard: rejects preventFocusSteal check without focus-optin comment` | **PASS** | `0.17ms` |
| 6 | `focus-guard: allows call when enclosing function has both focus-optin and preventFocusSteal` | **PASS** | `0.13ms` |
| 7 | `focus-guard: scopes single-line functions independently in packed files like lib/tools.js` | **PASS** | `0.41ms` |
| 8 | `focus-guard: built-in --self-test suite passes` | **PASS** | `0.37ms` |
| 9 | `focus-guard: scanRepo() across the real repository reports 0 violations` | **PASS** | `83.12ms` |
| 10 | `focus-guard: SSOT focusAllowed helper enforces preventFocusSteal policy` | **PASS** | `0.25ms` |
| 11 | `focus-guard: runtime tabs_open gates active tab creation behind focusWindow when preventFocusSteal is true` | **PASS** | `259.78ms` |
| 12 | `focus-guard: runtime tabs_activate does not focus OS window unless focusWindow:true when preventFocusSteal is true` | **PASS** | `1.40ms` |
| 13 | `focus-guard Phase 2: detects unguarded Target.activateTarget pattern` | **PASS** | `0.17ms` |
| 14 | `focus-guard Phase 2 & 3: 3-tier focusPolicy (strict / smart / allow) and agentWindowIsolation in config` | **PASS** | `0.27ms` |
| 15 | `focus-guard Phase 2: Central CDP Firewall intercepts Page.bringToFront, Target.activateTarget, and Target.createTarget` | **PASS** | `0.56ms` |
| 16 | `focus-guard Phase 2: ensureTabAwake prevents intra-window tab hijack when user window is currently focused` | **PASS** | `0.27ms` |
| 17 | `focus-guard Phase 2: resize_window sets focused:false and activate_window respects strict focusPolicy` | **PASS** | `0.82ms` |
| 18 | `focus-guard Phase 3: Dedicated Agent Shadow Window (agentWindowIsolation) creates/reuses unfocused agent window` | **PASS** | `260.54ms` |

---

## 3. Kết quả Live Multi-Step Eval (`test/live/focus-guard.mjs` -> `bench/focus-eval.json`)

- **Lệnh**: `node test/live/focus-guard.mjs --reload`
- **Exit Code**: `0`
- **Run ID**: `2026-10-31T10-58-00-685Z` (`2026-10-31T10:58:00.685Z` -> `2026-10-31T10:58:12.953Z`, đã tự động `reload_self` nạp code mới vào Chrome Service Worker)
- **Trình duyệt kết nối**: `oc0d0c50c63d2d` (OpenCode Browser Control `v2.41.0` qua `ws://127.0.0.1:18760`)
- **Tổng hợp trạng thái**: `pass: 8`, `fail: 0`, `blocked: 0`, `na: 1`

### 3.1. Bảng Chi tiết 9 Bước Kiểm chứng

| Bước | Tên bước (`step`) | Trạng thái | `durationMs` | `attempt` | Bằng chứng thực tế quan sát được (`evidence`) |
|---:|---|---|---:|---:|---|
| 1 | `bridge-extension-ready` | **PASS** | `1568` | `1` | Tự động reload extension (`reload_self`), kết nối lại thành công `ws://127.0.0.1:18760`, browser `oc0d0c50c63d2d`, extension `v2.41.0`. |
| 2 | `scratch-window-baseline` | **PASS** | `5097` | `1` | Ghi nhận OS HWND `baselineOsHwnd: 21237392` -> `afterOsHwnd: 21237392` (không đổi) và tab active ban đầu `baselineActiveTabId: 1725245909`; mở 2 tab scratch chạy nền `scratchTabA: 1725246190` và `scratchTabB: 1725246193` (`active: false`). |
| 3 | `tabs-activate-no-focus-window` | **PASS** | `698` | `1` | Gọi `tabs_activate` cho `tabId: 1725246190` không truyền `focusWindow`; tab chuyển sang `tabActive: true` trong cửa sổ của nó, OS HWND giữ nguyên `hwndBefore: 21237392` -> `hwndAfter: 21237392`. |
| 4 | `press-key-background-emulation` | **PASS** | `708` | `1` | Gọi `press_key` (`key: "a"`) lên tab nền `tabId: 1725246193`. Tín hiệu quan sát: `tabRemainedBackground: true`, `keyObserved: { key: "a", trusted: true, hasFocus: true, vis: "visible" }`, `hasFocusEmulated: true`, OS HWND giữ nguyên `21237392 -> 21237392`. |
| 5 | `screenshot-no-bring-to-front` | **PASS** | `760` | `1` | Chụp `screenshot` trên tab nền `tabId: 1725246193` + gọi thử `cdp_raw` `Page.bringToFront`. Tín hiệu quan sát: thu được ảnh hợp lệ (`bytes: 7689`), `cdpFirewallIntercepted: true` (chặn đứng `Page.bringToFront` ở tầng CDP firewall), `tabRemainedBackground: true`, OS HWND giữ nguyên `21237392 -> 21237392`. |
| 6 | `tabs-open-background` | **PASS** | `2127` | `1` | Gọi `tabs_open` (`newTab: true`, không truyền `active: false` hay `focusWindow: true`). Tín hiệu quan sát: dưới chính sách `preventFocusSteal: true` mặc định, tab mới `openedTabId: 1725246196` được mở ở nền (`active: false`), OS HWND giữ nguyên `21237392 -> 21237392`. |
| 7 | `explicit-activate-window` | **PASS** | `1214` | `1` | Gọi công cụ tường minh `activate_window` cho `tabId: 1725246193`. Tín hiệu quan sát: `applied: { focused: true }`, `observed: { focused: true }`, sau đó khôi phục lại `restoredBaselineTabId: 1725245909` và `restoredOsForeground: true`. |
| 8 | `captcha-ensure-tab-awake` | **N/A** | `0` | `1` | `N/A` theo đúng quy tắc minh bạch của `ORCHESTRATION.md`: chỉ kiểm chứng qua unit test (`test/unit/captcha-2captcha.test.mjs` và `test/unit/focus-guard.test.mjs`), tuyệt đối không tính là live `PASS`. |
| 9 | `cleanup-and-report` | **PASS** | `75` | `1` | Đóng toàn bộ 3 tab scratch (`1725246190`, `1725246193`, `1725246196`), `scratchTabsClosed: 3`, ghi file `bench/focus-eval.json`. |

### 3.2. Ghi chú Khắc phục Tín hiệu OS HWND (`E-05`)

- Ở lần chạy đầu tiên (`2026-10-31T09-05-29-192Z`), `baselineOsHwnd` trả về `0` do lỗi cú pháp đóng here-string PowerShell (`"@` đặt chung dòng với `-ErrorAction SilentlyContinue`) và keep-alive socket giữ tiến trình.
- Sau khi sửa `getOsForegroundHwnd()` và `restoreOsForegroundHwnd()` trong `test/live/focus-guard.mjs` (sử dụng `powershell.exe -EncodedCommand`, đặt `"@` trên dòng riêng kèm chuỗi Win32 HWND probe và đóng kết nối server bằng `closeAllConnections()`), lần chạy lại (`2026-10-31T09-18-59-193Z`) hoàn tất trong `8.08s` và ghi nhận đầy đủ cả **tín hiệu OS HWND (`17109432`)** lẫn **tín hiệu cấp trình duyệt (`tabRemainedBackground: true`, `active: false`, `observed: { focused: true }`, `restoredOsForeground: true`)**.

---

## 4. Tổng hợp Lỗi Agent & Khắc phục (`docs/human/reports/focus-agent-errors.md`)

| Mã | Agent | Bước | Lỗi phát sinh | Nguyên nhân gốc | Cách khắc phục & Bằng chứng |
|---|---|---|---|---|---|
| **E-01** | `orchestrator` / `focus-researcher` | Khởi chạy Stage 1 trên Paseo | `You've reached your daily usage limit for Chat... \| code=500` | Hết hạn mức chat ngày của provider Qoder trước khi ghi báo cáo. | Chuyển điều phối sang phiên Antigravity với subagent tuân thủ nghiêm ngặt `program/lanes.json` (`focus-guard`). |
| **E-02** | `focus-auditor` | Quét tĩnh mã nguồn bằng `rg` | `The term 'rg' is not recognized... (Exit code 1)` | Binary `ripgrep` (`rg`) không có trong `PATH` mặc định của PowerShell. | Dùng `Select-String` gốc của PowerShell (nằm trong allowlist của lane `focus-guard`), tìm đủ 29 vị trí liên quan. |
| **E-03** | `focus-guard-tooling` | Quét toàn repo lần đầu bằng `scripts/focus-guard.mjs` | Báo 8 vi phạm thay vì 9, bỏ sót `lib/tools/navigation.js:3`. | Regex ban đầu nuốt trọn biểu thức ngoặc đơn lồng nhau `(_Q?{active:true}:{})` nên không khớp `active:true` bên trong. | Cập nhật bộ khớp đối số trong `scripts/focus-guard.mjs` và thêm unit test hồi quy cho spread ternary `active:true`. |
| **E-04** | `focus-implementer` | Chạy TDD red-phase cho `tabs_open` | Test `tabs_open` mất ~30s (2 lần gọi × 15000ms). | `tabs_open` mặc định `timeoutMs = 15000` và `waitForNavigation` chờ hết timeout khi mock `cdp.send` reject. | Truyền `timeoutMs: 20` trong unit test `tabs_open`, giảm thời gian chạy toàn bộ 12 unit test xuống `~500ms`. |
| **E-05** | `focus-live-verifier` / `focus-guard-tooling` | Chạy `node test/live/focus-guard.mjs` | Lần chạy đầu `hwndBefore`/`hwndAfter` trả về `0`; tiến trình đợi ~243s mới thoát. | `getOsForegroundHwnd()` đặt `-ErrorAction` cùng dòng đóng here-string `"@` của PowerShell; cuối `main()` chưa gọi `closeAllConnections()` / `process.exit()`. | Đã sửa trong `test/live/focus-guard.mjs` bằng `-EncodedCommand`, tách dòng `"@`, bổ sung Win32 HWND fallback và `closeAllConnections()`. Chạy lại đạt `baselineOsHwnd: 17109432`, `restoredOsForeground: true` trong `8.08s`. |
