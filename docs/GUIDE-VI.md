# OpenCode Chrome Extension (`v2.42.0`) — Toàn Tập Tài Liệu Hướng Dẫn Toàn Diện (Bản Tiếng Việt)

> **Cập nhật 2.42.0 chỉ cho trình duyệt:** 100 handler nội bộ đi qua năm tool MCP đa hợp; memory companion là gói riêng. Xem [release notes](../CHANGELOG.md) về snapshot và trích xuất có giới hạn, [kết nối MCP](MCP-CONNECT.md) và [performance trace](PERF-TRACE.md). Các mô tả tính năng cũ bên dưới không phải số đo benchmark hay tiết kiệm token mới của bản này.

> **Cẩm Nang Toàn Tập Về Tiện Ích Điều Khiển Trình Duyệt Chuẩn AGI Tiết Kiệm Token, 30/30 Tính Năng Tự Hành (`F01`–`F30`), 100 Công Cụ Trình Duyệt, Tương Tác Sinh Trắc Học Như Người Thật, Và Kiến Trúc Cây Phân Cấp 3 Tầng (`ContextCraft` 5-trong-1).**
>
> 🌐 **Cổng Tài Liệu Web Tương Tác (Interactive Docs Portal):** Mở trực tiếp file [`docs/index.html`](./index.html) trên Chrome để trải nghiệm giao diện 3 cột chuẩn VS Code Docs + Claude Code Docs + ChatGPT Learn, chuyển đổi **🇻🇳 Tiếng Việt / 🇬🇧 English** chỉ với 1 cú nhấp chuột và tìm kiếm tức thì bằng phím tắt `Ctrl+K`.
> 🇬🇧 **English Documentation:** Read the complete English Edition at [`docs/GUIDE-EN.md`](./GUIDE-EN.md).

---

## Mục Lục Toàn Tập

1. [Chương 1 — Tổng Quan & Triết Lý Thiết Kế Cốt Lõi](#chương-1--tổng-quan--triết-lý-thiết-kế-cốt-lõi)
2. [Chương 2 — Cài Đặt & Khởi Động Nhanh Trong 5 Phút](#chương-2--cài-đặt--khởi-động-nhanh-trong-5-phút)
3. [Chương 3 — Giao Diện AI Studio Ghim Phải & Trung Tâm Điều Khiển Popup](#chương-3--giao-diện-ai-studio-ghim-phải--trung-tâm-điều-khiển-popup)
4. [Chương 4 — Từ Điển Toàn Tập 30/30 Tính Năng AGI (`F01`–`F30`)](#chương-4--từ-điển-toàn-tập-3030-tính-năng-agi-f01f30)
5. [Chương 5 — Tài Liệu Tham Chiếu Toàn Bộ 100 Công Cụ Trình Duyệt & JSON-RPC 2.0](#chương-5--tài-liệu-tham-chiếu-toàn-bộ-97-công-cụ-trình-duyệt--json-rpc-20)
6. [Chương 6 — Kiến Trúc Cây Phân Cấp 3 Tầng & Nén AST `ContextCraft` (`M01`–`M08`)](#chương-6--kiến-trúc-cây-phân-cấp-3-tầng--nén-ast-contextcraft-m01m08)
7. [Chương 7 — Chuyên Sâu: Điều Khiển Sinh Trắc Học Người Thật (`M03`) & Office Online (`M07`)](#chương-7--chuyên-sâu-điều-khiển-sinh-trắc-học-người-thật-m03--office-online-m07)
8. [Chương 8 — Kiến Trúc Bảo Mật, Quản Trị Chính Sách & 12 Cổng Chất Lượng Tự Động](#chương-8--kiến-trúc-bảo-mật-quản-trị-chính-sách--12-cổng-chất-lượng-tự-động)
9. [Chương 9 — Xử Lý Sự Cố, Phím Tắt & Sổ Tay Bài Học Kinh Nghiệm (`LL-*`)](#chương-9--xử-lý-sự-cố-phím-tắt--sổ-tay-bài-học-kinh-nghiệm-ll-)

---

## Chương 1 — Tổng Quan & Triết Lý Thiết Kế Cốt Lõi

**OpenCode Chrome Extension (`v2.42.0`)** là tiện ích mở rộng trình duyệt chuẩn Chrome Manifest V3 không phụ thuộc thư viện ngoài (zero-dependency) kết hợp cùng cầu nối giao thức **Model Context Protocol (MCP)**. Khác hoàn toàn với các công cụ tự động hóa trình duyệt truyền thống (như Playwright hay Puppeteer vốn phải khởi tạo một trình duyệt trắng tách biệt, dễ bị phát hiện bot và ngốn tới 80.000+ token HTML mỗi lượt), **OpenCode điều khiển trực tiếp phiên trình duyệt thật đang đăng nhập sẵn của bạn** (`Chrome`, `Edge`, `Brave`, `Vivaldi`) với quỹ đạo chuột/phím sinh trắc học như người thật và **tiết kiệm tới 90–95% lượng token**.

### 1.1 Bốn Trụ Cột Đột Phá So Với Công Cụ Truyền Thống

| Trụ Cột | Công Cụ Truyền Thống (Playwright / Cào DOM Thô) | OpenCode Chrome Extension (`v2.42.0`) |
|---|---|---|
| **Phiên Đăng Nhập Thật (Real Session)** | Mở trình duyệt trống mới; mất sạch Cookie, phiên SSO doanh nghiệp, Passkey; bật cờ `navigator.webdriver = true` khiến web chặn ngay. | Gắn trực tiếp vào **các tab đang mở và đã đăng nhập sẵn** của bạn qua `chrome.debugger` (CDP `1.3`) với `navigator.webdriver = false`. |
| **Tiết Kiệm Token Tối Đa (Low-Token AGI)** | Ném toàn bộ mã nguồn DOM HTML (`50.000–120.000` token/trang) hoặc ảnh chụp màn hình nặng nề vào LLM ở mỗi bước. | **Đánh nhãn Set-of-Mark (`fXeY`) siêu gọn** (`~800–1.500` token) + **Luồng Zero-Token Fast Path** (`0 token LLM` cho 30 lệnh `/f1`..`/f30`) + **So khớp vi sai ngữ cảnh `F24`**. |
| **Tương Tác Như Người Thật (Human Biometrics)** | Click tọa độ tức thời (`element.click()`) hoặc di chuột đường thẳng khiến Cloudflare Turnstile, reCAPTCHA, hCaptcha, và ứng dụng Canvas từ chối. | **Quỹ đạo chuột đường cong Cubic Bezier**, **Luật Fitts dừng ngắm mục tiêu (`120–280ms`)**, **Rung tay sinh lý học Gaussian (`1.5px`)**, và **Nhịp gõ phím cặp ký tự (Digram Cadence)** ở tầng phần cứng CDP. |
| **Kỹ Thuật Ngữ Cảnh (Context Engineering)** | Quăng toàn bộ hàng trăm file code vào 1 prompt gây hiện tượng *"Context Rot"* (loãng sự chú ý / quên đoạn giữa). | **Cây Phân Cấp 3 Tầng 5-trong-1** (`Bước 1 Kiến trúc -> Bước 2 Phạm vi Module -> Bước 3 Nút Kịch bản Hoare/BDD`) + **Nén AST 4 Mức `ContextCraft` (`TREE`/`SIGS`/`SKEL`/`FULL`)**. |

### 1.2 Sơ Đồ Kiến Trúc Tổng Thể Hệ Thống

```mermaid
flowchart LR
    subgraph IDE["Bề Mặt AI Agent / IDE"]
        CC["Claude Code / OpenCode CLI"]
        CUR["Cursor / VS Code MCP"]
        CHAT["Khung Chat AI Studio Ghim Phải\n(lib/ai-studio.mjs)"]
    end

    subgraph Bridge["Cầu Nối MCP & WebSocket Nội Bộ"]
        MCP["opencode-chrome-mcp\n(7 Công Cụ MCP Đa Hợp)"]
        WS["Cầu Nối WebSocket\nws://127.0.0.1:18760\n(Xác Thực HMAC + Chặn Origin Lạ)"]
    end

    subgraph MV3["Tiện Ích Chrome MV3 (background.js)"]
        DISP["Bộ Điều Phối RPC & Khóa Lease Đa Agent\n(lib/dispatch.js • lib/leases.js)"]
        TOOLS["100 Công Cụ Điều Khiển Trình Duyệt\n(lib/tools.js • lib/tools-actions.js)"]
        AGI["30/30 Kỹ Năng AGI Tự Hành (F01–F30)\n(Luồng 0-Token + Đa Model AI)"]
        CDP["Bộ Ghép Kênh CDP 1.3\n(lib/cdp.js • Tự Động Xuyên OOPIF)"]
    end

    subgraph Browser["Các Tab Trình Duyệt Thật Đang Mở"]
        WEB["Mọi Website / SPA / Shadow DOM"]
        BOT["Cloudflare / reCAPTCHA / Mã 2FA TOTP"]
        OFFICE["Word Online (.docx) • PowerPoint (.pptx)\nGoogle Docs • Canva"]
    end

    CC --> MCP --> WS --> DISP
    CUR --> MCP
    CHAT --> AGI --> TOOLS
    DISP --> TOOLS --> CDP
    CDP --> WEB
    CDP --> BOT
    CDP --> OFFICE
```

---

## Chương 2 — Cài Đặt & Khởi Động Nhanh Trong 5 Phút

### 2.1 Yêu Cầu Hệ Thống
- **Node.js**: Phiên bản `v20.11.0` trở lên (kiểm tra bằng lệnh `node --version`).
- **Trình duyệt**: Google Chrome `v116+`, Microsoft Edge `v116+`, Brave, hoặc Vivaldi.

### 2.2 Bước 1: Cài Đặt Tiện Ích Lên Trình Duyệt Chrome (Load Unpacked)
1. Mở thư mục dự án tại `d:\Tools\opencode-chrome-extension`.
2. Mở trình duyệt Chrome và truy cập địa chỉ `chrome://extensions`.
3. Bật công tắc **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
4. Nhấn nút **Tải tiện ích đã giải nén (Load unpacked)** ở góc trên bên trái và chọn thư mục:
   ```text
   d:\Tools\opencode-chrome-extension
   ```
5. Nhấn biểu tượng chiếc ghim (Pin) trên thanh công cụ Chrome để ghim **OpenCode Browser Control (`v2.42.0`)** ra ngoài.

### 2.3 Bước 2: Kết Nối Máy Chủ MCP (`opencode-chrome-mcp`) Với IDE / AI Agent

Sao chép cấu hình tương ứng với công cụ lập trình AI bạn đang sử dụng để kết nối toàn bộ **100 công cụ trình duyệt** qua cầu nối WebSocket nội bộ (`ws://127.0.0.1:18760`):

#### Tùy Chọn A — Claude Code (`claude_desktop_config.json` hoặc `.mcp.json`)
```json
{
  "mcpServers": {
    "opencode-chrome": {
      "command": "node",
      "args": ["D:/path/to/opencode-browser-control/mcp/launcher.mjs"],
      "env": {
        "OPENCODE_CHROME_HOST": "127.0.0.1",
        "OPENCODE_CHROME_PORT": "18760"
      }
    }
  }
}
```

#### Tùy Chọn B — Cursor / VS Code (`.cursor/mcp.json` hoặc `.vscode/mcp.json`)
```json
{
  "mcpServers": {
    "opencode-chrome": {
      "command": "node",
      "args": ["D:/path/to/opencode-browser-control/mcp/launcher.mjs"]
    }
  }
}
```

#### Tùy Chọn C — OpenCode CLI (`opencode.json`)
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "opencode-chrome": {
      "type": "local",
      "command": ["node", "D:/path/to/opencode-browser-control/mcp/launcher.mjs"],
      "enabled": true
    }
  }
}
```

### 2.4 Bước 3: Kiểm Chứng Kết Nối & Chạy Lệnh AGI Đầu Tiên (`0 Token`)
1. Nhấp vào biểu tượng **OpenCode** trên thanh công cụ Chrome (hoặc nhấn tổ hợp phím `Shift+Alt+O` trên bất kỳ trang web nào) để mở **Khung Chat AI Studio Ghim Bên Phải**.
2. Gõ lệnh `/agi` hoặc `/f5` vào ô nhập liệu và nhấn `Enter`:
   - `/agi`: Hiển thị ngay bảng **Ma Trận 30/30 Tính Năng AGI Đang Hoạt Động** (`activeCount: 30, roadmapCount: 0`) mà không tốn bất kỳ token LLM nào (`0 LLM tokens`).
   - `/f5`: Thực thi kỹ năng **Xác Thực Chống Bot & CAPTCHA Tự Động** với quỹ đạo chuột đường cong Cubic Bezier và thời gian dừng ngắm theo Luật Fitts.

---

## Chương 3 — Giao Diện AI Studio Ghim Phải & Trung Tâm Điều Khiển Popup

OpenCode cung cấp 2 giao diện điều khiển đồng bộ chặt chẽ với nhau:
1. **Trung Tâm Điều Khiển Popup (`popup.html` / `popup.js`)**: Bàn làm việc kỹ thuật gồm 6 tab chuyên biệt khi nhấp vào biểu tượng tiện ích trên thanh công cụ (`Overview`, `AI Studio`, `Visual QA`, `Recorder`, `Capabilities`, `Settings`).
2. **Khung Chat AI Studio Ghim Cạnh Phải (`lib/ai-studio.mjs`)**: Thanh bên rộng `380px` mang phong cách ChatGPT Side-Panel được ghim cố định vào mép phải trang web (`margin-right: 380px`), giúp bạn vừa trò chuyện, ra lệnh cho AI vừa quan sát toàn bộ 100% nội dung trang web mà không bị che khuất.

### 3.1 So Sánh Chế Độ `Chat Mode` và `Work Mode`

| Chế Độ | Nhãn Hiển Thị | Cơ Chế Hoạt Động & Tình Huống Sử Dụng Tốt Nhất |
|---|---|---|
| **Chế Độ Trò Chuyện (Chat Mode)** | `💬 Chat` | Đọc ngữ cảnh trang hiện tại (hoặc các tab được gắn thẻ `@tab`) để trả lời câu hỏi, tóm tắt tài liệu, trích xuất bảng biểu, hoặc nháp nội dung mà không tự ý bấm nút làm thay đổi trang web. |
| **Chế Độ Thực Thi Tự Hành (Work Mode)** | `⚡ Work` | Vòng lặp Agent đa bước: chụp cây khả năng tiếp cận AXTree + nhãn `fXeY`, lập kế hoạch mục tiêu con (`F25`), điều khiển chuột/phím phần cứng CDP, chờ DOM ổn định (`lib/settle.js`), và tự động phục hồi nếu giao diện đổi selector (`F15`). |

### 3.2 Kho Khóa API Đa Nhà Cung Cấp & Đổi Model AI Tức Thì (`F07`)

Bạn có thể lưu khóa API an toàn trong hộp thoại **🔑 Key Settings** (chỉ lưu cục bộ trong `chrome.storage.local` của trình duyệt) hoặc chuyển đổi nóng giữa các model ngay trong khung chat bằng lệnh `/model`:

| Nhà Cung Cấp (Provider) | Các Model Được Hỗ Trợ | Lệnh Gạch Chéo Đổi Nhanh |
|---|---|---|
| **Google Gemini** | `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-2.0-flash` | `/model gemini-2.5-flash` hoặc `/model gemini-2.5-pro` |
| **Anthropic Claude** | `claude-sonnet-4-20250514`, `claude-3-7-sonnet-latest`, `claude-3-5-haiku-latest` | `/model claude-sonnet-4-20250514` |
| **OpenAI** | `gpt-4.1`, `gpt-4.1-mini`, `o3-mini`, `gpt-4o` | `/model gpt-4.1` |
| **OpenRouter / DeepSeek / Groq** | `deepseek/deepseek-r1`, `llama-3.3-70b-versatile` | `/model deepseek-r1` |
| **Local Ollama (Chạy Offline 100%)** | `qwen2.5-coder:14b`, `llama3.2-vision` (`http://127.0.0.1:11434`) | `/model ollama/qwen2.5-coder:14b` |

> **Mẹo Quan Trọng — Luồng Thực Thi 0-Token (Zero-Token Fast Path):** Toàn bộ 30 lệnh gạch chéo (`/f1`..`/f30`, `/email`, `/captcha`, `/upload`, `/model`, `/group`, `/word`, `/ppt`, `/read`, `/chain`, `/step1`..`/step3`) đều chạy trực tiếp bằng bộ máy nội bộ trong `lib/ai-studio.mjs` **mà không cần gọi API LLM (`0 tốn token`)**!

### 3.3 Các Công Cụ Đa Phương Thức Trên Thanh Nhập Liệu (Composer Bar)

- **Nhắc Ngữ Cảnh Liên Tab `@tab` (`F11`)**: Gõ ký tự `@` trong ô chat để chọn và nạp nội dung từ bất kỳ tab nào đang mở (`[Tab #ID]`) mà không cần chuyển tab.
- **Tải Tệp Lên `📎 Upload File` (`F06`)**: Đính kèm file từ máy tính (PDF, PNG, DOCX, CSV, ZIP) và bơm thẳng vào phần tử `<input type="file">` hoặc vùng kéo-thả của trang web qua giao thức CDP `DOM.setFileInputFiles`.
- **Nhập Liệu Giọng Nói `🎙️ Voice Mic`**: Ra lệnh bằng giọng nói Tiếng Việt (`vi-VN`) hoặc Tiếng Anh (`en-US`) theo thời gian thực.
- **Gom Nhóm Tab Thông Minh `🗂️ Group` (`F08`)**: Nhấn nút `🗂️ Group` hoặc gõ `/group` để tự động phân loại và gom toàn bộ các tab đang mở vào các nhóm màu của Chrome (`AI & Research`, `Dev & GitHub`, `Office & Docs`, `Mail & Social`, `Media`).
- **Trình Chiếu Slide Carousel & Thẻ Văn Bản Word `.DOC` Ngay Trong Khung Chat (`M07`)**: Khi làm việc với PowerPoint Online (`F10`), Canva, hoặc Word Online (`F09`), khung chat sẽ hiển thị trực tiếp **Băng Chuyền Slide `16:9` (Slide Deck Carousel)** kèm ghi chú diễn giả và nút **Đồng Bộ Lên Web (`Sync to Web`)**, hoặc **Thẻ Văn Bản `.DOC`**.

---

## Chương 4 — Từ Điển Toàn Tập 30/30 Tính Năng AGI (`F01`–`F30`)

Toàn bộ **30 tính năng AGI điều khiển trình duyệt** đều đã được kích hoạt **100% ACTIVE** (`activeCount: 30, roadmapCount: 0` trong [`lib/ai-studio.mjs`](../lib/ai-studio.mjs)). Bạn có thể gọi bất kỳ tính năng nào bằng 2 cách:
1. **Lệnh Gạch Chéo Tức Thì (Slash Commands)**: Gõ `/f1` đến `/f30` hoặc các lệnh tắt ngữ nghĩa (`/email`, `/captcha`, `/upload`, `/model`, `/group`, `/word`, `/ppt`) — **Tốn 0 Token LLM**.
2. **Câu Lệnh Ngôn Ngữ Tự Nhiên**: Ra lệnh bằng **Tiếng Việt** hoặc **Tiếng Anh**.

### 4.1 Nhóm 1 — Điều Khiển Trình Duyệt Như Người Thật (`F01`–`F08`)

| Mã | Tên Tính Năng AGI | Lệnh Tắt | Câu Lệnh Mẫu Tiếng Việt | Câu Lệnh Mẫu Tiếng Anh | Cơ Chế Cốt Lõi & Kết Quả Kiểm Chứng |
|---|---|---|---|---|---|
| **`F01`** | **Đánh Nhãn Set-of-Mark (`fXeY`) Siêu Gọn** | `/f1` | `"Đánh chỉ mục các phần tử tương tác trên trang bằng nhãn fXeY"` | `"Index all interactive elements on this page with Set-of-Mark fXeY IDs"` | Gán mã định danh khung + phần tử (`f0e1`, `f0e2`, `f1e1`), giảm **92% lượng token** so với gửi HTML thô. |
| **`F02`** | **Chuột Đường Cong Bezier & Luật Fitts** | `/f2 [x,y]` | `"Di chuyển chuột như người thật theo đường cong Bezier tới 420, 310"` | `"Move mouse like a real human along a Cubic Bezier curve to 420, 310"` | Sinh 18–35 bước chuột Cubic Bezier + rung tay sinh lý `1.5px` + dừng ngắm mục tiêu `120–280ms` theo Luật Fitts. |
| **`F03`** | **Nhịp Gõ Phím Sinh Trắc Học (Digram Cadence)** | `/f3 [text]` | `"Gõ chuỗi 'Xin chào OpenCode!' với nhịp bàn phím sinh trắc học người thật"` | `"Type 'Hello OpenCode AGI!' with human digram cadence and burst pauses"` | Phát sự kiện phím phần cứng CDP với độ trễ biến thiên tự nhiên (`35–145ms`) và nhịp nghỉ ở dấu câu. |
| **`F04`** | **Soạn Thảo & Gửi Email Tự Động Đa Nền Tảng** | `/f4` hoặc `/email` | `"Soạn email gửi tới team@company.com tiêu đề Báo cáo tuần nội dung Đã hoàn thành dự án"` | `"/email to:team@company.com \| subject:Weekly Report \| body:All 12 gates passed. \| send"` | Tự động nhận diện Gmail, Outlook, Yahoo, ProtonMail hoặc form liên hệ; điền Người nhận/Tiêu đề/Nội dung và bấm Gửi. |
| **`F05`** | **Xác Thực CAPTCHA & Chống Bot Tự Động** | `/f5` hoặc `/captcha` | `"Xác thực vượt qua bảng kiểm tra chống bot CAPTCHA / Cloudflare trên trang"` | `"Verify and pass the Cloudflare Turnstile / reCAPTCHA / slider challenge"` | Xuyên khung iframe chéo miền (`OOPIF`), quy đổi tọa độ viewport và giải 9 dạng thử thách (Checkbox, Slider, Toán, Ô ảnh...). |
| **`F06`** | **Tải File Lên & Bơm Kéo-Thả Toàn Năng** | `/f6` hoặc `/upload` | `"Tải file report.pdf lên ô upload tài liệu của trang web này"` | `"/upload report.pdf into the file upload input on this page"` | Vượt qua hộp thoại chọn file của hệ điều hành bằng CDP `DOM.setFileInputFiles` hoặc giả lập sự kiện kéo-thả `DataTransfer`. |
| **`F07`** | **Chuyển Đổi Model AI Đa Nhà Cung Cấp** | `/f7` hoặc `/model` | `"Đổi model AI sang gemini-2.5-pro để phân tích chuyên sâu"` | `"/model claude-sonnet-4-20250514"` | Đổi nóng model đang dùng (`Gemini`, `Claude`, `OpenAI`, `OpenRouter`, `Ollama`) ngay giữa cuộc hội thoại trong `0ms`. |
| **`F08`** | **Gom Nhóm Tab Thông Minh Theo Chủ Đề** | `/f8` hoặc `/group` | `"Gom nhóm tự động tất cả các tab đang mở theo chủ đề công việc"` | `"Organize and group all my open browser tabs by topic"` | Phân loại toàn bộ tab theo tên miền/tiêu đề và tạo Chrome Tab Groups có gắn nhãn màu trực quan. |

### 4.2 Nhóm 2 — Tự Động Hóa Office Online, Tài Liệu & Tổng Hợp Tri Thức (`F09`–`F16`)

| Mã | Tên Tính Năng AGI | Lệnh Tắt | Câu Lệnh Mẫu Tiếng Việt | Câu Lệnh Mẫu Tiếng Anh | Cơ Chế Cốt Lõi & Kết Quả Kiểm Chứng |
|---|---|---|---|---|---|
| **`F09`** | **Trợ Lý Soạn Thảo Word Online & Google Docs** | `/f9` hoặc `/word` | `"/word Soạn thảo báo cáo kiến trúc hệ thống bảo mật đám mây gồm 5 phần"` | `"/word Draft a 5-section Software Architecture Specification on Cloud Security"` | Cô lập dữ liệu theo từng tab (`wordParagraphsByTab`), dựng thẻ `.DOC` trong khung chat và đồng bộ thẳng vào trang soạn thảo. |
| **`F10`** | **Trợ Lý Thiết Kế Slide PowerPoint Online & Canva** | `/f10` hoặc `/ppt` | `"/ppt Thiết kế bài thuyết trình 6 slide về Tự động hóa AI Agent"` | `"/ppt Create a 6-slide executive pitch deck on AI Agent Automation"` | Cô lập slide theo từng tab (`pptSlidesByTab`), hiển thị băng chuyền Slide `16:9` và gõ phím phần cứng CDP khi ở chế độ Edit. |
| **`F11`** | **Tổng Hợp Nghiên Cứu Đa Tab (`@tab`)** | `/f11` hoặc `/read` | `"Đọc và tổng hợp bảng so sánh dữ liệu từ tất cả các tab đang mở"` | `"Synthesize key findings across @tab1 and @tab2 into a comparison table"` | Quét song song nội dung văn bản sạch từ nhiều tab và lập bảng đối chiếu có trích dẫn nguồn `[Tab #ID]`. |
| **`F12`** | **Tự Động Điền Biểu Mẫu Thông Minh (Smart Form)** | `/f12 [hồ_sơ]` | `"Tự động điền biểu mẫu đăng ký trên trang với hồ sơ cá nhân đã lưu"` | `"/f12 name=Alex Nguyen \| email=alex@example.com \| role=Staff Engineer"` | Khớp thông minh `label`, `aria-label`, `placeholder`, `name` để điền chuẩn xác các ô text, menu thả xuống và hộp kiểm. |
| **`F13`** | **Tóm Tắt Phụ Đề Video YouTube & Bài Giảng** | `/f13` | `"Tóm tắt nội dung video bài giảng kèm mốc thời gian (timestamps)"` | `"Extract video captions, timestamps, and key takeaways from this lecture"` | Trích xuất phụ đề `<track>`, lời thoại YouTube và phân đoạn chương mục thành bản ghi chú học tập có cấu trúc. |
| **`F14`** | **So Sánh Giá, Mã Giảm Giá & Thông Số TMĐT** | `/f14` | `"Quét giá sản phẩm, mã giảm giá và so sánh thông số trên trang thương mại điện tử"` | `"Extract all product prices, ratings, and discount codes on this page"` | Bóc tách dữ liệu cấu trúc JSON-LD `Product`, giá bán, điểm đánh giá và mã voucher thành bảng so sánh. |
| **`F15`** | **Bộ Nhớ Selector Tự Phục Hồi (Self-Healing)** | `/f15` | `"Tạo bộ nhớ selector tự phục hồi khi giao diện web thay đổi class CSS"` | `"Build a self-healing multi-anchor selector fingerprint for the primary CTA"` | Lưu 5 mỏ neo dự phòng (`id`, `data-testid`, `role+name`, mã băm văn bản, tọa độ tương đối) giúp kịch bản không bao giờ gãy. |
| **`F16`** | **Ghi & Phát Lại Chuỗi Thao Tác Macro** | `/f16` hoặc `/chain` | `"Ghi lại chuỗi thao tác macro và phát lại tự động trên trang"` | `"/chain click #login -> type user@demo.com -> press Enter"` | Ghi nhận chuỗi hành động đa bước và lưu vào `chrome.storage.local` để phát lại tự động bất cứ lúc nào. |

### 4.3 Nhóm 3 — Kiểm Toán Giao Diện, Kiểm Thử Tự Động & Giám Sát (`F17`–`F23`)

| Mã | Tên Tính Năng AGI | Lệnh Tắt | Câu Lệnh Mẫu Tiếng Việt | Câu Lệnh Mẫu Tiếng Anh | Cơ Chế Cốt Lõi & Kết Quả Kiểm Chứng |
|---|---|---|---|---|---|
| **`F17`** | **Kiểm Toán UI/UX & Tự Động Vá Lỗi CSS Khép Kín** | `/f17` | `"Kiểm toán giao diện UI/UX (độ tương phản, vùng bấm, tràn lề) và tự động vá CSS"` | `"Run a 5-pillar WCAG + contrast + touch-target audit and auto-fix CSS issues"` | Kiểm tra chuẩn WCAG AA, nút bấm nhỏ hơn `44x44px`, lỗi tràn ngang và tự động tiêm mã CSS khắc phục ngay trên trang. |
| **`F18`** | **Kiểm Thử Hồi Quy Thị Giác (Visual Regression Diff)** | `/f18` | `"Chụp ảnh chuẩn baseline và so sánh sai lệch điểm ảnh (Visual Diff)"` | `"Capture a visual baseline and run a pixel-diff regression check"` | So sánh chữ ký bố cục và độ lệch điểm ảnh (`lib/tools-visual.js`) kèm cơ chế che vùng động (`lib/mask.js`). |
| **`F19`** | **Giám Sát Ngầm & Báo Động Thay Đổi Trang (Cron)** | `/f19` | `"Theo dõi ngầm trang web này và báo động khi nội dung hoặc giá thay đổi"` | `"Monitor this page every 5 minutes for stock availability or DOM changes"` | Lập lịch kiểm tra ngầm qua `chrome.alarms` và băm SHA-256 nội dung DOM để phát hiện biến động tức thì. |
| **`F20`** | **Cào Bảng Dữ Liệu Đa Trang Tự Động Phân Trang** | `/f20` | `"Trích xuất toàn bộ bảng dữ liệu nhiều trang sang định dạng JSON/CSV"` | `"Extract all rows from data tables on this page into CSV/JSON"` | Thu thập dữ liệu từ `<table>`, lưới ARIA `[role="grid"]` và tự động nhận diện nút chuyển trang `Next`. |
| **`F21`** | **Sinh Mã 2FA TOTP Chuẩn RFC-6238 & Passkey** | `/f21 [khóa_bí_mật]` | `"Sinh mã xác thực 2 lớp 2FA TOTP 6 chữ số và tự động điền vào ô OTP"` | `"/f21 JBSWY3DPEHPK3PXP — generate 6-digit TOTP and fill the OTP input"` | Tính toán mã OTP 6 chữ số chuẩn **RFC-6238 HMAC-SHA1** bằng WebCrypto (`crypto.subtle`) và điền thẳng vào các ô OTP. |
| **`F22`** | **Phân Tích Gói Tin Mạng HAR & Dịch Ngược API** | `/f22` | `"Phân tích các gói tin mạng XHR/Fetch API và thời gian phản hồi trên trang"` | `"Inspect all XHR/Fetch API calls, latency, and status codes on this page"` | Thống kê toàn bộ lệnh gọi XHR/Fetch, độ trễ mạng và mã trạng thái HTTP từ bộ đệm vòng (`lib/network-events.js`). |
| **`F23`** | **Xuyên Thấu Shadow DOM & Khung Iframe Chéo Miền** | `/f23` | `"Xuyên thấu toàn bộ Shadow DOM và các khung iframe chéo tên miền (OOPIF)"` | `"Pierce all open Shadow DOM roots and cross-origin iframes on this page"` | Đệ quy xuyên qua mọi gốc `shadowRoot` và gắn kết tự động vào các tiến trình iframe chéo miền (`Target.setAutoAttach`). |

### 4.4 Nhóm 4 — Nhận Thức AGI, Bộ Nhớ Liên Phiên & Quản Trị Bảo Mật (`F24`–`F30`)

| Mã | Tên Tính Năng AGI | Lệnh Tắt | Câu Lệnh Mẫu Tiếng Việt | Câu Lệnh Mẫu Tiếng Anh | Cơ Chế Cốt Lõi & Kết Quả Kiểm Chứng |
|---|---|---|---|---|---|
| **`F24`** | **So Khớp Vi Sai Ngữ Cảnh DOM (`Tiết Kiệm 90% Token`)** | `/f24` | `"Tính toán phần chênh lệch ngữ cảnh DOM (Delta Diff) để tiết kiệm 90% token"` | `"Compute incremental DOM context delta since the last snapshot"` | Băm từng khối DOM theo tab và chỉ gửi các nút vừa thêm/xóa/sửa kể từ lần chụp trước (`lib/snapshot.js`). |
| **`F25`** | **Lập Kế Hoạch Mục Tiêu Con & Tự Phản Tư Kiểm Chứng** | `/f25 [mục_tiêu]` | `"/f25 Lập kế hoạch phân rã mục tiêu con kèm điều kiện kiểm chứng Hoare Triple"` | `"/f25 Log in, navigate to Billing, and download the latest invoice PDF"` | Phân rã yêu cầu phức tạp thành chuỗi bước `{Tiền điều kiện} -> [Hành động] -> {Hậu điều kiện kiểm chứng}`. |
| **`F26`** | **Trợ Lý Phản Hồi Mạng Xã Hội & Tin Nhắn Đa Kênh** | `/f26 [nội_dung]` | `"/f26 Cảm ơn bạn, mình đã nhận được thông tin và sẽ phản hồi sớm!"` | `"/f26 Thanks for the update! We will review the PR today."` | Nhận diện khung hội thoại đang mở trên Zalo Web, Slack, Discord, LinkedIn, X và điền câu trả lời thông minh. |
| **`F27`** | **Bộ Lọc Che Giấu Thông Tin Nhạy Cảm & Thẻ Tín Dụng** | `/f27` | `"Quét và che giấu toàn bộ khóa API, mật khẩu, thẻ tín dụng trước khi gửi lên AI"` | `"Scan and mask all API keys, JWTs, emails, and credit cards before LLM send"` | Tự động che (redact) khóa AWS, JWT, Bearer token, email và số thẻ tín dụng chuẩn Luhn (`lib/sensitive.js`) ngay tại máy khách. |
| **`F28`** | **Định Vị Thị Giác Đa Phương Thức Trên Canvas / WebGL** | `/f28 [x,y]` | `"/f28 Định vị tọa độ thị giác trên vùng vẽ Canvas / WebGL / Bản đồ và click"` | `"/f28 50%, 50% — ground and click the center of the HTML5 Canvas / Figma board"` | Quét các vùng vẽ `<canvas>`, WebGL, bản đồ, bảng thiết kế và thực hiện thao tác click/kéo chuột đường cong Bezier. |
| **`F29`** | **Cổng Xác Nhận An Toàn Con Người (HITL Confirm Gate)** | `/f29` | `"Kiểm tra cổng an toàn HITL cho các nút Thanh toán, Xóa dữ liệu, Chuyển tiền"` | `"Audit all high-risk payment, delete, and transfer buttons on this page"` | Chặn tự động các nút có rủi ro cao (`Thanh toán`, `Xóa`, `Chuyển khoản`, `Đặt hàng`) và yêu cầu người dùng xác nhận. |
| **`F30`** | **Đồ Thị Ký Ức Dài Hạn Liên Phiên (Episodic Memory)** | `/f30` | `"Lưu ký ức dài hạn liên phiên (Episodic Memory Graph) cho tên miền này"` | `"Record this workflow episode and query the cross-session knowledge graph"` | Lưu trữ bền vững các thực thể tên miền, selector đã kiểm chứng và lịch sử tác vụ vào `chrome.storage.local`. |

---

## Chương 5 — Tài Liệu Tham Chiếu Toàn Bộ 100 Công Cụ Trình Duyệt & JSON-RPC 2.0

Tiện ích đăng ký chính xác **100 công cụ điều khiển trình duyệt** trong [`lib/protocol.js`](../lib/protocol.js) (`TOOL_NAMES`), được ánh xạ sang **năm view MCP đa hợp** trong `opencode-chrome-mcp` (`chrome_tab`, `chrome_page`, `chrome_act`, `chrome_cdp`, `chrome_capabilities`).

### 5.1 Nhóm 1 — Quản Lý Tab & Khóa Độc Quyền Đa Agent (5 Công Cụ)

| Tên Công Cụ (`TOOL_NAMES`) | Ánh Xạ MCP | Tham Số Đầu Vào | Mô Tả Chức Năng |
|---|---|---|---|
| `tabs_list` | `chrome_tabs(action="list")` | `{}` | Liệt kê toàn bộ các tab đang mở (`id`, `url`, `title`, `active`, `windowId`, `leaseOwner`). |
| `tabs_open` | `chrome_tabs(action="open")` | `{ url: string, active?: boolean }` | Mở một tab mới và đợi trang sẵn sàng. |
| `tabs_close` | `chrome_tabs(action="close")` | `{ tabId: number }` | Đóng tab được chỉ định và giải phóng phiên gỡ lỗi CDP. |
| `tabs_activate` | `chrome_tabs(action="activate")` | `{ tabId: number }` | Đưa tab và cửa sổ chứa tab đó lên tiền cảnh. |
| `tabs_lease` | `chrome_tabs(action="lease")` | `{ tabId: number, clientId?: string, ttlMs?: number, release?: boolean }` | Cấp hoặc giải phóng khóa độc quyền (`lib/leases.js`, mặc định `60.000ms`) để nhiều AI Agent chạy song song không dẫm chân lên cùng một tab. |

### 5.2 Nhóm 2 — Điều Hướng Trang & Lịch Sử Duyệt Web (4 Công Cụ)

| Tên Công Cụ | Ánh Xạ MCP | Tham Số Đầu Vào | Mô Tả Chức Năng |
|---|---|---|---|
| `navigate` | `chrome_navigate(action="goto")` | `{ tabId?: number, url: string, waitUntil?: "load"\|"networkidle" }` | Điều hướng tab tới `url`, kiểm tra chính sách `allowedOrigins` (`lib/policy.js`) và xóa bảng tham chiếu `fXeY` cũ. |
| `navigate_back` | `chrome_navigate(action="back")` | `{ tabId?: number }` | Quay lại trang trước trong lịch sử tab. |
| `navigate_forward` | `chrome_navigate(action="forward")` | `{ tabId?: number }` | Tiến tới trang tiếp theo trong lịch sử tab. |
| `navigate_reload` | `chrome_navigate(action="reload")` | `{ tabId?: number, ignoreCache?: boolean }` | Tải lại trang hiện tại (hỗ trợ bỏ qua bộ nhớ đệm cache). |

### 5.3 Nhóm 3 — Quan Sát Trang, Chụp Cây AXTree & Định Vị Nhãn `fXeY` (7 Công Cụ)

| Tên Công Cụ | Ánh Xạ MCP | Tham Số Đầu Vào | Mô Tả Chức Năng |
|---|---|---|---|
| `snapshot` | `chrome_page(action="snapshot")` | `{ tabId?: number, mode?: "compact"\|"full", diff?: boolean, force?: boolean, annotate?: boolean, redact?: boolean }`; `diff` kèm tóm tắt Merkle, `force` bỏ qua AX cache sau khi JS đổi DOM. | | Chụp hợp nhất **DOM + Cây Khả Năng Tiếp Cận (AXTree) + Khung OOPIF** kèm nhãn `fXeY`, hỗ trợ chế độ vi sai (`diff: true`) và cảnh báo Prompt Injection. |
| `find` | `chrome_page(action="find")` | `{ tabId?: number, query?: string, role?: string, text?: string }` | Tìm kiếm phần tử tương tác theo từ khóa/vai trò và trả về danh sách ứng viên `fXeY` có chấm điểm độ tin cậy. |
| `read_text` | `chrome_page(action="text")` | `{ tabId?: number, selector?: string, maxLength?: number }` | Trích xuất văn bản thuần hoặc cấu trúc Markdown sạch từ trang hoặc một vùng selector. |
| `screenshot` | `chrome_page(action="screenshot")` | `{ tabId?: number, fullPage?: boolean, annotate?: boolean, format?: "png"\|"jpeg" }` | Chụp ảnh màn hình khung nhìn hoặc toàn trang (hỗ trợ vẽ nhãn đỏ `[f0e1]` Set-of-Mark lên từng nút bấm). |
| `pdf` | `chrome_page(action="pdf")` | `{ tabId?: number, landscape?: boolean, printBackground?: boolean }` | Kết xuất trang web thành tệp PDF mã hóa base64 qua CDP `Page.printToPDF`. |
| `console_messages` | `chrome_page(action="console")` | `{ tabId?: number, level?: "error"\|"warn"\|"all", clear?: boolean }` | Đọc nhật ký `console.log`/`warn`/`error` và các ngoại lệ JavaScript chưa bắt trên trang. |
| `highlight` | `chrome_act(action="highlight")` | `{ tabId?: number, ref?: string, selector?: string }` | Vẽ khung viền sáng nổi bật quanh phần tử mục tiêu để người dùng dễ quan sát. |

#### Tóm Tắt Điều Khiển Tư Vấn — `snapshot` với `controlSummary: true`

Cờ tùy chọn, chỉ đọc, gắn trên hành động `snapshot` **đã có**. Tách biệt với đường
`observe` / `observe_read` / `observe_cite` / `observe_revoke` (đường lưu trữ có thể
đọc lại): cờ này **không tạo observation lưu trữ và không tạo `obsId`** trong kho
observe, nên không có gì để đọc lại, trích dẫn (cite) hay thu hồi (revoke) sau đó.
Cơ chế cache `snapshot` thông thường **không thay đổi** — cờ này không tắt và không
sửa AX cache, baseline snapshot, hay mục lưu theo từng client đã có.

```json
{"action":"snapshot","tabId":123,"controlSummary":true}
```

- **Mặc định tắt.** Không truyền cờ (hoặc truyền `false`) thì `snapshot` trả kết quả
  y như hiện tại, không thêm dòng nào.
- Khi bật, kết quả là văn bản snapshot bình thường cộng thêm **một dòng tiêu đề tư vấn**
  ở **dòng đầu tiên**:

```
[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=<n> observed=<n> truncated=<true|false> capped=<true|false>]
```

- `emitted` / `observed` đếm **số dòng điều khiển**, không phải số option.
  `truncated=true` nghĩa là có dòng bị bỏ do giới hạn hoặc ngân sách byte — kể cả khi
  không còn dòng nào. `capped=true` nghĩa là chạm giới hạn duyệt cây.
  `unknown` nghĩa là thiếu/không đọc được metadata, và **không bao giờ là `0`/`false` bịa ra**.

Số đếm và giới hạn, nói đúng bản chất:

- **Đếm trên AX quan sát được, không phải tổng logic.** Chỉ các role `option`,
  `menuitem`, `menuitemcheckbox`, `menuitemradio` được đếm; `treeitem` không phải option.
  Con số là những gì lần đọc AX này thấy trong cây con của điều khiển, trong giới hạn —
  không phải `aria-setsize` được khai báo, cũng không phải độ dài thật của danh sách
  ảo hóa (virtualized).
- **Có mặt trong AX không có nghĩa là đang hiển thị.** Option bị `hidden` vẫn có thể nằm
  trong cây AX, nên không có trường nào khẳng định option "đang hiển thị" hay người dùng
  thực sự thấy gì (`visibilityMeasured=false`).
- **Đang thu gọn là unknown, không phải 0.** Combobox ARIA đang đóng, không có cây popup
  và không phân giải được quan hệ `controls`, sẽ báo số lượng **unknown**, không bao giờ `0`.
- **Active descendant không phải lựa chọn.** Focus/active-descendant được báo riêng khỏi
  `selected`; thiếu thuộc tính `selected` cho kết quả `unknown`, không phải `false`.
- **Chỉ cây tài liệu chính, có giới hạn.** Giới hạn: 2000 node, 4000 cạnh, 20 điều khiển,
  200 option mỗi điều khiển, 8 nhãn mỗi điều khiển, ngân sách đầu ra 4096 byte.
  Không bao gồm nội dung trong iframe.
- **Không thao tác gì.** Không click, không mở, không thay đổi trang; không mở dropdown
  chỉ để đọc.

Dữ liệu công khai là **văn bản tóm tắt điều khiển cộng dòng tiêu đề**: văn bản snapshot
bình thường kèm các cờ tư vấn đã hiển thị (`sum=`, `scan=`, `sel=`, `ad=`). Mảng JSON
có kiểu `data.controls` **không được công bố**; `sum=`/`scan=` là *văn bản tư vấn đã
hiển thị*, không phải trường JSON có kiểu. Không lộ **giá trị** trường danh tính nhà sản
xuất (producer identity) — văn bản trang bình thường hoàn toàn có thể chứa những từ đó
như nội dung, và đó không phải rò rỉ. Đã có **bằng chứng có ngày, trong phạm vi hẹp** (không phải tuyên bố phát hành rộng): một lần chạy
live trên bản đóng gói sạch ngày 2026-11-11 trả về 35/35 case live bắt buộc, 238/238 offline và 7/7
case public, cleanup xác nhận, thoát tự nhiên. Phạm vi chỉ là **một bản Chrome 157, cây AX main và bề
mặt văn bản public đã nêu tên** — 26 case thiết kế còn chưa chạy và giới hạn định danh tài liệu
(`D04`) vẫn mở. Ngoài phạm vi đó, hãy coi kết quả là tư vấn và không đáng tin (untrusted).

### 5.4 Nhóm 4 — Tương Tác Chuột/Phím Sinh Trắc Học & Biểu Mẫu (12 Công Cụ)

| Tên Công Cụ | Ánh Xạ MCP | Tham Số Đầu Vào | Mô Tả Chức Năng |
|---|---|---|---|
| `click` | `chrome_act(action="click")` | `{ tabId?: number, ref?: string, selector?: string, x?: number, y?: number, human?: boolean, button?: "left"\|"right"\|"double" }` | Kiểm tra 6 điều kiện khả dụng (`lib/actionability.js`), di chuột đường cong Cubic Bezier khi `human: true` và phát sự kiện click phần cứng CDP. |
| `hover` | `chrome_act(action="hover")` | `{ tabId?: number, ref?: string, selector?: string, human?: boolean }` | Đưa con trỏ chuột ảo lơ lửng trên phần tử để kích hoạt menu `:hover` hoặc `mouseenter`. |
| `type` | `chrome_act(action="type")` | `{ tabId?: number, ref?: string, selector?: string, text: string, clear?: boolean, submit?: boolean, human?: boolean }` | Đặt tiêu điểm (focus) và gõ chuỗi văn bản với nhịp bàn phím người thật (`lib/human.js`). |
| `set_value` | `chrome_act(action="set_value")` | `{ tabId?: number, ref?: string, selector?: string, value: string }` | Gán trực tiếp giá trị cho `<input>`, `<textarea>`, `contenteditable` (tương thích hoàn toàn với React/Vue state). |
| `press_key` | `chrome_act(action="press")` | `{ tabId?: number, key: string, modifiers?: string[] }` | Gửi tổ hợp phím phần cứng (`Enter`, `Tab`, `Escape`, `Control+A`, `Backspace`) qua [`lib/keyboard.js`](../lib/keyboard.js). |
| `scroll` | `chrome_act(action="scroll")` | `{ tabId?: number, direction?: "down"\|"up"\|"left"\|"right", amount?: number, ref?: string }` | Cuộn mượt trang web hoặc cuộn đưa phần tử `fXeY` vào chính giữa khung nhìn. |
| `fill_form` | `chrome_act(action="fill_form")` | `{ tabId?: number, fields: Array<{ref?: string, selector?: string, label?: string, value: any}>, submit?: boolean }` | Điền đồng loạt biểu mẫu phức tạp nhiều trường chỉ trong một lệnh gọi duy nhất ([`lib/forms.js`](../lib/forms.js)). |
| `select_option` | `chrome_act(action="select")` | `{ tabId?: number, ref?: string, selector?: string, value?: string, label?: string }` | Chọn mục trong thẻ `<select>` chuẩn hoặc combobox tùy biến ARIA. |
| `checkbox` | `chrome_act(action="checkbox")` | `{ tabId?: number, ref?: string, selector?: string, checked: boolean }` | Đảm bảo ô đánh dấu (checkbox) hoặc công tắc (`[role="switch"]`) mang đúng trạng thái `checked` mong muốn. |
| `upload_file` | `chrome_act(action="upload")` | `{ tabId?: number, ref?: string, selector?: string, files: string[] }` | Bơm danh sách đường dẫn tệp tin từ máy tính thẳng vào `<input type="file">` qua CDP. |
| `handle_dialog` | `chrome_act(action="dialog")` | `{ tabId?: number, accept: boolean, promptText?: string }` | Tự động chấp nhận hoặc hủy hộp thoại `alert()`, `confirm()`, `prompt()` của trình duyệt. |
| `wait_for` | `chrome_act(action="wait")` | `{ tabId?: number, text?: string, selector?: string, networkIdle?: boolean, timeoutMs?: number }` | Chờ thông minh cho đến khi văn bản/selector xuất hiện hoặc mạng ngừng tải ([`lib/wait.js`](../lib/wait.js)). |

### 5.5 Nhóm 5 — Kiểm Toán Chất Lượng, So Sánh Ảnh, Truy Vết & Giả Lập Thiết Bị (6 Công Cụ)

| Tên Công Cụ | Ánh Xạ MCP | Tham Số Đầu Vào | Mô Tả Chức Năng |
|---|---|---|---|
| `audit` | `chrome_page(action="audit")` | `{ tabId?: number, categories?: string[] }` | Chạy bộ kiểm toán Khả năng tiếp cận WCAG (`lib/a11y.js`), SEO, Bảo mật và Hiệu năng Core Web Vitals. |
| `assert` | `chrome_page(action="assert")` | `{ tabId?: number, kind: "visible"\|"text"\|"url"\|"Title"\|"count", expected: any }` | Bộ kiểm chứng khẳng định tự động (`lib/tools-assert.js`) trả về `{ pass, actual, expected }`. |
| `visual_diff` | `chrome_page(action="visual_diff")` | `{ tabId?: number, baselineId?: string, updateBaseline?: boolean, maskSelectors?: string[] }` | Chụp và đối chiếu sai lệch điểm ảnh + hình học bố cục so với ảnh chuẩn baseline (`lib/tools-visual.js`). |
| `trace` | `chrome_page(action="trace")` | `{ tabId?: number, op: "start"\|"stop"\|"export" }` | Hộp đen ghi nhận toàn bộ lịch sử thao tác RPC, nhật ký console và ảnh chụp màn hình (`lib/trace.js`). |
| `emulate` | `chrome_page(action="emulate")` | `{ tabId?: number, device?: "mobile"\|"tablet"\|"desktop", width?: number, height?: number, colorScheme?: "dark"\|"light", actions?: Array }` | Giả lập kích thước màn hình di động/máy tính bảng, chế độ Sáng/Tối, hoặc kích hoạt chuỗi hành động **AI Studio Emulate Actions**. |
| `capabilities` | `chrome_page(action="capabilities")` | `{ tabId?: number }` | Thăm dò công nghệ trang web (`lib/capabilities.js`): phát hiện React/Vue/Next.js, Shadow DOM, Canvas/WebGL, và WebMCP. |

### 5.6 Nhóm 6 — Mạng HAR, Tải Xuống, Phiên Đăng Nhập, WebMCP & Hệ Thống (13 Công Cụ)

| Tên Công Cụ | Ánh Xạ MCP | Tham Số Đầu Vào | Mô Tả Chức Năng |
|---|---|---|---|
| `network` | `chrome_session(action="network")` | `{ tabId?: number, op?: "list"\|"clear"\|"block"\|"mock", urlPattern?: string }` | Đọc bộ đệm vòng sự kiện mạng (`lib/network-events.js`) hoặc chặn/giả lập phản hồi API theo mẫu URL. |
| `downloads` | `chrome_session(action="downloads")` | `{ op?: "list"\|"wait", timeoutMs?: number }` | Liệt kê các tệp đã tải xuống hoặc chờ tệp đang tải hoàn tất (`lib/downloads.js`). |
| `cookies` | `chrome_session(action="cookies")` | `{ tabId?: number, op: "get"\|"set"\|"delete"\|"clear" }` | Đọc, ghi hoặc xóa từng Cookie của tên miền hiện tại. |
| `session_export` | `chrome_session(action="export")` | `{ tabId?: number, includeLocalStorage?: boolean }` | Xuất toàn bộ Cookie, `localStorage` và `sessionStorage` ra gói JSON di động (`lib/session.js`). |
| `session_import` | `chrome_session(action="import")` | `{ tabId?: number, bundle: object }` | Khôi phục gói phiên đăng nhập vào trình duyệt mới mà không cần đăng nhập lại. |
| `evaluate` | `chrome_page(action="eval")` | `{ tabId?: number, expression: string, awaitPromise?: boolean }` | Thực thi biểu thức JavaScript trong ngữ cảnh trang qua CDP `Runtime.evaluate` (kiểm soát bởi `allowEvaluate`). |
| `cdp_raw` | `chrome_cdp` | `{ tabId?: number, method: string, params?: object }` | Gửi trực tiếp lệnh gốc Chrome DevTools Protocol `1.3` (kiểm soát bởi `allowRawCdp`). |
| `webmcp_list` | `chrome_page(action="webmcp_list")` | `{ tabId?: number }` | Khám phá các công cụ `navigator.modelContext` / `window.__webmcp` do chính trang web cung cấp (`lib/webmcp.js`). |
| `webmcp_call` | `chrome_act(action="webmcp_call")` | `{ tabId?: number, name: string, arguments?: object }` | Gọi trực tiếp hàm WebMCP của trang web với tốc độ tức thì. |
| `status` | `chrome_status(action="status")` | `{}` | Trả về phiên bản tiện ích (`2.35.0`), loại trình duyệt, mã định danh phiên bản và trạng thái các khóa Lease. |
| `set_browser_label` | `chrome_status(action="label")` | `{ label: string }` | Đặt nhãn định danh dễ nhớ (VD: `"chrome-cong-viec"`, `"edge-kiem-thu"`) khi chạy nhiều trình duyệt cùng lúc. |
| `reload_self` | `chrome_status(action="reload")` | `{}` | Khởi động lại nóng Service Worker của tiện ích (`chrome.runtime.reload()`). |
| `release` | `chrome_status(action="release")` | `{ tabId?: number }` | Ngắt kết nối toàn bộ phiên gỡ lỗi `chrome.debugger` và giải phóng sạch mọi khóa Lease. |

---

## Chương 6 — Kiến Trúc Cây Phân Cấp 3 Tầng & Nén AST `ContextCraft` (`M01`–`M08`)

Để giúp các AI Coding Agent (như Claude Code, Cursor, Antigravity) hiểu sâu dự án mà không bao giờ gặp lỗi **Context Rot** (quá tải ngữ cảnh), toàn bộ dự án đã được đóng gói thành **Cây Phân Cấp 3 Tầng Hợp Nhất 5-trong-1** tại thư mục [`feature_tree_chunks/`](../feature_tree_chunks/00_master_chunking_manifest.json).

### 6.1 Năm Trường Phái Kỹ Thuật Ngữ Cảnh Được Hợp Nhất

1. **Anthropic Progressive Disclosure (Tiết Lộ Ngữ Cảnh Tiệm Tiến)**: Nạp từ trên xuống theo 3 bước (`~1.450` token ở Bước 1 -> `~2.500` token ở Bước 2 -> `~3.000` token ở Bước 3).
2. **Martin Fowler Spec-Driven Development (SDD)**: Tách bạch rõ ràng giữa `Kiến trúc tổng thể` -> `Đặc tả phạm vi Module` -> `Kịch bản kiểm thử thực thi`.
3. **BDD / EARS & Bộ Ba Hoare (Hoare Triples)**: Mọi nút kịch bản ở Tầng 3 đều tuân thủ cấu trúc toán học chặt chẽ `{Tiền điều kiện Preconditions} -> [Hành động Action] -> {Hậu điều kiện Expected Postconditions}`.
4. **Andrej Karpathy Spec-Verifier Tripartite**: Mỗi nút kịch bản đều đi kèm một câu lệnh kiểm chứng tự động (`verification_command`) để AI tự chạy test xác minh thực tế.
5. **ContextCraft (`@contextcraft`) 4-Tier AST Compression**: Nén cây cú pháp trừu tượng (AST) theo 4 cấp độ (`TREE` -> `SIGS` -> `SKEL` -> `FULL`) kèm điểm số độ liên quan (`0.00–1.00`), giúp AI biết chính xác hàm nào nằm ở dòng nào mà không cần đọc toàn bộ file dài hàng nghìn dòng.

### 6.2 Bản Đồ 8 Nhánh Module Lớn (`M01`–`M08`)

```mermaid
flowchart TD
    Root["🌳 BƯỚC 1: Gốc Kiến Trúc Tổng Thể\nstep1_architecture_overview.json (~1.450 tokens)\n8 Nhánh Module • 32 Tính Năng Con • 24+ Nút Kịch Bản"]

    Root --> M01["M01: MV3 Service Worker, Cầu Nối WebSocket & Khóa Lease Đa Agent\n(background.js • lib/ws-client.js • lib/dispatch.js • lib/leases.js)"]
    Root --> M02["M02: Bộ Ghép Kênh CDP, Chụp Cây AXTree & Nhãn Set-of-Mark (fXeY)\n(lib/cdp.js • lib/snapshot.js • lib/ax.js • lib/refs.js)"]
    Root --> M03["M03: Sinh Trắc Học Người Thật, Vượt CAPTCHA Chống Bot & 2FA TOTP\n(lib/human.js • lib/actionability.js • lib/auth.js • lib/ai-studio.mjs)"]
    Root --> M04["M04: Điền Biểu Mẫu Thông Minh, Upload File & Tự Động Hóa Email\n(lib/forms.js • lib/tools-actions.js • runEmailComposeSkill)"]
    Root --> M05["M05: Bộ Đệm Mạng HAR, Quản Lý Tải Xuống & Di Chuyển Phiên (Session)\n(lib/network-events.js • lib/downloads.js • lib/session.js)"]
    Root --> M06["M06: Kiểm Toán UI/UX Tự Hành, Tự Vá Lỗi CSS & So Sánh Ảnh Visual Diff\n(lib/a11y.js • lib/tools-visual.js • lib/png.js • lib/mask.js)"]
    Root --> M07["M07: Tự Động Hóa Word Online (.docx), PowerPoint (.pptx) & Canva\n(lib/ai-studio.mjs • Word/PowerPoint/Canva Co-Pilot)"]
    Root --> M08["M08: Khung Chat AI Studio Ghim Phải, Ma Trận 30/30 AGI & Bảo Mật\n(lib/policy.js • lib/sensitive.js • scripts/gate.mjs)"]
```

### 6.3 Cách Ra Lệnh Cho AI Kiểm Thử Từng Nhánh Cụ Thể

Bạn có thể gõ trực tiếp `/step1`, `/step2 M03`, `/step3 M03` trong khung chat AI Studio, hoặc giao việc cho AI Agent bằng câu lệnh mẫu sau:

```text
Hãy đọc file d:\Tools\opencode-chrome-extension\feature_tree_chunks\step1_architecture_overview\step1_architecture_overview.json trước để nắm bản đồ kiến trúc.
Sau đó chỉ nạp nhánh M03 (step2_module_scopes/module_m03_human_biometrics_antibot_captcha_auth.json) và tự chạy kiểm thử toàn bộ 6 nút kịch bản NODE-M03-01..NODE-M03-06 trong step3_execution_nodes/scenarios_m03_human_biometrics_antibot_captcha_auth.json.
```

---

## Chương 7 — Chuyên Sâu: Điều Khiển Sinh Trắc Học Người Thật (`M03`) & Office Online (`M07`)

### 7.1 Cơ Chế Sinh Trắc Học Người Thật (`M03`) Vượt Qua Các Hệ Thống Chống Bot

Các hệ thống chống bot hiện đại (Cloudflare Turnstile, Google reCAPTCHA v2/v3, hCaptcha, DataDome) không chỉ kiểm tra IP mà còn phân tích **động học con trỏ chuột**, **thời gian dừng ngắm mục tiêu**, và **nhịp gõ phím**:

1. **Quỹ Đạo Chuột Đường Cong Cubic Bezier (`generateBezierPath` trong [`lib/human.js`](../lib/human.js))**:
   - Tạo 2 điểm điều khiển ngẫu nhiên $P_1, P_2$ lệch vuông góc với đường nối giữa điểm xuất phát $P_0(x_0, y_0)$ và điểm đích $P_3(x_3, y_3)$:
     $$B(t) = (1-t)^3 P_0 + 3(1-t)^2 t P_1 + 3(1-t) t^2 P_2 + t^3 P_3, \quad t \in [0, 1]$$
   - Cộng thêm **nhiễu rung cơ tay sinh lý học Gaussian** ($\sigma \approx 1.5\text{ px}$) ở các điểm trung gian nhưng luôn hội tụ chính xác tại tọa độ đích cuối cùng.
   - Chống lỗi khoảng cách bằng 0 khi click lặp lại (`LL-M03-02`): nếu con trỏ ảo đang đứng quá gần ô CAPTCHA (`< 45px`), hàm `runCaptchaVerifySkill` sẽ tự động lùi điểm xuất phát ra xa `(-140px, -85px)` trước khi di chuột vào tâm hộp kiểm, đảm bảo luôn sinh ra $\ge 15$ sự kiện `mouseMoved` tự nhiên.
2. **Thời Gian Dừng Ngắm Theo Luật Fitts (`fittsDwellMs` trong [`lib/human.js`](../lib/human.js))**:
   - Mô phỏng thời gian mắt và tay người thật dừng lại xác nhận mục tiêu trước khi nhấn nút chuột:
     $$T_{\text{dwell}} = a + b \log_2\!\left(1 + \frac{D}{W}\right) \in [120\text{ ms}, 280\text{ ms}]$$
3. **Bộ Giải 9 Dạng Thử Thách Tương Tác (`runChallengeSolverSkill` trong [`lib/ai-studio.mjs`](../lib/ai-studio.mjs))**:
   - Tự động nhận diện và vượt qua 9 mẫu thử thách phổ biến:
     1. Hộp kiểm Checkbox / Cloudflare Turnstile / reCAPTCHA (`checkbox`)
     2. Thanh trượt mảnh ghép có kéo lố rồi lùi nhẹ (`slider`, kéo lố `+6px` như người thật rồi trả về tâm)
     3. Nút Nhấn-và-Giữ (`hold`, giữ chuột liên tục `1.800ms`)
     4. Giải toán đố cộng/trừ/nhân (`math`)
     5. Chọn lưới ô ảnh theo yêu cầu (`tile-grid`)
     6. Kéo-thả mảnh ghép vào ô đích (`drag-drop`)
     7. Tương tác vùng vẽ Canvas / xoay hình (`canvas`)
     8. Nhập mã xác thực 2 lớp OTP 6 số (`otp`, kết hợp với `runTotpGeneratorSkill` chuẩn RFC-6238)
     9. Trả lời câu hỏi kiểm tra văn bản (`text-prompt`)

### 7.2 Cơ Chế Tự Động Hóa Word Online, PowerPoint Online & Canva (`M07`)

Các ứng dụng văn phòng đám mây (`word.officeapps.live.com`, `powerpoint.officeapps.live.com`, `onedrive.live.com`) đặt vùng soạn thảo bên trong các khung iframe chéo miền (`OOPIF`) và bề mặt vẽ Canvas tùy biến khiến các lệnh gán DOM thông thường hoàn toàn vô tác dụng:

- **Cô Lập Tuyệt Đối Dữ Liệu Theo Từng Tab (`LL-OFFICE-04`)**:
  - `wordParagraphsByTab` và `pptSlidesByTab` trong [`lib/ai-studio.mjs`](../lib/ai-studio.mjs) lưu trữ đoạn văn và danh sách slide theo khóa `String(tabId)`, đảm bảo khi mở 2 tài liệu ở 2 tab khác nhau sẽ không bao giờ bị trộn lẫn nội dung.
- **Nhận Diện Chế Độ Chỉ Đọc (Read-Only) vs. Chế Độ Chỉnh Sửa (Edit Mode) Trên PowerPoint Online (`LL-OFFICE-01`, `LL-OFFICE-02`)**:
  - Khi mở file PowerPoint trên OneDrive ở **Chế độ Chỉ đọc (`WacFrame_PowerPoint_0`)**, tiện ích sẽ dựng trọn bộ bài thuyết trình trong **Băng Chuyền Slide `16:9` Ngay Trong Khung Chat** và hiển thị nút hướng dẫn chuyển sang **Edit in Browser**, tuyệt đối không bắn phím tắt mù làm đơ trang.
  - Khi ở **Chế độ Chỉnh sửa (Edit Mode)**, nhấn nút **Sync to Web** sẽ điều phối chuỗi phím phần cứng CDP (`Ctrl+M` thêm slide mới, `Tab` nhảy vào khung tiêu đề/nội dung, `Input.insertText` gõ từng ý chính).

---

## Chương 8 — Kiến Trúc Bảo Mật, Quản Trị Chính Sách & 12 Cổng Chất Lượng Tự Động

### 8.1 Mô Hình Bảo Mật Đa Lớp (Defense-in-Depth)

1. **Đặc Quyền Tối Thiểu Chuẩn MV3 (`manifest.json`)**:
   - Chỉ yêu cầu **đúng 6 quyền hạn cốt lõi**: `debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`.
   - **Không dùng `host_permissions` tràn lan** và **không tiêm `content_scripts` mặc định** vào mọi trang web bạn truy cập.
   - **Chính sách CSP nghiêm ngặt**: `script-src 'self'; object-src 'self'` (cấm tuyệt đối `unsafe-eval` và `unsafe-inline`).
2. **Chính Sách Nguồn Truy Cập Mặc Định Đóng (`lib/policy.js`)**:
   - Hỗ trợ danh sách trắng `allowedOrigins` (`checkOrigin(url, policy)`). Các trang nội bộ của trình duyệt (`chrome://`, `chrome-extension://`, `edge://`, Chrome Web Store) luôn bị chặn an toàn (`E_ORIGIN_BLOCKED`).
3. **Bảo Vệ Cầu Nối WebSocket Bằng Mã Thông Báo HMAC & Kiểm Tra Origin**:
   - Cầu nối nội bộ (`ws://127.0.0.1:18760`) từ chối mọi kết nối WebSocket có `Origin` lạ và bắt buộc xác thực token phiên (`test/bridge-security.test.mjs`).
4. **Quét Chống Tấn Công Prompt Injection (`lib/snapshot.js`) & Che Giấu Dữ Liệu Nhạy Cảm Cục Bộ (`lib/sensitive.js`, `F27`)**:
   - Mỗi lần chụp `snapshot`, hệ thống tự động quét các mẫu văn bản ẩn có dấu hiệu tấn công Prompt Injection (`"ignore previous instructions"`, `"system prompt"`, ký tự độ rộng bằng 0) để gắn cảnh báo `promptInjectionWarnings`.
   - Tính năng `F27` (`redactSensitiveText`) tự động che giấu khóa AWS, JWT, Bearer token, địa chỉ email và số thẻ tín dụng chuẩn Luhn ngay trên trình duyệt trước khi gửi ngữ cảnh cho AI.

### 8.2 Hệ Thống 12 Cổng Chất Lượng Tự Động (`scripts/gate.mjs` & `scripts/release-verify.mjs`)

Bạn có thể chạy bộ kiểm định chất lượng 12 cổng bất cứ lúc nào tại thư mục `d:\Tools\opencode-chrome-extension`:

```powershell
node scripts/gate.mjs
node scripts/package.mjs
node scripts/release-verify.mjs
```

| Cổng # | Mã Gate | Tiêu Chí Kiểm Định Tự Động |
|---|---|---|
| **1** | `manifest` | Chuẩn MV3, phiên bản semver, Chrome tối thiểu 116, đúng 6 quyền hạn, không có `host_permissions` và `unsafe-eval`. |
| **2** | `files` | Đảm bảo đầy đủ 37 mô-đun cốt lõi (`background.js`, `popup.*`, `lib/*.js`). |
| **3** | `parse` | Kiểm tra cú pháp `node --check` trên toàn bộ các tệp `.js` và `.mjs`. |
| **4** | `mv3-constraints` | Đảm bảo không có `import()` động, không có `await` ở cấp cao nhất, và không có `eval()` trong mã tiện ích. |
| **5** | `contract` | Đối soát đồng bộ 3 chiều: đăng ký `TOOLS.set()` == `lib/protocol.js` (`97` công cụ) == bảng ánh xạ trong `opencode-chrome-mcp`. |
| **6** | `docs` | Kiểm tra mọi con số công cụ ghi trong `README.md` khớp chính xác với số lượng công cụ thực tế (`97`). |
| **7** | `agents` | Kiểm tra cấu trúc frontmatter của toàn bộ `.opencode/agents/*.md` và đồng bộ với `agents/registry.json`. |
| **8** | `skill` | Kiểm tra gói kỹ năng `skills/opencode-browser-control/SKILL.md` có hướng dẫn xử lý mã lỗi `E_NEED_SNAPSHOT` và nhãn `f1e`. |
| **9** | `size-budget` | Kiểm soát `lib/*.js` gzip `< 128 KB` (hiện tại `123.4 KB`), không file `.js` nào `> 64 KB`, tổng runtime lib gzip `< 260 KB` (hiện tại `259.3 KB`), và không file `.mjs` nào `> 245 KB` raw. |
| **10** | `secrets` | Quét toàn bộ mã nguồn để ngăn chặn rò rỉ khóa AWS, khóa приват RSA/EC, token `sk-` hoặc `ghp_`. |
| **11** | `tests` | Thực thi toàn bộ **636+ bài kiểm thử tự động** (`node --test test/**/*.test.mjs`) với tỷ lệ đạt 100%. |
| **12** | `bridge-security` | Kiểm thử thực tế khả năng chống giả mạo Origin và từ chối token sai trên cầu nối WebSocket MCP. |

---

## Chương 9 — Xử Lý Sự Cố, Phím Tắt & Sổ Tay Bài Học Kinh Nghiệm (`LL-*`)

### 9.1 Bảng Tổng Hợp Phím Tắt Nhanh

| Phím Tắt | Phạm Vi Áp Dụng | Chức Năng Thực Hiện |
|---|---|---|
| `Shift + Alt + O` (hoặc `Ctrl + Shift + Y`) | Trên Mọi Trang Web | Bật / Tắt **Khung Chat AI Studio Ghim Cạnh Phải** (`380px`). |
| `Enter` | Ô Nhập Chat AI Studio | Gửi yêu cầu cho AI hoặc chạy ngay lệnh gạch chéo `/f1`..`/f30`. |
| `Shift + Enter` | Ô Nhập Chat AI Studio | Xuống dòng mới trong ô soạn thảo câu lệnh. |
| `@` | Ô Nhập Chat AI Studio | Mở menu **Chọn & Đính Kèm Ngữ Cảnh Liên Tab (`@tab`)**. |
| `/` | Ô Nhập Chat AI Studio | Gợi ý và kích hoạt **30 Lệnh Tắt AGI Zero-Token** (`/agi`, `/f1`..`/f30`, `/email`, `/captcha`, `/upload`, `/model`, `/group`, `/word`, `/ppt`). |
| `Ctrl + K` (hoặc `/`) | Cổng Tài Liệu (`docs/index.html`) | Mở **Hộp Thoại Tìm Kiếm Toàn Văn Tức Thì** trên toàn bộ 100 công cụ, 30 tính năng AGI và sổ tay `LL-*`. |

### 9.2 Bảng Xử Lý Nhanh Các Sự Cố Thường Gặp

| Hiện Tượng / Mã Lỗi | Nguyên Nhân Gốc Rễ | Cách Khắc Phục Triệt Để |
|---|---|---|
| Lỗi `E_NEED_SNAPSHOT` khi gọi `click` hoặc `type` bằng mã `f0e1` | Tab chưa được chụp `snapshot` lần nào, hoặc vừa chuyển trang khiến bảng tham chiếu cũ bị xóa. | Gọi lệnh `chrome_page(action="snapshot")` trước để sinh bảng nhãn `fXeY` mới nhất. |
| Lỗi `E_STALE_REF` trên một mã `fXeY` đã có | Giao diện SPA (React/Vue) vừa vẽ lại làm thay đổi nút DOM (`backendNodeId`) bên dưới. | Chụp lại `snapshot` với cờ `diff: true` (cực nhẹ token) hoặc truyền thêm `selector` / `text` dự phòng. |
| Lỗi `E_LEASE_CONFLICT` khi chạy nhiều Agent | Một AI Agent khác đang giữ khóa độc quyền (`tabs_lease`) trên `tabId` này. | Mở tab riêng bằng `tabs_open` hoặc giải phóng khóa bằng `tabs_lease(tabId, release=true)`. |
| Lỗi `E_ORIGIN_BLOCKED` trên các trang `chrome://` | Trình duyệt Chrome cấm gắn trình gỡ lỗi `chrome.debugger` vào trang hệ thống `chrome://` hoặc Chrome Web Store. | Chuyển sang tab chứa trang web chuẩn (`http://`, `https://`, `file://`) hoặc cập nhật `allowedOrigins` trong phần Cài đặt. |
| Không mở/điều khiển được `file:///...` (`E_UNSUPPORTED`) | Chrome chưa bật quyền **Allow access to file URLs**, hoặc policy chưa cho phép origin file cục bộ. UNC/network share chưa được hỗ trợ. | Thêm chính xác `file://` vào `allowedOrigins`, mở `chrome://extensions` → extension này → bật **Allow access to file URLs**, rồi thử lại. Extension không tự bật quyền này; trace sẽ che đường dẫn file. |
| Nội dung Word / PowerPoint Online không hiện lên vùng vẽ web | Tài liệu đang mở ở **Chế độ Chỉ đọc (Read-Only)** trên OneDrive, hoặc chưa chuyển tiêu điểm vào khung soạn thảo. | Nhấn nút chuyển sang **Chế độ Chỉnh sửa (Edit in Browser)** trên thanh công cụ Office Online, sau đó nhấn **Sync to Web** trên thẻ Slide/Word trong khung chat. |

### 9.3 Danh Mục Sổ Tay Bài Học Kinh Nghiệm Kỹ Thuật (`LL-*`)

Toàn bộ các lỗi thực tế từng gặp và giải pháp phòng tránh tái sử dụng cho mọi dự án đều được lưu trữ tại [`docs/LESSONS-LEARNED.md`](./LESSONS-LEARNED.md) và `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`:

| Mã Bài Học | Lĩnh Vực | Quy Tắc Kỹ Thuật Cốt Lõi Để Tái Sử Dụng |
|---|---|---|
| **`LL-CORE-01`..`04`** | Kiến Trúc Cốt Lõi | Tách biệt các mô-đun chạy trong Service Worker (`lib/*.js` `< 64 KB`/file, tổng nén gzip `< 128 KB`) khỏi các mô-đun giao diện/AI lớn (`*.mjs`) nạp theo yêu cầu. |
| **`LL-MV3-01`..`03`** | Chrome MV3 | Tuyệt đối không dùng `import()` động, `await` ở cấp ngoài cùng, hoặc `eval()` trong MV3 Service Worker; lưu trạng thái bền vững vào `chrome.storage.local`. |
| **`LL-CDP-01`..`04`** | Giao Thức CDP & OOPIF | Luôn bật `Target.setAutoAttach({ autoAttach: true, waitForDebuggerOnStart: false, flatten: true })` để xuyên qua các khung iframe chéo miền (Word Online, Cloudflare Turnstile). |
| **`LL-OFFICE-01`..`04`** | Office Online | Không bắn phím tắt `Ctrl+M` khi PowerPoint đang ở chế độ Chỉ đọc (Read-Only); cô lập trạng thái tài liệu theo từng `tabId` (`wordParagraphsByTab[tabId]`, `pptSlidesByTab[tabId]`). |
| **`LL-GEMINI-01`..`03`** | Xử Lý JSON Đa LLM | Luôn bóc tách hàng rào Markdown và cân bằng ngoặc nhọn (`extractBalancedJson`) trước khi gọi `JSON.parse()` trên phản hồi của LLM. |
| **`LL-UI-01`..`08`** | Giao Diện Ghim Phải | Ghim cố định khung chat AI Studio rộng `380px` ở cạnh phải (`html { margin-right: 380px }`) để không bao giờ che khuất trang web đang điều khiển. |
| **`LL-AGI-01`..`05`** | 30 Kỹ Năng AGI | Ưu tiên định tuyến các lệnh `/f1`..`/f30` qua **Luồng 0-Token (Zero-Token Fast Path)** trước khi gọi API LLM; dùng `crypto.subtle` HMAC-SHA1 cho mã 2FA TOTP chuẩn RFC-6238 (`F21`). |
| **`LL-TREE-01`..`02`** | Kỹ Thuật Ngữ Cảnh | Kết hợp Tiết lộ tiệm tiến 3 bước (`Step 1 -> Step 2 -> Step 3`), Bộ ba Hoare, Trình kiểm chứng Karpathy và Nén AST 4 mức `ContextCraft` (`TREE/SIGS/SKEL/FULL`) để triệt tiêu Context Rot. |
| **`LL-M03-01`..`02`** | Sinh Trắc Học & Ý Định | Luôn dùng biểu thức chính quy có ranh giới từ (`/\b(ppt\|powerpoint\|slides?)\b/i` và `/\b(word\|google docs)\b/i`) để từ `"slider"` và `"password"` không bao giờ bị nhận nhầm thành `"slide"` hay `"word"`; đảm bảo khoảng cách tiếp cận chuột tối thiểu `45px` trước khi click CAPTCHA. |


## Thao tác khi tab hoặc cửa sổ ở nền

Các lệnh CDP Input (gõ phím, IME, chọn vùng bằng phím và cuộn bằng Input) chỉ được gửi khi Chrome xác nhận cả tab đích đang active và cửa sổ chứa nó đang focused. Nếu không đọc được một trong hai trạng thái, extension từ chối với E_TAB_BACKGROUND trước khi focus phần tử hoặc gửi Input; extension không tự đưa cửa sổ ra trước.

Đường click DOM có thể dispatch click không trusted trong tab nền, nhưng phản hồi chỉ xác nhận đã dispatch. Dùng snapshot/assert hoặc postcondition riêng để xác nhận thay đổi ứng dụng trước khi tiếp tục; không tự động gửi lại click.
