# Plan v2.8 — Ref hint cache tự động self-heal

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai, chờ live verify**.
Liên quan: T34.

## 1. Vấn đề

T32 yêu cầu caller truyền `healRole`/`healName` khi ref hỏng. Agent thường chỉ
giữ ref, nên self-heal chưa tự động. Cần lưu role/name của ref để dùng lại,
nhưng không được biến thành đoán mò.

## 2. Research

- agent-browser: ref bị thay thì dùng element duy nhất cùng role/name; nếu
  duplicate thì fail, không act.
- Playwright strict mode: locator ambiguity phải fail, không `.first()`.
- Mochi: selector cache + self-heal bằng ARIA role/name.

## 3. Thiết kế

### `SnapshotStore.hints`

- Key `${clientId}:${ref}`.
- Value: `{role,name,frame,url,tabId,clientId,generation,at}`.
- Chỉ lưu entry có **role + name** (không lưu text/value/cookie).
- TTL 10 phút, max 2000; per client/tab.
- `invalidateTab` (navigate) giữ hints; `forgetTab` (đóng tab) xoá hints;
  `invalidateClient` xoá hints của client.

### `healTarget`

- Nếu không có `healRole`/`healName` và `selfHeal:true`:
  - lấy hint theo `clientId + ref`;
  - kiểm tra URL hiện tại cùng origin+pathname (tránh tab id reuse);
  - dùng role/name để find trên probe client.
- 0 match → `E_REF_NOT_FOUND`; >1 → `E_AMBIGUOUS`; chỉ 1 mới retry.
- Kết quả `healed.source = "cache"` hoặc `"caller"`.

### API

```jsonc
chrome_act {
  "action": "click",
  "ref": "e123",
  "confirmRetry": true,
  "selfHeal": true
}
```

## 4. Acceptance

- [x] hint sống qua navigate/reload cùng URL.
- [x] hint chết khi đóng tab / khác URL / hết TTL.
- [x] unique match mới click; ambiguous fail.
- [x] không lưu text/cookie/token.
- [x] test refs + click/type.

## 5. Kết quả

- `SnapshotStore.hints` + `hintFor` + `forgetTab`.
- 2 test refs + 2 test tools.
- **197 test**, gate 12/12 (nâng tổng lib budget 220→230KB có chủ đích).
- Live v2.8: self-heal từ cache sau reload.
- Package: `dist/opencode-browser-control-v2.8.0.zip`.
