# Audit — baseline va ket qua

Ngay: 2026-10-24. Moi truong do: Chrome/CocCoc dang chay extension, bridge
`ws://127.0.0.1:18760`, app test `http://127.0.0.1:5173/` (DrawSI — Design).

## 1. Baseline {#baseline}

Do tren tab GitHub repo (extension 1.0.0, 2026-10-24):

| Phep do | Ket qua | Nhan xet |
|---|---|---|
| `snapshot` | **2381ms** | 150/3898 node, sap xep interactive-first |
| `find` | **2676ms** | 600 node, **thay doi index-space** |
| `read_text` | 24ms | on |
| `wait_for(true)` | 11ms, bao "**sau 1ms**" | cong thuc elapsed sai |
| `wait_for(false, 1500)` | 1608ms | timeout dung nhung khong co `isError` |
| `console` | 13ms | on, nhung khong co url:line |
| `status` | 14ms | on |

Live multi-client (`test/live/multi-client.mjs`):

```
INFO  connected                              two independent MCP clients attached to the same bridge
PASS  both IDEs see the same browser list    Chrome + CocCoc
PASS  20 concurrent calls from 2 IDEs        20/20 ok in 250ms
PASS  browser= routes to distinct instances
INFO  IDE-A snapshot                         [0] button "Alpha"
INFO  IDE-B snapshot                         [0] button "Zeta"
FAIL  stale ref from IDE-A hits the wrong element
      IDE-A's index 0 meant "Alpha" but the click hit "zeta"
FAIL  tool results identify the browser      tabs_list returns no browserId
PASS  cross-browser tabId is rejected        No tab with id: 667590524.
```

## 2. Findings

| ID | Muc do | Van de | Bang chung | Sua | Test |
|---|---|---|---|---|---|
| F1 | blocker | 2 IDE cung tab: index cua A bi doc theo snapshot cua B -> click nham | live multi-client | T01 ref `e<backendNodeId>` + store theo client | `refs.test`, `multi-client.test` |
| F2 | high | `find` thay index-space cua snapshot truoc | `tools.js:826` (v1) | `find` luu snapshot rieng + tra ref | `tools.test` |
| F3 | high | Snapshot 2.4s do 150 `DOM.getBoxModel` song song | do live | T02 bo box mac dinh | `tools.test` |
| F4 | high | Sort interactive-first pha cau truc trang | `ax.js:111` (v1) | DFS theo `childIds` | `snapshot.test` |
| F5 | high | Dialog JS treo input khong bao loi | `cdp.js` v1 thieu `Page.enable` | T03 dialog state + `E_DIALOG_OPEN` | `cdp.test` |
| F6 | high | `wait_for` bao elapsed sai | do live "sau 1ms" | `waitForFunction` do trong trang | `tools.test` |
| F7 | high | `tabs_activate` truyen tabId vao `chrome.windows.update` | `tools.js:204` (v1) | dung `windowId` | `tools.test` |
| F8 | high | Bridge nhan WS tu Origin http(s) -> website dieu khien browser | `bridge.js` v1 | T09 Origin + token | `bridge-security.test` |
| F9 | medium | Loi khong co ma/hint | toan bo tools v1 | `lib/errors.js` | `rpc.test`, `tools.test` |
| F10 | medium | `navigate`/`reload` cho bang `sleep(1200)` | `tools.js:217` (v1) | `waitForLoad` | `tools.test` |
| F11 | medium | `checkbox` dispatch `change` lan 2 | `tools.js:980` (v1) | chi `el.click()` | `tools.test` |
| F12 | medium | Network match response theo URL | `cdp.js:91` (v1) | theo `requestId` | `cdp.test` |
| F13 | medium | Khong co upload file | khong co tool | `upload_file` | `tools.test` |
| F14 | medium | Ket qua tool khong cho biet browser nao | live multi-client | `data.browserId` + footer MCP | live |
| F15 | medium | `<all_urls>` + 7 quyen khong can | `manifest.json` v1 | T08 4 quyen, bo host_permissions | gate `manifest` |
| F16 | low | `browserId`/`windowId` khong co trong `tabs_list` | `tools.js` v1 | them field | `tools.test` |
| F17 | low | Khong co popup/chan doan | manifest v1 | T08 popup + self-test | live |
| F18 | low | README sai so tool (29 vs 33) | `README.md` | T12 + gate `docs` | gate |
| F19 | low | Relay fallback trong `callTool` luon that bai | `bridge.js:623` v1 | bo nhanh relay | review |
| F20 | low | Lock file dinh nghia nhung khong dung | `bridge.js:44` v1 | acquire theo port | `bridge-security` |

## 3. Bao mat

### Da sua
1. **Origin check** — WS co `Origin: https://...` bi dong truoc khi xu ly frame.
   Test: `rejects a WebSocket opened by a web page`.
2. **Pairing token** — extension gui token trong `hello`; sai -> `bridge.rejected`
   + dong. Test: `rejects the extension when the pairing token is wrong`.
3. **clientId** — moi MCP client mot id; extension khong dung chung snapshot.
4. **Giam quyen** — bo `<all_urls>`, `scripting`, `webNavigation`, `notifications`.
5. **Cong tat** — `allowRawCdp` va `autoDismissDialogs` trong popup.

### Con lai (chap nhan co y thuc)
- `evaluate` va `cdp_raw` van rat manh. Đây là bản chất của công cụ; được bảo vệ
  bởi: bridge chỉ localhost, Origin check, token tùy chọn, và cảnh báo trong UI.
- `upload_file` cho phép trang đọc file agent chỉ định. Cần token + không dùng
  trên profile có dữ liệu nhạy cảm nếu không tin agent.
- Snapshot là dữ liệu KHÔNG tin cậy. Nội dung trang có thể chứa prompt injection.
  Agent phải coi đó là dữ liệu, không phải chỉ thị.

## 4. Do lai sau khi sua

Xem `test/live-results.md` (T11) va `docs/REPORT.md`.

## 5. Phu luc

- `docs/AUDIT-CODE.md` — review chi tiet 20-35 finding tren code 1.0.0.
- `docs/AUDIT-CONTRACT.md` — drift giua MCP surface va `TOOLS`.
- `docs/RESEARCH.md` — nguon va quyet dinh thiet ke.
