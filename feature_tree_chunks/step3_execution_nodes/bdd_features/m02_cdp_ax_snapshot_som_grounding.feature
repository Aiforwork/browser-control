Feature: M02 - Lõi Điều Khiển CDP 1.3, Cây Trợ Năng Đa Khung (Multi-Frame AX Snapshot) & Đánh Số Set-of-Mark (F05)
  As an AI Browser Agent Engineer
  I want to verify M02 (chrome.debugger CDP 1.3) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M02-01] Bảo vệ thế hệ Snapshot (Generation Guard) chống click nhầm vào tham chiếu cũ
    Given Kho SnapshotStore đã lưu snapshot thế hệ G1 cho tabId=1.
    And Trang web chuyển trang hoặc cập nhật lại snapshot lên thế hệ G2.
    When Gọi công cụ click với tham chiếu ref cũ thuộc thế hệ G1 không còn khớp.
    Then expected behavior matches {"error_thrown":true,"error_code":"E_STALE_REF","verification_command":"node --test test/unit/snapshot.test.mjs"}
    And Karpathy verifier "node --test test/unit/snapshot.test.mjs" exits with code 0

  Scenario: [NODE-M02-02] Đánh số Set-of-Mark [data-oc-id] (AGI F05) và giảm trên 90% token so với HTML thô
    Given Tab trình duyệt đang mở có các phần tử tương tác (button, a, input, contenteditable).
    And Hàm inspectPageDomForAgent và runUniversalAgiFeatureSkill({ featureId: 5 }) sẵn sàng.
    When Thực thi runUniversalAgiFeatureSkill({ featureId: 5, tabId: 5, sendCdp }) để gán nhãn Set-of-Mark và chắt lọc DOM.
    Then expected behavior matches {"ok":true,"code":"F05","status":"ACTIVE","token_saved_percent_gte":90,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M02-03] Kiểm tra khả năng tương tác (Actionability) trước khi click hoặc nhập liệu
    Given Module lib/actionability.js được nạp.
    When Kiểm tra phần tử bị ẩn (display: none hoặc kích thước 0x0) so với phần tử hiển thị bình thường.
    Then expected behavior matches {"hidden_element_rejected":true,"visible_element_accepted":true,"verification_command":"node --test test/unit/actionability.test.mjs"}
    And Karpathy verifier "node --test test/unit/actionability.test.mjs" exits with code 0

