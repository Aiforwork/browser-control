# Phase L — 10-Loop Sequential Cross-OS & Autonomous QA Tester Evolution Log (`v2.26.0`)

> **Quy tắc Nhân quả Tuần tự (`Sequential Causal Loop Constraint`)**:
> Với mọi vòng lặp $n \in [1..9]$ và hằng số $a \ge 0$, **Prompt của Loop $(n + a + 1)$ chỉ được biên soạn SAU KHI Loop $(n + a)$ đã thực thi xong và trả về kết quả thực nghiệm (ảnh chụp thật + điểm thẩm định `audit(mode="ui_ux")` + `audit(mode="auto_qa")`)**.

---

## 1. Kiến trúc Đa Agent Điều Phối (`52 OpenCode Subagents`)

1. **`cross-platform-qa-architect` / `cross-platform-os-engineer`** ([`.opencode/agents/cross-platform-os-engineer.md`](../.opencode/agents/cross-platform-os-engineer.md)):
   - Thiết kế ma trận **25 cấu hình Thiết bị & Hệ điều hành (`OS_DP`)** và **35+ bí danh (`ALIAS_DEV`)** trong [`lib/os-matrix.mjs`](../lib/os-matrix.mjs):
     - **Desktop OS**: Windows 11 (`win11_desktop`, `desktop_fhd`, `laptop`), macOS Sequoia (`macos_sequoia`, `imac_sequoia`), ChromeOS (`chromeos`).
     - **6 Bản phân phối Linux Desktop**: Ubuntu 24.04 LTS (`linux_ubuntu`), Linux Mint 22 (`linux_mint`), Fedora Workstation 41 (`linux_fedora`), Manjaro KDE (`linux_manjaro`), Elementary OS 8 (`linux_elementary`), Zorin OS 17 (`linux_zorin`).
     - **Mobile & Tablet chủ류**: iOS 18 (`iphone_13`, `iphone_15_pro_max`, `iphone_se`), iPadOS 18 (`ipad`, `ipad_pro`), Android 15 (`pixel_8`).
     - **Custom & Next-Gen Mobile OS**: OriginOS 4 (`vivo_v2417a` / `originos`), HarmonyOS 4.2 (`harmonyos`), HarmonyOS NEXT 5.0 (`harmonyos_next` với `OpenHarmony 5.0; ArkWeb/5.0.0.71`).
     - **Privacy & Mobile Linux OS**: GrapheneOS (`grapheneos`), LineageOS 21 (`lineageos`), Ubuntu Touch (`ubuntu_touch` Morph Browser), Sailfish OS 4.6 (`sailfish_os` Jolla).
     - **Feature Phone & Smart TV 10-Foot UI**: KaiOS 3.1 (`kaios` `240×320` D-Pad `inputMode: "dpad"`), LG webOS Smart TV (`lg_webos_tv` `1920×1080` `inputMode: "dpad_10ft"`), Hisense VIDAA OS (`hisense_vidaa_tv` `1920×1080` `inputMode: "dpad_10ft"`).
2. **`autonomous-qa-tester`** ([`.opencode/agents/autonomous-qa-tester.md`](../.opencode/agents/autonomous-qa-tester.md)):
   - Động cơ **`audit(mode="auto_qa")`** (`auditAutoQa` trong [`lib/os-matrix.mjs`](../lib/os-matrix.mjs)) hợp nhất **6 tầng kiểm thử tự động thay thế hoàn toàn Tester thủ công**:
     1. **Cross-OS Multi-Screen Matrix (`os_matrix` — 30% trọng số)**: Quét đồng thời 16–25 hệ điều hành & kích thước màn hình.
     2. **UI/UX Visual Geometry Audit (`ui_ux` — 20% trọng số)**: Phát hiện tràn ngang, cắt chữ, đè phần tử, mục tiêu chạm `< 24×24px`, thang chữ.
     3. **Runtime & Network Diagnostics (`diagnostics` — 20% trọng số)**: Bắt lỗi Console error, Unhandled Promise Rejection, HTTP `4xx/5xx`, ảnh gãy.
     4. **WCAG 2.2 AA Accessibility (`a11y` — 10% trọng số)**: Tương phản màu, nhãn ARIA, cấu trúc heading, thứ tự focus.
     5. **Safe Interactive Monkey & D-Pad/10-Foot Probe (`monkeyInteractiveProbeExpr` + `platformProbeExpr` — 10% trọng số)**: Kiểm tra dead links (`href="#"`), input thiếu nhãn, nút rỗng, điều hướng phím cứng D-Pad trên KaiOS (`240px`) và cỡ chữ/focus ring khoảng cách 3 mét trên Smart TV (`webOS` / `VIDAA`).
     6. **Core Web Vitals & Performance (`performance` — 10% trọng số)**: LCP, CLS, FCP, TTFB.

---

## 2. Nhật ký Nhân quả 10 Vòng Loop (`Loop 1` $\rightarrow$ `Loop 10`)

### Loop 1 (`loopL1`) — Khảo sát Baseline & Khoảng trống Đa Nền Tảng
- **Hành động**: Chạy `capture-loop-ui.mjs loopL1 --tab=tools` trên giao diện `v2.25.0`.
- **Kết quả Thực nghiệm**:
  - `popupAudit.score = 100/100`, `dashAudit.score = 100/100`.
  - Phát hiện khoảng trống: Dropdown thiết bị chỉ có 10 mẫu cơ bản; thiếu 6 bản Linux, HarmonyOS NEXT, OriginOS, GrapheneOS, LineageOS, Ubuntu Touch, Sailfish OS, KaiOS, webOS, VIDAA OS; chưa có nút và engine `Auto-QA Tester` thay thế hoàn toàn Tester.
- **Prompt cho Loop 2 (học từ kết quả Loop 1)**:
  > *"Từ kết quả Loop 1, hãy xây dựng `lib/os-matrix.mjs` chứa đầy đủ 25 cấu hình OS/Device, 8 bộ suite (`os_matrix`, `all_platforms`, `linux_suite`, `alt_mobile_suite`, `tv_suite`) và engine `auditAutoQa`, tích hợp vào `lib/tools-extras.js` & `background.js` mà vẫn giữ dung lượng `lib/*.js` gzip `< 128 KB`."*

### Loop 2 (`loopL2`) — Tích hợp Engine `lib/os-matrix.mjs` & Kiểm tra Gate Gzip Budget
- **Hành động**: Tạo `lib/os-matrix.mjs`, kết nối `emulate(action="device", os=...)` và `audit(mode="os_matrix" | "auto_qa")`, chạy `capture-loop-ui.mjs loopL2 --tab=tools`.
- **Kết quả Thực nghiệm**:
  - Gzip size của `lib/*.js` giảm xuống `127.5 KB / 128.0 KB` (đạt chuẩn gate).
  - Giao diện `popup.html` chưa hiển thị nút `✦ Auto-QA Tester (22+ OS)` và lưới 6 nhóm hệ điều hành (`Mobile`, `Tablet`, `Desktop`, `Linux (6)`, `Alt OS`, `TV/KaiOS`).
- **Prompt cho Loop 3 (học từ kết quả Loop 2)**:
  > *"Từ kết quả Loop 2, hãy nâng cấp `popup.html`, `popup.css`, `popup.js` để bổ sung cặp nút Hero (`✦ Auto-QA Tester (22+ OS)` + `✦ Ma trận Đa Màn Hình`), lưới 6 thẻ Cross-OS Matrix và `<select id="device-preset-select">` phân nhóm `<optgroup>` cho đủ 25 hệ điều hành."*

### Loop 3 (`loopL3`) — Nâng cấp Giao diện 6-Card Cross-OS Matrix & 25-OS Selector
- **Hành động**: Cập nhật `popup.html`, `popup.css`, `popup.js` và chạy `capture-loop-ui.mjs loopL3 --tab=tools --action=auto_qa`.
- **Kết quả Thực nghiệm**:
  - `popupAudit.score = 100/100`, `dashAudit.score = 100/100`.
  - Quan sát trực quan trên ảnh `loopL3-popup-390.png` phát hiện 2 thẻ cuối bị cắt chữ tiêu đề: `Alt Mob...` và `TV & Ka...` khi hiển thị cùng điểm `98/100` trong khung 3 cột hẹp ở `390px`.
- **Prompt cho Loop 4 (học từ kết quả Loop 3)**:
  > *"Từ kết quả ảnh `loopL3-popup-390.png`, hãy rút gọn nhãn tiêu đề 2 thẻ cuối thành `Alt OS` và `TV/KaiOS`, giảm nhẹ padding ngang của `.resp-vp-card` xuống `5px`, đồng thời cập nhật schema MCP (`mcp/src/index.js` & `opencode-chrome-mcp/src/index.js`) để AI Agent gọi được `os_matrix` và `auto_qa`."*

### Loop 4 (`loopL4`) — Khắc phục Cắt chữ Thẻ OS & Đồng bộ MCP Schema
- **Hành động**: Sửa nhãn `Alt OS`, `TV/KaiOS`, đồng bộ MCP schema ở cả 2 repo và chạy `capture-loop-ui.mjs loopL4 --tab=tools --action=auto_qa`.
- **Kết quả Thực nghiệm**:
  - Nhãn `Alt OS` và `TV/KaiOS` hiển thị trọn vẹn 100% không còn dấu `...`.
  - Tuy nhiên `popupAudit.summary.fontScaleCount` tăng lên `6` (do dùng cỡ chữ lẻ `10.5px`) và dòng phụ `Ubuntu · Fedora · ...` bị cắt nhẹ.
- **Prompt cho Loop 5 (học từ kết quả Loop 4)**:
  > *"Từ kết quả Loop 4 (`fontScaleCount: 6` và dòng phụ thẻ Linux dài), hãy chuẩn hóa `.resp-vp-name` và `.resp-vp-badge` về đúng token `var(--fs-xs)` (`11px`) để khôi phục thang chữ 5 bậc (`fontScaleCount <= 5`), rút gọn dòng phụ mặc định thành `Ubuntu · Fedora`, `Harmony · Origin`, `webOS · VIDAA`, và kiểm thử chế độ `os_matrix`."*

### Loop 5 (`loopL5`) — Chuẩn hóa Thang Chữ 5 Bậc & Kiểm thử `os_matrix`
- **Hành động**: Chuẩn hóa CSS về `var(--fs-xs)` và chạy `capture-loop-ui.mjs loopL5 --tab=tools --action=os_matrix`.
- **Kết quả Thực nghiệm**:
  - `popupAudit.score = 100/100`, `fontScaleCount = 5`, `dashAudit.score = 100/100`.
  - Quan sát ảnh `loopL5-popup-390.png` phát hiện `<select id="device-preset-select">` với nhãn `iOS 18: iPhone 13 (375×812)` bị chạm sát mũi tên dropdown (`iOS 18: iPhone 13`) và badge phiên bản vẫn hiện `v2.25.0`.
- **Prompt cho Loop 6 (học từ kết quả Loop 5)**:
  > *"Từ kết quả ảnh `loopL5-popup-390.png`, hãy rút gọn nhãn `<option>` trong `#device-preset-select` thành dạng súc tích (`iPhone 13 · iOS`, `Mate 70 · HarmonyNEXT`, `Ubuntu 24.04 LTS`...) bên trong `<optgroup>` đầy đủ, nâng phiên bản `manifest.json` lên `2.26.0`, và kiểm thử giao diện Sáng (`--theme=light --tab=tools --action=auto_qa`)."*

### Loop 6 (`loopL6`) — Kiểm thử Light Mode (`#f6f8fb`) & Tối ưu Nhãn `<select>`
- **Hành động**: Cập nhật `<option>` trong `popup.html`, nâng `manifest.json` lên `2.26.0`, chạy `capture-loop-ui.mjs loopL6 --theme=light --tab=tools --action=auto_qa`.
- **Kết quả Thực nghiệm**:
  - `popupAudit.score = 100/100`, `dashAudit.score = 100/100`. Dropdown `iPhone 13 · iOS` hiển thị thoáng đãng hoàn hảo.
  - Quan sát ảnh `loopL6-popup-390.png` phát hiện ở chế độ Sáng, nút `#theme-toggle` có chữ `Sáng` (dài hơn chữ `Tối` 8px) làm tiêu đề `.title h1` bị co lại thành `OpenCode Browser Con...`.
- **Prompt cho Loop 7 (học từ kết quả Loop 6)**:
  > *"Từ kết quả ảnh `loopL6-popup-390.png`, hãy thu gọn `gap` của `.head` (`6px`) và `.head-actions` (`4px`) cùng `padding` của `.icon-btn` (`3px 6px`) trong `popup.css` để tiêu đề `OpenCode Browser Control` không bao giờ bị cắt ở bất kỳ theme nào (`Tối`, `Sáng`, `Auto`), cập nhật `#version` thành `v2.26.0`, và kiểm tra tab `Status` cùng khung lỗi ĐỎ `#last-error.error-box`."*

### Loop 7 (`loopL7`) — Kiểm định Tab `Status` & Khung Chẩn đoán Lỗi ĐỎ (`#last-error.error-box`)
- **Hành động**: Tối ưu `.head` / `.head-actions` trong `popup.css`, đặt `v2.26.0` và chạy `capture-loop-ui.mjs loopL7 --tab=status`.
- **Kết quả Thực nghiệm**:
  - `popupAudit.score = 100/100`, `dashAudit.score = 100/100`, `fontScaleCount = 4`.
  - Tiêu đề `OpenCode Browser Control` + `v2.26.0` hiển thị nguyên vẹn, khung `#last-error.error-box` giữ đúng màu ĐỎ (`#281117` nền / `#ef4444` viền / `#fca5a5` chữ).
  - Phát hiện cơ hội cải tiến ở tab `Trace`: Trình xuất Playwright (`oc:trace-export`) trong `background.js` cần sinh mã tự động cho cả lệnh `emulate` đa hệ điều hành (`harmonyos_next`, `kaios`, `webos`) và `audit(mode="auto_qa")`.
- **Prompt cho Loop 8 (học từ kết quả Loop 7)**:
  > *"Từ kết quả Loop 7, hãy nâng cấp bộ sinh mã Playwright (`oc:trace-export` trong `background.js`) để tự động chuyển các bước `emulate` (thiết bị/hệ điều hành) và `audit` (`auto_qa` / `os_matrix`) thành lệnh `await page.setViewportSize(...)` và `expect(...).toBe(true)`, sau đó kiểm thử tab `Trace` (`loopL8 --tab=trace`)."*

### Loop 8 (`loopL8`) — Nâng cấp Trace & Replay Studio với Multi-OS Playwright Codegen
- **Hành động**: Nâng cấp `oc:trace-export` trong `background.js` và chạy `capture-loop-ui.mjs loopL8 --tab=trace`.
- **Kết quả Thực nghiệm**:
  - `popupAudit.score = 100/100`, `dashAudit.score = 100/100`, `fontScaleCount = 4`.
  - Khung `#trace-replay-out` hiển thị rõ kịch bản Playwright `cross-os-auto-qa` với `harmonyos_next (416×900)` và `audit:auto_qa`.
- **Prompt cho Loop 9 (học từ kết quả Loop 8)**:
  > *"Từ kết quả Loop 8, hãy kiểm thử tab `Baselines` với các mẫu Visual Baseline đa hệ điều hành (`HarmonyOS NEXT`, `Ubuntu 24.04`, `LG webOS TV`) và thực hiện `--reload` để nạp lại toàn bộ Service Worker của Chrome Extension thật lên phiên bản `v2.26.0`."*

### Loop 9 (`loopL9`) — Reload Live Extension `v2.26.0` & Kiểm định Tab `Baselines`
- **Hành động**: Chạy `capture-loop-ui.mjs loopL9 --tab=baselines --reload`.
- **Kết quả Thực nghiệm**:
  - Service Worker của Chrome Extension thật đã reload và kết nối lại vào Bridge ở phiên bản `v2.26.0`.
  - `popupAudit.score = 100/100`, `dashAudit.score = 100/100`.
  - Quan sát ảnh `loopL9-popup-390.png` thấy tên baseline `harmonyos-next-416` (18 ký tự) hơi dài nên bị cắt nhẹ thành `harmonyos-next-4...` ở cột giữa của bảng 390px.
- **Prompt cho Loop 10 (học từ kết quả Loop 9)**:
  > *"Từ kết quả ảnh `loopL9-popup-390.png`, hãy chuẩn hóa tên baseline thành `harmony-next-416` (16 ký tự, không bị cắt), đồng bộ toàn bộ thiết kế `v2.26.0` (2 nút Hero `✦ Auto-QA Tester (22+ OS)` + `✦ Ma trận Đa Màn Hình` và lưới 6 thẻ Cross-OS Matrix) lên DrawSI (`http://127.0.0.1:5173/?doc=doc_ee6870014fca4475aba3`) qua `@drawsi/mcp`, sau đó chụp bộ ảnh chứng cứ cuối cùng (`loopL10-popup-390.png`, `loopL10-dashboard-1360.png`, `drawsi-mcp-canvas.png`)."*

### Loop 10 (`loopL10`) — Đồng bộ DrawSI MCP (`rev 11`) & Nghiệm thu Toàn diện `100/100`
- **Hành động**:
  - Chạy `design-in-drawsi-mcp.ts` cập nhật tài liệu DrawSI `doc_ee6870014fca4475aba3` lên `rev 11`.
  - Chạy `capture-loop-ui.mjs loopL10 --tab=tools --action=auto_qa` và `screenshot-drawsi.mjs`.
- **Kết quả Thực nghiệm**:
  - **Popup (`390×820`)**: `uiUxScore = 100/100` (`overflow = 0`, `clipped = 0`, `overlap = 0`, `tinyTarget = 0`, `fontScaleCount = 5`).
  - **Dashboard (`1360×920`)**: `uiUxScore = 100/100` (`overflow = 0`, `clipped = 0`, `overlap = 0`, `tinyTarget = 0`, `fontScaleCount = 4`).
  - **DrawSI Canvas (`1440×900`)**: Hiển thị đầy đủ 4 Artboard `OpenCode Browser Control v2.26 — Cross-OS Auto-QA Tester (22+ OS)` đã lưu lên cloud (`rev 11`).
