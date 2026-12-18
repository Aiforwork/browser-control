# Phase H Research: 4-Layer Root-Cause Error Diagnostics, Multi-Mode Structured Extraction & Unified QA Flight Recorder (`v2.22.0`)

**Author**: UI/UX & Browser Extension Product Architecture Research  
**Target Release**: `v2.22.0`  
**Status**: Research & Architecture Specification  
**Related Files**: [`lib/errors.js`](file:///D:/Tools/opencode-chrome-extension/lib/errors.js), [`lib/last-error.js`](file:///D:/Tools/opencode-chrome-extension/lib/last-error.js), [`lib/popup-helpers.js`](file:///D:/Tools/opencode-chrome-extension/lib/popup-helpers.js), [`lib/tools.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools.js), [`lib/auth.js`](file:///D:/Tools/opencode-chrome-extension/lib/auth.js), [`lib/tools-extras.js`](file:///D:/Tools/opencode-chrome-extension/lib/tools-extras.js), [`popup.html`](file:///D:/Tools/opencode-chrome-extension/popup.html), [`popup.css`](file:///D:/Tools/opencode-chrome-extension/popup.css), [`popup.js`](file:///D:/Tools/opencode-chrome-extension/popup.js), [`background.js`](file:///D:/Tools/opencode-chrome-extension/background.js)

---

## 1. Executive Summary

Following the delivery of 9-archetype challenge solving, CDP stealth/anti-fingerprint emulation, and Android `MotionEvent` biometric touch physics in `v2.21.0` (Phase G), **Phase H (`v2.22.0`)** addresses three high-leverage developer experience and autonomous agent productivity requirements:

1. **4-Layer Root-Cause Error Diagnostics & Error History Ring Buffer (`lib/errors.js`, `lib/last-error.js`, `popup.*`)**:
   - Currently, [`LastErrorStore`](file:///D:/Tools/opencode-chrome-extension/lib/last-error.js#L1-L4) and [`#last-error`](file:///D:/Tools/opencode-chrome-extension/popup.html#L155-L165) store only a single flat `{ code, message, hint }` record. When an error occurs (such as `ws error` when the local MCP bridge is not listening on `ws://127.0.0.1:18760`, `E_STALE_REF` after a SPA re-render, or `E_REF_NOT_FOUND` on a missing selector), the user/agent sees *what* failed (`message`) and a brief tip (`hint`), but lacks:
     - **Technical Root Cause (`why`)**: *Why* the error occurred under the hood (e.g., TCP connection refused on `127.0.0.1:18760` because the MCP server process is stopped vs. token handshake rejection vs. DOM node detached during React hydration).
     - **Structured Diagnostic Context (`details`) & Recent Error Ring Buffer (`history`)**: Collapsible JSON context (target selector, fuzzy candidate suggestions, tabId, URL, attempt count) and the last $N=20$ errors so transient failures are not overwritten by subsequent errors.
     - **High-Contrast Red Diagnostic UI**: Keeping the unmistakable red alert aesthetic (`#last-error.error-box`) while presenting a structured 4-layer card with one-click **Copy JSON** and collapsible **Chi tiết kỹ thuật & Lịch sử lỗi (`history`)**.
2. **Deterministic Multi-Mode Page Extraction in `read_text` (`mode: "text" | "markdown" | "tables" | "links" | "forms" | "structured"`)**:
   - Inspired by `Crawl4AI`, `ReaderLM`, `Stagehand extract`, and `Defuddle`, agents frequently need clean Markdown, parsed HTML `<table>` / ARIA grid matrices, deduplicated hyperlinks with context, form field schemas, or `JSON-LD` / OpenGraph / meta tags without paying LLM token overhead on raw HTML or writing ad-hoc `evaluate` scripts.
3. **Unified QA Flight Recorder & Page Health Inspector (`audit { mode: "diagnostics" }`)**:
   - Inspired by Chrome DevTools Issues Panel, Sentry Breadcrumbs, and Browser-Use Flight Recorder, QA agents need a single call (`audit { mode: "diagnostics" }`) that correlates console errors/warnings, uncaught page exceptions, failed network requests (`4xx`/`5xx`/aborted/CORS), broken images (`naturalWidth === 0`), and invalid ARIA/form states into a prioritized `0..100` health score and actionable findings list.

---

## 2. Benchmark Analysis Across Industry Tools

### 2.1 4-Layer Root-Cause Error Architecture (Playwright Trace Viewer, Rust & Elm Compiler Diagnostics, Chrome DevTools)

We compared how best-in-class developer tools structure error reporting:

| Layer | Playwright Inspector / Trace Viewer | Rust / Elm Compiler Diagnostics | OpenCode Phase H (`v2.22.0`) `#last-error` & `ToolError` |
| :--- | :--- | :--- | :--- |
| **Layer 1: Error Code & Headline (`title` + `detail`)** | Call log badge (`TimeoutError: locator.click`) + duration | `error[E0382]: borrow of moved value` | High-contrast red header badge (`E_REF_NOT_FOUND · rpc · #42`) + primary error message (`#last-error-message`). |
| **Layer 2: Technical Root Cause (`why`)** | Call log sub-steps showing *why* actionability failed (`element is outside viewport`, `intercepted by <div class="modal">`) | Secondary span explaining *why* the borrow failed (`value moved here because type does not implement Copy`) | Dedicated **`Nguyên nhân gốc (Why):`** block (`#last-error-why`) derived automatically by `inferErrorWhy(code, message, details, source)` or explicit `opts.why`. |
| **Layer 3: Actionable Remediation (`hint`)** | Suggested locator or `force: true` hint | `help: consider cloning the value` | Dedicated **`Cách khắc phục (Fix):`** block (`#last-error-hint`) with step-by-step recovery commands. |
| **Layer 4: Diagnostic Context & History (`details` + `history`)** | Collapsible Call / Console / Network tabs | `--explain E0382` extended trace | Collapsible `<details id="last-error-details-wrap">` showing redacted JSON `details` (fuzzy selector `suggestions`, `tabId`, `frame`, `attempts`) + recent error ring buffer (`LastErrorStore.history()`, max 20 entries) + `#copy-error` button. |

#### Root-Cause Inference Matrix (`inferErrorWhy` in `lib/errors.js`)
Every error code and transport failure maps to a precise technical root cause (`why`) when not explicitly supplied by the caller:

| Error Code / Source | Technical Root Cause (`why`) | Actionable Remediation (`hint`) |
| :--- | :--- | :--- |
| `ws` / `ws error` / `connect_error` | WebSocket client trong Service Worker không mở được kết nối TCP tới MCP Bridge (`ws://127.0.0.1:18760`), thường do tiến trình `opencode-chrome-mcp` chưa chạy, sai cổng, hoặc bị tường lửa nội bộ chặn. | Khởi động MCP server (`npx opencode-chrome-mcp` hoặc kiểm tra cấu hình MCP trong IDE), xác nhận cổng `18760` đang LISTEN rồi bấm **Kết nối lại**. |
| `E_NEED_SNAPSHOT` | Client chưa gọi `snapshot` trên tab hiện tại hoặc bảng ánh xạ ref trong bộ nhớ đã bị xoá sau khi chuyển trang. | Gọi `snapshot` (hoặc `find`) trước để đánh chỉ mục cây AX/DOM và nhận `ref` mới (`e1`, `e2`…). |
| `E_STALE_REF` | Phần tử DOM gắn với `ref` đã bị gỡ khỏi cây tài liệu (SPA re-render, React/Vue hydration) hoặc `pageEpoch` đã tăng do điều hướng trang. | Gọi lại `snapshot` (hoặc bật `selfHeal: true` / `confirmRetry: true` trên `click`/`type`) để tự động định vị lại phần tử. |
| `E_REF_NOT_FOUND` | Không tìm thấy phần tử nào trên DOM khớp với `ref`, `selector`, hoặc `frame` được yêu cầu (có thể selector viết sai ID/class hoặc nằm trong iframe/Shadow DOM khác). | Kiểm tra danh sách gợi ý `details.suggestions`, dùng `find` theo `role`/`text`, hoặc truyền `frame: "f1"` nếu phần tử nằm trong iframe. |
| `E_AMBIGUOUS` | Truy vấn định vị hoặc tự phục hồi (`selfHeal`) khớp với nhiều hơn 1 phần tử tương tác nên bị chặn để tránh click nhầm. | Thu hẹp điều kiện tìm kiếm bằng `selector` cụ thể hơn, truyền thêm `healRole` + `healName`, hoặc chọn đúng `ref` từ `snapshot`. |
| `E_DEBUGGER_BUSY` | API `chrome.debugger` bị từ chối vì một phiên DevTools hoặc extension khác đang giữ kết nối gỡ lỗi độc quyền trên tab này. | Đóng cửa sổ Chrome DevTools trên tab mục tiêu hoặc bấm **Release** trên thanh trạng thái rồi thử lại. |
| `E_BLOCKED_PAGE` | Trình duyệt cấm gắn `chrome.debugger` vào các trang đặc quyền (`chrome://`, `edge://`, `coccoc://`, `chrome-extension://`, Chrome Web Store). | Mở hoặc chuyển sang một tab `http://` hoặc `https://` thông thường trước khi gọi tool. |
| `E_TAB_LEASED` | Tab mục tiêu đang bị khoá độc quyền (`lease`) bởi một `clientId` khác để chống xung đột đa tác tử (multi-agent). | Chờ lease hết hạn, dùng tab khác, hoặc giải phóng lease trong tab **Leases** của Popup Control Center. |
| `E_POLICY_DENIED` | Hành động hoặc origin mục tiêu nằm trong danh sách chặn (`deniedActions` / `allowedOrigins`) của bộ lọc Policy trong Service Worker. | Mở tab **Policy** trong Popup Control Center để kiểm tra/cập nhật quy tắc hoặc dùng nút **Dry-run**. |
| `E_CONFIRM_REQUIRED` | Hành động thuộc nhóm nhạy cảm/phá huỷ (`destructive` hoặc khớp `confirmActions`) nhưng lời gọi tool thiếu cờ xác nhận `confirm: true`. | Kiểm tra kỹ tham số an toàn rồi gọi lại tool kèm `confirm: true`. |
| `E_DIALOG_OPEN` | Trang web đang mở hộp thoại JavaScript đồng bộ (`alert`, `confirm`, `prompt`, `beforeunload`) làm đóng băng luồng chính và chặn CDP input. | Gọi `handle_dialog { accept: true }` (hoặc bật **Tự đóng dialog JS** trong cấu hình) để giải phóng luồng trang. |
| `E_NOT_INTERACTIVE` | Phần tử tồn tại trong DOM nhưng không thể nhận tương tác chuột/phím (bị ẩn `display:none`/`visibility:hidden`, kích thước `0x0`, `disabled`/`readOnly`, hoặc bị phần tử khác che khuất). | Cuộn phần tử vào viewport, đóng overlay che khuất bằng `solve_challenge { dismissOverlays: true }`, hoặc bỏ trạng thái `disabled`. |
| `E_CDP_TIMEOUT` / `E_TIMEOUT` | Lệnh CDP hoặc điều kiện chờ (`wait_for` / `navigate`) vượt quá thời gian `timeoutMs` mà trang chưa phản hồi hoặc luồng JS bị treo. | Tăng `timeoutMs`, kiểm tra tab có đang bị treo vòng lặp JS hay request mạng chậm bằng `audit { mode: "diagnostics" }`. |

---

### 2.2 Multi-Mode Deterministic Page Extraction (`read_text` Modes)

We benchmarked `Crawl4AI`, `Jina Reader (ReaderLM)`, `Stagehand extract`, and `Defuddle` to design a zero-dependency, in-page deterministic extraction engine inside `read_text`:

1. **`mode: "text"` (Default — Backward Compatible)**:
   - Preserves 100% of existing `read_text` behavior (plain innerText or shadow-DOM text walk + `elementInfo` inspection when `elementInfo: true`, `attribute: "*"`, or `x`/`y` are passed).
2. **`mode: "markdown"`**:
   - Converts the target subtree (`selector` or `document.body`) into clean, LLM-ready GitHub-Flavored Markdown:
     - Headings `<h1>`–`<h6>` → `#`–`######`
     - Links `<a href>` → `[label](resolvedUrl)`
     - Lists `<ul>`/`<ol>`/`<li>` → `- ` / `1. `
     - Code blocks `<pre><code>` → fenced ```` ``` ```` blocks, inline `<code>` → `` `code` ``
     - Bold/strong `<b>`/`<strong>` → `**text**`, italic `<i>`/`<em>` → `*text*`
     - Tables `<table>` → Markdown pipe tables (`| Col 1 | Col 2 |`)
     - Skips hidden elements, `<script>`, `<style>`, `<noscript>`, `<svg>`, and nav/footer noise when `mainOnly: true`.
3. **`mode: "tables"`**:
   - Extracts all visible `<table>` and `[role="table"]` / `[role="grid"]` elements into structured JSON objects:
     `{ index, id, caption, headers: string[], rows: string[][], rowCount, colCount, selector }`.
4. **`mode: "links"`**:
   - Extracts deduplicated visible hyperlinks (`<a href>`, `[role="link"]`) with resolved absolute URL, anchor text, `rel`, `target`, `isExternal` (`origin !== location.origin`), and `selector`.
5. **`mode: "forms"`**:
   - Extracts all `<form>` containers (plus ungrouped inputs) with `{ id, name, action, method, selector, fields: [{ name, id, type, tag, label, placeholder, required, disabled, value, selector }] }`.
6. **`mode: "structured"`**:
   - Extracts machine-readable page metadata in one shot:
     - `jsonLd`: parsed `<script type="application/ld+json">` objects
     - `openGraph`: `og:*` and `twitter:*` meta properties
     - `meta`: `title`, `description`, `canonical`, `robots`, `author`, `keywords`, `lang`
     - `headings`: outline of `h1`–`h6` (`[{ level, text, id }]`)
     - `tablesCount`, `linksCount`, `formsCount` summary counts.

---

### 2.3 Unified QA Flight Recorder & Page Health Inspector (`audit { mode: "diagnostics" }`)

Modern web applications fail silently via background 500 API responses, CORS blocks, uncaught Promise rejections, broken image URLs, or invalid form states. Adding `mode: "diagnostics"` to `audit` correlates 5 telemetry streams in a single call:

1. **Console Errors & Warnings (`cdp.getConsole(tabId)`)**:
   - Filters captured console entries where `level === "error"` or `level === "warning"`, grouping duplicates and keeping source URL + line number.
2. **Failed & Slow Network Requests (`cdp.getRequests(tabId)`)**:
   - Identifies requests with HTTP status $\ge 400$ (`4xx` client errors, `5xx` server errors), status `0` / aborted / failed requests, and slow requests.
3. **DOM & Media Integrity (In-Page Collector)**:
   - **Broken Images**: `<img>` elements with `complete === true && naturalWidth === 0` and non-empty `src`.
   - **Empty / Broken Links**: `<a>` elements with missing `href`, `javascript:void(0)` dead links without click handlers, or unlabelled interactive controls.
   - **Form Validation Failures**: Controls matching `:invalid` or `[aria-invalid="true"]` with their browser `validationMessage`.
4. **Runtime Health & Navigation Timing**:
   - Document `readyState`, active modal/overlay blockers, and `performance.now()` / navigation error states.
5. **Composite Health Score (`0..100`) & Prioritized Findings**:
   - Starts at `100`, deducting weighted points for console errors (`-8` each, max `-35`), `5xx`/network failures (`-10` each, max `-35`), `4xx` responses (`-5` each, max `-20`), broken images (`-4` each, max `-15`), and invalid form fields (`-3` each, max `-10`).
   - Returns `{ score, status: "healthy" | "degraded" | "critical", counts, consoleErrors, failedRequests, brokenImages, invalidFields, findings }`.

---

## 3. Gzip Size-Budget Impact Analysis (`scripts/gate.mjs` Gate 7)

- Current `lib/*.js` gzip size is **`117.7 KB / 128.0 KB`** (`10.3 KB` headroom).
- Phase H adds:
  - `inferErrorWhy`, `why` field on `ToolError`, and ring buffer `history` + `details` in `lib/errors.js` + `lib/last-error.js` (`~0.8 KB` gzip).
  - Multi-mode `read_text` extractor (`markdown`, `tables`, `links`, `forms`, `structured`) in `lib/auth.js` / `lib/tools.js` (`~1.1 KB` gzip).
  - `audit { mode: "diagnostics" }` in `lib/auth.js` + `lib/tools-extras.js` (`~0.7 KB` gzip).
  - `formatDiagnosticsSummary` and upgraded `formatLastError` in `lib/popup-helpers.js` (`~0.4 KB` gzip).
- Estimated post-Phase H `lib/*.js` gzip size: **`~120.7 KB / 128.0 KB`** (well below the `128.0 KB` ceiling, with largest file `< 56 KB` raw vs `64.0 KB` limit).
