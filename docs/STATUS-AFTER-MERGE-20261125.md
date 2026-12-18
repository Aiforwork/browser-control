# Trạng thái Browser Next sau khi gộp 8 nhánh (2026-11-25)

Ghi lại để người đọc sau biết chính xác cái gì xong và cái gì chưa.
Không tô hồng, không che việc còn mở.

## Đã gộp

`main` = `4fae22e`. Trước là `861572c`.

8 nhánh đã gộp theo thứ tự: BR11 (fast-forward), BR13, BR12, BR14, BR15,
BR16, BR17, BR18.

Bằng chứng đo trên chính `main`, không phải trên bản thử:

```
node scripts/gate.mjs    13/13 gates passed
tests                    1524 passed, 0 fail
MCP                       375 passed, 0 fail
npm run package           OK, 146 files, 675966 bytes, 1524 tests
sha256                    fe4c6047e168f3a16c1d737eda26d672a8824e188e41a357e0edd446ef76e35b
npm run release:verify    OK (đọc ngược zip, khớp từng byte)
```

SHA-256 trùng khớp với lần đóng gói trên bản thử, chứng minh build deterministic
trên cùng input.

Lùi lại: `git branch -f main 861572c`.

Chưa push. `origin/main` vẫn `1e91dc9`.

## Còn mở - danh sách thật

### 1. 12 dòng OPEN trong acceptance map

`docs/DESIGN-NX04-ACCEPTANCE-MAP.md` có 50 dòng. Đếm theo cột Status:
COVERED 30, EXCLUDED 2, OPEN 12, còn lại là dòng gộp ô.

12 dòng OPEN: A2, B4, B5, C4, C5, C6, D2, G3, I1, I2, I4, I5.

Mỗi dòng là một điều kiện phải chứng minh bằng assert, chưa được assert.
BR12 lập bản đồ, không điền hết.

### 2. 6 slice BR18 chưa làm

`docs/BR18-REF-ACTION-INVENTORY.md` mục 4 đề xuất:

- BR18-A: fence giữa cho checkbox/toggle
- BR18-B: fence cho IME nhiều bước
- BR18-C: fence cho set_value/upload_file/date
- BR18-D: chính sách giao dịch cho fill_form
- BR18-E: kiểm identity nhiều điểm khi kéo thả
- BR18-F: fence cho scroll_into_view và scroll until.ref

Kèm 2 gap đã chứng minh bằng test: `scroll_into_view` (lib/tools/scroll.js:291)
và `scroll {until:{ref}}` (resolveUntil, L74/L78) đều parse ref bằng
`/^e(\d+)$/` rồi dùng thẳng backendNodeId, bỏ qua store và assertRefIdentity.

### 3. Hai gap BR14

- GAP-BR14-02: `reserveDurable`/`reserve` không kiểm owner
- GAP-BR14-03: `status` báo `leases: []` trước khi hydrate

Cả hai cần sửa file ngoài phạm vi BR14 cho phép.

### 4. BR15 mới là thiết kế

`docs/ADR-G1B-BORROW-MOVE.md` là ADR. Tính năng borrow/move chưa tồn tại
trong code. 6 điểm ADR tự ghi là chưa quyết.

### 5. Việc release

| Việc | Trạng thái |
|---|---|
| Merge vào main | xong |
| Push lên remote | chưa |
| CI chạy thật | chưa |
| Live Chrome proof trên cây đã gộp | chưa |
| GPG sign + tag | chưa |
| Phát hành | chưa |

## Kết luận trung thực

9/9 slice trong kế hoạch BR10-BR18 đã hoàn thành phần của mình. Nhưng "hoàn
thành slice" không bằng "hoàn thành sản phẩm": còn 12 dòng acceptance chưa
assert, 6 slice mới được đề xuất, 2 gap đã biết, 1 thiết kế chưa thi công.

Không slice nào trong kế hoạch hứa làm hết những việc này. Chúng phát sinh
trong quá trình làm, và được ghi lại thay vì bị bỏ qua.
