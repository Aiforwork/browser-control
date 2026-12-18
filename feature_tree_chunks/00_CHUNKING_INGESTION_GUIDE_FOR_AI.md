# HƯỚNG DẪN NẠP FEATURE TREE PHÂN MẢNH 3 LỚP HỢP NHẤT 5 MÔ HÌNH (UNIFIED 5-IN-1 PROTOCOL CHO OPENCODE BROWSER CONTROL)

> **Nguyên tắc Vàng (Top-Down Progressive Disclosure):** Đừng bao giờ đưa toàn bộ codebase 61 files hoặc toàn bộ cây tính năng cho AI xử lý trong một lần. Hãy chia nhỏ (chunking) từ trên xuống theo đúng **3 Bước** dưới đây để chống hiện tượng *"Context Rot"* / *"Lost in the Middle"* và đạt độ chính xác 100%.

Bộ Feature Tree này hợp nhất **5 trường phái kỹ thuật AI Agent hiện đại nhất (2025–2026)**:
1. **Simon Brown C4 Model (`C1` → `C2` → `C3` → `C4`):** Có sẵn sơ đồ Mermaid `C1` (Bối cảnh), `C2` (8 Khối Module) ở Bước 1 và `C3` (Component) ở từng Module Bước 2.
2. **Anthropic Progressive Disclosure (`AGENTS.md` / `SKILL.md`):** Nạp ngữ cảnh đúng lúc cần (*Just-in-Time*), khóa phạm vi nghiêm ngặt vào đúng 1 nhánh ở Bước 2.
3. **ContextCraft Semantic Codebase Compressor (`khanhtq29vn/contextcraft`):** Phân bổ ngân sách Token theo 4 mức độ chi tiết (`FULL` $u=1.00$, `SKEL` $u=0.82$, `SIGS` $u=0.45$, `TREE` $u=0.00$) dựa trên mật độ hữu ích biên ($\rho = \Delta \text{Utility} / \Delta \text{Tokens}$) và lọc bí mật trước khi phân tích (`SecretSanitizer`).
4. **Martin Fowler Spec-Driven Development & BDD (`EARS` + `Gherkin`):** Đặc tả mọi nút kịch bản ở Bước 3 theo bộ ba Hoare: **Điều kiện tiền đề (`Preconditions / Given`) $\rightarrow$ Hành động (`Action / When`) $\rightarrow$ Kết quả mong muốn (`Expected / Then`)** kèm câu chuẩn EARS (`WHILE / WHEN / THE / SHALL`).
5. **Andrej Karpathy Spec-Verifier Tripartite:** Mọi kịch bản bắt buộc gắn với lệnh kiểm chứng tự động (`verification_command`) chạy qua trình kiểm định `step3_execution_nodes/run_karpathy_verifiers.mjs`.

---

## Quy Trình 3 Bước Nạp Cho AI (3-Turn Workflow)

- **Bước 1 — Lớp Kiến Trúc (Architecture Overview):**
  - File nạp: [`step1_architecture_overview/STEP1_AI_PROMPT_ARCHITECTURE_OVERVIEW.md`](./step1_architecture_overview/STEP1_AI_PROMPT_ARCHITECTURE_OVERVIEW.md) (hoặc lệnh `/step1` trong khung Chat AI bên phải).
  - Mục đích: Cung cấp bản đồ 8 Module lớn (`M01` – `M08`) với chi phí chỉ ~1.400 tokens để thiết lập mô hình tư duy cho AI.

- **Bước 2 — Lớp Chức Năng (Module Scope):**
  - File nạp: Chọn **ĐÚNG 1 Module duy nhất** trong `step2_module_scopes/PROMPT_STEP2_M0X.md` (ví dụ: `PROMPT_STEP2_M03.md` cho nhánh Chuột Bezier & Vượt CAPTCHA, hoặc gõ `/step2 M03`).
  - Mục đích: Giới hạn phạm vi làm việc/kiểm thử vào đúng 1 nhánh; cấm AI đọc hoặc sửa lan man sang các module khác.

- **Bước 3 — Lớp Kịch Bản (Execution Nodes — Preconditions / Action / Expected):**
  - File nạp: `step3_execution_nodes/PROMPT_STEP3_M0X.md` (hoặc file Gherkin `.feature` trong `step3_execution_nodes/bdd_features/`, hoặc gõ `/step3 M03`) kèm sổ tay lỗi sai [`docs/LESSONS-LEARNED.md`](../docs/LESSONS-LEARNED.md).
  - Mục đích: Yêu cầu AI sinh và chạy bài kiểm thử tự động dựa trên `Preconditions` $\rightarrow$ `Action/Stimulus` $\rightarrow$ `Expected Behavior` và xác nhận mã thoát `0` bằng `node feature_tree_chunks/step3_execution_nodes/run_karpathy_verifiers.mjs --execute`.
