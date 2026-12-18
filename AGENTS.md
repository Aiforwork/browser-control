# AGENTS.md — giao thuc van hanh da agent

> Current product status, source and test evidence: `docs/PROJECT-STATUS.md`; active Browser Next plan: `docs/PLAN-BROWSER-NEXT.md`. The older `PLAN-v2.15.md` and `PLAN.md` remain historical protocol context; all operational safety rules below still apply.

> Phase C plan, agent roster, task backlog and loop protocol: `docs/PLAN-v2.15.md`. Read it before starting a task.

Repo nay duoc cai tien boi mot **vong lap da agent co kiem chung**, khong phai
boi cac thay doi cam tinh. Moi agent (du la nguoi hay LLM) phai doc file nay
truoc khi sua bat cu thu gi.

## 0. Worktree protocol (Phase C)

- `main` là nhánh tích hợp; **không** code feature trực tiếp trên `main`.
- Mỗi task = một branch + một worktree riêng, xem `agents/WORKTREES.md`.
- Subagent làm feature phải đọc file đó, commit theo Conventional Commits, push
  branch và mở PR; không force-push `main`.
- Trước khi push: rebase `origin/main`, chạy test + gate, ghi live evidence.
- Repo private: `https://github.com/tan21072005/opencode-chrome-extension`.
- Chạy `npm run setup:hooks` một lần: pre-push chặn push trực tiếp `main`
  (bypass có chủ đích: `ALLOW_MAIN_PUSH=1 git push origin main`).

## 1. Muc tieu san pham

Cho mot IDE/agent dieu khien **trinh duyet that** cua nguoi dung qua Chrome
DevTools Protocol, voi do tin cay du cao de agent tu chay vong lap
`snapshot -> hanh dong -> kiem tra` ma khong lam sai trang.

Uu tien, theo thu tu:

1. **Khong lam sai** (click nham, bao thanh cong gia, mat du lieu).
2. **Agent tu sua duoc** (loi co ma, co hint, co trang thai de doc).
3. **It token** (snapshot ngan, co diff, phan trang).
4. **Nhieu IDE + nhieu browser khong xung dot**.
5. **It quyen** (chi `debugger`, `tabs`, `storage`, `alarms`, `downloads`,
   `contentSettings`).

## 2. Ban do kien truc

```
IDE A ─┐
IDE B ─┼─ stdio MCP ─> opencode-chrome-mcp/src/index.js
IDE C ─┘                     │  bridge.js (server/client, lock theo port)
                             │  ws://127.0.0.1:18760
                             ▼
                    extension background.js
                    ├─ lib/dispatch.js   tool.call -> TOOLS
                    ├─ lib/refs.js       snapshot store THEO TUNG clientId
                    ├─ lib/snapshot.js   AX tree -> van ban (ref on dinh)
                    ├─ lib/cdp.js        chrome.debugger, dialog, epoch
                    ├─ lib/dom.js        thao tac node (khong toa do)
                    ├─ lib/wait.js       readyState / dieu kien (khong sleep)
                    └─ lib/errors.js     E_* + hint
                             │ chrome.debugger (CDP 1.3)
                             ▼
                        Tab cua nguoi dung
```

## 3. Vai tro

| Vai tro | Duoc lam | Khong duoc lam |
|---|---|---|
| `orchestrator` | Chon task, giu scope, chot gate, cap nhat state | Tu y doi acceptance, sua code |
| `researcher` | Tim nguon, viet `docs/RESEARCH.md` | Sua code |
| `architect` | ADR, thiet ke API/du lieu, chia task | Code khi chua co acceptance |
| `implementer` | Test + code trong file cua task | Refactor ngoai scope, xoa test xanh |
| `qa` | Tai hien loi, do truoc/sau, viet `test/` | Sua code san pham |
| `security` | Threat model, test tan cong, sua loi bao mat | An UI thay cho chan server-side |
| `reviewer` | Doc diff, chi ra loi cu the, kiem tra docs | Khen chung chung |

Prompt cho tung vai tro nam trong `agents/*.md`. Prompt sinh tu dong cho task
nam trong `agents/tasks.json` (xem muc 5).

### Phase C roster (70 agents)

- **Coordination:** `meta-orchestrator` (primary), `loop-supervisor`.
- **Discovery:** `research-scout`, `product-strategist`.
- **Quality:** `test-architect`, `failure-analyst`, `protocol-guardian`.
- **Feature owners:** `webmcp-engineer`, `workflow-engineer`, `forms-engineer`,
  `visual-state-engineer`, `network-engineer`, `accessibility-engineer`,
  `release-verifier`.
- The original 23 specialists (`cdp-engineer`, `live-qa-verifier`, `security`,
  `reality-checker`, ...) remain available. The registry is the source of truth:
  `agents/registry.json`; generated files live in `.opencode/agents/`.

## 4. Dinh nghia "xong" (definition of done)

Mot task chi duoc danh dau `done` khi **tat ca** gate sau xanh:

1. `manifest` — MV3 hop le, quyen toi thieu, icon/popup ton tai.
2. `files` — du module, khong file mo coi.
3. `parse` — moi file JS parse duoc.
4. `mv3-constraints` — khong dynamic `import()`, khong top-level await, khong `eval`.
5. `contract` — `lib/tools.js` ↔ `lib/protocol.js` ↔ MCP `src/index.js` khop 100%.
6. `docs` — so tool trong README, GUIDE-VI, GUIDE-EN va AGENTS.md dung thuc te.
7. `agents` — 70 OpenCode subagents + registry sync.
8. `skill` — the agent skill pack exists and matches the tools.
9. `size-budget` - no lib file over 64KB raw; total gzip under 128KB (T60).
10. `secrets` — no credential in shipped code.
11. `tests` — unit + integration pass.
12. `bridge-security` — Origin/token rejected by the real bridge.

Lenh:

```bash
node scripts/gate.mjs          # tat ca
node scripts/gate.mjs --json   # may doc
node --test "test/**/*.test.mjs"
```

## 5. Vong lap bat buoc

```bash
node scripts/orchestrator.mjs status      # nhin hang doi
node scripts/orchestrator.mjs next        # sinh prompt cho task tiep theo
node scripts/orchestrator.mjs loop --max 3 # ghi prompt ra agents/.queue/
```

Voi moi task:

1. **Doc** `AGENTS.md`, `docs/PLAN-v2.15.md`, `docs/PLAN.md`, finding lien quan trong `docs/AUDIT*.md`.
2. **Tai hien / viet test truoc.** Test phai fail vi ly do nghiep vu.
3. **Sua nho nhat** cho test xanh. Khong doi API ngoai scope.
4. **Tu phan bien**: dieu gi co the sai? test nao chung minh? revert thi mat gi?
5. **Gate**. Do -> doc loi -> sua -> lap. Khong duoc bo qua.
6. **Chot**: `node scripts/orchestrator.mjs done <id> --note "<bang chung>"`.
   Bi chan ngoai scope: `... block <id> --reason "..."`.

`done` tu chay gate. Gate do thi task thanh `blocked`, khong thanh `done`.

### 5.1 Error ledger va dimension matrix (bat buoc)

Moi loi phai duoc ghi vao **`docs/ERROR-REGISTRY.md`** (ledger dung chung cua project). Day la
protocol bat buoc, khong phai tuy chon.

1. **Truoc khi debug**, doc registry va cac error family da biet. Phan lon loi moi nam trong mot family
   da ghi, nen buoc re nhat la doc entry gan nhat va dimension matrix cua no.
2. Moi family co mot **scoped matrix chua du ca 10 dimension co dinh** (`D01`-`D10`): input shape,
   boundary/invariant, authority/isolation, identity/freshness, lifecycle/state, concurrency/race,
   time/deadline, error propagation/truthfulness, resource/output budget, evidence/test validity.
   Dimension la **co dinh**, khong phai vo han case.
3. Moi row ghi: invariant/case duoc chon **kem scope bound**, status **COVERED / EXCLUDED / OPEN**, va
   hoac evidence (test/probe/source proof + ket qua) khi COVERED, hoac ly do cu the + scope evidence khi
   EXCLUDED. **OPEN** chi duoc phep khi dang lam, va phai co owner + probe nho nhat tiep theo + impact
   ro rang len acceptance; OPEN nghia la **chua xong / chua PASS** cho scope do.
4. **Final closure**: moi row COVERED hoac EXCLUDED; khong de blank, khong "N/A" chung chung. COVERED
   **khong** co nghia da liet ke het moi kha nang thuc te - chi la du case risk-based cho scope/version
   da neu; finding moi **reopen** cac row lien quan. Khi evidence cho thay mot cluster, dao sau cac
   bien the lan can va map vao dimension, khong dung o mot test chung moi dimension. **Khong bia bug**
   de lap coverage.
5. Ba vocabulary tach biet, khong tron: **bug status** (`OPEN/CANDIDATE/VERIFIED/REJECTED/STOPPED`),
   **hypothesis status** (`confirmed/rejected/untested`), **dimension status**
   (`COVERED/EXCLUDED/OPEN`). Control case hop le **khong phai** bug.
6. **Batch** ca family fix trong file minh so huu; giu nguyen assertion; ghi ro muc chua confirmed.
7. **Test economy**: chay targeted probe/focused suite trong luc lap; chay **full required verification
   set** tai logical slice hoac integration checkpoint da dong bang - **gate VA cac suite bat buoc cua
   component**, khong phai "gate hoac suite" (khong duoc skip suite MCP bat buoc). Chi lap lai khi co
   risk/code change moi. **Khong** chay lai full suite sau tung loi rieng le. Khong bao gio waive
   gate/done check bat buoc.
8. Docs/metadata-only dung check phu hop (syntax/link/diff/encoding), **khong** chay full test.
9. Cap nhat ledger **truoc handoff** va **sau root/independent review**. Worker fix candidate **khong
   phai** verified integrated.

Trong luc lam tren branch, ledger co tham quyen la file trong planning worktree
`C:\Users\Admin\.paseo\worktrees\1oph1ija\browser-next-plan-20261106\docs\ERROR-REGISTRY.md`; worker
**bao cao** entry, ledger owner do root chi dinh **merge**. Khi da integrate thi ledger repo-relative la
canonical.

## 6. Bat bien ky thuat (khong duoc pha)

- **Ref, khong phai index.** `ref = e<backendNodeId>`. Index chi de tuong thich.
- **Snapshot store tach theo `clientId`.** Khong bao gio dung kho chung cho nhieu IDE.
- **Khong bao thanh cong gia.** Neu khong chac, nem `ToolError` co `code` + `hint`.
- **Khong `sleep()` thay cho cho trang thai.** Dung `lib/wait.js`.
- **Khong goi CDP theo toa do** khi co backendNodeId. Toa do chi de dispatch mouse
  sau khi da hit-test.
- **Dialog la trang thai modal.** Phat hien va bao `E_DIALOG_OPEN`; khong doan.
- **Service worker co the chet bat ky luc nao.** Khong giu state quan trong trong
  bien global ma khong co duong phuc hoi.
- **Bridge la ranh gioi bao mat.** Chan Origin o server; token la lop thu hai.
- **Moi output lon phai bao dung** (`truncated`, `totalChars`, `nextOffset`).

## 7. Quyen so huu file

| Khu vuc | Owner |
|---|---|
| `lib/*.js`, `background.js`, `popup.*`, `manifest.json` | implementer |
| `test/**` | qa (implementer duoc them test) |
| `docs/**` | researcher / architect / reviewer |
| `../opencode-chrome-mcp/src/**` | security / implementer **chi khi task cho phep** |
| `agents/tasks.json` | orchestrator (agent khac chi de xuat) |

## 8. Test

- Harness khong dependency: `test/harness.mjs` (chrome mock, FakeWebSocket, FakeCdp, AX fixture).
- Unit: `test/unit/*.test.mjs`.
- Integration: `test/integration/*.test.mjs` — chay qua `RpcServer -> dispatch -> TOOLS`.
- Live: `test/live/*.mjs` — chi dung tab scratch, dong tab sau khi xong, ghi
  ket qua vao `test/live-results.md`.
- Test bao mat bridge: `../opencode-chrome-mcp/test/bridge-security.test.mjs`.

## 9. Mau ban giao (handoff)

```
Task: T11
Da lam: <3 dong>
Bang chung: <test/so do/truoc-sau>
Rui ro con lai: <...>
Task tiep theo de xuat: <id | khong>
```

## 10. Subagent OpenCode (70 vai trò)

Sinh bởi `node scripts/gen-agents.mjs` vào `.opencode/agents/`:

| Agent | Dùng khi |
|---|---|
| `@orchestrator` | chọn task, giữ scope, chốt gate |
| `@extension-architect` | ADR, ref/frame/protocol |
| `@cdp-engineer` | chrome.debugger, dialog, Fetch, Input |
| `@agent-ux-engineer` | snapshot/error/token cho LLM |
| `@extension-security-auditor` | Origin/token/quyền/prompt injection |
| `@live-qa-verifier` | test browser thật, tab scratch |
| `@reality-checker` | phản biện tuyên bố, đòi bằng chứng |
| `@performance-benchmarker` | latency/token regression |
| `@release-manager` | version, zip, CI, changelog |
| `@technical-writer` | README/guide khớp code |
| `@multi-agent-architect` | handoff, quyền file, song song |
| `@prompt-engineer` | tool description, error recovery |
| `@accessibility-auditor` | audit a11y, xác minh false positive |
| `@emulation-engineer` | ma trận viewport/network/CPU/timezone |
| `@trace-replay-engineer` | trace schema, redaction, replay an toàn |
| `@visual-regression-engineer` | PNG diff, threshold, stabilization |
| `@observability-engineer` | trace/metrics, map OTel GenAI |
| `@self-healing-agent-engineer` | dùng trace/lỗi để retry có điều kiện |
| `@selector-healing-engineer` | heal ref theo role/name, unique match |
| `@actionability-engineer` | visible/enabled/stable trước action |
| `@agent-loop-supervisor` | giữ loop plan→code→test→review→live |
| `@mcp-contract-guardian` | contract extension ↔ protocol ↔ MCP |
| `@verification-engineer` | assert/verify sau mọi action, evidence |

Nguồn cảm hứng: `agency-agents` (MIT), viết lại cho repo này —
xem `docs/ATTRIBUTION.md`.

Skill cho agent dùng tool: `skills/opencode-browser-control/SKILL.md`.

## 11. CI và đóng gói

```bash
npm test                 # 1033 unit/integration
node scripts/gate.mjs    # 13 cổng
npm run package          # dist/opencode-browser-control-v2.41.0.zip
npm run agents           # sinh lại .opencode/agents + registry
```

CI: `.github/workflows/gate.yml` chạy test, gate, package, upload artifact.

## 12. Anti-pattern (da tung gay loi that)

- Sort "interactive first" lam mat cau truc trang.
- Goi `DOM.getBoxModel` cho 150 node -> snapshot 2.4s.
- Dung index toan cuc cho nhieu client -> click nham.
- `chrome.windows.update(tabId, ...)` -> sai window.
- `wait_for` tinh elapsed bang cong thuc sai -> bao "1ms".
- Tra `{isError:true}` trong `data` nhung bridge bo qua -> agent tuong thanh cong.
- `host_permissions: <all_urls>` khong can thiet -> warning "doc va thay doi moi du lieu".
- Bridge nhan WebSocket tu Origin http(s) -> website dieu khien duoc browser.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
