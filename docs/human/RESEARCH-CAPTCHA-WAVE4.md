# RESEARCH — Captcha wave 4: solver stack, target 3, eval integration

Status: research note (docs only). No product code was changed to produce it.
Date: 2026-10-31. Branch: `integration/wave-4`.

Reads with: `docs/captcha/RESEARCH.md` (prior research, 2026-10-30),
`docs/captcha/REPORT.md`, `docs/captcha/EVAL.md`, `docs/captcha/GEMINI.md`,
`docs/captcha/EVAL-STABILITY.md`, `docs/captcha/AGENT-ERRORS.md`.
This note **adds** to those and does not restate them; §8 lists the delta.

---

## 0. Corrections to the record (verify, do not trust filenames)

Two claims circulating in the tree are wrong and are corrected here.

| Claim | Where it appears | Reality (observed) |
|---|---|---|
| "14 existing captcha sources" | task brief | `docs/captcha/RESEARCH.md` §source table has **17** rows (ids 1–17). Nothing is duplicated below; the delta is §8. |
| "3 of 3 passed" | filename `bench/captcha-eval-gemini-3of3.json` | The file's own `summary` is `{"targets":3,"passed":2,"failed":1,"pass":false}`. Target 3 (`login-google-xcaptcha`) **failed**. The filename is a label, not evidence. |

Corollary used throughout: **the login target is unsolved.** No wave-4 statement
may claim a 3/3 run until a JSON exists whose `summary.pass` is `true`.

---

## 1. Current status

Source of truth: `bench/captcha-eval-gemini-3of3.json`
(`generatedAt 2026-10-30T15:20:59.140Z`, `durationMs 292565`, `strict: true`,
browser `oc10f7a8bbd2b8`).

| # | Target | URL | Status | Steps | Wall time | Solve path | Masked token | Failure code |
|---|---|---|---|---|---|---|---|---|
| 1 | `recaptcha-v2` | `2captcha.com/vi/demo/recaptcha-v2` | **pass** | 5/5 | 11.7 s open → 0.9 s verify | `human-checkbox` (trusted pointer, no audio, no grid) | `0cAF****hP7g` (2404 chars) | — |
| 2 | `xcaptcha-demo` | `xcaptcha.com/app/demo` | **pass** | 7/7 | 35.3 s solve | hosted `gemini-3-flash-preview`, tiles `[7,3]`, confidence `1` | `res_****1ff1` (69 chars) | — |
| 3 | `login-google-xcaptcha` | `2captcha.com/vi/auth/login` | **fail** | 3 pass, then fail | 211.7 s in `solve-gate` | none — both solvers died before returning a tile pair | none | `E_TILE_SOLVER` |

Aggregate: **2/3, `pass:false`**. Target 3 is the only gap.

### 1.1 Why target 3 failed (three distinct modes seen across runs)

The same target has failed for three different reasons. They must not be
collapsed into one cause, because they need different fixes.

| Observed | Run | Symptom | Root cause class |
|---|---|---|---|
| A | `bench/captcha-eval-gemini-3of3.json` | `E_TILE_SOLVER: pair matcher failed: "Using CPU. Note: This module is much faster with a GPU."; vision=Gemini request failed: fetch failed` after 211.7 s | **two solvers failed in sequence**: EasyOCR printed its CPU banner and produced no usable pair; the hosted call died at the transport layer (`fetch failed`), not with an HTTP status |
| B | `bench/gemini-target3.json` | `E_UNSOLVED … "errorCode":"xcaptcha_panel_closed","requiresVisualSelection":true,"tiles":[]` after 153.9 s | the challenge **panel closed** before a pair was submitted (upstream timeout / challenge expiry), so the extension had nothing left to answer |
| C | `docs/captcha/REPORT.md` | `E_TILE_CONFIDENCE` — local OCR pair distance `8 > 3` | deterministic OCR reads the stylized login glyphs badly; the gate correctly refused to guess |

What all three have in common, and the actual product gap:

- The extension side is **not** the blocker. `challengeTiles:[i,j]` already exists
  and works (target 2 proves it end to end on the same widget family).
- The **host-side chooser** is the blocker. On target 2 the hosted model answered;
  on target 3 the local path was too weak and the hosted path was unreachable.
- No path on target 3 ever asserted a *page-observed* success signal — it never
  got far enough to look for one.

---

## 2. Observed vs documented, per target

Legend: **[obs]** = measured in this repo's runs; **[doc]** = stated by a source in
§9; **[prac]** = practitioner report.

### Target 1 — reCAPTCHA v2 demo

| Fact | Class | Note |
|---|---|---|
| Checkbox click with a trusted pointer yields a token with **no grid escalation** | [obs] | 6.3 s, `via:"human-checkbox"`, token length 2404 |
| The page's **own** verify step is a separate click (`Kiểm tra`) | [obs] | asserted as its own step, `pageCheck:true` in 868 ms |
| Success is visible in the page as `Captcha đã được thông qua thành công!` | [obs] | `successText` captured; this is the strongest available signal — it is the demo's server round-trip, not a widget state |
| Token valid **2 minutes**, single-use; reuse returns `timeout-or-duplicate` | [doc] | Google verify doc; implies the eval must act inside a 2-minute window and must never replay a token |
| v2 **test keys** always pass ("No CAPTCHA") | [doc] | explains why some checkboxes never escalate; a run against a test key proves nothing |
| Escalation to a 9-tile image grid is expected behaviour, not a bug | [obs]+[doc] | the harness already has a grid path (`challenge_answer`) with `confidence < 0.5` gate |
| Audio challenge exists as an alternative path | [doc, weak] | only search-snippet provenance; the official page body did not yield a quotable sentence. Treat as unverified — do not build on it |
| Quota: 1,000 QPS and 1,000,000 calls/month for non-Enterprise; exceeding it shows "This site is exceeding the reCAPTCHA quota" in the widget | [doc] | widget-level message is a distinct failure signal the eval can assert |
| "Your computer or network may be sending automated queries" | [doc] | the network-reputation block; **not** solvable by any tile answer and must be classified as a hard fail, not a retry |

### Target 2 — xCaptcha demo

| Fact | Class | Note |
|---|---|---|
| Widget opens with **8 cells** (2 columns × 4 rows), row-major `0..7` | [obs] | `cells:8`, `challengeRect:[803,220,1103,675]` → 300×455 CSS px |
| Frame is an **OOPIF** on `https://api.xcaptcha.com` | [obs] | solve evidence: `frameOrigin`, `sameOrigin:false`; matches prior research row 7/11/12 |
| A hosted vision call returning **two indices** is sufficient to close the challenge | [obs] | `tiles:[7,3]`, 35.3 s, token length 69, `res_****1ff1` |
| Exactly **two** tiles are the answer; Confirm stays disabled until two are chosen | [obs]+[doc] | extension filters `0 ≤ i < 8` and rejects a wrong count with a hint |
| Token surfaces as `input[name="wcaptcha_response"]`; `window.__wcaptcha.solved()` is available | [obs] | prior research; the eval's pass check is `tokenPresent && solved` |
| Vendor claims the family is not beaten by "the best captcha bypass services like 2Captcha" | [doc] | marketing claim from `xcaptcha.com`; treat as posture, not measurement |
| Vendor states challenges **rotate** between task types | [doc] | implies a fixed 2-click recipe can silently break; the eval must re-read the archetype each run |
| **Observed solve time 35 s** for one hosted call returning 2 indices | [obs] | this is latency of image upload + generation, and it is the number that matters against challenge lifetime |

Correction to a prior assumption: on the demo the frame is *not* reachable via
`contentDocument` (prior research, E-002). The login deployment proxies the same
widget same-origin, so **demo-derived DOM tactics do not transfer** — only the
`challengeType:"xcaptcha"` + `challengeTiles` contract does.

### Target 3 — 2captcha login (xCaptcha → Google handoff)

| Fact | Class | Note |
|---|---|---|
| An xCaptcha frame is present **and** a reCAPTCHA anchor is present at page load | [obs] | `gate` step: `xcaptchaFrame:true`, `recaptchaAnchor:true` in 1.9 s — two gates, not one |
| The Google button is reachable **after** the xCaptcha gate opens, via a trusted pointer | [obs] | `click-google-open` `reach:"ok"`, `opened:true` in 3.3 s; contrast with E-005, where the same button was occluded before the frame was resolved |
| The challenge that opens is the **same visual family** as the demo but with **stylized glyphs** | [obs] | this is why deterministic OCR scores distance 8; the demo read was clean |
| The challenge can **close on its own** while a solver is thinking | [obs] | mode B: `xcaptcha_panel_closed` after 153.9 s of no answer |
| Success on this target means reaching the **Google account chooser**, i.e. `accounts.google.com`, with **zero password fields filled** | [doc-internal] | `docs/captcha/EVAL.md` pass criteria; this is the only acceptable proof-of-reach that does not require credentials |
| Google's sign-in flow is explicitly an "account chooser" over the user's signed-in accounts, and it issues an ID token to the relying party | [doc] | GSI overview; supports treating "chooser visible" as the terminal assertion — the harness must **stop there**, never select an account, never type a password |
| An **invisible** reCAPTCHA (`data-size="invisible"`, `grecaptcha.execute()`) produces a token via callback rather than a checkbox | [doc] | explains why the anchor can be present while no checkbox is visible; the gate step must not assume "no checkbox ⇒ no gate" |
| Login-page xCaptcha is served through a **same-origin proxy path** (`2captcha.com/captcha/api.xcaptcha.com/...`) | [obs] | prior research; makes frame DOM reachable there, unlike the demo |

Open on target 3 (unresolved, see §7): **which** of the two gates actually blocks
the handoff in a given run, and whether the invisible reCAPTCHA anchor issues a
token silently that the page then uses.

---

## 3. Solver recommendation

**Local-first vision model, hosted only as a fallback, deterministic gates in
front of both.** Rationale: the recurring failure is "no answer at all", not
"wrong answer"; a local model removes the network and quota failure classes
(mode A's `fetch failed`, quota 429s) without changing the widget contract.

### 3.1 Stack, in order of attempt

1. **Deterministic (free, ~0.2 s).** SIFT keypoint match, code-strip glyphs vs the
   8 tiles, ratio test 0.75 after 5× upscale, tally per component, rank pairs.
   Already prototyped in `scripts/xcaptcha_pair_match.py`. Wins on clean renders.
2. **Local OCR (CPU, ~1–3 s).** EasyOCR (`gpu:false`, `download_enabled:false`,
   alphanumeric allowlist), join two tiles, rank 8 pairs by Levenshtein distance
   to the code strip. Keep for the *easy* glyph set only; it is the component that
   produced distance 8 on the login page.
3. **Local VLM (the missing piece, ~1–20 s).** Same prompt shape as the hosted
   call, run against a local server so there is no network dependency:
   - Ollama chat API: `POST /api/chat` with `messages[].images: [<base64>]`;
   - or Ollama's OpenAI shim: `POST /v1/chat/completions` with an
     `image_url` **data URI**. Remote image URLs are **not** supported by that
     shim — base64 or data URI only;
   - or llama.cpp `llama-server` with an `--mmproj` projector, OpenAI-compatible
     `/v1/chat/completions`.
   Prefer a 4–8 B multimodal model on the host; this is what needs measuring.
4. **Hosted vision (fallback only).** `GEMINI_MODEL`, default
   `gemini-3-flash-preview`, `GEMINI_API_KEY` from the environment. Inline base64
   image parts. Space calls ≥15 s (already implemented) to stay inside RPM.

Never run 3 and 4 in parallel for the same challenge: a duplicated answer on a
single-use widget burns the challenge.

### 3.2 Prompt contract (unchanged, keep one shape)

Return **only** JSON, no prose, no markdown fence:
`{"code":"<strip glyphs>","tiles_text":["…","…"],"tiles":[i,j],"confidence":0.0}`.
State in the prompt: 2 columns × 4 rows, index 0 = top-left, row-major, exactly two
indices, and that the indices are 0-based. Grid variant returns `{"tiles":[…],"confidence":…}`.

### 3.3 Gates and thresholds

| Gate | Threshold | Failure code | Why this value |
|---|---|---|---|
| OCR pair distance | `≤ 3` (currently `> 3` fails) | `E_TILE_CONFIDENCE` | two of the eight glyphs may be misread; three is already a coin flip on a 2-of-8 answer |
| Hosted grid confidence | `≥ 0.5` | `E_GEMINI_GRID` | self-reported; only useful to reject the "I guessed" case |
| Pair validity | exactly 2 distinct indices in `0..7` | `E_TILE_SOLVER` | the widget refuses a 1- or 3-tile submit; catch it before dispatch |
| Post-solve | `solved === true && tokenPresent === true` | `E_UNSOLVED` | token presence alone is not a pass |
| Token freshness | never replay a token; act within **2 min** | `E_TOKEN_STALE` (proposed) | Google's own validity window; xCaptcha challenge dies sooner in practice |

Proposed additions (not in the code today):

- `E_CHALLENGE_GONE` — the panel/frame disappeared before submit. Detecting this
  would have turned mode B from a 154 s blind wait into an immediate, refreshable
  failure.
- Per-solver deadline (e.g. 45 s local, 60 s hosted) so a stalled `fetch` cannot
  consume the whole target budget as in mode A.

### 3.4 Failure taxonomy (classify before retrying)

| Class | Example signals | Retry? | Action |
|---|---|---|---|
| Transient transport | `fetch failed`, socket reset, 5xx | yes, ≤2 with backoff | same solver |
| Quota | 429 `RESOURCE_EXHAUSTED`, "exceeding quota" | yes, spaced; then downgrade | fall back to local solver |
| Confidence | distance > 3, `confidence < 0.5` | yes, once, **new challenge** | refresh challenge first; a stale panel is mode B |
| Challenge vanished | panel closed, frame detached | yes, must re-open widget | re-request challenge, do not resubmit |
| Reputation block | "automated queries", CAPTCHA wall on navigation | **no** | hard fail; this is not solvable by any tile answer |
| Wrong topology | no cells found, unexpected archetype | no | vendor rotates task types; re-read archetype |
| Not reachable | Google button occluded by frame | yes, once, after solving the gate | E-005 order: solve/dismiss gate first |

Retries stay at **2 per target**, and a pass on attempt 2 is recorded as
`attempt:2`, never hidden.

---

## 4. Eval integration requirements

The eval is only worth its JSON if a human can re-derive every pass from it.

1. **Page-observed success, never solver-claimed success.** Each target asserts a
   page-side signal, not "the model said done":
   - T1: the demo's own verify round-trip — `pageCheck:true` plus the Vietnamese
     success string.
   - T2: `solved === true` **and** `tokenPresent === true`, plus token length.
   - T3: `accounts.google.com` chooser observed **and** `passwordFieldsFilled: 0`.
2. **Masked tokens only.** Evidence carries `tokenPresent`, `tokenLength`,
   `tokenMask` (`abcd****wxyz`). No full token, no cookie, no header dump. The
   sanitizer (E-007) is a second layer, not the first.
3. **Keys from the environment only.** `GEMINI_API_KEY`, `GEMINI_MODEL`,
   `OPENCODE_CHROME_BROWSER`. Nothing in bench JSON, docs, or committed commands.
4. **Strict.** `strict:true`, 3/3, `summary.pass:true`, and no step with a status
   other than `pass`. Two consecutive full runs before the gate is called green.
5. **Record the attempt number** on every retried pass, so a flaky 3/3 is visible.
6. **Provenance of the solver.** Each solve step should name the solver
   (`sift | easyocr | local-vlm:<model> | gemini:<model>`), the chosen indices, and
   the elapsed ms. Today it names the path for hosted calls but not for the local
   chain — that asymmetry is why mode A's evidence reads as one opaque 211 s bump.
7. **Fail closed.** A handoff is never a pass; a missing key is `E_HANDOFF`.
8. **One browser, pinned.** `oc10f7a8bbd2b8`; refuse to start when unset.

---

## 5. Legal / abuse boundary (this lane's own limits)

Binding for this research and for any eval built on it:

- Only these run targets: the two public 2captcha demo pages, the xCaptcha public
  demo, and the user's own login **without** submitting credentials.
- No mass targeting, no account creation, no credential capture or storage.
- No proxy rotation to evade blocks, no headless/header spoofing to dodge detection.
- Stop at the account chooser. Never select an account, never type a password.

Supporting statements (details in §9): 2captcha's own terms prohibit spam, illegal
access, brute force and stolen cards, and frame the service as lawful/authorised
use; xCaptcha markets itself as a defence against solver services, so testing it is
a vendor-intended use of *their* demo. Google's Service Specific Terms contain a
dedicated reCAPTCHA Enterprise section, but the section body was **not** retrieved,
so no quote from it is used.

Practical consequence: the reputation block ("automated queries") is a stop signal
by design. Retrying through it would be evasion, not testing.

---

## 6. Where the local option actually costs time

| Step | Observed | Source of number |
|---|---|---|
| Hosted one-shot pair (T2) | 35.3 s | eval JSON |
| Local OCR (CPU) | seconds, but wrong on stylized glyphs | REPORT.md (distance 8) |
| Local VLM on CPU | **unmeasured here** | this is the main unknown |
| Widget open → 8 cells | 5.4 s | eval JSON |
| Challenge lifetime | ≤ 2 min (token), shorter observed (panel closed at ~154 s of inaction) | Google doc + mode B |

Implication: a local VLM has ~1–2 minutes of real budget, not the 35 s the hosted
call burned. If a CPU model needs more than ~60 s per image, it is not a substitute
for the hosted path on this hardware — only a fallback that trades failure class
for latency.

---

## 7. Gaps and stop conditions

### 7.1 Gaps (ordered by what unblocks target 3)

| # | Gap | Blocks | Next step (not done here) |
|---|---|---|---|
| G1 | No local VLM is wired into the host chooser | removing modes A and B's network dependency | implement step 3 of §3.1 behind the existing `challengeTiles` contract |
| G2 | Hosted call failed with `fetch failed`, not an HTTP status | diagnosing mode A | capture the error cause/`errno` and the request duration; distinguish DNS/proxy/TLS from timeout |
| G3 | Challenge-vanished is not detected | mode B waits blindly | add a liveness check before submit → `E_CHALLENGE_GONE` |
| G4 | No solver provenance on the local chain | auditability of a pass | emit solver name + indices + ms on every solve step |
| G5 | Login-page glyph set is more stylized than the demo's | local-only path on T3 | measure local VLM accuracy on the login glyphs specifically, not on demo glyphs |
| G6 | Two-gate ordering on the login page is inferred, not asserted | explaining T3's `gate` step | record which gate produced the token, and whether the anchor ever issued one silently (invisible variant) |
| G7 | Audio-reCAPTCHA path is documented only by a snippet | the "no grid escalation" claim's generality | re-verify or drop; do not build on it |
| G8 | Demo rate/abuse limits are published only as marketing | run-to-run comparability | keep runs spaced, treat any block as terminal |

### 7.2 Stop conditions (fail the run, do not keep trying)

1. Any reputation/automated-traffic warning.
2. Navigation away from the expected origin or a CAPTCHA interstitial on load.
3. The gate step finds neither expected frame/anchor.
4. Two attempts exhausted, or the per-target budget consumed by one stalled call.
5. No API key when the hosted path is the only remaining option → `E_HANDOFF`.
6. Any step produces evidence that would require storing a token or credential.

---

## 8. Delta vs `docs/captcha/RESEARCH.md`

New here, absent from the prior 17 sources:

1. **Token lifetime and single-use semantics** (2 min, `timeout-or-duplicate`) —
   the prior note covers the demo's verify endpoint, not token expiry.
2. **Quota and block taxonomy** for reCAPTCHA v2 (1,000 QPS / 1 M per month;
   "exceeding quota" widget message; "automated queries" network message).
3. **v2 test keys always pass** — a pass on test keys proves nothing.
4. **Invisible reCAPTCHA contract** (`data-size`, `grecaptcha.execute`), which
   explains an anchor with no checkbox on the login page.
5. **GSI account-chooser semantics** — the documented basis for "chooser reached"
   being the correct terminal assertion.
6. **Local VLM serving contracts**: Ollama `images:[base64]`, Ollama OpenAI shim
   **(base64 yes, remote image URL no)**, llama.cpp `llama-server --mmproj`.
   The prior note recommended a local VLM but recorded no concrete endpoint.
7. **Hosted model constraints**: per-project RPM/TPM/RPD, 429
   `RESOURCE_EXHAUSTED`, preview models more restricted; inline base64 image parts.
8. **VLM-vs-CAPTCHA benchmark literature** (two papers) for expectation setting
   on accuracy, replacing the single "VLM agents solve this class" citation.
9. **Solver-vendor terms** (2captcha) as a concrete abuse boundary.
10. **Correction, not new source**: the stub `docs/human/SOURCES.md` claim of 20
    human sources stands, but the captcha lane's own count is 17, and this note
    adds 17 more (C01–C17) in a separate section.

Not duplicated from prior rows 1–17: the 2captcha demo/api docs, xCaptcha vendor
docs, CDP `Page`/OOPIF docs, the two xCaptcha protocol re-implementations, the
three OOPIF/iframe practitioner links, the hosted xCaptcha solver vendor, the
USENIX VLM paper.

---

## 9. Sources (new only; 17, 9 domains)

Types: official-docs (Google/Gemini/Ollama/llama.cpp/EasyOCR/2captcha/xCaptcha),
github, academic, Q&A. Confidence: **high** = official page read directly;
**med** = official but partial capture, or secondary/reputational; **weak** = snippet
only (flagged, not used for a decision).

| id | date | type | url | claim it supports | conf |
|---|---|---|---|---|---|
| C01 | updated 2025-07-25 | official-docs | https://developers.google.com/recaptcha/docs/verify | `siteverify` takes `secret` + `response`; a token is valid **2 minutes** and validated **once**; reuse yields `timeout-or-duplicate` | high |
| C02 | updated 2026-02-09 | official-docs | https://developers.google.com/recaptcha/docs/faq | v2 **test keys always pass** ("No CAPTCHA"); >1,000 QPS / 1,000,000 calls-per-month needs Enterprise; v2 over quota shows "This site is exceeding the reCAPTCHA quota"; "your computer or network may be sending automated queries" | high |
| C03 | 2024-10-08 | official-docs | https://developers.google.com/recaptcha/docs/invisible | Invisible variant: `data-size="invisible"`, `grecaptcha.execute()` returns a token via callback, no checkbox | high |
| C04 | updated 2026-02-10 | official-docs | https://developers.google.com/identity/gsi/web/guides/overview | Google sign-in is described as an **account chooser** across the user's accounts; the flow returns an ID token to the relying party | high |
| C05 | modified 2019-07-01 | official-docs | https://cloud.google.com/terms/service-terms-20190701 | GCP Service Specific Terms; contains a dedicated **§28 reCAPTCHA Enterprise** section. Body not captured, so no quote is used | med |
| C06 | page dated 2026-10-28 | official-docs | https://ai.google.dev/gemini-api/docs/rate-limits | Rate limits are per project in RPM/TPM/RPD; exceeding them returns **429 RESOURCE_EXHAUSTED**; preview models are more restricted | high |
| C07 | retrieved 2026-10-31 | official-docs | https://ai.google.dev/gemini-api/docs/image-understanding | Inline base64 image data is accepted; images can be interleaved with text in one request | high |
| C08 | retrieved 2026-10-31 | official-docs | https://ai.google.dev/gemini-api/docs/pricing | Image input is billed as tokens (≈560 tokens / $0.0011 per image on the image-generation tier), i.e. per-call cost is small but non-zero | med |
| C09 | retrieved 2026-10-31 | official-docs | https://docs.ollama.com/capabilities/vision | Vision models take an `images` array; the REST API wants **base64** payloads | high |
| C10 | retrieved 2026-10-31 | official-docs | https://docs.ollama.com/api/openai-compatibility | OpenAI-compatible `/v1/chat/completions` supports vision with base64 data; **remote image URLs are not supported** | high |
| C11 | retrieved 2026-10-31 | github | https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md | `llama-server` serves multimodal through an OpenAI-compatible `/chat/completions` using libmtmd and a `--mmproj` projector | high |
| C12 | retrieved 2026-10-31 | github | https://github.com/JaidedAI/EasyOCR | CPU-only operation via `gpu=False`; `readtext()` returns text + boxes; models are loaded from a local directory when downloads are disabled | high |
| C13 | answer 2017-02-03 | stackoverflow (via API) | https://api.stackexchange.com/2.3/questions/42017068 | You cannot force reCAPTCHA to stay checkbox-only; triggering it depends on risk/behaviour, and abnormal request volume gets a challenge — supports the reputation-block classification | med |
| C14 | retrieved 2026-10-31 | official-docs | https://2captcha.com/terms-of-service | Prohibits spam, illegal access, brute force and stolen cards; service is for lawful/authorised use — the concrete abuse boundary for this lane | high |
| C15 | © 2026 (retrieved) | official-docs | https://xcaptcha.com/ | Vendor states challenges **rotate** between task types and claims "even the best captcha bypass services like 2Captcha do not solve it"; free snippet integration; links `/docs`, `/pricing`, `/terms-of-use` | med |
| C16 | submitted 2025-12-12 | academic | https://arxiv.org/html/2512.11323v1 | **CAPTURE** — a benchmark and evaluation for LVLMs on CAPTCHA resolving; sets expectations that VLM accuracy is task-dependent, not assumed | med |
| C17 | submitted 2025-06-06 (v6 2025-11-17) | academic | https://arxiv.org/abs/2506.05982 | **MCA-Bench** — multimodal CAPTCHA benchmark that fine-tunes a cracking agent per CAPTCHA category; shows per-type solvability varies with interaction depth | med |

Domains: developers.google.com, cloud.google.com, ai.google.dev, docs.ollama.com,
github.com, api.stackexchange.com, 2captcha.com, xcaptcha.com, arxiv.org — **9**.

Dropped / not usable (recorded so nobody re-tries them):

- `policies.google.com/terms` — served an identity/consent page, not the API terms.
- `cloud.google.com/terms/recaptcha` — HTTP 404.
- `reddit.com/r/computervision/...` — login wall; the `.json` endpoint returned
  "whoa there, pardner". No Reddit source is cited.
- `stackoverflow.com/questions/42017068` — HTTP 403 to this client; the same
  content was read through the StackExchange API (C13).
- `xcaptcha.com/docs` — SPA shell, no server-rendered text; the vendor claims in
  C15 come from the landing page instead.
- X/Twitter search for local-VLM captcha posts — no results; **no X practitioner
  source** in this delta. The prior note already cites USENIX work for the same
  point.
- `support.google.com/recaptcha` audio-challenge sentence — snippet only; carried
  as weak provenance (G7), not as a design input.

---

## 10. Open questions to close before the next full run

1. Does a local 4–8 B VLM transcribe the **login-page** stylized glyphs well enough
   to clear `E_TILE_CONFIDENCE`, and in under ~60 s on this CPU-only host?
2. Which gate actually blocks target 3 in a failing run — the xCaptcha pair, the
   invisible reCAPTCHA anchor, or the challenge closing early?
3. Is `fetch failed` on the hosted path a host/network fault here (proxy, DNS, TLS)
   or a transient provider fault? G2 needs the underlying `errno` to say.
