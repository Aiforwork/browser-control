# Release extension — zip + manifest, bản unsigned

T59. Mục tiêu: **một lệnh tạo artifact lặp lại được**, **một lệnh chặn drift**.
Không ký, không tạo tag, không publish — đó là ranh giới của script này.

## Lệnh

```bash
npm --prefix mcp ci
npm --prefix memory ci
npm run test:all             # core + MCP + memory, riêng từng kết quả
node scripts/gate.mjs        # 13 cổng, không thay thế ba suite trên
npm run package              # validate -> zip -> dist/release-manifest.json
npm run release:check        # alias của npm run package
npm run release:verify       # đọc lại artifact, fail nếu lệch
```

`npm run package` chạy suite core trước (cần số test thật), validate rồi **mới** ghi
file. Preflight fail thì `dist/` không bị chạm vào.
CI chạy thêm MCP và memory bằng các entrypoint giống local. Core `testCount` không cộng
hai phạm vi này; phải ghi kết quả riêng trong [trang trạng thái](../PROJECT-STATUS.md).

## Artifact

| File | Nội dung |
|---|---|
| `dist/opencode-browser-control-v<version>.zip` | extension ship được: manifest, background, popup, `lib/`, `icons/`, README |
| `dist/release-manifest.json` | version, bytes, SHA-256, fileCount, testCount, toolCount, permissions, signature |

Manifest có dạng:

```json
{
  "schemaVersion": 1,
  "name": "opencode-browser-control",
  "version": "2.43.0",
  "zip": "opencode-browser-control-v2.43.0.zip",
  "bytes": 0,
  "sha256": "<64 hex>",
  "fileCount": 0,
  "testCount": 0,
  "toolCount": 0,
  "source": { "commit": "<40 hex Git base>", "dirty": false, "treeSha256": "<64 hex of shipped paths and content hashes>" },
  "permissions": ["alarms", "contentSettings", "debugger", "downloads", "storage", "tabs"],
  "hostPermissions": [],
  "signature": { "status": "unsigned", "signed": false, "detail": "..." }
}
```

Cả hai file nằm trong `dist/` (đã gitignore). Release chỉ hợp lệ khi **cả hai**
tồn tại và khớp nhau.

## Preflight bắt gì

1. **Version** — `manifest.json`, `package.json`, entry đầu của changelog và câu
   giới thiệu trong README phải cùng một semver.
2. **Tool count** — mọi claim `N tool` trong README phải bằng số `TOOLS.set(...)`
   thật trong `lib/`; đăng ký trùng tên cũng fail.
3. **Test count** — dòng `**N test**` trong entry changelog của version hiện tại
   phải bằng số test pass thật của `node --test`.
4. **Quyền** — đúng 6 quyền (`debugger`, `tabs`, `storage`, `alarms`,
   `downloads`, `contentSettings`), không `host_permissions`, không
   `optional_permissions`, không `content_scripts`, không `<all_urls>` trong
   manifest lẫn code ship.
5. **File ship** — không `dist/`, `test/`, `scripts/`, `.git*`, log/temp, `.pem`
   / `.crx` / key. Danh sách file là whitelist nên file lạ không lọt vào zip.
6. **Secret** — không credential trong file ship (cùng regex với gate `secrets`).
7. **Unsigned** — manifest ghi `signature.status = "unsigned"`, README và tài
   liệu này phải nói rõ unsigned; tài liệu không được chứa lệnh tag/publish.

## Verify

`npm run release:verify` **không tin manifest**. Nó:

- đọc `dist/release-manifest.json` + zip, fail nếu thiếu một trong hai;
- parse lại central directory của zip, kiểm CRC từng entry;
- tự tính `bytes` + SHA-256 từ byte thật và so với manifest;
- so `fileCount`, danh sách entry (thiếu/thừa), `version`, `toolCount`,
  `testCount`, `permissions`, `signature`;
- chạy lại toàn bộ preflight và cả suite test.
- đối chiếu Git base commit, kiểm digest nội dung đã ship và so từng byte runtime
  trong ZIP với source checkout; sửa ZIP rồi tính lại SHA ngoài không thể che drift.

`source.commit` là Git base; `source.dirty:true` nghĩa là có thay đổi tracked lúc
build. `source.treeSha256` luôn định danh byte thực tế đã ship. Build từ checkout
dirty không được mô tả là artifact nguyên bản của commit đó. Sau tích hợp, build
lại từ commit sạch để có provenance rõ ràng; không cần sửa manifest bằng tay.

Exit code 0 chỉ khi mọi thứ khớp. Mọi lệch in ra `code: message` và exit 1.

## Tính lặp lại

- Entry trong zip sort theo tên; DOS date cố định `1980-01-01`; deflate level 9.
- Không timestamp, không absolute path, không phụ thuộc thứ tự `readdir`.
- Build hai lần trên cùng source → cùng SHA-256. Integration test kiểm điều này.

## Kiểm chứng cài đặt và pairing

Đây là bước nghiệm thu riêng, chưa được suy ra từ ZIP/gate xanh:

1. Ghi Git commit và SHA-256 artifact từ manifest; giải nén ZIP vào thư mục mới.
2. Load unpacked trong profile Chrome kiểm thử, chạy launcher/doctor theo
   [MCP connect](../MCP-CONNECT.md), kiểm tra pairing đúng browser.
3. Trên tab scratch, chụp snapshot, thực hiện một action và kiểm tra trạng thái;
   với observation phải kiểm tra cả read/cite/revoke đúng owner.
4. Ghi expected/observed, lỗi, metric và cleanup; không dùng tab người dùng.

Chưa có bằng chứng live mới thì giữ mục này OPEN trong trang trạng thái. Script
đóng gói không tự mở browser, không ký và không công bố artifact.

Harness opt-in từ source checkout (cần dependency MCP đã cài):

```sh
node mcp/live-install.mjs
```

Harness đọc đúng ZIP/manifest trong `dist`, kiểm SHA, giải nén và cài dependency
MCP vào thư mục tạm, rồi chạy chính server đã đóng gói. Nó dùng profile browser
riêng, port/token ngẫu nhiên và dọn đúng thư mục scratch sau kiểm tra. Hai phiên
stdio kiểm tra isolation/forget; kết quả JSON ghi source và artifact SHA. Có thể
đặt `CHROME_PATH` tới executable phù hợp. Không dùng profile người dùng.

Với Chrome hiện hành, harness nạp extension qua `Extensions.loadUnpacked` thay
cho cờ `--load-extension`; đây là hướng được kiểm thử trong
[chrome-launcher chính thức](https://github.com/GoogleChrome/chrome-launcher/blob/main/test/load-extension-test.ts).

### Lần chạy đã ghi nhận (baseline đã cài thật, lịch sử)

Bản artifact baseline dưới đây được build sạch, cài thật và chạy bằng harness cuối; nó vẫn là
mốc cài-thật đã ghi nhận và **không** bị thay bởi candidate mới hơn ở mục dưới. Số liệu lấy
từ `scripts/package.mjs --json` (exit 0) và `scripts/release-verify.mjs` (exit 0) trên
worktree sạch, cộng kết quả JSON của harness:

| Trường | Giá trị |
|---|---|
| Source | `b2ec5b27d5961fea5d48935173229a624b1e64d1`, `dirty: false` |
| Tree SHA-256 | `ed6ad11c91970d1dc1b5216a916e6533d74cddbb25461f19eeaa7ef03a4148af` |
| ZIP | `opencode-browser-control-v2.43.0.zip`, 144 file, 640182 B |
| Artifact SHA-256 | `4dedf16c31bf91e0d44abf1a59e4c6d66d927c7131d0278a551d2802d0a9e38c` |
| Manifest | `testCount` 1232, `toolCount` 97 |
| Harness | `mcp/live-install.mjs`, `4ed3d8eb999d9e15f54ddd813271c9809a07929c9c6ab9efb001c578c2a3f31d` |
| Browser | Chrome 156.0.8078.74, 6948 ms cho các task đo được (thời lượng chạy, không phải SLO) |
| Kết quả | `ok: true`, exit 0 |

Kiểm tra đều true: cài đặt, `pairedClients` 2, form value, unique-label/duplicate-value,
historical read, citation, cache hit, cross-owner deny, forget-invalidates
ID/cursor/citation, owner còn lại vẫn đọc được. Cleanup hoàn tất với exit 0, nên
profile scratch và thư mục cài tạm đã được xoá.

`dist/` là output build cục bộ và **không** được track trong Git. Vì vậy trang này
không link vào `dist/release-manifest.json`; giá trị canonical lấy từ hai lệnh trên,
chạy lại được từ checkout sạch. Sau commit docs, root rebuild sạch và kiểm lại tính
byte-identical của ZIP; không có SHA tương lai nào được đoán trước ở đây.

### Public-crawl candidate (2026-11-11) — READY, scoped paired PASS

Bản dưới đây là **artifact hiện hành** sau khi readiness được bật; nó **không** thay thế lần cài thật
`b2ec5b2` ở trên và **không** phải release/ký/publish. Ngân sách hiện hành là **240 KiB legacy / 480 KiB total** (user duyệt 2026-11-24, nâng từ 200/400 để đủ cho các slice Browser Next còn lại); các số 190 và 200 KiB trong tài liệu này là lịch sử đo tại thời điểm đó, và `scripts/gate.mjs` là nguồn có thẩm quyền.

| Trường | Giá trị |
|---|---|
| Source | `30c3cf1147c12fe2379bce34afc99a316a1f77ab`, `dirty: false` (source tính năng `d7dc621`) |
| Tree SHA-256 | `d372a17c933a38790e3e18634484e46954efa03ef117681caeb558800a1cb5b3` |
| ZIP | `opencode-browser-control-v2.43.0.zip`, 146 file, 667592 B |
| Artifact SHA-256 | `d428a78c2661419d484efb496d119215ff4ddcfa53f0b2f5ac7a4eec7fe658e3` |
| Manifest | `testCount` 1297, `toolCount` 97, 6 quyền, `unsigned`, không host permissions |
| Lệnh | `scripts/package.mjs` và `scripts/release-verify.mjs` đều exit 0 |
| CI remote (runtime head) | run [42918645369](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369) **SUCCESS** trên head `30c3cf1`, `updatedAt` `2026-11-10T22:56:34Z`; mọi job core/MCP/memory/native/gate/package/verify đều qua. Artifact [13810303756](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42918645369/artifacts/13810303756) (`extension-zip`, outer 661833 B) cho inner ZIP **667592 B**, SHA-256 `d428a78c…658e3`, byte-equal với artifact local và cùng content tree `d372a17c…cb5b3`; CI manifest source `bb4c75591828bf6ecd10851d402290db0efbf8f3` (test merge), `dirty:false`, 1297 test, 97 tool |

Gate 13/13 với core 1297 tại `2026-11-10T20:09:17.374Z`; full MCP 365/365 trong 14138.9796 ms (memory
434/434 là bằng chứng trước, không chạy lại và không cộng dồn). Run paired đóng gói tại `30c3cf1`
trả về overall **PASS** với `statusReasons: []`: cả 7 case guard P1–P7 xanh, denied 0 với positive
control, public crawl `complete` 1 trang (`retainedBytes=577`), store verified 1 observation,
read/cite/owner-forget đúng, cleanup đóng hoàn toàn (`leftoverProcesses=0`, `unresolved=[]`). Đây là
**PASS có phạm vi**: chỉ Document-origin allowlist và bounded crawl — **không** phải full network
sandbox, không bảo đảm service-worker restart, không ký và không publish.

**CI remote cho runtime head `30c3cf1` đã quan sát SUCCESS** (run 42918645369, xem dòng bảng ở trên);
artifact của run này byte-identical với bản build local. Đây là bằng chứng CI/packaging cho **runtime
head** đó, **không** phải claim CI cho một head docs-only về sau. Run
[42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812)
thuộc `087e542` và ZIP `78526ccd…` cũ, vẫn chỉ là lịch sử có ngày. Không có hash hay run tương lai nào
được đoán trước ở đây. Không merge, không tag, không ký, không publish.

### Candidate BR08 control-summary (2026-11-11) — lịch sử có ngày, PASS trong phạm vi hẹp

Artifact sạch, unsigned v2.43.0: **146 file / 674157 B**, SHA-256
`51872dbbc09763626e21718dac92c82fc550bf04802bd77968c29e96224835b5`, tree
`801af7e77d05a1138f88d5037ee62a14bf4e80abf923eb3659686a6d494be715`, source `375d7ac`,
`dirty:false`. Byte runtime không đổi so với candidate trước khi chạy live.

Bằng chứng live cuối của root: `dist/br08-acc-2026-11-11T11-19-33-546Z-b1bdad.json` —
**`LIVE_ACCEPTANCE_PASS_SCOPED`**, `productPass:true`, **35/35** case live bắt buộc,
**238/238** offline, **7/7** case public với `positiveProven:true` và `unbackedNegatives:[]`.
Metadata cha `dist/br08-root-live-1794395973480.meta.json`: exit 0 tự nhiên, không signal, không
error, 18257 ms, `harnessUnchanged:true`. Harness
`18580f3d35b37788128433e977f386399004ff8867eb4035e6e43a6c851106a5`, đã commit tại `d9df980`.

Cleanup: `cleanupOk:true`, `publicStdioSettled:true`, 1 startup được cấp phép. Kiểm tra sở hữu độc
lập của root `dist/br08-root-live-b1bdad-owned-settlement.json`: cả 3 PID đã ghi đều gone (`ESRCH`),
cả 4 đường dẫn sở hữu (work/profile/unpacked/entry) đều absent, containment true. Không sweep.

**Phạm vi và giới hạn.** Một bản Chrome 157, cây AX main, host và bề mặt văn bản public đã nêu tên.
Không phải toàn bộ NX04, không phải relay isolation. **26 case thiết kế còn chưa chạy** và **D04 vẫn
mở**; không chuyển dimension row nào, không waive D04. Hai lần chạy trước của root (`27/32`,
`31/34`) vẫn là **NOT PASS** theo hồ sơ riêng của chúng, và lần chạy trái phép trên artifact cũ vẫn
tách biệt, không được retro-approve. CI remote cho head cuối này **không** claim ở đây; nó được báo
riêng qua PR checks, không đoán run/hash tương lai. Đây **không** phải tuyên bố phát hành rộng hơn:
vẫn unsigned, không tag, không publish.

### Candidate guarded-crawl trước đó (2026-11-10) — lịch sử, đã được thay thế

Khối dưới đây được giữ **nguyên văn** từ bản đã commit trước đó, dưới dạng **lịch sử có ngày**.
Nó mô tả trạng thái tại thời điểm crawl chưa READY; thì hiện tại trong khối này (ví dụ
"crawl.ready vẫn `false`" hoặc "chưa có case live mới") **không** còn mô tả trạng thái hiện hành.
Bằng chứng hiện hành là khối Public-crawl PASS ở trên.

Bản dưới đây là **candidate build sạch**, không thay thế lần cài thật `b2ec5b2` ở trên
và **không** phải một lần release. Ngân sách hiện hành là **240 KiB legacy / 480 KiB
total** (user duyệt 2026-11-24; trước đó là 200/400 sau chore hằng số riêng `48424b0`);
các số 190 KiB trong tài liệu này là lịch sử đo tại thời điểm đó.

| Trường | Giá trị |
|---|---|
| Source | `087e542d5b8a8cc8c6cf218f9865818c12008f42`, `dirty: false` |
| Tree SHA-256 | `49eeb7b254ddc3d1341b83ab8ffa4cca11983e2a893382bc1144a061e36070cb` |
| ZIP | `opencode-browser-control-v2.43.0.zip`, 146 file, 667129 B |
| Artifact SHA-256 | `78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f` |
| Manifest | `testCount` 1296, `toolCount` 97 |
| Kích thước lib | legacy 198671/204800 B, total 396310/409600 B, 113 file / 56 JS, strict `<`, usable 6128/13289 B |
| Lệnh | `scripts/package.mjs` và `scripts/release-verify.mjs` đều exit 0 |
| CI remote | run [42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812) **SUCCESS**, `updatedAt` `2026-11-10T14:33:20Z`, head `087e542`; artifact [13774165409](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812/artifacts/13774165409) ZIP byte-identical (667129 B, cùng SHA-256, tree `49eeb7b2…70cb`, 1296 test / 97 tool); CI manifest source `b4c64dcc79513a63ae95f6f031078c5c29924c65`, `dirty:false` |

Feature source là `319cee1`; toàn bộ code crawl mới nằm sau guard và `crawl.ready` vẫn
`false`. Gate 13/13 với core 1296 tại `2026-11-10T14:03:58.342Z`. Đây **không** phải
public crawl PASS: harness self-check chỉ chứng minh các kiểm tra offline. Lần chạy paired
P1–P7 trả về **INCONCLUSIVE** — `extension_not_paired` và `cleanup_unconfirmed`, không case
nào chạy; tiến trình treo vì bridge client reconnect và bị timeout ở wrapper, nên đây là lỗi
apparatus chứ không phải guard FAIL hay cleanup PASS.

Một lần chạy độc lập thứ hai của `mcp/live-install.mjs` cũng exit 1 vì bước discovery của
worker **không xác lập được identity**, dù `Target.getTargets` thực tế **có** liệt kê service
worker của chính extension. Đây **không** phải lỗi startup đã xác nhận của sản phẩm, và cũng
không phải bằng chứng rằng mọi lần worker khởi động đều thành công. Chẩn đoán bounded `020`
sau đó xác định lỗi thật của worker đầu tiên: `Runtime.evaluate` ném
`ReferenceError: chrome is not defined` trong một **transient context** khi target vẫn tồn tại;
helper identity-envelope qua raw CDP cũng cần `result.value`. Bản sửa đang được review và
**chưa có case live mới nào chạy**.

`087e542` đã được push và draft
[PR 82](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/pull/82) đang mở vào
`feat/browser-next-delivery-20261108` (xếp trên PR 81). CI remote run
[42834745812](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812)
đã **SUCCESS** (`updatedAt` `2026-11-10T14:33:20Z`, head `087e542`), mọi bước gồm upload
artifact và cleanup đều qua. Artifact tải về
[13774165409](https://github.com/AI-CODE-AGENT/opencode-chrome-extension/actions/runs/42834745812/artifacts/13774165409)
(`extension-zip`) có ZIP bên trong 667129 B, SHA-256
`78526ccdb767ec69d64e5929695004e7f5fcd7ce8582faa162cfa453c4dc9e1f`, **byte-identical** với
candidate local; manifest CI ghi source `b4c64dcc79513a63ae95f6f031078c5c29924c65` (test
merge), `dirty:false`, tree `49eeb7b2…70cb` trùng local, `testCount` 1296, `toolCount` 97.
Đây là **CI/packaging PASS** cho artifact, **không** phải public crawl PASS và không kế thừa
CI xanh của baseline. Không merge, không tag, không publish, không ký. Trạng thái:
**NOT READY**, P1–P7 vẫn chưa chạy, chờ một bằng chứng paired hợp lệ.

### Lần chạy debug cũ (lịch sử, đã bị thay thế)

Lần trước dùng artifact `a8016e7d…` build từ `87a45a7`, tức trước cả bản sửa deadline
`54b6807` và source Fetch `63cc7c9`, với một image harness cũ hơn. Nó chỉ còn giá trị
như lịch sử của pipeline đóng gói, không nói gì về artifact hiện hành.

Cả hai lần chạy đều chỉ chứng minh cơ chế đóng gói/pairing trong profile scratch; không
chứng minh public crawl, không chứng minh OOPIF, không phải CI remote, không ký, không
tag, không publish.

## Ranh giới unsigned

- Zip **không** chứa `.crx`, `.pem`, khoá ký hay metadata Chrome Web Store.
- Không upload, không tạo tag, không publish; các bước đó vẫn làm tay và ngoài
  repo.
- Khi phân phối, phải nói rõ **unsigned**; muốn lên Chrome Web Store thì phải ký
  ở bước riêng, ngoài guard này.

## Xử lý lỗi

| Mã | Cách sửa |
|---|---|
| `version` | đồng bộ `manifest.json`, `package.json`, heading changelog, câu intro README |
| `tool-count` | cập nhật claim trong README theo số `TOOLS.set(...)` thật |
| `test-count` | chạy `npm test`, lấy số pass, sửa dòng `**N test**` của version hiện tại |
| `permissions` | bỏ quyền/host pattern thừa; 6 quyền là mức tối thiểu đã chốt |
| `shipped-files` | bỏ file lạ khỏi whitelist; `dist/` chỉ là output |
| `secrets` | xoá credential khỏi file ship |
| `unsigned` | ghi rõ unsigned trong README/tài liệu, bỏ lệnh tag/publish |
