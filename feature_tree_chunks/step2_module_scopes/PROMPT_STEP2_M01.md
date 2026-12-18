# BƯỚC 2: PHẠM VI MODULE M01 (C3 COMPONENT ZOOM-IN) — Cổng Kết Nối WebSocket Bridge, Giao Thức JSON-RPC 2.0 & Quản Lý Phiên Đa Trình Duyệt (Lease/Origin Policy)

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M01: Cổng Kết Nối WebSocket Bridge, Giao Thức JSON-RPC 2.0 & Quản Lý Phiên Đa Trình Duyệt (Lease/Origin Policy)** (`ws://127.0.0.1:18760`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M01
```mermaid
flowchart LR
    subgraph M01_Scope["C3 Component Scope: M01"]
        direction TB
        F1["File: background.js"]
        F2["File: lib/ws-client.js"]
        F3["File: lib/rpc.js"]
        F4["File: lib/dispatch.js"]
        F5["File: lib/leases.js"]
        SF_1["F01.1: Single-Port Lock & Peer Relay Bridge (:18760)"]
        SF_2["F01.2: Origin & Token Security Guard"]
        SF_3["F01.3: Multi-IDE Tab Lease & Fail-Closed Origin Policy"]
        SF_4["F01.4: 4-Group MCP Tool Multiplexer (47 Tools)"]
        N_NODE_M01_01["Verifier NODE-M01-01"]
        N_NODE_M01_02["Verifier NODE-M01-02"]
        N_NODE_M01_03["Verifier NODE-M01-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M01_01
    SF_2 --> N_NODE_M01_02
    SF_3 --> N_NODE_M01_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M01
- `background.js`
- `lib/ws-client.js`
- `lib/rpc.js`
- `lib/dispatch.js`
- `lib/leases.js`
- `lib/policy.js`
- `lib/browser-id.js`
- `mcp/src/bridge.js`
- `mcp/src/index.js`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F01.1 — Single-Port Lock & Peer Relay Bridge (:18760)**: Tiến trình đầu tiên giữ khóa file lock làm WebSocket Server trên 127.0.0.1:18760; các tiến trình IDE khác tự động chuyển sang chế độ Client dùng chung bridge.
- **F01.2 — Origin & Token Security Guard**: Chặn tuyệt đối mọi kết nối WebSocket có Origin http(s) từ trang web độc hại; chỉ chấp nhận chrome-extension:// và xác thực token OPENCODE_CHROME_TOKEN.
- **F01.3 — Multi-IDE Tab Lease & Fail-Closed Origin Policy**: Cấp phát quyền sở hữu tab theo clientId (tabs_lease) và chặn Fail-Closed khi danh sách allowedOrigins bị lỗi cú pháp (LL-SEC-02).
- **F01.4 — 4-Group MCP Tool Multiplexer (47 Tools)**: Gom 47 công cụ điều khiển trình duyệt vào 4 nhóm chuẩn (chrome_tab, chrome_page, chrome_act, chrome_cdp) đồng bộ 3 chiều giữa protocol.js, tools.js và mcp/src/index.js.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M01.md` hoặc `bdd_features/m01_bridge_rpc_multi_browser_lease.feature`)
