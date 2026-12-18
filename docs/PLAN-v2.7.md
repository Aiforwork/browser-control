# Plan v2.7 — Self-heal theo role/name

Cập nhật: 2026-10-25. Trạng thái: **đã triển khai, chờ live verify**.
Liên quan: T32.

## 1. Vấn đề

Ref `e<backendNodeId>` ổn định khi node còn sống, nhưng sau re-render có thể
stale. Retry theo selector không dùng được nếu agent chỉ có ref cũ. Nếu tự map
ref sang index hoặc đoán element gần nhất, agent có thể click nhầm.

## 2. Nguyên tắc

- Không bao giờ map ref cũ sang index.
- Chỉ heal khi caller khai báo **role + name** (opt-in).
- Chỉ thao tác khi tìm được **duy nhất** một element khớp.
- 0 match → `E_REF_NOT_FOUND`; >1 match → `E_AMBIGUOUS`; cả hai đều dừng.
- Chỉ chạy khi `confirmRetry:true` và lỗi xảy ra trước dispatch.

## 3. Thiết kế

### API

```jsonc
chrome_act {
  "action": "click",
  "ref": "e123",
  "confirmRetry": true,
  "healRole": "button",
  "healName": "Save"
}
```

`type` hỗ trợ cùng cơ chế.

### Luồng

1. `clickOnce` resolve ref; nếu lỗi `E_REF_NOT_FOUND`/`E_STALE_REF`/
   `E_NEED_SNAPSHOT` và `confirmRetry` + `healRole|healName`:
2. `healTarget` chạy `find` trên client probe (`__retry_probe`) với role/name
   exact, `frames:false`.
3. Nếu đúng 1 match: lấy `backendNodeId`, set `__healBackendNodeId`, invalidate
   probe store, retry.
4. Nếu 0/nhiều match: throw fatal `ToolError`; `withRetry` dừng, không dispatch.
5. `resolveAnyTarget` nhận `__healBackendNodeId` và trả synthetic entry; click
   dùng backendNodeId trực tiếp, không cần agent snapshot.

## 4. Acceptance

- [x] stale ref + role/name unique → click/type thành công.
- [x] nhiều match → `E_AMBIGUOUS`, không click.
- [x] thiếu confirmRetry → không heal.
- [x] probe snapshot không thay snapshot của agent.
- [x] test click + type.

## 5. Kết quả

- 4 test mới trong `test/unit/tools.test.mjs`.
- **193 test**, gate 12/12.
- Live v2.7: self-heal stale ref `e999999` → button "OK" unique, click thành công.
- Package: `dist/opencode-browser-control-v2.7.0.zip`.
