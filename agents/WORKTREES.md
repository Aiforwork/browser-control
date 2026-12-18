# Worktrees Phase B — v2.14

Repo: `opencode-chrome-extension` (private). `main` is the integration branch.
Mỗi subagent làm **một feature** trên **một worktree riêng**, rồi mở PR về `main`.
Không commit trực tiếp lên `main`.

## 1. Bảng worktree

| Task | Branch | Worktree | Feature | Agent phụ trách |
|---|---|---|---|---|
| T46 | `feat/t46-origin-policy` | `D:\Tools\opencode-chrome-extension-worktrees\t46-origin-policy` | Origin/action policy + confirm | `@extension-security-auditor` |
| T47 | `feat/t47-sensitive-redaction` | `D:\Tools\opencode-chrome-extension-worktrees\t47-sensitive-redaction` | Mask password/CC trong screenshot | `@verification-engineer` |
| T48 | `feat/t48-workflow-recorder` | `D:\Tools\opencode-chrome-extension-worktrees\t48-workflow-recorder` | Trace → scenario JSON | `@trace-replay-engineer` |
| T49 | `feat/t49-session-state` | `D:\Tools\opencode-chrome-extension-worktrees\t49-session-state` | Export/import session có confirm | `@cdp-engineer` |
| T50 | `feat/t50-popup-control-center` | `D:\Tools\opencode-chrome-extension-worktrees\t50-popup-control-center` | Popup: policy/lease/trace/baseline | `@agent-ux-engineer` |

## 2. Quy ước commit

Mỗi feature tối thiểu 3 commit, không gộp code + test + docs vào một commit:

```text
feat(policy): add origin/action policy loader
test(policy): cover deny, confirm and cdp_raw bypass
docs(policy): document E_POLICY_DENIED and popup flow
```

Quy tắc:

- Conventional Commits: `feat|fix|test|docs|refactor|perf|ci|chore`.
- Mỗi commit phải nói **vì sao**, không chỉ “update code”.
- Commit test riêng khi test không phụ thuộc code mới? Nếu test đỏ trước code,
  commit code + test cùng commit để CI xanh; commit docs riêng.
- Không commit `dist/`, log, `node_modules`, `.gate.json`.
- Trước khi push: `git fetch origin && git rebase origin/main`.
- Push branch, mở PR draft; không tự merge nếu chưa có gate + live evidence.
- PR body: task ID, acceptance, test command, live evidence, risk.

## 3. Lệnh chuẩn

```powershell
# Tạo worktree (đã chạy một lần bởi orchestrator)
git worktree add -b feat/t46-origin-policy `
  D:\Tools\opencode-chrome-extension-worktrees\t46-origin-policy main

# Trong worktree
cd D:\Tools\opencode-chrome-extension-worktrees\t46-origin-policy
npm run setup:hooks       # bat pre-push chan main (dung chung moi worktree)
npm --prefix mcp ci        # lần đầu
node --test "test/**/*.test.mjs"
node scripts/gate.mjs
node test/live/features.mjs
git status
git add <files>
git commit -m "feat(policy): ..." -m "Why: ..."
git push -u origin feat/t46-origin-policy
```

## 4. Ranh giới file

- T46: `lib/policy.js`, `lib/tools.js`, `lib/dispatch.js`, popup, tests.
- T47: `lib/mask.js`, `lib/tools-visual.js`, `lib/tools.js` screenshot, tests.
- T48: `lib/trace.js`, `lib/tools-trace.js`, `bench/scenario-runner.mjs`, tests.
- T49: `lib/session.js`, `lib/tools.js`, tests; không log cookie/token.
- T50: `popup.*`, `lib/policy.js`, `lib/leases.js`, `lib/trace.js`, tests.

Nếu cần sửa file ngoài ranh giới, ghi lý do trong PR và báo orchestrator để tránh
conflict với worktree khác.

## 5. Definition of Done

Mỗi PR phải có:

- [ ] Unit + integration test mới, tổng test không giảm.
- [ ] `node scripts/gate.mjs` 12/12 (hoặc gate mới).
- [ ] Live evidence trên Chrome thật (nếu feature chạm browser).
- [ ] Docs/README/skill cập nhật.
- [ ] Không lộ secret; destructive action phải confirm.
- [ ] `git log --oneline` sạch, commit message rõ ràng.

## 6. Trạng thái

- `main`: v2.15.0, 47 tool, 427 test, gate 12/12, gzip 118.4/128KB.
- Phase C: T51, T52, T55, T56, T57 merged; T53/T54/T59/T62/T63 remain.
- Worktrees Phase B/C: đã merge và dọn; tạo worktree mới cho từng task.
