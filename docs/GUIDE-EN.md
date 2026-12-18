# OpenCode Chrome Extension (`v2.42.0`) — Complete Developer & User Documentation (English Edition)

> **2.42.0 browser-only update:** 100 internal browser handlers are routed through five grouped MCP tools; the optional memory companion is separate. Snapshot ambiguity/reuse/diff and bounded extraction are described in [release notes](../CHANGELOG.md). Use the current [MCP connection guide](MCP-CONNECT.md) and [performance trace guide](PERF-TRACE.md). Older feature descriptions below are not new benchmark or token-saving measurements for this release.

> **The Definitive Guide to the AGI-Grade Low-Token Browser Agent, 30/30 Autonomous Skills (`F01`–`F30`), 100 Browser Tools, Human Biometric CDP Control, and the 5-in-1 Progressive Disclosure Feature Tree.**
>
> 🌐 **Interactive Web Portal:** Open [`docs/index.html`](./index.html) in Chrome for the full 3-column interactive documentation portal with 1-click **🇬🇧 English / 🇻🇳 Tiếng Việt** switching and `Ctrl+K` instant search.
> 🇻🇳 **Tài liệu Tiếng Việt:** Xem toàn tập hướng dẫn bằng Tiếng Việt tại [`docs/GUIDE-VI.md`](./GUIDE-VI.md).

---

## Table of Contents

1. [Chapter 1 — Overview & Core Philosophy](#chapter-1--overview--core-philosophy)
2. [Chapter 2 — 5-Minute Quickstart & Installation](#chapter-2--5-minute-quickstart--installation)
3. [Chapter 3 — Right-Pinned AI Studio & Popup Control Center](#chapter-3--right-pinned-ai-studio--popup-control-center)
4. [Chapter 4 — Complete 30/30 Active AGI Features Reference (`F01`–`F30`)](#chapter-4--complete-3030-active-agi-features-reference-f01f30)
5. [Chapter 5 — Complete 100 Browser Tools & JSON-RPC 2.0 API Reference](#chapter-5--complete-97-browser-tools--json-rpc-20-api-reference)
6. [Chapter 6 — Progressive Disclosure Feature Tree & ContextCraft Architecture (`M01`–`M08`)](#chapter-6--progressive-disclosure-feature-tree--contextcraft-architecture-m01m08)
7. [Chapter 7 — Deep Dive: Human Biometric Control (`M03`) & Office Online Co-Pilot (`M07`)](#chapter-7--deep-dive-human-biometric-control-m03--office-online-co-pilot-m07)
8. [Chapter 8 — Security Architecture, Policy Governance & 12 Quality Gates](#chapter-8--security-architecture-policy-governance--12-quality-gates)
9. [Chapter 9 — Troubleshooting, Keyboard Shortcuts & Engineering Playbook (`LL-*`)](#chapter-9--troubleshooting-keyboard-shortcuts--engineering-playbook-ll-)

---

## Chapter 1 — Overview & Core Philosophy

**OpenCode Chrome Extension (`v2.42.0`)** is a production-hardened, zero-dependency Chrome Manifest V3 extension and Model Context Protocol (MCP) browser automation bridge. Unlike headless Playwright/Puppeteer bots that spin up clean, easily fingerprinted browser profiles and dump 80,000+ raw HTML tokens into an LLM's context window, **OpenCode operates directly inside your real, logged-in Chromium browser session** (`Chrome`, `Edge`, `Brave`, `Vivaldi`) with human biometric fidelity and up to **95% token reduction**.

### 1.1 The Four Architectural Pillars

| Pillar | Traditional Browser Agents (Playwright / Raw DOM) | OpenCode Chrome Extension (`v2.42.0`) |
|---|---|---|
| **Session Authenticity** | Spawns a separate profile; loses cookies, corporate SSO, and Passkeys; sets `navigator.webdriver = true`. | Attaches natively to your **live, authenticated tabs** via `chrome.debugger` (CDP `1.3`) with `navigator.webdriver = false`. |
| **Token Efficiency** | Sends full DOM HTML (`50,000–120,000` tokens per page) or expensive multi-megabyte screenshots on every turn. | **Set-of-Mark (`fXeY`) Compact Grounding** (`~800–1,500` tokens) + **Zero-Token Fast Path** (`0 LLM tokens` for `/f1`..`/f30` deterministic skills) + **Prompt-Cache Context Diffing (`F24`)**. |
| **Human-Like Interaction** | Instantaneous synthetic `element.click()` or linear cursor teleports that fail Cloudflare Turnstile / hCaptcha / Canvas apps. | **Cubic Bezier Mouse Trajectories**, **Fitts's Law Dwell Timing (`120–280ms`)**, **Gaussian Micro-Tremor (`1.5px`)**, and **Digram Keyboard Cadence** via hardware-level CDP `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`. |
| **Context Engineering** | Monolithic codebase dumps that trigger LLM *"Context Rot"* and *"Lost in the Middle"* hallucinations. | **Unified 5-in-1 Progressive Disclosure Feature Tree** (`Step 1 Architecture -> Step 2 Module Scopes -> Step 3 Hoare/BDD Execution Nodes`) + **ContextCraft 4-Tier AST Compression (`TREE`/`SIGS`/`SKEL`/`FULL`)**. |

### 1.2 System Architecture Diagram

```mermaid
flowchart LR
    subgraph IDE["AI Agent / IDE Surface"]
        CC["Claude Code / OpenCode CLI"]
        CUR["Cursor / VS Code MCP"]
        CHAT["Right-Pinned In-Page AI Studio\n(lib/ai-studio.mjs)"]
    end

    subgraph Bridge["Local MCP & WS Bridge"]
        MCP["opencode-chrome-mcp\n(7 Multiplexed MCP Tools)"]
        WS["WebSocket Bridge\nws://127.0.0.1:18760\n(HMAC Token + Origin Guard)"]
    end

    subgraph MV3["Chrome Extension MV3 (background.js)"]
        DISP["RPC Dispatcher & Lease Manager\n(lib/dispatch.js • lib/leases.js)"]
        TOOLS["100 Registered Browser Tools\n(lib/tools.js • lib/tools-actions.js)"]
        AGI["30/30 Active AGI Skills (F01–F30)\n(Zero-Token Fast Path + Multi-LLM)"]
        CDP["CDP 1.3 Session Multiplexer\n(lib/cdp.js • OOPIF Auto-Attach)"]
    end

    subgraph Browser["Live Authenticated Browser Tabs"]
        WEB["Any Website / SPA / Shadow DOM"]
        BOT["Cloudflare / reCAPTCHA / 2FA TOTP"]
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

## Chapter 2 — 5-Minute Quickstart & Installation

### 2.1 Prerequisites
- **Node.js**: `v20.11.0` or newer (`node --version`).
- **Browser**: Google Chrome `v116+`, Microsoft Edge `v116+`, Brave, or Vivaldi.

### 2.2 Step 1: Load the Unpacked Chrome Extension
1. Clone or open the repository at `d:\Tools\opencode-chrome-extension`.
2. Open your Chromium browser and navigate to `chrome://extensions`.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** (top-left button) and select the folder:
   ```text
   d:\Tools\opencode-chrome-extension
   ```
5. Pin **OpenCode Browser Control (`v2.42.0`)** to your Chrome toolbar.

### 2.3 Step 2: Start or Configure the MCP Server (`opencode-chrome-mcp`)

Choose your AI coding environment below to connect the extension's **100 browser tools** via the local WebSocket bridge (`ws://127.0.0.1:18760`):

#### Option A — Claude Code (`claude_desktop_config.json` or `.mcp.json`)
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

#### Option B — Cursor / VS Code (`.cursor/mcp.json` or `.vscode/mcp.json`)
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

#### Option C — OpenCode CLI (`opencode.json`)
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

### 2.4 Step 3: Verify Connection & Run Your First Zero-Token Command
1. Click the **OpenCode** icon in the Chrome toolbar (or press `Shift+Alt+O` on any webpage) to open the **Right-Pinned AI Studio Side-Panel**.
2. Type `/agi` or `/f5` in the chat box and press `Enter`:
   - `/agi` renders the interactive **30/30 Active AGI Capabilities Matrix** (`activeCount: 30, roadmapCount: 0`) in `0 LLM tokens`.
   - `/f5` runs the **Universal CAPTCHA & Anti-Bot Verification Skill** with a human Cubic Bezier trajectory and Fitts's Law dwell time.

---

## Chapter 3 — Right-Pinned AI Studio & Popup Control Center

OpenCode provides two synchronized user interfaces:
1. **The Popup Control Center (`popup.html` / `popup.js`)**: A 6-tab engineering workbench accessible from the Chrome toolbar icon (`Overview`, `AI Studio`, `Visual QA`, `Recorder`, `Capabilities`, `Settings`).
2. **The Right-Pinned In-Page AI Studio (`lib/ai-studio.mjs`)**: A sleek `380px` ChatGPT-style side-panel docked to the right edge of your active webpage (`margin-right: 380px`), keeping 100% of the target website visible while you chat or automate tasks.

### 3.1 Chat Mode vs. Work Mode

| Mode | Badge | Behavior & Best Use Case |
|---|---|---|
| **Chat Mode** | `💬 Chat` | Reads the current page (or `@tab` mentioned tabs) and answers questions, summarizes content, extracts tables, or drafts replies without mutating the DOM unless explicitly asked. |
| **Work Mode** | `⚡ Work` | Autonomous multi-step agent loop: takes an AXTree + Set-of-Mark snapshot, plans sub-goals (`F25`), dispatches hardware-level CDP clicks/typing/uploads, verifies DOM settlement (`lib/settle.js`), and auto-recovers on selector changes (`F15`). |

### 3.2 Multi-Provider API Key Vault & Live Model Switcher (`F07`)

You can configure API keys in the **🔑 Key Settings Modal** (stored exclusively in `chrome.storage.local`, never transmitted to third parties) or switch models mid-conversation with `/model`:

| Provider | Supported Models | Slash Command Shortcut |
|---|---|---|
| **Google Gemini** | `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-2.0-flash` | `/model gemini-2.5-flash` or `/model gemini-2.5-pro` |
| **Anthropic Claude** | `claude-sonnet-4-20250514`, `claude-3-7-sonnet-latest`, `claude-3-5-haiku-latest` | `/model claude-sonnet-4-20250514` |
| **OpenAI** | `gpt-4.1`, `gpt-4.1-mini`, `o3-mini`, `gpt-4o` | `/model gpt-4.1` |
| **OpenRouter / DeepSeek / Groq** | `deepseek/deepseek-r1`, `llama-3.3-70b-versatile` | `/model deepseek-r1` |
| **Local Ollama (Zero-Cloud)** | `qwen2.5-coder:14b`, `llama3.2-vision` (`http://127.0.0.1:11434`) | `/model ollama/qwen2.5-coder:14b` |

> **Tip — Zero-Token Fast Path:** All 30 slash commands (`/f1`..`/f30`, `/email`, `/captcha`, `/upload`, `/model`, `/group`, `/word`, `/ppt`, `/read`, `/chain`, `/step1`..`/step3`) execute deterministically inside `lib/ai-studio.mjs` **even without an API key (`0 LLM tokens`)**!

### 3.3 Multimodal Composer Bar Controls

- **`@tab` Mention Picker**: Type `@` in the chat input to attach live context from any open browser tab (`[Tab #ID]`) without switching tabs.
- **`📎 Upload File` (`F06`)**: Attach local files (PDF, PNG, DOCX, CSV, ZIP) and inject them directly into `<input type="file">` or drag-and-drop zones via CDP `DOM.setFileInputFiles`.
- **`🎙️ Voice Input`**: Dictate commands in Vietnamese (`vi-VN`) or English (`en-US`) via the Web Speech API.
- **`🗂️ Smart Tab Grouping` (`F08`)**: Click the `🗂️ Group` button or type `/group` to cluster all open tabs into color-coded Chrome Tab Groups by semantic domain (`AI & Research`, `Dev & GitHub`, `Office & Docs`, `Mail & Social`, `Media`).
- **In-Chat Slide Deck Carousel & Word `.DOC` Card (`M07`)**: When editing PowerPoint Online (`F10`), Canva, or Word Online (`F09`), the chat panel renders an interactive **Slide Deck Carousel** (`16:9` slide cards with speaker notes and `Sync to Web`) or a structured **Word `.DOC` Card** directly inside the conversation stream.

---

## Chapter 4 — Complete 30/30 Active AGI Features Reference (`F01`–`F30`)

All **30 AGI Browser Agent features** are **100% ACTIVE** (`activeCount: 30, roadmapCount: 0` in [`lib/ai-studio.mjs`](../lib/ai-studio.mjs)). Every feature can be triggered via:
1. **Deterministic Slash Commands** (`/f1` through `/f30` plus semantic aliases like `/email`, `/captcha`, `/upload`, `/model`, `/group`, `/word`, `/ppt`) — **0 LLM tokens**.
2. **Natural Language Prompts** in **English** or **Vietnamese**.

### 4.1 Tier 1 — Core Human Browser Control (`F01`–`F08`)

| ID | Feature Name | Slash Command | English Natural Prompt Example | Vietnamese Natural Prompt Example | Core Engine & Verification Output |
|---|---|---|---|---|---|
| **`F01`** | **Set-of-Mark (`fXeY`) Compact Grounding** | `/f1` | `"Index all interactive elements on this page with Set-of-Mark fXeY IDs"` | `"Đánh chỉ mục các phần tử tương tác trên trang bằng nhãn fXeY"` | Assigns deterministic frame+element refs (`f0e1`, `f0e2`, `f1e1`), cutting prompt context by **92%**. |
| **`F02`** | **Biometric Bezier Mouse & Fitts's Law** | `/f2 [x,y]` | `"Move mouse like a real human along a Cubic Bezier curve to 420, 310"` | `"Di chuyển chuột như người thật theo đường cong Bezier tới 420, 310"` | Generates 18–35 Cubic Bezier steps + `1.5px` Gaussian tremor + `120–280ms` Fitts's Law hover dwell. |
| **`F03`** | **Human Digram Keyboard Cadence** | `/f3 [text]` | `"Type 'Hello OpenCode AGI!' with human digram cadence and burst pauses"` | `"Gõ chuỗi 'Xin chào OpenCode!' với nhịp bàn phím sinh trắc học người thật"` | Dispatches realistic keydown/keyup intervals (`35–145ms`), punctuation micro-pauses, and natural rhythm. |
| **`F04`** | **Universal Email Composer & Auto-Send** | `/f4` or `/email` | `"/email to:team@company.com | subject:Weekly Report | body:All 12 gates passed. | send"` | `"Soạn email gửi tới team@company.com tiêu đề Báo cáo tuần nội dung Đã hoàn thành dự án"` | Auto-detects Gmail, Outlook Live/365, Yahoo, ProtonMail, or any form; fills To/Subject/Body; optional `--send`. |
| **`F05`** | **CAPTCHA & Anti-Bot Challenge Verification** | `/f5` or `/captcha` | `"Verify and pass the Cloudflare Turnstile / reCAPTCHA / slider challenge"` | `"Xác thực vượt qua bảng kiểm tra chống bot CAPTCHA / Cloudflare trên trang"` | Pierces cross-origin CAPTCHA iframes (`OOPIF`), computes viewport coordinates, and executes human Bezier click/drag + 9-archetype solver. |
| **`F06`** | **Universal File Upload & Drag-Drop Injector** | `/f6` or `/upload` | `"/upload report.pdf into the file upload input on this page"` | `"Tải file report.pdf lên ô upload tài liệu của trang web này"` | Bypasses OS native file dialogs via CDP `DOM.setFileInputFiles` or synthesizes `DataTransfer` `drop` events. |
| **`F07`** | **Live Multi-Provider Model Switcher** | `/f7` or `/model` | `"/model claude-sonnet-4-20250514"` | `"Đổi model AI sang gemini-2.5-pro để phân tích chuyên sâu"` | Hot-swaps active provider/model (`Gemini`, `Claude`, `OpenAI`, `OpenRouter`, `Ollama`) mid-session in `0ms`. |
| **`F08`** | **Semantic Tab Grouping & Workspace Organizer** | `/f8` or `/group` | `"Organize and group all my open browser tabs by topic"` | `"Gom nhóm tự động tất cả các tab đang mở theo chủ đề công việc"` | Classifies tabs by URL/title and invokes `chrome.tabs.group` + `chrome.tabGroups.update` with color labels. |

### 4.2 Tier 2 — Office, Docs & Knowledge Synthesis (`F09`–`F16`)

| ID | Feature Name | Slash Command | English Natural Prompt Example | Vietnamese Natural Prompt Example | Core Engine & Verification Output |
|---|---|---|---|---|---|
| **`F09`** | **Word Online & Google Docs Co-Pilot** | `/f9` or `/word` | `"/word Draft a 5-section Software Architecture Specification on Cloud Security"` | `"/word Soạn thảo báo cáo kiến trúc hệ thống bảo mật đám mây gồm 5 phần"` | Isolates state per tab (`wordParagraphsByTab`), renders an in-chat `.DOC` card, and injects paragraphs into Word Online / Google Docs. |
| **`F10`** | **PowerPoint Online & Canva Slide Deck Studio** | `/f10` or `/ppt` | `"/ppt Create a 6-slide executive pitch deck on AI Agent Automation"` | `"/ppt Thiết kế bài thuyết trình 6 slide về Tự động hóa AI Agent"` | Isolates slides per tab (`pptSlidesByTab`), renders the interactive `16:9` Slide Carousel, and syncs via CDP hardware keys in Edit mode. |
| **`F11`** | **Cross-Tab Deep Research Synthesizer (`@tab`)** | `/f11` or `/read` | `"Synthesize key findings across @tab1 and @tab2 into a comparison table"` | `"Đọc và tổng hợp bảng so sánh dữ liệu từ tất cả các tab đang mở"` | Harvests clean Markdown/text across multiple tabs in parallel and builds a cited comparison matrix. |
| **`F12`** | **Smart Form Auto-Fill & Profile Memory** | `/f12 [profile]` | `"/f12 name=Alex Nguyen | email=alex@example.com | role=Staff Engineer"` | `"Tự động điền biểu mẫu đăng ký trên trang với hồ sơ cá nhân đã lưu"` | Matches labels, `aria-label`, `placeholder`, and `name` attributes to fill inputs, `<select>`, and checkboxes. |
| **`F13`** | **YouTube & Video Lecture Transcript Summarizer** | `/f13` | `"Extract video captions, timestamps, and key takeaways from this lecture"` | `"Tóm tắt nội dung video bài giảng kèm mốc thời gian (timestamps)"` | Extracts `<track>` captions, YouTube transcript segments, and chapter markers into structured study notes. |
| **`F14`** | **E-Commerce Price, Coupon & Spec Comparison** | `/f14` | `"Extract all product prices, ratings, and discount codes on this page"` | `"Quét giá sản phẩm, mã giảm giá và so sánh thông số trên trang thương mại điện tử"` | Parses JSON-LD `Product` schema, currency strings, ratings, and coupon badges into a structured price table. |
| **`F15`** | **Self-Healing Selector & Action Memory** | `/f15` | `"Build a self-healing multi-anchor selector fingerprint for the primary CTA"` | `"Tạo bộ nhớ selector tự phục hồi khi giao diện web thay đổi class CSS"` | Records 5 fallback anchors (`id`, `data-testid`, `role+name`, text hash, relative geometry) to survive UI redesigns. |
| **`F16`** | **Natural Language Macro Recorder & Replay** | `/f16` or `/chain` | `"/chain click #login -> type user@demo.com -> press Enter"` | `"Ghi lại chuỗi thao tác macro và phát lại tự động trên trang"` | Records and replays deterministic multi-step browser macros stored in `chrome.storage.local`. |

### 4.3 Tier 3 — Autonomous Web Dev, QA & Monitoring (`F17`–`F23`)

| ID | Feature Name | Slash Command | English Natural Prompt Example | Vietnamese Natural Prompt Example | Core Engine & Verification Output |
|---|---|---|---|---|---|
| **`F17`** | **Autonomous UI/UX Audit & Closed-Loop CSS Auto-Fix** | `/f17` | `"Run a 5-pillar WCAG + contrast + touch-target audit and auto-fix CSS issues"` | `"Kiểm toán giao diện UI/UX (độ tương phản, vùng bấm, tràn lề) và tự động vá CSS"` | Audits WCAG AA contrast, `<44x44px` touch targets, horizontal overflow, and broken images; injects live CSS fixes. |
| **`F18`** | **Pixel-Diff Visual Regression Guard** | `/f18` | `"Capture a visual baseline and run a pixel-diff regression check"` | `"Chụp ảnh chuẩn baseline và so sánh sai lệch điểm ảnh (Visual Diff)"` | Computes structural & layout geometry signature diffs (`lib/tools-visual.js`) with dynamic region masking (`lib/mask.js`). |
| **`F19`** | **Background Cron & Page Change Monitor** | `/f19` | `"Monitor this page every 5 minutes for stock availability or DOM changes"` | `"Theo dõi ngầm trang web này và báo động khi nội dung hoặc giá thay đổi"` | Schedules MV3 `chrome.alarms` background checks and computes SHA-256 content hashes for change alerts. |
| **`F20`** | **Multi-Page Table & Pagination Scraper** | `/f20` | `"Extract all rows from data tables on this page into CSV/JSON"` | `"Trích xuất toàn bộ bảng dữ liệu nhiều trang sang định dạng JSON/CSV"` | Extracts `<table>`, ARIA grids (`[role="grid"]`), and pagination controls (`Next`, `rel="next"`) into clean JSON/CSV. |
| **`F21`** | **RFC-6238 2FA TOTP & WebAuthn Passkey Helper** | `/f21 [secret]` | `"/f21 JBSWY3DPEHPK3PXP — generate 6-digit TOTP and fill the OTP input"` | `"Sinh mã xác thực 2 lớp 2FA TOTP 6 chữ số và tự động điền vào ô OTP"` | Computes genuine **RFC-6238 HMAC-SHA1** 6-digit TOTP codes via WebCrypto (`crypto.subtle`) and fills split/single OTP inputs. |
| **`F22`** | **Network HAR & API Reverse-Engineering Inspector** | `/f22` | `"Inspect all XHR/Fetch API calls, latency, and status codes on this page"` | `"Phân tích các gói tin mạng XHR/Fetch API và thời gian phản hồi trên trang"` | Summarizes `performance.getEntriesByType('resource')` and CDP network ring-buffer events (`lib/network-events.js`). |
| **`F23`** | **Shadow DOM & Cross-Origin OOPIF Piercer** | `/f23` | `"Pierce all open Shadow DOM roots and cross-origin iframes on this page"` | `"Xuyên thấu toàn bộ Shadow DOM và các khung iframe chéo tên miền (OOPIF)"` | Recursively traverses nested `shadowRoot` trees and enumerates all `<iframe>` targets (`Target.setAutoAttach`). |

### 4.4 Tier 4 — AGI Cognitive & Security Governance (`F24`–`F30`)

| ID | Feature Name | Slash Command | English Natural Prompt Example | Vietnamese Natural Prompt Example | Core Engine & Verification Output |
|---|---|---|---|---|---|
| **`F24`** | **Prompt-Cache Context Diffing (`90% Token Saver`)** | `/f24` | `"Compute incremental DOM context delta since the last snapshot"` | `"Tính toán phần chênh lệch ngữ cảnh DOM (Delta Diff) để tiết kiệm 90% token"` | Hashes DOM blocks per tab and transmits only added/removed/mutated nodes (`lib/snapshot.js` diff mode). |
| **`F25`** | **Sub-Goal Planner & Self-Reflection Verifier** | `/f25 [goal]` | `"/f25 Log in, navigate to Billing, and download the latest invoice PDF"` | `"/f25 Lập kế hoạch phân rã mục tiêu con kèm điều kiện kiểm chứng Hoare Triple"` | Decomposes complex goals into `{Precondition} -> [Action] -> {Expected Verifier}` checkpoints. |
| **`F26`** | **Universal Social & Messaging Reply Co-Pilot** | `/f26 [reply]` | `"/f26 Thanks for the update! We will review the PR today."` | `"/f26 Cảm ơn bạn, mình đã nhận được thông tin và sẽ phản hồi sớm!"` | Detects active chat threads on Slack, Discord, Zalo Web, LinkedIn, or X and injects context-aware replies. |
| **`F27`** | **Client-Side PII, Secret & Credit-Card Redactor** | `/f27` | `"Scan and mask all API keys, JWTs, emails, and credit cards before LLM send"` | `"Quét và che giấu toàn bộ khóa API, mật khẩu, thẻ tín dụng trước khi gửi lên AI"` | Redacts AWS keys, Bearer tokens, JWTs, API keys, and Luhn credit card numbers (`lib/sensitive.js`) locally. |
| **`F28`** | **Multi-Modal Canvas / WebGL Vision Grounding** | `/f28 [x,y]` | `"/f28 50%, 50% — ground and click the center of the HTML5 Canvas / Figma board"` | `"/f28 Định vị tọa độ thị giác trên vùng vẽ Canvas / WebGL / Bản đồ và click"` | Inventories `<canvas>`, WebGL contexts, and large `<svg>` viewports and dispatches biometric Bezier clicks/drags. |
| **`F29`** | **Human-in-the-Loop (HITL) High-Risk Confirm Gate** | `/f29` | `"Audit all high-risk payment, delete, and transfer buttons on this page"` | `"Kiểm tra cổng an toàn HITL cho các nút Thanh toán, Xóa dữ liệu, Chuyển tiền"` | Intercepts destructive/financial actions (`Pay`, `Delete`, `Transfer`, ` Checkout`) and requires explicit user approval. |
| **`F30`** | **Cross-Session Episodic Memory Graph** | `/f30` | `"Record this workflow episode and query the cross-session knowledge graph"` | `"Lưu ký ức dài hạn liên phiên (Episodic Memory Graph) cho tên miền này"` | Persists domain entities, verified selectors, and task outcomes in `chrome.storage.local` across browser restarts. |

---

## Chapter 5 — Complete 100 Browser Tools & JSON-RPC 2.0 API Reference

The extension registers exactly **100 browser automation tools** in [`lib/protocol.js`](../lib/protocol.js) (`TOOL_NAMES`), exposed to AI agents via **five grouped MCP views** in `opencode-chrome-mcp` (`chrome_tab`, `chrome_page`, `chrome_act`, `chrome_cdp`, `chrome_capabilities`) or directly over the WebSocket JSON-RPC 2.0 bridge.

### 5.1 Category 1 — Tab Management & Multi-Agent Leasing (5 Tools)

| Tool Name | MCP Wrapper | Required / Optional Parameters | Description & Return Payload |
|---|---|---|---|
| `tabs_list` | `chrome_tabs(action="list")` | `{}` | Lists all open tabs across windows (`id`, `url`, `title`, `active`, `windowId`, `leaseOwner`). |
| `tabs_open` | `chrome_tabs(action="open")` | `{ url: string, active?: boolean }` | Opens a new browser tab and waits for initial navigation readiness. |
| `tabs_close` | `chrome_tabs(action="close")` | `{ tabId: number }` | Closes the specified tab and releases any attached CDP debugger session. |
| `tabs_activate` | `chrome_tabs(action="activate")` | `{ tabId: number }` | Brings the specified tab and its parent window to the foreground. |
| `tabs_lease` | `chrome_tabs(action="lease")` | `{ tabId: number, clientId?: string, ttlMs?: number, release?: boolean }` | Acquires or releases a cooperative multi-agent mutex lock (`lib/leases.js`, default TTL `60,000ms`) so parallel agents never collide on the same tab. |

### 5.2 Category 2 — Navigation & History Control (4 Tools)

| Tool Name | MCP Wrapper | Parameters | Description |
|---|---|---|---|
| `navigate` | `chrome_navigate(action="goto")` | `{ tabId?: number, url: string, waitUntil?: "load"\|"networkidle" }` | Navigates the tab to `url`, enforces `allowedOrigins` policy (`lib/policy.js`), and invalidates stale `fXeY` refs. |
| `navigate_back` | `chrome_navigate(action="back")` | `{ tabId?: number }` | Navigates backward in tab history and settles the DOM. |
| `navigate_forward` | `chrome_navigate(action="forward")` | `{ tabId?: number }` | Navigates forward in tab history. |
| `navigate_reload` | `chrome_navigate(action="reload")` | `{ tabId?: number, ignoreCache?: boolean }` | Reloads the active tab (optionally bypassing browser cache). |

### 5.3 Category 3 — Observation, AXTree Snapshot & Grounding (7 Tools)

| Tool Name | MCP Wrapper | Parameters | Description |
|---|---|---|---|
| `snapshot` | `chrome_page(action="snapshot")` | `{ tabId?: number, mode?: "compact"\|"full", diff?: boolean, force?: boolean, annotate?: boolean, redact?: boolean }`; `diff` adds a Merkle region summary, `force` bypasses the AX cache after JS-only DOM mutation. | | Builds the unified **DOM + Accessibility Tree (AXTree) + OOPIF Snapshot** with `fXeY` Set-of-Mark IDs, incremental delta diffing (`diff: true`), and prompt-injection warnings. |
| `find` | `chrome_page(action="find")` | `{ tabId?: number, query?: string, role?: string, text?: string }` | Searches the current snapshot for matching interactive elements and returns ranked `fXeY` candidates with confidence scores. |
| `read_text` | `chrome_page(action="text")` | `{ tabId?: number, selector?: string, maxLength?: number }` | Extracts clean visible text or Markdown from the page or a specific CSS selector. |
| `screenshot` | `chrome_page(action="screenshot")` | `{ tabId?: number, fullPage?: boolean, annotate?: boolean, format?: "png"\|"jpeg" }` | Captures a viewport or full-page screenshot (with optional red Set-of-Mark `[f0e1]` bounding-box overlays). |
| `pdf` | `chrome_page(action="pdf")` | `{ tabId?: number, landscape?: boolean, printBackground?: boolean }` | Renders the page to a base64 PDF via CDP `Page.printToPDF`. |
| `console_messages` | `chrome_page(action="console")` | `{ tabId?: number, level?: "error"\|"warn"\|"all", clear?: boolean }` | Retrieves captured browser console logs and uncaught page exceptions. |
| `highlight` | `chrome_act(action="highlight")` | `{ tabId?: number, ref?: string, selector?: string }` | Draws a visual highlight box around the target element for user inspection. |

#### Advisory control summary — `snapshot` with `controlSummary: true`

An opt-in, read-only flag on the **existing** `snapshot` action. It is separate
from the retained `observe` / `observe_read` / `observe_cite` / `observe_revoke`
path: it creates **no retained observation and no `obsId`** in the observe store,
so there is nothing to read back, cite or revoke later. Ordinary `snapshot`
caching is **unchanged** — the flag does not disable or alter the normal AX cache,
the snapshot baseline, or the existing per-client store entry.

```json
{"action":"snapshot","tabId":123,"controlSummary":true}
```

- **Off by default.** Omitting the flag (or sending `false`) keeps normal `snapshot`
  output byte-for-byte; no header is added.
- When on, the reply is the normal snapshot text plus one fixed advisory header as
  its **first line**:

```
[control-summary advisory=true untrusted=true visibilityMeasured=false emitted=<n> observed=<n> truncated=<true|false> capped=<true|false>]
```

- `emitted` / `observed` count control rows, not options. `truncated=true` means rows
  were dropped by a cap or the byte budget — including zero rows surviving. `capped=true`
  means a walk cap was hit. `unknown` means the metadata was absent, and it is never
  a fabricated `0`/`false`.

Counts and limits, stated honestly:

- **Observed AX counts, not logical totals.** Only roles `option`, `menuitem`,
  `menuitemcheckbox` and `menuitemradio` are counted; `treeitem` is not an option.
  A count is what this AX read saw inside the control's subtree under the caps —
  never a declared `aria-setsize`, never a virtualized list's true length.
- **AX presence is not visibility.** Hidden options can still be in the AX tree, so
  nothing claims an option is visible or what the user sees (`visibilityMeasured=false`).
- **Collapsed is unknown, not zero.** A collapsed ARIA combobox with no popup subtree
  and no resolvable `controls` relation reports an unknown count, never `0`.
- **Active descendant is not selection.** Focus is reported separately from `selected`;
  a missing `selected` property yields `unknown`, not `false`.
- **Main tree only, bounded.** Caps: 2000 nodes, 4000 edges, 20 controls, 200 options
  per control, 8 labels per control, 4096-byte output budget. Frames are not included.
- **No action.** Nothing is clicked, opened or mutated; no dropdown is expanded to read it.

The public payload is the **text control summary plus the header**: the normal
snapshot text with the rendered advisory flags (`sum=`, `scan=`, `sel=`, `ad=`).
The **typed JSON** row array `data.controls` is **not exposed**; `sum=`/`scan=` are
*rendered advisory text*, not typed JSON fields. No producer identity field values
are exposed (ordinary page text may legitimately contain such words as content —
that is not a leak). There is a dated **scoped** proof, not a broader release claim: a clean packaged live run on
2026-11-11 returned 35/35 required live cases, 238/238 offline controls and 7/7 public projection
cases, with cleanup confirmed and a natural exit. Scope is **one Chrome 157 build, the main AX tree
and the named public text surface only** — 26 design cases remain unexecuted and the inherited
document-identity (`D04`) limitation is still open. Treat the output as advisory and untrusted
outside that scope.

### 5.4 Category 4 — Human Biometric Input & Form Actions (12 Tools)

| Tool Name | MCP Wrapper | Parameters | Description |
|---|---|---|---|
| `click` | `chrome_act(action="click")` | `{ tabId?: number, ref?: string, selector?: string, x?: number, y?: number, human?: boolean, button?: "left"\|"right"\|"double" }` | Performs the 6-point actionability check (`lib/actionability.js`), moves along a Cubic Bezier curve when `human: true`, and dispatches hardware CDP mouse events. |
| `hover` | `chrome_act(action="hover")` | `{ tabId?: number, ref?: string, selector?: string, human?: boolean }` | Moves the virtual cursor over the target element to trigger CSS `:hover` or JS `mouseenter` menus. |
| `type` | `chrome_act(action="type")` | `{ tabId?: number, ref?: string, selector?: string, text: string, clear?: boolean, submit?: boolean, human?: boolean }` | Focuses the element and types text using digram keyboard cadence (`lib/human.js`) or React/Vue native setter fallback. |
| `set_value` | `chrome_act(action="set_value")` | `{ tabId?: number, ref?: string, selector?: string, value: string }` | Directly sets the value of `<input>`, `<textarea>`, `contenteditable`, or React controlled inputs and fires `input`/`change` events. |
| `press_key` | `chrome_act(action="press")` | `{ tabId?: number, key: string, modifiers?: string[] }` | Dispatches hardware key combos (`Enter`, `Tab`, `Escape`, `Control+A`, `Backspace`) via [`lib/keyboard.js`](../lib/keyboard.js). |
| `scroll` | `chrome_act(action="scroll")` | `{ tabId?: number, direction?: "down"\|"up"\|"left"\|"right", amount?: number, ref?: string }` | Smoothly scrolls the viewport or scrolls a specific `fXeY` element into view. |
| `fill_form` | `chrome_act(action="fill_form")` | `{ tabId?: number, fields: Array<{ref?: string, selector?: string, label?: string, value: any}>, submit?: boolean }` | Batch-fills complex multi-field forms (text, select, radio, checkbox, date, range) in a single atomic call ([`lib/forms.js`](../lib/forms.js)). |
| `select_option` | `chrome_act(action="select")` | `{ tabId?: number, ref?: string, selector?: string, value?: string, label?: string }` | Selects an `<option>` inside native `<select>` or custom ARIA comboboxes. |
| `checkbox` | `chrome_act(action="checkbox")` | `{ tabId?: number, ref?: string, selector?: string, checked: boolean }` | Ensures a checkbox or ARIA switch (`[role="switch"]`) is in the exact desired `checked` state. |
| `upload_file` | `chrome_act(action="upload")` | `{ tabId?: number, ref?: string, selector?: string, files: string[] }` | Injects local file paths directly into `<input type="file">` via CDP `DOM.setFileInputFiles`. |
| `handle_dialog` | `chrome_act(action="dialog")` | `{ tabId?: number, accept: boolean, promptText?: string }` | Accepts or dismisses native JavaScript `alert()`, `confirm()`, `prompt()`, or `beforeunload` dialogs. |
| `wait_for` | `chrome_act(action="wait")` | `{ tabId?: number, text?: string, selector?: string, networkIdle?: boolean, timeoutMs?: number }` | Waits deterministically for a selector, text appearance, or network idle state ([`lib/wait.js`](../lib/wait.js)). |

### 5.5 Category 5 — Quality Assurance, Visual Diff, Tracing & Emulation (6 Tools)

| Tool Name | MCP Wrapper | Parameters | Description |
|---|---|---|---|
| `audit` | `chrome_page(action="audit")` | `{ tabId?: number, categories?: string[] }` | Runs the built-in WCAG Accessibility (`lib/a11y.js`), SEO, Security Headers, and Performance Core Web Vitals audit ([`lib/tools-extras.js`](../lib/tools-extras.js)). |
| `assert` | `chrome_page(action="assert")` | `{ tabId?: number, kind: "visible"\|"text"\|"url"\|"Title"\|"count", expected: any }` | Programmatic test assertion engine (`lib/tools-assert.js`) returning structured `{ pass, actual, expected }`. |
| `visual_diff` | `chrome_page(action="visual_diff")` | `{ tabId?: number, baselineId?: string, updateBaseline?: boolean, maskSelectors?: string[] }` | Captures or compares pixel + layout geometry against a saved baseline (`lib/tools-visual.js`, `lib/png.js`). |
| `trace` | `chrome_page(action="trace")` | `{ tabId?: number, op: "start"\|"stop"\|"export" }` | Records a flight-recorder trace (`lib/trace.js`, `lib/tools-trace.js`) of every RPC action, console log, and screenshot. |
| `emulate` | `chrome_page(action="emulate")` | `{ tabId?: number, device?: "mobile"\|"tablet"\|"desktop", width?: number, height?: number, colorScheme?: "dark"\|"light", actions?: Array }` | Emulates viewport dimensions, DPR, touch, dark/light theme, geolocation, or runs **AI Studio Emulate Actions** (`ai_chat_turn`, `word_AddParagraph`, `ppt_AddSlide`, `canva_UpdateDesign`). |
| `capabilities` | `chrome_page(action="capabilities")` | `{ tabId?: number }` | Probes the active page (`lib/capabilities.js`) to detect frameworks (React, Next.js, Vue, Angular), Shadow DOM, Canvas/WebGL, and WebMCP support. |

### 5.6 Category 6 — Network, Downloads, Sessions, WebMCP & System Control (13 Tools)

| Tool Name | MCP Wrapper | Parameters | Description |
|---|---|---|---|
| `network` | `chrome_session(action="network")` | `{ tabId?: number, op?: "list"\|"clear"\|"block"\|"mock", urlPattern?: string }` | Inspects the CDP network ring buffer (`lib/network-events.js`) or blocks/mocks specific URL patterns via `Fetch.enable`. |
| `downloads` | `chrome_session(action="downloads")` | `{ op?: "list"\|"wait", timeoutMs?: number }` | Lists recent browser downloads or awaits completion of an in-progress download (`lib/downloads.js`). |
| `cookies` | `chrome_session(action="cookies")` | `{ tabId?: number, op: "get"\|"set"\|"delete"\|"clear" }` | Reads, sets, or clears HTTP/HTTPS cookies for the active tab's origin. |
| `session_export` | `chrome_session(action="export")` | `{ tabId?: number, includeLocalStorage?: boolean }` | Exports cookies, `localStorage`, and `sessionStorage` into a portable JSON bundle (`lib/session.js`). |
| `session_import` | `chrome_session(action="import")` | `{ tabId?: number, bundle: object }` | Restores an exported session bundle into a tab for instant zero-login authentication. |
| `evaluate` | `chrome_page(action="eval")` | `{ tabId?: number, expression: string, awaitPromise?: boolean }` | Evaluates a JavaScript expression inside the target tab via CDP `Runtime.evaluate` (gated by `allowEvaluate` policy). |
| `cdp_raw` | `chrome_cdp` | `{ tabId?: number, method: string, params?: object }` | Sends a raw Chrome DevTools Protocol (`1.3`) command (gated by `allowRawCdp` policy). |
| `webmcp_list` | `chrome_page(action="webmcp_list")` | `{ tabId?: number }` | Discovers page-native `navigator.modelContext` / `window.__webmcp` tools exposed by the website (`lib/webmcp.js`). |
| `webmcp_call` | `chrome_act(action="webmcp_call")` | `{ tabId?: number, name: string, arguments?: object }` | Invokes a page-native WebMCP tool directly without brittle DOM scraping. |
| `status` | `chrome_status(action="status")` | `{}` | Returns extension version (`2.35.0`), browser family, instance ID, active leases, and policy flags. |
| `set_browser_label` | `chrome_status(action="label")` | `{ label: string }` | Assigns a human-readable label (e.g. `"work-chrome"`, `"qa-edge"`) to distinguish multiple connected browsers (`lib/browser-id.js`). |
| `reload_self` | `chrome_status(action="reload")` | `{}` | Hot-reloads the extension service worker (`chrome.runtime.reload()`). |
| `release` | `chrome_status(action="release")` | `{ tabId?: number }` | Detaches all active `chrome.debugger` sessions and releases all tab leases cleanly. |

---

## Chapter 6 — Progressive Disclosure Feature Tree & ContextCraft Architecture (`M01`–`M08`)

To prevent AI Coding Agents from suffering **Context Rot** when maintaining or testing this project, `opencode-chrome-extension` implements the **Unified 5-in-1 Progressive Disclosure Feature Tree** in [`feature_tree_chunks/`](../feature_tree_chunks/00_master_chunking_manifest.json).

### 6.1 The 5 Methodologies Combined

1. **Anthropic Progressive Disclosure (`SKILL.md` / `CLAUDE.md`)**: 3-step top-down context loading (`~1,450` tokens at Step 1 -> `~2,500` tokens at Step 2 -> `~3,000` tokens at Step 3).
2. **Martin Fowler Spec-Driven Development (SDD)**: Strict separation of `Architecture Overview` -> `Module Scope` -> `Executable Scenarios`.
3. **BDD / EARS + Hoare Triple Execution Nodes**: Every leaf test scenario is formally specified as `{Preconditions} -> [Action / Stimulus] -> {Expected Postconditions}`.
4. **Andrej Karpathy Spec-Verifier Tripartite**: Every execution node pairs with a deterministic CLI verifier command (`verification_command`) so the agent verifies reality instead of guessing.
5. **ContextCraft (`@contextcraft`) 4-Tier AST Compression**: Every module (`M01`–`M08`) includes exact AST signatures (`TREE -> SIGS -> SKEL -> FULL`) and relevance scores (`0.00–1.00`) so the AI knows which function to call without reading 4,600 lines of source code.

### 6.2 Master Map of the 8 Macro-Modules (`M01`–`M08`)

```mermaid
flowchart TD
    Root["🌳 STEP 1: Root Architecture Overview\nstep1_architecture_overview.json (~1,450 tokens)\n8 Macro-Modules • 32 Sub-Features • 24+ Execution Nodes"]

    Root --> M01["M01: MV3 Service Worker, WebSocket Bridge & Multi-Agent Leases\n(background.js • lib/ws-client.js • lib/dispatch.js • lib/leases.js)"]
    Root --> M02["M02: CDP Multiplexer, AXTree Snapshot & Set-of-Mark (fXeY)\n(lib/cdp.js • lib/snapshot.js • lib/ax.js • lib/refs.js)"]
    Root --> M03["M03: Human Biometric Input, Anti-Bot CAPTCHA & 2FA WebAuthn\n(lib/human.js • lib/actionability.js • lib/auth.js • lib/ai-studio.mjs)"]
    Root --> M04["M04: Universal Forms, File Upload & Email Automation\n(lib/forms.js • lib/tools-actions.js • runEmailComposeSkill)"]
    Root --> M05["M05: Network HAR Ring Buffer, Downloads & Session Portability\n(lib/network-events.js • lib/downloads.js • lib/session.js)"]
    Root --> M06["M06: Autonomous UI/UX Audit, Closed-Loop CSS Fix & Visual Diff\n(lib/a11y.js • lib/tools-visual.js • lib/png.js • lib/mask.js)"]
    Root --> M07["M07: Office Online (.docx/.pptx), Canva & Cross-Tab Research\n(lib/ai-studio.mjs • Word/PowerPoint/Canva Co-Pilot)"]
    Root --> M08["M08: Right-Pinned AI Studio, 30/30 AGI Matrix & Security Governance\n(lib/policy.js • lib/sensitive.js • scripts/gate.mjs)"]
```

### 6.3 How to Use the Feature Tree in Any AI Agent

You can load any layer directly from the Right-Pinned AI Studio (`/step1`, `/step2 M03`, `/step3 M03`) or give this prompt to Claude Code / Cursor / Antigravity:

```text
Read d:\Tools\opencode-chrome-extension\feature_tree_chunks\step1_architecture_overview\step1_architecture_overview.json first.
Then load only Branch M03 (step2_module_scopes/module_m03_human_biometrics_antibot_captcha_auth.json) and execute all 6 verification nodes in step3_execution_nodes/scenarios_m03_human_biometrics_antibot_captcha_auth.json.
```

---

## Chapter 7 — Deep Dive: Human Biometric Control (`M03`) & Office Online Co-Pilot (`M07`)

### 7.1 How Human Biometric Control (`M03`) Defeats Bot Detection

Modern anti-bot systems (Cloudflare Turnstile, reCAPTCHA v2/v3, hCaptcha, DataDome, Arkose FunCaptcha) analyze **pointer kinematics**, **hover dwell time**, and **keyboard cadence**:

1. **Cubic Bezier Mouse Trajectory (`generateBezierPath` in [`lib/human.js`](../lib/human.js))**:
   - Computes two randomized control points $P_1, P_2$ offset perpendicularly from the straight line between $P_0(x_0, y_0)$ and $P_3(x_3, y_3)$:
     $$B(t) = (1-t)^3 P_0 + 3(1-t)^2 t P_1 + 3(1-t) t^2 P_2 + t^3 P_3, \quad t \in [0, 1]$$
   - Adds **Gaussian physiological tremor** ($\sigma \approx 1.5\text{ px}$) on intermediate waypoints while clamping the final landing point to the exact target pixel.
   - Prevents zero-distance clicks on repeated actions (`LL-M03-02`): if the virtual cursor is within `< 45px` of a CAPTCHA checkbox, `runCaptchaVerifySkill` automatically retreats by `(-140px, -85px)` first so the approach trajectory always produces $\ge 15$ natural `mouseMoved` events.
2. **Fitts's Law Hover Dwell (`fittsDwellMs` in [`lib/human.js`](../lib/human.js))**:
   - Models human target acquisition time before pressing the mouse button:
     $$T_{\text{dwell}} = a + b \log_2\!\left(1 + \frac{D}{W}\right) \in [120\text{ ms}, 280\text{ ms}]$$
3. **9-Archetype Challenge Solver (`runChallengeSolverSkill` in [`lib/ai-studio.mjs`](../lib/ai-studio.mjs))**:
   - Automatically detects and solves 9 interactive challenge types:
     1. Checkbox / Cloudflare Turnstile / reCAPTCHA (`checkbox`)
     2. Slider puzzle with overshoot-and-settle (`slider`, `+6px` overshoot before settling)
     3. Press-and-Hold button (`hold`, `1,800ms` sustained press)
     4. Math / Arithmetic challenge (`math`)
     5. Image / Tile grid selection (`tile-grid`)
     6. Drag-and-Drop slot matching (`drag-drop`)
     7. Canvas / Rotation puzzle (`canvas`)
     8. OTP / 2FA code entry (`otp`, delegates to RFC-6238 `runTotpGeneratorSkill`)
     9. Text / Question prompt (`text-prompt`)

### 7.2 How Office Online Co-Pilot (`M07`) Automates Word, PowerPoint & Canva

Office Online apps (`word.officeapps.live.com`, `powerpoint.officeapps.live.com`, `onedrive.live.com`) render inside deeply nested cross-origin iframes (`OOPIF`) and custom canvas/SVG surfaces where naive `element.innerText = ...` fails:

- **Strict Per-Tab State Isolation (`LL-OFFICE-04`)**:
  - `wordParagraphsByTab` and `pptSlidesByTab` in [`lib/ai-studio.mjs`](../lib/ai-studio.mjs) key all document paragraphs and slide decks by `String(tabId)` so editing two documents in different tabs never cross-contaminates content.
- **PowerPoint Online Read-Only vs. Edit-View Detection (`LL-OFFICE-01`, `LL-OFFICE-02`)**:
  - When a OneDrive PowerPoint deck opens in **Read-Only View** (`WacFrame_PowerPoint_0`), the extension builds the complete slide deck inside the **In-Chat Slide Deck Carousel** and surfaces a 1-click **"Chuyển sang Chế độ Chỉnh sửa (Edit in Browser)"** action rather than firing blind keyboard shortcuts.
  - Once in **Edit Mode**, clicking **Sync to Web** dispatches genuine hardware-level CDP `Input.dispatchKeyEvent` (`Ctrl+M` to add slides, `Tab` to focus title/body placeholders, `Input.insertText` to populate slide bullets).

---

## Chapter 8 — Security Architecture, Policy Governance & 12 Quality Gates

### 8.1 Defense-in-Depth Security Model

1. **Strict MV3 Least Privilege (`manifest.json`)**:
   - Requests **only 6 permissions**: `debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`.
   - **Zero `host_permissions`** and **zero `content_scripts`** in `manifest.json` — the extension does not inject code into every page you visit by default.
   - **Strict CSP**: `script-src 'self'; object-src 'self'; connect-src ws://127.0.0.1:* http://127.0.0.1:* https://*` (no `unsafe-eval`, no `unsafe-inline`).
2. **Fail-Closed Origin Policy (`lib/policy.js`)**:
   - Supports `allowedOrigins` allowlisting (`checkOrigin(url, policy)`). Restricted browser URLs (`chrome://`, `chrome-extension://`, `edge://`, Chrome Web Store) are always blocked (`E_ORIGIN_BLOCKED`).
   - `evaluate` (`allowEvaluate`) and `cdp_raw` (`allowRawCdp`) can be disabled by policy for locked-down enterprise environments.
3. **WebSocket Bridge HMAC Token & Origin Guard**:
   - The local bridge (`ws://127.0.0.1:18760`) rejects connections from untrusted `Origin` headers and verifies per-session handshake tokens (`test/bridge-security.test.mjs`).
4. **Prompt Injection Scanner (`lib/snapshot.js`) & Client-Side PII Redactor (`lib/sensitive.js`, `F27`)**:
   - Every `snapshot` scans visible and hidden text for adversarial prompt-injection patterns (`"ignore previous instructions"`, `"system prompt"`, zero-width characters) and attaches `promptInjectionWarnings`.
   - `F27` (`redactSensitiveText`) masks API keys, JWTs, Bearer tokens, emails, and credit cards on the client before any payload leaves the browser.

### 8.2 The 12 Automated Quality Gates (`scripts/gate.mjs` & `scripts/release-verify.mjs`)

Run the complete verification suite at any time from `d:\Tools\opencode-chrome-extension`:

```powershell
node scripts/gate.mjs
node scripts/package.mjs
node scripts/release-verify.mjs
```

| Gate # | Gate ID | What It Enforces Automatically |
|---|---|---|
| **1** | `manifest` | MV3 schema, semver version, minimum Chrome 116, exact 6 permissions, zero `host_permissions`, zero `unsafe-eval`. |
| **2** | `files` | All 37 core runtime modules (`background.js`, `popup.*`, `lib/*.js`) exist on disk. |
| **3** | `parse` | Every `.js` and `.mjs` file passes `node --check` syntax validation. |
| **4** | `mv3-constraints` | Zero dynamic `import()`, zero top-level `await`, and zero `eval()` / `new Function()` in shipped extension code. |
| **5** | `contract` | 3-way synchronization check: `TOOLS.set()` registrations == `lib/protocol.js` (`97` tools) == `opencode-chrome-mcp` action mappings. |
| **6** | `docs` | Verifies every tool count claim in `README.md` matches the exact number of registered tools (`97`). |
| **7** | `agents` | Validates all `.opencode/agents/*.md` frontmatter and `agents/registry.json` synchronization. |
| **8** | `skill` | Validates `skills/opencode-browser-control/SKILL.md` frontmatter and error-code training (`E_NEED_SNAPSHOT`, `f1e`). |
| **9** | `size-budget` | Enforces `lib/*.js` total gzip `< 128 KB` (currently `123.4 KB`), no single `lib/*.js` file `> 64 KB`, total runtime lib gzip `< 260 KB` (currently `259.3 KB`), and no single `.mjs` file `> 245 KB` raw. |
| **10** | `secrets` | Scans shipped code for accidental AWS keys, private keys, OpenAI `sk-` tokens, or GitHub `ghp_` tokens. |
| **11** | `tests` | Executes all **636+ unit and integration tests** (`node --test test/**/*.test.mjs`) with zero failures. |
| **12** | `bridge-security` | Runs live WebSocket origin-spoofing and token-rejection security tests against the MCP bridge. |

---

## Chapter 9 — Troubleshooting, Keyboard Shortcuts & Engineering Playbook (`LL-*`)

### 9.1 Keyboard Shortcuts Reference

| Shortcut | Scope | Action |
|---|---|---|
| `Shift + Alt + O` (or `Ctrl + Shift + Y`) | Any Webpage | Toggle the **Right-Pinned AI Studio Side-Panel** (`380px` docked drawer). |
| `Enter` | AI Studio Chat Input | Send prompt or execute `/f1`..`/f30` slash command. |
| `Shift + Enter` | AI Studio Chat Input | Insert a newline in the prompt composer. |
| `@` | AI Studio Chat Input | Open the **Cross-Tab `@tab` Context Picker** popup. |
| `/` | AI Studio Chat Input | Trigger deterministic **Zero-Token AGI Slash Commands** (`/agi`, `/f1`..`/f30`, `/email`, `/captcha`, `/upload`, `/model`, `/group`, `/word`, `/ppt`). |
| `Ctrl + K` (or `/`) | Docs Portal (`docs/index.html`) | Open the **Instant Full-Text Search Modal** across all 100 tools, 30 AGI skills, and `LL-*` lessons. |

### 9.2 Common Troubleshooting Matrix

| Symptom / Error Code | Root Cause | Deterministic Fix |
|---|---|---|
| `E_NEED_SNAPSHOT` when calling `click` or `type` with a `ref` (`f0e1`) | The tab has not been snapshotted yet, or a navigation invalidated the ref table. | Call `chrome_page(action="snapshot")` first to generate fresh `fXeY` Set-of-Mark IDs. |
| `E_STALE_REF` on an existing `fXeY` ref | A SPA re-render replaced the underlying DOM node (`backendNodeId` changed). | Re-run `snapshot` (`diff: true` for minimal tokens) or pass a CSS `selector` / `text` fallback. |
| `E_LEASE_CONFLICT` when multiple agents target the same tab | Another agent holds an active lease (`tabs_lease`) on `tabId`. | Open a separate tab via `tabs_open` or wait/release the lease via `tabs_lease(tabId, release=true)`. |
| `E_ORIGIN_BLOCKED` on `chrome://` or internal URLs | Chrome blocks `chrome.debugger` attachment on internal `chrome://` and Chrome Web Store pages, or `allowedOrigins` policy blocked the domain. | Navigate to a standard `http://`, `https://`, or `file://` URL, or update `allowedOrigins` in the Popup Settings tab. |
| `E_UNSUPPORTED` when opening or controlling `file:///...` | Chrome's **Allow access to file URLs** permission is off, or `allowedOrigins` does not explicitly include the opaque file origin. UNC/network shares are not supported. | Add exactly `file://` to `allowedOrigins`, open `chrome://extensions` → this extension, enable **Allow access to file URLs**, then retry. The extension cannot enable this permission; traces redact local paths. |
| Word / PowerPoint Online text does not appear on the canvas | The document opened in OneDrive **Read-Only View** (`WacFrame_PowerPoint_0`), or focus was lost inside the cross-origin iframe. | Switch the document to **Edit in Browser** mode first, then click **Sync to Web** on the In-Chat Slide Carousel or Word `.DOC` Card. |

### 9.3 Master Index of Self-Healing Engineering Lessons (`LL-*`)

All historical bugs, root causes, and reusable architectural patterns are documented in [`docs/LESSONS-LEARNED.md`](./LESSONS-LEARNED.md) and the global playbook `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`:

| Lesson ID | Domain | Key Engineering Rule for Future Projects |
|---|---|---|
| **`LL-CORE-01`..`04`** | Core Architecture | Separate `lib/*.js` (`<= 64 KB` raw, `< 128 KB` gzip) loaded by the MV3 service worker from heavy UI/AI modules (`*.mjs`) loaded on demand by `popup.js`. |
| **`LL-MV3-01`..`03`** | Chrome MV3 | Never use dynamic `import()`, top-level `await`, or `eval()` in MV3 service workers; persist all ephemeral state in `chrome.storage.local` + alarm keepalives. |
| **`LL-CDP-01`..`04`** | CDP & OOPIF | Always enable `Target.setAutoAttach({ autoAttach: true, waitForDebuggerOnStart: false, flatten: true })` to pierce cross-origin iframes (Word Online, Turnstile, Stripe). |
| **`LL-OFFICE-01`..`04`** | Office Online | Never fire `Ctrl+M` keyboard shortcuts into Read-Only PowerPoint viewers; isolate all document state by `tabId` (`wordParagraphsByTab[tabId]`, `pptSlidesByTab[tabId]`). |
| **`LL-GEMINI-01`..`03`** | Multi-LLM JSON | Always strip markdown code fences and use balanced-brace extraction (`extractBalancedJson`) before `JSON.parse()` on LLM outputs. |
| **`LL-UI-01`..`08`** | Right-Pinned UI | Dock the in-page AI Studio at `width: 380px` on the right edge (`html { margin-right: 380px }`) so the webpage is never obscured by a floating modal. |
| **`LL-AGI-01`..`05`** | 30 AGI Skills | Route deterministic skills (`/f1`..`/f30`) through a **Zero-Token Fast Path** before calling any external LLM API; use `crypto.subtle` HMAC-SHA1 for genuine RFC-6238 TOTP (`F21`). |
| **`LL-TREE-01`..`02`** | Context Engineering | Combine Progressive Disclosure (`Step 1 -> Step 2 -> Step 3`), Hoare Triples, Karpathy CLI Verifiers, and ContextCraft 4-Tier AST Compression (`TREE/SIGS/SKEL/FULL`) to eliminate Context Rot. |
| **`LL-M03-01`..`02`** | Biometric & Intent | Always use word-boundary regexes (`/\b(ppt\|powerpoint\|slides?)\b/i` and `/\b(word\|google docs)\b/i`) so `"slider"` and `"password"` never collide with `"slide"` or `"word"`; enforce a minimum `45px` cursor approach distance before CAPTCHA clicks. |


## Actions in a background tab or window

CDP Input commands (typing, IME, keyboard range selection, and Input-based scrolling) are sent only when Chrome confirms that both the target tab is active and its containing window is focused. If either state is unavailable or false, the extension returns E_TAB_BACKGROUND before focusing an element or sending Input. The extension does not bring a window to the foreground automatically.

A DOM click may dispatch an untrusted click in a background tab, but its response confirms dispatch only. Use a snapshot/assert or an action-specific postcondition to verify an application change before continuing; never resend a click automatically.
