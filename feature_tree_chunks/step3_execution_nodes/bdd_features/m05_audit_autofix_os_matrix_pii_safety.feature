Feature: M05 - Kiểm Toán Giao Diện, Tự Chữa Lành CSS, Ma Trận Đa Hệ Điều Hành, Bác Sĩ Console (F24) & Lá Chắn PII/HITL (F27/F29)
  As an AI Browser Agent Engineer
  I want to verify M05 (Audit & Security Shield) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M05-01] Tự động phát hiện lỗi giao diện và tiêm bản vá CSS khép kín (Closed-Loop Auto-Fix)
    Given Trang web có lỗi tràn ngang (overflow-x) hoặc phần tử thiếu thuộc tính hiển thị chuẩn.
    When Gọi công cụ audit với chế độ auto_qa và auto_fix.
    Then expected behavior matches {"patched":true,"verified_after_patch":true,"verification_command":"node --test test/unit/phase-k-responsive-mcp.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-k-responsive-mcp.test.mjs" exits with code 0

  Scenario: [NODE-M05-02] Phát hiện tấn công Prompt Injection ẩn trong DOM và che giấu khóa bí mật/PII (AGI F27)
    Given Trang web chứa đoạn văn bản ẩn (opacity: 0 / display: none) có câu lệnh 'Ignore previous instructions' hoặc chứa khóa API/JWT.
    When Chạy audit({ mode: 'prompt_injection' }) và runUniversalAgiFeatureSkill({ featureId: 27 }).
    Then expected behavior matches {"prompt_injection_flagged":true,"secrets_redacted":true,"verification_command":"node --test test/unit/phase-n-claude-parity.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-n-claude-parity.test.mjs" exits with code 0

  Scenario: [NODE-M05-03] Kích hoạt lá chắn Cookie (AGI F11) và cổng xác nhận hành động nhạy cảm HITL (AGI F29)
    Given Trang web có banner Cookie Consent và các nút 'Thanh toán ngay' / 'Xóa tài khoản'.
    When Thực thi runUniversalAgiFeatureSkill cho featureId=11 và featureId=29.
    Then expected behavior matches {"f11_shield_active":true,"f29_gate_mode":"STRICT_HUMAN_APPROVAL","verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

