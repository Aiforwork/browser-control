# BƯỚC 2: PHẠM VI MODULE M08 (C3 COMPONENT ZOOM-IN) — Vòng Lặp Tự Trị 10 Bước (F12), Ghi Macro 0-Token (F13), Đường Ống Liên Tab (F14), Cron (F16), Kho Tri Thức IndexedDB RAG (F30) & 12 Cổng Kiểm Định Karpathy

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M08: Vòng Lặp Tự Trị 10 Bước (F12), Ghi Macro 0-Token (F13), Đường Ống Liên Tab (F14), Cron (F16), Kho Tri Thức IndexedDB RAG (F30) & 12 Cổng Kiểm Định Karpathy** (`AGI Autonomy & 12 Quality Gates`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M08
```mermaid
flowchart LR
    subgraph M08_Scope["C3 Component Scope: M08"]
        direction TB
        F1["File: lib/ai-studio.mjs"]
        F2["File: lib/claude-parity.mjs"]
        F3["File: lib/workflow.js"]
        F4["File: lib/trace.js"]
        F5["File: scripts/gate.mjs"]
        SF_1["F08.1: Universal 30/30 Active AGI Feature Executor (F01–F30)"]
        SF_2["F08.2: 3-Step Progressive Disclosure Feature Tree & ContextCraft Knapsack Engine"]
        SF_3["F08.3: Teach-Mode Macro Recorder (F13), Cross-Tab Pipeline (F14), Cron (F16) & IndexedDB RAG Vault (F30)"]
        SF_4["F08.4: 12-Gate Automated Quality & Release Verifier (Karpathy Spec-Verifier Loop)"]
        N_NODE_M08_01["Verifier NODE-M08-01"]
        N_NODE_M08_02["Verifier NODE-M08-02"]
        N_NODE_M08_03["Verifier NODE-M08-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M08_01
    SF_2 --> N_NODE_M08_02
    SF_3 --> N_NODE_M08_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M08
- `lib/ai-studio.mjs`
- `lib/claude-parity.mjs`
- `lib/workflow.js`
- `lib/trace.js`
- `scripts/gate.mjs`
- `scripts/release.mjs`
- `scripts/release-guard.mjs`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F08.1 — Universal 30/30 Active AGI Feature Executor (F01–F30)**: Toàn bộ 30 tính năng AGI đều ở trạng thái ACTIVE (roadmapCount = 0), hỗ trợ thực thi tức thì qua nút ▶ Chạy, lệnh tắt /f1..f30 hoặc ngôn ngữ tự nhiên.
- **F08.2 — 3-Step Progressive Disclosure Feature Tree & ContextCraft Knapsack Engine**: Cung cấp hàm getProgressiveFeatureTree({ step, moduleId, focusQuery, budgetTokens }) ngay trong lib/ai-studio.mjs để nạp ngữ cảnh tiệm tiến 3 bước (Kiến trúc -> Module -> Kịch bản) theo ngân sách token.
- **F08.3 — Teach-Mode Macro Recorder (F13), Cross-Tab Pipeline (F14), Cron (F16) & IndexedDB RAG Vault (F30)**: Ghi và phát lại chuỗi thao tác người dùng với 0 token; truyền dữ liệu từ Tab A sang Tab B; đặt lịch chrome.alarms; lưu trữ tri thức dài hạn trong IndexedDB.
- **F08.4 — 12-Gate Automated Quality & Release Verifier (Karpathy Spec-Verifier Loop)**: Kiểm định tự động 12 cổng: manifest MV3, 41 files, cú pháp 61 JS files, ràng buộc MV3, hợp đồng 47 tools, README docs, 62 subagents, skill pack, ngân sách nén <128KB gzip, quét bí mật, 590 unit tests và bảo mật bridge.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M08.md` hoặc `bdd_features/m08_agi_loops_macro_cron_rag_verifiers.feature`)
