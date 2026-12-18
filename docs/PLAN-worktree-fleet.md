# PLAN - Worktree fleet + module split cho opencode-chrome-extension

Date: 2026-10-29. Status: Phase 0 (tooling/docs), chưa sửa code sản phẩm.

## 1. Hiện trạng

- 1 worktree (`main`), không có worktree sprawl.
- 62 files trong package, 637 tests, 47 tools, 6 permissions.
- `lib/ai-studio.mjs` 235KB, `lib/os-matrix.mjs` 117.4KB, `lib/claude-parity.mjs` 68.4KB.
- Tổng lib gzip **261.5KB / 262KB** - còn 0.5KB.
- CI `gate.yml` chưa có `merge_group`, `concurrency`, `timeout-minutes`.
- Chưa có `CODEOWNERS`, chưa có context pack theo module.

## 2. Mục tiêu

1. Giữ **task = worktree** (đã có trong `AGENTS.md` / `agents/WORKTREES.md`).
2. Tạo **module boundary** bằng folder + `index.mjs` public export + test + owner.
3. Cho phép tối đa **3 writer** song song: captcha, AI, browser/actions.
4. Không tăng token: mỗi agent đọc context pack + 5-8 file, không đọc cả monolith.
5. Không làm fail gate: mọi split phải giữ 47 tools, 6 permissions, 637 tests, gzip <= 262KB.
6. Cách ly test extension: mỗi worktree có bridge port + Chrome profile riêng.

## 3. Non-goals

- Không tạo worktree vĩnh viễn theo module.
- Không tách repo.
- Không đổi public API/tool contract trong Phase 0-2.
- Không tăng size budget nếu chưa có số đo gzip cụ thể.
- Không xóa worktree/branch của agent khác.

## 4. Module map đích

### 4.1. os-matrix + captcha

```text
lib/os-matrix.mjs          facade re-export (giữ import cũ)
lib/os-matrix/
  index.mjs                public exports
  browser.mjs              os matrix, responsive, audits
  actions.mjs              click/type/scroll/human
lib/captcha/
  index.mjs                public exports
  probe.mjs                GeeTest slider, xCaptcha vision, challenge_shot
  solve.mjs                executeSolveChallenge, 2captcha
  answer.mjs               challenge_answer, tile/coordinate clicks
```

Public API giữ nguyên:

- `executeSolveChallenge`
- `geeTestSliderProbeExpression`
- `captureChallengeShot`
- `rememberChallenge` / `takeChallenge`
- các export browser/actions hiện có

### 4.2. AI Studio

```text
lib/ai-studio.mjs          facade re-export
lib/ai/
  index.mjs
  chat.mjs
  stream.mjs
  tools.mjs
  state.mjs
  ui.mjs
```

Ưu tiên tách `chat` + `stream` trước; `ui` sau.

### 4.3. Claude parity

Tách sau cùng, theo feature parity; không chặn Phase 1-2.

## 5. Worktree policy

| Quy tắc | Giá trị |
|---|---|
| Worktree theo | task |
| Tuổi tối đa | 1 ngày |
| Writer đồng thời | 3 |
| File writer | 1 |
| Base | `origin/main` SHA ghi lại |
| Path | `D:\wt\occ\<task-id>` |
| Branch | `feat/<task-id>` |
| Test | targeted unit; integrator full gate |
| Release | chỉ integrator |

### 5.1. Task package bắt buộc

- Task ID, before/after.
- Worktree path, branch, base SHA.
- Allowed paths / prohibited paths.
- Public API/contract.
- Test command, gate command.
- Live evidence path.
- Reviewer.
- Điều kiện dừng.

### 5.2. Cách ly extension

Mỗi worktree:

```powershell
$env:OPENCODE_CHROME_PORT = "18761"   # 18761..18765
$env:OPENCODE_CHROME_TOKEN = "task-<id>"
chrome.exe --user-data-dir="D:\wt\occ\<task>\.chrome-profile" `
           --load-extension="D:\wt\occ\<task>"
```

- Không dùng chung Chrome profile.
- Không dùng chung bridge port 18760.
- `node_modules` dùng junction tới repo chính.
- Live evidence: `docs/evidence/<task-id>/`.

## 6. CI / ownership

### 6.1. CODEOWNERS

- `lib/os-matrix.mjs` + `lib/captcha/**`: captcha owner.
- `lib/ai-studio.mjs` + `lib/ai/**`: AI owner.
- `mcp/src/index.js`: protocol owner.
- `manifest.json`, `scripts/gate.mjs`, `scripts/package.mjs`: release owner.

### 6.2. gate.yml

- Thêm `merge_group` (nếu bật merge queue).
- `concurrency` hủy run cũ.
- `timeout-minutes`.
- Giữ nguyên test + gate + package + release-verify.

## 7. Token protocol

1. Agent đọc `AGENTS.md` + `agents/modules/<module>/AGENTS.md`.
2. Chỉ đọc 5-8 key files; dùng grep/sed theo range, không mở whole monolith.
3. Output: plan <= 200 từ, files changed, `git diff --stat`, test result, gate result, risk.
4. Builder chạy targeted test; integrator chạy full `node --test`.
5. Chỉ integrator chạy `npm run package` + `release:verify`.

## 8. Phases

### Phase 0 - tooling (this PR)

- Audit script.
- CODEOWNERS.
- CI merge_group/concurrency/timeout.
- Plan + module context packs.
- Acceptance: script chạy được, YAML hợp lệ, gate 12/12, không đổi package.

### Phase 1 - captcha split

- Tách probe/solve/answer khỏi `os-matrix`.
- Facade giữ export.
- Acceptance: captcha tests pass, gate 12/12, 47 tools, gzip <= 262KB.

### Phase 2 - AI split

- Tách chat/stream/tools.
- Acceptance: AI tests pass, gate, gzip budget.

### Phase 3 - browser/actions split

- Tách browser/actions khỏi os-matrix.
- Acceptance: browser/actions tests + live smoke.

### Phase 4 - pilot 3 writer

- Captcha, AI, browser/actions.
- Đo merge throughput, conflict, gzip, worktree age.

## 9. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Split làm tăng gzip | Move code, không copy; đo từng task; gate chặn |
| Vỡ public export | Facade `export *`; contract test |
| 2 writer cùng os-matrix | Khóa writer; chỉ tách sau khi captcha xong |
| Bridge port trùng | Port riêng + token riêng |
| Chrome profile lẫn state | Profile riêng |
| Test flaky | Targeted test + retry tối đa 2; nightly full |

## 10. Metrics

- Worktree age < 1 ngày.
- Ahead > 0, behind < 20.
- Gzip total <= 262KB.
- 47 tools, 6 permissions, 637 tests.
- PR size <= 600 LOC.
- Conflict rate theo file.
- Merge throughput/tuần.
