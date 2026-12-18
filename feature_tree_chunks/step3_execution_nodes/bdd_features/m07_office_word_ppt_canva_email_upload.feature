Feature: M07 - Đồng Hành Văn Phòng Đa Nguồn (Word Online, PowerPoint, Canva, Google Workspace), Tự Động Gửi Email (F02) & Upload File (F01)
  As an AI Browser Agent Engineer
  I want to verify M07 (OOPIF Office + Webmail + Upload) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M07-01] Soạn thảo tài liệu Word và tạo gói tải về .DOC chuẩn WordprocessingML ngay trong khung Chat (AGI F10)
    Given Hàm runWordEditSkill trong lib/ai-studio.mjs sẵn sàng.
    When Gọi runWordEditSkill({ operation: 'create', title: 'Báo cáo CNTT', content: 'Nội dung kiểm thử', tabId: 5, sendCdp }).
    Then expected behavior matches {"ok":true,"skill":"word_edit","has_wordDocHtml":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M07-02] Tự động trích xuất địa chỉ người nhận, tiêu đề, nội dung từ câu lệnh và gửi Email bằng chuột Bezier (AGI F02)
    Given Tab trình duyệt đang mở giao diện soạn thư hoặc trang web bất kỳ.
    When Gọi runEmailComposeSkill({ prompt: 'soạn email tới partner@opencode.ai với tiêu đề Hợp tác AI 2026 và gửi tự động', tabId: 5, sendCdp }).
    Then expected behavior matches {"ok":true,"skill":"email_compose","recipient":"partner@opencode.ai","autoSent":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M07-03] Bơm trực tiếp file đã chọn vào ô <input type='file'> trên trang web qua DataTransfer (AGI F01)
    Given Trang web có phần tử <input type='file' id='resume-upload'>.
    When Gọi runFileUploadSkill({ fileName: 'bao-cao-agi-2026.txt', textContent: 'Nội dung báo cáo', tabId: 5, sendCdp }).
    Then expected behavior matches {"ok":true,"skill":"file_upload","injectedToPage":true,"matchedInputCount":1,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

