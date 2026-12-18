Feature: M06 - Khung Chat AI Ghim Cố Định Bên Phải, Bộ Định Tuyến Zero-Token (F06), Đổi Model (F04), Gom Tab (F08) & Giọng Nói (F21)
  As an AI Browser Agent Engineer
  I want to verify M06 (Right-Pinned UI + Router) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M06-01] Khóa cố định khung Chat AI ở bên phải (side='right') ngay cả khi truyền tham số side='left'
    Given Hàm runSidePanelDockSkill trong lib/ai-studio.mjs được gọi.
    When Gọi runSidePanelDockSkill({ open: true, side: 'left', mode: 'chat', tabId: 5, sendCdp }).
    Then expected behavior matches {"ok":true,"side":"right","mounted":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M06-02] Đổi nóng mô hình AI (AGI F04) với 0 LLM Token và ưu tiên đúng model người dùng đã chọn
    Given Kho cấu hình AI đang ở model mặc định gemini-3.8-flash.
    When Gọi runModelSwitchSkill({ prompt: 'đổi model sang claude-sonnet-4' }).
    Then expected behavior matches {"ok":true,"provider":"anthropic","model":"claude-sonnet-4-20250514","zeroTokenSwitch":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M06-03] Gom nhóm thông minh các tab đang mở theo 5 chủ đề ngữ nghĩa (AGI F08)
    Given Trình duyệt đang mở nhiều tab thuộc các tên miền Canva, Word Online, Google Search và YouTube.
    When Gọi runTabGroupSkill({ tabsList }) để phân loại và gom nhóm.
    Then expected behavior matches {"ok":true,"totalTabs":4,"groupCount_gte":3,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

