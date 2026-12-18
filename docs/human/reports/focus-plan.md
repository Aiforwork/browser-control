# Kế hoạch Triển khai Focus Guard (`focus-plan.md`)

- **Ngày**: `2026-10-31`
- **Agent**: `focus-implementer` (lane `focus-guard`)
- **Căn cứ**: `docs/human/focus/ORCHESTRATION.md`, `docs/human/reports/focus-research.md`, `docs/human/reports/focus-audit.md`, `scripts/focus-guard.mjs`

---

## 1. Mục tiêu & Ràng buộc Kiến trúc

1. **Không cướp focus ngầm (`preventFocusSteal: true` mặc định)**:
   - Không tự động gọi `chrome.windows.update(..., { focused: true })`, `chrome.windows.create({ focused: true })`, hoặc CDP `Page.bringToFront` trong các luồng tự động hóa ngầm.
   - Không tự ý chuyển active tab (`chrome.tabs.update(..., { active: true })` / `chrome.tabs.create({ active: true })`) trong `tabs_open` hoặc `background.js` (`focus_tab`) khi `preventFocusSteal: true` mà không có cờ opt-in tường minh (`focusWindow: true` / `bringToFront: true`).
2. **Bảo toàn Public API Snapshot (`docs/public-api.json`)**:
   - Không thêm top-level `export` mới vào bất kỳ module nào trong `lib/**`.
   - Gắn helper Single Source of Truth `focusAllowed(args, cfg)` lên `normalizeConfig.focusAllowed` và `DEFAULTS.focusAllowed` trong `lib/config.js`, đồng thời dùng helper `focusAllowed` trong `lib/tools.js` truyền xuống `registerTabsOpen`, `registerTabsActivate`, `P()`, và `S()` (`screenshot`).
3. **Thoả mãn Static Scanner (`node scripts/focus-guard.mjs`)**:
   - Tất cả 9 điểm chạm API nhạy cảm trong `background.js`, `lib/captcha/challenge.mjs`, `lib/tools-actions.js`, `lib/tools.js`, `lib/tools/navigation.js`, `lib/tools/tabs.js`, `lib/tools/device.js`, và `popup.js` đều được kiểm tra policy và chú thích `focus-optin:` kèm tham chiếu `preventFocusSteal` / `focusAllowed`.
4. **Giữ kích thước `lib/*.js` tối thiểu**:
   - Viết code gọn nhẹ, không vượt ngân sách raw/gzip của `lib/*.js`.

---

## 2. Danh sách File Sửa đổi Chi tiết

| STT | File | Thay đổi cụ thể |
|---|---|---|
| 1 | `lib/config.js` | Gắn SSOT helper `normalizeConfig.focusAllowed = DEFAULTS.focusAllowed = (args = {}, cfg = DEFAULTS) => (cfg?.preventFocusSteal ?? DEFAULTS.preventFocusSteal) !== false ? Boolean(args?.focusWindow === true \|\| args?.bringToFront === true) : true;` mà không làm thay đổi `Object.keys(mod)`. |
| 2 | `lib/tools.js` | Định nghĩa `focusAllowed` trong `registerTools`; cập nhật `P()` và `S()` (`screenshot`) dùng `focusAllowed` + chú thích `/* focus-optin: ... */`; truyền `focusAllowed` vào `registerTabsOpen` và `registerTabsActivate`. |
| 3 | `lib/tools/navigation.js` | Trong `registerTabsOpen` (`tabs_open`), thêm `/* focus-optin: tabs_open active gated by preventFocusSteal and focusWindow */` và dùng `focusAllowed` để kiểm soát tham số `active`. |
| 4 | `lib/tools/tabs.js` | Trong `registerTabsActivate` (`tabs_activate`), thêm `/* focus-optin: explicit tabs_activate tool; window focus gated by preventFocusSteal */` và dùng `focusAllowed` trước khi gọi `chrome.windows.update(info.windowId, { focused: true })`. |
| 5 | `lib/tools-actions.js` | Trong `activate_window`, thêm `/* focus-optin: explicit activate_window tool (preventFocusSteal opt-in) */` và truyền `{ activate: D(m.activate, true), focusWindow: true }` vào `w()`. |
| 6 | `lib/tools/device.js` | Trong `runWindow`, thêm `// focus-optin: explicit device window state action (preventFocusSteal documented)`. |
| 7 | `lib/captcha/challenge.mjs` | Trong `ensureTabAwake`, thêm tuỳ chọn `preventFocusSteal = false` và comment `// focus-optin: wake tab in its own window without OS focus (preventFocusSteal)` để giữ tương thích unit test hiện có và pass `focus-guard.mjs`. |
| 8 | `background.js` | Trong nhánh `cmd.type === "focus_tab"` của `__OC_CHAT_CMD__`, thêm `// focus-optin: sidepanel focus_tab gated by config.preventFocusSteal` và chỉ gọi `chrome.tabs.update` khi `config.preventFocusSteal !== true \|\| cmd.focusWindow === true`. |
| 9 | `popup.js` | Trong listener `$("open-dashboard").addEventListener("click", ...)`, thêm `// focus-optin: user gesture in popup opening dashboard (preventFocusSteal N/A)`. |
| 10 | `test/unit/focus-guard.test.mjs` | Giữ nguyên 8 test static scanner hiện có; bổ sung 4 unit test mới: (1) `scanRepo()` trên toàn repo = 0 violations, (2) unit test `focusAllowed` trong `lib/config.js`, (3) runtime test `tabs_open` với `preventFocusSteal: true`, (4) runtime test `tabs_activate` với `preventFocusSteal: true`. |

---

## 3. Kế hoạch Phase 2 (Deep Hardening) & Phase 3 (Architectural Upgrades)

| STT | Hạng mục nâng cấp | File thực hiện | Chi tiết kỹ thuật |
|---|---|---|---|
| 11 | **3-Tier Focus Policy (`strict` / `smart` / `allow`) & `agentWindowIsolation`** | `lib/config.js`, `popup.js` | Bổ sung `focusPolicy: "smart"` (`"strict" \| "smart" \| "allow"`) và `agentWindowIsolation: false` vào `DEFAULTS`/`normalizeConfig`. Khi `focusPolicy === "strict"`, `focusAllowed(args, cfg)` chỉ trả về `true` nếu `args.forceFocus === true`. Trong `popup.js`, gắn bộ chọn 3 chế độ Focus Policy cạnh `#cfg-prevent-focus`. |
| 12 | **Central CDP Firewall & Zero-Throttling Background Engine** | `lib/tools.js`, `background.js` | Tại tầng `registerTools` / `cdp.send`: khi `focusAllowed(params, cfg)` là `false`, tự động chặn `Page.bringToFront` và `Target.activateTarget` (kể cả khi gọi qua `cdp_raw`), chuyển hướng sang `Emulation.setFocusEmulationEnabled({ enabled: true })` + `Page.setWebLifecycleState({ state: "active" })`; đồng thời tự động chèn `background: true` vào `Target.createTarget`. |
| 13 | **Chống Intra-Window Tab Hijack trong `ensureTabAwake`** | `lib/captcha/challenge.mjs` | Trong `ensureTabAwake(cdp, tabId, opts)`: kiểm tra thêm `chrome.windows.get(t.windowId)`. Nếu cửa sổ đó đang được người dùng sử dụng (`win?.focused === true`) hoặc `preventFocusSteal === true`, không gọi `chrome.tabs.update(id, { active: true })` để tránh giật tab trước mặt người dùng mỗi 8 giây khi giải CAPTCHA, mà đánh thức renderer qua CDP focus emulation + lifecycle `"active"`. |
| 14 | **Khóa OS Focus trong `resize_window` & `activate_window` (`strict` mode)** | `lib/tools-actions.js` | Trong `resize_window`, truyền `focused: false` khi không có opt-in để tránh Win32 tự kích hoạt cửa sổ khi đổi kích thước. Trong `activate_window`, tôn trọng `focusPolicy === "strict"` (khi `strict` bật và không có `forceFocus: true`, chỉ bật focus emulation mà không gọi `chrome.windows.update(windowId, { focused: true })`). |
| 15 | **Dedicated Agent Shadow Window (`agentWindowIsolation`)** | `lib/tools/navigation.js`, `lib/tools/tabs.js` | Khi `cfg.agentWindowIsolation === true` (hoặc `args.isolatedWindow === true`) và `focusAllowed` là `false`, `tabs_open` tạo/tái sử dụng cửa sổ Chrome nền riêng (`chrome.windows.create({ url, focused: false })`) để cô lập hoàn toàn thanh tab của Agent khỏi cửa sổ của người dùng. Trong `tabs_activate`, khi `focusPolicy === "strict"` trên cửa sổ đang focused của người dùng, dùng focus emulation thay vì giật tab. |
| 16 | **Mở rộng Static Guard `scripts/focus-guard.mjs`** | `scripts/focus-guard.mjs`, `test/unit/focus-guard.test.mjs`, `test/live/focus-guard.mjs` | Quét thêm pattern `Target.activateTarget`; bổ sung unit tests cho Phase 2 & Phase 3 và step kiểm thử CDP Firewall trực tiếp trong `test/live/focus-guard.mjs`. |

---

## 4. Kế hoạch Kiểm chứng (Verification)

1. `node --check` trên tất cả các file đã sửa.
2. `node scripts/focus-guard.mjs --self-test` -> Exit 0.
3. `node scripts/focus-guard.mjs` -> Exit 0 (`0 violations`).
4. `node --test test/unit/focus-guard.test.mjs` -> PASS 100%.
5. Reload extension đang chạy qua `reload_self` và chạy `node test/live/focus-guard.mjs` -> PASS toàn bộ các bước live.
