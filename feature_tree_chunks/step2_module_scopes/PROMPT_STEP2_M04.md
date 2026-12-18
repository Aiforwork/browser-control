# BƯỚC 2: PHẠM VI MODULE M04 (C3 COMPONENT ZOOM-IN) — Bắt Gói Tin Mạng XHR/Fetch (F17), HAR Replay, Quản Lý Tải Xuống (F26), Xuất Bảng CSV (F15) & Kho Phiên

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M04: Bắt Gói Tin Mạng XHR/Fetch (F17), HAR Replay, Quản Lý Tải Xuống (F26), Xuất Bảng CSV (F15) & Kho Phiên** (`CDP Network + Downloads`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M04
```mermaid
flowchart LR
    subgraph M04_Scope["C3 Component Scope: M04"]
        direction TB
        F1["File: lib/network-events.js"]
        F2["File: lib/downloads.js"]
        F3["File: lib/session.js"]
        F4["File: lib/tools.js"]
        F5["File: lib/ai-studio.mjs"]
        SF_1["F04.1: Zero-Token XHR/Fetch JSON API Interceptor & HAR 1.2 Export/Replay (AGI F17)"]
        SF_2["F04.2: 1-Click HTML Table to UTF-8 BOM .CSV Exporter (AGI F15)"]
        SF_3["F04.3: Batch PDF, Office Document & Image Asset Downloader (AGI F26)"]
        SF_4["F04.4: Encrypted Cookie & Storage Session Portability"]
        N_NODE_M04_01["Verifier NODE-M04-01"]
        N_NODE_M04_02["Verifier NODE-M04-02"]
        N_NODE_M04_03["Verifier NODE-M04-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M04_01
    SF_2 --> N_NODE_M04_02
    SF_3 --> N_NODE_M04_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M04
- `lib/network-events.js`
- `lib/downloads.js`
- `lib/session.js`
- `lib/tools.js`
- `lib/ai-studio.mjs`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F04.1 — Zero-Token XHR/Fetch JSON API Interceptor & HAR 1.2 Export/Replay (AGI F17)**: Bắt trực tiếp các điểm cuối Fetch/XHR từ performance.getEntriesByType('resource') vàCDP Network, xuất/phát lại file HAR 1.2.
- **F04.2 — 1-Click HTML Table to UTF-8 BOM .CSV Exporter (AGI F15)**: Quét mọi bảng <table> và danh sách cấu trúc trên trang web, chuyển đổi sang định dạng .CSV có BOM UTF-8 (mở trực tiếp bằng Excel không lỗi font tiếng Việt).
- **F04.3 — Batch PDF, Office Document & Image Asset Downloader (AGI F26)**: Thu thập toàn bộ liên kết PDF, DOCX, XLSX, PPTX và hình ảnh độ phân giải cao trên trang kèm manifest JSON tải về 1 chạm.
- **F04.4 — Encrypted Cookie & Storage Session Portability**: Xuất và nhập toàn bộ trạng thái đăng nhập (cookies, localStorage, sessionStorage) có kiểm tra chính sách Origin.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M04.md` hoặc `bdd_features/m04_network_har_downloads_csv_export.feature`)
