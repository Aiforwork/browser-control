Feature: M04 - Bắt Gói Tin Mạng XHR/Fetch (F17), HAR Replay, Quản Lý Tải Xuống (F26), Xuất Bảng CSV (F15) & Kho Phiên
  As an AI Browser Agent Engineer
  I want to verify M04 (CDP Network + Downloads) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M04-01] Ghi nhận sự kiện mạng, xuất HAR 1.2 và phát lại phản hồi từ kho lưu trữ
    Given Module lib/network-events.js được khởi tạo cho tab đang mở.
    When Thu thập chuỗi request/response HTTP, xuất cấu trúc HAR và kiểm tra chế độ replay.
    Then expected behavior matches {"har_version":"1.2","entries_captured_gt":0,"verification_command":"node --test test/unit/network-events.test.mjs"}
    And Karpathy verifier "node --test test/unit/network-events.test.mjs" exits with code 0

  Scenario: [NODE-M04-02] Chuyển đổi bảng dữ liệu trên trang sang file CSV chuẩn UTF-8 BOM với 0 LLM Token (AGI F15)
    Given Trang web có bảng dữ liệu <table> hoặc danh sách phần tử cấu trúc.
    When Gọi runUniversalAgiFeatureSkill({ featureId: 15, tabId: 5, sendCdp }).
    Then expected behavior matches {"ok":true,"code":"F15","downloadFileName":"opencode-table-export.csv","has_utf8_bom_data_url":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M04-03] Xuất và khôi phục phiên làm việc (Session Export/Import) tuân thủ rào chắn Origin
    Given Module lib/session.js được nạp kèm cấu hình chính sách Origin.
    When Thực thi xuất và nhập dữ liệu cookie + localStorage của phiên.
    Then expected behavior matches {"session_restored":true,"policy_enforced":true,"verification_command":"node --test test/unit/session.test.mjs"}
    And Karpathy verifier "node --test test/unit/session.test.mjs" exits with code 0

