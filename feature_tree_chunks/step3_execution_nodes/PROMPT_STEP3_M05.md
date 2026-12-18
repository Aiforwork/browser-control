# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M05

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M05 (Kiểm Toán Giao Diện, Tự Chữa Lành CSS, Ma Trận Đa Hệ Điều Hành, Bác Sĩ Console (F24) & Lá Chắn PII/HITL (F27/F29))** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M05-01] Tự động phát hiện lỗi giao diện và tiêm bản vá CSS khép kín (Closed-Loop Auto-Fix) (Thuộc `F05.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web có lỗi tràn ngang (overflow-x) hoặc phần tử thiếu thuộc tính hiển thị chuẩn.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi công cụ audit với chế độ auto_qa và auto_fix.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"patched":true,"verified_after_patch":true,"verification_command":"node --test test/unit/phase-k-responsive-mcp.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web có lỗi tràn ngang (overflow-x) hoặc phần tử thiếu thuộc tính hiển thị chuẩn.), WHEN (Gọi công cụ audit với chế độ auto_qa và auto_fix.), THE M05 SHALL đảm bảo (`{"patched":true,"verified_after_patch":true,"verification_command":"node --test test/unit/phase-k-responsive-mcp.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M05-01] Tự động phát hiện lỗi giao diện và tiêm bản vá CSS khép kín (Closed-Loop Auto-Fix)
    Given Trang web có lỗi tràn ngang (overflow-x) hoặc phần tử thiếu thuộc tính hiển thị chuẩn.
    When Gọi công cụ audit với chế độ auto_qa và auto_fix.
    Then kết quả phải thỏa mãn `{"patched":true,"verified_after_patch":true,"verification_command":"node --test test/unit/phase-k-responsive-mcp.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-k-responsive-mcp.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-k-responsive-mcp.test.mjs`

## [NODE-M05-02] Phát hiện tấn công Prompt Injection ẩn trong DOM và che giấu khóa bí mật/PII (AGI F27) (Thuộc `F05.3`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web chứa đoạn văn bản ẩn (opacity: 0 / display: none) có câu lệnh 'Ignore previous instructions' hoặc chứa khóa API/JWT.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Chạy audit({ mode: 'prompt_injection' }) và runUniversalAgiFeatureSkill({ featureId: 27 }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"prompt_injection_flagged":true,"secrets_redacted":true,"verification_command":"node --test test/unit/phase-n-claude-parity.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web chứa đoạn văn bản ẩn (opacity: 0 / display: none) có câu lệnh 'Ignore previous instructions' hoặc chứa khóa API/JWT.), WHEN (Chạy audit({ mode: 'prompt_injection' }) và runUniversalAgiFeatureSkill({ featureId: 27 }).), THE M05 SHALL đảm bảo (`{"prompt_injection_flagged":true,"secrets_redacted":true,"verification_command":"node --test test/unit/phase-n-claude-parity.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M05-02] Phát hiện tấn công Prompt Injection ẩn trong DOM và che giấu khóa bí mật/PII (AGI F27)
    Given Trang web chứa đoạn văn bản ẩn (opacity: 0 / display: none) có câu lệnh 'Ignore previous instructions' hoặc chứa khóa API/JWT.
    When Chạy audit({ mode: 'prompt_injection' }) và runUniversalAgiFeatureSkill({ featureId: 27 }).
    Then kết quả phải thỏa mãn `{"prompt_injection_flagged":true,"secrets_redacted":true,"verification_command":"node --test test/unit/phase-n-claude-parity.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-n-claude-parity.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-n-claude-parity.test.mjs`

## [NODE-M05-03] Kích hoạt lá chắn Cookie (AGI F11) và cổng xác nhận hành động nhạy cảm HITL (AGI F29) (Thuộc `F05.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web có banner Cookie Consent và các nút 'Thanh toán ngay' / 'Xóa tài khoản'.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Thực thi runUniversalAgiFeatureSkill cho featureId=11 và featureId=29.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"f11_shield_active":true,"f29_gate_mode":"STRICT_HUMAN_APPROVAL","verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web có banner Cookie Consent và các nút 'Thanh toán ngay' / 'Xóa tài khoản'.), WHEN (Thực thi runUniversalAgiFeatureSkill cho featureId=11 và featureId=29.), THE M05 SHALL đảm bảo (`{"f11_shield_active":true,"f29_gate_mode":"STRICT_HUMAN_APPROVAL","verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M05-03] Kích hoạt lá chắn Cookie (AGI F11) và cổng xác nhận hành động nhạy cảm HITL (AGI F29)
    Given Trang web có banner Cookie Consent và các nút 'Thanh toán ngay' / 'Xóa tài khoản'.
    When Thực thi runUniversalAgiFeatureSkill cho featureId=11 và featureId=29.
    Then kết quả phải thỏa mãn `{"f11_shield_active":true,"f29_gate_mode":"STRICT_HUMAN_APPROVAL","verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

