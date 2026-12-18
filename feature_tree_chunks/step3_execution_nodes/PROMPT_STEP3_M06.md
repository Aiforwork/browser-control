# BƯỚC 3: KỊCH BẢN KIỂM THỬ 5-TRONG-1 (PRECONDITIONS / ACTION / EXPECTED + EARS + BDD GHERKIN + KARPATHY VERIFIER) — MODULE M06

> **Nguyên tắc cho AI:** Tại mỗi chức năng cụ thể của **M06 (Khung Chat AI Ghim Cố Định Bên Phải, Bộ Định Tuyến Zero-Token (F06), Đổi Model (F04), Gom Tab (F08) & Giọng Nói (F21))** dưới đây, hãy sinh và chạy bài kiểm thử dựa trên đúng 4 lớp chuẩn: **(1) Điều kiện tiền đề (Preconditions) $\rightarrow$ Hành động (Action/Stimulus) $\rightarrow$ Kết quả mong muốn (Expected Behavior)**, **(2) Đặc tả EARS (Martin Fowler SDD)**, **(3) Kịch bản BDD Gherkin**, và **(4) Lệnh kiểm chứng tự động (Andrej Karpathy Verifier)**.

## [NODE-M06-01] Khóa cố định khung Chat AI ở bên phải (side='right') ngay cả khi truyền tham số side='left' (Thuộc `F06.1`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Hàm runSidePanelDockSkill trong lib/ai-studio.mjs được gọi.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runSidePanelDockSkill({ open: true, side: 'left', mode: 'chat', tabId: 5, sendCdp }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"side":"right","mounted":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Hàm runSidePanelDockSkill trong lib/ai-studio.mjs được gọi.), WHEN (Gọi runSidePanelDockSkill({ open: true, side: 'left', mode: 'chat', tabId: 5, sendCdp }).), THE M06 SHALL đảm bảo (`{"ok":true,"side":"right","mounted":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M06-01] Khóa cố định khung Chat AI ở bên phải (side='right') ngay cả khi truyền tham số side='left'
    Given Hàm runSidePanelDockSkill trong lib/ai-studio.mjs được gọi.
    When Gọi runSidePanelDockSkill({ open: true, side: 'left', mode: 'chat', tabId: 5, sendCdp }).
    Then kết quả phải thỏa mãn `{"ok":true,"side":"right","mounted":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M06-02] Đổi nóng mô hình AI (AGI F04) với 0 LLM Token và ưu tiên đúng model người dùng đã chọn (Thuộc `F06.2`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Kho cấu hình AI đang ở model mặc định gemini-3.8-flash.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runModelSwitchSkill({ prompt: 'đổi model sang claude-sonnet-4' }).
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"provider":"anthropic","model":"claude-sonnet-4-20250514","zeroTokenSwitch":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Kho cấu hình AI đang ở model mặc định gemini-3.8-flash.), WHEN (Gọi runModelSwitchSkill({ prompt: 'đổi model sang claude-sonnet-4' }).), THE M06 SHALL đảm bảo (`{"ok":true,"provider":"anthropic","model":"claude-sonnet-4-20250514","zeroTokenSwitch":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M06-02] Đổi nóng mô hình AI (AGI F04) với 0 LLM Token và ưu tiên đúng model người dùng đã chọn
    Given Kho cấu hình AI đang ở model mặc định gemini-3.8-flash.
    When Gọi runModelSwitchSkill({ prompt: 'đổi model sang claude-sonnet-4' }).
    Then kết quả phải thỏa mãn `{"ok":true,"provider":"anthropic","model":"claude-sonnet-4-20250514","zeroTokenSwitch":true,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

## [NODE-M06-03] Gom nhóm thông minh các tab đang mở theo 5 chủ đề ngữ nghĩa (AGI F08) (Thuộc `F06.3`)
- **1. Điều kiện tiền đề (Preconditions / Given):**
  - Trình duyệt đang mở nhiều tab thuộc các tên miền Canva, Word Online, Google Search và YouTube.
- **2. Hành động / Tác nhân kích thích (Action / Stimulus / When):**
  - Gọi runTabGroupSkill({ tabsList }) để phân loại và gom nhóm.
- **3. Kết quả mong muốn (Expected Behavior / Then):**
  - `{"ok":true,"totalTabs":4,"groupCount_gte":3,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
- **4. Đặc tả chuẩn EARS (Martin Fowler SDD):**
  - > WHILE (Trình duyệt đang mở nhiều tab thuộc các tên miền Canva, Word Online, Google Search và YouTube.), WHEN (Gọi runTabGroupSkill({ tabsList }) để phân loại và gom nhóm.), THE M06 SHALL đảm bảo (`{"ok":true,"totalTabs":4,"groupCount_gte":3,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`).
- **5. Kịch bản BDD Gherkin (`.feature`):**
```gherkin
  Scenario: [NODE-M06-03] Gom nhóm thông minh các tab đang mở theo 5 chủ đề ngữ nghĩa (AGI F08)
    Given Trình duyệt đang mở nhiều tab thuộc các tên miền Canva, Word Online, Google Search và YouTube.
    When Gọi runTabGroupSkill({ tabsList }) để phân loại và gom nhóm.
    Then kết quả phải thỏa mãn `{"ok":true,"totalTabs":4,"groupCount_gte":3,"verification_command":"node --test test/unit/phase-o-ai-chat-studio.test.mjs"}`
    And trình kiểm chứng Karpathy `node --test test/unit/phase-o-ai-chat-studio.test.mjs` thực thi thành công với mã thoát 0
```
- **6. Lệnh Kiểm Chứng Tự Động (Karpathy Programmatic Verifier):**
  - `node --test test/unit/phase-o-ai-chat-studio.test.mjs`

