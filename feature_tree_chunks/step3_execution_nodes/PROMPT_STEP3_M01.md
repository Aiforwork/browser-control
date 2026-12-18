# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M01

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M01 (Cổng Kết Nối WebSocket Bridge, Giao Thức JSON-RPC 2.0 & Quản Lý Phiên Đa Trình Duyệt (Lease/Origin Policy))** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M01-01] Từ chối kết nối WebSocket từ Origin http(s) độc hại và sai Token bảo mật (Thuộc `F01.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - WebSocket Bridge đang chạy tại ws://127.0.0.1:18760.
  - Cấu hình bảo mật yêu cầu kiểm tra Origin (chỉ cho phép chrome-extension:// hoặc không có Origin từ Node CLI) và kiểm tra token khi được thiết lập.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gửi yêu cầu kết nối WebSocket kèm header Origin: 'https://evil.example.com' hoặc gửi bản tin hello kèm token sai.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"connection_rejected":true,"close_code_or_error":"Origin rejected / invalid token","verification_command":"node --test test/unit/policy.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (WebSocket Bridge đang chạy tại ws://127.0.0.1:18760. VÀ Cấu hình bảo mật yêu cầu kiểm tra Origin (chỉ cho phép chrome-extension:// hoặc không có Origin từ Node CLI) và kiểm tra token khi được thiết lập.), WHEN (Gửi yêu cầu kết nối WebSocket kèm header Origin: 'https://evil.example.com' hoặc gửi bản tin hello kèm token sai.), THE M01 SHALL đảm bảo (`{"connection_rejected":true,"close_code_or_error":"Origin rejected / invalid token","verification_command":"node --test test/unit/policy.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M01-01] Từ chối kết nối WebSocket từ Origin http(s) độc hại và sai Token bảo mật
    Given WebSocket Bridge đang chạy tại ws://127.0.0.1:18760.
    And Cấu hình bảo mật yêu cầu kiểm tra Origin (chỉ cho phép chrome-extension:// hoặc không có Origin từ Node CLI) và kiểm tra token khi được thiết lập.
    When Gửi yêu cầu kết nối WebSocket kèm header Origin: 'https://evil.example.com' hoặc gửi bản tin hello kèm token sai.
    Then kết quả phải thỏa mãn `{"connection_rejected":true,"close_code_or_error":"Origin rejected / invalid token","verification_command":"node --test test/unit/policy.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/policy.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/policy.test.mjs`

## [NODE-M01-02] Chặn truy cập toàn bộ (Fail-Closed) khi cấu hình allowedOrigins chứa mục lỗi cú pháp (Thuộc `F01.3`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Module lib/policy.js được nạp.
  - Người dùng cấu hình allowedOrigins có chứa chuỗi không hợp lệ (ví dụ: 'not a valid origin').
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi normalizePolicy({ allowedOrigins: ['not a valid origin'] }) và kiểm tra checkPolicy(policy, 'https://example.com').
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"broken_flag":true,"access_allowed":false,"error_code":"E_POLICY_BLOCKED","verification_command":"node --test test/unit/policy.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Module lib/policy.js được nạp. VÀ Người dùng cấu hình allowedOrigins có chứa chuỗi không hợp lệ (ví dụ: 'not a valid origin').), WHEN (Gọi normalizePolicy({ allowedOrigins: ['not a valid origin'] }) và kiểm tra checkPolicy(policy, 'https://example.com').), THE M01 SHALL đảm bảo (`{"broken_flag":true,"access_allowed":false,"error_code":"E_POLICY_BLOCKED","verification_command":"node --test test/unit/policy.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M01-02] Chặn truy cập toàn bộ (Fail-Closed) khi cấu hình allowedOrigins chứa mục lỗi cú pháp
    Given Module lib/policy.js được nạp.
    And Người dùng cấu hình allowedOrigins có chứa chuỗi không hợp lệ (ví dụ: 'not a valid origin').
    When Gọi normalizePolicy({ allowedOrigins: ['not a valid origin'] }) và kiểm tra checkPolicy(policy, 'https://example.com').
    Then kết quả phải thỏa mãn `{"broken_flag":true,"access_allowed":false,"error_code":"E_POLICY_BLOCKED","verification_command":"node --test test/unit/policy.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/policy.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/policy.test.mjs`

## [NODE-M01-03] Đồng bộ hợp đồng 47 công cụ giữa lib/protocol.js, lib/tools*.js và mcp/src/index.js (Thuộc `F01.4`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Tất cả 41 module trong lib/ và mcp/src/index.js hiện diện đầy đủ.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Chạy kiểm định hợp đồng Gate 5 trong scripts/gate.mjs --no-tests.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"registered_tools":47,"mapped_actions":47,"dead_mappings":0,"unreachable_tools":0,"verification_command":"node scripts/gate.mjs --no-tests"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Tất cả 41 module trong lib/ và mcp/src/index.js hiện diện đầy đủ.), WHEN (Chạy kiểm định hợp đồng Gate 5 trong scripts/gate.mjs --no-tests.), THE M01 SHALL đảm bảo (`{"registered_tools":47,"mapped_actions":47,"dead_mappings":0,"unreachable_tools":0,"verification_command":"node scripts/gate.mjs --no-tests"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M01-03] Đồng bộ hợp đồng 47 công cụ giữa lib/protocol.js, lib/tools*.js và mcp/src/index.js
    Given Tất cả 41 module trong lib/ và mcp/src/index.js hiện diện đầy đủ.
    When Chạy kiểm định hợp đồng Gate 5 trong scripts/gate.mjs --no-tests.
    Then kết quả phải thỏa mãn `{"registered_tools":47,"mapped_actions":47,"dead_mappings":0,"unreachable_tools":0,"verification_command":"node scripts/gate.mjs --no-tests"}`
    And trình kiểm chứng Karpathy `node scripts/gate.mjs --no-tests` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node scripts/gate.mjs --no-tests`

