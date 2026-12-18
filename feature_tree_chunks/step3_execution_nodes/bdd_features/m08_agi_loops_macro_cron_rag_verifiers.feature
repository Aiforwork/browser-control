Feature: M08 - Vòng Lặp Tự Trị 10 Bước (F12), Ghi Macro 0-Token (F13), Đường Ống Liên Tab (F14), Cron (F16), Kho Tri Thức IndexedDB RAG (F30) & 12 Cổng Kiểm Định Karpathy
  As an AI Browser Agent Engineer
  I want to verify M08 (AGI Autonomy & 12 Quality Gates) using deterministic Hoare Triples
  So that every sub-feature meets its Preconditions, Action, and Expected Behavior contract

  Scenario: [NODE-M08-01] Xác nhận toàn bộ 30/30 tính năng AGI đều ACTIVE (roadmapCount = 0) và thực thi thành công từ F01 đến F30
    Given Module lib/ai-studio.mjs được nạp.
    When Gọi getAgiFeatureProposals() và chạy vòng lặp runUniversalAgiFeatureSkill cho tất cả featureId từ 1 đến 30.
    Then expected behavior matches {"totalFeatures":30,"activeCount":30,"roadmapCount":0,"allDeveloped":true,"all_30_executions_ok":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M08-02] Nạp Feature Tree phân mảnh 3 bước (Bước 1 Kiến trúc -> Bước 2 Module -> Bước 3 Kịch bản) kèm nén ContextCraft
    Given Hàm getProgressiveFeatureTree trong lib/ai-studio.mjs sẵn sàng.
    When Gọi getProgressiveFeatureTree({ step: 1 }), getProgressiveFeatureTree({ step: 2, moduleId: 'M03' }) và getProgressiveFeatureTree({ step: 3, moduleId: 'M03' }).
    Then expected behavior matches {"step1_modules_count":8,"step2_scoped_to_single_module":"M03","step3_has_preconditions_action_expected":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}
    And Karpathy verifier "node --test test/unit/phase-o-ai-chat-studio.test.mjs" exits with code 0

  Scenario: [NODE-M08-03] Chạy toàn bộ 12 cổng kiểm định chất lượng (scripts/gate.mjs) và xác thực gói phát hành ZIP
    Given Toàn bộ mã nguồn và bài test trong dự án sẵn sàng.
    When Thực thi node scripts/gate.mjs và node scripts/release-verify.mjs.
    Then expected behavior matches {"gates_passed":"12/12","gzip_budget_under_128kb":true,"tests_passed":590,"verification_command":"node scripts/gate.mjs"}
    And Karpathy verifier "node scripts/gate.mjs" exits with code 0

