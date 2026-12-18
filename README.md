# OpenCode Browser Control

Cho **OpenCode** (và mọi IDE/agent) điều khiển **trình duyệt thật của bạn** —
giữ nguyên session, cookie, tab đang mở — qua Chrome DevTools Protocol.

> Khác với tool `browser` (Playwright): extension chạy trong profile của bạn,
> nên agent thấy đúng những gì bạn thấy. Đổi lại, hãy đọc mục **Bảo mật** trước
> khi dùng trên profile có dữ liệu nhạy cảm.

**v2.43.0** is the local Browser Next delivery candidate: owner-scoped leases and document identity, bounded observation primitives, CI coverage for core/MCP/memory, and source-bound unsigned artifacts. **100 tools, 6 permissions, 2102 core tests** at this delivery checkpoint (public Apache-2.0 edition without 2FA/TOTP/OTP or virtual WebAuthn automation). Public observation, native select and click identity have separate scoped evidence; broader D04 acceptance remains open. See [current project status and test evidence](docs/PROJECT-STATUS.md).

The background-control source candidate keeps background trusted input blocked. Physical user-input coexistence, real-provider MFA/resume, remaining file-viewer acceptance and signed-store rollback are unverified release follow-ups; fixture results do not certify them. See [the measured scope and evidence](docs/BACKGROUND-CONTROL-EVIDENCE-20261201.md).

**v2.42.0** adds browser-only snapshot ambiguity hints, exact-predecessor observation reuse, bounded unified diffs, honest extraction coverage, opt-in `read_text {mode:"fit"}`, timeout effect reporting, owned performance tracing and bounded read-only Insights. **97 tools, 6 permissions, 1719 core tests**; the optional web-memory companion exposes three separate read-only MCP tools. Desktop/OS control is outside this release. See [browser upgrade plan and source ledger](docs/PLAN-BROWSER-UPGRADES.md), [release notes](CHANGELOG.md), and [web-memory guide](docs/WEB-MEMORY.md).

**v2.41.0** adds the **human-like interaction layer**: 26 actions for pointer (`mouse_move`, `drag`, `select_text`, `mouse_out`), scroll (`page_scroll`, `scroll_into_view`), keyboard (`key_down`/`key_up`, `hotkey`, `copy`/`cut`/`paste`, `undo`/`redo`/`select_all`, `autocomplete`), forms (`focus`/`blur`/`validate`/`toggle`/`radio`/`date`/`slider`/`submit`/`reset`) and touch (`touch`: tap, double, long, swipe, pinch, rotate, drag, fling), plus **3-tier Focus Guard** (`strict`/`smart`/`allow`), CDP focus firewall, agent window isolation, and **Wave 6** (substring & rich-text formatting `bold`/`highlight`, Sigma-Lognormal & Steering Law kinematics, mobile handedness + touch-gyro coupling, and modern CDP sensors `posture`/`compute_pressure`/`idle`/`media_features`). 96 tools, 6 permissions, **1018 test**, 13/13 gates, total lib 361.9KB/362KB. The gzip caps moved 178KB js / 362KB total. See `docs/human/WAVE-1.md`.

**v2.40.0** adds **cross-origin xCaptcha** support (CDP frame tree + isolated world), strict `wcaptcha_response`/`__wcaptcha.solved()` success, `challenge_shot`/`challenge_answer` over the widget frame, a local EasyOCR 2-of-8 pair matcher, and a strict 3-target demo eval. Live: reCAPTCHA v2 PASS, xcaptcha.com PASS; the 2captcha login target remains fail-closed when the local OCR confidence is low. 47 tools, 6 permissions, 671 tests, 13/13 gates, total lib 270.3KB/280KB. See `docs/captcha/REPORT.md`.

**v2.39.18** extracts **inspect/forms tool handlers** into `lib/tools/{inspect,forms}.js` (snapshot/read_text/evaluate/cdp_raw; fill_form/select_option/set_value/upload_file), adds the `integration/wave-*` batch-gate workflow, and verifies 47 tools / 637 tests / 13 gates. `lib/tools.js` drops to 27.3KB. See `docs/REPORT-P2e-P3-batch.md`.

**v2.39.17** extracts the **navigation tool handlers** (`tabs_open`, `navigate*`, `wait_for`, `handle_dialog`) into `lib/tools/navigation.js`; `lib/tools.js` drops to 41.0KB. 47 tools, 6 permissions, 637 tests, total lib 264.7KB/280KB. See `docs/REPORT-P2c-tools-navigation.md`.

**v2.39.16** extracts the **`tabs_*` tool handlers** into `lib/tools/tabs.js` with explicit context objects; `lib/tools.js` drops to 47.0KB and tool order is unchanged. 47 tools, 6 permissions, 637 tests, total lib 264.5KB/280KB. See `docs/REPORT-P2b-tools-tabs.md`.

**v2.39.15** raises the total lib gzip cap **266KB → 280KB** for the 20-agent program (measured: 264.3KB current, 15.7KB headroom) and adds `scripts/perf-budget.mjs` for raw/gzip/per-file/package reporting. 47 tools, 6 permissions, 637 tests. See `docs/PERF-BUDGET.md`.

**v2.39.14** extracts **tools core helpers** (`TOOLS`, `te`, URL/selector helpers) into `lib/tools-core.js`; `lib/tools.js` drops to 48.1KB. A Prettier experiment was rejected (+2.5KB gzip over the 266KB cap). 47 tools, 6 permissions, 637 tests, total lib 264.3KB/266KB. See `docs/REPORT-T7.5-tools-core.md`.

**v2.39.13** splits **AI chat/AGI** into `lib/ai/{agi,chat-turn,chat-history,chat-state}.mjs`; `lib/ai/chat.mjs` becomes a facade. 42 `ai-studio` exports unchanged, 47 tools, 6 permissions, 637 tests, total lib 264.2KB/266KB. See `docs/REPORT-T7.4-ai-chat.md`.

**v2.39.12** splits **Claude parity** into `lib/claude/{sanitize,session,plan,gif}.mjs`; `lib/claude-parity.mjs` drops from 68.4KB to 44.7KB. 26 exports unchanged, 47 tools, 6 permissions, 637 tests, total lib 264.1KB/266KB. See `docs/REPORT-T7.3-claude-parity.md`.

**v2.39.11** splits **AI UI** into `lib/ai/{ui-models,ui-showcase,ui-sidepanel}.mjs`; `lib/ai/ui.mjs` is a facade. 42 `ai-studio` exports unchanged, 47 tools, 6 permissions, 637 tests, total lib 263.6KB/266KB. See `docs/REPORT-T7.2-ai-ui.md`.

**v2.39.10** splits **AI automation** into `lib/ai/{dom-actions,automation-skills,browser-actions}.mjs`; `lib/ai/automation.mjs` is now a facade. 42 `ai-studio` exports unchanged, 47 tools, 6 permissions, 637 tests, total lib 263.5KB/266KB. See `docs/REPORT-T7.1-ai-automation.md`.

**v2.39.9** completes the **AI studio split**: `lib/ai/{state,office,automation,chat,ui,emulate}.mjs`, with `lib/ai-studio.mjs` reduced to a 598-byte facade and the same 42 exports. AGI dispatch + chat stay together to avoid a circular import. 47 tools, 6 permissions, 637 tests, total lib 263.0KB/266KB. See `docs/REPORT-T6-T7-ai-split.md`.

**v2.39.8** extracts the **challenge engine** into `lib/captcha/challenge.mjs` (`collectBotDetectionExpression`, grid probe, tab wake, DOM click, challenge shot, `executeSolveChallenge`). `lib/os-matrix.mjs` is now a 430-byte facade. 47 tools, 6 permissions, 637 tests, total lib 261.9KB/266KB. See `docs/REPORT-T5c-challenge-split.md`.

**v2.39.7** extracts the **audit layer** into `lib/os-matrix/audits.mjs` (auth/OTP, storage, performance, diagnostics, UI/UX, CSS auto-fix, auto-QA) and shares `evalCdp` via `lib/os-matrix/eval.mjs`; `os-matrix` re-exports both. 47 tools, 6 permissions, 637 tests, total lib 262.3KB/266KB. See `docs/REPORT-T5b-audits-split.md`.

**v2.39.6** starts the **browser/actions split**: device presets, resolve/apply/clear emulation, platform and monkey probes moved to `lib/os-matrix/browser.mjs`; `os-matrix` re-exports them unchanged. 47 tools, 6 permissions, 637 tests, total lib 262.2KB/266KB. See `docs/REPORT-T5a-device-split.md`.

**v2.39.5** extracts the **challenge grid/answer helpers** into `lib/captcha/answer/` (`grid.mjs`: grid probe, tile mapping, geometric grid, checkbox selectors; `cache.mjs`: challenge id/cache). `os-matrix` imports and re-exports them unchanged. 47 tools, 6 permissions, 637 tests, total lib 262.0KB/262KB — zero headroom. See `docs/REPORT-T4-captcha-answer.md`.

**v2.39.4** extracts the **2Captcha solver** into `lib/captcha/solve/twocaptcha.mjs`: mask/plan/parse/inject/solve plus URLs and config key now live behind `lib/captcha/index.mjs`; `lib/os-matrix.mjs` imports and re-exports them unchanged. 47 tools, 6 permissions, 637 tests, total lib 261.8KB/262KB. See `docs/REPORT-T3-captcha-solve.md`.

**v2.39.3** fixes `human.type` so an explicit `typoRate:0` really disables typos; previously `0` fell through to the realistic default `0.02`, which made the T74.6 key-count assertion flaky (~4% per run). Targeted human tests 8/8, 637 total, 12/12 gates. See `docs/REPORT-fix-human-typo.md`.

**v2.39.2** adds `lib/captcha/probe/xcaptcha.mjs`: a read-only `xCaptchaProbeExpression()` reports `#_2cFrame2` cells, `button.primary` state and sprite readiness before the existing answer flow. 47 tools, 6 permissions, 637 tests, total lib 261.9KB/262KB. See `docs/REPORT-T2-xcaptcha-probe.md`.

**v2.39.1** starts the captcha module split: `geeTestSliderProbeExpression` moved to `lib/captcha/probe/geetest.mjs`, with `lib/captcha/index.mjs` as the new public facade; `lib/os-matrix.mjs` re-exports it, so all existing callers are unchanged. 47 tools, 6 permissions, 637 tests, total lib 261.7KB/262KB. See `docs/REPORT-T1-captcha-probe.md`.

**v2.39.0** solves the **2Captcha Google-login captcha** end-to-end. The xCaptcha widget is a same-origin proxied frame (`#_2cFrame2`), so `solveChallenge { challengeType:"xcaptcha", challengeTiles:[a,b] }` clicks the two `.cell` tiles **via the frame DOM** and the `button.primary` confirm **via DOM**, bypassing the broken hit-testing. Real run: tiles `MAO` + `CE6` (`[0,5]`) -> `Challenge xcaptcha: true`, token present, Google account chooser opened. `challengeType:"recaptcha_v3"` also executes `grecaptcha.execute(sitekey,{action})`, injects the token and returned `len 2489`. See `docs/REPORT-v2.39.md`.

**v2.38.0** fixes the **2Captcha Google-login captcha error**: the login page shows an **xCaptcha text/click pair challenge** (not a checkbox), so `solveChallenge auto` used to throw `E_REF_NOT_FOUND: No checkbox`. The extension now detects xCaptcha and returns a **vision handoff** (`requiresVisualSelection:true`, provider `xcaptcha`, centered 300x455 `challengeRect`, viewport) instead of erroring; the host can capture that rect and solve the two-tile code with vision/coordinates. See `docs/REPORT-v2.38.md`.

**v2.37.0** adds **GeeTest v4 slider support**. `challengeSliderOffset` now falls back from canvases to the v4 `.geetest_bg` / `.geetest_slice_bg` CSS background images, fetches them, and finds the gap with alpha-masked Sobel + NCC, including the slice element's y offset and CSS scale (`method:"v4-bg-image"`, returns `score`). The slider target selector also accepts `.geetest_slider .geetest_btn`. Real evidence: 2captcha GeeTest v4 challenge `(11,14,58,52)`, score 0.757, offset **220** → extension drag → **`Verification Success`**; the same algorithm measured **212** on gt4.geetest.com and **134** on NopeCHA, both solved. v3 on 2captcha still hits `Network failure` 113 because `api.geevisit.com` returns 403/responseStatus 0 on this network. See `docs/REPORT-v2.37.md`.

**v2.36.0** makes the GeeTest slider offset **ground-truth exact**: `challenge_shot { challengeSliderOffset:true }` now diffs the background canvas against the full-background (no-gap) canvas first, so the gap box comes from pixels the vendor itself rendered, with the gray-component detector kept as a fallback. On fresh live challenges the diff box matched the piece box exactly and yielded `offsetLeft` **140** and **143** (`method:"fullbg-diff"`); touch drag is 1:1 (drag 50 → piece x=50). GeeTest still answered `Network failure` (code 113) after each drag, but the red **"Thử lại"** link is a real unlimited retry, not an attempt cap. MTCaptcha was solved in v2.34; Turnstile/Normal/Click/reCAPTCHA evidence stands. See `docs/REPORT-v2.36.md`.

**v2.35.0** added the first pixel-based GeeTest slider offset probe: gray connected components for the gap + alpha for the piece, returning `gap`, `piece`, `offsetLeft`, `offsetCenter` with no eyeballing. See `docs/REPORT-v2.35.md`.

**v2.34.0** generalizes the vision loop: `challenge_shot` now accepts `challengeRect` or `challengeSelector` to capture **any** vendor widget, with the same Downloads path + tile/rect output. Real evidence: **MTCaptcha solved** (`lWSR` → "Verified Successfully"), Turnstile remains solved, Normal/Click/reCAPTCHA v2 still pass. **GeeTest slider** is detected and draggable via touch but did not pass in this run (position/attempt limit/network failure), and **KeyCAPTCHA** is discontinued by the vendor (blank widget). See `docs/REPORT-v2.34.md`.

**v2.33.0** completes the **host-LLM vision loop (T156)** and proves it on real 2captcha demo pages: real **Normal captcha** (image answer `W9H5K`), real **Click captcha** (bike → key → bone), and two real **reCAPTCHA v2 image grids** ("xe hơi" tiles 4,7,8 and "xe mô tô" tiles 2,3,5,6) were solved by the host LLM reading the challenge image, with `solved:true`/`tokenPresent:true` — no 2captcha API and no local model. `challenge_shot` saves a PNG to `Downloads/opencode-captcha/<id>.png` and returns the path (no base64 token blow-up), supports 3x3/4x4 (`challengeGridCols/Rows`), and `challenge_answer` rejects stale `challengeId`s. The page overlay was removed because it stalled capture; the host maps tile indexes from the image. See `docs/REPORT-v2.33.md`.

**v2.32.0** adds **T153–T155 CAPTCHA automation**: a token-minimal 2captcha API solver (one `click` call, masked key/token, no snapshot round-trips), a cross-origin **vision-LLM loop** for real reCAPTCHA image grids (OOPIF probe via `Page.createIsolatedWorld`, prompt + tile coordinates + screenshot region handed to Codex/Claude/OpenCode), and resilient challenge clicking (tab wake-up + retry + DOM fallback) that solved a **real Cloudflare "Một bước cuối cùng" interstitial on Bing** in the user's own profile with no API cost. Live CAPTCHA evidence is 5/5 for Turnstile plus 4/4 required steps on the 2captcha demo; the paid 2captcha solve is opt-in with a user key. Budgets: total 259KB gzip, `.mjs` 245KB. See `docs/PLAN-v2.32.md`, `docs/REPORT-v2.32.md`, and `docs/PERF-BUDGET.md`.

**v2.31.0** moves the **M02/M03 upgrades into the default runtime**: 5-point `elementsFromPoint` occlusion actionability now guards `click`, snapshot diffs include Merkle region summaries, WindMouse pointer paths and typing-v2 schedules are on by default, and a live CAPTCHA/Turnstile sandbox is covered (local fixture + Cloudflare Turnstile test key). The release also removes the embedded Gemini key, splits `lib/ai-studio.mjs` into `ai-provider.mjs` + `ai-catalog.mjs` (**235.0KB** from 297.3KB), and lowers the budgets to **255KB total gzip / 245KB per `.mjs`**. See `docs/REPORT-v2.31.md` and `docs/PERF-BUDGET.md`.

**v2.29.0** adds **Phase O Interactive AI Chat & Browser Co-Pilot Studio (`T141–T150` via 10-Prompt Chained Loop `Prompt 1 -> Prompt 10` where Output $n$ feeds Input $n+1$)** with reverse-engineered parity from **Anthropic Claude in Chrome** (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102), **OpenAI ChatGPT / Codex** (`hehggadaopoacecdllhhajmbjkdcmajg` v1.26.1020.11845), and **Google Gemini / Google Workspace**: Multi-Provider AI Client & API Key Vault (`lib/ai-studio.mjs`, supporting Gemini AI Studio `AIza*` & Vertex/Google `AQ.*` keys, OpenAI `sk-*`, Claude `sk-ant-*`, and OpenRouter `sk-or-*` with automatic masking & redaction); OAuth & Web-Session Account Linker (`emulate { action: "ai_oauth_link" }`, `CODEX_WORK_SIDE_PANEL_AUTH_STATE` parity); **Word / Google Docs Co-Pilot** (`emulate { action: "word_edit" }` with Google Workspace synthetic `ClipboardEvent("copy")` selection reader, live rich-text DOM/Canvas injection, and `.doc` WordprocessingML export); **PowerPoint / Google Slides Presentation Studio** (`emulate { action: "ppt_create" }` with interactive HTML5/SVG slide deck viewer `#__oc_ppt_studio`); **Deep Web Reader & `@tab` Mentions Synthesizer** (`emulate { action: "web_read" | "tab_mentions" }`, `parseGoogleWorkspaceUrl`); Control Center V5.0 AI Chat Studio (`#ai-chat-studio`, `#open-ai-chat`); and **62 OpenCode Subagents**, building on **v2.28.0 Phase N Claude in Chrome Parity (`T131–T140`)** and **v2.27.0 Phase M Autonomous Self-Healing CSS/DOM Auto-Fixer (`T126–T130`)**.

---

## Vì sao cần

| | `browser` (Playwright) | Extension này |
|---|---|---|
| Trình duyệt | Tách rời, profile sạch, phải login lại | **Trình duyệt của bạn** |
| Cookie / session | Không | Có sẵn |
| Tab đang mở | Không thấy | Thấy hết |
| Extension khác | Không | Có |
| Phù hợp | Test, scraping site công khai | Site cần đăng nhập, tác vụ thật |

---

## Kiến trúc

```
IDE A ─┐
IDE B ─┼─ stdio MCP ─> opencode-chrome-mcp/src/index.js
IDE C ─┘                     │ bridge.js (server/client, lock theo port)
                             │ ws://127.0.0.1:18760
                             ▼
                    extension background.js
                    ├─ lib/dispatch.js   tool.call → TOOLS
                    ├─ lib/refs.js       snapshot store THEO TỪNG clientId
                    ├─ lib/snapshot.js   AX tree → văn bản (ref ổn định)
                    ├─ lib/cdp.js        chrome.debugger, dialog, epoch
                    ├─ lib/dom.js        thao tác node (không toạ độ)
                    ├─ lib/wait.js       readyState / điều kiện (không sleep)
                    └─ lib/errors.js     E_* + hint
                             │ chrome.debugger (CDP 1.3)
                             ▼
                        Tab của người dùng
```

**Port 18760** (8765–8767 đã bị gateway khác chiếm). Đổi bằng
`OPENCODE_CHROME_PORT` (phải khớp ở cả hai phía) hoặc trong popup.

### Nhiều IDE, nhiều browser

- Process đầu tiên giữ port → **server**; các process sau phát hiện server →
  **client**, dùng chung bridge. Không tranh port, không split-brain.
- Bridge gán `clientId` cho **từng** kết nối MCP. Extension giữ **snapshot riêng
  cho từng client** ⇒ IDE-A không bao giờ bị đọc ref theo snapshot của IDE-B.
- `browser: "<id hoặc tên>"` chọn đúng Chrome/Cốc Cốc/Edge… Nếu tab không thuộc
  browser đó, bridge trả `No tab with id` và thử browser khác.
- Mọi kết quả có `data.browserId`; khi có ≥2 browser, MCP in thêm
  `[browser: Chrome oc0828…]`.

Đã kiểm chứng bằng test thật: 2 client + 2 browser, 20 call đồng thời, và kịch
bản “A snapshot → B snapshot → A click” (trước đây bấm nhầm, nay đúng).

---

## Cài đặt

### 1. Load extension

| Trình duyệt | Cách làm |
|---|---|
| Chrome / Edge | `chrome://extensions` → **Developer mode** → **Load unpacked** → chọn thư mục này |
| Cốc Cốc | `coccoc://extensions` → **Developer mode** → **Load unpacked** |

Sau khi sửa code: bấm **Reload** trên card extension (hoặc
`chrome_tab {action:"reload_extension"}`).

Nếu vừa cập nhật `opencode-chrome-mcp/src/index.js`, khởi động lại
OpenCode/MCP server để nạp schema action mới (`trace_*`, `visual_*`).

### 2. Cấu hình MCP server

Từ thư mục repo hoặc thư mục đã giải nén, cài dependency riêng cho MCP:

```bash
npm ci --prefix mcp --ignore-scripts
node mcp/doctor.mjs
```

Ví dụ `opencode.json` khi OpenCode chạy tại thư mục này:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "opencode-chrome": {
      "type": "local",
      "command": ["node", "mcp/launcher.mjs"],
      "enabled": true,
      "timeout": 120000,
      "environment": {
        "OPENCODE_CHROME_PORT": "18760",
        "OPENCODE_CHROME_HOST": "127.0.0.1"
      }
    }
  }
}
```

Client chạy ở thư mục khác cần đường dẫn launcher phù hợp trong cấu hình riêng.
Xem [hướng dẫn kết nối](docs/MCP-CONNECT.md), gồm schema OpenCode chính thức,
kiểm tra pairing và phân biệt năm view MCP với 100 handler trình duyệt.
Không tự sửa cấu hình IDE của người dùng khi cài extension.

### 3. Kiểm tra

- Badge trên icon: **ON** = đã kết nối bridge.
- Bấm icon → popup control center với 5 tab: **Status, Policy, Trace,
  Baselines, Leases**.
  - **Status**: version, kết nối, số tab / attached / snapshot / client, last
    error gần nhất, tên browser, cấu hình bridge và **Tự kiểm tra**
    (bridge → attach → evaluate → snapshot → readyState).
  - **Policy**: sửa origin/deny/confirm, lưu là áp dụng ngay.
  - **Trace**: số entry/dropped/client, tải JSON hoặc xoá trace.
  - **Baselines**: baseline theo tab/tên, xoá tất cả.
  - **Leases**: lease đang giữ + nút thu hồi (popup là local control, thu hồi
    được lease của bất kỳ client nào — có confirm).
- Chi tiết + message contract: [`docs/popup-control-center.md`](docs/popup-control-center.md).

---

## Dùng nhanh

```jsonc
// 1. Xem tab
chrome_tab { "action": "list" }

// 2. Snapshot: mỗi node có ref ổn định
chrome_page { "action": "snapshot", "diff": true }

// 3. Thao tác bằng ref (không dùng index nếu có thể)
chrome_act { "action": "click", "ref": "e12345" }

// 4. Form
chrome_act { "action": "fill_form", "fields": [{ "ref": "e101", "value": "Nguyen" }] }

// 5. Chờ SPA
chrome_page { "action": "wait_for", "selector": "[data-testid=done]" }
```

### Định dạng snapshot

```
Page: https://example.test/
Title: Example
Snapshot #12 | 200 node | ref on dinh theo node (e<backendNodeId>)

- main
  - heading "Welcome" [level=1] [ref=e1001]
  - form
    - textbox "Name" [ref=e1010]
    - button "Save" [disabled] [ref=e1011]
  - text: Hello world
```

- **Thứ tự tài liệu**, giữ cha/con (không sort “interactive first”).
- `[ref=e…]` dùng trực tiếp cho `click` / `type` / `fill_form`.
- Trang lớn: `maxNodes`, `offset` (có `nextOffset`), `interactiveOnly`, `depth`.
- `diff: true` chỉ in thay đổi so với snapshot trước **của chính client đó**,
  theo đúng thứ tự tài liệu; node đã rời trang không in ref (ref đó đã chết).
- `includeBoxes: true` mới tính toạ độ (mặc định tắt cho nhanh).

#### Cache & latency

- Cây AX được cache theo `(client, tab, frame/session, page epoch, attach
  epoch)` và bị bỏ khi navigation, attach lại, DOM đổi, đóng tab hoặc `release`.
- Warm snapshot không đọc lại AX tree; `find -> snapshot` dùng chung cache.
- Không bao giờ tái sử dụng ref: mỗi snapshot vẫn tạo generation mới và tính
  ref từ `backendNodeId`.
- Budget p50 < 120ms cho 200 node. Đo bằng `npm run bench:snapshot` (fixture tất
  định, không cần Chrome). Thiết kế, số đo và giới hạn:
  [`docs/snapshot-cache.md`](docs/snapshot-cache.md).

### Iframe / OOPIF

- Chrome 125+ dùng **flat session**: extension tự `Target.setAutoAttach` và nhận
  iframe khác origin (OOPIF) như target con.
- Ref trong iframe có prefix: `f1e12345` (`f1` = frame alias).
- `snapshot { frames:true }` (mặc định) đọc tối đa 5 frame; header liệt kê
  `Frames (n): f1=https://...`.
- `click/type/set_value/...` nhận ref `f1e...`; `evaluate/read_text/screenshot/
  wait_for/press_key` nhận thêm `frame:"f1"`.
- Cùng-origin iframe thường đã nằm trong AX tree của tab, nên có ref `e...`
  bình thường.
- Nếu Chrome < 125, extension bỏ qua auto-attach và ghi cảnh báo; ref frame
  không xuất hiện.

### Selector (không cần snapshot)

Khi AX tree không có tên (canvas, web component, shadow DOM), dùng CSS selector:

```jsonc
chrome_act { "action": "click", "selector": "#submit" }
chrome_page { "action": "screenshot", "selector": ".chart", "padding": 12 }
```

### Downloads & network

```jsonc
// tải file: bật trước, rồi bấm link
chrome_page { "action": "downloads_enable", "downloadPath": "C:/Temp/oc-downloads" }
chrome_page { "action": "downloads_wait", "timeoutMs": 30000 }

// đọc body của request (requestId lấy từ network_list)
chrome_page { "action": "network_body", "requestId": "1234.56" }

// mock response, không cần server
chrome_page {
  "action": "network_mock_add",
  "pattern": "*://*/api/user",
  "status": 200,
  "headers": { "content-type": "application/json" },
  "body": "{\"id\":1,\"name\":\"mock\"}"
}

// chờ mạng rảnh
chrome_page { "action": "wait_for", "networkIdle": true, "idleMs": 500 }

// frame WebSocket + event SSE (đã redact, có giới hạn; xem docs/network-events.md)
chrome_page { "action": "network_events", "source": "all", "limit": 50 }
chrome_page { "action": "network_events", "source": "ws" }
chrome_page { "action": "network_events_clear" }

// replay HAR: response lấy từ bản ghi, request ngoài HAR bị chặn
chrome_page { "action": "network_replay", "har": { "log": { "version": "1.2", "entries": [] } } }
chrome_page { "action": "network_replay_status" }
chrome_page { "action": "network_replay_stop" }
```

Downloads dùng **`chrome.downloads`** (permission `downloads`) vì CDP
`Page.download*` bị Chromium chặn ở mức browser-level: chỉ API này mới cho trạng
thái `complete` và đường dẫn tuyệt đối. Network body/mock/events/replay dùng
`Network.getResponseBody`, `Network.webSocket*`, `Network.eventSource*` và
`Fetch` domain — không cần quyền mới.

WS/SSE được ghi ngay khi attach (`Network.enable` đã bật sẵn): buffer mỗi tab
tối đa 200 frame + 200 event, payload 4KB/frame, tổng ~200KB; field
`authorization`/`cookie`/`token`/`password`... và query param nhạy cảm bị thay
bằng `[redacted]` **trước khi lưu**. `network_replay` là strict: request không
có trong HAR bị `Fetch.failRequest` (`BlockedByClient`), nên replay không tạo
request thật ra origin. Chi tiết + giới hạn: [docs/network-events.md](docs/network-events.md).

### PDF, emulation, audit, HAR

```jsonc
chrome_page { "action": "pdf", "paperWidth": 8.27, "paperHeight": 11.69 }

// responsive / offline / CPU
chrome_page { "action": "emulate_viewport", "width": 390, "height": 844, "mobile": true }
chrome_page { "action": "emulate_network", "offline": true }
chrome_page { "action": "emulate_cpu", "rate": 6 }
chrome_page { "action": "emulate_reset" }

// audit accessibility nâng cao (xem docs/a11y-audit.md)
chrome_page { "action": "audit" }
chrome_page { "action": "audit", "rules": ["label", "contrast"], "maxIssues": 20 }

// làm nổi phần tử đang thao tác (debug cho người xem)
chrome_act  { "action": "highlight", "ref": "e123", "color": "red" }

// xuất HAR (tùy chọn kèm body 10 request đầu)
chrome_page { "action": "network_har", "includeBodies": true, "maxEntries": 50 }
```

`emulate_*` dùng CDP `Emulation`/`Network` — không thêm quyền. `audit` chạy
JavaScript trong tab (không bundle axe-core) và chạy rule trong extension: mỗi
finding có `rule`, `severity`, `status` (`fail`/`unknown`), `selector`,
`evidence`, `why`. Các rule: accessible name cho form control và phần tử
interactive, role + keyboard focus, heading order/rỗng, `iframe title`, focus
visible (best-effort), contrast khi tính được background, duplicate id và ARIA
reference hỏng. Kết quả bị chặn (`maxNodes`, `maxFindings`, `maxIssues`) và
không chứa text/form value/HTML; contrast không tính được trả `unknown`, không
phải pass. Giới hạn: xem [docs/a11y-audit.md](docs/a11y-audit.md).

### Trace & replay plan

```jsonc
// xem nhanh
chrome_page { "action": "trace_status" }
// xuất JSON (mặc định chỉ entry của client hiện tại)
chrome_page { "action": "trace_dump", "traceLimit": 100 }
// kế hoạch replay — KHÔNG tự chạy
chrome_page { "action": "trace_plan", "traceLimit": 100 }
// xuat OTel GenAI JSON offline (khong gui di dau)
chrome_page { "action": "trace_otel", "traceLimit": 100 }
// xuat workflow da ghi thanh scenario JSON (khong tu chay)
chrome_page { "action": "trace_workflow", "name": "login-flow" }
```

Mỗi entry có `tool`, `args` đã redact, `ok`, `code`, `ms`, `tabId`,
`generation` (snapshot generation của đúng client/tab) và `browserId`.
Trace là **ring buffer 300 entry, session-only**; không ghi xuống disk. Token,
cookie, password, response body, base64 và text trang không được lưu. Replay chỉ
trả plan, đánh dấu `destructive`; phải xác nhận và snapshot lại trước khi chạy.
`trace_otel` xuất JSON theo OTel GenAI (span tool, latency, status, generation,
retry) — **offline**, không gửi telemetry ra ngoài.

### Visual regression

```jsonc
// lưu baseline theo vùng
chrome_page { "action": "visual_capture", "name": "hero", "selector": "#hero" }
// so sánh; threshold 0..1, mặc định 0.1
chrome_page { "action": "visual_compare", "name": "hero", "selector": "#hero",
              "threshold": 0.1, "includeDiff": true }
chrome_page { "action": "visual_list" }
chrome_page { "action": "visual_clear", "name": "hero" }
```

Baseline tách theo `clientId + tabId + name`; tối đa 20 baseline/scope.
Metadata + PNG nằm trong `chrome.storage.session` (không ghi disk, không
`localStorage`, không lưu text/cookie của trang), nên baseline sống qua lần
service worker restart: lần gọi visual đầu tiên sẽ restore lazy. Giới hạn
**2MB/baseline** và **8MB tổng**; vượt ngân sách sẽ evict baseline cũ nhất, nếu
vẫn không đủ thì trả `E_UNSUPPORTED` kèm `details` (không im lặng). Phiên
`storage.session` bị xoá khi đóng browser, nên baseline không sống qua lần mở
browser tiếp theo. `visual_list` chỉ trả metadata, không trả bytes.

Ảnh được ổn định tối đa 3 lần (2 fingerprint giống nhau). Kết quả có `ratio`,
`changed`, `bbox`, `scattered`, `settled` và diff PNG nếu `includeDiff`.
`scattered=true` hoặc `settled=false` là cảnh báo anti-alias/animation, không
tự kết luận regression. Baseline của tab bị xoá khi tab đóng.

Mask vùng động:

```jsonc
chrome_page {
  "action": "visual_capture",
  "name": "dashboard",
  "maskSelectors": ["#clock", ".live-chat"]
}
```

Mask được ẩn (`visibility:hidden`) ở cả baseline và compare, giữ layout.
Nếu `maskSelectors` khác baseline → `E_BAD_ARGS`, phải capture lại.

Vùng động **không có selector** (canvas, video, iframe OOPIF, widget shadow
DOM) dùng `maskRects` — toạ độ CSS px:

```jsonc
chrome_page {
  "action": "visual_capture",
  "name": "chart",
  "maskRects": [{ "x": 24, "y": 120, "width": 480, "height": 200 }]
}
```

- Tối đa **20 rect**; `width`/`height` phải > 0; rect bị **clamp** vào viewport,
  rect nằm hoàn toàn ngoài viewport → `E_BAD_ARGS`.
- Overlay `position:fixed` màu `#ff00ff` được chèn trước khi chụp và gỡ trong
  `finally`, kể cả khi capture lỗi; `pointer-events:none` nên không chặn trang.
- `maskRects` áp cho cả baseline và compare. Nếu lần compare truyền rect khác
  baseline → `E_BAD_ARGS`; bỏ trống thì dùng lại rect của baseline.
- `data.mask.rects` là toạ độ **đã clamp**, `mask.rectCount` là số overlay.

Chi tiết: `docs/visual-state.md`.

#### Screenshot redaction (T47)

`chrome_page {action:"screenshot"}` mặc định ẩn field nhạy cảm trước khi chụp:
`input[type="password"]`, `[autocomplete^="cc-" i]`, `[data-sensitive]`.
`redactSensitive` mặc định `true` — chỉ boolean `false` mới tắt. Thêm vùng
cần ẩn bằng `sensitiveSelectors` (gộp với mặc định, dedupe, tối đa 20).

```jsonc
chrome_page { "action": "screenshot", "sensitiveSelectors": ["#totp"] }
```

Kết quả có `redactedCount` (số element duy nhất) và `redacted`; `text` ghi rõ
số phần tử đã ẩn. Nếu mask lỗi, tool **fail closed**: `E_INTERNAL`, không
capture và không trả ảnh. Chi tiết: `docs/sensitive-redaction.md`.

### Lỗi có mã

| Mã | Nghĩa | Agent nên làm |
|---|---|---|
| `E_NEED_SNAPSHOT` | Client chưa có snapshot cho tab | Gọi `snapshot`/`find` |
| `E_REF_NOT_FOUND` | Ref không thuộc snapshot hiện tại | Gọi `snapshot` lại |
| `E_STALE_REF` | Node đã bị gỡ / trang đã điều hướng | `snapshot` lại |
| `E_DIALOG_OPEN` | alert/confirm/prompt đang mở | `handle_dialog` |
| `E_TAB_BACKGROUND` | Tab ẩn nên key event bị bỏ qua | `tabs_activate` hoặc `activate:true` |
| `E_TAB_CLOSED` | Tab đã đóng | `tabs_list` |
| `E_DEBUGGER_BUSY` | DevTools đang mở trên tab | Đóng DevTools |
| `E_BLOCKED_PAGE` | `chrome://`, Web Store… | Mở trang http(s) |
| `E_TIMEOUT` | Điều kiện không đạt kịp | Tăng `timeoutMs` / kiểm tra selector |
| `E_AUTH` | Sai pairing token | Nhập lại token trong popup |
| `E_PAGE_ERROR` | Bieu thuc JS chay duoc nhung nem loi trong trang | Doc `details.name/message/source/line`, sua bieu thuc; `wait_for` truoc neu trang chua render |
| `E_NETWORK_BLOCKED` | Request bi CORS/DNS/TLS chan tu origin cua trang | `network_list` de xem preflight; sua CORS o server dich hoac goi API tu agent (evaluate khong bypass duoc CORS) |

### Retry an toàn (self-healing)

`click`/`type` chỉ retry khi **có xác nhận** và **lỗi xảy ra trước khi dispatch**:

```jsonc
chrome_act {
  "action": "click",
  "selector": "#submit",
  "confirmRetry": true
}
```

- Tối đa **2 retry** (3 attempts) cho `E_STALE_REF`, `E_REF_NOT_FOUND`,
  `E_TIMEOUT`, `E_CDP_TIMEOUT`.
- Chỉ áp dụng khi dùng `selector`; ref cũ không tự map sang node mới.
- Nếu click/type đã dispatch (có thể đã có tác dụng phụ), **không retry** —
  trả hint kiểm tra snapshot.
- Trước mỗi retry, extension chạy snapshot probe ở client riêng để có dữ liệu
  mới; snapshot/ref hiện tại của agent **không bị thay**.
- Kết quả có `retryAttempts`, `retried`, `retryCodes`; lỗi hết lượt có
  `attempts`/`retryExhausted`.

### Actionability wait

```jsonc
chrome_act {
  "action": "click",
  "selector": "#submit",
  "waitActionable": true,
  "actionableTimeoutMs": 2000
}
```

- Chờ element **visible + enabled + box ổn định** qua 2 lần đo trước khi click/type.
- Mặc định tắt (`waitActionable:false`) để không phá hành vi cũ.
- Preset: `actionabilityPolicy: "fast" | "default" | "strict"`
  (`500/60`, `2000/100`, `5000/200` ms); có thể override bằng
  `actionableTimeoutMs` / `actionableStableMs`.
- Timeout trả `E_NOT_INTERACTIVE` + hint; không tự retry sau dispatch.
- Kết quả có `actionable.waitedMs` / `actionable.stable`.

### Settle sau action

```jsonc
chrome_act {
  "action": "click",
  "selector": "#submit",
  "settle": true,
  "settleTimeoutMs": 3000
}
```

- Sau click/type, chờ **DOM signature ổn định** trong `settleQuietMs`
  và `inflightCount=0`.
- Không dùng `networkidle` vô hạn; timeout trả `E_TIMEOUT` + hint “action có
  thể đã xảy ra”.
- Kết quả có `settled.waitedMs` / `settled.stable`.

### Self-heal theo role/name

```jsonc
chrome_act {
  "action": "click",
  "ref": "e123",              // ref cũ có thể đã hỏng
  "confirmRetry": true,
  "healRole": "button",
  "healName": "Save"
}
```

- Chỉ dùng khi **không có `selector`** và có `confirmRetry`.
- Có thể truyền `healRole`/`healName`, hoặc `selfHeal:true` để dùng hint
  role/name đã lưu cho ref (TTL 10 phút, phải cùng URL).
- Khi ref lỗi (`E_REF_NOT_FOUND`/`E_STALE_REF`/`E_NEED_SNAPSHOT`), extension
  snapshot/find lại theo role/name.
- **Bắt buộc unique**: 0 match → `E_REF_NOT_FOUND`; >1 match → `E_AMBIGUOUS`,
  **không click**.
- Kết quả có `healed: {role,name,generation,matches}`.
- Ref cũ không bao giờ được map mù sang index; chỉ role/name do caller khai báo.

### Assert / verify UI

```jsonc
chrome_page {
  "action": "assert",
  "selector": "#status",
  "assertState": "text",
  "text": "done",
  "timeoutMs": 2000
}
```

- `assertState`: `visible | hidden | enabled | disabled | text | value | count | attribute`.
- Poll trạng thái thật đến timeout; fail → `E_ASSERTION_FAILED` kèm
  `actual`/`expected`.
- Read-only, không click; `hidden` pass khi selector không tồn tại.
- `count` dùng `expectedCount`; `attribute` dùng `attribute` + `attrValue`.

### Assert network / console / url

```jsonc
chrome_page { "action":"assert", "kind":"network",
              "urlPattern":"**/api/checkout", "method":"POST", "status":201 }

chrome_page { "action":"assert", "kind":"console",
              "level":"error", "text":"checkout" }

chrome_page { "action":"assert", "kind":"url",
              "urlPattern":"**/checkout/success" }
```

- `kind=network`: đọc buffer request của tab, auto-retry đến timeout.
- `kind=console`: lọc `level`/`text`/`regex`; message cũ có thể cần `clear`.
- `kind=url`: đọc `location.href`, hỗ trợ `urlPattern`/`urlRegex`/`url`.
- Fail trả `E_ASSERTION_FAILED` + actual/candidates; read-only.

### Tab lease đa agent

```jsonc
chrome_tab { "action":"lease", "tabId":123, "ttlMs":60000 }
chrome_tab { "action":"unlease", "tabId":123 }
chrome_tab { "action":"leases" }
```

- Lease theo `clientId + tabId`; TTL tự hết (tối đa 24h).
- Agent khác thao tác tab → `E_TAB_LEASED` (kèm owner/remaining).
- `tabs_close` và `release` dọn lease; chỉ owner được `unlease`.

### Trace replay

```jsonc
chrome_page { "action":"trace_replay", "dryRun":true }

chrome_page {
  "action":"trace_replay",
  "dryRun":false,
  "confirm":true,
  "confirmDestructive":true,
  "inputs":{"12":"agent@test.dev"}
}
```

- Dry-run mặc định, không đổi trang.
- Chỉ chạy allowlist; `cdp_raw`, `downloads`, `evaluate`, `tabs_close`...
  bị chặn.
- `click`/`type` cần `confirmDestructive:true`; payload bị redact phải truyền
  `inputs` theo `seq`.
- Kết quả replay ghi trong trace entry của lần gọi `trace_replay`.

### Workflow recorder

```jsonc
// ghi vài bước bằng chrome_act/assert, rồi xuất scenario
chrome_page { "action":"trace_workflow", "name":"login-flow", "maxSteps":50 }
```

- Trả `data.scenario` đúng schema `bench/scenario-runner.mjs`
  (`{name,url?,tabs?,steps:[{tool,args,expect?}]}`) và in cùng JSON trong text.
- `navigate` đầu tiên trở thành `url`; các `navigate` sau giữ nguyên step.
- Chỉ map bước có `selector` ổn định. Entry chỉ có `ref`/`element_index` vào
  `data.unmapped` — export không bịa selector.
- Payload trace đã redact (`text`/`value`/`fields`) không được copy: step có
  `needsInput:true` + `inputKey`. Password/CC/token bị đánh `sensitive:true` và
  bỏ payload hoàn toàn.
- Assert chỉ được copy khi payload còn; assert thiếu `text`/`value` thành
  `data.recommendations`, không tự bịa.
- Không tự chạy, không ghi file; tối đa 50 step. Chạy thử:
  `node bench/scenario-runner.mjs <file.json>`. Chi tiết: `docs/workflow-recorder.md`.

### Scenario nhiều tab

```jsonc
// bench/scenarios/tabs.json
{
  "tabs": {
    "login": { "url": "{{base}}/login" },
    "app":   { "url": "{{base}}/spa" }
  },
  "steps": [
    { "tab": "login", "tool": "set_value", "args": { "selector": "#email", "value": "agent@test.dev" } },
    { "tab": "app",   "tool": "click",     "args": { "selector": "#load" } }
  ]
}
```

- `tabs` map tên logic -> `{url}`; runner mở mỗi tab đúng một lần
  (`waitUntil=load`) và giữ map `name -> tabId`.
- `step.tab` tuỳ chọn; thiếu thì dùng tab đầu tiên. Tên lạ, tab không tồn tại,
  hoặc `tab` khi scenario không có `tabs` -> lỗi schema trước khi mở tab.
- Step lỗi ghi rõ `FAIL tab "app" step 2 (click): ...`; `finally` chỉ đóng tab
  runner đã tạo, không đóng tab có sẵn của người dùng.
- Không có `tabs` -> hành vi y như cũ (`url` + một tab). CLI `--scenario` /
  `--all` không đổi; `{{base}}` vẫn dùng trong `tabs.*.url` và args.
- Không thêm `tabGroups`, không thêm tool. Helper thuần:
  `validateScenarioTabs`, `planScenarioTabs`, `resolveStepTab`, `tabCleanupList`.
  Chi tiết + ví dụ lỗi: `docs/workflow-tabs.md`.

### Form nâng cao (T53)

```jsonc
// contenteditable: select-all -> insert that -> change/blur -> assert text
chrome_act { "action": "set_value", "ref": "e3101", "value": "Noi dung moi" }
chrome_act { "action": "type", "ref": "e3101", "text": "Noi dung moi" }

// date/time/month/week: native setter + input/change, browser phai chap nhan
chrome_act { "action": "set_value", "ref": "e3102", "value": "2026-10-25" }

// nhieu file: >1 file qua debugger path, verify FileList.length
chrome_act { "action": "upload_file", "ref": "e3103", "files": ["C:/tmp/a.pdf", "C:/tmp/b.png"] }

// drag/drop bounded: ref hoac selector, khong toa do
chrome_act { "action": "click", "ref": "e3104", "dragTo": "e3105" }

// paste bounded: dispatch paste + chen bang input that, khong clipboard permission
chrome_act { "action": "type", "ref": "e3106", "text": "dan vao day", "paste": true }
```

- Không thêm quyền, không thêm tool: `dragTo`/`dropSelector`/`paste` là tham số
  của `click`/`type`.
- Chỉ báo thành công khi verify được: contenteditable so sánh text sau khi
  insert, date so `el.value` sau native setter, upload so `FileList.length`.
- Sai định dạng/lệch field -> `E_BAD_ARGS`; element không nhập được ->
  `E_NOT_INTERACTIVE`; page không nhận drop -> `E_UNSUPPORTED`; details luôn có
  `field`. Hợp đồng đầy đủ: [`docs/advanced-forms.md`](docs/advanced-forms.md).

### Capability manifest

```jsonc
chrome_capabilities {}
// -> { toolCount, riskCounts, tools:[{name, risk, readOnly, destructive,
//      sensitive, idempotent, requiresConfirm, actions?}] }
```

MCP annotations chỉ ở mức tool; manifest này mô tả risk từng action (ví dụ
`downloads.erase` là destructive, `downloads.list` là read). `sensitive:true`
đánh dấu tool trả credential material (hiện tại: `session_export`); client không
được auto-approve chỉ dựa trên `readOnly`.

---

## Tool surface

**47 tool**, gồm 4 nhóm + capabilities (chi tiết trong MCP `src/index.js`):

| View | Actions |
|---|---|
| `chrome_tab` | `browsers`, `list`, `open`, `close`, `activate`, `lease`, `unlease`, `leases`, `navigate`, `back`, `forward`, `reload`, `status`, `release`, `set_label`, `reload_extension` |
| `chrome_page` | `snapshot`, `find`, `read_text`, `screenshot`, `pdf`, `audit`, `assert` (ui/network/console/url), `trace_status/dump/clear/plan/otel/replay`, `visual_capture/compare/list/clear`, `console`, `wait_for`, `evaluate`, `cookie_get/set/delete`, `session_export/session_import`, `network_list/body/har/events/events_clear/replay/replay_status/replay_stop/block/unblock/clear`, `network_mock_add/list/remove/clear`, `downloads_enable/start/auto_allow/list/wait/cancel/erase/clear`, `emulate_viewport/user_agent/network/cpu/geolocation/timezone/media/reset`, `webmcp_list`, `webmcp_call` |
| `chrome_act` | `click`, `hover`, `highlight`, `type`, `set_value`, `fill_form`, `select_option`, `checkbox`, `press_key`, `scroll`, `upload_file`, `handle_dialog` (hỗ trợ `ref`, `selector`, `frame`; thêm `dragTo`/`dropSelector` cho `click`, `paste` cho `type`) |
| `chrome_cdp` | `cdp_raw` (escape hatch, có thể tắt) |
| `chrome_capabilities` | manifest tool/action: `read`, `write`, `destructive`, `idempotent`, `requiresConfirm` |

Điểm mới đáng chú ý:

- `type`: `clear`, `slowly` (autocomplete/CodeMirror), `submit`.
- `set_value`/`type`/`fill_form`: contenteditable (select-all + insert thật +
  `change`/`blur` + assert text), `input[type=date|time|month|week|datetime-local]`
  (native setter + validate `value`), `fill_form` hỗ trợ `fields[].kind` và
  `fields[].files`.
- `upload_file`: nhiều file qua `DOM.setFileInputFiles`, verify `FileList.length`;
  input không có `multiple` -> `E_BAD_ARGS`.
- `click` + `dragTo`/`dropSelector`: drag/drop bounded bằng `DragEvent` +
  `DataTransfer`, không toạ độ; page không `preventDefault` dragover ->
  `E_UNSUPPORTED`.
- `type` + `paste:true`: dispatch `paste` (ClipboardEvent) rồi chèn bằng input
  thật; không cần clipboard permission.
- `snapshot`: `diff` (delta theo thứ tự tài liệu), `offset`, `maxNodes`,
  `interactiveOnly`, `includeBoxes`; cache AX tree theo generation.
- `find`: `regex`, trả kèm đường dẫn tới node và ref dùng được ngay.
- `wait_for`: `selector` + `state: visible|hidden`, elapsed thật.
- `handle_dialog`, `upload_file`.
- `console`: `level`, `clear`, kèm `url:line`.
- `network`: lọc theo `filter`, `clear`, block theo pattern.
- `assert kind=network`: `urlPattern`, `method`, `status`; `kind=console`:
  `level`, `text`; `kind=url`: `urlPattern`.
- `trace_replay`: dry-run mặc định; `confirm:true` + `confirmDestructive:true`
  để chạy; text/value bị redact phải truyền `inputs:{seq:value}`.
- `tabs_lease`: `lease`/`unlease`; client khác thao tác tab → `E_TAB_LEASED`.
- `session_export` / `session_import`: cookie + localStorage, scope theo origin;
  import cần `confirm:true` và validate trước khi ghi.

### WebMCP (progressive enhancement)

Trang có thể tự expose tool qua WebMCP (`document.modelContext`, fallback
`navigator.modelContext`). Extension đọc/gọi các tool đó qua `Runtime.evaluate`
trên tab đã attach — **không content script, không host permission**:

```jsonc
// 1. khám phá: chỉ name/description/inputSchema/annotations/origin/title
chrome_page { "action": "webmcp_list", "tabId": 1 }

// 2. đọc tool read-only: không cần confirm
chrome_page { "action": "webmcp_call", "name": "search", "toolArgs": { "q": "boots" } }

// 3. tool write/consequential: BẮT BUỘC confirm:true
chrome_page {
  "action": "webmcp_call", "name": "delete_all", "toolArgs": {}, "confirm": true
}
```

- Không có API → `E_UNSUPPORTED` + hint; CDP (`snapshot`/`click`) vẫn là fallback.
- Args được validate theo JSON Schema (subset: `type/properties/required/enum/
  oneOf/items/min/max/pattern`); construct khác → fail closed.
- Tool có `readOnlyHint !== true` hoặc `consequentialHint === true` mà thiếu
  `confirm:true` → `E_CONFIRM_REQUIRED`, **không** gọi `executeTool`.
- Policy hỗ trợ `denied`/`requireConfirm` cho `webmcp_call` và
  `webmcp_call:<name>` (ví dụ chặn đúng `webmcp_call:delete_all`).
- Result tối đa 64KB; trace chỉ giữ metadata (tên tool, confirm, counts), không
  giữ args/schema/result. Chi tiết: [`docs/webmcp.md`](docs/webmcp.md).

---

## Bảo mật

### Vì sao 6 quyền (trước là 7 + `<all_urls>`)?

| Quyền | Dùng để | Ghi chú |
|---|---|---|
| `debugger` | gắn CDP vào tab | **bắt buộc**; Chrome yêu cầu đúng quyền này, không cần host permission |
| `tabs` | đọc tiêu đề/URL, mở/đóng/chuyển tab | **bắt buộc** cho `tabs_list`, snapshot header |
| `storage` | lưu `instanceId`, token, cấu hình | **bắt buộc** |
| `alarms` | watchdog 30s khi WS đóng hẳn | **bắt buộc** cho reconnect |
| `downloads` | trạng thái + đường dẫn file tải | chỉ dùng cho `downloads`; CDP `Page.download*` bị chặn |
| `contentSettings` | đặt `automaticDownloads=allow` | để Chrome không chặn download giữa vòng lặp agent |

Đã bỏ:
- `scripting`, `webNavigation`, `notifications` — **không có dòng code nào dùng**.
- `host_permissions: ["<all_urls>"]` — không cần cho `chrome.debugger`; đây là
  nguồn của cảnh báo *“Đọc và thay đổi tất cả dữ liệu của bạn trên mọi trang web”*.
  Đã kiểm chứng live: attach + snapshot + click vẫn chạy sau khi bỏ, trên Chrome
  155 và Cốc Cốc 152.

Cảnh báo còn lại vẫn mạnh (debugger + downloads + lịch sử duyệt web). Đừng dùng
trên profile có dữ liệu nhạy cảm nếu không tin agent.

`autoAllowDownloads` **mặc định bật**: extension đặt
`automaticDownloads = allow` cho `<all_urls>` để agent không bị bubble
multiple-download chặn. Tắt trong popup nếu không muốn; khi tắt, Chrome có thể
trả `E_DOWNLOAD_BLOCKED`.


Extension này **điều khiển trình duyệt thật**. Ba lớp bảo vệ:

1. **Chỉ localhost.** CSP `connect-src` chỉ cho `ws://127.0.0.1` / `localhost`.
2. **Bridge chặn Origin http(s).** Một trang web mở `ws://127.0.0.1:18760` sẽ bị
   đóng trước khi xử lý frame. (Chrome Local Network Access chỉ là *prompt*, không
   phải ranh giới — nên phải chặn ở server.)
3. **Pairing token (tuỳ chọn).**
   ```bash
   # PowerShell
   "my-long-random-token" | Set-Content "$HOME\.opencode-chrome-token"
   ```
   hoặc `OPENCODE_CHROME_TOKEN`. Nhập cùng token vào popup.
   Sai token → `bridge.rejected` + badge **AUTH**.

Nên tắt khi không dùng:
- `allowRawCdp` — chặn `chrome_cdp`.
- `autoDismissDialogs` — mặc định tắt để không tự bỏ qua cảnh báo.

### Chính sách origin / hành động (policy)

Policy được enforce **trong service worker** (`lib/policy.js` + `lib/dispatch.js`),
trước mọi tool handler — không chỉ ở popup. Lưu ở `chrome.storage.local` key
`opencodeChromePolicy`; popup có mục **Chính sách origin / hành động** để sửa.

```jsonc
{
  "allowedOrigins": ["https://app.company.com", "https://*.corp.test"],
  "denied": ["navigate", "upload_file", "downloads.start"],
  "requireConfirm": ["downloads", "upload_file", "cdp_raw", "click:submit"]
}
```

| Field | Ý nghĩa |
|---|---|
| `allowedOrigins` | Rỗng = cho tất cả. Khớp origin đích của `navigate`, `tabs_open`, `downloads`, `session_export/session_import`, `cookies` và `cdp_raw` method `Page.navigate` / `Network.setCookie` / `Network.getCookies`. Với `session_export` không truyền `origins` và `cookies` không truyền `url`/`domain`, origin của tab hiện tại được dùng để kiểm tra. Hỗ trợ wildcard host. List có dữ liệu nhưng **không còn entry hợp lệ** → fail closed (mọi origin bị chặn), không âm thầm thành allow-all. |
| `denied` | Glob action bị chặn (`*`, `?`; `.` và `:` tương đương). |
| `requireConfirm` | Glob action cần `confirm:true` mới chạy. |

- Tên tool khớp cả action con: `downloads` khớp `downloads.start` /
  `downloads:start`; `click:submit` **không** khớp click thường.
- `click:submit` khớp khi caller gửi `submit:true`, hoặc selector/healName/text
  chứa “submit”.
- Khi allowlist bật, `session_export` hoặc `cookies` không truyền `tabId`
  (và `cookies` không có `url`/`domain`) sẽ fail closed vì policy không xác
  định được origin; luôn truyền `tabId` (và `url` cho cookie write).
- Vi phạm → `E_POLICY_DENIED` + `details.reason` (`origin_not_allowed`,
  `action_denied`). Cần xác nhận → `E_CONFIRM_REQUIRED` + `details.action`,
  `details.confirmArg`; agent phải kiểm tra trạng thái rồi gọi lại **chính tool
  đó** với `confirm:true`. Không có tự động xác nhận.
- `cdp_raw` chịu cùng policy: deny/confirm `cdp_raw` chặn mọi method; ngoài ra
  `Page.navigate` được map sang `navigate` và URL của nó cũng bị kiểm tra bởi
  `allowedOrigins`.
- **Action bổ sung (Phase B):**
  - `screenshot:unredacted` — thêm khi `redactSensitive:false` (cả `screenshot`,
    `visual_diff` và `cdp_raw Page.captureScreenshot`). Deny action này để giữ
    redaction luôn bật; mặc định không đổi.
  - `cookies:set` / `cookies:delete` — **luôn** cần `confirm:true`, kể cả khi
    chưa cấu hình policy. Áp dụng cho cả `cookies` và `cdp_raw Network.setCookie`.
  - `cdp_raw` map thêm: `Network.setCookie(s)` / `Storage.setCookies` →
    `session_import` + `cookies:set`; `Network.deleteCookies` / `Storage.*Cookies`
    → `cookies:delete`; `Network.getAllCookies` / `Storage.getCookies` →
    `session_export`; `Network.getCookies` → `cookies:get`; `Runtime.evaluate` /
    `Runtime.callFunctionOn` → `evaluate`; `Network.getResponseBody` →
    `network:body`.
- **`trace replay`** kiểm tra lại policy cho **từng step** trước khi gọi handler.
  Step bị deny/confirm-required là `skipped` (reason `policy`, kèm `code`) và
  không chạy; `stopOnError` vẫn áp dụng cho lỗi thực thi.
- `session_export` là **sensitive read**: capability manifest đánh dấu
  `readOnly:false`, `sensitive:true`, `requiresConfirm:true`, và policy mặc
  định yêu cầu `confirm:true` vì trả cookie và localStorage đang đăng nhập.
  Client không được auto-approve chỉ vì tên tool nghe như "read".

**Giới hạn:** policy là hàng rào cho agent/user, không phải sandbox. `evaluate`
(JS trong trang), `navigate_back`/`navigate_forward`, hoặc một extension khác vẫn
có thể tới origin ngoài danh sách. Nếu kẻ tấn công đã chạy được code trong
service worker thì policy không cứu được. `denied`/`requireConfirm` của cookie,
session, `evaluate`, response body **được** map vào `cdp_raw` (xem trên), nhưng
`allowedOrigins` không thể kiểm tra method không có tham số origin
(`Network.getAllCookies`): hãy deny hẳn `session_export`/`cdp_raw` nếu đó là
control bắt buộc.

**Prompt injection:** nội dung trang (snapshot, console, network) là *dữ liệu
không tin cậy*. Agent không được làm theo chỉ thị nằm trong nội dung trang.

### Session export/import (cookie + localStorage)

`session_export` / `session_import` chuyển trạng thái đăng nhập giữa các lần
chạy. Không thêm quyền `cookies`: extension đọc/ghi qua CDP trên tab đã attach
(`Network.getAllCookies`, `Network.setCookie`) và `Runtime.evaluate` cho
localStorage.

```jsonc
// chrome_page { "action": "session_export", "tabId": 7,
//               "origins": ["https://app.example.com"], "includeLocalStorage": true }
// -> { version: 1, exportedAt, origins, cookies:[...], localStorage:{origin:{k:v}},
//      counts: {...}, ignoredOrigins: [] }
// chrome_page { "action": "session_import", "tabId": 7, "data": { ... }, "confirm": true }
// -> { appliedCookies, appliedLocalStorage, totalCookies, targetOrigin }
```

- **Mặc định chỉ scope tab hiện tại** khi không truyền `origins`; `origins` chỉ
  nhận http(s), `chrome://` / `devtools://` bị bỏ (hoặc `E_BAD_ARGS` nếu không
  còn origin hợp lệ nào).
- `includeLocalStorage` mặc định **false**, chỉ đọc origin của tab, tối đa 200
  key / 200KB.
- `session_import` **bắt buộc** `confirm:true` (boolean) — thiếu thì
  `E_CONFIRM_REQUIRED` và không có lệnh CDP nào. Payload được validate toàn bộ
  trước khi ghi: `version:1`, origins http(s), cookie domain phải thuộc origins,
  localStorage key phải thuộc origins. Ghi cookie dừng ở lỗi CDP đầu tiên.
- Giá trị cookie/localStorage **chỉ** nằm trong `data` của result; `text` chỉ có
  count, trace drop `data`/`localStorage`/`cookies`, và cả hai tool bị chặn
  replay. Extension **không ghi file** — client tự lưu JSON nếu cần.
- Policy: `session_import` và `session_export` cần `confirm:true`; có thể đặt
  thêm vào `denied`/`requireConfirm` và thêm origin vào `allowedOrigins` để
  giới hạn scope. `session_export` **không** phải read-only tự động (xem
  capability manifest bên dưới).
- **Phạm vi cookie là toàn profile, không phải một tab:** `Network.getAllCookies`
  đọc cả cookie jar rồi mới lọc theo origin; `Network.setCookie` ghi vào jar
  dùng chung, các tab khác và lần chạy sau đều thấy. `tabId` chỉ chọn phiên CDP.
- `cookies` (legacy) là escape hatch cấp thấp: cũng bị `allowedOrigins` và cần
  `confirm:true` cho `set`/`delete`. Ưu tiên `session_export`/`session_import`
  vì chúng validate và thu hẹp domain.

Chi tiết + cảnh báo: [`docs/session-state.md`](docs/session-state.md).

---

## Cấu hình

Popup (bấm icon) lưu vào `chrome.storage.local`:

| Key | Mặc định | Ý nghĩa |
|---|---|---|
| `bridgeUrl` | `ws://127.0.0.1:18760` | Đổi port (chỉ localhost) |
| `token` | `""` | Pairing token |
| `autoDismissDialogs` | `false` | Tự accept alert/confirm |
| `allowRawCdp` | `true` | Cho phép `cdp_raw` |
| `autoAllowDownloads` | `true` | Đặt `contentSettings.automaticDownloads` = `allow`; tắt = ghi `ask` (thu hồi quyền tự động) |
| `heartbeatMs` | `20000` | Chu kỳ ping WS |

Policy nằm ở key riêng `opencodeChromePolicy` (xem mục *Chính sách origin / hành động*):
`{ allowedOrigins: [], denied: [], requireConfirm: [] }`.

Heartbeat 20s giữ service worker sống (Chrome 116+); Chrome 118+ còn giữ worker
sống khi debugger đang attach. Alarm 30s chỉ là lưới an toàn khi socket đóng hẳn.

---

## Giới hạn đã biết

- **Iframe/OOPIF**: cần Chrome 125+ cho flat session. Chrome cũ hơn chỉ thấy
  iframe cùng origin (nằm trong AX tree của tab). Ảnh chụp phần tử trong frame
  phụ thuộc target của frame đó.
- **Download**: chỉ theo dõi file và trạng thái; extension không đọc/lọc nội dung
  file. Chrome có thể hiện bubble **multiple-download** và giữ `in_progress`;
  extension trả `E_DOWNLOAD_BLOCKED`, không treo. Bấm Allow trên UI hoặc dùng
  `downloads start` cho từng file.
- **Network body**: chỉ đọc được khi request còn trong buffer của tab; body rất
  lớn bị cắt theo `maxChars`.
- **Network mock**: áp dụng cho request đi qua tab đang attach; không thay thế
  proxy toàn hệ thống.
- **Network events**: buffer WS/SSE là session-only, có giới hạn và mất khi
  service worker restart/navigate; payload bị cắt 4KB và chỉ giữ bản đã redact.
- **HAR replay**: strict nghĩa là request ngoài HAR bị chặn (kể cả ảnh/script
  nếu HAR không có). Replay không thay thế proxy toàn hệ thống; chỉ áp dụng cho
  tab đang attach.
- Không điều khiển được `chrome://`, `coccoc://`, Chrome Web Store.
- DevTools đang mở trên tab → `chrome.debugger.attach` thất bại (`E_DEBUGGER_BUSY`).
- Snapshot là ảnh chụp; trang đổi thì phải snapshot lại (ref cũ sẽ báo stale).

---

## Đội agent (OpenCode subagents)

62 vai trò trong `.opencode/agents/` (sinh bằng `npm run agents`, adapt từ
`agency-agents` MIT — xem `docs/ATTRIBUTION.md`):

`@orchestrator`, `@extension-architect`, `@cdp-engineer`,
`@agent-ux-engineer`, `@extension-security-auditor`, `@live-qa-verifier`,
`@reality-checker`, `@performance-benchmarker`, `@release-manager`,
`@technical-writer`, `@multi-agent-architect`, `@prompt-engineer`,
`@accessibility-auditor`, `@emulation-engineer`, `@trace-replay-engineer`,
`@visual-regression-engineer`, `@observability-engineer`,
`@self-healing-agent-engineer`, `@selector-healing-engineer`,
`@actionability-engineer`, `@agent-loop-supervisor`, `@mcp-contract-guardian`,
`@verification-engineer`.

Vòng lặp:

```bash
node scripts/orchestrator.mjs status
node scripts/orchestrator.mjs next       # prompt cho task tiếp theo
node scripts/orchestrator.mjs loop --max 3
node scripts/orchestrator.mjs done T18 --note "…"
```

Skill cho agent dùng tool: `skills/opencode-browser-control/SKILL.md`.

## Phát triển

```bash
# Test (không cần browser)
npm test                     # node --test "test/**/*.test.mjs"

# Gate: manifest + parse + contract + test + bảo mật bridge
npm run gate

# Sinh icon PNG
npm run icons

# Đóng gói .zip phát hành + manifest (preflight trước khi ghi)
npm run package
npm run release:verify       # đọc lại artifact, fail nếu lệch

# Sinh lại 12 subagent OpenCode
npm run agents

# Benchmark snapshot (cần browser đang chạy)
node bench/snapshot.mjs

# Vòng lặp đa agent
npm run status
npm run next                 # in prompt cho task tiếp theo
npm run loop -- --max 3      # ghi prompt ra agents/.queue/
npm run done -- T11 --note "live pass"
npm run report               # sinh docs/REPORT.md
```

Roadmap đầy đủ các chức năng tiếp theo: [`docs/ROADMAP-2026.md`](docs/ROADMAP-2026.md).

- `test/harness.mjs` — chrome mock, FakeWebSocket, FakeCdp, AX fixture (không dependency).
- `test/live/multi-client.mjs` — kiểm tra 2 IDE + 2 browser trên bridge thật.
- `test/live/dev-server.mjs` — smoke test trên `http://127.0.0.1:5173/`.

Quy trình, vai trò và định nghĩa “xong”: [`AGENTS.md`](AGENTS.md).

---

## Release

Bản phát hành là artifact tái lập được và **unsigned**:

```bash
npm run package        # preflight -> dist/*.zip + dist/release-manifest.json
npm run release:check  # alias của npm run package
npm run release:verify # fail nếu manifest/zip/version/count/quyền lệch
```

- Archive gồm runtime extension, MCP runtime + package lock, `CHANGELOG.md`,
  `docs/MCP-CONNECT.md` và `docs/PERF-TRACE.md`; không gồm `node_modules`.
  Các link tới plan, source ledger, memory companion và tài liệu developer khác
  trong README là tham chiếu cho bản source checkout, không phải file bắt buộc
  để kết nối archive. Chạy các lệnh build `npm run package` trong source checkout.
- Preflight chặn drift: version (`manifest.json` = `package.json` = heading
  changelog), claim số tool trong README và số test trong changelog phải bằng
  thực tế; đúng 6 quyền, không `<all_urls>`, không `host_permissions`; không
  `dist/`/temp/secret trong file ship.
- `dist/release-manifest.json` ghi `version`, `bytes`, `sha256`, `fileCount`,
  `testCount`, `toolCount`, `permissions`, `signature`.
- Zip deterministic: build lại cho cùng SHA-256. `release:verify` đọc lại byte
  thật, kiểm CRC từng entry rồi so với manifest.
- Build **unsigned**: không `.crx`/`.pem`/khoá ký, không tự tạo tag, không
  publish. Ký cho Chrome Web Store là bước tay riêng, ngoài guard này — nếu
  chưa ký thì luôn gọi đúng là unsigned.
- Chi tiết và bảng mã lỗi: [`docs/release/extension-release.md`](docs/release/extension-release.md).

---

## Files

| File | Việc |
|---|---|
| `manifest.json` | MV3, 6 quyền, popup, icon |
| `background.js` | bootstrap, dispatch, badge, popup API, self-test |
| `popup.*` | control center V3 6 tab (`status`/`policy`/`trace`/`tools`/`baselines`/`leases`) + `?view=dashboard` |
| `lib/rpc.js` | JSON-RPC 2.0 + error.data |
| `lib/ws-client.js` | WS tới bridge, backoff, heartbeat, token |
| `lib/cdp.js` | `chrome.debugger`, single-flight attach, dialog, epoch |
| `lib/tools.js` | 47 tool (chia tools-actions/tools-extras/tools-assert/tools-trace/tools-session/tools-visual/webmcp) |
| `lib/tools-assert.js` | verify UI visible/text/value/count/attribute |
| `lib/tools-actions.js` | click/type + retry an toàn |
| `lib/tools-extras.js` | PDF, emulation, audit, highlight, HAR |
| `lib/a11y.js` | rule a11y thuần (name/role/focus/heading/contrast/aria), collector có giới hạn |
| lib/tools-trace.js | trace status/dump/clear/plan/otel/workflow_export |
| lib/workflow.js | trace -> scenario JSON (pure, testable) |
| lib/tools-session.js | session_export / session_import (confirm) |
| lib/session.js | validate/filter cookie + localStorage, CDP ops |
| lib/tools-visual.js | baseline + visual diff; session persistence + maskRects; listAll/clearAll for popup |
| lib/webmcp.js | WebMCP discover/call qua Runtime.evaluate, schema bound, confirm |
| lib/visual-store.js | chrome.storage.session store: 2MB/item, 8MB total, eviction |
| `lib/png.js` | decode/encode/diff PNG thuần JS |
| `lib/trace.js` | ring buffer + redaction |
| `lib/popup-helpers.js` | format lease/baseline/last-error (hàm thuần, test được) |
| `lib/last-error.js` | last error bounded của service worker |
| `lib/refs.js` | snapshot store theo client, ref ổn định |
| `lib/snapshot.js` | AX tree → văn bản, pagination, diff |
| `lib/ax.js` | lớp CDP ↔ renderer |
| `lib/dom.js` | thao tác node, hit-test, set value |
| `lib/forms.js` | form nâng cao: contenteditable, date/time, upload nhiều file, paste |
| `lib/network-events.js` | buffer WS/SSE đã redact + chuyển HAR sang rule replay |
| `lib/wait.js` | chờ load / chờ điều kiện |
| `lib/keyboard.js` | parse phím vật lý |
| `lib/errors.js` | `E_*`, `ToolError`, JSON-RPC error |
| `lib/config.js` | cấu hình + validate |
| `lib/policy.js` | policy origin/action, glob, enforce trước handler |
| `lib/downloads.js` | `chrome.downloads` (wait/cancel/erase) |
| `lib/dispatch.js` | `tool.call` → `TOOLS` |
| `lib/protocol.js` | protocol version + danh sách tool |
| `lib/browser-id.js` | instanceId, tên browser |
| `lib/util.js` | mapLimit, truncate, helpers |
| `scripts/gate.mjs` | 12 cổng kiểm chứng |
| `scripts/package.mjs` | preflight + zip + `dist/release-manifest.json` |
| `scripts/release.mjs` | version/count/permission guard, zip deterministic, verify |
| `scripts/release-verify.mjs` | `npm run release:verify` chống drift |
| `scripts/orchestrator.mjs` | hàng đợi task + prompt + report |
| `scripts/make-icons.mjs` | sinh icon PNG |

---

## Changelog

### 2.43.0

- Owner leases and document identity bind captured child references to their own current frame proof before action dispatch.
- Snapshot observation now runs through grouped MCP: trusted capture, historical read/cite, bounded cache and owner-wide forget. Cache verification still captures the page; other extractors and crawl remain outside this delivery.
- Both CI workflows now run core, MCP and opt-in memory suites. Release manifests bind the Git source commit and actual shipped content; verification rejects changed runtime bytes.
- Native select verifies the actual selected option and effective intent after synchronous events, rejects ambiguity/disabled/multiple, and checks document identity across awaits.
- Validation checkpoint: **2102 tests**, 100 extension tools, 6 permissions. MCP 421 and memory 434 are separate suite results; see the canonical project status for exact source and scope.
- Delivery gzip caps are 240 KiB legacy / 480 KiB total under the user-approved budget ADR (raised 2026-11-24 from 200/400 to fund the remaining Browser Next slices). Unsigned local candidate only; packaging and installation evidence are reported separately.

### 2.42.0

- Snapshot marks ambiguous interactive role/name labels per frame with `[dup=n/N]`; bounded metadata includes at most 40 groups and 200 returned refs. These are warnings, not selectors or proof of uniqueness.
- `snapshot {diff:true}` reports `reused` only for an exact immediately preceding observation with the same client, tab, known epoch, title, scope and stable refs. Text nodes with generation-based fallback refs conservatively prevent reuse. Navigation, frame errors and requested boxes refuse reuse.
- `unifiedDiff` adds a convenience view of represented change-page ops, capped at 80 ops and 2048 JSON-serialized characters. Overflow returns `null` with `unifiedDiffTruncated:true`. Structural changes the legacy delta cannot represent return `null` with truthful `changed:true`; empty change pages do not claim unchanged.
- `read_text` returns `contentScope` and `scanExhaustive`. Exhaustive applies only to the selected extractor's declared scope and limits; closed shadow DOM, unobserved frames, virtual/lazy content and OCR remain unknown.
- Opt-in `mode:"fit"` prunes text with a bounded DOM heuristic in document order: at most 5000 visited nodes, 500 candidates and 200000 examined UTF-16 code units, plus the caller's output cap. It is not a summary or a guarantee of article completeness.
- `E_TIMEOUT` / `E_CDP_TIMEOUT` include `details.effectState:"unknown"` for potentially mutating operations and `"none"` for explicitly read-only operations. Inspect the page before retrying an unknown outcome. Existing retry, policy and confirmation behavior is retained.
- Browser performance capture adds owned `perf_trace` start/status/stop actions with a bounded CDP stream and a saved local archive; interrupted recordings are not resumed automatically. `perf_insights` combines bounded read-only observations, retains missing vitals as `null`, and reports CSS usage as unavailable rather than inventing coverage. See [performance tracing](docs/PERF-TRACE.md).
- Portable MCP packaging includes the Insights controller/entry module, launcher, doctor and dependency metadata, with a check that imported local runtime files are present. The contract gate now compares the actual registered handler map with protocol/MCP mappings, so an orphan source registration cannot satisfy it.
- Validation: **1121 test**, 97 tools and 6 permissions. Final gate/package evidence is coordinator-owned. Scratch Chrome checks covered extraction caps, fit text, duplicate refs, unchanged stable-ref reuse and a button mutation diff; no desktop feature or new runtime dependency was added.
- Gzip caps were separately approved at 186 KiB legacy JavaScript / 370 KiB total library; the per-file 64 KiB raw limit remains. The three optional memory MCP tools are separate from the 97 browser tools.

### 2.41.0

Human-like interaction layer: 26 new actions across pointer, scroll, keyboard, forms and touch, with measured pacing, explicit `via` and fail-closed fallbacks, plus 3-tier Focus Guard (`strict`/`smart`/`allow`), CDP focus firewall, agent window isolation, and Wave 6 (substring & rich-text formatting, Sigma-Lognormal & Steering Law kinematics, mobile handedness + touch-gyro coupling, and modern CDP sensors). 96 tools, 6 permissions, **1018 test**, 13/13 gates, total lib 361.9KB/362KB. See `docs/human/WAVE-1.md`.

### 2.40.0

- **Cross-origin xCaptcha**: `_2cFrame2` is resolved by `Page.getFrameTree` +
  `Page.createIsolatedWorld`; the same-origin 2captcha proxy path is retained.
- **Strict success**: only `input[name="wcaptcha_response"]` (or
  `__wcaptcha.solved() === true`) counts; checkbox heuristics no longer produce
  a fake pass.
- **Frame tools**: `challenge_shot` / `challenge_answer` operate on the xCaptcha
  frame, with 8 tiles and masked token evidence.
- **Local solver**: host-side EasyOCR pair matcher for xcaptcha 2-of-8;
  2captcha API key remains optional and off by default.
- **Eval**: strict 3-target live runner, failure-only diagnostics, backend lane
  guard and pre-commit hook.
- Live evidence: reCAPTCHA v2 PASS, xcaptcha.com PASS; login target fail-closed
  when local OCR confidence is low. 47 tools, 6 permissions,
  **671 test**, 13/13 gates, total lib 270.3KB/280KB.

### 2.39.18
- **P2d - inspect/forms slices**: moved `snapshot`, `read_text`, `evaluate`, `cdp_raw` and `fill_form`, `select_option`, `set_value`, `upload_file` into `lib/tools/{inspect,forms}.js`; `lib/tools.js` is 27.3KB.
- **P2e - verification**: 47 tools / 47 mapped actions, 3 `tools.js` exports, **637 test**, 13/13 gates, 0 cycles.
- **P3 - batch CI**: added `.github/workflows/batch-gate.yml` for `integration/wave-*`; one full gate per wave.
- **Guardrails**: snapshot refreshed for two new modules; package v2.39.18 unsigned.

### 2.39.17
- **P2c - navigation slice**: moved `tabs_open`, `navigate`, `navigate_back`, `navigate_forward`, `navigate_reload`, `wait_for`, `handle_dialog` and the history helper into `lib/tools/navigation.js`.
- **Contract**: 47 tools, 3 `tools.js` exports, registration order unchanged; **637 test**; total lib 264.7KB/280KB.
- **Guardrails**: snapshot refreshed for one new module; **13/13** gates; package v2.39.17 unsigned.

### 2.39.16
- **P2b - tabs tool slice**: moved `tabs_list`, `tabs_activate`, `tabs_close`, `tabs_lease` into `lib/tools/tabs.js` with explicit context objects.
- **Contract**: 47 tools, 3 `tools.js` exports, registration order unchanged; **637 test**; total lib 264.5KB/280KB.
- **Guardrails**: snapshot refreshed for one new module; **13/13** gates; package v2.39.16 unsigned.

### 2.39.15
- **P1 - perf budget**: raised total lib gzip cap **266KB -> 280KB** for the 20-agent program; current 264.3KB, 15.7KB headroom.
- **Perf report**: added `scripts/perf-budget.mjs` (raw, concatenated gzip, per-file gzip sum, package size, largest files).
- **Contract**: 47 tools, 6 permissions, **637 test**; **13/13** gates; package v2.39.15 unsigned.

### 2.39.14
- **T7.5 - tools core split**: moved `TOOLS`, `te`, timeout/label constants and URL/selector helpers to `lib/tools-core.js`; `lib/tools.js` still re-exports the same three names.
- **Format experiment rejected**: Prettier would add ~2.5KB gzip, pushing total lib over 266KB. `registerTools` stays minified/frozen.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 264.3KB/266KB; largest 48.1KB.
- **Guardrails**: snapshot refreshed for 1 new module; **13/13** gates; package v2.39.14 unsigned.

### 2.39.13
- **T7.4 - AI chat/AGI split**: moved AGI dispatch, chat turn/stream, prompt chain/history and the shared stop flag into `lib/ai/{agi,chat-turn,chat-history,chat-state}.mjs`; `lib/ai/chat.mjs` is a facade.
- **No cycle**: AGI calls `runPromptChainLoop` only; chat-turn calls AGI. No bridge needed.
- **Contract**: 42 `ai-studio` exports, 47 tools, 6 permissions, **637 test**; total lib 264.2KB/266KB; largest 48.7KB.
- **Guardrails**: snapshot refreshed for 4 new modules; **13/13** gates; package v2.39.13 unsigned.

### 2.39.12
- **T7.3 - Claude parity split**: moved sanitizer, session images/cursor, domain/plan state and GIF recorder into `lib/claude/*.mjs`; `lib/claude-parity.mjs` retains indicator/computer/shortcut/emulate code.
- **Contract**: 26 `claude-parity` exports unchanged; 47 tools, 6 permissions, **637 test**; total lib 264.1KB/266KB.
- **Guardrails**: public API snapshot refreshed for 4 new modules; 0 cycles; **13/13** gates; package v2.39.12 unsigned.

### 2.39.11
- **T7.2 - AI UI split**: moved model catalog, showcase/tab-group and side-panel runtime into `lib/ai/{ui-models,ui-showcase,ui-sidepanel}.mjs`; `lib/ai/ui.mjs` is a facade.
- **Contract**: 42 `ai-studio` exports, 47 tools, 6 permissions, **637 test**; total lib 263.6KB/266KB.
- **Guardrails**: public API snapshot refreshed for 3 new modules; 0 cycles; **13/13** gates; package v2.39.11 unsigned.

### 2.39.10
- **T7.1 - AI automation split**: moved DOM/human helpers, email/CAPTCHA/upload/model skills and browser-action batches into `lib/ai/{dom-actions,automation-skills,browser-actions}.mjs`; `lib/ai/automation.mjs` is a facade.
- **Contract**: 42 `ai-studio` exports, 47 tools, 6 permissions, **637 test**; total lib 263.5KB/266KB.
- **Guardrails**: public API snapshot refreshed for 3 new modules; 0 cycles; **13/13** gates; package v2.39.10 unsigned.

### 2.39.9
- **T6/T7 - AI studio split**: moved office/document skills, browser automation/CAPTCHA/upload/model skills, AGI dispatch + chat/stream/prompt-chain, side-panel/UI, and emulation into `lib/ai/*.mjs`; shared state lives in `lib/ai/state.mjs`.
- **Facade**: `lib/ai-studio.mjs` is now 598 bytes and re-exports the same 42 names; old vs new export-key sets verified equal.
- **No circular import**: AGI dispatch and chat remain in one module because they call each other.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 263.0KB/266KB; largest module 81.4KB (was 235.0KB).
- **24/24** captcha tests, **13/13** gates; package v2.39.9 unsigned.

### 2.39.8
- **T5c - challenge engine split**: moved `collectBotDetectionExpression`, `probeChallengeGrid`, `ensureTabAwake`, `domClickChallengeTarget`, `captureChallengeShot` and `executeSolveChallenge` to `lib/captcha/challenge.mjs`.
- **Facade**: `lib/os-matrix.mjs` is now a 430-byte re-export facade; `lib/captcha/index.mjs` re-exports the challenge engine.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 261.9KB/266KB (-0.4KB).
- **24/24** captcha tests, **12/12** gates; package v2.39.8 unsigned.

### 2.39.7
- **T5b - audit split**: moved auth/OTP, storage, performance, diagnostics, UI/UX, CSS auto-fix and auto-QA into `lib/os-matrix/audits.mjs`; extracted shared `evalCdp` to `lib/os-matrix/eval.mjs`.
- **Facade**: `lib/os-matrix.mjs` re-exports both modules; `collectBotDetectionExpression` and challenge functions stay until T5c.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 262.3KB/266KB.
- **24/24** captcha tests, **12/12** gates; package v2.39.7 unsigned.

### 2.39.6
- **T5a - device/emulation split**: moved `OS_DP`, `DEVICE_PRESETS`, `DEVICE_SUITES`, `ALIAS_DEV`, `resolveDevicePreset`, `applyOsDeviceEmulation`, `clearOsDeviceEmulation`, `platformProbeExpr`, `monkeyInteractiveProbeExpr` to `lib/os-matrix/browser.mjs`; `os-matrix` re-exports the module.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 262.2KB/266KB (+0.2KB).
- **24/24** captcha tests, **12/12** gates; package v2.39.6 unsigned.

### 2.39.5
- **T4 - challenge grid/answer split**: moved `buildChallengeGridProbeExpression`, `mapChallengeTiles`, `geometricGridFromRect`, `CHALLENGE_CHECKBOX_SELECTORS` to `lib/captcha/answer/grid.mjs`; moved `makeChallengeId`, `rememberChallenge`, `takeChallenge` and the challenge cache to `lib/captcha/answer/cache.mjs`; added `answer/index.mjs` and re-exported from the captcha facade.
- **Kept in os-matrix** (internal `evalCdp` dependency): `probeChallengeGrid`, `domClickChallengeTarget`, `captureChallengeShot`.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib **262.0KB/262KB** (zero headroom).
- **24/24** captcha tests, **12/12** gates; package v2.39.5 unsigned.

### 2.39.4
- **T3 - 2Captcha solver extraction**: moved `maskCaptchaSecret`, `resolveTwoCaptchaConfig`, `planTwoCaptchaRequest`, `parseTwoCaptchaResponse`, `buildTwoCaptchaInjectExpression`, `solveWithTwoCaptcha` and URL/config constants to `lib/captcha/solve/twocaptcha.mjs`; added `solve/index.mjs`, re-exported from `lib/captcha/index.mjs`; `os-matrix` keeps the same exports.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 261.8KB/262KB (fits).
- **24/24** captcha tests, **12/12** gates; package v2.39.4 unsigned.

### 2.39.3
- **Fix human typo default**: `buildTypingSchedule(...,{ typoRate:0 })` now disables typos instead of falling back to `0.02`; explicit `typoRate` is honored, default realistic behavior is unchanged when omitted.
- **Flake fix**: T74.6 passes `typoRate:0` and asserts two keys, removing the ~4% random `keys 4 !== 2` failure that hit self-hosted CI.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 261.9KB/262KB. 8/8 human tests, 12/12 gates; package v2.39.3 unsigned.

### 2.39.2
- **T2 - xCaptcha probe**: new `lib/captcha/probe/xcaptcha.mjs` with a read-only probe for the same-origin `#_2cFrame2` widget (cells, confirm state, sprite length); wired before the answer flow and re-exported from `lib/os-matrix.mjs`.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 261.9KB/262KB (+0.2KB).
- **24/24** captcha tests, **12/12** gates; package v2.39.2 unsigned.

### 2.39.1
- **T1 - captcha module split**: moved `geeTestSliderProbeExpression()` to `lib/captcha/probe/geetest.mjs`; added `lib/captcha/probe/index.mjs` and `lib/captcha/index.mjs` facades; `lib/os-matrix.mjs` imports and re-exports it, so existing imports and the `challenge_shot` path are unchanged.
- **Contract**: 47 tools, 6 permissions, **637 test**; total lib 261.7KB/262KB (+0.2KB).
- **24/24** targeted captcha tests, **12/12** gates; package v2.39.1 unsigned.

### 2.39.0
- **T163 - xCaptcha frame-DOM solver**: `challengeType:"xcaptcha"` with `challengeTiles:[a,b]` clicks `.cell` tiles and `button.primary` inside `#_2cFrame2.contentDocument`, then verifies the token. This bypasses the closed-widget hit-testing bug where visual clicks landed on the login buttons.
- **reCAPTCHA v3**: `challengeType:"recaptcha_v3"` calls `grecaptcha.execute(sitekey,{action})`, writes `g-recaptcha-response`, and supports `recaptchaSitekey`/`recaptchaAction`.
- **Real evidence**: 2captcha login -> Google -> xCaptcha pair `MAO` + `CE6` (tiles [0,5]) -> `Challenge xcaptcha: true`, `tokenPresent:true`, Google account chooser opened; v3 token length 2489.
- **637 test**, 12/12 gates, total lib 261.5KB/**262KB**. Six permissions, 47 tools, artifact unsigned.

### 2.38.0
- **T162 - xCaptcha text/click login handoff**: detects `#__xCaptchaDiv` / xcaptcha iframes as provider `xcaptcha`, and when no DOM archetype exists returns `archetype:"vision"` with `requiresVisualSelection:true`, `challengeRect` (300x455 centered), `viewport`, and a hint instead of throwing `E_REF_NOT_FOUND: No checkbox`.
- **Real evidence**: `2captcha.com/vi/auth/login` → Google login opens an xCaptcha "Ghép 2 phần tử" modal; `solveChallenge auto` now returns `Challenge vision: false` (no error), and the host can solve the pair via a screenshot + coordinate clicks.
- **637 test**, 12/12 gates, `lib/*.js` 123.4KB/128KB, total lib 260.9KB/**262KB**. Six permissions, 47 tools, artifact unsigned.

### 2.37.0
- **T161 - GeeTest v4 background-image slider**: `challengeSliderOffset` keeps the canvas paths (fullbg diff, gray fallback) and adds a v4 path that reads `.geetest_bg` / `.geetest_slice_bg` CSS `background-image` URLs, decodes them, and runs alpha-masked Sobel + NCC at the slice's aligned y, accounting for CSS scale and the slice element offset. Returns `method:"v4-bg-image"` and `score`; the probe now evaluates with `awaitPromise`.
- **Drag target**: bot detection accepts `.geetest_slider .geetest_btn` (v4) in addition to `.geetest_slider_button` (v3).
- **Real evidence**: 2captcha GeeTest v4 offset 220 (score 0.757) → extension slider drag → `Verification Success`; cross-checked 212 on gt4.geetest.com and 134 on NopeCHA, both `Verification Success`. 2captcha v3 still blocked by `api.geevisit.com` 403 / responseStatus 0.
- **636 test**, 12/12 gates, `lib/*.js` 123.4KB/128KB, total lib 260.7KB/**262KB**. Six permissions, 47 tools, artifact unsigned.

### 2.36.0
- **T159 - exact GeeTest gap via full-background diff**: `challengeSliderOffset` now compares canvas 0 (background with gap) against canvas 2 (full background) and uses the diff bounding box as the gap, falling back to the gray-component detector when the diff is empty. The response carries `method:"fullbg-diff" | "gray-component"`.
- **Real evidence**: two fresh GeeTest challenges measured diff/piece boxes `(143,64,47,44)` → offset 143 and `(140,75,51,51)` → offset 140; drag mapping is 1:1 (holding +50 moved the piece to x=50). GeeTest still returned `Network failure` (113) after validation, and the red **"Thử lại"** link reopens a fresh challenge with no attempt cap.
- **636 test**, 12/12 gates, `lib/*.js` 123.4KB/128KB, total lib 259.6KB/260KB. Six permissions, 47 tools, artifact unsigned.

### 2.35.0
- **T158 - pixel GeeTest slider offset**: `challenge_shot { challengeSliderOffset:true }` analyzes the GeeTest canvases (background gray connected component + piece alpha) and returns gap/piece boxes plus `offsetLeft`/`offsetCenter`. Fresh real challenge measured gap (166,57)-(208,93), piece (0,54)-(44,94) -> offsetLeft 166 / offsetCenter 164.
- GeeTest demo then returned "Network failure" before validation, so it remains a handoff/2captcha case; the measurement itself is deterministic and token-cheap.
- **636 test**, 12/12 gates, `lib/*.js` 123.4KB/128KB, total lib 259.3KB/260KB. Six permissions, 47 tools, artifact unsigned.

### 2.34.0
- **T157 - generic vision shot**: `challenge_shot` accepts `challengeRect` / `challengeSelector`, so the host can capture GeeTest, MTCaptcha, KeyCAPTCHA, Turnstile or any custom widget; the PNG still goes to `Downloads/opencode-captcha/<id>.png` and the result carries path + rect (no base64).
- **Real evidence**: MTCaptcha text image solved (`lWSR` -> "Verified Successfully"); Turnstile remains solved; Normal/Click/reCAPTCHA v2 regression passes. GeeTest slider detected/dragged via touch but **not passed** (wrong position/attempt limit/network failure); KeyCAPTCHA vendor is discontinued (blank widget).
- **635 test**, 12/12 gates, `lib/*.js` gzip 123.4KB/128KB, total lib gzip 258.4KB/259KB, largest `.mjs` 235.0KB. Six permissions, 47 tools, artifact unsigned.

### 2.33.0
- **T156 - host-LLM vision loop on real demos**: `challenge_shot` captures the live challenge region, saves it to `Downloads/opencode-captcha/<challengeId>.png`, and returns **path + tile coordinates** (no base64; `challengeShotBase64:true` optional). Supports 3x3 and 4x4 via `challengeGridCols/Rows`; `challenge_answer` clicks the chosen tiles through trusted CDP input and verifies, rejecting stale `challengeId`s. Page overlays were removed because they stalled capture on real bframes.
- **Real evidence, zero API cost**: Normal captcha `W9H5K` accepted; Click captcha bike→key→bone accepted; real reCAPTCHA v2 image grids "xe hơi" (4,7,8) and "xe mô tô" (2,3,5,6) solved with `tokenPresent:true`/`success:true`; real Cloudflare interstitial on Bing passed. The host LLM (Claude) read the images — no local model, no 2captcha key.
- **635 test**, 12/12 gates, `lib/*.js` gzip 123.4KB/128KB, total lib gzip 258.2KB/259KB, largest `.mjs` 235.0KB. Six permissions, 47 tools, artifact unsigned.

### 2.32.0
- **T153 - 2Captcha API solver (token-minimal)**: `executeSolveChallenge` gains an `api_2captcha` path (in.php -> poll res.php -> inject token via discovered callback -> verify). Supports recaptcha v2/v3, Turnstile, hCaptcha and FunCaptcha method mapping. API key comes from `chrome.storage.local["oc:captcha_config:v1"]` or a one-shot `captchaApiKey`; it is never returned and tokens are masked. One `click` call replaces agent-side polling/snapshot loops.
- **T154 - vision-LLM loop for real image challenges**: when Google escalates, the extension probes the cross-origin `api2/bframe` OOPIF (via `Page.getFrameTree` + `Page.createIsolatedWorld`, with geometric fallback), returns `requiresVisualSelection`, `promptText`, tile indexes/coordinates and a `challengeRect`; the host LLM (Codex/Claude/OpenCode) screenshots that region and answers with `challengeTiles`, so the whole loop stays token-minimal and needs no paid API.
- **T155 - resilient challenge clicking**: tab wake-up (`ensureTabAwake`), one retry on `Input.dispatchMouseEvent` timeout, and a per-frame DOM-click fallback. Added detection for the Cloudflare managed interstitial (`#turnstile-widget`, `.captcha .checkbox`, `cf-turnstile-response`, "Một bước cuối cùng") - this solved a **real Cloudflare challenge on Bing** in the user's profile (`solved:true, tokenPresent:true`, challenge cleared) at zero API cost.
- **Tests/evidence**: **634 test**, 12/12 gates, `lib/*.js` gzip 123.4KB/128KB, total lib gzip 257.0KB/258KB, largest `.mjs` 235.0KB. Live: Turnstile 5/5; 2captcha demo required steps 4/4 (paid solve SKIP until a key is configured). Six permissions, 47 tools, artifact unsigned.

### 2.31.0
- **P1 runtime integration (M02/M03)**: `lib/perception.js` is shipped again; `click` now runs 5-point `elementsFromPoint` actionability by default (`actionability5:false` to opt out), snapshot diffs emit a Merkle region summary plus `data.merkle`, `moveHumanPointer` defaults to WindMouse, and human typing defaults to the realistic/rollover schedule. Covered elements now fail with `E_NOT_INTERACTIVE` before dispatch; existing `Diff vs snapshot #N` contracts are unchanged.
- **P1 live evidence**: `npm run live:m02-m03` **12/12** (including covered target, WindMouse/typing flags, Merkle) and new `npm run live:captcha` **5/5** (local fixture + Cloudflare Turnstile `3x00000000000000000000FF` test-key widget, not a production site).
- **P2 split + budget**: `lib/ai-studio.mjs` split into `ai-provider.mjs` (config/key vault/fetch) and `ai-catalog.mjs` (static AGI catalog/tree); main module **235.0KB raw**. Total gzip budget lowered **260→255KB**, `.mjs` per-file **320→245KB**.
- **Security**: removed the embedded Gemini `AQ.*` key from `lib/ai-studio.mjs`; the default config now has no provider key and reports `local_copilot`. Users must supply their own key. Any previously exposed key still requires rotation.
- **613 test**, 47 tools, gate 12/12, `lib/*.js` gzip 123.4KB / 128KB, total lib gzip 248.8KB / 255KB; six Chrome permissions, no new permission.

### 2.30.0
- **M02/M03 release integrity**: moved `lib/perception.mjs` to `test/helpers/perception.mjs` (test-only, not shipped), kept `lib/stealth-v2.mjs` as runtime code imported by `lib/auth.js`, added `.mjs` to the release secret scan, added a total-lib gzip budget next to the legacy `lib/*.js` cap, and synchronized version/test-count docs to **609 test**.
- **609 test**, 47 tools, gate 12/12, `lib/*.js` gzip 119.6KB / 128KB, total lib gzip 244.4KB / 260KB; no new permission.

### 2.29.0
- **Reverse-Engineered Google Workspace Adapter, `@tab` Mentions & 10-Prompt Chained Loop (`Prompt 1 -> Prompt 10`) (T141, T142)**: Reverse-engineered OpenAI ChatGPT / Codex (`hehggadaopoacecdllhhajmbjkdcmajg` v1.26.1020.11845 `chunks/google-workspace-BnXIlG7d.js`, `chunks/codex-work-sidepanel-CCrbBg1a.js`, `content-scripts/side-chat-tab-mentions.js`) and Anthropic Claude in Chrome (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102); implemented `parseGoogleWorkspaceUrl`, `cleanGoogleExportMarkdown`, `searchTabMentions` (`@tab:id`), and `runPromptChainLoop` (`emulate { action: "prompt_chain", steps: 10 }`) where the output of Prompt $n$ explicitly feeds into the input of Prompt $n+1$ for $n = 1 \dots 10$ (`lib/ai-studio.mjs`, `docs/PLAN-v2.29.md`).
- **Multi-Provider AI Client (`Gemini AIza* / AQ.*`, `OpenAI`, `Claude`, `OpenRouter`) & OAuth Account Linker (T143, T144)**: `getAiConfig`, `setAiConfig`, `maskApiKey`, `detectKeyProvider`, `callAiProvider`, and `linkAiAccountOAuth` (`emulate { action: "ai_config" | "ai_oauth_link" }`) store masked credentials in `chrome.storage.local` (`oc:ai_config:v1`), support Google AI Studio (`AIza*`) and Vertex/Google (`AQ.*` with `x-goog-api-key`) keys, and link signed-in browser sessions (`CODEX_WORK_SIDE_PANEL_AUTH_STATE` parity).
- **Office & Web Productivity Co-Pilot (`word_edit`, `ppt_create`, `web_read`) (T145–T147)**: `runWordEditSkill` (`emulate { action: "word_edit" }`) detects Google Docs, MS Word Online, ContentEditable, and Textarea editors, probes iframe selection via synthetic `ClipboardEvent("copy")`, injects formatted headings/tables, and mounts a floating `.doc` (WordprocessingML-compatible) download studio (`#__oc_word_studio`); `runPptCreateSkill` (`emulate { action: "ppt_create" }`) builds multi-slide presentations and mounts an interactive HTML5/SVG Slide Deck Studio (`#__oc_ppt_studio`) with Prev/Next navigation and speaker notes; `runWebReadSkill` (`emulate { action: "web_read" }`) extracts clean articles, headings, tables, links, and executive Markdown summaries.
- **Autonomous Multi-Step Chat Agent Loop, Control Center V5.0 UI & 62 OpenCode Subagents (T148–T150)**: `runAiChatTurn` (`emulate { action: "ai_chat" }` / `oc:chat-send`) chains `update_plan` -> `web_read` -> `word_edit` -> `ppt_create` -> `callAiProvider`; upgraded `popup.html`, `popup.css`, and `popup.js` with `#ai-chat-studio`, `#open-ai-chat`, provider/model selectors, API key vault, OAuth linker, and 1-click skill chips (`📄 Soạn/Sửa Word`, `📊 Tạo Slide PPT`, `🌐 Đọc & Tóm tắt Web`, `🔁 Loop 10 Prompts`); expanded OpenCode subagents to **62** (`+ai-chat-orchestrator`, `+oauth-provider-linker`, `+office-doc-ppt-specialist`, `+web-research-synthesizer`).
- **590 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.28.0
- **Unified Computer Use (`computer`), Region Zoom/Scale Screenshot & Sequential `browser_batch` (T131, T132)**: `emulate { action: "computer" }` (`lib/claude-parity.mjs`, `lib/tools-extras.js`, `mcp/src/index.js`) implements all 15 Claude in Chrome (`fcoeoabgfenejglbffodgkkbkcdhcgfn` v1.0.102) actions (`left_click`, `right_click`, `double_click`, `triple_click`, `middle_click`, `left_click_drag`, `hover`, `mouse_move`, `type`, `key` with `repeat` and `Ctrl/Cmd + +/-/0` zoom-shortcut guard, `wait`, `scroll`, `scroll_to`, `screenshot`, `zoom` region crop `[x0, y0, x1, y1]`, and `cursor_position`); `screenshot` adds `region`, `scale`, and session `imageId` storage (`img_1..img_25`); `emulate { action: "batch" | "browser_batch" }` executes sequential multi-step actions in one round-trip with automatic stop-on-error and in-page Stop button check.
- **Pure-JS Animated GIF89a Creator & Visual Overlay Engine (`gif_creator`) (T133)**: `emulate { action: "gif_creator", gifAction: "start_recording" | "stop_recording" | "capture_frame" | "export" | "clear" | "status" }` (`lib/claude-parity.mjs`) encodes multi-frame animated GIF89a with LZW compression and renders visual overlays directly onto RGBA frame buffers: concentric orange click rings, red drag arrows, dark pill 3x5 bitmap action labels, `#C96442` bottom progress bar, and corner watermark.
- **Prompt Injection Defense, Unicode Sanitizer & Secret Redaction (`audit { mode: "prompt_injection" }`) (T134)**: `sanitizePromptInjectionText` scrubs invisible Braille (`\u2800`), zero-width spaces, directional overrides, and `\p{Default_Ignorable_Code_Point}` characters across `snapshot`, `read_text`, and `find`; `sanitizeJsOutput` recursively redacts JWTs, 32+ char hex secrets, cookies, and sensitive keys in `evaluate { redactSecrets: true }`; `audit { mode: "prompt_injection" }` scans hidden DOM nodes, attributes, deceptive URLs (`user:pass@host` & IDN `xn--`), and invisible Unicode characters.
- **Plan Governance (`update_plan`), In-Page Agent Visual Indicator (`agent_indicator`), Saved `/command` Shortcuts & Coordinate File Drop (T135–T137)**: `emulate { action: "update_plan", domains, approach, permissionMode }` + `checkDomainTransitionGuard`; `emulate { action: "agent_indicator" | "agent_glow" }` renders a Shadow DOM pulsing terracotta glow border (`#claude-agent-glow-border`), smooth SVG Phantom Cursor (`#claude-phantom-cursor`), and floating Stop Agent button (`#claude-agent-stop-button`) with automatic hide-before-capture restoration; `emulate { action: "shortcuts_list" | "shortcuts_save" | "shortcuts_delete" | "shortcuts_execute" }` provides built-in `/qa`, `/autofix`, `/security-scan`, `/extract-article`, `/record-gif` + custom `chrome.alarms` scheduled workflows; `upload_file` supports `imageId`, base64 `files`, and synthetic `DragEvent("drop")` at `coordinate: [x, y]`; `read_text { mode: "article" }`, `find { query }`, `navigate { url: "back" | "forward" }`, and `emulate { action: "tabs_context" }`.
- **Control Center V4.5, Reusable Lessons-Learned Playbook & 58 OpenCode Subagents (T138–T140)**: `#agent-glow-toggle` (`Glow`), `#inspect-prompt-scan` (`✦ Guard Scan`), `#inspect-gif-export` (`✦ GIF Storyboard`), and `/command` palette execution in `popup.*` (`formatPromptInjectionSummary` in `lib/popup-helpers.js`); cross-project `docs/LESSONS-LEARNED.md` & `D:\Tools\LESSONS-LEARNED-PLAYBOOK.md`; and 58 OpenCode subagents (`+claude-parity-architect`, `+prompt-injection-defender`, `+gif-storyboard-engineer`, `+shortcuts-workflow-curator`).
- **581 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.27.0
- **Autonomous Self-Healing CSS/DOM & Visual Diff AI Auto-Fixer (`audit { mode: "auto_fix" }` / `emulate { action: "css_patch" | "css_patch_clear" }`) (T126–T129)**: `auditAutoFix`, `applyLiveCssFix`, `rollbackLiveCssFix`, `buildCssPatchText`, and `buildUnifiedGitDiff` (`lib/os-matrix.mjs`, `lib/tools-extras.js`, `lib/capabilities.js`, `mcp/src/index.js`) execute a 4-stage closed-loop self-healing pipeline: (1) Before Responsive & UI/UX Audit, (2) Live CDP CSS Injection via `<style id="__oc_autofix_css__" data-oc-autofix="true">`, (3) Post-Injection Verification Sweep confirming `afterScore = 100/100` and zero horizontal overflow (`verifiedFixed: true`), and (4) Persist or Rollback (`persistFix: true|false`) with ready-to-apply `stylesheetPatch` and unified `gitDiff`; `audit { mode: "auto_qa" | "responsive" | "os_matrix", autoFix: true }` automatically self-heals layout defects during QA runs.
- **AST & Gzip Headroom Optimization (`lib/*.js` < 118 KB) + Control Center V4.4 & 54 OpenCode Subagents (T130)**: Offloaded heavy page-evaluation expressions from `lib/auth.js` (`54.4 KB` -> `9.3 KB` raw) into `lib/os-matrix.mjs`, reducing `lib/*.js` gzip from `127.5 KB` down to `~116 KB` (`>11 KB` headroom below the `128 KB` MV3 budget); added `#inspect-autofix` (`✦ Auto-Fix CSS (100/100)`) button and `formatAutoFixSummary` (`lib/popup-helpers.js`, `popup.html`, `popup.js`, `background.js`), and expanded OpenCode subagents to 54 (`+css-autofix-engineer`, `+visual-diff-healer`).
- **575 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.26.0
- **Universal Cross-OS & Multi-Platform Emulation Matrix (`25+ OS/Devices` & `35+ OS Aliases`) (T121–T123)**: `lib/os-matrix.mjs` (`OS_DP`, `DEVICE_PRESETS`, `DEVICE_SUITES`, `applyOsDeviceEmulation`) adds accurate viewport metrics, User-Agent strings, Sec-CH-UA Client Hints (`userAgentMetadata`), touch/pointer/D-Pad/10-Foot input modes (`inputMode: "pointer" | "touch" | "dpad" | "dpad_10ft"`), and safe-area CSS insets across **25 OS & device profiles**: Windows 11 (`win11_desktop`, `desktop_fhd`, `laptop`), macOS Sequoia (`macos_sequoia`, `imac_sequoia`), ChromeOS (`chromeos`), 6 Linux desktop distros (`linux_ubuntu`, `linux_mint`, `linux_fedora`, `linux_manjaro`, `linux_elementary`, `linux_zorin`), iOS 18 (`iphone_13`, `iphone_15_pro_max`, `iphone_se`), iPadOS 18 (`ipad`, `ipad_pro`), Android 15 (`pixel_8`), OriginOS 4 (`vivo_v2417a`), HarmonyOS 4.2 (`harmonyos`), HarmonyOS NEXT 5.0 (`harmonyos_next` `OpenHarmony 5.0; ArkWeb`), GrapheneOS (`grapheneos`), LineageOS 21 (`lineageos`), Ubuntu Touch (`ubuntu_touch`), Sailfish OS 4.6 (`sailfish_os`), KaiOS 3.1 (`kaios` `240×320` non-touch D-Pad), LG webOS Smart TV (`lg_webos_tv` `1920×1080` 10-Foot UI), and Hisense VIDAA OS (`hisense_vidaa_tv` `1920×1080` 10-Foot UI).
- **Autonomous QA Tester Engine (`audit { mode: "auto_qa" | "os_matrix" }`) (T124)**: `auditAutoQa` (`lib/os-matrix.mjs`, `lib/tools-extras.js`, `background.js`, `mcp/src/index.js`) unifies 6 automated QA stages (Cross-OS Responsive Matrix 30%, UI/UX Layout Critic 20%, Console/Network Diagnostics 20%, WCAG 2.2 AA A11y 10%, Safe Interactive Monkey + KaiOS D-Pad & Smart TV 10-Foot UI probes 10%, and Core Web Vitals 10%) into a single `0..100` `qaScore`, `verdict` (`PASS` / `NEEDS_WORK` / `FAIL`), and `testerReplacementReady` certification.
- **Control Center V4.3, 10-Loop Sequential UI/UX Evolution & 52 OpenCode Subagents (T125)**: `#inspect-auto-qa` (`✦ Auto-QA Tester (22+ OS)`) + `#inspect-responsive` (`✦ Ma trận Đa Màn Hình`), 6-card Cross-OS Matrix (`Mobile`, `Tablet`, `Desktop`, `Linux (6)`, `Alt OS`, `TV/KaiOS`), categorized `<optgroup>` 25-OS selector in `popup.*`, DrawSI MCP synchronization (`rev 11`), and 52 OpenCode subagents (`+cross-platform-os-engineer`, `+autonomous-qa-tester`).
- **570 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.25.0
- **Multi-Screen Responsive Testing Engine & Vision-LLM MCP Integration (T115–T120)**: `audit { mode: "responsive" }` / `chrome_page { action: "responsive_audit" }` sweeps `Mobile (375×812 - iPhone 13)`, `Tablet (768×1024 - iPad)`, `Desktop (1440×900)` (`suite: "default_3" | "mobile_suite" | "full_matrix"`) or custom device presets (`DEVICE_PRESETS`: `iphone_se`, `iphone_13`, `iphone_15_pro_max`, `pixel_8`, `vivo_v2417a`, `ipad`, `ipad_pro`, `laptop`, `desktop`, `desktop_fhd`), captures per-viewport screenshots returned directly as MCP `{ type: "image" }` blocks for Vision LLMs, detects `overflow-x` (`HORIZONTAL_OVERFLOW`), `ELEMENT_OVERLAP`, `BROKEN_MENU`, `CLIPPED_TEXT`, `TINY_TOUCH_TARGET`, and `DISTORTED_IMAGE`, and auto-generates CSS `@media` fix patches (`cssFixes`) while restoring `Emulation.clearDeviceMetricsOverride` in `finally` (`lib/tools-extras.js`, `lib/auth.js`, `mcp/src/index.js`).
- **Device Emulation Presets & Responsively-Style Multi-Tab Sync Mirror**: `emulate { action: "device" | "devices_list" | "sync_mirror" }` (`chrome_page { action: "emulate_device" | "emulate_devices_list" | "emulate_sync_mirror" }`) switches viewport + touch + orientation by preset ID and mirrors `scroll` (`scrollRatioY`), `click` (`selector`), and `input` (`selector`, `value`) across multiple open tabs (`lib/tools-extras.js`, `lib/capabilities.js`).
- **Control Center V4.2 & 50 OpenCode Subagents**: `#inspect-responsive` (`✦ Đa màn hình (3x)`) one-click inspector in `popup.*` (`formatResponsiveSummary` in `lib/popup-helpers.js`), and 50 OpenCode subagents (`+responsive-matrix-engineer`, `+multiscreen-sync-architect`).
- **565 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.24.0
- **UI/UX Visual Layout Critic, Background Full-Page Screenshot & Tab Hygiene (T111–T114)**: `audit { mode: "ui_ux" }` layout critic (`lib/auth.js`), background `screenshot { fullPage: true }` via `Page.startScreencast` (`lib/tools.js`), `tabs_lease { action: "cleanup_duplicates" }` protecting active/pinned/Zalo tabs (`lib/leases.js`), and Control Center V4.1 Bento UI (`popup.*`).
- **559 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.23.0
- **Zero Focus Stealing (`B-18`) & Smart Tab Reuse (`B-19`) (T106)**: `preventFocusSteal: true` (`lib/config.js`, `lib/tools.js`, `lib/tools-actions.js`) replaces `Page.bringToFront` and `chrome.windows.update({ focused: true })` with CDP `Emulation.setFocusEmulationEnabled({ enabled: true })` + `Page.setWebLifecycleState({ state: "active" })` so background tabs execute keystrokes, clicks, and screenshots without stealing OS window focus or switching away from the user's active tab (`Zalo`, `DrawSI`, IDE); `reuseExistingTab: true` binds each `clientId` to a single reusable background working tab (`reused: true`) instead of spawning extra tabs on `tabs_open`.
- **Semantic Self-Healing Selectors (T107)**: `click` and `type` support `heal: true` (`healSelector` in `lib/dom.js`), scoring visible interactive candidates by token overlap, text, role, `id`, `data-testid`, and `name`, automatically healing broken selectors (`healed: { from, to, confidence }`) in a single RPC round-trip.
- **Challenge `inspect_params` & Delta Diagnostics (T108)**: `click { solveChallenge: true, challengeType: "inspect_params" }` extracts `provider`, `sitekey`, `dataAction`, `cdata`, `callbackPaths`, `iframes`, and `hasResponseField`; `audit { mode: "delta" }` compares current tab health against the per-tab baseline (`hadBaseline`, `baselineScore`, `scoreDelta`, `regressed`, `newConsoleErrors`, `newFailedRequests`) (`lib/auth.js`, `lib/tools-extras.js`).
- **Trace Workflow & Playwright Codegen + Control Center V4.0 (T105, T109–T110)**: `trace { action: "export_workflow" | "export_playwright" }` (`lib/tools-trace.js`); `#last-error-fix` Quick-Fix CTA, `#cfg-prevent-focus`, `#cfg-reuse-tab`, `#trace-export-wf`, and `#trace-export-pw` in `popup.*`; 46 OpenCode subagents (`+selector-self-healing-engineer`, `+workflow-codegen-architect`); and `test/live/phase-i.mjs` background-only live Chrome verification.
- **554 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.22.0
- **4-Layer Root-Cause Error Diagnostics & History Ring Buffer (T99)**: `explainErrorCode`, `ToolError.why`, and `LastErrorStore` (`maxHistory = 20`, `.list()`, secret redaction) in `lib/errors.js` and `lib/last-error.js`, plus `E_BRIDGE_DOWN` / `E_BRIDGE_STALE` / `E_AUTH` socket diagnostics in `background.js` and high-contrast red `.error-box` (`#last-error-why`, `#last-error-hint`, `#last-error-details-wrap`, `#copy-error`) in `popup.*`.
- **Structured Multi-Mode Page Extraction (T100)**: `read_text { mode: "text" | "markdown" | "tables" | "links" | "forms" | "structured" }` extracting clean Markdown, structured HTML tables (`headers`, `rows`, `rowCount`), links (`text`, `href`, `external`), forms (`fields`, `label`, `selector`), and page metadata (`meta`, `headings`, `jsonLdCount`) (`lib/tools.js`).
- **Unified QA Flight Recorder & Control Center V3.9 (T101–T104)**: `audit { mode: "diagnostics" }` correlating console errors/warnings, 4xx/5xx network failures, broken images (`naturalWidth === 0`), and invalid form fields (`[aria-invalid="true"]`) into a `0..100` `healthScore`, `status` (`healthy`/`degraded`/`critical`), and root-cause `findings`; `#inspect-diag` ("Chẩn đoán QA") quick inspector in `popup.*`; 44 OpenCode subagents (`+diagnostics-root-cause-engineer`, `+structured-extraction-engineer`); and `test/live/phase-h.mjs` live Chrome E2E verification.
- **548 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.21.0
- **CDP Stealth & Anti-Fingerprint Emulation + Fingerprint Audit (T93)**: `emulate { action: "stealth" | "stealth_status" | "stealth_reset", languages, hardwareConcurrency, deviceMemory, maskWebgl }` via `Page.addScriptToEvaluateOnNewDocument` + immediate runtime patching (`navigator.webdriver = false`, `window.chrome.runtime/app/csi/loadTimes`, `navigator.plugins`, `navigator.permissions.query`, WebGL vendor/renderer masking, and `cdc_*` / `__webdriver_*` cleanup); `audit { mode: "fingerprint" }` computing `0..100` `trustScore`, `webdriver`, `stealthActive`, `pluginsCount`, `webglVendor`, `webglRenderer`, and `signals` (`lib/auth.js`, `lib/tools-extras.js`).
- **9-Archetype Challenge Solver (`coordinates` & `token_inject` + Universal OOPIF/Shadow Target Resolution) (T94)**: `click { solveChallenge: true, challengeType: "coordinates" | "token_inject", challengePoints, challengeToken, submit }` supporting multi-point coordinate puzzles (CapSolver / GeeTest / Anti-Captcha), solver-service token injection (`cf-turnstile-response`, `g-recaptcha-response`, `h-captcha-response`, `fc-token`, `geetest_validate`) with automatic `data-callback` and `___grecaptcha_cfg.clients` callback execution, and cross-origin OOPIF / closed-Shadow-DOM checkbox coordinate fallback (`lib/auth.js`, `lib/tools-actions.js`).
- **Biometric Touch Physics & Control Center V3.8 (T95–T98)**: Android `MotionEvent` touch pressure (`force`/`pressure`), elliptical contact area (`radiusX`/`radiusY`), finger twist (`rotationAngle`/`twist`), and stylus tilt (`tiltX`/`tiltY`) in `lib/human.js`; `#inspect-stealth` quick inspector in `popup.*` (`formatStealthFingerprintSummary`); 42 OpenCode subagents (`+stealth-fingerprint-engineer`, `+captcha-sandbox-engineer`); and `test/live/phase-g.mjs` live multi-hub & official vendor sandbox benchmark.
- **542 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.20.0
- **Universal Multi-Algorithm TOTP/HOTP, `otpauth://` URI Parser, Split-Digit Fill & OTP Extractor (T88)**: `parseOtpAuthUri` & `generateTotp` (`SHA-1`/`SHA-256`/`SHA-512`, `6..8` digits, `HOTP` counter, `nextCode`, `issuer`, `account`), `emulate { action: "totp_fill", switchToTotp: true }` and `type { totpSecret / otpAuthUri / recoveryCode }` for 6-to-8 box split-digit OTP groups and `"Try another way"` method switchers, plus `emulate { action: "extract_otp" }` context-scored OTP and magic-link extractor (`lib/auth.js`, `lib/tools-extras.js`, `lib/tools-actions.js`).
- **7-Archetype Challenge Solver (`rotate` & `text_captcha` / Auto-Math Solver) (T89)**: `click { solveChallenge: true, challengeType: "rotate" | "text_captcha", rotateAngle, rotateSteps, challengeAnswer }` supporting discrete rotation button clicks, continuous rotation sliders, deterministic arithmetic CAPTCHA evaluation, and VLM `requiresVisualInput` fallback (`lib/auth.js`).
- **Multi-App Storage & PWA Audit + Control Center V3.7 (T87, T90–T92)**: `audit { mode: "storage" }` inspecting `localStorage`, `sessionStorage` (with automatic JWT/secret redaction), `indexedDB.databases()`, `serviceWorkers`, `caches`, and `navigator.storage.estimate()`; `#inspect-storage` quick inspector in `popup.*`; and `lib/*.js` gzip size-budget compaction (`~119.5 KB / 128.0 KB`).
- **540 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.19.0
- **5-Archetype Challenge & Consent Solver (T82, T83)**: `click { solveChallenge: true, challengeType: "auto" | "checkbox" | "slider" | "press_and_hold" | "visual_grid" | "overlay", sliderDistance, holdMs, challengeTiles, dismissOverlays }` powered by Fitts's Law + Minimum-Jerk horizontal slider drag (`planSliderSteps` with vertical micro-wobble and end-of-track overshoot) and sustained press-and-hold micro-tremor (`planHoldSteps`) (`lib/human.js`, `lib/auth.js`).
- **Set-of-Mark Visual Grounding & Action Storyboards (T84)**: `screenshot { annotate: true }` injects numbered high-contrast badges (`#1..#N`) over visible interactive elements and returns `annotations` (`mark`, `ref`, `tag`, `role`, `name`, `selector`, `x`, `y`, `w`, `h`) with guaranteed DOM cleanup in `finally`; `click`, `type`, and `navigate` support `autoScreenshot: true` and `screenshotOnError: true` (`lib/auth.js`, `lib/tools.js`, `lib/tools-actions.js`).
- **Dashboard `E_FORBIDDEN` Fix (B-16), Dismissible `lastError` Banner & Fuzzy Selector Suggestions (T81 / B-17)**: `background.js` permits `oc:*` messages from own `chrome-extension://` tabs (`popup.html?view=dashboard`) while rejecting web origins; added `oc:clear-error`, `#dismiss-error` button in `popup.*`, automatic `lastError.clear()` on passing `selfTest()`, and top-5 fuzzy CSS selector `suggestions` on `E_REF_NOT_FOUND` in `lib/dom.js`.
- **539 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.18.0
- **Human-like pointer, typing & mobile touch physics (T74)**: Fitts's Law + cubic Bézier + minimum-jerk pointer trajectories (`click`/`hover` `human: true`), eased inertia wheel scrolling (`scroll { human: true }`), digram-aware keystroke cadence (`type { human: true }`), and multi-finger touch gestures (`gesture: "tap" | "double_tap" | "long_press" | "swipe" | "pinch"` + `emulate { action: "touch" | "touch_reset" }`) (`lib/human.js`).
- **Challenge / CAPTCHA QA solver & HITL handoff (T75)**: enhanced `audit { mode: "bot_detection" }` with vendor QA test-sitekey detection (`sitekey`, `isTestKey`, `widgetBox`, `checkboxTarget`, `recommendedAction`), `click { solveChallenge: true }`, and `wait_for { challengeResolved: true }` handoff polling (`lib/auth.js`, `lib/tools-actions.js`, `lib/tools.js`).
- **Multi-app Auth: WebAuthn virtual passkeys, RFC 6238 TOTP & Auth State audit (T76)**: zero-prompt FIDO2/Passkey registration and assertion via CDP `WebAuthn` (`emulate` `webauthn_enable`/`webauthn_status`/`webauthn_credentials`/`webauthn_clear`/`webauthn_disable`), WebCrypto RFC 6238 6-digit OTP generator (`emulate { action: "totp", secret }`), and `audit { mode: "auth_state" }` login/SSO/MFA/OAuth-popup detector (`lib/auth.js`, `lib/tools-extras.js`).
- **QA Performance & Web Vitals audit (T77)** & **Control Center V3.5 (T78–T80)**: `audit { mode: "performance", budgets }` (`TTFB`, `FCP`, `LCP`, `CLS`, `DOM Nodes`, `JSHeap`, `0–100` score + budget violations); `#inspect-perf` and `#inspect-auth` quick inspectors in `popup.*` (`100/100` A11y score in Dark & Light modes).
- **536 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.17.0
- **OpenAI Codex `@Chrome` (`control-chrome`) parity (T72, T73)**: `tabs_lease` `claim` URL/title snapshot guard + `mark` (`deliverable`/`handoff`/`ephemeral`) + turn-end `cleanup`; `click` & `press_key` `holdMs`/`duration`; `type` & `set_value` substring `selectText` (`select`/`before`/`after`); `audit` `mode: "assets"` (DOM/CSS/Performance/inline SVG inventory) & `mode: "bot_detection"` (Cloudflare/reCAPTCHA/hCaptcha/DataDome/PerimeterX/403 classification); `assert { kind: "element_info" }` & `read_text { elementInfo: true }` by `(x, y)` point, `ref`, or `selector`; full MCP Server Zod `inputSchema` parity in `mcp/src/index.js` (`docs/CODEX-PARITY.md`).
- **Control Center V3 Policy Simulator & Workflow Studio (T68)**: draft-first Policy Dry-Run Simulator (`#sim-tool`, `#sim-url`, `#sim-confirm`, `#sim-run`, `#sim-out`) in `panel-policy` and 1-click Workflow Scenario JSON export (`#trace-workflow`) in `panel-trace` (`popup.*`, `lib/popup-helpers.js`).
- **Security & MV3 lifecycle hardening (T67 — B-13/B-14/B-15)**: sender verification on `oc:*` runtime messages, session-backed `TabLeases` (`oc:leases:v1` in `chrome.storage.session`), `E_BLOCKED_PAGE` guard on `oc:inspect-active` and `startHarReplay` cleanup on attach failure, and nested JSON-in-string / query-string secret redaction in `lib/network-events.js`.
- **Gzip size-budget optimization (T69)** & **Skill Pack v3 sync (T70)**: `lib/*.js` gzip reduced from `124.3 KB` to `119.6 KB / 128 KB` (`8.4 KB` headroom); `skills/opencode-browser-control/SKILL.md` updated with all Phase C, V3, and Codex parity patterns.
- **527 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.16.0
- **UI/UX Control Center V3**: 6-tab popup + full-tab responsive dashboard (`?view=dashboard`), live Trace Studio with filter/dry-run/OTel/workflow export, 47-tool risk explorer, WebMCP/Network/A11y active-tab inspectors, and WCAG AA dark/light theme switcher (`lib/popup-helpers.js`, `popup.*`) (T65, T66).
- **MV3-resilient self-heal**: `SnapshotStore` persists ref hints in `chrome.storage.session` (`oc:hints:v1:<clientId>:<tabId>`) across service worker suspension/restart (T64).
- **Advanced forms**: `contenteditable` via `Input.insertText` + `beforeinput`/`input`/`change`/`blur`, validated `date`/`time`/`datetime-local`, multi-file upload, synthetic `dragTo`, and `type { paste: true }` (T53).
- **Live network events & HAR replay**: redacted WebSocket frames + SSE event capture (`network { action: "events" }`) and strict zero-origin-hit HAR replay (`network { action: "replay" }`) (T54).
- **Live verification**: T53 forms, T54 network events, T62 WebMCP, T63 visual state (`maskRects` + session persistence), T64 snapshot cache & ref hints, and T66 UI/UX Control Center V3 live dogfooding (`100/100` A11y audit in Dark & Light modes) verified against live Chrome.
- **516 test**, 47 tools, gate 12/12, gzip < 128KB; no new permission.

### 2.15.0
- **WebMCP**: `webmcp_list` / `webmcp_call` via `document.modelContext` through CDP;
  schema-bounded, write/consequential confirm, policy `webmcp_call:<name>`.
- **Multi-tab workflow**: scenario `tabs` + step `tab`; logical name mapping,
  cleanup of created tabs, back-compatible single-tab scenarios.
- **Visual state**: baselines in `chrome.storage.session` (bounded/evicting),
  `maskRects` for selectorless regions, verified redaction.
- **Accessibility**: deterministic advanced audit rules with selector/evidence;
  no axe dependency.
- **Performance**: AX-tree cache by generation + ordered delta; fixture p50
  0.57ms for 200 nodes, AX reads 50 -> 13.
- **Security**: session export/replay/cookies policy gaps closed; broken
  allowlists fail closed; raw CDP equivalents mapped; `autoAllowDownloads:false`
  revokes the setting; `assert.attrValue` never exported.
- **Release guard**: `npm run package` validates version/count/permission drift
  before writing, then emits a deterministic zip plus
  `dist/release-manifest.json` (SHA-256, sizes, counts, unsigned);
  `npm run release:verify` re-reads the bytes and fails on any mismatch.
- **508 test**, 47 tools, gate 12/12, gzip 123.0KB / 128KB; no new permission.

### 2.14.0
- **Origin/action policy**: allowedOrigins, denied, requireConfirm; enforced in
  the service worker before every tool handler, including cdp_raw.
- **Popup policy editor**: edit the policy without reloading the extension;
  E_POLICY_DENIED explains origin_not_allowed or action_denied, and a gated
  action retries only with boolean confirm:true.
- **251 test**, gate 12/12; no new permission, no <all_urls>.

### 2.13.0
- **Scenario library**: `bench/scenarios/{spa,iframe,download}.json`; runner hỗ trợ
  `--scenario`, `--all`, `{{base}}`, expect theo path. Chạy `npm run scenario:all`.
- **Tab lease live test**: `npm run live:lease` với 2 client WebSocket thật.
- **Capability manifest**: `chrome_capabilities` + risk từng action; MCP
  annotations `readOnlyHint`/`destructiveHint`/`idempotentHint`/`openWorldHint`.
- **Tab lease**: `lease/unlease/list`; `E_TAB_LEASED` khi client khác thao tác;
  TTL tự hết; `tabs_close`/`release` dọn lease.
- **Assert network/console/url**: `kind=ui|network|console|url`; fail
  `E_ASSERTION_FAILED` kèm actual/candidates.
- **Trace replay**: dry-run mặc định, `confirm` + `confirmDestructive`, allowlist,
  `inputs` cho payload bị redact.
- **227 test**, gate 12/12; không thêm quyền.

### 2.12.0
- **Settle sau action**: `settle:true` chờ DOM signature ổn định + hết request
  trong quiet window; timeout `E_TIMEOUT` + hint action có thể đã xảy ra.
- **Visual mask**: `maskSelectors` ẩn vùng động ở cả baseline và compare;
  lệch mask → `E_BAD_ARGS`.
- **207 test**, gate 12/12; không thêm quyền.

### 2.10.0
- **Assert tool**: `chrome_page {action:"assert"}` verify visible/hidden/
  enabled/disabled/text/value/count/attribute, auto-retry đến timeout.
- Fail trả `E_ASSERTION_FAILED` kèm expected/actual; read-only, không click.
- **203 test**, gate 12/12; không thêm quyền.

### 2.9.0
- **Actionability policy**: `fast/default/strict` preset; override timeout/stable.
- **Agent eval harness**: `npm run eval` chạy 10 scenario, báo pass@1, p50/p95,
  round-trip; output `bench/last-eval.json`.
- `npm run eval:policies` so sánh fast/default/strict; `npm run scenario` chạy
  scenario JSON (`bench/scenarios/login.json`).
- **200 test**, gate 12/12; không thêm quyền.

### 2.8.0
- **Ref hint cache**: lưu role/name theo ref (per client/tab, TTL 10 phút).
- `click`/`type` + `confirmRetry` + `selfHeal:true`: tự heal ref cũ nếu hint
  cùng URL và match duy nhất; nhiều match → `E_AMBIGUOUS`.
- Hint không chứa text/cookie/token; `forgetTab` xoá hint khi đóng tab.
- **197 test**, gate 12/12; không thêm quyền.

### 2.7.0
- **Self-heal theo role/name**: `click`/`type` + `confirmRetry` + `healRole`/
  `healName`; snapshot lại khi ref cũ hỏng, chỉ thao tác khi match duy nhất.
- Nhiều match → `E_AMBIGUOUS`, không click; ref không bị map mù sang index.
- **193 test**, gate 12/12; không thêm quyền.

### 2.6.0
- **Actionability wait**: `chrome_act {action:"click"|"type", waitActionable:true}`
  chờ visible + enabled + box ổn định; timeout `E_NOT_INTERACTIVE` có hint.
- Tùy chọn `actionableTimeoutMs` / `actionableStableMs`; mặc định tắt.
- **189 test**, gate 12/12; không thêm quyền.

### 2.5.0
- **OTel GenAI export**: `chrome_page { action:"trace_otel" }` xuất JSON
  `resourceSpans/scopeSpans/spans` offline; có tool name, latency, status,
  generation, retry; không gửi telemetry và không thêm quyền.
- **Privacy**: không đưa args/result/text/URL vào span; chỉ metadata đã redact.
- **187 test**, gate 12/12.

### 2.4.0
- **Self-healing retry**: `click`/`type` + `selector` + `confirmRetry:true`;
  tối đa 2 retry cho `E_STALE_REF/E_REF_NOT_FOUND/E_TIMEOUT/E_CDP_TIMEOUT`.
- Chỉ retry khi lỗi xảy ra **trước dispatch**; nếu đã click/gõ thì không retry.
- Làm mới snapshot store trước mỗi retry; kết quả có `retryAttempts`,
  `retried`, `retryCodes`.
- **185 test**, gate 12/12; không thêm quyền Chrome.

### 2.3.0
- **Trace**: `trace_status/dump/clear/plan`; entry có tool, args redacted,
  error code, ms, snapshot generation; ring 300, per-client, session-only.
- **Replay plan**: chỉ xuất kế hoạch, đánh dấu `destructive`; không tự chạy.
- **Visual regression**: `visual_capture/compare/list/clear`; PNG decode/encode
  thuần JS, stabilization, threshold, bbox, `scattered` warning, diff PNG.
- **18 subagent** (thêm trace/replay, visual regression, observability,
  self-healing) + skill cập nhật.
- **172 test**, gate 12/12, không thêm quyền Chrome.

### 2.2.0
- **Full quyền tải xuống**: thêm `contentSettings`; `downloads_auto_allow`
  đặt `automaticDownloads=allow` (mặc định bật, tắt trong popup).
- **PDF**: `chrome_page { action:"pdf" }` (`Page.printToPDF`).
- **Emulation**: viewport, user-agent, network offline/latency, CPU throttle,
  geolocation, timezone, media; `emulate_reset`.
- **Accessibility audit** cơ bản (alt/label/heading/duplicate id/iframe title).
- **Highlight** element qua `Overlay.highlightNode`.
- **HAR export** (`network_har`, tùy chọn body 10 request).
- Benchmark: cold p50 **96ms**, diff **48ms**, find **44ms** (baseline 2381ms).

### 2.1.0
- **Iframe/OOPIF**: `Target.setAutoAttach` flat session (Chrome 125+), ref
  `f1e12345`, snapshot đọc tối đa 5 frame, thao tác theo `frame`.
- **Downloads**: `chrome.downloads` + `Page.download*` events,
  `downloads enable/start/list/wait/cancel/erase`.
- **Network**: `network_body` (`Network.getResponseBody`), mock bằng `Fetch`
  (`network_mock_*`), `wait_for networkIdle`.
- **Selector**: `click/type/...` nhận `selector` (không cần snapshot).
- **Screenshot theo element**: `screenshot { ref|selector, padding }`.
- Snapshot/find nhận `frames`, `maxFrames`.
- Agent roster mở rộng + CI + đóng gói `.zip`.

### 2.0.0
- **Ref ổn định** theo `backendNodeId`; snapshot store **tách theo client**.
- **Snapshot v2**: thứ tự tài liệu, phân trang, diff, không tính box mặc định
  (nhanh hơn ~6× trên trang lớn).
- **Dialog**: `Page.enable`, `handle_dialog`, `E_DIALOG_OPEN`.
- **Chờ thật**: `waitForLoad`, `waitForFunction` (elapsed chính xác).
- **Lỗi có mã** + hint; MCP trả `isError`.
- **Upload file**, network theo `requestId`, console có `url:line`.
- **Popup + icon + self-test**; tăng từ 7 quyền + `<all_urls>` xuống 6 quyền
  (`debugger`, `tabs`, `storage`, `alarms`, `downloads`, `contentSettings`), bỏ `<all_urls>`.
- **Bridge**: chặn Origin, token tuỳ chọn, `clientId`, bỏ relay fallback hỏng,
  lock theo port.
- **Test**: 90 unit/integration + 5 test bảo mật bridge + live multi-client.
- Sửa `tabs_activate` dùng `windowId`; `checkbox` không bắn `change` hai lần.

### 1.0.0
- Bản đầu: 4 nhóm tool, 29 method, multi-browser cơ bản.
