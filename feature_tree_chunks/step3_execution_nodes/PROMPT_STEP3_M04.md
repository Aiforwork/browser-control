# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M04

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M04 (Bắt Gói Tin Mạng XHR/Fetch (F17), HAR Replay, Quản Lý Tải Xuống (F26), Xuất Bảng CSV (F15) & Kho Phiên)** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M04-01] Ghi nhận sự kiện mạng, xuất HAR 1.2 và phát lại phản hồi từ kho lưu trữ (Thuộc `F04.1`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/network-events.js được khởi tạo cho tab đang mở.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Thu thập chuỗi request/response HTTP, xuất cấu trúc HAR và kiểm tra chế độ replay.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"har_version":"1.2","entries_captured_gt":0,"verification_command":"node --test test/unit/network-events.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/network-events.js được khởi tạo cho tab đang mở.), WHEN (Thu thập chuỗi request/response HTTP, xuất cấu trúc HAR và kiểm tra chế độ replay.), THE M04 SHALL đảm bảo (`{"har_version":"1.2","entries_captured_gt":0,"verification_command":"node --test test/unit/network-events.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M04-01] Ghi nhận sự kiện mạng, xuất HAR 1.2 và phát lại phản hồi từ kho lưu trữ
    Given Module lib/network-events.js được khởi tạo cho tab đang mở.
    When Thu thập chuỗi request/response HTTP, xuất cấu trúc HAR và kiểm tra chế độ replay.
    Then kết quả phải thỏa mãn `{"har_version":"1.2","entries_captured_gt":0,"verification_command":"node --test test/unit/network-events.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/network-events.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/network-events.test.mjs`

## [NODE-M04-02] Chuyển đổi bảng dữ liệu trên trang sang file CSV chuẩn UTF-8 BOM với 0 LLM Token (AGI F15) (Thuộc `F04.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trang web có bảng dữ liệu <table> hoặc danh sách phần tử cấu trúc.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runUniversalAgiFeatureSkill({ featureId: 15, tabId: 5, sendCdp }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"code":"F15","downloadFileName":"opencode-table-export.csv","has_utf8_bom_data_url":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trang web có bảng dữ liệu <table> hoặc danh sách phần tử cấu trúc.), WHEN (Gọi runUniversalAgiFeatureSkill({ featureId: 15, tabId: 5, sendCdp }).), THE M04 SHALL đảm bảo (`{"ok":true,"code":"F15","downloadFileName":"opencode-table-export.csv","has_utf8_bom_data_url":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M04-02] Chuyển đổi bảng dữ liệu trên trang sang file CSV chuẩn UTF-8 BOM với 0 LLM Token (AGI F15)
    Given Trang web có bảng dữ liệu <table> hoặc danh sách phần tử cấu trúc.
    When Gọi runUniversalAgiFeatureSkill({ featureId: 15, tabId: 5, sendCdp }).
    Then kết quả phải thỏa mãn `{"ok":true,"code":"F15","downloadFileName":"opencode-table-export.csv","has_utf8_bom_data_url":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M04-03] Xuất và khôi phục phiên làm việc (Session Export/Import) tuân thủ rào chắn Origin (Thuộc `F04.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/session.js được nạp kèm cấu hình chính sách Origin.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Thực thi xuất và nhập dữ liệu cookie + localStorage của phiên.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"session_restored":true,"policy_enforced":true,"verification_command":"node --test test/unit/session.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/session.js được nạp kèm cấu hình chính sách Origin.), WHEN (Thực thi xuất và nhập dữ liệu cookie + localStorage của phiên.), THE M04 SHALL đảm bảo (`{"session_restored":true,"policy_enforced":true,"verification_command":"node --test test/unit/session.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M04-03] Xuất và khôi phục phiên làm việc (Session Export/Import) tuân thủ rào chắn Origin
    Given Module lib/session.js được nạp kèm cấu hình chính sách Origin.
    When Thực thi xuất và nhập dữ liệu cookie + localStorage của phiên.
    Then kết quả phải thỏa mãn `{"session_restored":true,"policy_enforced":true,"verification_command":"node --test test/unit/session.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/session.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/session.test.mjs`

