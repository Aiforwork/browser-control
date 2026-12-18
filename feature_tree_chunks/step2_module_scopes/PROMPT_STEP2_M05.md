# BƯỚC 2: PHẠM VI MODULE M05 (C3 COMPONENT ZOOM-IN) — Kiểm Toán Giao Diện, Tự Chữa Lành CSS, Ma Trận Đa Hệ Điều Hành, Bác Sĩ Console (F24) & Lá Chắn PII/HITL (F27/F29)

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M05: Kiểm Toán Giao Diện, Tự Chữa Lành CSS, Ma Trận Đa Hệ Điều Hành, Bác Sĩ Console (F24) & Lá Chắn PII/HITL (F27/F29)** (`Audit & Security Shield`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M05
```mermaid
flowchart LR
    subgraph M05_Scope["C3 Component Scope: M05"]
        direction TB
        F1["File: lib/tools-extras.js"]
        F2["File: lib/os-matrix.mjs"]
        F3["File: lib/tools-visual.js"]
        F4["File: lib/png.js"]
        F5["File: lib/mask.js"]
        SF_1["F05.1: Live Console Error, Broken Asset & WCAG Accessibility Doctor (AGI F24)"]
        SF_2["F05.2: Closed-Loop CSS Auto-Fix & Multi-Viewport OS Matrix (AGI F28)"]
        SF_3["F05.3: Client-Side PII/Secret Redaction & Prompt Injection Scanner (AGI F27)"]
        SF_4["F05.4: Auto Cookie Consent Shield (AGI F11) & Human-in-the-Loop Gate (AGI F29)"]
        N_NODE_M05_01["Verifier NODE-M05-01"]
        N_NODE_M05_02["Verifier NODE-M05-02"]
        N_NODE_M05_03["Verifier NODE-M05-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M05_01
    SF_2 --> N_NODE_M05_02
    SF_3 --> N_NODE_M05_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M05
- `lib/tools-extras.js`
- `lib/os-matrix.mjs`
- `lib/tools-visual.js`
- `lib/png.js`
- `lib/mask.js`
- `lib/ai-studio.mjs`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F05.1 — Live Console Error, Broken Asset & WCAG Accessibility Doctor (AGI F24)**: Chẩn đoán lỗi JavaScript Console, ảnh bị hỏng (naturalWidth === 0), thẻ <img> thiếu alt, ô <input> thiếu nhãn và chấm điểm sức khỏe trang /100.
- **F05.2 — Closed-Loop CSS Auto-Fix & Multi-Viewport OS Matrix (AGI F28)**: Phát hiện tràn ngang (horizontal overflow), điểm chạm quá nhỏ trên Mobile (<44px), tự động tiêm bản vá CSS và giả lập cử chỉ chạm vuốt #__oc_touch_ripple.
- **F05.3 — Client-Side PII/Secret Redaction & Prompt Injection Scanner (AGI F27)**: Quét và che giấu Email, SĐT, CCCD, thẻ ngân hàng, API Key (AIza*, sk-*, JWT) trước khi gửi lên AI; phát hiện văn bản ẩn chứa lệnh Prompt Injection.
- **F05.4 — Auto Cookie Consent Shield (AGI F11) & Human-in-the-Loop Gate (AGI F29)**: Tự động đóng các hộp thoại Cookie/GDPR gây vướng màn hình và gắn khóa xác nhận người dùng (data-oc-hitl-guarded) lên các nút Thanh toán / Xoá dữ liệu.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M05.md` hoặc `bdd_features/m05_audit_autofix_os_matrix_pii_safety.feature`)
