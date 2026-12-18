# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M08

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M08 (Vòng Lặp Tự Trị 10 Bước (F12), Ghi Macro 0-Token (F13), Đường Ống Liên Tab (F14), Cron (F16), Kho Tri Thức IndexedDB RAG (F30) & 12 Cổng Kiểm Định Karpathy)** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M08-01] Xác nhận toàn bộ 30/30 tính năng AGI đều ACTIVE (roadmapCount = 0) và thực thi thành công từ F01 đến F30 (Thuộc `F08.1`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/ai-studio.mjs được nạp.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi getAgiFeatureProposals() và chạy vòng lặp runUniversalAgiFeatureSkill cho tất cả featureId từ 1 đến 30.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"totalFeatures":30,"activeCount":30,"roadmapCount":0,"allDeveloped":true,"all_30_executions_ok":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/ai-studio.mjs được nạp.), WHEN (Gọi getAgiFeatureProposals() và chạy vòng lặp runUniversalAgiFeatureSkill cho tất cả featureId từ 1 đến 30.), THE M08 SHALL đảm bảo (`{"totalFeatures":30,"activeCount":30,"roadmapCount":0,"allDeveloped":true,"all_30_executions_ok":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M08-01] Xác nhận toàn bộ 30/30 tính năng AGI đều ACTIVE (roadmapCount = 0) và thực thi thành công từ F01 đến F30
    Given Module lib/ai-studio.mjs được nạp.
    When Gọi getAgiFeatureProposals() và chạy vòng lặp runUniversalAgiFeatureSkill cho tất cả featureId từ 1 đến 30.
    Then kết quả phải thỏa mãn `{"totalFeatures":30,"activeCount":30,"roadmapCount":0,"allDeveloped":true,"all_30_executions_ok":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M08-02] Nạp Feature Tree phân mảnh 3 bước (Bước 1 Kiến trúc -> Bước 2 Module -> Bước 3 Kịch bản) kèm nén ContextCraft (Thuộc `F08.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Hàm getProgressiveFeatureTree trong lib/ai-studio.mjs sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi getProgressiveFeatureTree({ step: 1 }), getProgressiveFeatureTree({ step: 2, moduleId: 'M03' }) và getProgressiveFeatureTree({ step: 3, moduleId: 'M03' }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"step1_modules_count":8,"step2_scoped_to_single_module":"M03","step3_has_preconditions_action_expected":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Hàm getProgressiveFeatureTree trong lib/ai-studio.mjs sẵn sàng.), WHEN (Gọi getProgressiveFeatureTree({ step: 1 }), getProgressiveFeatureTree({ step: 2, moduleId: 'M03' }) và getProgressiveFeatureTree({ step: 3, moduleId: 'M03' }).), THE M08 SHALL đảm bảo (`{"step1_modules_count":8,"step2_scoped_to_single_module":"M03","step3_has_preconditions_action_expected":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M08-02] Nạp Feature Tree phân mảnh 3 bước (Bước 1 Kiến trúc -> Bước 2 Module -> Bước 3 Kịch bản) kèm nén ContextCraft
    Given Hàm getProgressiveFeatureTree trong lib/ai-studio.mjs sẵn sàng.
    When Gọi getProgressiveFeatureTree({ step: 1 }), getProgressiveFeatureTree({ step: 2, moduleId: 'M03' }) và getProgressiveFeatureTree({ step: 3, moduleId: 'M03' }).
    Then kết quả phải thỏa mãn `{"step1_modules_count":8,"step2_scoped_to_single_module":"M03","step3_has_preconditions_action_expected":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M08-03] Chạy toàn bộ 12 cổng kiểm định chất lượng (scripts/gate.mjs) và xác thực gói phát hành ZIP (Thuộc `F08.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Toàn bộ mã nguồn và bài test trong dự án sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Thực thi node scripts/gate.mjs và node scripts/release-verify.mjs.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"gates_passed":"12/12","gzip_budget_under_128kb":true,"tests_passed":590,"verification_command":"node scripts/gate.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Toàn bộ mã nguồn và bài test trong dự án sẵn sàng.), WHEN (Thực thi node scripts/gate.mjs và node scripts/release-verify.mjs.), THE M08 SHALL đảm bảo (`{"gates_passed":"12/12","gzip_budget_under_128kb":true,"tests_passed":590,"verification_command":"node scripts/gate.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M08-03] Chạy toàn bộ 12 cổng kiểm định chất lượng (scripts/gate.mjs) và xác thực gói phát hành ZIP
    Given Toàn bộ mã nguồn và bài test trong dự án sẵn sàng.
    When Thực thi node scripts/gate.mjs và node scripts/release-verify.mjs.
    Then kết quả phải thỏa mãn `{"gates_passed":"12/12","gzip_budget_under_128kb":true,"tests_passed":590,"verification_command":"node scripts/gate.mjs"}`
    And trình kiểm chứng Karpathy `node scripts/gate.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node scripts/gate.mjs`

