# Plan — OpenCode Browser Control v2

Cap nhat: 2026-10-24. Nguon: `docs/RESEARCH.md`, `docs/AUDIT-CODE.md`,
`docs/AUDIT-CONTRACT.md`, va do dac live trong `docs/AUDIT.md`.

## 1. Van de

Extension 1.0.0 chay duoc nhung khong du tin cay de mot agent tu lap vong
`snapshot -> action -> verify`:

- Snapshot **2.4s** cho 150 node, sap xep "interactive-first" lam mat cau truc.
- `find` **thay doi index-space** cua snapshot truoc -> click theo index co the
  bam nham.
- `wait_for` bao thoi gian sai ("sau 1ms"), `navigate` cho bang `sleep(1200)`.
- Khong xu ly dialog -> alert/confirm treo input khong ro nguyen nhan.
- Loi khong co ma, agent khong biet sua gi.
- **2 IDE cung tab**: ref cua IDE-A bi doc lai theo snapshot cua IDE-B. Da
  chung minh: A thay `[0]=Alpha`, B snapshot sau khi DOM doi thay `[0]=Zeta`,
  A click `[0]` -> **bam Zeta**.
- Bridge nhan WebSocket tu **Origin http(s)** -> website co the dieu khien browser.
- `host_permissions: <all_urls>` khong can thiet, tao warning quyen rong.

## 2. Muc tieu do duoc

| Chi so | Truoc | Muc tieu |
|---|---|---|
| `snapshot` tren trang that | 2381ms | < 800ms |
| Snapshot node hien thi | 150/3898, mat thu tu | 200 + phan trang + diff |
| Click sai do ref | co (da tai hien) | 0 |
| Loi co code/hint | 0% | 100% loi tool |
| Dialog alert/confirm | treo | `handle_dialog` + `E_DIALOG_OPEN` |
| Web page mo duoc bridge | co | bi dong truoc khi xu ly frame |
| Quyen | 7 + `<all_urls>` | 6, khong host permission |

## 3. Quyet dinh thiet ke (ADR rut gon)

### D1 — Ref on dinh theo `backendNodeId`
`ref = "e" + backendNodeId`. Node con song thi ref con dung; node bi go thi
`DOM.resolveNode` loi -> `E_STALE_REF`. Khong tai su dung so nhu index.
*Nguon:* Playwright MCP ref model; CDP `DOM.resolveNode`.

### D2 — Snapshot store tach theo `clientId`
Bridge gan `clientId` cho tung ket noi MCP. Extension luu
`Map<clientId:tabId, snapshot>`. Index cua A khong bao gio bi doc theo B.
*Bang chung:* `test/integration/multi-client.test.mjs`.

### D3 — Thu tu tai lieu, khong sort
DFS theo `childIds` cua AX tree. Giu cha/con de agent biet nut nam trong
dialog/list nao. `find` tra them duong dan toi node.

### D4 — Khong tinh box mac dinh
Box chi tinh khi `includeBoxes=true` hoac luc click (`getBoundingClientRect`).
Day la nguyen nhan chinh cua 2.4s.

### D5 — Cho bang trang thai, khong sleep
`waitForLoad` poll `document.readyState`; `waitForFunction` chay mot Promise
poll trong trang (1 round-trip, elapsed do trang do).

### D6 — Dialog la trang thai modal
`Page.enable` + `Page.javascriptDialogOpening/Closed`. Moi thao tac input goi
`assertNoDialog` -> `E_DIALOG_OPEN` kem hint. `autoDismissDialogs` la opt-in.

### D7 — Loi co ma
`ToolError(code, message, hint, details)`; JSON-RPC `error.data`. MCP tra
`isError: true`. Agent doc `E_STALE_REF`, `E_NEED_SNAPSHOT`, `E_DIALOG_OPEN`...
va biet buoc tiep theo.

### D8 — Attach single-flight
Mot promise attach cho moi tab; "Another debugger is already attached" duoc
coi la session cu cua chinh extension -> detach + attach 1 lan.

### D9 — Bridge chan Origin + token
Tu choi moi WS co `Origin: http(s)://...`. Token tuy chon
(`OPENCODE_CHROME_TOKEN` hoac `~/.opencode-chrome-token`). LNA cua Chrome chi
la prompt, khong phai ranh gioi.

### D10 - Quyen toi thieu
`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`.
`chrome.debugger` khong can `host_permissions`; `contentSettings` chi de dat
`automaticDownloads=allow` (co toggle). Bo `scripting`, `webNavigation`,
`notifications`, `<all_urls>`.

### D11 — 33 tool nhom 4 view
Giu surface 4 tool cua MCP de agent de chon; them `ref`, `upload_file`,
`handle_dialog`, `diff`, `offset`, `selector`, `waitUntil`... Contract duoc
kiem tra tu dong boi gate.

## 4. Pha trien khai

### P0 — Tinh dung dan (xong)
| Task | Noi dung | Bang chung |
|---|---|---|
| T01 | Ref + store theo client | `refs.test`, `multi-client.test` |
| T02 | Snapshot v2 | `snapshot.test` |
| T03 | Dialog + wait | `cdp.test`, `tools.test` |
| T04 | Loi co ma | `rpc.test`, `tools.test` |
| T06 | `tabs_activate` windowId | `tools.test` |
| T09 | Bridge Origin/token/clientId | `bridge-security.test` |

### P1 — San pham (xong)
| Task | Noi dung |
|---|---|
| T05 | Keyboard vat ly |
| T07 | Upload + network/console |
| T08 | Popup, icon, giam quyen |
| T10 | Gate + contract test |

### P1 — Chot (dang lam)
| Task | Noi dung |
|---|---|
| T11 | Live regression tren DrawSI + 2 IDE |
| T12 | README/REPORT dong bo |

### P2/P3 — Sau
| Task | Noi dung | Ly do tre |
|---|---|---|
| T13 | Iframe/OOPIF ref `f<frame>e<n>` | can flat session Chrome 125+, khong thuoc P0 |
| T14 | Download | can API `chrome.downloads`, chua co nhu cau |
| T15 | Network body/mock | token cost + bao mat, lam khi co use case |

### P2 — Tính năng v2.1/v2.2/v2.3 (đã xong)
| Task | Nội dung | Bằng chứng |
|---|---|---|
| T13 | Iframe/OOPIF ref `f1e…`, flat session Chrome 125+ | live 4/4 |
| T14 | Downloads `chrome.downloads` | unit + 1 live complete |
| T15 | `network_body`, Fetch mock, network idle | live 3/3 |
| T16 | Selector CSS + element screenshot | live 2/2 |
| T17 | `wait_for networkIdle` | unit + live |
| T20 | Benchmark | cold p50 96ms, diff 48ms, find 44ms |
| T21 | `contentSettings` + auto downloads | unit + live download complete |
| T22 | PDF, emulation, audit, highlight, HAR | unit; `lib/tools-extras.js` |
| T23 | 14 subagent + skill cập nhật | gate agents/skill |
| T24 | Trace + replay plan (redaction, generation) | 159 unit; live trace pass |
| T25 | Visual regression (PNG thuần JS, stabilization) | unit + live diff pass |
| T26 | Đội agent lên 18 + skill trace/visual | gate 18 agents |
| T27 | Live v2.3 + download regression | 10/10 live, download complete |
| T28 | Self-healing retry có điều kiện | 185 test; live 12/12; `lib/retry.js` |
| T29 | OTel GenAI export offline | 187 test; live 13/13; `trace_otel` |
| T30 | Tách `tools.js` → `tools-actions.js` | 56.8KB; 187 test |
| T31 | Actionability wait visible/enabled/stable | 189 test; live 14/14 |
| T32 | Self-heal ref theo role/name | 193 test; live 15/15 |
| T34 | Ref hint cache tự động self-heal | 197 test; live 16/16 |
| T33 | Agent evaluation harness 10 scenario | pass@1 10/10; p50 11ms |
| T35 | Actionability policy preset | 200 test; live 16/16 |
| T38 | Assert/verify UI sau action | 203 test; live 18/18 |
| T36 | Eval scenario JSON runner | scenario 4/4 |
| T37 | Policy auto-tune fast/default/strict | 3 policy 10/10; default p95 472ms |
| T39 | Post-action settle DOM/network | 207 test; live 20/20 |
| T40 | Visual diff mask vùng động | mask changed=0; live 20/20 |
| T41 | Scenario SPA/iframe/download | 4/4 file, 12 step |
| T42 | Trace replay dry-run + confirm | live replay 2/2; 227 test |
| T43 | Capability manifest + annotations | 43 tool; live capabilities |
| T44 | Assert network/console/url | live network 200/console error/url |
| T45 | Tab lease multi-agent | 2 client live; E_TAB_LEASED |

### P3 — Đội agent, CI, đóng gói (đã xong)
| Task | Nội dung | Bằng chứng |
|---|---|---|
| T18 | 18 OpenCode subagent + skill pack | `.opencode/agents/`, `skills/` |
| T19 | GitHub Actions + zip | `.github/workflows/gate.yml`, `dist/` |

### P3 — Đã xong (Phase A v2.13)
| Task | Nội dung | Bằng chứng |
|---|---|---|
| T41 | Scenario library | `bench/scenarios/` |
| T42 | Replay executor | `lib/tools-trace.js` |
| T43 | Capability manifest | `lib/capabilities.js` |
| T44 | Assert backend | `lib/tools-assert.js` |
| T45 | Tab lease | `lib/leases.js` |
| T29 | OTel GenAI export | `lib/trace.js`, live 23/23 |

## 5. Rui ro va giam thiet

| Rui ro | Giam thiet |
|---|---|
| Bo `host_permissions` lam `chrome.debugger` khong attach duoc | Test live ngay sau reload; neu fail, them lai va ghi ADR |
| Ref theo `backendNodeId` doi khi navigate | `pageEpoch` + invalidate store khi navigate |
| Nhieu browser cung tabId | Bat buoc/khuyen nghi `browser`; bridge tra `browserId`; retry khi "No tab with id" |
| Bridge cu khong gui `clientId` | Fallback `"default"` — khong pha client cu |
| Auto-dismiss dialog lam mat canh bao | Mac dinh tat; bat trong popup |
| Snapshot van lon | `maxNodes`, `offset`, `diff`, `interactiveOnly`, cap `maxChars` |

## 6. Rollback

- Moi thay doi hanh vi co test rieng -> revert file la du.
- `ref` va `element_index` cung ton tai; client cu khong phai sua ngay.
- `clientId` thieu -> hanh vi cu (kho chung) van chay.
- Bridge: token mac dinh rong; Origin check chi anh huong client gui Origin http(s).

## 7. Cau hoi mo

1. Co nen tu dong tra snapshot sau moi action khong? (token vs do tin cay)
2. Nguong cat snapshot toi uu cho tung model la bao nhieu?
3. Co can `diff` mac dinh khong, hay chi khi agent yeu cau?
4. Iframe: uu tien cung-origin truoc hay doi Chrome 125+?
