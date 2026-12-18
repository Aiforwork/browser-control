# BƯỚC 2: PHẠM VI MODULE M07 (C3 COMPONENT ZOOM-IN) — Đồng Hành Văn Phòng Đa Nguồn (Word Online, PowerPoint, Canva, Google Workspace), Tự Động Gửi Email (F02) & Upload File (F01)

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M07: Đồng Hành Văn Phòng Đa Nguồn (Word Online, PowerPoint, Canva, Google Workspace), Tự Động Gửi Email (F02) & Upload File (F01)** (`OOPIF Office + Webmail + Upload`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M07
```mermaid
flowchart LR
    subgraph M07_Scope["C3 Component Scope: M07"]
        direction TB
        F1["File: lib/ai-studio.mjs"]
        F2["File: lib/forms.js"]
        F3["File: lib/dom.js"]
        SF_1["F07.1: Cross-Origin Word Online Co-Pilot & In-Chat .DOC Export (AGI F10)"]
        SF_2["F07.2: In-Chat Slide Deck Carousel & Live Canva / PowerPoint Online Sync (AGI F09)"]
        SF_3["F07.3: Autonomous Email Composer & Auto-Sender (AGI F02)"]
        SF_4["F07.4: Universal File Upload & Web Dropzone DataTransfer Injector (AGI F01)"]
        N_NODE_M07_01["Verifier NODE-M07-01"]
        N_NODE_M07_02["Verifier NODE-M07-02"]
        N_NODE_M07_03["Verifier NODE-M07-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F3 --> SF_4
    SF_1 --> N_NODE_M07_01
    SF_2 --> N_NODE_M07_02
    SF_3 --> N_NODE_M07_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M07
- `lib/ai-studio.mjs`
- `lib/forms.js`
- `lib/dom.js`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F07.1 — Cross-Origin Word Online Co-Pilot & In-Chat .DOC Export (AGI F10)**: Định danh chính xác OOP-iframe của tab Word Online qua sourcedoc/WOPISrc (LL-OFFICE-01), thay thế nội dung bằng phím tắt phần cứng Ctrl+A -> Backspace -> insertText và tạo file .DOC ngay trong khung Chat.
- **F07.2 — In-Chat Slide Deck Carousel & Live Canva / PowerPoint Online Sync (AGI F09)**: Khởi tạo bộ Slide thuyết trình hiển thị ngay trong bong bóng Chat AI (. __oc_inchat_ppt_card) và gõ trực tiếp lên mặt thiết kế Canva/PowerPoint mà không làm sập khung WAC (LL-OFFICE-02).
- **F07.3 — Autonomous Email Composer & Auto-Sender (AGI F02)**: Tự động mở hộp thư, điền Người nhận (To), Tiêu đề (Subject), Nội dung (Body) và nhấn nút Gửi (Send) bằng chuột Bezier trên Gmail, Outlook Web và mọi trang web.
- **F07.4 — Universal File Upload & Web Dropzone DataTransfer Injector (AGI F01)**: Tải file lên khung Chat AI và tự động tạo đối tượng File + DataTransfer bơm thẳng vào mọi ô <input type='file'> trên trang web mà không bị chặn bởi hộp thoại OS (LL-AGI-04).

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M07.md` hoặc `bdd_features/m07_office_word_ppt_canva_email_upload.feature`)
