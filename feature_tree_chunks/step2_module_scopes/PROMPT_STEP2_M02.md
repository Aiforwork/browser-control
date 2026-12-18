# BƯỚC 2: PHẠM VI MODULE M02 (C3 COMPONENT ZOOM-IN) — Lõi Điều Khiển CDP 1.3, Cây Trợ Năng Đa Khung (Multi-Frame AX Snapshot) & Đánh Số Set-of-Mark (F05)

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M02: Lõi Điều Khiển CDP 1.3, Cây Trợ Năng Đa Khung (Multi-Frame AX Snapshot) & Đánh Số Set-of-Mark (F05)** (`chrome.debugger CDP 1.3`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M02
```mermaid
flowchart LR
    subgraph M02_Scope["C3 Component Scope: M02"]
        direction TB
        F1["File: lib/cdp.js"]
        F2["File: lib/ax.js"]
        F3["File: lib/snapshot.js"]
        F4["File: lib/refs.js"]
        F5["File: lib/wait.js"]
        SF_1["F02.1: Auto-Attach CDP Session & Child Target Discovery"]
        SF_2["F02.2: Multi-Frame Accessibility Snapshot & Generation Guard"]
        SF_3["F02.3: Set-of-Mark (SoM) Visual Grounding & ContextCraft 4-Tier Compression (AGI F05)"]
        SF_4["F02.4: DOM Settle & Actionability Verification"]
        N_NODE_M02_01["Verifier NODE-M02-01"]
        N_NODE_M02_02["Verifier NODE-M02-02"]
        N_NODE_M02_03["Verifier NODE-M02-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M02_01
    SF_2 --> N_NODE_M02_02
    SF_3 --> N_NODE_M02_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M02
- `lib/cdp.js`
- `lib/ax.js`
- `lib/snapshot.js`
- `lib/refs.js`
- `lib/wait.js`
- `lib/settle.js`
- `lib/actionability.js`
- `lib/ai-studio.mjs`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F02.1 — Auto-Attach CDP Session & Child Target Discovery**: Tự động đính kèm chrome.debugger vào tab đích và khám phá các OOP-iframe con (Target.getTargets / Target.attachToTarget) mà không làm rò rỉ phiên.
- **F02.2 — Multi-Frame Accessibility Snapshot & Generation Guard**: Chụp cây Accessibility đa khung hình với mã tham chiếu dạng f<frameId>e<num> và khóa thế hệ (generation) chống click nhầm phần tử cũ.
- **F02.3 — Set-of-Mark (SoM) Visual Grounding & ContextCraft 4-Tier Compression (AGI F05)**: Đánh số thứ tự [data-oc-id] kèm nhãn trực quan .__oc_som_badge và nén DOM theo 4 mức độ chi tiết (FULL/SKEL/SIGS/TREE), giảm 94% lượng token gửi lên LLM.
- **F02.4 — DOM Settle & Actionability Verification**: Kiểm tra phần tử có kích thước > 0, không bị che khuất (hit-test tại tâm) và chờ trang ổn định trước khi tương tác.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M02.md` hoặc `bdd_features/m02_cdp_ax_snapshot_som_grounding.feature`)
