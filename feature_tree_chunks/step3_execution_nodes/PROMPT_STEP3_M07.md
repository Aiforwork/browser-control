# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M07

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M07 (Đồng Hành Văn Phòng Đa Nguồn (Word Online, PowerPoint, Canva, Google Workspace), Tự Động Gửi Email (F02) & Upload File (F01))** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M07-01] Soạn thảo tài liệu Word và tạo gói tải về .DOC chuẩn WordprocessingML ngay trong khung Chat (AGI F10) (Thuộc `F07.1`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Hàm runWordEditSkill trong lib/ai-studio.mjs sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runWordEditSkill({ operation: 'create', title: 'Báo cáo CNTT', content: 'Nội dung kiểm thử', tabId: 5, sendCdp }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"skill":"word_edit","has_wordDocHtml":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Hàm runWordEditSkill trong lib/ai-studio.mjs sẵn sàng.), WHEN (Gọi runWordEditSkill({ operation: 'create', title: 'Báo cáo CNTT', content: 'Nội dung kiểm thử', tabId: 5, sendCdp }).), THE M07 SHALL đảm bảo (`{"ok":true,"skill":"word_edit","has_wordDocHtml":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M07-01] Soạn thảo tài liệu Word và tạo gói tải về .DOC chuẩn WordprocessingML ngay trong khung Chat (AGI F10)
    Given Hàm runWordEditSkill trong lib/ai-studio.mjs sẵn sàng.
    When Gọi runWordEditSkill({ operation: 'create', title: 'Báo cáo CNTT', content: 'Nội dung kiểm thử', tabId: 5, sendCdp }).
    Then kết quả phải thỏa mãn `{"ok":true,"skill":"word_edit","has_wordDocHtml":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M07-02] Tự động trích xuất địa chỉ người nhận, tiêu đề, nội dung từ câu lệnh và gửi Email bằng chuột Bezier (AGI F02) (Thuộc `F07.3`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Tab trình duyệt đang mở giao diện soạn thư hoặc trang web bất kỳ.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runEmailComposeSkill({ prompt: 'soạn email tới partner@opencode.ai với tiêu đề Hợp tác AI 2026 và gửi tự động', tabId: 5, sendCdp }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"skill":"email_compose","recipient":"partner@opencode.ai","autoSent":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Tab trình duyệt đang mở giao diện soạn thư hoặc trang web bất kỳ.), WHEN (Gọi runEmailComposeSkill({ prompt: 'soạn email tới partner@opencode.ai với tiêu đề Hợp tác AI 2026 và gửi tự động', tabId: 5, sendCdp }).), THE M07 SHALL đảm bảo (`{"ok":true,"skill":"email_compose","recipient":"partner@opencode.ai","autoSent":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M07-02] Tự động trích xuất địa chỉ người nhận, tiêu đề, nội dung từ câu lệnh và gửi Email bằng chuột Bezier (AGI F02)
    Given Tab trình duyệt đang mở giao diện soạn thư hoặc trang web bất kỳ.
    When Gọi runEmailComposeSkill({ prompt: 'soạn email tới partner@opencode.ai với tiêu đề Hợp tác AI 2026 và gửi tự động', tabId: 5, sendCdp }).
    Then kết quả phải thỏa mãn `{"ok":true,"skill":"email_compose","recipient":"partner@opencode.ai","autoSent":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M07-03] Bơm trực tiếp file đã chọn vào ô <input type='file'> trên trang web qua DataTransfer (AGI F01) (Thuộc `F07.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web có phần tử <input type='file' id='resume-upload'>.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runFileUploadSkill({ fileName: 'bao-cao-agi-2026.txt', textContent: 'Nội dung báo cáo', tabId: 5, sendCdp }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"skill":"file_upload","injectedToPage":true,"matchedInputCount":1,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web có phần tử <input type='file' id='resume-upload'>.), WHEN (Gọi runFileUploadSkill({ fileName: 'bao-cao-agi-2026.txt', textContent: 'Nội dung báo cáo', tabId: 5, sendCdp }).), THE M07 SHALL đảm bảo (`{"ok":true,"skill":"file_upload","injectedToPage":true,"matchedInputCount":1,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M07-03] Bơm trực tiếp file đã chọn vào ô <input type='file'> trên trang web qua DataTransfer (AGI F01)
    Given Trang web có phần tử <input type='file' id='resume-upload'>.
    When Gọi runFileUploadSkill({ fileName: 'bao-cao-agi-2026.txt', textContent: 'Nội dung báo cáo', tabId: 5, sendCdp }).
    Then kết quả phải thỏa mãn `{"ok":true,"skill":"file_upload","injectedToPage":true,"matchedInputCount":1,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

