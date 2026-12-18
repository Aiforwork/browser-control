Feature: M01 - Cổng Kết Nối WebSocket Bridge, Giao Thức JSON-RPC 2.0 & Quản Lý Phiên Đa Trình Duyệt (Lease/Origin Policy)
  As an AI Browser Agent Engineer
  I want to verify M01 (ws://127.0.0.1:18760) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M01-01] Từ chối kết nối WebSocket từ Origin http(s) độc hại và sai Token bảo mật
    Given WebSocket Bridge đang chạy tại ws://127.0.0.1:18760.
    And Cấu hình bảo mật yêu cầu kiểm tra Origin (chỉ cho phép chrome-extension:// hoặc không có Origin từ Node CLI) và kiểm tra token khi được thiết lập.
    When Gửi yêu cầu kết nối WebSocket kèm header Origin: 'https://evil.example.com' hoặc gửi bản tin hello kèm token sai.
    Then expected behavior matches {"connection_rejected":true,"close_code_or_error":"Origin rejected / invalid token","verification_command":"node --test test/unit/policy.test.mjs"}
    And Karpathy verifier "node --test test/unit/policy.test.mjs" exits with code 0

  Scenario: [NODE-M01-02] Chặn truy cập toàn bộ (Fail-Closed) khi cấu hình allowedOrigins chứa mục lỗi cú pháp
    Given Module lib/policy.js được nạp.
    And Người dùng cấu hình allowedOrigins có chứa chuỗi không hợp lệ (ví dụ: 'not a valid origin').
    When Gọi normalizePolicy({ allowedOrigins: ['not a valid origin'] }) và kiểm tra checkPolicy(policy, 'https://example.com').
    Then expected behavior matches {"broken_flag":true,"access_allowed":false,"error_code":"E_POLICY_BLOCKED","verification_command":"node --test test/unit/policy.test.mjs"}
    And Karpathy verifier "node --test test/unit/policy.test.mjs" exits with code 0

  Scenario: [NODE-M01-03] Đồng bộ hợp đồng 47 công cụ giữa lib/protocol.js, lib/tools*.js và mcp/src/index.js
    Given Tất cả 41 module trong lib/ và mcp/src/index.js hiện diện đầy đủ.
    When Chạy kiểm định hợp đồng Gate 5 trong scripts/gate.mjs --no-tests.
    Then expected behavior matches {"registered_tools":47,"mapped_actions":47,"dead_mappings":0,"unreachable_tools":0,"verification_command":"node scripts/gate.mjs --no-tests"}
    And Karpathy verifier "node scripts/gate.mjs --no-tests" exits with code 0

