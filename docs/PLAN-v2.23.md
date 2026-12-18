# Kế Hoạch Kiến Trúc Chi Tiết — Phase I (`v2.23.0`, Tasks `T105`–`T111` & Bugs `B-18`, `B-19`)

**Target Version**: `v2.23.0`  
**Research Companion**: [`docs/RESEARCH-PHASE-I.md`](file:///D:/Tools/opencode-chrome-extension/docs/RESEARCH-PHASE-I.md)  
**Quality Gate Script**: [`scripts/gate.mjs`](file:///D:/Tools/opencode-chrome-extension/scripts/gate.mjs)

---

## 1. Những Bài Học, Phát Hiện Kỹ Thuật & Phản Hồi Thực Tế Từ Người Dùng (`v2.17.0` → `v2.22.0`)

Qua quá trình chạy **548 bài kiểm thử Unit/Integration**, **24 kịch bản Scenario**, **18 bài kiểm thử Live E2E trực tiếp trên trình duyệt Chrome thật**, và phản hồi thực tế khi chạy song song với ứng dụng khách (IDE, Zalo, Terminal), chúng tôi xác định **8 trọng tâm kỹ thuật** cho Phase I (`v2.23.0`):

### Trọng tâm 1 (`Bug B-18`): Chống Chiếm Quyền Focus Cửa Sổ OS & Tab Đang Làm Việc (`Zero Focus Stealing`)
- **Hiện tượng người dùng phản ánh**: Mỗi khi extension chạy kiểm thử (`click`, `type`, `press_key`, `screenshot`, `tabs_open`), cửa sổ trình duyệt tự động nhảy đè lên ứng dụng khách đang làm việc (VS Code, Cursor, Zalo, Terminal) và tự chuyển khỏi tab người dùng đang xem (`chat.zalo.me`).
- **Nguyên nhân gốc**:
  1. `ensureForeground()`, `captureScreenshot()`, và `captureQuickShot()` gọi lệnh CDP `Page.bringToFront`, kích hoạt `BrowserWindow::Activate()` (`SetForegroundWindow` trên Windows) kéo cửa sổ Chrome lên tiền cảnh.
  2. `tabs_open` mặc định đặt `active: true` khi gọi `chrome.tabs.create`.
- **Giải pháp kiến trúc (`T106b` / `B-18`)**:
  - Thay thế `Page.bringToFront` bằng bộ đôi CDP chạy ngầm **`Emulation.setFocusEmulationEnabled({ enabled: true })`** + **`Page.setWebLifecycleState({ state: "active" })`**, giúp trang web trong tab nền vẫn nhận đầy đủ sự kiện `focus`, `keydown`, `input` và chụp ảnh màn hình mà **không bao giờ chiếm focus của cửa sổ OS hay đổi tab đang mở của người dùng**.
  - Thêm cờ cấu hình `stealFocus: false` (mặc định `false` — tuyệt đối không chiếm focus; chỉ khi người dùng bật `stealFocus: true` và truyền `activate: true` mới gọi `Page.bringToFront`).

### Trọng tâm 2 (`Bug B-19`): Tự Động Tái Sử Dụng Tab Thay Vì Mở Hàng Loạt Tab Mới (`Smart Tab Reuse & Client Tab Pinning`)
- **Hiện tượng người dùng phản ánh**: Mỗi lần chạy luồng kiểm thử hoặc gọi `tabs_open`, extension lại tạo thêm tab mới (`chrome.tabs.create`) khiến người dùng phải đóng tay hàng chục tab rác, đồng thời khi bỏ trống `tabId` có nguy cơ thao tác nhầm vào tab cá nhân đang active (`chat.zalo.me`).
- **Giải pháp kiến trúc (`T106c` / `B-19`)**:
  1. **Ghim Tab Làm Việc Theo Client (`clientTabs = new Map()`)**: Ghi nhớ `tabId` làm việc của từng `clientId`. Khi các lệnh tiếp theo (`navigate`, `snapshot`, `click`, `type`…) không truyền `tabId`, `resolveTab()` tự động dùng lại `tabId` đã ghim của `clientId` đó (hoặc tab đang gắn CDP debugger) thay vì lấy tab đang active của người dùng!
  2. **Tái Sử Dụng Tab Thông Minh Trong `tabs_open` (`reuse: true`, `active: false` mặc định)**:
     - Trước khi gọi `chrome.tabs.create`, `tabs_open` kiểm tra xem đã có tab làm việc của `clientId`, tab cùng URL/origin, hoặc tab `about:blank`/`chrome://newtab/` chưa. Nếu có (và không phải tab ghim `pinned` hay tab cá nhân đang active), tự động điều hướng lại ngay trên tab đó ở chế độ nền (`active: false`) và trả về `reused: true`.

### Trọng tâm 3 (`T105`): Nút Thắt Ngân Sách Dung Lượng (`lib/*.js` Gzip `127.7 KB / 128.0 KB`)
- Giải phóng **~6.0 KB – 8.0 KB gzip** trong `lib/*.js` (đưa về mức `~120 KB / 128 KB`) bằng cách rút gọn khoảng trắng trong biểu thức in-page và chia sẻ helper đánh giá CDP.

### Trọng tâm 4 (`T106`): Tự Phục Hồi Selector Ngữ Nghĩa (`Self-Healing Selector Engine` — `heal: true`)
- Tự động định vị lại phần tử tương tác khi CSS selector hoặc `ref` bị gãy do đổi tên class động, trả về `healed: { from, to, confidence, reason }` ngay trong 1 vòng RPC.

### Trọng tâm 5 (`T107`): Trích Xuất Tham Số CAPTCHA Chuyên Sâu (`inspect_params`) & Chẩn Đoán Delta (`audit { mode: "delta" }`)
- `solve_challenge { action: "inspect_params" }` trích xuất `sitekey`, `dataAction`, `dataCdata`, `callbackPaths`, `iframeBounds`.
- `audit { mode: "delta" }` và `watchDiagnostics: true` phát hiện tức thì lỗi Console/Network 4xx-5xx vừa phát sinh sau cú click/type.

### Trọng tâm 6 (`T108`): Xuất Lịch Sử Trace Thành Kịch Bản `workflow` JSON & Mã Playwright (`export_workflow` & `export_playwright`)
- Biên dịch chuỗi thao tác đã chạy trong `trace` thành kịch bản `workflow` JSON hoặc file test `@playwright/test`.

### Trọng tâm 7 (`T109`): Control Center V4.0 — Quick-Fix CTA, Công Tắc Chống Chiếm Focus & 46 OpenCode Subagents
- Bổ sung nút Quick-Fix ngay trong khung lỗi đỏ (`#last-error-fix-btn`), nút xuất Workflow/Playwright trong tab Trace, tùy chọn `Không chiếm quyền focus / Tái sử dụng tab` trong cấu hình, và mở rộng đội hình lên **46 OpenCode Subagents**.

---

## 2. Danh Mục Task — Phase I (`v2.23.0`, Tasks `T105`–`T111`)

| Mã Task | Tên Tính Năng / Hạng Mục | Agent Phụ Trách | Tệp Tác Động Chính |
| :--- | :--- | :--- | :--- |
| **`T105`** | **AST-Safe Gzip Optimization & Headroom Recovery** | `extension-integrator` | `lib/a11y.js`, `lib/webmcp.js`, `lib/forms.js`, `lib/cdp.js`, `lib/workflow.js`, `lib/tools-actions.js` |
| **`T106`** | **Zero Focus Stealing (`B-18`), Smart Tab Reuse (`B-19`) & Self-Healing Selectors (`heal: true`)** | `extension-integrator` | `lib/tools.js`, `lib/tools-actions.js`, `lib/dom.js`, `lib/config.js` |
| **`T107`** | **Deep Challenge Parameter Extractor (`inspect_params`) & Post-Action Delta Diagnostics (`mode: "delta"`)** | `extension-integrator` | `lib/auth.js`, `lib/tools-extras.js`, `lib/tools-actions.js` |
| **`T108`** | **Session-to-Workflow & Playwright Codegen Exporter (`export_workflow`, `export_playwright`)** | `extension-integrator` | `lib/tools-trace.js`, `mcp/src/index.js` |
| **`T109`** | **Control Center V4.0: Red Error Quick-Fix CTA, Trace Exporter UI, Background Focus Toggle & 46 Subagents** | `ui-control-center-builder` | `popup.html`, `popup.js`, `lib/popup-helpers.js`, `scripts/agents-phase-c.mjs` |
| **`T110`** | **Unit Tests, MCP Schema Sync & Skill Pack v4.0** | `extension-integrator` | `test/unit/phase-i-healing-codegen.test.mjs`, `mcp/src/index.js`, `skills/opencode-browser-control/SKILL.md` |
| **`T111`** | **Live Chrome Phase I E2E Verification (`B-18`, `B-19`, `T106`–`T109`) & `v2.23.0` Release Packaging** | `qa-live-verifier` | `test/live/phase-i.mjs`, `dist/opencode-browser-control-v2.23.0.zip` |

---

## 3. Sơ Đồ Kiến Trúc Luồng Thực Thi Ngầm & Tái Sử Dụng Tab (`B-18` & `B-19`)

```mermaid
flowchart TD
    subgraph ClientCall["Lời Gọi Tool Từ Agent / MCP (tabs_open, navigate, click, type, screenshot)"]
        OpenCall["tabs_open { url, reuse=true, active=false }"]
        ActCall["click / type / press_key / screenshot"]
    end

    subgraph TabManager["Quản Lý & Tái Sử Dụng Tab Thông Minh (B-19 in lib/tools.js)"]
        ClientMap["clientTabs Map (clientId -> boundTabId)"]
        FindReusable["Tìm Tab Tái Sử Dụng:\n1. boundTabId của client\n2. Tab cùng URL/Origin (không pinned)\n3. Tab about:blank / newtab"]
        UpdateBg["chrome.tabs.update(tabId, { url, active: false })\n(Không tạo tab rác, không nhảy khỏi tab Zalo/IDE)"]
    end

    subgraph BgFocus["Thực Thi Ngầm Không Chiếm Focus (B-18 in lib/tools.js & lib/tools-actions.js)"]
        FocusEmu["CDP Emulation.setFocusEmulationEnabled({ enabled: true })\n+ Page.setWebLifecycleState({ state: 'active' })"]
        NoBringToFront["Tuyệt đối KHÔNG gọi Page.bringToFront\n(trừ khi stealFocus=true & activate=true)"]
    end

    OpenCall --> FindReusable
    FindReusable --> UpdateBg
    UpdateBg --> ClientMap
    ActCall --> ClientMap
    ClientMap --> FocusEmu
    FocusEmu --> NoBringToFront
```

---

## 4. Chi Tiết Kỹ Thuật Cho `B-18` & `B-19` Trong `lib/tools.js`, `lib/tools-actions.js` & `lib/config.js`

### 4.1 Sửa Triệt Để `B-18` (Không Chiếm Focus Cửa Sổ OS & Tab)
1. **Trong [`lib/config.js`](file:///D:/Tools/opencode-chrome-extension/lib/config.js)**:
   - Bổ sung mặc định `stealFocus: false` và `reuseTabs: true` vào `DEFAULT_CONFIG`.
2. **Trong [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)**:
   - Cập nhật `ensureForeground(tabId, { activate = false } = {})`:
     - Bật `await cdp.send(tabId, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {})` và `await cdp.send(tabId, "Page.setWebLifecycleState", { state: "active" }).catch(() => {})`.
     - Chỉ gọi `Page.bringToFront` khi `activate === true && Boolean(getConfig()?.stealFocus) === true`.
     - Không bao giờ ném lỗi `E_TAB_BACKGROUND` khi đã bật `Emulation.setFocusEmulationEnabled`.
   - Trong `captureScreenshot(args)`:
     - Thay `Page.bringToFront` bằng `Emulation.setFocusEmulationEnabled({ enabled: true })` + `Page.setWebLifecycleState({ state: "active" })`.
   - Trong `tabs_activate(args)`:
     - Chỉ gọi `chrome.windows.update(info.windowId, { focused: true })` khi `args.focusWindow === true || Boolean(getConfig()?.stealFocus) === true`.
3. **Trong [`lib/tools-actions.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-actions.js)**:
   - Trong `captureQuickShot(id, args)`: Xoá bỏ lệnh `Page.bringToFront`, thay bằng `Page.setWebLifecycleState({ state: "active" })`.
   - Trong `typeOnce` và `press_key`: Đặt mặc định `activate: bool(args.activate, false)` để gõ phím hoàn toàn trong nền qua CDP `Input.dispatchKeyEvent` + `Emulation.setFocusEmulationEnabled`.

### 4.2 Sửa Triệt Để `B-19` (Tái Sử Dụng Tab & Không Chạm Vào Tab Cá Nhân Của Người Dùng)
1. **Trong [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js)**:
   - Khai báo `const clientTabs = new Map();` (ánh xạ `clientId -> tabId`).
   - Cập nhật `resolveTab(tabId, clientId)`:
     - Nếu `tabId` được truyền rõ ràng: ghi nhận `if (clientId) clientTabs.set(clientId, Number(tabId))` và trả về `Number(tabId)`.
     - Nếu `tabId` không được truyền:
       1. Kiểm tra `const bound = clientTabs.get(clientId)`: nếu tab đó còn tồn tại (`await chrome.tabs.get(bound)`), trả về ngay `bound`!
       2. Nếu chưa có `bound`, ưu tiên chọn tab đang có kết nối CDP (`[...cdp.sessions.keys()][0]`) mà còn mở.
       3. Chỉ khi không có tab nào ở (1) và (2) mới fallback về tab active.
   - Cập nhật `tabs_open`:
     - Đặt mặc định `active = false`, `reuse = true`.
     - Khi `reuse !== false && getConfig()?.reuseTabs !== false`:
       - Tìm tab tái sử dụng theo thứ tự:
         1. Tab đã ghim cho `clientId` (`clientTabs.get(clientId)`), hoặc tab đang nằm trong `cdp.sessions.keys()`.
         2. Tab không `pinned` có cùng URL hoặc cùng origin với `target` (trừ tab đang `active` nếu nó thuộc các trang chat/cá nhân như `chat.zalo.me`, `mail.google.com`, `web.telegram.org`, `messenger.com` mà khác origin với `target`).
         3. Tab trống (`about:blank`, `chrome://newtab/`, `edge://newtab/`).
       - Nếu tìm thấy `reusedTab`: gọi `chrome.tabs.update(reusedTab.id, { url: target, active: shouldActivate })`, xoá cache snapshot cũ của tab đó, chờ load xong, lưu `clientTabs.set(clientId, reusedTab.id)` và trả về `{ tabId: reusedTab.id, reused: true, active: shouldActivate, ... }`.
       - Nếu chưa có tab nào phù hợp: tạo 1 tab mới ở chế độ nền `chrome.tabs.create({ url: target, active: shouldActivate })` và lưu `clientTabs.set(clientId, t.id)` để mọi lần gọi sau tự động tái sử dụng chính tab này!
