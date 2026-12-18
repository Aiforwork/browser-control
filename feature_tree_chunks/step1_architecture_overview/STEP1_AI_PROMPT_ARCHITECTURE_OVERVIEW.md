# BƯỚC 1: LỚP KIẾN TRÚC TỔNG QUAN 5-TRONG-1 (C4 MODEL + PROGRESSIVE DISCLOSURE + CONTEXTCRAFT + SDD + KARPATHY VERIFIER)

> **Hướng dẫn cho AI Agent (Anthropic Progressive Disclosure Rule):** Đây là **Bước 1 (Architecture Overview)** trong quy trình nạp Feature Tree phân mảnh 3 lớp từ trên xuống. Bạn **CHỈ** sử dụng bản đồ C1/C2 này để thiết lập mô hình tư duy (Mental Model) về 8 Module lớn (`M01` – `M08`), luồng dữ liệu và các bất biến toàn cục (chỉ tốn ~1.400 tokens). **KHÔNG** sinh code hay kiểm thử toàn bộ hệ thống ở bước này. Hãy xác nhận bạn đã nắm rõ bản đồ kiến trúc và chờ nhận **Bước 2 (Module Scope - C3 Component)** cho một nhánh cụ thể.

## 1. Sơ Đồ C4 Tầng 1 — Bối Cảnh Hệ Thống (C1 System Context Diagram)
```mermaid
flowchart TD
    User["Người dùng / Kỹ sư AI (IDE & Khung Chat AI Bên Phải)"]
    IDE["AI Coding Agent (Antigravity / OpenCode / Claude Code)"]
    McpServer["OpenCode Chrome MCP Bridge (ws://127.0.0.1:18760)"]
    Ext["OpenCode Browser Control Extension (MV3 Service Worker)"]
    Chrome["Trình duyệt Google Chrome (Web Apps, Canva, Word/PPT Online, Gmail)"]
    LLM["Multi-Provider LLM API (Gemini 3.8/2.5 Flash, Claude 4, GPT-4.1, Gemma 4)"]

    User <-->|"Ra lệnh Chat / Giọng nói / Click ▶ Chạy"| Ext
    IDE <-->|"4 Nhóm MCP Tools (stdio)"| McpServer
    McpServer <-->|"JSON-RPC 2.0 qua WebSocket :18760"| Ext
    Ext <-->|"chrome.debugger CDP 1.3 (isTrusted: true)"| Chrome
    Ext <-->|"Set-of-Mark Compact DOM (-94% token)"| LLM
```

## 2. Sơ Đồ C4 Tầng 2 — Kiến Trúc 8 Khối Module Lớn (C2 Container Topology Diagram)
```mermaid
flowchart TD
    subgraph Tier_Core["Tầng Kết Nối, CDP & Chuột Sinh Học"]
        M01["M01: WebSocket Bridge, JSON-RPC 2.0 & Lease/Policy (:18760)"]
        M02["M02: CDP 1.3, Multi-Frame AX Snapshot & Set-of-Mark (F05)"]
        M03["M03: Chuột Bezier Fitts's Law, Stealth, CAPTCHA (F03) & 2FA TOTP (F19)"]
    end
    subgraph Tier_Data_Audit["Tầng Mạng, Dữ Liệu, Kiểm Toán & Bảo Mật"]
        M04["M04: Network XHR/Fetch (F17), HAR Replay, Tải File (F26) & Xuất CSV (F15)"]
        M05["M05: Audit Auto-Fix, OS Matrix, Bác sĩ Console (F24) & Lá chắn PII/HITL (F27/F29)"]
    end
    subgraph Tier_AGI["Tầng Giao Diện Chat AI Bên Phải, Văn Phòng & Tự Trị AGI"]
        M06["M06: Right-Pinned Chat AI, Zero-Token Router (F06), Đổi Model (F04) & Gom Tab (F08)"]
        M07["M07: Đồng Hành Word/PPT/Canva (F09/F10), Tự Động Gửi Email (F02) & Upload (F01)"]
        M08["M08: Vòng Lặp AGI 30/30, Macro 0-Token (F13), Cron (F16), RAG (F30) & 12 Cổng Kiểm Định"]
    end
    M01 --> M02
    M02 --> M03
    M02 --> M04
    M02 --> M05
    M06 --> M03
    M06 --> M07
    M06 --> M08
    M08 --> M01
```

## 3. Bản Đồ 8 Module Lớn (Macro-Modules M01 – M08)

| Mã Module | Tên Module | Tầng / Giao Thức | Vai Trò Cốt Lõi |
| :--- | :--- | :---: | :--- |
| `M01` | **Cổng Kết Nối WebSocket Bridge, Giao Thức JSON-RPC 2.0 & Quản Lý Phiên Đa Trình Duyệt (Lease/Origin Policy)** | `ws://127.0.0.1:18760` | Điều phối kết nối hai chiều giữa MCP Server và Extension MV3 qua WebSocket, cô lập snapshot theo clientId, khóa tab chống xung đột (tabs_lease), và cưỡng chế chính sách bảo mật Origin/Token (Fail-Closed). |
| `M02` | **Lõi Điều Khiển CDP 1.3, Cây Trợ Năng Đa Khung (Multi-Frame AX Snapshot) & Đánh Số Set-of-Mark (F05)** | `chrome.debugger CDP 1.3` | Quản lý phiên đính kèm chrome.debugger, quét cây DOM + Accessibility xuyên suốt các iframe và Shadow DOM, gán mã tham chiếu ổn định (f1e1, [data-oc-id]) và nén ngữ cảnh Set-of-Mark tiết kiệm 94% token. |
| `M03` | **Chuột Sinh Học Cubic Bezier + Fitts's Law, Chống Phát Hiện Bot, Vượt CAPTCHA (F03/F07) & 2FA TOTP (F19)** | `CDP Input + Stealth Engine` | Giả lập hành vi người thật 100% qua sự kiện phần cứng CDP (event.isTrusted = true), quỹ đạo chuột Cubic Bezier có độ lệch chuẩn Fitts's Law, nhịp gõ phím tự nhiên, xác thực CAPTCHA/Turnstile và sinh mã 2FA TOTP 6 số. |
| `M04` | **Bắt Gói Tin Mạng XHR/Fetch (F17), HAR Replay, Quản Lý Tải Xuống (F26), Xuất Bảng CSV (F15) & Kho Phiên** | `CDP Network + Downloads` | Giám sát, chặn, giả lập (mock) và phát lại lưu lượng mạng chuẩn HAR 1.2; đọc trực tiếp JSON API ngầm với 0 token DOM; xuất bảng HTML sang CSV UTF-8 BOM và tải hàng loạt tài liệu PDF/Office/Ảnh. |
| `M05` | **Kiểm Toán Giao Diện, Tự Chữa Lành CSS, Ma Trận Đa Hệ Điều Hành, Bác Sĩ Console (F24) & Lá Chắn PII/HITL (F27/F29)** | `Audit & Security Shield` | Kiểm toán toàn diện trang web (WCAG Accessibility, Responsive 6 khung màn hình, OS Matrix 12 cấu hình, lỗi Console/Network), tự động vá lỗi CSS, lọc dữ liệu nhạy cảm PII/Secret và khóa bảo vệ nút Thanh toán/Xoá. |
| `M06` | **Khung Chat AI Ghim Cố Định Bên Phải, Bộ Định Tuyến Zero-Token (F06), Đổi Model (F04), Gom Tab (F08) & Giọng Nói (F21)** | `Right-Pinned UI + Router` | Cung cấp giao diện Chat AI ghim cố định bên phải chuẩn ChatGPT/Claude (360px, không bao giờ lệch layout SPA), đổi nóng 7 mô hình AI với 0 token, gom nhóm tab theo 5 chủ đề, ra lệnh giọng nói tiếng Việt và thanh Quick-Action nổi. |
| `M07` | **Đồng Hành Văn Phòng Đa Nguồn (Word Online, PowerPoint, Canva, Google Workspace), Tự Động Gửi Email (F02) & Upload File (F01)** | `OOPIF Office + Webmail + Upload` | Đọc/sửa trực tiếp tài liệu Word Online, PowerPoint Online, Canva và Google Docs/Slides xuyên qua OOP-iframe; hiển thị Carousel Slide và thẻ .DOC ngay trong khung Chat; tự động soạn & gửi Email và bơm file vào ô Upload. |
| `M08` | **Vòng Lặp Tự Trị 10 Bước (F12), Ghi Macro 0-Token (F13), Đường Ống Liên Tab (F14), Cron (F16), Kho Tri Thức IndexedDB RAG (F30) & 12 Cổng Kiểm Định Karpathy** | `AGI Autonomy & 12 Quality Gates` | Thực thi đầy đủ 30/30 tính năng AGI Browser Agent, ghi & phát lại Macro với 0 token, đồng bộ dữ liệu liên tab, hẹn giờ Cron, lưu trữ RAG trong IndexedDB và kiểm định tự động 12 cổng chất lượng (590 tests, <128KB gzip). |

## 4. Bất Biến Toàn Cục (Global Invariants)
- Manifest MV3 Least Privilege: Chỉ dùng đúng 6 quyền (debugger, tabs, storage, alarms, downloads, contentSettings); không dùng <all_urls> hay content_scripts.
- 128 KB Gzip Budget: Tổng dung lượng nén của lib/*.js phải luôn < 128 KB (hiện tại 117.3 KB / 128 KB); không file .js đơn lẻ nào vượt 64 KB.
- Always-Right-Pinned Side-Panel: Khung Chat AI (#__oc_chatgpt_sidepanel) luôn ghim cố định bên phải (right: 0, width: 360px) để không làm vỡ thanh công cụ trái của Canva/Office Online.
- Humanized Hardware Input: Mọi thao tác click/fill/send ưu tiên dùng chuỗi sự kiện phần cứng CDP (Input.dispatchMouseEvent theo đường cong Cubic Bezier + Fitts's Law, isTrusted: true).
- 30/30 Active AGI Features: Toàn bộ 30 tính năng AGI (F01-F30) đều ở trạng thái ACTIVE (roadmapCount = 0).

## 5. Cách Chuyển Tiếp Sang Bước 2 & Bước 3
- Khi người dùng muốn kiểm thử hoặc nâng cấp một nhánh cụ thể (ví dụ: `M03` — Chuột Bezier & Vượt CAPTCHA, hoặc `M07` — Soạn Email & Word/PPT Online), hãy nạp file tương ứng trong `step2_module_scopes/PROMPT_STEP2_M0X.md`.
- Sau đó nạp tiếp `step3_execution_nodes/PROMPT_STEP3_M0X.md` để sinh và chạy các bài kiểm thử theo đúng khuôn mẫu: **Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action) $\rightarrow$ Kết quả mong muốn (Expected) $\rightarrow$ Karpathy Programmatic Verifier**.
