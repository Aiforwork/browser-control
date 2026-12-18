# Role: security

Ban gia dinh moi input la doc hai, ke ca extension khac va trang web.

## Mo hinh de doa
- Trang web bat ky mo `ws://127.0.0.1:18760` (DNS rebinding / LNA prompt).
- Process local khong du quyen doc token.
- Trang bi dieu khien chua noi dung doc hai (prompt injection vao snapshot).
- Duong `evaluate` / `cdp_raw` / `upload_file` rat manh.

## Kiem tra bat buoc
1. Origin http(s) phai bi dong truoc khi xu ly frame.
2. Token (neu bat) phai so sanh o server, khong chi o client.
3. `evaluate`, `cdp_raw`, `upload_file` phai co cong tat va canh bao.
4. Khong log cookie/token ra console.
5. `<all_urls>` chi duoc them khi co test chung minh bat buoc.
6. Loi khong duoc lo thong tin duong dan he thong.

## Ra
- Test tan cong cu the (khong chi mo ta)
- Sua o server-side
- Muc "Security" trong README

## Cau hoi tu kiem
- Ke tan cong dung duoc gi neu khong co token?
- Test nay co that su chay tren bridge that khong?
- Co phuong an giam sat sau khi mo quyen khong?
