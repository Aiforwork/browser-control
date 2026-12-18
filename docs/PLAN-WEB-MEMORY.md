# Kế hoạch Web Memory để duyệt trước khi code

Ngày: 04/11/2026. Trạng thái: DRAFT FOR USER APPROVAL. Chưa có tính năng Web Memory được triển khai.
Điều phối: Codex; thiết kế: Paseo Deep; phản biện quy trình/eval: Paseo Balanced. Coordinator không viết mã sản phẩm.

## 1. Quyết định đề xuất

- Ưu tiên bộ nhớ web: lưu nội dung đã đọc có nguồn/phiên bản, tìm đoạn cần thiết, rồi nối các trang liên quan. Desktop/media/mobile giữ trong roadmap sau.
- V1 là host companion tùy chọn, default off; không thay đường đọc/điều khiển browser hiện có. Học mô hình graph và truy xuất của Graphify/codebase-memory, không nhúng toàn bộ hai runtime vào MV3.
- Bắt đầu bằng cache RAM với fixture; chỉ mở persistence, browser relay, MCP và crawl sau các checkpoint riêng. Phê duyệt kế hoạch không tự cấp quyền đọc/lưu mọi trang đăng nhập.

## 2. Baseline do coordinator tự kiểm chứng

Baseline gốc: main tại 1e91dc9ea0676c052cc466e5a055b41f56d9eb7c, package 2.41.0, Node v24.18.0/npm 11.18.0.
Working tree có thay đổi sẵn: lib/ws-client.js. SHA-256: 315c962382bbf890ccf5843f6d6fe6de24ed951e73a4daf1cf1fddd207098efa.
npm test: 1018 pass, 0 fail, 0 skip. node scripts/gate.mjs --json: 13/13, 96 backend tools, registry 70 vai trò.
Theo đúng cách nén của gate: total lib 370645/370688 byte gzip, còn 43 byte; legacy JS còn 583 byte.
Đây là baseline working tree có thay đổi sẵn, không phải chứng minh một release sạch. Trước code phải pin baseline sạch và chạy lại trên candidate; không reset/stash/revert file của người khác.
Các số 12 gate/37 agent/318 hoặc 427 test trong tài liệu cũ là lịch sử. Không dùng chúng để báo kết quả hiện tại.
Gate xanh chứng minh các kiểm tra hiện có; chưa chứng minh tính đúng của Web Memory hay kết quả đọc browser thật.

## 3. Ranh giới để giữ extension ổn định

Trong V1, mọi file hiện có là read-only; ngoại lệ tài liệu kế hoạch được nêu riêng. Chỉ được thêm/sửa đúng các path của task được giao trong memory/ và bench/ mới.
Bảo vệ đặc biệt: lib/**, background.js, popup.*, manifest.json, mcp/**, package*.json ở root, scripts/**, agents/**, program/**, .github/**, docs/public-api.json và assets/icon hiện có.
Không đổi quyền, websocket/protocol hiện tại, ref/backendNodeId, client isolation, actionability, dialog, lease, focus hoặc retry. Không nâng size budget, xóa test, thêm skip, cập nhật snapshot API hàng loạt để làm xanh gate.
Không sửa trực tiếp main. Mỗi task một branch/worktree, base SHA ghi rõ; một file một writer. Tối đa hai worker active khi phần việc độc lập; file schema/store/contract luôn serial.
Tối đa hai lane tương lai: MEM-A triển khai một slice; MEM-B QA/review hoặc harness có path riêng. Không tự thêm vai trò vào registry 70 agent.
Worker không push, mở PR hay merge. Coordinator đọc diff và tự chạy acceptance; mọi publish/merge phải theo phạm vi được người dùng cho phép sau đó.
Không hứa không thể regression. Cơ chế giảm rủi ro là cách ly runtime, scope nhỏ, flag off, kiểm chứng độc lập và rollback đã thử.

## 4. Thiết kế dữ liệu và niềm tin

Extension tiếp tục thu thập qua CDP hiện có. Host companion quản lý cache/index và phục vụ truy vấn. Đường relay chỉ là ứng viên, phải qua spike trước khi kết nối; tên hello tự khai không chứng minh quyền.
Graphify dùng cho kiến trúc code/docs; codebase-memory dùng symbol/call graph/coverage trong phát triển. Web graph là schema riêng, ban đầu chỉ có liên kết quan sát được và provenance; chưa tuyên bố tương thích export Graphify.
Bản nguồn bất biến: captureId, exactText, source URL được xử lý theo chính sách bí mật, observedAt, revision digest, extraction scope, coverage, extractor version và grantId. Không lưu cookie/token/password/form value hoặc log URL có credential.
Mọi offset phải có đơn vị rõ ràng, kiểm thử Unicode tiếng Việt và tái tạo đúng đoạn nguồn. Chunk/summaries/index là dữ liệu dẫn xuất, không thay thế nguồn. Summary/entity inference hoãn; sau này phải ghi inferred và derivedFrom.
clientId/browserId/workspaceId/origin là khóa phân vùng, không phải quyền truy cập. Host cấp grant qua cấu hình tin cậy, kiểm tra quyền trước search/get/status và trước ranking; request không được tự chọn namespace người khác.
Không phát hiện chắc chắn website account hiện tại bằng các quyền sẵn có. V1 chỉ fixture và capture RAM có opt-in của người dùng; không tự suy đoán trang public vì URL trông công khai. Persistent private/account pages chưa được phê duyệt.
Mặc định đề xuất cho RAM: tối đa 64 capture, 8 MiB tổng, 256 KiB/capture, TTL 5 phút; các ngưỡng này là cấu hình dự kiến cần test, không phải bảo đảm chất lượng.
Flag off phải tạo 0 thư mục/DB, 0 bridge connection, 0 capture và không đổi output/read_text/ref cũ. Import module không được tự khởi chạy.
Persistence về sau: SQLite một nguồn sự thật, schema versioned, FTS/edge có thể rebuild. Node runtime/SQLite/FTS5 phải được probe trên runtime mục tiêu, không suy từ máy phát triển. Trước đó chưa chọn dependency mới.
Plaintext storage, ACL thư mục, retention, export, revoke và forget là thiết kế phải được Deep review trước khi bật persistence. Không cam kết encryption đã có. Không export/backup nội dung riêng tư tự động.
Rollback code không xóa dữ liệu. DB không tương thích/hỏng được mở read-only hoặc quarantine; giữ raw có thể cứu và rebuild derived data. Forget/revoke là thao tác riêng, có tombstone để restore không làm sống lại dữ liệu đã quên. Không hứa xóa vật lý mọi byte backup/SSD.

## 5. Freshness, coverage và liên kết

Phải kiểm chứng ngữ nghĩa navigation epoch/generation trong code hiện tại. Snapshot generation có thể thay đổi vì snapshot, không tương đương DOM revision.
Capture dự kiến kiểm tra URL, navigation epoch và digest của hai lần trích xuất có giới hạn; mismatch trả E_CAPTURE_UNSTABLE, không công bố capture đầy đủ. Đây không phải atomic snapshot và không phát hiện được mọi thay đổi trung gian.
Khi truy vấn offline trả observedAt, revision và freshness unknown/stale khi chưa revalidate. TTL không chứng minh website chưa đổi. Nếu yêu cầu thông tin hiện tại mà không revalidate được, không báo fresh.
coverage mô tả phạm vi thật: main frame/loaded text, frame/shadow có hay không; truncated, totalChars nếu biết, nextOffset nếu có. Không có trong cache không chứng minh ngoài web không có.
Đọc link chỉ thu edge sourceRevision -> targetURL kèm anchor/vị trí nguồn; discovered khác visited, link khác semantic dependency. Mọi chunk/edge của revision cũ phải phân biệt rõ.
Crawl sau này cần policy trước khi code: opt-in, origin cụ thể, depth 1/maxPages 5 dự kiến, quota/thời gian/hủy, tab scratch riêng và cleanup đúng tab.
Không host fetch tùy ý trong V1. Điều này không tự giải quyết SSRF: browser vẫn có redirect, DNS, subresource và cookie. Chưa auto-crawl site tùy ý trước khi có policy/evidence; fixture localhost chỉ được phép trong test allowlist riêng.
Nội dung trang/graph luôn là dữ liệu không tin cậy. Không thực thi lệnh hoặc tự thay policy từ nội dung. Sanitizer chỉ hỗ trợ presentation, không phải ranh giới an toàn và không sửa canonical source.
Không dùng memory để click/submit nếu chưa có snapshot browser mới và kiểm tra quyền/actionability hiện có.

## 6. Task nhỏ, file allowlist và checkpoint

Mọi path memory/ và bench/web-memory* dưới đây là PROPOSED-NEW, chưa phải API/file đã triển khai. Tất cả file ngoài từng allowlist bị cấm sửa.
Lệnh mới chỉ là acceptance dự kiến, chưa tồn tại/chưa chạy. Khi chia task thực tế phải freeze command, file list, base SHA, owner và tiêu chí trước khi launch.

| Task | Công việc / tier | File được sửa chính xác | Phụ thuộc / acceptance / rollback |
|---|---|---|---|
| WM00 | Baseline + kiểm chứng scope, coordinator | Không sửa mã; ghi evidence ngoài runtime | Pin clean SHA; npm test và gate; diff/hash file được bảo vệ. Chốt manifest generated graph. Không sửa lỗi ngoài scope. |
| WM01 | Cache RAM nguyên văn, Balanced | memory/src/cache.mjs; memory/test/cache.test.mjs | WM00. node --test memory/test/cache.test.mjs: put/get/evict/TTL/quota, copy không biến dạng, off không side effect. Revert code không chạm DB; RAM hết khi process dừng. |
| WM02 | Đặc tả grant/privacy và spike transport, Deep | memory/bench/relay-probe.mjs; memory/test/relay-probe.test.mjs | WM01. Fake bridge + tab fixture: token/context sai bị từ chối, cleanup đúng tab, không attach nhầm. Nếu relay không đủ quyền/metadata thì dừng thiết kế; không tự sửa MCP chính. |
| WM03 | Capture có provenance, Deep | memory/src/capture.mjs; memory/test/capture.test.mjs; memory/test/fixtures/capture.html | WM02. node --test memory/test/capture.test.mjs; live scratch kiểm URL/epoch/digest, partial, navigation race, đa client và hủy. Chưa persistence. Revert module, giữ đường đọc cũ. |
| WM04 | Persistence SQLite/grant, Deep | memory/src/schema.sql; memory/src/store.mjs; memory/test/store.test.mjs | WM03 + Deep review privacy/retention. Test crash/transaction/quota/ACL/schema incompatibility/cross-grant denial. Không migration kho cũ; flag off không tạo DB. Rollback giữ kho read-only/quarantine. |
| WM05 | Forget/revoke an toàn, Deep | memory/src/privacy.mjs; memory/src/manage.mjs; memory/test/privacy.test.mjs | WM04, chưa bật persistence cho người dùng trước khi WM05 qua. Xóa logic raw+derived, tombstone/reindex/restore không hồi sinh dữ liệu, export theo grant. Revert code không tự restore hay xóa dữ liệu. |
| WM06 | Chunk theo cấu trúc, Balanced | memory/src/chunks.mjs; memory/test/chunks.test.mjs | WM03. Algorithm phải chốt trước launch; test heading/table/Unicode/offset/partial. Rebuild chunks từ raw khi revert. |
| WM07 | Sparse retrieval + budget, Balanced sau design | memory/src/search.mjs; memory/test/search.test.mjs; memory/src/schema.sql | WM04-WM06; schema là shared file, chạy serial với store owner. FTS5/BM25 đã chọn, parameterized query, grant filter trước ranking, stable top-k, VN/EN, empty/negative, output budget rõ. Rebuild index, giữ raw. Nếu phải chọn thuật toán/đổi schema quyền thì route Deep. |
| WM08 | Graph link có nguồn, Balanced sau design | memory/src/links.mjs; memory/test/links.test.mjs | WM03/WM07. Loops/duplicate link/relative URL/fragments/revision stale; không follow link. Rebuild derived edges từ capture. |
| WM09 | Companion MCP riêng, Deep | memory/package.json; memory/package-lock.json; memory/src/server.mjs; memory/test/server.test.mjs | WM05/WM07/WM08. Đề xuất đúng 3 query tool: memory_search/get/status; contract test, deny grant, bounded errors. CLI capture/forget/revoke là stateful, không giả read-only. Không đổi MCP/TOOLS hiện có. Rollback tắt companion. |
| WM10 | Eval/harness, Balanced | bench/web-memory-eval.mjs; bench/web-memory-corpus.jsonl; memory/test/eval-contract.test.mjs | Khởi tạo thiết kế trước WM01; triển khai harness sau contract freeze, chạy cùng mọi slice. Query/answer/qrels heldout không lưu trong corpus file này. Test manifest/metric/failure reporting. Revert harness không sửa acceptance đã freeze. |
| WM11 | Hướng dẫn và retrospective, Fast khi nội dung đã chốt | docs/WEB-MEMORY.md | Sau slice tương ứng. Docs chỉ tả behavior đã kiểm chứng, phân biệt mock/live; rollback docs riêng. Skill mới là task khác khi đủ bằng chứng lặp. |

Chỉ đề xuất duyệt đợt đầu WM00-WM03. WM04 trở đi là roadmap có checkpoint, chưa tự cho phép bật persistence/MCP/crawl.
WM02 là spike unknown/API/data-boundary nên Deep; không route Fast chỉ vì ít file. Deep cho store/privacy không phải chọn "cho an toàn", mà do failure cost dữ liệu.
WM07-WM09/WM10 có path/schema phụ thuộc; không chạy hai writer cùng file. Khi task thực tế chạm 6+ file hoặc cần design mới phải route lại Deep.
Sau code phải chạy graphify update theo skill. Graph artifacts do một owner cập nhật sau từng slice; WM00 freeze danh sách generated paths riêng, review theo nguồn sinh. Không xem graph diff lớn là churn và không mở quyền sửa runtime ngoài task.

## 7. Cách chạy đội agent

Fast = opencode/deploy-fast/deepseek-ai/deepseek-v4.1-flash-1017.
Balanced = opencode/deploy/deepseek-ai/deepseek-v4.1-flash-1017.
Deep = opencode/deploy-deep/deepseek-ai/deepseek-v4.1-flash-1017.
Trước mỗi launch: bốn dòng scope/ambiguity/failure cost/known unknowns; kế hoạch ba bullet; call list_profiles và dùng mode/features đúng profile, không set thinkingOptionId để đổi tier. Implementation build; design/review plan.
Prompt phải có goal, exact allowlist, protected paths, acceptance, base/worktree, no-push, không revert người khác và quy tắc graph-first/coverage.
Hai lần thất bại hoặc lặp: worker mới ở tier kế tiếp, kèm failure log. Deep hai lần không có tier cao hơn: block task, sửa thiết kế/thu hẹp scope, báo bằng chứng; không retry vô hạn hay nới tiêu chí.
Review độc lập logic bình thường dùng Balanced. Review kiến trúc/quyền/dữ liệu dùng Deep và worker khác tác giả trước khi bật phần nhạy cảm. Review hiện tại chưa phải full security/privacy sign-off.
Coordinator tự đọc diff, kiểm tra changed/untracked/rename/delete, path resolved/symlink và protected hash; không dựa vào tự báo "done".

## 8. Eval có nguồn công khai và phù hợp sản phẩm

Không có một chứng nhận quốc tế chung cho feature này. Dùng phương pháp/benchmark đúng phần cần đo:
- BEIR: ranked retrieval, nDCG@10/Recall@k/MRR — https://github.com/beir-cellar/beir
- MuSiQue: câu hỏi cần nối nhiều đoạn/trang và supporting evidence — https://github.com/StonyBrookNLP/musique
- ALCE: correctness và chất lượng citation — https://github.com/princeton-nlp/ALCE
- BrowserGym/WebArena: environment và tác vụ browser end-to-end, bổ sung sau smoke local — https://github.com/ServiceNow/BrowserGym ; https://github.com/web-arena-x/webarena
- AgentDojo: tham khảo test indirect prompt injection, phải đo cả utility và hành vi tool — https://github.com/ethz-spylab/agentdojo

Public subset/adaptation phải ghi rõ custom/adapted subset; không gắn điểm leaderboard hay tuyên bố đã đạt benchmark chính thức. Không cài toàn bộ benchmark framework trong đợt đầu.
Pilot đề xuất 60 câu (30 VN/30 EN) trên corpus fixture/docs hợp pháp, rồi 120 câu heldout cân bằng ngôn ngữ, phân nhóm single-page/multihop/unanswerable/stale/partial. Nêu số document family và phân bổ từng nhóm trong manifest trước chạy.
Các document đánh giá phải có thể index. Chỉ query/answer/qrels/nhãn heldout do QA/coordinator giữ kín ngoài worktree implementer; hash-seal không đồng nghĩa kiểm soát truy cập, không giả vờ hai agent trên cùng host là sandbox bảo mật.
Cùng câu hỏi dịch VN/EN hoặc cùng document family phải cùng split và cùng cụm thống kê để tránh leakage. Không đưa đáp án vào corpus hay summary. Mẫu tài liệu test được đóng băng/hash và có provenance.
Bốn điều kiện: fulltext/no-memory, cache-only, sparse retrieval, sparse+graph. Cùng corpus, quyền truy cập, model, context limit, task budget, prompt framework và phiên bản; thứ tự run được hoán đổi để tránh order effect.
nDCG/Recall chỉ so ranked conditions; fulltext/cache so QA/evidence quality và end-to-end cost/latency. Không đánh giá ranking của một baseline không có rank.
Chạy cold (bao gồm ingest/index) và warm followup riêng; báo total input/output/reasoning tokens nếu provider có, cached/billed tokens riêng, tool calls/retry, CPU/RAM/disk, p50/p95 và thời gian hủy. Thiếu usage thì ghi unknown, không thay bằng chars/4 như số chính xác.
Lặp tối thiểu 5 paired runs cho phần model; thống kê theo query/document family, không coi 5 lần một query là 5 mẫu độc lập. Bootstrap paired 95% CI, đồng thời báo raw n và failure.
Đánh giá citation bằng passage support và human-checked subset; LLM judge là bổ trợ, model/version/prompt được pin và có calibration.
Hard gates: không wrong-target, false success, cross-grant disclosure, mất dữ liệu hay âm thầm trả partial như full trong bộ nghiệm thu; không có regression test thất bại.
Ngưỡng non-inferiority chất lượng và mục tiêu token/latency phải được chốt sau pilot, trước heldout, ghi số cụ thể vào manifest. Chưa đủ dữ liệu để chốt ngưỡng sản phẩm ngay trong lượt plan.
Nếu CI chưa kết luận hoặc graph không tốt hơn sparse thì giữ sparse, ghi inconclusive/không có lợi ích; không thêm graph chỉ vì đã viết xong. Không cam kết phần trăm tiết kiệm trước khi đo.

## 9. Acceptance chung và rollback

Lệnh hiện có, coordinator đã chạy ở baseline: rtk npm test; rtk proxy node scripts/gate.mjs --json.
Lệnh mới dự kiến: rtk proxy node --test "memory/test/*.test.mjs"; rtk proxy node bench/web-memory-eval.mjs --report.
Suite memory nằm ngoài glob test/**/*.test.mjs cũ: phải chạy riêng và bắt exit code; gate cũ xanh không tự chứng minh companion xanh.
Trước chấp nhận mỗi slice: exact scope diff + protected hashes; test đỏ đúng lý do rồi sửa nhỏ; suite mới + suite cũ + 13 gate, không skip; mock/live bằng chứng tách biệt; task browser có live scratch.
Candidate phải có test flag off không tạo dir/DB/kết nối; host chết/mất bridge/hủy giữa chừng; đa client/corpus grant; UTF-8, partial, stale và quota. Không chạy hành động thật trên tài khoản/dữ liệu người dùng để làm eval.
Rollback thử trên bản sao dữ liệu fixture: tắt companion, chứng minh đường cũ chạy bình thường; không reset main, không xóa tree/DB người dùng, không phục hồi dữ liệu đã revoke.
Nếu mở PR/merge sau này phải theo worktree protocol và quyền hiện hành. Lượt lập kế hoạch này không push, commit, PR hay merge.

## 10. Automation, skill và tự cải thiện quy trình

Đã có check-public-api, audit-modules, check-lanes và program-guard. Chúng không cùng phạm vi: agents/lanes.json hardcode 20; program/lanes.json thuộc program khác. Không coi việc một script tồn tại là đã bảo vệ task Web Memory.
WM00 kiểm tra khả năng reuse trước; chỉ đề xuất adapter scope guard nếu gap thực sự lặp lại. Guard policy phải lấy từ baseline/cấu hình coordinator giữ, không tin file allowlist worker tự sửa.
Khi thao tác lặp ít nhất ba lần hoặc cùng lỗi tái diễn: cân nhắc tool deterministic cho scope/evidence/eval report; kiểm thử rename/delete/untracked/path traversal nếu làm guard. Không xây một framework mới chỉ để chạy vài lệnh.
Skill lưu quy trình/handoff, script thực hiện kiểm tra quyết định được. Chưa tạo skill ở lượt này; nếu cần sẽ dùng skill-creator và giao task/path riêng.
Code mới không thêm comment hoặc emoji/icon trang trí. Dùng tên hàm/test rõ nghĩa; giải thích ở docs. Không mass-remove comment cũ, không xóa icon MV3 bắt buộc, không bỏ attribution/license bắt buộc; ưu tiên tự viết logic thay vì copy mã có yêu cầu header xung đột.
Sau từng slice: so kế hoạch với diff/test/live/cost; ghi lỗi và nguyên nhân; chọn tối đa một cải tiến quy trình nhỏ; chạy regression và đánh giá lại ở test chưa dùng để tune. Nếu đã xem heldout để sửa, ghi nhận contamination và dùng fresh holdout cho claim mới.
Không tự đổi mục tiêu, gate, quyền, ngân sách hoặc mở roadmap. Retrospective có thể đề xuất tool/skill; phần làm phát sinh code vẫn cần task và acceptance.

## 11. Review thực tế trong lượt lập kế hoạch

Thiết kế Deep được Balanced phản biện rồi coordinator đối chiếu graph, code guard và số đo thực.
Đã sửa: suy luận 0-byte từ số làm tròn; khóa namespace bị gọi là auth; sanitizer bị coi là đảm bảo; metric ranking bị so với fulltext; loại nhầm tài liệu heldout khỏi index; rollback xóa DB; capture/crawl bị gán read-only; epoch bị xem như revision.
Không nhận đề xuất mặc định hạ store/privacy/unknown relay xuống Balanced: theo quy tắc người dùng, data-integrity/API/unknown phải Deep ngay từ đầu.
Discovery của worker đã vượt phạm vi cần thiết; coordinator dừng đọc thêm và buộc tổng hợp bằng chứng. Lần triển khai tới mỗi task phải có stop condition và timebox discovery ghi trong prompt, không mở rộng audit cả repo.
Chưa có full security review, live relay proof, eval quality score hoặc code Web Memory. Đây là các checkpoint phải làm sau phê duyệt, không phải kết quả đã pass.

## 12. Nội dung xin duyệt

Đề xuất duyệt WM00-WM03 trước: baseline sạch, cache RAM fixture, spike quyền/relay, capture có nguồn trên tab scratch.
Giữ nguyên các file hiện có, default off, không persistence trang đăng nhập, không nới size gate, coordinator chỉ điều phối/kiểm chứng.
SQLite/persistence, MCP, crawl, Graphify export, extension UI, desktop/media/mobile là roadmap sau; không coi đồng ý đợt đầu là đồng ý mọi phần đó.
