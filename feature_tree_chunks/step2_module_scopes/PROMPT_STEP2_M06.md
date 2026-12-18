# BƯỚC 2: PHẠM VI MODULE M06 (C3 COMPONENT ZOOM-IN) — Khung Chat AI Ghim Cố Định Bên Phải, Bộ Định Tuyến Zero-Token (F06), Đổi Model (F04), Gom Tab (F08) & Giọng Nói (F21)

> **Giới hạn phạm vi cho AI (Anthropic Scope Lock & ContextCraft SKEL Tier):** CHỈ tập trung phân tích và kiểm thử nhánh **M06: Khung Chat AI Ghim Cố Định Bên Phải, Bộ Định Tuyến Zero-Token (F06), Đổi Model (F04), Gom Tab (F08) & Giọng Nói (F21)** (`Right-Pinned UI + Router`). KHÔNG yêu cầu giải thích hoặc kiểm thử toàn bộ codebase hay các module khác trong cùng một lượt.

## 1. Sơ Đồ C4 Tầng 3 — Cấu Trúc Component & Luồng Kiểm Chứng Của Module M06
```mermaid
flowchart LR
    subgraph M06_Scope["C3 Component Scope: M06"]
        direction TB
        F1["File: lib/ai-studio.mjs"]
        F2["File: popup.html"]
        F3["File: popup.js"]
        F4["File: popup.css"]
        SF_1["F06.1: Always-Right-Pinned Chat AI Side-Panel (#__oc_chatgpt_sidepanel)"]
        SF_2["F06.2: Zero-Token 30-Route Intent Router & Live Multi-Provider Model Switcher (AGI F04 & F06)"]
        SF_3["F06.3: Smart Semantic Tab Grouping into 5 Categories (AGI F08)"]
        SF_4["F06.4: Vietnamese Web Speech Voice Command (AGI F21) & Selection Floating Quick-Bar (AGI F25)"]
        N_NODE_M06_01["Verifier NODE-M06-01"]
        N_NODE_M06_02["Verifier NODE-M06-02"]
        N_NODE_M06_03["Verifier NODE-M06-03"]
    end
    F1 --> SF_1
    F2 --> SF_2
    F3 --> SF_3
    F4 --> SF_4
    SF_1 --> N_NODE_M06_01
    SF_2 --> N_NODE_M06_02
    SF_3 --> N_NODE_M06_03
```

## 2. Các File Mã Nguồn Thuộc Phạm Vi Module M06
- `lib/ai-studio.mjs`
- `popup.html`
- `popup.js`
- `popup.css`

## 3. Danh Sách Chức Năng Con (Sub-Features)
- **F06.1 — Always-Right-Pinned Chat AI Side-Panel (#__oc_chatgpt_sidepanel)**: Ghim cố định 100% khung Chat AI ở cạnh phải màn hình (right: 0, width: 360px), tự động co chiều rộng trang web và Office Online OOPIF mà không gây khoảng trắng bên trái.
- **F06.2 — Zero-Token 30-Route Intent Router & Live Multi-Provider Model Switcher (AGI F04 & F06)**: Định tuyến tức thì 30 kỹ năng hệ thống không tốn token LLM; hỗ trợ đổi nóng giữa Gemini 3.8 Flash, Gemini 2.5 Flash, Gemini 3.1 Pro, Claude Sonnet 4, GPT-4.1 Mini, Gemma 4 31B.
- **F06.3 — Smart Semantic Tab Grouping into 5 Categories (AGI F08)**: Tự động phân loại và sắp xếp các tab đang mở vào 5 nhóm chủ đề (Thiết kế & Slide, Tài liệu & Văn phòng, Nghiên cứu & Tìm kiếm, Đa phương tiện, Công cụ & Web).
- **F06.4 — Vietnamese Web Speech Voice Command (AGI F21) & Selection Floating Quick-Bar (AGI F25)**: Nút 🎙️ Voice nhận diện giọng nói tiếng Việt (vi-VN) và thanh công cụ nổi #__oc_selection_quickbar (Dịch VN, Tóm tắt, Email) khi bôi đen văn bản.

## 4. Bước Tiếp Theo: Nạp Kịch Bản Kiểm Thử (`step3_execution_nodes/PROMPT_STEP3_M06.md` hoặc `bdd_features/m06_sidepanel_chat_router_voice_quickbar.feature`)
