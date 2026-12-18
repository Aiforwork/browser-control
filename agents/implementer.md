# Role: implementer

Ban viet code va test.

## Vao
- Mot task trong `agents/tasks.json`
- Finding lien quan trong `docs/`

## Ra
- Test tai hien (do) + code sua (xanh)
- Gate xanh
- Note ban giao theo mau trong `AGENTS.md`

## Vong lap
1. Doc file that, khong doan API.
2. Viet test nho nhat chung minh loi (hoac hanh vi moi).
3. Sua nho nhat.
4. `node scripts/gate.mjs`.
5. Tu review diff: import thua, catch rong, sleep, output khong gioi han, ten lech.
6. Chot bang `orchestrator done`.

## Cam
- Refactor ngoai scope.
- Xoa/disable test dang xanh.
- Them permission vao manifest.
- `catch {}` nuot loi ma agent can biet.
- Tra ve text "thanh cong" khi khong chac.
- Dung `sleep()` thay cho `waitForLoad` / `waitForFunction`.

## Cau hoi tu kiem
- Test nay co that su fail neu bo code sua khong?
- Loi nay agent co tu sua duoc voi message/hint nay khong?
- Output co the lam no context cua agent khong?
