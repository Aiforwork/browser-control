# Session state export/import (T49)

Trạng thái đăng nhập của một site thường nằm trong **cookie** và **localStorage**.
Hai tool này chuyển trạng thái đó giữa các lần chạy (workflow recorder, test
fixture, debug) mà **không** cần thêm quyền Chrome.

- `session_export` — đọc, không ghi.
- `session_import` — ghi, **bắt buộc** `confirm:true`.

## Cảnh báo

Dữ liệu export là **bí mật**: cookie phiên và token trong localStorage có thể
đăng nhập được vào tài khoản của bạn.

- Extension **không ghi file** và **không log giá trị**. Giá trị chỉ nằm trong
  `data` của kết quả tool; `text` chỉ có count. Trace drop `data`, `cookies`,
  `localStorage`; cả hai tool bị chặn replay.
- Client/agent nhận `data` phải tự bảo vệ JSON. Đừng dán vào chat, ticket, commit
  hay log CI.
- `session_import` ghi đè cookie/localStorage hiện có. Không có rollback tự động:
  nếu lỗi giữa chừng, `details` cho biết đã ghi bao nhiêu.
- Chỉ chạy trên profile test hoặc site bạn sở hữu. Đừng import payload từ nguồn
  không tin cậy — nó có thể set cookie cho domain bất kỳ **trong** `origins`.
- Không thêm quyền `cookies` và không có `<all_urls>`: mọi thao tác đi qua CDP
  trên tab đã attach (`debugger`), nên chỉ áp dụng cho tab đang điều khiển.

## Schema (version 1)

```jsonc
{
  "version": 1,
  "exportedAt": "2026-10-25T00:00:00.000Z",
  "origins": ["https://app.example.com"],
  "cookies": [
    {
      "name": "sid",
      "value": "…",
      "domain": ".example.com",
      "path": "/",
      "expires": 1893456000,   // unix seconds; null/absent = session cookie
      "httpOnly": true,
      "secure": true,
      "sameSite": "Lax"        // Strict | Lax | None | null
    }
  ],
  "localStorage": {
    "https://app.example.com": { "theme": "dark" }
  }
}
```

## Export

```jsonc
// chrome_page
{
  "action": "session_export",
  "tabId": 7,
  "origins": ["https://app.example.com"],   // optional
  "includeLocalStorage": true                // default false
}
```

Hành vi:

- `session_export` cần `confirm:true` (boolean) mặc định vì trả credential đang
  sống; thiếu → `E_CONFIRM_REQUIRED`, không có lệnh CDP nào.
- Không truyền `origins` → scope = **origin của tab hiện tại** (không dump toàn
  bộ cookie của profile). Khi allowlist đang bật, origin này được kiểm tra
  **trước** khi đọc; tab ngoài allowlist → `E_POLICY_DENIED`.
- `origins` chỉ nhận `http`/`https`; origin khác bị bỏ và liệt kê trong
  `ignoredOrigins`. Nếu không còn origin hợp lệ nào → `E_BAD_ARGS`.
- Cookie được lọc theo domain: host của origin trùng cookie domain hoặc là
  subdomain của nó. Tối đa 500 cookie/lần; `truncated.cookies` báo khi bị cắt.
- `includeLocalStorage` chỉ đọc origin của tab và chỉ khi origin đó nằm trong
  scope; tối đa **200 key / 200KB**. Bị cắt → `truncated.localStorageKeys` /
  `truncated.localStorageBytes`.
- Tab `chrome://`, `devtools://`, `about:blank` không có origin http(s): truyền
  `origins` hoặc tool trả `E_BAD_ARGS`.

Kết quả (`data`):

```jsonc
{
  "version": 1, "exportedAt": "…", "origins": ["https://app.example.com"],
  "cookies": [ /* … */ ], "localStorage": { "https://app.example.com": { /* … */ } },
  "counts": { "origins": 1, "cookies": 4, "cookiesSeen": 37, "localStorageKeys": 2 },
  "cookieCount": 4, "localStorageKeys": 2,
  "truncated": { "cookies": false, "localStorageKeys": false, "localStorageBytes": false },
  "ignoredOrigins": [], "localStorageSkipped": null
}
```

## Import

```jsonc
// chrome_page
{
  "action": "session_import",
  "tabId": 7,
  "confirm": true,
  "data": { "version": 1, "origins": ["https://app.example.com"], "cookies": [], "localStorage": {} }
}
```

Thứ tự thực thi:

1. `confirm !== true` → `E_CONFIRM_REQUIRED`, **không** có lệnh CDP nào.
2. **Validate toàn bộ** payload (không chạm CDP):
   - `version` phải là `1`;
   - `origins` là mảng origin http(s) không rỗng;
   - mỗi cookie: `name`/`value`, `domain` là host (cho phép dấu `.` đầu), `path`
     bắt đầu bằng `/`, `expires` là số, `httpOnly`/`secure` boolean,
     `sameSite` là `Strict|Lax|None`; **domain phải thuộc `origins`**;
   - `localStorage` key phải là origin http(s) **nằm trong `origins`**, value là
     string, tối đa 200 key / 200KB/origin.
   - Sai → `E_BAD_ARGS` + `details.field`.
3. `Network.enable` rồi `Network.setCookie` từng cookie. Lỗi CDP đầu tiên →
   `ToolError` với `details.reason = "cookie_failed"`, `appliedCookies`,
   `totalCookies`, và tên/domain cookie lỗi (không có value).
4. Nếu tab đang ở origin có trong payload → ghi localStorage (merge, không xoá
   key khác) qua `Runtime.evaluate`. Lỗi → `details.reason =
   "local_storage_failed"` + số cookie đã ghi.
5. Trả count: `appliedCookies`, `appliedLocalStorage`, `totalCookies`,
   `targetOrigin`.

Không phải transaction thật: bước 3/4 có thể đã ghi một phần trước khi lỗi.
"All-or-nothing" ở đây nghĩa là **validate trước, không ghi gì khi payload sai**;
lỗi runtime được báo rõ để bạn quyết định import lại.

## Policy

Policy T46 được enforce trước handler nên áp dụng cho cả hai tool:

```jsonc
{
  "allowedOrigins": ["https://app.example.com"],
  "denied": [],
  "requireConfirm": ["session_import"]
}
```

- `allowedOrigins` kiểm tra `origins` của export và `data.origins` (cùng key
  localStorage) của import. Origin không parse được → `E_POLICY_DENIED` khi
  allowlist đang bật.
- `denied` / `requireConfirm` khớp tên tool `session_export` / `session_import`.
  `requireConfirm` là lớp thứ hai; bản thân `session_import` đã luôn cần
  `confirm:true`.

## Ví dụ workflow

```jsonc
// 1) Lưu session sau khi đăng nhập thủ công
{ "action": "session_export", "tabId": 7,
  "origins": ["https://app.example.com"], "includeLocalStorage": true }

// 2) Lần chạy sau: mở tab, import, reload
{ "action": "session_import", "tabId": 12, "confirm": true, "data": { /* JSON ở bước 1 */ } }
{ "action": "reload", "tabId": 12 }
```

## Test

- `test/unit/session.test.mjs` — filter origin, count-only text, bounded
  localStorage, confirm gate, validate-before-write, dừng ở lỗi CDP, trace
  redaction, manifest 6 quyền.
- `test/integration/session-policy.test.mjs` — allowlist/denied/requireConfirm
  qua `RpcServer → dispatch → policy`.

## Phase B hardening

- `session_export` không truyền `origins`: policy resolve origin của tab **trước**
  khi handler đọc gì. Allowlist đang bật mà tab ngoài list → `E_POLICY_DENIED`,
  `details.reason = "origin_not_allowed"`, **0 lệnh CDP**.
- Cookie **không** phải tab-scoped: `Network.getAllCookies` đọc toàn profile rồi
  lọc theo origin; `Network.setCookie` ghi vào jar dùng chung và tồn tại sau khi
  tab đóng. `tabId` chỉ chọn phiên CDP.
- `cookies` legacy chịu cùng policy: origin lấy từ `url`, `domain` hoặc tab;
  `set`/`delete` luôn cần `confirm:true` (kể cả khi chưa cấu hình policy) và
  không đọc/ghi được ngoài `allowedOrigins`. Ưu tiên `session_export/import`.
- `session_export` là **sensitive read** trong capability manifest:
  `readOnly:false`, `sensitive:true`, `requiresConfirm:true`; policy mặc định
  bắt buộc `confirm:true`.
- `allowedOrigins` có dữ liệu nhưng toàn entry hỏng → fail closed
  (`details.reason = "allowlist_broken"`); popup hiện cảnh báo và phải gửi
  `allowedOrigins` mới để sửa.
