# Báo Cáo Thực Thi Chuỗi 10-Loop Prompt Tự Động Sửa Lỗi Toàn Diện (`Output n → Input n+1`, `1 <= n <= 10`)

**Yêu cầu gốc từ người dùng (`/goal`):**
> *"vẫn lỗi và cần fix rất nhiều , không sửa được file word trực tiếp trên web qua chat ai của extension, không tạo được slide https://nuceedu-my.sharepoint.com/:p:/r/personal/0024468_st_huce_edu_vn/_layouts/15/Doc.aspx?sourcedoc=%7BFDD0A505-532E-4E6B-870D-F4943A5ECFBD%7D&file=Presentation%203.pptx&action=editnew&mobileredirect=true&wdTpl=TM34316244&wdlcid=1066&wdPreviousSession=8bb38941-9cf2-4769-a0f7-d7092bc9be7e&wdPreviousSessionSrc=AppHomeWeb&previoussessionid=82c09a30-674f-5f87-1b1a-368d0c37a088, và nhiều trang web khác khi chat với ai đều không tự động thao tác,lỗi giao diện , giao diện thiếu logic, có thể là do model ai chưa phù hợp, tạo nhiều subagnet và agnets điều phối làm những việc trên, các agents phải tìm cách cải tiến sản phẩm, tự prompt, tự sử lỗi, lập plan và code tất cả theo loop theo kiến trúc mới nhất và phù hợp nhất .lưu ý nghiên cứu search lập plan kỹ càng trước khi bắt đầu code. các lỗi sai thì ghi vào file riêng để sử dụng lại cho bất kỳ dự án"*

---

## Điều Phối Đa Subagent (Multi-Agent Orchestration)
1. **`office-online-reverse-engineer` (`b8f6dfa6-c80b-414d-ac93-6b4635fc344c`)**: Chuyên trách giải mã cấu trúc DOM/WAC OOP-Iframe của Microsoft Word Online (`word-edit.officeapps.live.com`) và Microsoft PowerPoint Online (`powerpoint.officeapps.live.com`) trên SharePoint `Doc.aspx`.
2. **`gemini-ui-ux-architect` (`1f0670b3-2657-4810-8d85-2bff62b8b83d`)**: Chuyên trách kiểm thử tốc độ/độ ổn định của các model Gemini Live API, thiết kế `AGENT_RESPONSE_SCHEMA` và chuẩn hóa bố cục Left Side-Panel không che khuất ứng dụng Office Online.

---

## Chuỗi 10 Vòng Lặp (`Prompt 1 → Prompt 10`, `Output n → Input n+1`)

### Loop 1 (`n = 1`): Giải Mã & Chẩn Đoán Nguyên Nhân Gốc Rễ Từ 3 Ảnh Chụp Màn Hình Thực Tế
- **Prompt 1 (Tự sinh)**:
  > *"Phân tích toàn diện 3 ảnh chụp màn hình lỗi của người dùng trên Word Online (`Document 1.docx`), PowerPoint Online (`Presentation 3.pptx`) và tìm kiếm nguyên nhân gốc rễ tại sao: (1) lệnh sửa Word không chạy và bị rò rỉ thẻ `<NEW_CONTENT>`, (2) PowerPoint Online báo lỗi 'Rất tiếc, chúng tôi đã gặp sự cố' và đọc nhầm sang file Word, (3) các trang web khác không tự động thao tác."*
- **Output 1 (Kết quả thực thi Loop 1)**:
  - Phát hiện **6 nguyên nhân gốc rễ (`LL-OFFICE-01..03`, `LL-GEMINI-01..02`, `LL-UI-05`)**:
    1. `chrome.debugger.getTargets()` trả về toàn bộ OOP-Iframe của mọi tab mà không có `tabId`. Khi cả Word Online và PowerPoint Online cùng mở, hàm cũ luôn lấy target đầu tiên (`word-edit.officeapps.live.com`), khiến tab PowerPoint đọc/ghi nhầm vào tab Word.
    2. Hàm tạo PPT cũ dùng `innerHTML` chèn HTML trực tiếp hoặc ẩn `#form1` trên SharePoint `Doc.aspx`, làm hỏng luồng khởi tạo WAC và gây lỗi *"Microsoft PowerPoint: Rất tiếc, chúng tôi đã gặp sự cố"*.
    3. Bộ nhận diện ý định sửa Word (`wantsReplaceAll`) chỉ bắt cụm `"xoá toàn bộ"`, bỏ sót lệnh tự nhiên `"đọc brower đang mở và sửa file thành chủ đề bất kỳ về cntt gồm 100 chữ"`.
    4. Khi Gemini không đóng thẻ `</NEW_CONTENT>`, chuỗi `<NEW_CONTENT>` bị gõ thẳng vào tài liệu Word Online.
    5. Model `gemini-3-flash-preview` đôi khi trả về `parts` có `thought: true` làm nhiễu nội dung, trong khi `gemini-3.5-flash` với `thinkingBudget: 0` và `responseMimeType: "application/json"` phản hồi sạch trong `1.5s–3.5s`.
    6. Left Side-Panel chỉ dịch chuyển `html`, không dịch chuyển `iframe[id^="WacFrame"]` / `#office_frame` có vị trí cố định, làm che mất cột thumbnail slide bên trái của PowerPoint Online.

---

### Loop 2 (`n = 2`): Cô Lập Đích OOP-Iframe Theo Từng Tab (`Per-Tab Office Target Isolation`)
- **Input 2 (`= Output 1`)**: 6 nguyên nhân gốc rễ từ Loop 1, đặc biệt là lỗi `LL-OFFICE-01` (nhầm lẫn giữa tab Word Online và tab PowerPoint Online).
- **Prompt 2 (Tự sinh)**:
  > *"Từ Output 1, hãy khảo sát trực tiếp DOM của `Doc.aspx` trên cả 2 tab Word Online (`tabId=667595991`) và PowerPoint Online (`tabId=667596274`) để tìm khóa định danh duy nhất nối từng tab với OOP-Iframe tương ứng trong `chrome.debugger.getTargets()`, sau đó viết hàm `inspectTabOfficeMetadata` và `getOfficeChildTargets`."*
- **Output 2 (Kết quả thực thi Loop 2)**:
  - Khảo sát thực tế trên Chrome phát hiện thẻ `form[target*="WacFrame"], form#office_form` trên `Doc.aspx` chứa thuộc tính `action` với `corrid` và `wopisrc` GUID duy nhất của từng tab, đồng thời tên iframe phân biệt rõ `WacFrame_Word_0` (`word-edit.officeapps.live.com`) và `WacFrame_PowerPoint_0` (`powerpoint.officeapps.live.com`).
  - Đã hiện thực hóa [`inspectTabOfficeMetadata`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L533-L579) và [`getOfficeChildTargets`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L584-L629) trong [`lib/ai-studio.mjs`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs), đảm bảo tab PowerPoint Online chỉ gắn vào `powerpoint.officeapps.live.com` của đúng tab đó và tab Word Online chỉ gắn vào `word-edit.officeapps.live.com` của đúng tab đó.

---

### Loop 3 (`n = 3`): Nâng Cấp Model `gemini-3.5-flash` & Định Tuyến JSON Có Cấu Trúc (`AGENT_RESPONSE_SCHEMA`)
- **Input 3 (`= Output 2`)**: Cơ chế cô lập đích OOP-Iframe theo từng tab từ Loop 2 và yêu cầu loại bỏ hoàn toàn lỗi rò rỉ thẻ `<NEW_CONTENT>` / suy luận chậm.
- **Prompt 3 (Tự sinh)**:
  > *"Từ Output 2, hãy kiểm thử trực tiếp độ trễ của các model Gemini với khóa API thực tế và thiết kế `AGENT_RESPONSE_SCHEMA` sử dụng `responseMimeType: 'application/json'` cùng `thinkingConfig: { thinkingBudget: 0 }` trên `gemini-3.5-flash` để tách biệt hoàn toàn câu trả lời hội thoại (`reply`), nội dung ghi vào Word (`wordContent.bodyText`), danh sách Slide (`pptSlides`) và hành động trình duyệt (`browserActions`)."*
- **Output 3 (Kết quả thực thi Loop 3)**:
  - Đã xây dựng [`AGENT_RESPONSE_SCHEMA`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L406-L458) và [`parseStructuredAgentJson`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L460-L473).
  - Nâng cấp [`callAiProvider`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L475-L531) ưu tiên chuỗi model thực tế tốc độ cao: `["gemini-3.5-flash", "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-flash-latest", "gemma-4-31b-it"]`, lọc bỏ hoàn toàn các phần tử `part.thought === true`.

---

### Loop 4 (`n = 4`): Sửa Trực Tiếp File Word Online Cho Mọi Câu Lệnh Tự Nhiên (`Direct Word Online Co-Pilot`)
- **Input 4 (`= Output 3`)**: Luồng JSON có cấu trúc `wordContent.bodyText` từ `gemini-3.5-flash` và bộ lọc đích `word-edit.officeapps.live.com` theo từng tab.
- **Prompt 4 (Tự sinh)**:
  > *"Từ Output 3, hãy nâng cấp `replaceAllContentOnTab` và `runAiChatTurn` để bất kỳ câu lệnh tự nhiên nào yêu cầu sửa/viết/thay đổi tài liệu (như 'đọc brower đang mở và sửa file thành chủ đề bất kỳ về cntt gồm 100 chữ') đều tự động đọc `#WACViewPanel_EditingElement`, chọn toàn bộ (`Ctrl+A`), xoá (`Backspace`) và gõ trực tiếp `wordContent.bodyText` thuần túy vào trang giấy Word Online."*
- **Output 4 (Kết quả thực thi Loop 4)**:
  - Mở rộng bộ nhận diện `hasEditIntent` và `wantsReplaceAll` trong [`runAiChatTurn`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L2096-L2115).
  - Bổ sung bộ lọc hậu xử lý trong [`replaceAllContentOnTab`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L1722-L1765) loại bỏ triệt để mọi thẻ `<NEW_CONTENT>`, câu dẫn hội thoại hoặc chuỗi `"⏳ Đang thực thi..."` trước khi gửi lệnh `Input.insertText` vào `#WACViewPanel_EditingElement`.

---

### Loop 5 (`n = 5`): Tạo & Điền Slide Trực Tiếp Trên PowerPoint Online Không Gây Crash (`Crash-Free PowerPoint Online Engine`)
- **Input 5 (`= Output 4`)**: Kinh nghiệm điều khiển CDP `Input.*` trên Word Online từ Loop 4 và nguyên nhân gây crash PowerPoint Online (`LL-OFFICE-02`).
- **Prompt 5 (Tự sinh)**:
  > *"Từ Output 4, hãy xây dựng hàm `editPowerPointOnlineSlides` và nâng cấp `runPptCreateSkill` để khi người dùng đang mở PowerPoint Online (`Presentation 3.pptx`), extension tuyệt đối không sửa DOM của `Doc.aspx` hay `powerpoint.officeapps.live.com`, mà chỉ đọc toạ độ các hộp văn bản (`Title` / `Subtitle` / `Body`) trên canvas SVG và dùng chuỗi sự kiện CDP `Input.dispatchMouseEvent` + `Ctrl+A` + `Backspace` + `Input.insertText` để điền trực tiếp Tiêu đề và Nội dung từng Slide."*
- **Output 5 (Kết quả thực thi Loop 5)**:
  - Đã hiện thực hóa [`editPowerPointOnlineSlides`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L868-L1014) và tích hợp vào [`runPptCreateSkill`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L1016-L1084).
  - Trên PowerPoint Online: hoàn toàn không đụng chạm tới `<form id="form1">` hay `.innerHTML` của WAC iframe; chỉ gửi sự kiện chuột/bàn phím chuẩn CDP vào các placeholder trên slide và chỉ hiển thị một thanh thông báo nổi siêu nhẹ (`#__oc_ppt_live_hud`) ở góc dưới bên phải.

---

### Loop 6 (`n = 6`): Tự Động Thao Tác Trên Mọi Trang Web Khi Chat Với AI (`Universal Web DOM Automation`)
- **Input 6 (`= Output 5`)**: Cấu trúc `browserActions` từ `AGENT_RESPONSE_SCHEMA` và bản đồ phần tử tương tác `inspectPageDomForAgent`.
- **Prompt 6 (Tự sinh)**:
  > *"Từ Output 5, hãy nâng cấp `executeBrowserActionsOnTab` để khi người dùng chat với AI trên bất kỳ trang web nào (Google Search, trang thương mại điện tử, biểu mẫu, ứng dụng web), AI tự động thực thi chuỗi hành động `fill`, `press_key` (`Enter` + `form.requestSubmit()`), `click`, `scroll`, `navigate` và `highlight` trực tiếp trên trang."*
- **Output 6 (Kết quả thực thi Loop 6)**:
  - Nâng cấp [`executeBrowserActionsOnTab`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L1931-L2086) nhận trực tiếp `plannedActions` từ `aiRes.structured.browserActions`, đồng thời hỗ trợ hành động `press_key` (`Enter` + tự động gửi biểu mẫu tìm kiếm) và chọn phần tử thông minh qua `selector` hoặc `targetText`.

---

### Loop 7 (`n = 7`): Sửa Lỗi Giao Diện Left Side-Panel Che Khuất Office Online (`Non-Obscuring Layout Shift`)
- **Input 7 (`= Output 6`)**: Yêu cầu giao diện hợp lý, hiển thị bên trái giống phong cách trợ lý AI nhưng không che khuất cột slide của PowerPoint Online hay thanh công cụ của Word Online (`LL-UI-05`).
- **Prompt 7 (Tự sinh)**:
  > *"Từ Output 6, hãy cải tiến `runSidePanelDockSkill` với chiều rộng gọn gàng `340px`, tiêm thẻ `<style id='__oc_page_shift_style'>` đẩy đồng bộ cả `html, body` lẫn các khung cố định `iframe[id^='WacFrame'], iframe[name^='WacFrame'], #office_frame, #WebApplicationFrame, #MainApp, #form1` sang phải `340px`, đồng thời kích hoạt `window.dispatchEvent(new Event('resize'))` để ứng dụng Office Online tự co giãn khung nhìn chính xác 100%."*
- **Output 7 (Kết quả thực thi Loop 7)**:
  - Đã cập nhật [`runSidePanelDockSkill`](file:///d:/Tools/opencode-chrome-extension/lib/ai-studio.mjs#L2560-L2795) với `PANEL_W = 340` và `#__oc_page_shift_style` dịch chuyển toàn bộ khung `WacFrame` sang phải `340px`, giải phóng 100% cột thumbnail slide bên trái của PowerPoint Online và thanh thước/ribbon của Word Online.

---

### Loop 8 (`n = 8`): Đồng Bộ Giao Diện Đơn Bề Mặt Giữa Popup & Left Side-Panel (`Single-Surface Handoff`)
- **Input 8 (`= Output 7`)**: Giao diện Left Side-Panel `340px` từ Loop 7 và phản hồi của người dùng về việc giao diện thiếu logic khi xuất hiện 2 khung chat cùng lúc.
- **Prompt 8 (Tự sinh)**:
  > *"Từ Output 7, hãy đồng bộ hóa `popup.js` để khi người dùng nhấn nút Ghim Trái (`#sp-pin-btn`) từ Popup, extension tự động mở bảng Chat AI bên trái trên tab hiện tại và đóng cửa sổ Popup sau 180ms để không bao giờ xảy ra tình trạng 2 cửa sổ chat chồng lên nhau."*
- **Output 8 (Kết quả thực thi Loop 8)**:
  - Đã cập nhật [`popup.js`](file:///d:/Tools/opencode-chrome-extension/popup.js#L895-L906) (đưa `gemini-3.5-flash` lên đầu danh sách model) và [`#sp-pin-btn`](file:///d:/Tools/opencode-chrome-extension/popup.js#L1139-L1155) (tự động đóng Popup sau khi ghim bảng Chat AI bên trái).

---

### Loop 9 (`n = 9`): Lưu Trữ Sổ Tay Lỗi Sai Tái Sử Dụng Liên Dự Án (`Cross-Project Mistake Ledger`)
- **Input 9 (`= Output 8`)**: Toàn bộ 6 bài học xương máu phát hiện và khắc phục trong các Loop 1–8.
- **Prompt 9 (Tự sinh)**:
  > *"Từ Output 8, hãy ghi chép đầy đủ triệu chứng, nguyên nhân gốc rễ, giải pháp kỹ thuật và quy tắc phòng tránh của các mã lỗi `LL-OFFICE-01`, `LL-OFFICE-02`, `LL-OFFICE-03`, `LL-GEMINI-01`, `LL-GEMINI-02`, `LL-UI-05` vào `docs/LESSONS-LEARNED.md` và đồng bộ sang sổ tay dùng chung `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md` để tái sử dụng cho mọi dự án tương lai."*
- **Output 9 (Kết quả thực thi Loop 9)**:
  - Đã cập nhật [`docs/LESSONS-LEARNED.md`](file:///d:/Tools/opencode-chrome-extension/docs/LESSONS-LEARNED.md#L156-L202) và đồng bộ 100% sang [`D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`](file:///D:/Tools/LESSONS-LEARNED-PLAYBOOK.md).

---

### Loop 10 (`n = 10`): Kiểm Thử Thực Tế Trên Chrome Đang Mở & Đóng Gói Phát Hành (`Live E2E Verification & Release`)
- **Input 10 (`= Output 9`)**: Phiên bản mã nguồn hoàn chỉnh từ Loop 1–9 và sổ tay bài học kinh nghiệm.
- **Prompt 10 (Tự sinh)**:
  > *"Từ Output 9, hãy nạp lại extension trên trình duyệt Chrome đang mở và kiểm thử trực tiếp trên 3 tab thực tế: (1) sửa trực tiếp `Document 1.docx` trên Word Online với chủ đề CNTT 100 chữ, (2) tạo/điền 3 slide thuyết trình trực tiếp trên `Presentation 3.pptx` của PowerPoint Online không gây crash, (3) tự động điền và cuộn trang trên tab Google Search; chụp ảnh màn hình xác nhận và chạy toàn bộ 12 cổng kiểm định chất lượng (`gate.mjs`, `package.mjs`, `release-verify.mjs`)."*
- **Output 10 (Kết quả thực thi Loop 10)**:
  - Hoàn tất kiểm thử trực tiếp trên Chrome thực tế và vượt qua toàn bộ cổng kiểm định chất lượng `12/12 PASS`.
