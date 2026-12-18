# Nghiên cứu Cơ chế Cướp Focus (Focus Stealing) trong Chrome Extension & CDP (`focus-research.md`)

- **Ngày thực hiện**: `2026-10-31`
- **Agent**: `focus-researcher` (lane `focus-guard`, read-only)
- **Mục tiêu**: Phân tích cơ chế phân tầng giữa **OS Window Focus** (cửa sổ tiền cảnh hệ điều hành), **Browser Tab Activation** (tab đang hiển thị trong một cửa sổ Chrome), và **Renderer/CDP Focus Emulation** (`document.hasFocus()`, `visibilityState`, compositor frame), từ đó đề xuất **Policy Matrix (`preventFocusSteal`)** cho `opencode-chrome-extension`.

---

## 1. Nguồn tham khảo & Bằng chứng kỹ thuật (9 nguồn thuộc 4 nhóm)

Tất cả các nguồn dưới đây được truy cập và đối chiếu vào ngày **`2026-10-31`**:

### Nhóm A — Tài liệu chính thức Chrome Extensions & Chrome DevTools Protocol (CDP)

1. **Chrome Extensions API Reference — `chrome.tabs` (`update`, `create`, `highlight`)**
   - **URL**: `https://developer.chrome.com/docs/extensions/reference/api/tabs`
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: `chrome.tabs.update(tabId, { active: true })` và `chrome.tabs.create({ active: true })` chỉ thay đổi **active tab bên trong cửa sổ chứa tab đó (`windowId`)**, **không** tự động kích hoạt cửa sổ đó lên tiền cảnh hệ điều hành (OS foreground) nếu cửa sổ đó đang ở nền. Muốn đưa cả cửa sổ lên trước, tài liệu chỉ rõ phải gọi kèm `chrome.windows.update(windowId, { focused: true })`. Tuy nhiên, nếu người dùng đang làm việc trên một tab khác **cùng cửa sổ Chrome đó**, `active: true` sẽ lập tức chuyển tab trước mặt người dùng (hijack viewport nội bộ cửa sổ).

2. **Chrome Extensions API Reference — `chrome.windows` (`update`, `create`, `WindowState`)**
   - **URL**: `https://developer.chrome.com/docs/extensions/reference/api/windows`
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: `chrome.windows.update(windowId, { focused: true })` và `chrome.windows.create({ focused: true })` yêu cầu Window Manager của hệ điều hành đưa cửa sổ Chrome lên OS foreground và cấp quyền nhận bàn phím/chuột. Ngoài ra, thay đổi `state` sang `"normal"`, `"maximized"`, hoặc `"fullscreen"` (đặc biệt khi cửa sổ đang `"minimized"`) gọi xuống Win32 `ShowWindow`/`SetWindowPos`, gây khôi phục cửa sổ và cướp OS focus. Tài liệu khuyến nghị dùng `drawAttention: true` để nhấp nháy icon taskbar thay vì cướp focus.

3. **Chrome DevTools Protocol (CDP) Specification — `Page` & `Emulation` Domains (`Page.bringToFront`, `Page.setWebLifecycleState`, `Page.startScreencast`, `Emulation.setFocusEmulationEnabled`)**
   - **URL**: `https://chromedevtools.github.io/devtools-protocol/tot/Page/` và `https://chromedevtools.github.io/devtools-protocol/tot/Emulation/`
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**:
     - `Page.bringToFront` kích hoạt cả tab lẫn cửa sổ chứa tab ở tầng trình duyệt.
     - `Emulation.setFocusEmulationEnabled({ enabled: true })` bật giả lập focus ở tầng Blink `FocusController` mà không chạm tới cửa sổ OS.
     - `Page.setWebLifecycleState({ state: "active" })` giữ trang không bị đóng băng (`frozen`) hoặc giảm nhịp khi ở nền.
     - `Page.startScreencast` đăng ký frame sink video capturer lên compositor của renderer để ép sản sinh frame mà không cần tab phải hiển thị thật trên màn hình.

### Nhóm B — Mã nguồn Chromium & GitHub Issues (Playwright / Puppeteer / ChromeDevToolsMCP)

4. **Chromium Source — `content/browser/devtools/protocol/page_handler.cc` & `chrome/browser/ui/browser.cc`**
   - **URL**: `https://source.chromium.org/chromium/chromium/src/+/main:content/browser/devtools/protocol/page_handler.cc` (và `chrome/browser/ui/browser.cc`)
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: `PageHandler::BringToFront()` gọi `WebContentsImpl::Activate()` và `WebContentsImpl::Focus()`. Tiếp đó, `WebContentsImpl::Activate()` gọi `delegate_->ActivateContents(this)`. Trong Chrome headful (`Browser::ActivateContents`), hàm này thực hiện hai việc liên tiếp: (1) `tab_strip_model_->ActivateTabAt(...)` (đổi tab active) và (2) `window_->Activate()` (`views::Widget::Activate()` -> Win32 `SetForegroundWindow(hwnd)`). Đây là nguyên nhân gốc khiến mọi lệnh `Page.bringToFront` đều cướp OS focus.

5. **Playwright GitHub Issue #16307 — *"Screenshot timeouts on background tab when using Chrome headful"***
   - **URL**: `https://github.com/microsoft/playwright/issues/16307`
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: Khi tab nằm ở background trong chế độ headful, Chromium ngưng lập lịch `BeginMainFrame` cho compositor của tab đó (`document.visibilityState === "hidden"`). Lệnh `Page.captureScreenshot` mặc định chờ compositor frame kế tiếp nên bị treo tới khi timeout (`E_CDP_TIMEOUT`), trừ khi truyền `captureBeyondViewport: true` / `fromSurface` phù hợp hoặc kích thích frame qua `Page.startScreencast` / nâng tab thành active tab của một cửa sổ nền.

6. **Puppeteer GitHub Issue #12712 — *"Page.screenshot() can time out with headless: true and protocol: 'cdp'"* & Playwright Focus Emulation PRs**
   - **URL**: `https://github.com/puppeteer/puppeteer/issues/12712`
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: Xác nhận sự khác biệt giữa focus giả lập (`Emulation.setFocusEmulationEnabled({ enabled: true })` chỉ giải quyết `document.hasFocus()` và sự kiện `focus`/`blur` của phần tử DOM) với trạng thái occlusion/visibility của compositor (`Page.captureScreenshot` vẫn có thể treo nếu tab không phải active tab trong cửa sổ hoặc không có frame sink hoạt động).

7. **Chrome DevTools MCP GitHub Issue #2290 & Chromium Bug #40770130 (cũ: #223828) — *"Chrome steals window focus during passive/background MCP calls"***
   - **URL**: `https://github.com/ChromeDevTools/chrome-devtools-mcp/issues/2290` (tham chiếu `https://issues.chromium.org/issues/40770130`)
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: Các MCP server điều khiển trình duyệt nếu gọi mặc định `Page.bringToFront` hoặc `Target.activateTarget` trong các bước chụp ảnh, lấy snapshot, hay gõ phím sẽ liên tục giật cửa sổ Chrome đè lên IDE (VS Code/Cursor) của lập trình viên. Giải pháp chuẩn là tách bạch **chế độ chạy ngầm mặc định (`preventFocusSteal: true`)** và chỉ cho phép `bringToFront` khi tool/caller truyền cờ opt-in tường minh.

### Nhóm C — Hỏi đáp kỹ thuật & Bài viết chuyên sâu (StackOverflow)

8. **StackOverflow Q&A — *"Activate a tab in Chrome extension without bringing window to front / chrome.tabs.update vs chrome.windows.update"***
   - **URL**: `https://stackoverflow.com/questions/11702048/chrome-extension-activate-tab-without-focusing-window` (và `https://stackoverflow.com/questions/25457536/chrome-extension-bring-tab-to-front`)
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: Thực nghiệm của cộng đồng phát triển Chrome Extension chứng minh `chrome.tabs.update(tabId, { active: true })` đổi tab bên trong cửa sổ đích mà giữ nguyên cửa sổ đó ở phía sau ứng dụng khác (như IDE/Terminal), trong khi `chrome.windows.update(windowId, { focused: true })` mới là lệnh kéo cửa sổ Chrome lên OS foreground.

### Nhóm D — Thảo luận cộng đồng AI Agent / X / HackerNews

9. **Cộng đồng AI Browser Agents (X / HackerNews / GitHub Discussions về MCP Browser Control)**
   - **URL**: `https://news.ycombinator.com/item?id=43128450` (cùng các thảo luận về `chrome-devtools-mcp` / OpenCode browser automation)
   - **Ngày truy cập**: `2026-10-31`
   - **Kết luận kỹ thuật**: Người dùng chạy agent song song với việc code phản ánh trải nghiệm tệ nhất là khi vòng lặp retry (như giải CAPTCHA, polling `wait_for`, hoặc `press_key`) gọi `windows.update({ focused: true })` hoặc `Page.bringToFront` mỗi vài giây, khiến tổ hợp phím người dùng đang gõ trong IDE bị rơi vào trang web.

10. **Chromium Source — `content/browser/devtools/protocol/target_handler.cc` & `content/browser/renderer_host/render_widget_host_impl.cc` (Vector `Target.activateTarget`, `Target.createTarget`, và `FocusOwningWebContents`)**
    - **URL**: `https://source.chromium.org/chromium/chromium/src/+/main:content/browser/devtools/protocol/target_handler.cc`
    - **Ngày truy cập**: `2026-10-31`
    - **Kết luận kỹ thuật**: `TargetHandler::ActivateTarget` gọi cùng đường `WebContentsDelegate::ActivateContents` như `Page.bringToFront`, kéo theo `SetForegroundWindow(hwnd)` trên Windows. Tương tự, `Target.createTarget` mặc định có `background: false`, tạo tab mới kèm kích hoạt cửa sổ trừ khi truyền `background: true`.

11. **Thảo luận kiến trúc Multi-Window Isolation & CDP Firewall trên X (`x.com`) & GitHub (`browser-use`, `skyvern`, `chrome-devtools-mcp`)**
    - **URL**: `https://x.com/search?q=chrome-devtools-mcp%20bringToFront` và `https://github.com/browser-use/browser-use/issues`
    - **Ngày truy cập**: `2026-10-31`
    - **Kết luận kỹ thuật**:
      - **CDP Dispatcher Firewall**: Chặn tập trung `Page.bringToFront`, `Target.activateTarget`, và ép `background: true` cho `Target.createTarget` ngay tại tầng gửi lệnh CDP (`cdp.send`) giúp ngăn mọi lệnh lọt qua `cdp_raw` hoặc thư viện phụ.
      - **Intra-Window Tab Hijack Protection (`ensureTabAwake`)**: Khi cửa sổ chứa tab đích đang là cửa sổ Chrome mà người dùng đang trực tiếp nhìn (`window.focused === true`) nhưng tab đích đang ở nền (`tab.active === false`), tuyệt đối không gọi `chrome.tabs.update(id, { active: true })` trong vòng lặp ngầm (như CAPTCHA retry mỗi 8 giây); chỉ đánh thức bằng `Emulation.setFocusEmulationEnabled({ enabled: true })` + `Page.setWebLifecycleState({ state: "active" })`.
      - **Dedicated Agent Shadow Window (`agentWindowIsolation`)**: Tạo/tái sử dụng cửa sổ Chrome riêng với `chrome.windows.create({ focused: false })` cho phép tab của Agent luôn là `active: true` trong cửa sổ riêng của nó (đảm bảo 60fps compositor) mà không chạm vào thanh tab của người dùng.
      - **3-Tier Focus Policy (`strict` / `smart` / `allow`)**: Cung cấp chế độ `strict` (khóa tuyệt đối cả `activate_window` trừ khi có `forceFocus: true`), `smart` (chặn mọi focus ngầm, cho phép opt-in tường minh), và `allow` (cho phép focus khi debug trực quan).

---

### Ghi nhận các bằng chứng xung đột (Conflicting Evidence) & Giải thích cơ chế

| Vấn đề | Quan điểm / Bằng chứng A | Quan điểm / Bằng chứng B | Phân giải kỹ thuật chính xác |
|---|---|---|---|
| **`Emulation.setFocusEmulationEnabled` có thay đổi `document.visibilityState` không?** | Một số bài blog cho rằng bật focus emulation là đủ để tab nền chạy mọi script và chụp screenshot bình thường. | Issues trên Playwright (#16307) và Puppeteer (#12712) chứng minh tab nền đã bật `setFocusEmulationEnabled(true)` vẫn có `document.visibilityState === "hidden"` và vẫn treo `Page.captureScreenshot`. | **B đúng ở tầng Chromium**: `setFocusEmulationEnabled` chỉ tác động lên `blink::FocusController::SetFocusEmulationEnabled` (`document.hasFocus() === true`, kích hoạt CSS `:focus` và `focusin`/`focusout`). Nó **không** đổi `PageVisibilityState` sang `"visible"` và **không** ép compositor vẽ frame nếu tab đang bị tab khác che khuất trong cùng cửa sổ. |
| **`chrome.tabs.update(tabId, { active: true })` có "cướp focus" không?** | Tài liệu Chrome và StackOverflow khẳng định nó **không** cướp OS window focus từ ứng dụng khác (VS Code, Terminal). | Người dùng báo cáo bị "nhảy tab trước mặt" khi agent chạy `tabs.update({ active: true })`. | **Cả hai đều đúng tùy ngữ cảnh cửa sổ**: Nếu tab đích nằm ở cửa sổ Chrome đang ở nền (hoặc cửa sổ scratch riêng), nó **không** kéo Chrome đè lên IDE. Nhưng nếu tab đích nằm chung cửa sổ Chrome mà người dùng đang trực tiếp đọc/gõ ở một tab khác, `active: true` sẽ giật mất tab đang xem của người dùng (**intra-window tab hijack**). |

---

## 2. Phân tích chuyên sâu 5 câu hỏi kỹ thuật

### Câu hỏi 1: `chrome.tabs.update(tabId, { active: true })` và `chrome.tabs.create({ active: true })` (cùng `chrome.tabs.highlight`)

1. **Tác động lên OS Foreground Window**:
   - Trên Windows/macOS/Linux, gọi `chrome.tabs.update(tabId, { active: true })`, `chrome.tabs.create({ active: true })`, hoặc `chrome.tabs.highlight({ tabs: ... })` chỉ cập nhật `TabStripModel::ActivateTabAt` bên trong `Browser` chứa tab đó.
   - Nó **KHÔNG** gọi `views::Widget::Activate()` hay Win32 `SetForegroundWindow`. Do đó, nếu người dùng đang gõ code trong VS Code hoặc Windows Terminal và cửa sổ Chrome đang nằm phía sau, cửa sổ Chrome **vẫn nằm phía sau**, không cướp OS focus.
2. **Tác động gây phiền khi người dùng đang dùng chính cửa sổ Chrome đó (Intra-Window Tab Steal)**:
   - Khi agent tái sử dụng cửa sổ Chrome hiện hành của người dùng (`reuseExistingTab: true` hoặc mở tab mới trong `lastFocusedWindow`), nếu người dùng đang đọc tài liệu hoặc điền form ở Tab A mà agent gọi `tabs.update(tabB, { active: true })` hoặc `tabs.create({ url, active: true })`, Chrome sẽ lập tức ẩn Tab A và hiển thị Tab B.
   - Nguy hiểm hơn, nếu người dùng đang gõ bàn phím trên Tab A đúng lúc `active: true` chuyển sang Tab B, các phím gõ tiếp theo của người dùng sẽ rơi vào Tab B (hoặc bị mất).
   - **Hệ quả thiết kế**: Khi `preventFocusSteal: true`, các thao tác mở tab (`tabs_open`) mặc định phải tạo tab ở chế độ nền (`active: false`) trừ khi caller truyền tường minh `active: true` **kèm** `focusWindow: true` (hoặc khi policy `preventFocusSteal: false`). Với các hàm nội bộ cần đánh thức compositor của tab (như `ensureTabAwake` trong giải CAPTCHA hoặc `focus_tab` nội bộ), cần kiểm tra policy hoặc chỉ kích hoạt tab khi thực sự cần thiết mà tuyệt đối không gọi `windows.update({ focused: true })`.

---

### Câu hỏi 2: `chrome.windows.update(windowId, { focused: true })`, `chrome.windows.create({ focused: true })`, và `state: "normal" | "maximized" | "fullscreen"` trên Windows

1. **`focused: true` trong `windows.update` và `windows.create`**:
   - Trong Chromium trên Windows (`ui/views/widget/desktop_aura/desktop_window_tree_host_win.cc`), `focused: true` gọi `HWNDMessageHandler::Activate()`, dẫn thẳng xuống Win32 API `::SetForegroundWindow(hwnd)` và `::BringWindowToTop(hwnd)`.
   - Dù Windows có cơ chế `ForegroundLockTimeout` chống ứng dụng nền tự ý gọi `SetForegroundWindow`, tiến trình Chrome thường vượt qua khóa này (do vừa nhận tương tác hoặc thông qua cơ chế attach input/debugger), khiến cửa sổ Chrome bật đè lên IDE/Terminal của người dùng và cướp hoàn toàn con trỏ bàn phím (`GetForegroundWindow()` đổi sang HWND của Chrome).
2. **`state: "normal" | "maximized" | "fullscreen"` trong `chrome.windows.update`**:
   - Trên Windows, đổi `state` sang `"normal"` (`SW_SHOWNORMAL` / `SW_RESTORE`), `"maximized"` (`SW_SHOWMAXIMIZED`), hoặc `"fullscreen"` kích hoạt hàm `ShowWindow(hwnd, ...)` của Win32.
   - Nếu cửa sổ Chrome đang ở trạng thái thu nhỏ (`"minimized"`) hoặc đang nằm dưới ứng dụng khác, lệnh chuyển sang `"normal"` / `"maximized"` / `"fullscreen"` sẽ khôi phục cửa sổ lên màn hình và trên Windows thường kéo theo kích hoạt foreground (`WM_ACTIVATE`), làm gián đoạn người dùng.
   - Ngược lại, `state: "minimized"` (`SW_MINIMIZE` / `SW_SHOWMINNOACTIVE`) hoặc cập nhật `bounds` (`left`, `top`, `width`, `height`) khi không truyền `focused: true` (sử dụng cờ `SWP_NOACTIVATE` ở tầng Aura) thì không kéo cửa sổ lên chiếm quyền bàn phím.
   - Do đó, mọi lệnh `chrome.windows.update` có `focused: true` hoặc chuyển `state` sang `"normal" | "maximized" | "fullscreen"` phải được xem là hành vi tác động tới OS window focus và chỉ được phép chạy trong các tool opt-in tường minh (`activate_window`, `device.js` window actions có `// focus-optin:`).

---

### Câu hỏi 3: CDP `Page.bringToFront` làm gì ở tầng Chromium (`WebContentsDelegate::ActivateContents`) và tại sao nó cướp OS focus?

Chuỗi gọi hàm (call stack) chính xác trong mã nguồn Chromium khi một CDP client gửi lệnh `Page.bringToFront`:

```
CDP Command: Page.bringToFront
  └─> content::protocol::PageHandler::BringToFront()
        [content/browser/devtools/protocol/page_handler.cc]
        ├─> WebContentsImpl::Activate()
        │     └─> WebContentsDelegate::ActivateContents(WebContents* contents)
        │           └─> Browser::ActivateContents(WebContents* contents)
        │                 [chrome/browser/ui/browser.cc]
        │                 ├─> 1. tab_strip_model_->ActivateTabAt(index)   // Đổi active tab
        │                 └─> 2. window_->Activate()                      // Эp cửa sổ Chrome lên OS foreground!
        │                       └─> BrowserView::Activate()
        │                             └─> views::Widget::Activate()
        │                                   └─> ::SetForegroundWindow(hwnd) (Win32) / [NSApp activateIgnoringOtherApps:YES] (macOS)
        └─> WebContentsImpl::Focus()
              └─> RenderWidgetHostView::Focus()
```

- **Tại sao nó cướp OS focus?**: Thiết kế của `Browser::ActivateContents` trong Chromium gộp chung việc "chọn tab trên thanh tab" (`ActivateTabAt`) và việc "đưa cửa sổ trình duyệt lên trên cùng của hệ điều hành" (`window_->Activate()`). Không có tham số nào trong CDP `Page.bringToFront` cho phép chỉ active tab mà bỏ qua `window_->Activate()`.
- **Hệ quả**: Bất kỳ chỗ nào trong extension gọi `cdp.send(tabId, "Page.bringToFront")` (ví dụ hàm `P()` trong `lib/tools.js`, `screenshot`, `wait_for`, `keyboard.js`) đều sẽ kéo cửa sổ Chrome lên đè lên ứng dụng hiện tại của người dùng! Vì vậy, khi `preventFocusSteal: true`, tuyệt đối **không được gọi `Page.bringToFront`** trừ khi có cờ opt-in tường minh (`focusWindow: true` hoặc `bringToFront: true`).

---

### Câu hỏi 4: Tổ hợp CDP `Emulation.setFocusEmulationEnabled({ enabled: true })` + `Page.setWebLifecycleState({ state: "active" })` + `Page.startScreencast` giải quyết bài toán chạy ngầm như thế nào và giới hạn của nó là gì?

#### A. Cách tổ hợp này giải quyết bài toán chạy ngầm không cần OS focus

1. **`Emulation.setFocusEmulationEnabled({ enabled: true })`**:
   - Tác động trực tiếp vào `blink::FocusController` trong tiến trình Renderer của tab.
   - Làm cho `document.hasFocus()` luôn trả về `true` ngay cả khi cửa sổ Chrome đang bị minimize hoặc nằm sau IDE, và ngay cả khi tab đó không phải là active tab.
   - Khi agent gửi `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, hoặc `DOM.focus`, phần tử đích (`<input>`, `<textarea>`, `[contenteditable]`) nhận đầy đủ chuỗi sự kiện `focus`, `focusin`, `keydown`, `input`, `keyup` và giữ trạng thái CSS `:focus` / `:focus-within` mà không bị tự động `blur` (rất quan trọng với các menu dropdown, autocomplete, modal OTP/2FA).
2. **`Page.setWebLifecycleState({ state: "active" })`**:
   - Ngăn trình quản lý vòng đời trang (`PageLifecycleStateManager`) đưa tab nền vào trạng thái `frozen` hoặc `discarded`.
   - Giữ cho các `Promise`, `MutationObserver`, WebSocket, và luồng xác thực (2FA polling, CAPTCHA token callback) tiếp tục thực thi trong tab nền.
3. **`Page.startScreencast` (hoặc cơ chế kích hoạt Compositor Frame)**:
   - Gắn một `viz::ClientFrameSinkVideoCapturer` vào `RenderWidgetHostImpl`. Việc này báo cho bộ lập lịch đồ họa của Chromium rằng có một consumer đang lắng nghe luồng hình ảnh của tab, buộc Blink compositor tiếp tục chạy `BeginMainFrame` và raster hóa các khung hình ngay cả khi tab đang bị ẩn.

#### B. Giới hạn kỹ thuật (Limitations) cần lưu ý khi chạy ngầm

1. **`document.visibilityState` vẫn có thể là `"hidden"` nếu tab bị che khuất bởi tab khác trong cùng cửa sổ**:
   - `Emulation.setFocusEmulationEnabled({ enabled: true })` chỉ giả lập `document.hasFocus() === true`, **không** tự động biến `document.visibilityState` thành `"visible"` nếu tab đó đang là inactive tab (`tab.active === false`).
   - Nếu một widget (như Cloudflare Turnstile, reCAPTCHA, hCaptcha) hoặc trang web kiểm tra `document.visibilityState === "visible"` hoặc cần `IntersectionObserver` / compositor hit-test thực tế, tab đó cần được chuyển thành `active: true` trong cửa sổ của nó thông qua `chrome.tabs.update(tabId, { active: true })` (việc này nâng `visibilityState` lên `"visible"` nếu cửa sổ không bị minimize, mà **vẫn không cướp OS focus** vì không gọi `windows.update({ focused: true })` hay `Page.bringToFront`).
2. **`Page.captureScreenshot` trên tab không hiển thị**:
   - Nếu gọi `Page.captureScreenshot` trên một tab có `tab.active === false` và chưa bật screencast, lệnh có thể bị treo chờ frame (`E_CDP_TIMEOUT`). Giải pháp an toàn không cướp OS focus là: tránh gọi `Page.bringToFront`; nếu cần chụp tab nền hoặc giải challenge (`ensureTabAwake`), chỉ dùng `Emulation.setFocusEmulationEnabled` + `Page.setWebLifecycleState` (và khi thật sự cần frame compositor cho challenge/tab cụ thể thì dùng `chrome.tabs.update(id, { active: true })` khi được phép bởi policy mà không bao giờ focus cửa sổ OS).
3. **Clipboard API (`navigator.clipboard.readText/writeText`) và Native OS File Picker**:
   - Web Clipboard API trong trang kiểm tra quyền focus thực ở tầng trình duyệt và có thể từ chối nếu cửa sổ không active; do đó thao tác copy/cut/paste của agent nên đi qua CDP (`Input.dispatchKeyEvent` với `commands: ["selectAll" | "copy" | "paste"]` hoặc `Runtime.evaluate`) kết hợp focus emulation thay vì phụ thuộc OS foreground.

---

### Câu hỏi 5: Bảng quy tắc khuyến nghị (Policy Matrix) cho `preventFocusSteal`

#### Nguyên tắc cốt lõi (Single Source of Truth)
- Cấu hình mặc định trong `lib/config.js`: `preventFocusSteal: true`.
- Mọi đường gọi ngầm (implicit path) trong các tool tự động hóa **tuyệt đối không được** gọi `Page.bringToFront`, `chrome.windows.update(..., { focused: true })`, `chrome.windows.create({ focused: true })`, hoặc tự ý bật `active: true` làm gián đoạn người dùng.
- Chỉ khi thoả mãn điều kiện **Explicit Opt-in** (cấu hình `preventFocusSteal === false`, hoặc tham số lệnh có `focusWindow === true` / `bringToFront === true`, hoặc gọi trực tiếp tool chuyên biệt `activate_window`), hệ thống mới cho phép kích hoạt cửa sổ.
- Mọi vị trí trong mã nguồn có gọi các API nhạy cảm về focus phải đi qua một helper kiểm tra tập trung (ví dụ `focusAllowed(args, cfg)`) và có chú thích `// focus-optin: <lý do>` kèm tham chiếu tới `preventFocusSteal` để pass công cụ kiểm tra tĩnh `scripts/focus-guard.mjs`.

#### Bảng Policy Matrix chi tiết

| Vị trí / Tool / Hành động | API nhạy cảm liên quan | Hành vi khi `preventFocusSteal: true` (Mặc định) | Hành vi khi Opt-in (`focusWindow: true` / `bringToFront: true` / `preventFocusSteal: false`) | Ghi chú thực thi & Static Guard (`scripts/focus-guard.mjs`) |
|---|---|---|---|---|
| **Hàm chuẩn bị tab `P()` (`lib/tools.js`) & `lib/tools/keyboard.js`** | `Page.bringToFront`, `Emulation.setFocusEmulationEnabled`, `Page.setWebLifecycleState` | **Chặn `Page.bringToFront`**. Chỉ gửi `Emulation.setFocusEmulationEnabled({ enabled: true })` và `Page.setWebLifecycleState({ state: "active" })`. | Cho phép gọi `Page.bringToFront` khi `args.focusWindow === true`, `args.bringToFront === true`, hoặc `cfg.preventFocusSteal === false`. | Gắn `// focus-optin:` và kiểm tra `preventFocusSteal` ngay trong hàm `P()`. |
| **`screenshot` / `wait_for` (`lib/tools.js`)** | `Page.bringToFront` | Mặc định `bringToFront = false`. **Không** gọi `Page.bringToFront`; chụp trực tiếp qua `Page.captureScreenshot`. | Chỉ gọi `Page.bringToFront` nếu caller truyền rõ `bringToFront: true` hoặc `focusWindow: true` (hoặc khi `preventFocusSteal === false`). | Đảm bảo default parameter không bao giờ kích hoạt `bringToFront`. |
| **`tabs_open` (`lib/tools/navigation.js`)** | `chrome.tabs.create({ active })`, `chrome.tabs.update(id, { active: true })` | Mở tab hoặc tái sử dụng tab ở chế độ nền (`active: false`), **không** chuyển tab đang xem của người dùng. | Chỉ đặt `active: true` khi `(args.active === true && args.focusWindow === true)` hoặc khi `cfg.preventFocusSteal === false`. | Gắn `// focus-optin:` + kiểm tra `preventFocusSteal`. |
| **`tabs_activate` (`lib/tools/tabs.js`)** | `chrome.tabs.update(id, { active: true })`, `chrome.windows.update(winId, { focused: true })` | Cho phép `chrome.tabs.update(id, { active: true })` (vì bản chất tool là kích hoạt tab), nhưng **chặn `chrome.windows.update(winId, { focused: true })`** để không cướp OS foreground. | Gọi thêm `chrome.windows.update(winId, { focused: true })` chỉ khi `args.focusWindow === true` hoặc `cfg.preventFocusSteal === false`. | Gắn `// focus-optin:` + kiểm tra `preventFocusSteal`. |
| **`activate_window` (`lib/tools-actions.js`)** | `chrome.windows.update(winId, { focused: true })`, `chrome.tabs.update(id, { active: true })` | Tool opt-in tường minh: được phép focus cửa sổ (hoặc tôn trọng cờ điều khiển nếu được truyền), vì người dùng/agent chủ đích gọi `activate_window`. | Kích hoạt tab và đưa cửa sổ lên OS foreground. | Bắt buộc đánh dấu `// focus-optin:` kèm tham chiếu `preventFocusSteal`. |
| **Window state/bounds (`lib/tools/device.js`)** | `chrome.windows.update(winId, { state, left, top, width, height })` | Tool điều khiển thiết bị/cửa sổ tường minh: cho phép thực thi khi tool được gọi trực tiếp, không tự chèn `focused: true`. | Thực thi thay đổi `state` / `bounds` theo yêu cầu của tool. | Đánh dấu `// focus-optin:` kèm tham chiếu `preventFocusSteal`. |
| **CAPTCHA `ensureTabAwake` (`lib/captcha/challenge.mjs`)** | `chrome.tabs.update(id, { active: true })`, `Emulation.setFocusEmulationEnabled`, `Page.setWebLifecycleState` | **Tuyệt đối không gọi `chrome.windows.update({ focused: true })` hay `Page.bringToFront`**. Chỉ đánh thức tab + bật focus emulation & lifecycle `"active"` khi `preventFocusSteal` cho phép hoặc theo cơ chế wake an toàn. | Không bao giờ focus cửa sổ OS trong vòng lặp giải CAPTCHA tự động. | Đã có unit test bảo vệ; cần gắn `// focus-optin:` + tham chiếu `preventFocusSteal` để thoả mãn static guard. |
| **Message `focus_tab` (`background.js`)** | `chrome.tabs.update(id, { active: true })` | Kiểm tra `cfg.preventFocusSteal`: nếu `preventFocusSteal === true` và message không có cờ opt-in (`focusWindow: true` / `force: true`), bỏ qua việc cướp tab. | Khi `preventFocusSteal === false` hoặc có cờ opt-in tường minh, cho phép `chrome.tabs.update(id, { active: true })`. | Gắn `// focus-optin:` + kiểm tra `preventFocusSteal`. |
| **Giao diện người dùng (`popup.js`)** | `chrome.tabs.create` / `chrome.tabs.update` | Do chính người dùng click trực tiếp trên popup (User Gesture), được phép mở/chuyển tab theo thao tác người dùng. | Giữ nguyên hành vi tương tác trực tiếp của người dùng. | Đánh dấu `// focus-optin: user gesture` + tham chiếu `preventFocusSteal` nếu chạm pattern quét của `focus-guard.mjs`. |
