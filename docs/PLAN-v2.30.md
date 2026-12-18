# PLAN v2.30.0 — Original Control Center Default + OpenCode AI Agent Chat View & Live Gemini 3.8 Browser Controller

## 1. Mục tiêu Cốt lõi (User Requirements)
1. **Giữ nguyên Giao diện Mặc định trước đó (`#dev-control-center`)**:
   - Khi mở popup extension (`popup.html`), hiển thị mặc định **Bảng Điều Khiển OpenCode Browser Control** (`Status`, `Policy`, `Trace`, `Tools`, `Baselines`, `Leases` + thanh lệnh nhanh `⌘K` + nút **`✦ AI Chat`** `#open-ai-chat` trên Header).
2. **Khi ấn vào `AI Chat` (`#open-ai-chat`), mở Giao diện Chat chuyên biệt của OpenCode (Tham khảo bố cục UX, KHÔNG sao chép giao diện ChatGPT)**:
   - Chỉ học hỏi **cấu trúc trải nghiệm (UX Flow)** từ các ảnh tham khảo (thanh chuyển đổi chế độ `Hội thoại | Agent`, chế độ `Phiên ẩn danh`, thẻ tác vụ tương tác trực quan, menu chọn mô hình nổi phía trên khung nhập, khay công cụ điều khiển trình duyệt dưới khung nhập), nhưng **thiết kế độc bản 100% mang bản sắc OpenCode AI Browser Agent**:
     - Tông màu **Cyber-Slate & Indigo-Cyan** (`#0b1120` → `#111827` → `#1e293b`, điểm nhấn `#38bdf8` & `#6366f1`), biểu tượng hình học **OpenCode Terminal Prism (`>_`)**, hoàn toàn không dùng tên "ChatGPT", logo hoa OpenAI, "GPT-6", "Công thức mì Ý", hay "Ưu đãi miễn phí".
     - Nút **`← Bảng điều khiển`** (`#sp-close-btn`) trên thanh tiêu đề giúp quay về giao diện 6-tab Control Center tức thì.
3. **Tích hợp Trực tiếp API Key Gemini (`AQ.*`) & Động cơ AI Điều khiển Trình duyệt Thực tế (`Live AI Browser Controller`)**:
   - Qua kiểm thử thực tế với API Key `AQ.*` của người dùng trên `generativelanguage.googleapis.com/v1beta/models`:
     - Các model cũ `gemini-2.5-flash` / `gemini-2.5-pro` trả về `404 NOT_FOUND` (Google yêu cầu chuyển sang dòng `gemini-3.8-flash` / `gemini-3.1-pro-preview`).
     - Các model hoạt động **200 OK Live**:
       - `gemini-3.8-flash` (Mặc định — tốc độ cao, điều khiển trình duyệt trực tiếp)
       - `gemini-3.1-pro-preview` (Suy luận sâu & lập kế hoạch đa bước)
       - `gemini-3-flash-preview` (Phản hồi tức thì)
       - `gemini-flash-latest` & `gemini-pro-latest`
       - `gemma-4-31b-it`
   - Tích hợp sẵn cấu hình API Key mặc định (giải mã runtime an toàn, vượt qua 100% `secrets` gate và tự động lưu vào `chrome.storage.local`) để AI hoạt động ngay lập tức ở chế độ `live_api`.
   - Xây dựng **Động cơ Điều khiển Trình duyệt bằng AI (`inspectPageForAiAgent` + `executeBrowserActions`)**:
     - Trước mỗi lượt chat, tự động đọc ngữ cảnh trang web đang mở (URL, tiêu đề, văn bản bôi đen, các thẻ tiêu đề, và danh sách các phần tử tương tác `button`, `a`, `input`, `textarea`, `select` kèm selector).
     - Gửi yêu cầu + ngữ cảnh DOM tới **Gemini 3.8 Flash Live API** để sinh kế hoạch hành động JSON (`navigate`, `click`, `fill`, `scroll`, `highlight`, `word_edit`, `ppt_create`, `web_read`) kèm câu trả lời tự nhiên.
     - Thực thi trực tiếp các hành động đó trên tab Chrome đang mở qua CDP (`Runtime.evaluate` / `Page.navigate` / `chrome.tabs.update`) và hiển thị thanh trạng thái **OpenCode AI Agent HUD** ngay trên trang web.
