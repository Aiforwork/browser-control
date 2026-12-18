# Web Memory V1 - hướng dẫn sử dụng, giới hạn và trạng thái

Tài liệu này trả lời một câu hỏi duy nhất: **những gì đã áp dụng, những gì còn thiếu**
trong repo này sau khi đối chiếu 14 repo người dùng yêu cầu cùng các nguồn tham chiếu bổ
sung. Nó chỉ ghi hành vi **đã kiểm chứng được** bằng source/test/gate tại các commit nêu
trong §4, và đánh dấu rõ mọi thứ còn **pending**.

Không có tuyên bố "feature parity" với upstream nào trong tài liệu này. Không có số liệu
tiết kiệm token, không có điểm benchmark chính thức, không có cam kết mã hoá.

---

## 0. Quy ước đọc

Mọi mục có một trong ba nhãn:

| Nhãn | Nghĩa |
|---|---|
| **Đã kiểm chứng** | Có test/gate/artifact chạy được, hoặc có source đọc trực tiếp. |
| **Một phần** | Có code nhưng chỉ chạy trên mock/fixture, hoặc phạm vi hẹp hơn tên gọi. |
| **Chưa có** | Không có bằng chứng; không dùng để ra quyết định. |

Candidate tích hợp nằm trên nhánh **feat/web-memory-complete**, worktree
C:/Users/Admin/.paseo/worktrees/1oph1ija/web-memory-complete-20261105. Mã nguồn đã được
commit cục bộ đến **0034af20254f4436d11e57c63d5e2a19bbb84e01**; tài liệu này được
commit riêng sau đó. Chưa push, chưa merge main, chưa bật companion hay sửa cấu hình
IDE của người dùng. Các audit repo cũ là snapshot lịch sử; trạng thái V1 hiện tại lấy
từ tài liệu này. Không có tuyên bố đã đọc toàn bộ source của mọi upstream.

---

## 1. Web Memory V1 là gì (và không là gì)

### 1.1 Ranh giới

V1 là **host companion tuỳ chọn, mặc định tắt**. Runtime nằm dưới `memory/`; harness và corpus nằm dưới `bench/`.

- **Không** sửa `lib/**`, `background.js`, `popup.*`, `manifest.json`, root
  `package*.json`, `mcp/**`, `scripts/**`, registry agent.
- **Không** thêm quyền extension. 96 tool browser hiện có **không đổi** (gate
  `contract`: "96 tools, 96 mapped actions, 3 views in sync").
- **Không** có browser fetch, crawl, thu thập tài khoản, suy luận cạnh (inferred edges),
  nhúng Graphify runtime, graph ranking boost, hay summary thay thế nội dung gốc.
- Flag off ⇒ **0 thư mục, 0 DB, 0 socket, 0 capture**. Import module không tự tạo
  timer/background work.

Đây **không** phải bản sao đầy đủ tính năng của upstream (browser-use, mem0, graphiti,
crawl4ai...). Nó chỉ giữ lại những năng lực đã viết lại và kiểm chứng được.

### 1.2 Đường dữ liệu

```
caller (CLI hoặc MCP)  ->  memory/src/store.mjs (SQLite)
                              |- raw_revisions   nguyên văn, bất biến
                              |- chunks          dẫn xuất, rebuild được
                              |- links           chỉ link quan sát được
                              |- FTS5            chỉ mục tìm kiếm
                              |- tombstones      sổ forget/revoke cục bộ
```

`memory/src/schema.sql` có 9 bảng: `meta`, `grants`, `grant_indexes`, `captures`,
`raw_revisions`, `chunks`, `links`, `tombstones`, `ledger_state`.

### 1.3 Năm bất biến dữ liệu

1. **Raw bất biến.** Revision gốc không bị sửa tại chỗ. Chunk/link/FTS là dữ liệu dẫn
   xuất, luôn rebuild được từ raw.
2. **Grant là hàng rào, nhưng `status` không cần quyền đọc.** `workspaceId`/
   `browserInstanceId`/`originScope`/`grantId` là **namespace và khoá cách ly**, không phải
   xác thực người gọi. Quyền do host cấp qua file cấu hình tin cậy, kiểm tra theo từng
   thao tác (`assertAccess` trong `memory/src/store.mjs`):
   - `status` chỉ cần grant còn tồn tại và parse được — **không** đòi `allowRead`, và vẫn
     trả metadata sau khi grant bị **revoke** hoặc **hết hạn** (`status` dùng `internal`
     tin cậy, không đi qua `reader()`/`context()`).
   - `search`/`get` cần `allowRead` thật, kiểm tra lại **mỗi lần gọi** và **trước khi xếp
     hạng**.
   - `ingest` cần `allowIngest`; `export`/`import` cần `allowExport`/`allowIngest` tương ứng;
     `reindex` cần `allowIngest` (không cần `allowRead`).
3. **Nội dung lưu nguyên văn.** `text` được giữ đúng byte người gọi đưa vào (1..262144
   byte UTF-8). Không tự chuẩn hoá, không tự cắt để vừa cửa sổ nào.
4. **Link chỉ là quan sát.** `indexLinks()` chiếu ra các URL Markdown/autolink/bare URL
   **thực sự có trong raw**. Không fetch, không follow, không suy luận "trang này liên
   quan ngữ nghĩa". `discovered` khác `visited`.
5. **Không đoán tài khoản.** V1 không thể biết trang đang đăng nhập hay nội dung công
   khai; vì vậy không có cơ chế tự bắt tài khoản và không có persistence cho trang riêng
   tư/đăng nhập trong phạm vi được duyệt.

### 1.4 FTS tiếng Việt và tiếng Anh

- Tokenizer version: `wm07-nfd-strip-v1` (`memory/src/search.mjs`).
- Chuẩn hoá NFD rồi bỏ dấu, ánh xạ `đ`/`Đ`, lowercase, tách token Unicode, dựng câu
  truy vấn OR có quote, chạy FTS5 tham số hoá **theo từng grant**.
- Giới hạn: query ≤ 2048 ký tự và ≤ 32 token; `limit` mặc định 10, tối đa 50;
  `offset` tối đa 1000.
- Xếp hạng: `bm25` tăng dần, expose `score = -bm25`; hoà thì `observedAt DESC`,
  `revisionId ASC`, `ordinal ASC`, `chunkId ASC`. Chỉ revision mới nhất của mỗi capture
  được tham gia.
- Chunk: `CHUNKER_VERSION = wm06-chunk-v1`, offset tính bằng **UTF-16 code unit**
  (`OFFSET_UNIT = 'utf16-code-unit'`), chunk tối đa 2048 unit, cắt ưu tiên heading/đoạn.

Đây là **lexical retrieval**, không phải embedding, không phải graph boost.

### 1.5 Cache RAM (không phải persistence)

`memory/src/cache.mjs` là cache byte có TTL, mặc định tắt (`enabled: false`):
64 entry, 8 MiB tổng, 256 KiB/entry, TTL 300000 ms. Cache mất khi process dừng. Nó
**không** thay thế SQLite và không phải nơi lưu dữ liệu bền.

### 1.6 Quyền riêng tư ở mức thiết kế

- Mặc định **plaintext**, không mã hoá. Không được quảng cáo là "encrypted".
- Đường dẫn mặc định: `%LOCALAPPDATA%\opencode\web-memory\memory.sqlite3`
  (`memory/src/fs-policy.mjs`). Đường dẫn tuỳ biến phải bật `allowCustomPath`, phải
  tuyệt đối, cục bộ, không symlink/reparse/UNC/network.
- Export Windows phải nằm dưới `LOCALAPPDATA` và **không** nằm dưới thư mục hiện tại.
- `aclVerified` luôn là `false` trên Windows: xin 0600 nhưng **không** tuyên bố đã xác
  minh ACL. POSIX yêu cầu thư mục cha 0700 và file 0600.
- **Không tự thu thập cookie/form.** V1 không tự lấy cookie, token, password hay giá trị
  form từ trang. URL nhận vào bị từ chối nếu có query, fragment, hoặc userinfo
  (`memory/src/text.mjs` `canonicalHttpUrl`), nhưng **văn bản do caller đưa vào không được
  tự động lọc bí mật**: `text` được lưu nguyên văn. Caller phải tự tránh đưa dữ liệu nhạy
  cảm vào `text`; đây là trách nhiệm của người gọi, không phải một bộ scrubber.
- Nội dung trang là **dữ liệu không tin cậy**: không thực thi lệnh, không tự đổi policy.
- Hết retention làm dữ liệu không còn được trả qua API; dọn dữ liệu cần lệnh `prune`, không có lịch tự chạy. Quota store tính theo trang SQLite logic, không phải trần byte vật lý cho WAL.
- Archive V1 tối đa 64 MiB, 2 MiB/dòng và 200000 dòng; quá giới hạn thì từ chối, không cắt. Một grant hợp lệ nhưng lớn có thể chưa export được thành một archive V1.
  MCP gắn cảnh báo untrusted trong description và trong kết quả `search`/`get`.

---

## 2. CLI quản trị: lệnh chính xác

Chạy từ **root repo** (đường dẫn `memory/src/manage.mjs` tính theo cwd). Mọi lệnh trả
stdout là JSON metadata, **không** chứa text nguồn hay đường dẫn; stderr đã redact.

### 2.1 Trợ giúp (không I/O)

```bash
node memory/src/manage.mjs --help
```

Kết quả thực tế (đã chạy, exit 0):

```
Usage: runManage <command> [flags]
Commands: help init verify status ingest forget revoke prune export import reindex
Every mutation requires --confirm before any store or filesystem access.
init/verify take --config; grant commands take --config and --grant.
```

### 2.2 Khởi tạo và kiểm tra store (store-scoped, **không** có `--grant`)

```bash
node memory/src/manage.mjs init   --config C:\path\to\web-memory.config.json --confirm
node memory/src/manage.mjs verify --config C:\path\to\web-memory.config.json
```

- `init` là **mutation** nên bắt buộc `--confirm`; nó tạo store và chạy `verify()`.
- `verify` chỉ mở readonly; `--confirm` được chấp nhận nhưng không cần.
- Cả hai **từ chối** `--grant` (`Store commands do not accept --grant.`).

### 2.3 Lệnh theo grant (bắt buộc `--config` và `--grant`)

```bash
node memory/src/manage.mjs status  --config <cfg> --grant <grantId>
node memory/src/manage.mjs ingest  --config <cfg> --grant <grantId> --input <file.json> --confirm
node memory/src/manage.mjs forget  --config <cfg> --grant <grantId> --capture <captureId> --confirm
node memory/src/manage.mjs revoke  --config <cfg> --grant <grantId> --confirm
node memory/src/manage.mjs prune   --config <cfg> --grant <grantId> --confirm
node memory/src/manage.mjs export  --config <cfg> --grant <grantId> --out <file.jsonl> --confirm
node memory/src/manage.mjs import  --config <cfg> --grant <grantId> --file <file.jsonl> --confirm
node memory/src/manage.mjs reindex --config <cfg> --grant <grantId> --confirm
```

Quy tắc đã kiểm trong `memory/src/manage.mjs`:

- **Mọi mutation, kể cả `export` và `import`, yêu cầu `--confirm` trước khi mở store
  hoặc đụng filesystem.** Thiếu `--confirm` ⇒ `E_USAGE`, exit 2, chưa có I/O nào.
- `status` là readonly; `--confirm` chấp nhận nhưng không bắt buộc.
- `ingest` chỉ nhận **một file JSON do người gọi cung cấp**, tối đa 1048576 byte, phải
  là regular file. Nội dung là văn bản do caller chịu trách nhiệm, không phải tự crawl.
- `export` ghi JSONL ra `--out`; `import` đọc `--file`. Cả hai là mutation.
- `reindex` không có indexer tiêm vào thì fail `E_UNSUPPORTED`. CLI production đã được
  xác minh độc lập với child CLI thật: `productionIndexer` (`memory/src/manage.mjs`) chạy
  `rebuild()` của `chunks.mjs` rồi `indexLinks()` lịch sử trong **cùng một transaction**
  của grant. Đây không còn là khoảng trống pending.

### 2.4 Định dạng file ingest

Chỉ các khoá sau được chấp nhận (`INGEST_KEYS` trong `memory/src/store.mjs`); khoá lạ
⇒ `E_BAD_ARGS`:

```json
{
  "text": "Nội dung nguyên văn cần lưu.",
  "sourceUrl": "https://example.com/bai-viet",
  "observedAt": 1762300000000,
  "coverage": "completeWithinScope",
  "extractionScope": "main frame, visible text",
  "extractorVersion": "caller-1",
  "revisionLabel": "ban-1",
  "captureId": "capture-tu-caller",
  "provenance": { "sourceKind": "caller-supplied-text" }
}
```

- `text`: bắt buộc, 1..262144 byte UTF-8, không có surrogate lẻ.
- `sourceUrl`: bắt buộc. Phải là URL http/https tuyệt đối **trùng origin của grant**
  (nếu khác ⇒ `E_GRANT_DENIED` "Source URL is outside the grant origin"). Bị từ chối nếu
  chứa query (`?`), fragment (`#`), hoặc userinfo (`user:pass@`) — kể cả khi các dấu này
  chỉ là marker rỗng (`memory/src/text.mjs` `canonicalHttpUrl`).
- `observedAt`: bắt buộc, số nguyên không âm.
- `coverage`: bắt buộc, chỉ `partial` hoặc `completeWithinScope`.
- `extractionScope`: **bắt buộc**, chuỗi khác rỗng (giới hạn độ dài trong
  `memory/src/store.mjs`); thiếu ⇒ `E_BAD_ARGS`. Đây không phải trường tuỳ chọn.
- `provenance`: tuỳ chọn; nếu có thì `provenance.sourceKind` chỉ được là
  `caller-supplied-text` hoặc `capture-fixture`.
- Khoá tuỳ chọn còn lại: `extractorVersion` (mặc định một hằng số nội bộ),
  `revisionLabel` (mặc định `sha256:<textSha256>`), `captureId` (mặc định suy ra từ nội
  dung). Đây là các khoá có thật trong source; không thêm yêu cầu ngoài source.

### 2.5 Thứ tự chạy đúng: ingest **không** tự đánh index

`ingest` và `import` chỉ ghi **raw** (capture + raw revision + ledger). Chúng **không**
tự dựng chunk, FTS hay link. Vì vậy ngay sau ingest, `search` có thể trả 0 hit một cách
hợp lệ, còn `get` theo `capture`/`revision` vẫn đọc được raw.

Chuỗi tối thiểu để một store mới thực sự tìm kiếm được:

```bash
# 1. Tạo store (mutation, cần --confirm)
node memory/src/manage.mjs init --config <cfg> --confirm

# 2. Nạp raw: một hoặc nhiều lần ingest, hoặc import archive
node memory/src/manage.mjs ingest --config <cfg> --grant <g> --input <file.json> --confirm
# node memory/src/manage.mjs import --config <cfg> --grant <g> --file <archive.jsonl> --confirm

# 3. Dựng derived: chunk + FTS + links trong một transaction
node memory/src/manage.mjs reindex --config <cfg> --grant <g> --confirm

# 4. Kiểm tra store
node memory/src/manage.mjs verify --config <cfg>

# 5. Chỉ khi đó mới khởi động MCP readonly
node memory/src/server.mjs --config <cfg>
```

Hệ quả cần nhớ:

- Bỏ bước `reindex` ⇒ `memory_search` không có hit dù dữ liệu đã nằm trong DB.
- `import` cũng không reindex; archive ghi chú rõ phải "reindex derived data separately
  afterward".
- `reindex` là mutation (cần `--confirm`) và cần `allowIngest`; nó **không** cần
  `allowRead`.
- **Giới hạn đã biết:** link dẫn xuất của một revision đã hết hạn vẫn nằm trong bảng
  `links` cho tới khi `prune`/`forget` dọn; chúng **không đọc được** qua `listLinks`
  (chỉ trả revision còn active, chưa hết hạn, chưa tombstone) nhưng vẫn chiếm chỗ trong
  store. Đây là hành vi hiện tại, không phải cam kết dọn tự động.

### 2.6 Ý nghĩa `maxChars` (không phải token, không phải byte wire)

`maxChars` là ngân sách cho **toàn bộ payload JSON đã serialize**, đo bằng **UTF-16 code
unit** — không phải token của model, không phải byte vật lý trên dây, và **không** tính
framing JSON-RPC. Cụ thể:

- `search`: `budgetResults()` tính `JSON.stringify(response).length` (độ dài chuỗi UTF-16)
  và dừng thêm kết quả khi vượt `maxChars`; nếu không vừa nổi một kết quả ⇒
  `E_OUTPUT_TOO_SMALL`.
- `get`: phân trang text theo UTF-16 code unit, cắt tại biên code point, trả
  `nextOffset` thực tế; metadata cố định cộng một đơn vị nội dung tối thiểu không vừa ⇒
  `E_OUTPUT_TOO_SMALL`.
- Vì vậy cùng một `maxChars` có thể chứa ít ký tự tiếng Việt hơn tiếng Anh (ký tự ngoài
  BMP chiếm 2 code unit), và không thể suy ra số token.

### 2.7 File cấu hình: chỉ các khoá có thật

Ví dụ dưới đây được **chạy qua `validateConfig()` thật** và pass; không có khoá tự chế.
Tập khoá hợp lệ lấy từ `memory/src/config.mjs`.

```json
{
  "version": 1,
  "persistence": {
    "enabled": true,
    "path": null,
    "allowCustomPath": false,
    "plaintextConsent": {
      "accepted": true,
      "version": 1,
      "acceptedAt": 1762300000000
    },
    "maxStoreBytes": 536870912
  },
  "mcp": {
    "grantId": "grant-docs-example"
  },
  "grants": [
    {
      "grantId": "grant-docs-example",
      "workspaceId": "workspace-demo",
      "browserInstanceId": "browser-main",
      "originScope": "https://example.com",
      "label": "Example docs grant",
      "allowRead": true,
      "allowIngest": true,
      "allowExport": false,
      "retentionDays": 30,
      "maxCaptures": 1000,
      "maxBytes": 67108864,
      "expiresAt": null
    }
  ]
}
```

Quy tắc đã kiểm:

- `version` phải đúng `1`.
- Chỉ 4 khoá gốc: `version`, `persistence`, `mcp`, `grants`; khoá lạ ⇒
  `E_CONFIG config contains an unsupported property.`
- `persistence.enabled: true` **bắt buộc** `plaintextConsent.accepted === true` và
  `version === 1`, nếu không ⇒
  `E_CONFIG config.persistence requires plaintext consent version 1.`
- `persistence.path` chỉ được khác `null` khi `allowCustomPath: true`.
- `mcp.grantId` phải trỏ tới một grant có thật, nếu không ⇒
  `E_CONFIG config.mcp.grantId must reference a configured grant.`
- `originScope` phải là origin chính xác (`https://example.com`), không path/query/
  fragment/credential.
- `expiresAt` là mốc thời gian số hoặc `null`; grant hết hạn trả `E_GRANT_EXPIRED`.
- Mặc định khi thiếu: `retentionDays 30`, `maxCaptures 1000`, `maxBytes 64 MiB`,
  `maxStoreBytes 512 MiB`; quyền mặc định là `false` cho cả ba `allow*`.

**Khuyến nghị an toàn:** để `path: null` và `allowCustomPath: false` để dùng
`LOCALAPPDATA`. Chỉ đặt đường dẫn riêng khi thực sự cần, và nhớ rằng file DB là plaintext.

---

## 3. MCP companion (chỉ đọc)

### 3.1 Yêu cầu phiên bản và cài đặt

- Node: `>=24.18.0 <25` (`memory/package.json` → `engines`). Máy đã kiểm: v24.18.0.
- SDK pin đúng `@modelcontextprotocol/sdk` **1.32.2**, không dùng `zod` trực tiếp.
- Cài không chạy script:

```bash
npm ci --prefix memory --ignore-scripts
```

### 3.2 Chạy server

```bash
node memory/src/server.mjs --config C:\path\to\web-memory.config.json
```

- Thiếu `--config` ⇒ lỗi `E_ARGS`, exit 2. Lỗi khởi động ⇒ exit 2; EOF sạch ⇒ exit 0.
- Server mở store **readonly** (`mode: 'readonly'`, `create: false`), bind đúng
  `config.mcp.grantId`, và không nhận grant/namespace/path/SQL/browser/ingest từ client.

### 3.3 Đúng ba tool

| Tool | Input | Ghi chú |
|---|---|---|
| `memory_search` | `query` (bắt buộc), `limit`, `offset`, `maxChars` | `additionalProperties:false` |
| `memory_get` | `kind` (`capture`/`revision`/`chunk`), `id`, `offset`, `maxChars` | capture chỉ trả metadata |
| `memory_status` | không tham số | hoạt động cả sau revoke/hết hạn |

Schema chặt: `query` ≤ 2048 ký tự; `limit` 1..50; `offset` 0..1000 (chỉ **search**);
`maxChars` search 1024..32768, record 256..32768. Với `memory_get`, `offset` là **UTF-16
code unit** trong text của record, chỉ cần là số nguyên an toàn không âm và ≤ độ dài text
thực tế — **không** áp trần 1000 như search; `maxChars` đo payload JSON serialize theo
UTF-16 code unit (§2.6), không phải token.

Tool lạ hoặc tham số sai ⇒ `InvalidParams` tĩnh của SDK. Lỗi nghiệp vụ ⇒ `isError: true`
với **structured nhỏ đúng 3 khoá** `code`/`message`/`hint` đã redact; **marker untrusted
xuất hiện trước** khi áp ngân sách JSON đầy đủ; thành công trả **một text block JSON duy
nhất**, không lặp qua `structuredContent`. Không có resource/prompt/sampling/logging
capability.

### 3.4 Stanza IDE minh hoạ (không sửa file cấu hình thật của người dùng)

Dưới đây là **mẫu chung**, không phải cấu hình đang dùng trên máy này. Tên khoá
(`mcpServers`) phụ thuộc IDE; hãy đối chiếu tài liệu của IDE bạn dùng.

```json
{
  "mcpServers": {
    "web-memory": {
      "command": "node",
      "args": [
        "C:\\path\\to\\repo\\memory\\src\\server.mjs",
        "--config",
        "C:\\path\\to\\web-memory.config.json"
      ]
    }
  }
}
```

Source server đã được tích hợp vào canonical: `memory/src/server.mjs`. Không cần mượn
worktree WM09 riêng nữa; nếu cần đối chiếu lịch sử thì nhánh WM09 là read-only.

---

## 4. Bằng chứng hiện tại

Các số dưới đây là **đo của root/coordinator**, ghi lại nguyên trạng. Tài liệu này không
tự chạy lại và không tự mở rộng phạm vi.

### 4.1 Candidate tích hợp đã kiểm chứng

| Hạng mục | Kết quả | Bằng chứng |
|---|---|---|
| Memory suite | **434 pass, 0 fail, 0 skip** | root chạy npm --prefix memory test trên candidate MCP + eval |
| Core tests | **1018 pass** | gate tại 2026-11-05T10:34:08.816Z |
| Gate | **13/13** | gồm real bridge Origin/token rejection |
| Contract | **96 tool browser**, 96 action, 3 view đồng bộ | API snapshot không đổi; 3 tool memory là companion riêng |
| Size budget | lib gzip 361.9KB/362KB; legacy 177.4KB/178KB | không nâng budget hoặc sửa lib |
| Graph AST | **3730 node / 9936 edge / 129 community** | graphify update sau slice eval; SQL parser không có, schema đã đọc trực tiếp |
| Nguồn | **0034af2**, sau MCP **862c5ce** | commit cục bộ, runtime hash khớp nội dung đã kiểm thử |

Core gate chạy ngay trước commit nguồn; source không đổi sau các kiểm tra. Memory
nằm ngoài glob test/**/*.test.mjs của core, nên hai suite được chạy riêng. Không
cộng tổng của các nhánh worker để tạo số kiểm thử. Graph là công cụ phát triển;
không phải bằng chứng web graph đã có ranking. Tên community tự gán theo hub,
không có lượt LLM label mới.

### 4.2 WM09 đã PASS độc lập

- Kết quả review độc lập: **PASS**.
- SHA-256 của `memory/src/server.mjs`: `82488cbc1e358e3c4a6229374f46a4134e9fbc48bda8a833e0925616a9c79653`.
- Root đã **tích hợp 6 file** vào canonical; `npm --prefix memory test` cho **434/434**.
- Hành vi đã xác nhận: đúng **3 tool readonly**; **marker untrusted xuất hiện trước** khi
  áp ngân sách JSON đầy đủ; kết quả thành công là **một text block JSON duy nhất**,
  không lặp nội dung qua `structuredContent`; lỗi trả **structured nhỏ 3 khoá**
  (`code`/`message`/`hint`); tham số sai ⇒ `InvalidParams` tĩnh.

### 4.3 WM10 đã PASS review

- Review **PASS** cho toàn bộ semantic slice WM00-WM10.
- Harness đã review: SHA-256
  `581e9a22183e4f55c1e2c4661e76744b4501308887165674f223095c05673ba8`.
- Harness cuối: SHA-256
  `66dddb0005af8571796985cf767334455c8cb7d3362f5c54a02548e7b48fa691`; khác bản review
  **đúng một dòng comment đã bị xoá**, preimage chính xác đã được xác minh.
- Test harness: SHA-256
  `af0c84f9f7193362e7136384f9fcb04a9eb0cd4428f3e9d23aee619f4c57dd9a`; corpus
  `341ed247…70bda` **không đổi**.
- Kết quả metric thật ở §9.3-§9.5.

### 4.4 Mức bằng chứng live

- Coordinator đã quan sát capture thật trên **tab scratch loopback thuộc sở hữu**:
  619 capture `complete`, **247/619** `partial`, navigation race ⇒ 0 cache write,
  abort/close đúng một lần.
- Đây là **smoke test trên fixture loopback**, không phải tích hợp tài khoản production.
- **Chưa** chạy trên trang thật của người dùng, **chưa** chạy runtime upstream nào,
  **chưa** có bằng chứng relay production với extension trên dữ liệu người dùng.


---

## 5. Ma trận 14 repo: đã áp dụng gì, còn thiếu gì

Nguồn: `docs/REPO-CAPABILITY-AUDIT.md` §1 và `docs/REPO-FEATURE-BACKLOG.md` §10, HEAD
lấy chính xác từ `D:\repo\REPOSITORIES.json`. Đây là đối chiếu **năng lực** ở mức
**entrypoint/module được chọn**, không phải so sánh chất lượng và **không** phải bằng
chứng copy code. Audit là **static, một phần, không exhaustive**, không kiểm tra toàn bộ
feature/source/runtime; "tương tự" không có nghĩa là sao chép và ảnh hưởng lịch sử là
`unproven`.

| # | Repo (HEAD pin, link README) | Nhóm năng lực | File nội bộ tương tự | Còn thiếu |
|---:|---|---|---|---|
| 1 | [OpenSelena/omniget](https://github.com/OpenSelena/omniget/blob/b4c733f5a8a699634845e445fc8f162acde547c9/README.md) `b4c733f5` | Extension phát hiện + bàn giao; cookie theo danh sách domain khai báo | `lib/downloads.js`, `lib/tools-extras.js` (`downloads`) | Thiếu **engine tải và handoff sang tiến trình ngoài**; chỉ theo dõi download, không đọc nội dung file, không hàng đợi đa site. License GPL-3.0 được đánh giá **riêng theo component** nếu có ý định tái dùng code |
| 2 | [Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach/blob/c62128afe64c9bb624360d683db6036502535a3a/README.md) `c62128af` | Định tuyến nhiều backend, fallback public-first | `lib/errors.js` (envelope + hint) | Không có router đa backend; không nhãn `contentScope`/`scanExhaustive` |
| 3 | [browser-use/browser-use](https://github.com/browser-use/browser-use/blob/b49a68e4060acb226da8f784194fef301c53a6d7/README.md) `b49a68e4` | Cây DOM rút gọn, bbox containment, selector map | `lib/snapshot.js`, `lib/refs.js`, `lib/ax.js` | Không prune theo bbox; không node ảo select/combobox |
| 4 | [vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop/blob/53e072dc6e2024e29d80b31b58065aa36be1900f/README.md) `53e072dc` | Điều khiển desktop/AX thật | — | `not-implemented`; cần tiến trình host riêng |
| 5 | [Tencent/BrowserSkill](https://github.com/Tencent/BrowserSkill/blob/c4524427981f26238295a5a93bd8ec00e7951133/README.md) `c4524427` | Observation có cursor, borrow/return tab, scope user/agent | `lib/snapshot.js` (offset), `lib/leases.js` | Không có store cursor + `view`; lease chỉ advisory, không move tab |
| 6 | [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser/blob/6682da310c75bed8af340b39cc10b7f71bded155/README.md) `6682da31` | Ref theo document, render tree, diff | `lib/axcache.js`, `lib/perception.js`, `lib/snapshot.js` | Không có unified diff text; không `RoleNameTracker` cảnh báo trùng `role+name` |
| 7 | [steel-dev/steel-browser](https://github.com/steel-dev/steel-browser/blob/d86cc79917f53e00c7158cd639781b944354d06c/README.md) `d86cc799` | Request interception, session lifecycle | `lib/tools.js` (`network block`), `lib/cdp.js` | Không chặn `file://` như invariant; không block image/media/css |
| 8 | [browserbase/stagehand](https://github.com/browserbase/stagehand/blob/5a5b48acfadf637f2243233745fc5fc277b89b34/README.md) `5a5b48ac` | Tách cache sau transport interface | `lib/axcache.js` | Cache tree TTL 30s, không phải content-addressed cache |
| 9 | [unclecode/crawl4ai](https://github.com/unclecode/crawl4ai/blob/cae74b203a33994f7e13b9052c3b0d5c93daa0e6/README.md) `cae74b20` | Markdown cho LLM; BM25 over nội dung | `lib/tools/inspect.js` (`read_text`); `memory/src/search.mjs` (FTS5/BM25 VN/EN); `memory/src/chunks.mjs` | **Đã có** BM25/FTS5 lexical trên chunk nguồn. **Chưa có**: crawl thích ứng đa trang, LLM content filter/pruning, citation dạng `⟨n⟩` + References |
| 10 | [Skyvern-AI/skyvern](https://github.com/Skyvern-AI/skyvern/blob/08aba256bc51f33487ea58e4e9b41d8476a8fc8d/README.md) `08aba256` | Cache extraction theo nội dung, validate như tool riêng | `lib/tools-assert.js` (`assert`) | Cache byte TTL không phải content-addressed; không miss taxonomy/hit-rate |
| 11 | [microsoft/UFO](https://github.com/microsoft/UFO/blob/eae3c0a8d168c47cb10df0652e293e092eda1078/README.md) `eae3c0a8` | Điều phối task DAG đa thiết bị | — | `planned`; **deferred chờ ADR multi-device**, không phải quyết định "không cần" |
| 12 | [simular-ai/Agent-S](https://github.com/simular-ai/Agent-S/blob/0fff0e634869dab72027435b4586e62300185d41/README.md) `0fff0e63` | Grounding tách khỏi worker; hành vi giống người | `lib/human/*` (9 file), `lib/tools/pointer.js` | `applied-conceptual`, viết lại chứ không port; không "evolve interface", không nhúng agent loop |
| 13 | [OpenInterpreter/open-interpreter](https://github.com/OpenInterpreter/open-interpreter/blob/f12ce327eeee679d2f2f22ce23018b0db9ae092f/README.md) `f12ce327` | Confirm gate, exec policy, approval | `lib/policy.js`, `lib/tools-trace.js` | Không có approval cache; không `effect_state` khi timeout |
| 14 | [microsoft/OmniParser](https://github.com/microsoft/OmniParser/blob/354021201345a96178360b28733573e27269f2de/README.md) `35402120` | Vision grounding (detect + caption + NMS) | `lib/captcha/som.mjs` (chỉ captcha) | `not-implemented`; vision toàn trang cần companion + weights |

Bổ sung ngoài 14 repo: [Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify/blob/59b5ab1151e031fb42e39cfc9a50bf96f2d57ae0/README.md)
và [DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp/blob/e0c7a1da6c067149716afad5a06f2465c114840d/README.md)
là **devtooling của quá trình phát triển**, không phải web graph nhúng trong sản phẩm.
Chúng được dùng để tra cứu cấu trúc code/docs khi làm việc, không tham gia runtime Web
Memory.

Những dòng từng `missing` và trạng thái **hiện tại**:

- **BM25/retrieval trong memory**: trước đây thiếu, **nay đã có** (`memory/src/search.mjs`
  FTS5/BM25 VN/EN + `memory/src/chunks.mjs`). Ghi nhận lịch sử, không còn là khoảng trống.
- **Memory chưa persist**: đúng ở V1 RAM-cache, **không còn đúng** sau WM04 (SQLite).
- Vẫn còn: ambiguity-stop khi self-heal (`healSelector` chọn top-1, không so top-2),
  skill pack drift (ghi "47 tool"/"v4.5" trong khi thực tế 96 tool), chưa có eval chống
  prompt injection end-to-end, **chưa có benchmark retrieval chính thức** (xem §9.7 — đã có
  eval nội bộ nhưng không phải benchmark), một số nhánh `E_*` thiếu `hint`.

---

## 6. Thu thập nguồn tham chiếu

Nguồn sự thật: `D:\repo\REPOSITORIES.json` (sinh `2026-11-04T21:08:52Z`), hiện 38 repo cha.

- Toàn bộ shallow `depth=1`, single-branch; `GIT_LFS_SKIP_SMUDGE=1` (không tải LFS).
- **37/38** worktree sạch. `morluto/rea` dirty vì `third_party/unblob` là **gitlink chưa
  checkout xong** — HEAD commit không đổi, `core.protectNTFS` không bị tắt.
- **9 submodule cấp 1**, 8/9 checkout đúng pinned gitlink (unblob là ca fail).
- **7 nested submodule** `chromium.googlesource.com`: 7/7 đúng pinned.
- Nội dung unblob pinned được giữ nguyên byte trong
  `D:\repo\unblob-1fcc7a0a-source.tar`:
  - 5.427.200 byte, SHA-256 `1661E27582B46B902DD4816B51FFD603D2F45CE73D63B0AE019A8B927F3ACEEC`.
  - Kiểm từng blob: SHA1(`blob <len>\0<payload>`) cho **3086/3086** regular file +
    symlink so với `git ls-tree` ⇒ 0 mismatch, 0 CRLF-explained, 0 member lạ
    (`EXACT_BYTE_OK`).
- **Không** cài, không build, không chạy script, không tải weights, không lấy full
  history, không chạy lại benchmark/SOTA của upstream.

### 6.1 Nhóm nguồn bổ sung

| Nhóm | Repo |
|---|---|
| Audit gốc 14 | omniget, Agent-Reach, browser-use, agent-desktop, BrowserSkill, agent-browser, steel-browser, stagehand, crawl4ai, skyvern, UFO, Agent-S, open-interpreter, OmniParser |
| Devtooling | graphify, codebase-memory-mcp |
| MCP/browser tham chiếu | markitdown, chrome-devtools-mcp, playwright-mcp, graphiti, mem0, Scrapling, agentdojo, BrowserGym |
| Eval/benchmark | webarena, beir, musique, ALCE |
| Reverse engineering | js-reverse-mcp, jshookmcp, anything-analyzer, rever-browser, codex-browser-bridge, awesome-reverse-engineered, rea |
| Bổ sung sau (AIDev) | claude-mem, security-audit-skill, worktrunk |

---

## 7. Reverse engineering và license

### 7.1 Công cụ đã dùng

Đã gọi skill `reverse-engineer-anything` và tra index `find-reverse-engineered`. Các repo
này **có source sẵn**, nên việc áp dụng là **đọc một số module/entrypoint được chọn** rồi
đối chiếu hành vi — **không** phải audit toàn bộ source và **không** phải "đọc source đầy
đủ" theo nghĩa bao quát mọi nhánh. **Không** có tuyên bố "đã reverse binary": source có
sẵn thì không cần, và không được phép giả vờ đã dịch ngược binary.

### 7.2 License theo component

| Component | License quan sát | Ghi chú |
|---|---|---|
| OmniParser | **CC BY 4.0** ở file `LICENSE` (README badge ghi MIT) | Mâu thuẫn chưa giải quyết; license của **weights chưa kiểm tra** |
| graphify | Apache-2.0 + `LICENSE-MIT` + `NOTICE` | Dùng như tooling; giữ nguyên MIT component + NOTICE |
| jshookmcp, skyvern | **AGPL-3.0** | Chưa quyết định nhúng; ý tưởng không bị loại chỉ vì AGPL |

Nguyên tắc: đánh giá **theo từng thành phần**, không kết luận "AGPL không dùng được"
hay "CC BY không tương thích". Với các mục được đề xuất, hướng là **viết lại từ mô tả
hành vi**, không copy file.

---

## 8. Những gì hoãn có chủ đích

Các năng lực sau **không** có trong V1 và không được tính là "đã xong":

- Điều khiển desktop/OS, vision/OCR toàn trang, weights.
- Media full suite (record MP4), cloud fleet, durable workflow engine.
- Auto-crawl, graph boost, multi-hop reasoning, summary/entity/embedding.
- Bảo đảm stealth/CAPTCHA.

### 8.1 Backlog core B1-B11

B1-B11 là **backlog tương lai**, chưa được duyệt để code. Điều kiện tiên quyết bắt buộc
cho **toàn bộ** B1-B11:

1. **Ngân sách kích thước**: baseline gốc còn **43 byte** gzip và **583 byte** legacy JS.
2. **API guard**: `check-public-api` phải xanh với mọi thay đổi bề mặt tool/schema.

Không có ngoại lệ "nhỏ nên bỏ qua". Bốn mục **B4, B6, B9, B10** cần **ADR riêng** trước
khi triển khai (network resource type, approval cache, tab borrow/return,
content-addressed extraction cache).

---

## 9. Eval: cái gì có, cái gì chưa

### 9.1 Đã có

- Corpus ở **root repo**: `bench/web-memory-corpus.jsonl` (không phải `memory/bench/`).
  **52 document tổng hợp**, **28 family**, **26 tiếng Việt + 26 tiếng Anh**.
  SHA-256 đã freeze:
  `341ed247632df0b5ac139f532e8de63b1f4c8c777b486b0b514333bcadf70bda`.
- Mỗi document có **12 khoá**: `type`, `docId`, `family`, `lang`, `title`, `text`,
  `sourceUrl`, `observedAt`, `coverage`, `extractionScope`, `provenance`, `links`.
  Trường `qrels`/`answer` bị **cấm** trong corpus.
- Harness `bench/web-memory-eval.mjs`: nDCG@10, Recall@10, MRR, bootstrap theo family,
  tách cold ingest và warm query, báo raw n và failure, exit code khác 0 khi fail.
- Contract test của harness pass; toàn bộ slice WM00-WM10 đã qua review **PASS**.

### 9.2 Query/qrels nằm ngoài worktree implementer

Corpus **shipped** không chứa query — điều đó **không** có nghĩa là không có dữ liệu
query. Bộ artifact eval cuối nằm ở thư mục **ổn định, ngoài worktree implementer**:
`D:\repo\_opencode-web-memory-eval-20261105` (16 file, chỉ đọc, không chứa dữ liệu người
dùng). Đây **không** phải một Git clone khác; manifest chính `D:\repo\REPOSITORIES.json`
vẫn là **38 repo Git**.

| Bộ | Số câu | Ngôn ngữ | Family |
|---|---:|---|---:|
| Pilot | 60 | 30 VN + 30 EN | 6 |
| Heldout | 120 | 60 VN + 60 EN | 22 |

Family của pilot và heldout **không giao nhau** (overlap 0). Trong heldout có **12 câu
qrels rỗng** (noRelevant); có **5 câu dùng nguồn cũ** và **7 câu partial** (có overlap).
qrels do **coordinator tự soạn, tổng hợp, gắn ngôn ngữ, dựa trên nguồn chính** — **không**
phải qrels hiệu chuẩn bởi người. Hash seal **không** phải ranh giới kiểm soát truy cập.

### 9.3 Pilot (final)

| Chỉ số | Giá trị |
|---|---|
| Attempted | 60 |
| Scored | 54 |
| noRelevant | 6 |
| Failed | 0 |
| nDCG@10 | 0.9435999180066523 |
| Recall@10 | 1 |
| MRR | 0.9243827160493828 |

### 9.4 Heldout (lần chạy scored đầu tiên)

| Chỉ số | Giá trị |
|---|---|
| Attempted | 120 |
| Scored | 108 |
| noRelevant | 12 |
| Failed | 0 |
| nDCG@10 | 0.9210464497050986 |
| Recall@10 | 0.9907407407407407 (107/108 nguồn chính trong top 10) |
| MRR | 0.8988903586125808 |
| Corpus đã index | 52 document / 52 chunk (toàn bộ corpus) |
| Family heldout | 22 |
| Ngôn ngữ | 60 VI + 60 EN |
| Cold ingest/index | 97.45 ms |
| Warm | p50 0.686 ms, p95 1.041 ms trên 120 query |

Ngưỡng **tuyệt đối** được **freeze trước** lần chạy scored đầu tiên: nDCG ≥ 0.85,
Recall ≥ 0.95, MRR ≥ 0.8, `maxFailures` = 0 ⇒ **PASS**. Đây là **tiêu chí smoke xếp hạng
cục bộ**, **không** phải kết luận non-inferiority so với baseline khác, và **không** phải
chất lượng câu trả lời của model. **Không** có ngưỡng nào được tune lại sau heldout.

Bối cảnh phải đọc kèm: corpus chỉ có **52 document ngắn, mỗi document đúng một chunk**,
28 family và nhiều paraphrase. Heldout 120 câu đến từ **22 family**, nên **không** được
coi 120 câu là 120 mẫu độc lập và **không** được ngoại suy sang quy mô production. 12 câu
`noRelevant` nghĩa là không có nguồn liên quan để chấm ranking, **không** phải bằng chứng
chất lượng câu trả lời. Tất cả observation fixture đều cũ hơn 24 giờ; freshness của web
**không** được revalidate.

Tham số đã pin trong manifest: seed 7, 2000 vòng bootstrap, `maxDocuments` 512,
`maxQueries` 512, `topK` 10, `maxChars` 32768; runtime Node 24.18.0, win32, x64.

### 9.5 Artifact và tính minh bạch của lần chạy

| Artifact | SHA-256 |
|---|---|
| `heldout-manifest.json` | `fc36bdea8721a6d3cd890133045d73b0cb27791a740ed4c5d1ed8422f0d8a963` |
| `heldout-report.json` | `58a46c05c5968db02f443fa5ae5a8341717d78ac4dbd2adda8243e33c18de6f2` |
| `freeze-v2.json` | `d21a34e118978434471c40567a2ec5101d19edc3a14f90943a9c31de625b1b43` |
| harness cuối | `66dddb0005af8571796985cf767334455c8cb7d3362f5c54a02548e7b48fa691` |

`freeze-v2.json` được seal lúc **10:27:24Z**, **trước** lần chạy scored thực tế.

Một chi tiết minh bạch: lần gọi CLI **đầu tiên** thất bại **ở bước preflight** vì file
ngưỡng do root soạn dùng CRLF trong khi định dạng yêu cầu LF. Không có query nào được đọc
và không có indexing nào xảy ra. File sai, output rỗng và freeze cũ được **giữ nguyên**;
bản copy LF với **đúng 4 giá trị số như cũ**, không tuning, rồi mới chạy. Log ghi **1 lần
từ chối preflight + 1 lần chạy scored**.

### 9.6 Cách tái lập (từ root repo, không tự tạo thư mục)

```bash
node bench/web-memory-eval.mjs --report \
  --queries D:\repo\_opencode-web-memory-eval-20261105\heldout.jsonl \
  --thresholds D:\repo\_opencode-web-memory-eval-20261105\thresholds.json \
  --manifest D:\repo\_opencode-web-memory-eval-20261105\heldout-manifest.json \
  --store-root <existing-owned-temp-parent>
```

Yêu cầu: JSON **LF**, đúng runtime/settings đã pin; `--store-root` phải là thư mục cha
**đã tồn tại** do bạn sở hữu — công cụ **không** tự `mkdir`. Manifest khác runtime hoặc
khác setting sẽ bị **từ chối**, không được sửa manifest để "tái lập" cho vừa.

### 9.7 Vẫn chưa có (không được suy ra)

- **Không có benchmark chính thức** (BEIR/MuSiQue/ALCE/BrowserGym/WebArena), không phải
  leaderboard, không được chứng nhận; đây là **subset tổng hợp tự adapt**.
- **Không có % tiết kiệm token**, không có token usage của provider, không có đánh giá
  chất lượng câu trả lời, không có kiểm chứng citation, không có model judgement.
- **Không** có 5 lần chạy paired theo model, **không** có confidence interval tương đối,
  **không** có kết luận so sánh giữa các điều kiện.
- Graph boost, multi-hop, LLM summary/entity/embedding, vision, OS/desktop, media, cloud
  fleet: **chưa triển khai** và không được đo.
- Fulltext/cache-only là điều kiện **không xếp hạng**; graph là `unsupported`, nên không
  được so nDCG với sparse.
- **Không** được coi 180 câu hỏi là 180 mẫu độc lập: chúng là **paraphrase theo family**
  (6 + 22 family, không giao nhau).
- **Không** được coi `noRelevant`/qrels rỗng là bằng chứng chất lượng câu trả lời; 12 câu
  đó chỉ không có nguồn liên quan để chấm ranking.
- Corpus chỉ **52 document ngắn, mỗi document một chunk**, vài family và nhiều paraphrase
  ⇒ **không đại diện cho quy mô production**.
- Thời gian đo trên **một host snapshot**; không phải tuyên bố so sánh hiệu năng tương đối.

---

## 10. Rollback và giới hạn của rollback

Cách rollback an toàn: **tắt companion trước, giữ nguyên DB**.

- Tắt flag/không chạy server ⇒ extension và 96 tool cũ chạy bình thường. Không có thay
  đổi quyền extension nào để hoàn tác.
- **Không** xoá DB, không reset `main`, không `git reset --hard`, không xoá tree của
  người khác.
- Xoá code không xoá dữ liệu.

Giới hạn phải nói rõ:

- Tombstone/ledger của WM05 nằm **trong SQLite**, không phải bằng chứng rollback bên
  ngoài. Khôi phục một bản backup raw SQLite cũ **có thể làm sống lại dữ liệu** đã forget.
- `forget` là **quên logic** (ẩn khỏi đọc/ghi + tombstone), **không** phải xoá vật lý
  mọi byte trên SSD/backup.
- Lưu **plaintext**, không mã hoá. Không tuyên bố encryption.
- **`aclVerified: false`** trên Windows: quyền file được yêu cầu nhưng chưa được xác minh.
- Import là **merge không phá huỷ**, không phải replace; tombstone nguồn có thể chặn
  toàn bộ import (`E_IMPORT_TOMBSTONE_CONFLICT`) và không bao giờ tự revoke bên nhận.

---

## 11. Retrospective quy trình

Một sai lệch quy trình đã xảy ra ở WM07: worker dùng `git stash pop` và `git reset --hard`
trong lúc làm task. Đây là vi phạm giao thức worktree (không revert/thay đổi trạng thái
của người khác).

Kiểm tra lại sau sự cố:

- 796 hash file được bảo vệ **không đổi**.
- `lib/ws-client.js` giữ nguyên SHA-256
  `315c962382bbf890ccf5843f6d6fe6de24ed951e73a4daf1cf1fddd207098efa`.
- Stash có sẵn từ trước vẫn còn: `cc0368a04e39f8bd5db2767a7f51ae8391099e1c`.
- **Không quan sát thấy mất mát** dữ liệu không liên quan.

Bài học áp dụng: không dùng `stash pop`/`reset --hard` trong worktree chia sẻ; mọi thao
tác phá huỷ phải dừng lại và báo coordinator.

---

## 12. Trạng thái và việc còn lại

### 12.1 Candidate V1: kỹ thuật đã hoàn tất

Toàn bộ semantic slice **WM00-WM10 đã review PASS**, và root đã tích hợp MCP + eval:
`npm --prefix memory test` cho **434/434, 0 skip**. Các mục từng pending và nay **đã
đóng**:

- `productionIndexer` / `reindex` wiring — xác minh độc lập với child CLI thật.
- MCP companion WM09 — review PASS, server SHA `82488cbc…c79653`.
- WM10 eval — review PASS, harness `66dddb00…8fa691`, đúng một dòng comment khác bản review.
- Cách đếm family pilot/heldout (6 và 22, overlap 0).

Web Memory V1 **không còn hạng mục kỹ thuật nào đang chờ** trong phạm vi candidate V1.

### 12.2 Trạng thái tích hợp cuối

Nguồn V1 đã tích hợp tại **0034af2**, sau MCP **862c5ce**, trong worktree riêng;
434 test memory và 13/13 gate (1018 core test) đều xanh. Graph cuối và timestamp ở §4.1.
WM11 đã được root review, kiểm tra các liên kết pinned và đối chiếu cấu hình mẫu.
Main, quyền extension, API browser và thay đổi có sẵn trong lib/ws-client.js không
bị sửa. Không có thao tác push, merge, triển khai hay bật persistence cho dữ liệu
người dùng.

| Slice | Artifact chính | Test hiện tại |
|---|---|---:|
| WM00 | Baseline và manifest 796 file được bảo vệ | hash kiểm tra riêng |
| WM01 | memory/src/cache.mjs | 41 |
| WM02 | memory/bench/relay-probe.mjs | 129 |
| WM03 | memory/src/capture.mjs | 41 |
| WM04 | memory/src/store.mjs | 56 |
| WM05 | memory/src/privacy.mjs + manage.mjs | 47 |
| WM06 | memory/src/chunks.mjs | 42 |
| WM07 | memory/src/search.mjs | 15 |
| WM08 | memory/src/links.mjs | 31 |
| WM09 | memory/src/server.mjs | 11 |
| WM10 | bench/web-memory-eval.mjs | 21 |
| WM11 | docs/WEB-MEMORY.md | review tài liệu / 16 pinned README link hợp lệ |

Các dòng tool core tương tự upstream trong §5 mô tả tính năng đã tồn tại ở baseline,
không phải code mới port trong đợt này. Phần mới của đợt này là memory/**, hai artifact
bench/web-memory* và tài liệu. Chỉ mục Graphify/CBM phục vụ phát triển; SDK MCP 1.32.2
là dependency runtime trực tiếp của companion.

### 12.3 Việc thực sự còn lại — nằm ngoài V1

Đây **không** phải pending của V1; đây là công việc tương lai, chưa được duyệt:

| Hạng mục | Vì sao ngoài V1 |
|---|---|
| License OmniParser (weights) + đánh giá AGPL theo component | Quyết định pháp lý trước khi tái dùng code/model |
| Live relay production với extension trên dữ liệu người dùng | V1 chỉ smoke trên loopback scratch |
| Ngân sách 43 byte + 583 byte và API guard trước B1-B11 | Backlog core chưa được duyệt |
| ADR multi-device (UFO/B9) | Deferred, cần thiết kế riêng |
| Benchmark chính thức, token saving, citation, model usage, 5 paired runs | Chưa đo, không được suy ra từ §9 |

---

## 13. Bàn giao

- Nguồn candidate: feat/web-memory-complete, code commit 0034af2; companion mặc định tắt.
- Kiểm chứng: 434 memory test, 1018 core test, 13/13 gate, API browser 96 tool giữ nguyên.
- Báo cáo từng repo: §5 và hai audit được dẫn; đây là khảo sát tĩnh có giới hạn, không phải feature parity.
- Bằng chứng eval: [README](D:/repo/_opencode-web-memory-eval-20261105/README.md),
  [heldout report](D:/repo/_opencode-web-memory-eval-20261105/heldout-report.json),
  [manifest](D:/repo/_opencode-web-memory-eval-20261105/artifact-manifest.json).
- Còn ngoài V1: desktop/vision/media/cloud, auto-crawl/graph boost/multihop, benchmark
  model/citation/token, quyền dùng weights và các ADR/backlog core ở §12.3.
- Rollback: dừng companion, giữ DB; không phục hồi backup raw cũ để giả vờ đã tôn trọng forget.

