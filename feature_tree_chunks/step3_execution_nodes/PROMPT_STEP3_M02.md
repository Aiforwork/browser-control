# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M02

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M02 (Lõi Điều Khiển CDP 1.3, Cây Trợ Năng Đa Khung (Multi-Frame AX Snapshot) & Đánh Số Set-of-Mark (F05))** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M02-01] Bảo vệ thế hệ Snapshot (Generation Guard) chống click nhầm vào tham chiếu cũ (Thuộc `F02.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Kho SnapshotStore đã lưu snapshot thế hệ G1 cho tabId=1.
  - Trang web chuyển trang hoặc cập nhật lại snapshot lên thế hệ G2.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi công cụ click với tham chiếu ref cũ thuộc thế hệ G1 không còn khớp.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"error_thrown":true,"error_code":"E_STALE_REF","verification_command":"node --test test/unit/snapshot.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Kho SnapshotStore đã lưu snapshot thế hệ G1 cho tabId=1. VÀ Trang web chuyển trang hoặc cập nhật lại snapshot lên thế hệ G2.), WHEN (Gọi công cụ click với tham chiếu ref cũ thuộc thế hệ G1 không còn khớp.), THE M02 SHALL đảm bảo (`{"error_thrown":true,"error_code":"E_STALE_REF","verification_command":"node --test test/unit/snapshot.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M02-01] Bảo vệ thế hệ Snapshot (Generation Guard) chống click nhầm vào tham chiếu cũ
    Given Kho SnapshotStore đã lưu snapshot thế hệ G1 cho tabId=1.
    And Trang web chuyển trang hoặc cập nhật lại snapshot lên thế hệ G2.
    When Gọi công cụ click với tham chiếu ref cũ thuộc thế hệ G1 không còn khớp.
    Then kết quả phải thỏa mãn `{"error_thrown":true,"error_code":"E_STALE_REF","verification_command":"node --test test/unit/snapshot.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/snapshot.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/snapshot.test.mjs`

## [NODE-M02-02] Đánh số Set-of-Mark [data-oc-id] (AGI F05) và giảm trên 90% token so với HTML thô (Thuộc `F02.3`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Tab trình duyệt đang mở có các phần tử tương tác (button, a, input, contenteditable).
  - Hàm inspectPageDomForAgent và runUniversalAgiFeatureSkill({ featureId: 5 }) sẵn sàng.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Thực thi runUniversalAgiFeatureSkill({ featureId: 5, tabId: 5, sendCdp }) để gán nhãn Set-of-Mark và chắt lọc DOM.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"code":"F05","status":"ACTIVE","token_saved_percent_gte":90,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Tab trình duyệt đang mở có các phần tử tương tác (button, a, input, contenteditable). VÀ Hàm inspectPageDomForAgent và runUniversalAgiFeatureSkill({ featureId: 5 }) sẵn sàng.), WHEN (Thực thi runUniversalAgiFeatureSkill({ featureId: 5, tabId: 5, sendCdp }) để gán nhãn Set-of-Mark và chắt lọc DOM.), THE M02 SHALL đảm bảo (`{"ok":true,"code":"F05","status":"ACTIVE","token_saved_percent_gte":90,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M02-02] Đánh số Set-of-Mark [data-oc-id] (AGI F05) và giảm trên 90% token so với HTML thô
    Given Tab trình duyệt đang mở có các phần tử tương tác (button, a, input, contenteditable).
    And Hàm inspectPageDomForAgent và runUniversalAgiFeatureSkill({ featureId: 5 }) sẵn sàng.
    When Thực thi runUniversalAgiFeatureSkill({ featureId: 5, tabId: 5, sendCdp }) để gán nhãn Set-of-Mark và chắt lọc DOM.
    Then kết quả phải thỏa mãn `{"ok":true,"code":"F05","status":"ACTIVE","token_saved_percent_gte":90,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M02-03] Kiểm tra khả năng tương tác (Actionability) trước khi click hoặc nhập liệu (Thuộc `F02.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/actionability.js được nạp.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Kiểm tra phần tử bị ẩn (display: none hoặc kích thước 0x0) so với phần tử hiển thị bình thường.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"hidden_element_rejected":true,"visible_element_accepted":true,"verification_command":"node --test test/unit/actionability.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/actionability.js được nạp.), WHEN (Kiểm tra phần tử bị ẩn (display: none hoặc kích thước 0x0) so với phần tử hiển thị bình thường.), THE M02 SHALL đảm bảo (`{"hidden_element_rejected":true,"visible_element_accepted":true,"verification_command":"node --test test/unit/actionability.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M02-03] Kiểm tra khả năng tương tác (Actionability) trước khi click hoặc nhập liệu
    Given Module lib/actionability.js được nạp.
    When Kiểm tra phần tử bị ẩn (display: none hoặc kích thước 0x0) so với phần tử hiển thị bình thường.
    Then kết quả phải thỏa mãn `{"hidden_element_rejected":true,"visible_element_accepted":true,"verification_command":"node --test test/unit/actionability.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/actionability.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/actionability.test.mjs`

