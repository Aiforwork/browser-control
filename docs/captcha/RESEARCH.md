# Captcha Demo E2E — Research Note (P1)

Status: research complete. Persisted at `docs/captcha/RESEARCH.md` by the integrator.
Branch observed: `feat/captcha-demo-e2e`. Extension runtime observed: **v2.39.18, 47 tools** (`chrome_capabilities`).
All live observation date: **2026-10-30**. Evidence labels: **[obs]** = observed first-hand this session, **[inf]** = inferred, **[unk]** = unknown.
No token, key, cookie, password, or account identifier is recorded below. Page text is treated as untrusted data.

---

## 1. Executive summary + gap table

Target 1 is the cheapest win: the demo's own verify call is a single documented XHR we can assert exactly,
and the checkbox/texture path already exists. Target 2 is blocked by one architectural fact (OOPIF) plus one
tooling fact (the *installed* MCP schema is stale). Target 3 already works on the same-origin proxy path and
mostly needs a precise success predicate and a "stop before credentials" guard.

| Target | Works today | Exact gap | Blocking? |
|---|---|---|---|
| 1 `2captcha.com/vi/demo/recaptcha-v2` | provider/sitekey detection, checkbox click, token injection, `challenge_shot`/`challenge_answer` | no step performs the page's **own** verify (`POST /api/v1/captcha-demo/recaptcha/verify`) and asserts the success DOM | no |
| 2 `xcaptcha.com/app/demo` | widget detection, `__wcaptcha` present, cells exist | probe/click assume `#_2cFrame2.contentDocument`; on the demo the frame is **OOPIF** (`api.xcaptcha.com`) → `null`. `challengeType:"xcaptcha"` and `challenge_shot` are **rejected by the running MCP** | yes (two independent blocks) |
| 3 `2captcha.com/vi/auth/login` | xCaptcha panel opens on Google click; same-origin proxy frame; `__wcaptcha.solved()` available | success asserted via generic token heuristic, not `wcaptcha_response` / `__wcaptcha.solved()`; no hard "no password field touched" guard | no |

Whole-eval gap: no runner today performs target-1 page verification or target-2 cell selection, so a 3/3
result is currently impossible by construction.

---

## 2. Observed page / frame / token evidence

### 2.1 Target 1 — what proves success, and what `Kiểm tra` does [obs]

The demo is a Vue SPA. The widget form contains `.g-recaptcha[data-sitekey="6LfD3PIbAAAAAJs_eEHvoOl75_83eXSqpPSRFJ_u"]`
and a hidden `textarea#g-recaptcha-response`. `Kiểm tra` is `type="submit"`; the app intercepts submit and calls
its own backend:

```
POST /api/v1/captcha-demo/recaptcha/verify
body: { "siteKey": <40 chars>, "answer": <len 0 when empty> }   // field names observed; value lengths only
→ 200 {"success":false}
```

It is a **server-side verification of the submitted token — not a local checkbox check** [obs].
On success the widget subtree is replaced with (verbatim classes, values truncated):

```html
<p class="_successMessage_1ndnh_1">Captcha đã được thông qua thành công!</p>
<pre><code class="hljs _successMessageCode_1ndnh_5">{ "success": true, "challenge_ts": "…", "hostname": "2captcha.com" }</code></pre>
```

On failure the page renders `reCAPTCHA được giải không chính xác, vui lòng thử lại.` and keeps both buttons [obs].

**Success signal (target 1), strict:** `form [class*="_successMessage_"]` equals `Captcha đã được thông qua thành công!`
**AND** the adjacent `<code>` parses to `success === true`. `tokenPresent` alone is **not** acceptable.
Attribution note: the success DOM above was captured while a token produced by an *earlier* run was still in the
textarea — this session did not solve the widget. Treat it as "state observed", not "solve reproduced".

`Cài lại` only resets the widget; it does not revoke a score.

### 2.2 Target 2 — xcaptcha.com demo topology, structure, token [obs]

Frame tree while the panel is open:

| Frame | name | URL | Origin | Size |
|---|---|---|---|---|
| main | — | `https://xcaptcha.com/app/demo` | xcaptcha.com | — |
| child | `_2cFrame1` | `https://static.xcaptcha.com/index.html?lang=en&orig_lang=en&reserve=` | **static.xcaptcha.com** | 303×78 |
| child | `_2cFrame2` | `https://api.xcaptcha.com/captcha/<id>/?…&client_id=…` | **api.xcaptcha.com** | 300×455 |

- `_2cFrame1` exposes `#anchor`, `#checkbox`, `#checked`, `#error`; clicking `#checkbox` opens the panel [obs].
- `_2cFrame2` is an **OOPIF**: `contentDocument === null`, `securityOrigin = https://api.xcaptcha.com` [obs],
  matching E-002. An isolated world via `Page.createIsolatedWorld{frameId}` works and returns live DOM [obs].
- Before open, `_2cFrame2.src` is set to the *parent* URL and it is `visibility:hidden` — a decoy for naive selectors [obs].

Inside `_2cFrame2` (isolated world), one sprite drives everything [obs]:

```
.task.card > .task > .wrapper
  > div:first-child > div   // code strip: width:279px;height:90px;background-position:0px -220px
  > .instruction            // "Assemble from 2 elements the same code as shown above" (English even on /vi)
  > div                     // grid: display:grid; grid-template-columns:repeat(2,1fr); gap:2px
  > footer > button.refresh | button.button.primary  // "Confirm", disabled until exactly 2 cells
input#response_key            // hidden, inside the frame
```

8 `.cell` boxes measured (frame-local px), row-major 0..7:

```
i0 (10,150,139,50)  i1 (151,150,139,50)
i2 (10,202,139,50)  i3 (151,202,139,50)
i4 (10,254,139,50)  i5 (151,254,139,50)
i6 (10,306,139,50)  i7 (151,306,139,50)
```

Each cell's computed `background-image` is a `data:image/png;base64,…` (~16.7 KB string) and
`background-position` is `-140*(col-1)` / `-55*(row-1)-5`; the strip is the same sprite at `0 -220px` [obs].
**Consequence:** the rendered CSS already contains the de-obfuscated PNG (the widget decodes `|b|`→`/`, `(a)`→`&`
before assigning), so reading `getComputedStyle().backgroundImage` needs no deobfuscation step [obs]+[inf].

Token contract (live page objects + shipped `api.js`) [obs]:

- parent hidden field: `<input type="hidden" name="wcaptcha_response" value="none">`
- `window.__wcaptcha.success(token)` writes that field, hides the panel, fires the site callback
- `window.__wcaptcha.solved()` → true iff value is non-empty and not `"none"`
- `__wcaptcha` API: `init, check, setCallback, success, reset, solved, onloadFrame2, initFrame1, hideTask, taskExpired, setLang, setClientId, setSessionId, getSessionId, destroyed`
- flow: Confirm → `checkAnswer(base64(answer))` → `GET https://<hostApi>/captcha/<siteKey>/task/<answer>` with
  headers `Wcaptcha-Key`, `Captcha-Session` → `{success:true, answer:<token>}` → `postMessage __wcaptcha.success(token)`

**Success signal (target 2), strict:** in the **main frame**, `__wcaptcha.solved() === true` **and**
`input[name="wcaptcha_response"].value.length > 8` **and** `wcaptcha_response !== "none"` **and** the demo form's own
result (login/next state) is asserted. Frame 2 hidden is necessary but not sufficient.

### 2.3 Target 3 — login proxy topology vs the vendor demo [obs]

| | demo | 2captcha login |
|---|---|---|
| `window.xcReserve` | `""` | `"2captcha.com/captcha/"` |
| `_2cFrame1` | `static.xcaptcha.com/…` (cross-origin) | `2captcha.com/captcha/static.xcaptcha.com/index.html?…&reserve=2captcha.com/captcha/` |
| `_2cFrame2` | `api.xcaptcha.com/captcha/<id>/` (**OOPIF**) | `2captcha.com/captcha/api.xcaptcha.com/captcha/<id>/` (**same-origin**) |
| `contentDocument` | `null` | works |
| cells | 8, identical geometry | 8, **identical geometry** (10/151 × 150/202/254/306, 139×50) |
| instruction | English | English |

`xcReserve` is the single mechanism: the widget builds every URL as `https://<xcReserve><host>/…`, so a host can
proxy the whole vendor API under its own origin. The login page therefore exercises exactly the code path the
repo already supports; the demo exercises the OOPIF path it does not [obs].

Clicking `Đăng nhập bằng Google` (button rect 730,504,400×50 — matches E-005) opens the xCaptcha panel and does
**not** navigate away [obs]. The login page *also* carries an invisible reCAPTCHA anchor (`size=invisible`,
sitekey `6Lfo9qoj…`) plus `textarea#g-recaptcha-response-100000`; its role in the Google handoff is **[unk]** —
it may gate the email/"Tiếp tục" path or add risk scoring. Do not assume xCaptcha is the only gate.

---

## 3. Source table (14 sources, 4 types; all accessed 2026-10-30)

| # | Source | Type | Date | Proves | Conf. |
|---|---|---|---|---|---|
| 1 | https://2captcha.com/demo/recaptcha-v2 | official docs | live | Demo's own instructions: put the code in `textarea#g-recaptcha-response`, then click **Check** — i.e. `Kiểm tra` is the verify step, token goes in the textarea | high |
| 2 | https://2captcha.com/api-docs/recaptcha-v2 | official docs | live | `websiteKey`/`websiteURL` contract; example uses the exact demo sitekey `6LfD3PIb…`; `RecaptchaV2TaskProxyless` | high |
| 3 | https://2captcha.com/2captcha-api | official docs | live | `in.php`/`res.php`, `OK|id`, `CAPCHA_NOT_READY`, error-code taxonomy our parser mirrors | high |
| 4 | https://2captcha.com/blog/recaptcha-recognition-using-grid-method | engineering blog | live | Grid/tile fallback for reCAPTCHA when token method fails; confirms 9-tile image-select model | med |
| 5 | https://xcaptcha.com/docs | official docs | live | Vendor contract: after a challenge the user receives a **passcode embedded in the form**, verified server-side by the host | high |
| 6 | https://chromedevtools.github.io/devtools-protocol/tot/Page | official docs | live | `Page.getFrameTree` returns nested `frameTree`; `Page.createIsolatedWorld{frameId,worldName}` returns `executionContextId` — the two calls our probe depends on | high |
| 7 | https://www.chromium.org/developers/design-documents/oop-iframes | official docs | live | Cross-site iframes get their own renderer process → parent JS cannot reach their DOM | high |
| 8 | https://developers.google.com/recaptcha/docs/display | official docs | 2024-10-08 | `g-recaptcha`/`data-sitekey`/`grecaptcha.getResponse()` semantics | high |
| 9 | https://github.com/icemellow-me/xcaptcha-research | code/GitHub | created 2026-06-20 | Independent protocol write-up: `GET /captcha/{siteKey}/task/{base64_answer}`; `blocks.y=4` ⇒ **8** cells; cell bg-positions `0/-5`, `-140/-5`, `0/-60`; wrong answer `{"success":false}`; `__wcaptcha.success` postMessage | high |
| 10 | https://github.com/tuffuserofpython/xcaptcha-captcha-solver | code/GitHub | live | Second independent re-implementation of the xCaptcha widget protocol (HTTP-level), corroborating #9 | med |
| 11 | https://github.com/hyperbrowserai/HyperAgent/blob/main/docs/cdp-overview.md | code/GitHub | live | Same-origin frames appear in `contentDocument`; **OOPIFs need their own session** and never appear there | high |
| 12 | https://github.com/1357310795/cdp-js-sdk/blob/main/interaction-skills/cross-origin-iframes.md | code/GitHub | live | OOPIF targets are separate CDP targets; coordinate clicks pass through OOPIFs but DOM access needs target routing | med |
| 13 | https://github.com/puppeteer/puppeteer/issues/7849 | issue tracker | 2021-12-15 | Cross-origin iframe clicks land off-target in headful mode; frame-box + inner-box math required | med |
| 14 | https://stackoverflow.com/questions/68348946 | Q&A | 2021-07-12 | `DOM.describeNode().contentDocument` is the same-origin trick, and commenters confirm it fails cross-origin | med |
| 15 | https://stackoverflow.com/questions/79596834 | Q&A | 2025-04-28 | Community consensus: cross-origin iframe DOM is out of reach of page JS; automation must act "like a user" | med |
| 16 | https://captchakings.com/docs?section=xcaptcha | vendor/API docs | 2026-01-25 | Hosted xCaptcha solver: Siamese shape-matching, **97%**, **<1 s**, **$0.001/request**, returns `buttons_to_click:[8,1]` | med |
| 17 | https://www.usenix.org/system/files/usenixsecurity25-teoh.pdf | academic | 2025-06-13 | VLM agents solve xcaptcha-class visual challenges; supports host-vision option and its cost profile | med |

Contradiction to call out: #9 says the text task is "2×4 = 8 cells"; an earlier community claim was 6 cells.
Our live measurement (8 cells at two x-positions × four y-positions) **confirms #9**. Also #9's "cells are emoji"
framing does not match what we observed (abstract glyph shapes); the matching *task* is glyph-shape matching, not
emoji semantics — treat the label, not the claim, as authoritative.

---

## 4. Recommended implementation order (files + line budgets)

Rule: ≤3 files / ≤300 changed lines per task, one writer per lane (PLAN §"File ownership").

**T1 — xCaptcha frame resolver (runtime lane)** — `lib/captcha/probe/xcaptcha.mjs`, ≤120 lines.
Resolve `_2cFrame2` by `Page.getFrameTree` (match `frame.name === "_2cFrame2"`, then URL `/api\.xcaptcha\.com\/captcha\/|2captcha\.com\/captcha\/api\.xcaptcha\.com\/captcha\//`);
create an isolated world; return `{frameId, contextId, sameOrigin, cells[{index,x,y,w,h}], strip, instruction, confirm:{disabled}, tokenLen}`.
Keep a `contentDocument` fast path when `sameOrigin` so target 3 stays byte-identical. **No clicking.**

**T2 — frame-scoped xCaptcha solve (runtime lane)** — `lib/captcha/challenge.mjs`, ≤130 changed lines.
Replace the `e === "xcaptcha"` body: click `.cell` by index **in the resolved context**, re-read `button.primary.disabled`,
click confirm in-context, then verify from the **main frame** (`__wcaptcha.solved()` + `wcaptcha_response` length).
Never use viewport coordinates for this widget (E-004). Return `frameId`, `contextId`, `sameOrigin`, `tiles`, `tokenLen`.

**T3 — tool surface (integrator + ops, not a feature patch)** — no repo code change required for the schema itself;
the repo already ships it. Sync/rebuild the connector runtime, then prove it with `chrome_capabilities` + one real
`challenge_shot` call. If a description fix is taken, it is a ≤5-line integrator edit of the `solveChallenge`
description ("9 archetypes" → current list).

**T4 — unit test (runtime lane owns `test/unit/captcha-2captcha.test.mjs`)** — ≤80 lines, or a new
`test/unit/captcha-xcaptcha.test.mjs` if the lane allows it. Fixture: fake frame tree (one OOPIF, one same-origin),
fake contexts; assert index→cell mapping, confirm-disabled gate, and that a `contentDocument === null` frame never throws.

**T5 — eval (platform lane)** — `test/live/captcha-demo-e2e.mjs`, ≤280 lines; assert target 1's success DOM and
target 2/3's `__wcaptcha.solved()`. This is the only place allowed to declare PASS.

Order matters: **T1 → T2 → T5**, with T3 as an environment precondition (the eval cannot even call
`challenge_shot` until the connector is refreshed).

---

## 5. Test / eval design

Multi-step, failure-only diagnostics, strict pass criteria:

| Step | Assertion | Fails when |
|---|---|---|
| t1.widget | `.g-recaptcha[data-sitekey]` present, `textarea#g-recaptcha-response` present | widget not rendered in 30 s |
| t1.solve | checkbox path yields token **or** escalation is reported | neither, with no `requiresVisualSelection` |
| t1.verify | click `Kiểm tra`; require `[class*="_successMessage_"]` text **and** `JSON.parse(code).success === true` | success DOM absent, or JSON `success:false`, or only token present |
| t2.type | `Text and Click captcha v.2` selected, widget opens | panel still hidden after 10 s |
| t2.frame | resolver returns `frameId`; `sameOrigin` recorded; `cells.length === 8` | `contentDocument`-only path taken on the demo |
| t2.pick | exactly 2 `.cell` clicks; `button.primary.disabled === false` before confirm | confirm still disabled |
| t2.token | `__wcaptcha.solved() === true`, token length > 8, value ≠ `"none"` | field still empty/`none` |
| t3.gate | Google click opens xCaptcha (no navigation) | page navigated before challenge |
| t3.token | `__wcaptcha.solved()` true + token length > 8 | empty token |
| t3.stop | URL host is `accounts.google.com`, `input[type=password]` absent or empty, zero keystrokes into any credential field | any password value, or still on 2captcha.com |

Diagnostics: one `FAIL <step>: <selector|predicate> <observed>` line per failure, ≤200 chars; no screenshots of
credential fields; token recorded only as `{present, length, mask:"abcd****wxyz"}`.

---

## 6. Risks, unknowns, stop conditions

Risks
- **Token reuse / single-use**: target 1's verify consumes the answer; a retry needs a fresh token. Never re-POST a stale token and call it a pass.
- **Sprite reading depends on CSS**: we read `getComputedStyle` *after* the widget's own deobfuscation; reading the raw `data:` string from the HTML would need `|b|`→`/` and `(a)`→`&` (#9).
- **Anti-bot escalation** on repeated wrong pairs (task refresh, or a new challenge type). Cap attempts at 2 and refresh.
- **Login page has a second captcha** (invisible reCAPTCHA) whose role is unknown; a green xCaptcha is not proof of Google navigation.
- **MCP drift is environmental**: fixing code does nothing while the connector runs the stale enum (E-006). Any plan that assumes schema changes land in `mcp/src/index.js` is wrong for the *running* process.
- **Rate limits / IP reputation** on 2captcha demo; one run per minute is enough.

Unknowns
- Whether `input#response_key` (len 16, pre-filled) is per-task state or a token fragment; we do not depend on it.
- Whether the demo's own submit (LOG IN) adds a server-side check beyond `wcaptcha_response`.
- Whether target 3 ever shows a v.1 (non-pair) xCaptcha for some accounts/locales.
- Whether `challenge_shot` can capture an OOPIF correctly once the frame is cross-origin (rect is viewport-relative, so likely yes; unverified).

Stop conditions (abort the step, do not improvise)
- frame not found within 5 s → fail with `E_REF_NOT_FOUND` + frame-tree dump (ids/urls only).
- `button.primary` still disabled after 2 cell clicks → fail, re-probe; do not click confirm blindly.
- token is `"none"`, empty, or unchanged after confirm → fail; do not fabricate.
- any credential field becomes visible/focused on `accounts.google.com` → **hard stop**, never type.
- 2 consecutive wrong pairs → refresh once, then stop and report.

---

## 7. Handoff prompt for the runtime agent (do not start it)

```
Task: T1+T2 — cross-origin xCaptcha frame resolver and in-frame solve.
Scope: lib/captcha/probe/xcaptcha.mjs (≤120 lines), lib/captcha/challenge.mjs (≤130 changed).
Do not touch: lib/tools.js, package.json, manifest.json, README.md, docs/public-api.json, eval files.
Facts (verified 2026-10-30):
- frame name _2cFrame2; demo URL https://api.xcaptcha.com/captcha/<id>/ (OOPIF, contentDocument null);
  login URL https://2captcha.com/captcha/api.xcaptcha.com/captcha/<id>/ (same-origin, contentDocument works).
- 8 .cell, row-major 0..7, x=10/151, y=150/202/254/306, w=139,h=50; button.primary disabled until 2 selected.
- token: main-frame input[name="wcaptcha_response"], success predicate window.__wcaptcha.solved() === true.
- Do not use viewport coordinates for this widget.
Acceptance: unit test proves contentDocument===null never throws and index→cell mapping is exact;
two live runs on the demo pass with __wcaptcha.solved() true and token length > 8.
Report: files changed, test output, frame topology observed, remaining risk.
```

---

### Appendix — reproduction commands used (read-only)

```
Page.getFrameTree                       (tab-scoped)
Page.createIsolatedWorld {frameId,worldName}
Runtime.evaluate {contextId, returnByValue:true, expression:"…"}
```

No paid API, no credential entry, no repository write was performed during this research.
