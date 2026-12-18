# Kế Hoạch Kiến Trúc & Triển Khai — Phase J (`v2.24.0`, Loops `1`–`10` / Tasks `T111`–`T118`)

**Target Version**: `v2.24.0`  
**Research Companion**: [`docs/RESEARCH-PHASE-J-10-LOOPS.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-J-10-LOOPS.md)  
**Design Standard**: [`https://styles.refero.design/`](https://styles.refero.design/) (`DESIGN.md` AI-Readable Specification)  
**Quality Gate Script**: [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Mục Tiêu Kiến Trúc & Ràng Buộc Cổng Chất Lượng (12 Gates)

1. **Gate 1 (`manifest`)**: Giữ nguyên đúng 6 quyền MV3 (`debugger`, `tabs`, `activeTab`, `storage`, `alarms`, `scripting`). Phiên bản `2.24.0`.
2. **Gate 4 (`mv3-constraints`)**: Tuyệt đối không dùng `eval()`, `new Function()`, `import()`, top-level `await`, hoặc inline event trong `popup.html`.
3. **Gate 5 & Gate 6 (`contract` & `docs`)**: Giữ nguyên **47 công cụ** đồng bộ 3 chiều (`lib/protocol.js`, `lib/tools*.js`, `mcp/src/index.js`, `README.md`) bằng cách tích hợp các tính năng mới vào công cụ hiện có:
   - `audit { mode: "ui_ux" }` — Kiểm định giao diện theo chuẩn UI Finish-Gate & `DESIGN.md`.
   - `audit { mode: "responsive", devices, includeScreenshots }` — Kiểm thử ma trận đa màn hình tự động (Mobile / Tablet / Laptop / Desktop) thay thế hoàn toàn tester thủ công.
   - `emulate { action: "device", device: "iphone-15" | "pixel-8" | "ipad" | "desktop" | ..., landscape }` — Giả lập thiết bị chuẩn 4 lớp (Viewport + DPR + Mobile UA + Touch) chạy ngầm 100%.
   - `tabs_close { cleanupDuplicates: true }` — Dọn dẹp tab trùng lặp & tab trống dư thừa.
4. **Gate 6b (`agents` & `skill`)**: Mở rộng đội hình lên **48–50 OpenCode Subagents** (bổ sung `product-manager-rice-strategist`, `ui-finish-gate-auditor`, `responsive-matrix-qa-architect`, `refero-design-system-guardian`).
5. **Gate 7 (`size-budget`)**: Giữ tổng dung lượng `lib/*.js` gzip `< 128.0 KB` và tệp lớn nhất `< 64.0 KB` raw.

---

## 2. Sơ Đồ Kiến Trúc Tổng Thể Phase J (Loops `1` → `10`)

```mermaid
flowchart TD
    subgraph UI["Control Center V4.1 (popup.html / popup.css / popup.js — Chuẩn Refero DESIGN.md)"]
        Popup390["Popup 390px: width:100%, max-width:390px, 0px overflow"]
        Dash1360["Dashboard >=960px: ẩn .tabs, 3 cột Bento cân đối, Header Policy"]
        KpiBento["4-KPI Bento Strip (.kpi-grid) + .meta-inline Footer + #cleanup-tabs"]
        DiagGrid["3x3 Quick Diagnostics Grid (.diag-grid) + #inspect-uiux"]
        RespBar["Responsive Matrix Bar: #device-preset-select + #apply-device-preset + #inspect-responsive"]
    end

    subgraph Engine["UI/UX Finish-Gate & Multi-Screen Responsive Matrix Engine (lib/auth.js + lib/tools-extras.js)"]
        Presets["DEVICE_PRESETS (7 thiết bị chuẩn:\niphone-13, iphone-15, pixel-8, ipad, ipad-air, laptop, desktop)"]
        DeviceEmu["emulate { action: 'device', device, landscape }\n(Viewport + DPR + UA + Touch chạy ngầm 100%)"]
        UiUxAudit["audit { mode: 'ui_ux' }\n(Overflow, Clipping, Touch Target, Button Height, Untitled Card)"]
        RespAudit["audit { mode: 'responsive', devices, includeScreenshots }\n(Quét tự động qua Mobile/Tablet/Desktop + Khôi phục trạng thái trong finally)"]
    end

    DiagGrid -->|"oc:quick-audit (mode='ui_ux')"| UiUxAudit
    RespBar -->|"oc:quick-audit (mode='responsive')"| RespAudit
    RespBar -->|"oc:emulate-device"| DeviceEmu
    DeviceEmu --> Presets
    RespAudit --> Presets
    RespAudit --> UiUxAudit
```

---

## 3. Phân Rã Công Việc Chi Tiết (`T111` – `T118` / Loops `1` → `10`)

### `T111` (`Loops 1–2`) — Nghiên Cứu 10 Vòng Lặp Tiến Hóa, Chuẩn `styles.refero.design` `DESIGN.md` & Đặc Tả PRD
- **Tệp bàn giao**:
  - [`docs/RESEARCH-PHASE-J-10-LOOPS.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-J-10-LOOPS.md)
  - [`docs/PLAN-v2.24.md`](file:///D:/Tools/opencode-chrome-extension/docs/PLAN-v2.24.md)

---

### `T112` (`Loops 3–5`) — Giao Diện Control Center V4.1 (`390px` Zero-Overflow, `1360px` Dashboard, 4-KPI Bento, `3×3` `.diag-grid`)
- **Tệp tác động**:
  - [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html)
  - [`popup.css`](file:///D:/Tools/opencode-chrome-extension/popup.css)
  - [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)
- **Chi tiết triển khai**:
  1. Sửa lỗi tràn ngang `15px` ở `390px` (`html { width: 390px; overflow-x: hidden; }`, `body { width: 100%; max-width: 390px; overflow-x: hidden; }`).
  2. Ẩn `.tabs` trong chế độ Dashboard `>=960px` và thêm tiêu đề thẻ cho `#panel-policy`.
  3. Chuyển `#panel-status` sang lưới 4 ô `.kpi-grid` + thanh `.meta-inline` kèm nút `#cleanup-tabs`.
  4. Chuyển `#panel-tools` sang lưới `3×3` `.diag-grid` (với nút thứ 9 `#inspect-uiux`) và chuẩn hóa chiều cao nút trong `#panel-trace`.

---

### `T113` (`Loop 2 & Loop 5`) — Bộ Kiểm Định Tự Động `audit { mode: "ui_ux" }` & Dọn Tab Trùng (`cleanup_duplicates`)
- **Tệp tác động**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
  - [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)
  - [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js)
  - [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)
- **Chi tiết triển khai**:
  1. Cài đặt `auditUiUx` (`lib/auth.js`) đo lường `horizontalOverflowPx`, `overflowingElements`, `smallTargets`, `truncatedTextNodes`, `buttonHeightMismatches`, `untitledCards` và trả về `verdict: "PASS" | "HOLD"`.
  2. Cài đặt `tabs_close { cleanupDuplicates: true }` (`lib/tools.js`) và `oc:cleanup-tabs` (`background.js`).

---

### `T114` (`Loop 6`) — Bộ Thiết Bị Chuẩn `DEVICE_PRESETS` & `emulate { action: "device" }` (`lib/auth.js` + `lib/tools-extras.js`)
- **Tệp tác động**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
- **Chi tiết triển khai**:
  1. Khai báo `DEVICE_PRESETS` trong `lib/auth.js` hỗ trợ 7 thiết bị chuẩn:
     - `iphone-13` (`375×812`, DPR `3`, `mobile: true`, `touch: true`)
     - `iphone-15` (`393×852`, DPR `3`, `mobile: true`, `touch: true`)
     - `pixel-8` (`412×915`, DPR `2.625`, `mobile: true`, `touch: true`)
     - `ipad` (`768×1024`, DPR `2`, `mobile: true`, `touch: true`)
     - `ipad-air` (`820×1180`, DPR `2`, `mobile: true`, `touch: true`)
     - `laptop` (`1280×800`, DPR `2`, `mobile: false`, `touch: false`)
     - `desktop` (`1440×900`, DPR `1`, `mobile: false`, `touch: false`)
  2. Xuất hàm `emulateDevicePreset(cdp, tabId, args, { sessionId })` trong `lib/auth.js`:
     - Hỗ trợ truyền tên preset (`args.device` hoặc `args.preset`, kèm alias `"mobile"` -> `"iphone-15"`, `"tablet"` -> `"ipad"`) và cờ xoay ngang `args.landscape === true`.
     - Khi `args.device === "reset"` hoặc `args.reset === true`: xoá override viewport/touch và khôi phục trạng thái mặc định.
     - Thực thi đồng bộ 4 lớp CDP (`Emulation.setDeviceMetricsOverride`, `Emulation.setUserAgentOverride`, `Emulation.setTouchEmulationEnabled`, `Emulation.setEmitTouchEventsForMouse`) hoàn toàn ở chế độ ngầm (`active: false`, không bao giờ gọi `Page.bringToFront`).
  3. Nối `if (action === "device") return emulateDevicePreset(cdp, id, args, { sessionId });` vào `TOOLS.set("emulate", ...)` trong `lib/tools-extras.js`.

---

### `T115` (`Loop 7`) — Kiểm Thử Ma Trận Đa Màn Hình Tự Động `audit { mode: "responsive" }` (`lib/auth.js` + `lib/tools-extras.js`)
- **Tệp tác động**:
  - [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js)
  - [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js)
- **Chi tiết triển khai**:
  1. Xuất hàm `auditResponsiveMatrix(cdp, tabId, args, { sessionId, sleep })` trong `lib/auth.js`:
     - Danh sách thiết bị mặc định: `["iphone-13", "pixel-8", "ipad", "desktop"]` (hoặc toàn bộ 7 thiết bị khi `args.devices === "all"`, hoặc mảng tên preset / object `{ name, width, height, mobile, touch }` tuỳ chỉnh trong `args.devices`).
     - Bọc trong khối `try ... finally`:
       - Lưu `origUa` của tab trước khi quét.
       - Lặp qua từng thiết bị: áp dụng `Emulation.setDeviceMetricsOverride` + `Emulation.setTouchEmulationEnabled`, chờ `50ms` để media queries & layout cập nhật, chạy biểu thức đo lường `collectUiUxExpression()` ngay tại độ phân giải đó, và chụp ảnh JPEG nén (`quality: 60`) nếu `args.includeScreenshots === true`.
       - Trong `finally`: Luôn gọi `Emulation.clearDeviceMetricsOverride`, tắt touch emulation và khôi phục `origUa` để tab trở về đúng trạng thái ban đầu!
     - Tổng hợp kết quả:
       - `score`: điểm trung bình của các màn hình (trừ điểm nặng nếu bất kỳ màn hình nào bị tràn ngang `horizontalOverflowPx > 0`).
       - `verdict`: `"PASS"` nếu tất cả các màn hình đều đạt `"PASS"`, ngược lại `"HOLD"`.
       - `passedCount`, `failedCount`, `totalDevices`, `breakpoints: [{ device, label, width, height, mobile, score, verdict, horizontalOverflowPx, overflowingElements, smallTargets, truncatedTextNodes, buttonHeightMismatches, untitledCards, issues, screenshot }]`.
  2. Nối `if (mode === "responsive") return auditResponsiveMatrix(cdp, id, args, { sessionId });` vào `TOOLS.set("audit", ...)` trong `lib/tools-extras.js`.

---

### `T116` (`Loop 8`) — Tích Hợp Thanh Công Cụ Responsive Matrix Vào Control Center V4.1 (`popup.html`, `popup.js`, `background.js`, `lib/popup-helpers.js`)
- **Tệp tác động**:
  - [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js)
  - [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html)
  - [`popup.css`](file:///D:/Tools/opencode-chrome-extension/popup.css)
  - [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js)
  - [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)
- **Chi tiết triển khai**:
  1. Bổ sung `formatResponsiveMatrixSummary(input)` trong `lib/popup-helpers.js`:
     - Hiển thị bảng điểm trực quan:
       - Dòng 1: `Responsive Matrix: <verdict> (<score>/100 · <passedCount>/<totalDevices> viewports PASS)`
       - Các dòng tiếp theo: từng thiết bị (`[PASS/HOLD] iPhone 13 (375×812): 98/100 · overflow=0px · issues=0`, …).
  2. Trong `#panel-tools` (`popup.html`):
     - Thêm thanh **Responsive &amp; Device Emulation Bar** ngay dưới lưới `.diag-grid` gồm:
       - `<select id="device-preset-select">` (`Reset (Mặc định)`, `iPhone 13 (375×812)`, `iPhone 15 (393×852)`, `Pixel 8 (412×915)`, `iPad (768×1024)`, `iPad Air (820×1180)`, `Laptop (1280×800)`, `Desktop (1440×900)`).
       - `<button id="apply-device-preset" class="btn tiny" type="button">Áp dụng khung nhìn</button>`
       - `<button id="inspect-responsive" class="btn primary tiny" type="button">Quét Responsive Matrix</button>`
  3. Trong `background.js`:
     - Mở rộng `oc:quick-audit` với `mode === "responsive"` gọi `TOOLS.get("audit")({ tabId, mode: "responsive", devices: msg.devices })`.
     - Thêm `oc:emulate-device` gọi `TOOLS.get("emulate")({ tabId, action: msg.device === "reset" ? "viewport_reset" : "device", device: msg.device })`.

---

### `T117` (`Loop 9`) — Đồng Bộ MCP Schema, Mở Rộng Đội Hình Subagents, Unit Tests & Skill Pack v4.1
- **Tệp tác động**:
  - [`mcp/src/index.js`](file:///D:/Tools/opencode-chrome-extension/mcp/src/index.js)
  - [`scripts/agents-phase-c.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/agents-phase-c.mjs)
  - [`skills/opencode-browser-control/SKILL.md`](file:///D:/Tools/opencode-chrome-extension/skills/opencode-browser-control/SKILL.md)
  - [`test/unit/auth.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/auth.test.mjs)
  - [`test/unit/popup.test.mjs`](file:///D:/Tools/opencode-chrome-extension/test/unit/popup.test.mjs)
- **Chi tiết triển khai**:
  1. Cập nhật Zod schema trong `mcp/src/index.js` cho `audit` (`mode: "responsive"`, `devices`, `includeScreenshots`) và `emulate` (`action: "device"`, `device`, `landscape`).
  2. Bổ sung unit tests cho `emulateDevicePreset`, `auditResponsiveMatrix`, và `formatResponsiveMatrixSummary`.
  3. Cập nhật `skills/opencode-browser-control/SKILL.md` với quy trình thay thế tester thủ công bằng `audit { mode: "responsive" }` + `emulate { action: "device" }`.

---

### `T118` (`Loop 10`) — Kiểm Chứng Thực Tế Đa Màn Hình Trên Chrome Live (`test/live/phase-j-10-loops.mjs`) & Đóng Gói `v2.24.0`
- **Tệp bàn giao**:
  - `test/live/phase-j-10-loops.mjs`
  - `docs/screenshots/after-popup-390.png` & `docs/screenshots/after-dashboard-1360.png`
  - `dist/opencode-browser-control-v2.24.0.zip`
- **Tiêu chí nghiệm thu (Hard Finish-Gate Criteria)**:
  1. `audit { mode: "ui_ux" }` trên cả `popup.html` (`390×600`) và `popup.html?view=dashboard` (`1360×900`) đạt `verdict: "PASS"`, `score >= 95/100`, `horizontalOverflowPx === 0`.
  2. `audit { mode: "responsive" }` quét tự động qua 4–7 kích thước màn hình (`iphone-13`, `pixel-8`, `ipad`, `desktop`) hoàn toàn ở chế độ ngầm (`active: false`), phát hiện chính xác lỗi tràn ngang trên trang mẫu lỗi và chấm `PASS` trên trang chuẩn responsive, đồng thời khôi phục nguyên trạng kích thước tab sau khi quét.
  3. `node scripts/gate.mjs` đạt **12/12 PASS** (`lib/*.js` gzip `< 128.0 KB`).
