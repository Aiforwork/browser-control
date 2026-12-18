# SOURCES — human-like interaction (captcha work is out of scope)

Scope change 2026-10-30: this lane now covers only the 8 human interaction
groups. Captcha targets and solver sources were removed from this file.

Amended 2026-10-31: wave-4 captcha research re-added a **separate** delta
section at the end (C01–C17). It does not renumber or extend S01–S20; the
human-interaction set above is still 20 sources / 7 types.

Every URL below was fetched (HTTP 200) on 2026-10-30 unless the row carries a
publication date read from the page itself. `retrieved` = living document, the
date is when this lane read it, not when it was written. No URL was written from
memory: the ones that 404'd or resolved to the wrong paper were dropped
(`RESEARCH.md` §7).

| id | date | type | url | claim it supports |
|---|---|---|---|---|
| S01 | 2026-10-30 (retrieved) | official-docs | https://chromedevtools.github.io/devtools-protocol/tot/Input/ | `Input.dispatchMouseEvent` / `dispatchKeyEvent` take viewport coordinates plus `clickCount`; no node id is accepted, so every action must be measured into coordinates first |
| S02 | 2026-10-30 (retrieved) | official-docs | https://playwright.dev/docs/actionability | The five pre-action checks (visible, stable, receives events, enabled, editable); "stable" means the same box for two frames, "receives events" is a hit-target test at the action point |
| S03 | 2026-10-30 (retrieved) | official-docs | https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle | An MV3 service worker is stopped when idle and loses globals, so no multi-second gesture may depend on in-memory state |
| S04 | 2026-04-08 | official-docs | https://developer.mozilla.org/en-US/docs/Web/API/Event/isTrusted | `HTMLElement.click()` and `dispatchEvent()` both yield `isTrusted === false`; only real input or CDP Input is trusted |
| S05 | 2026-10-30 (retrieved) | github | https://github.com/ChromeDevTools/devtools-protocol | The protocol JSON/PDL in this repo is regenerated daily and is the source of truth, so field existence can be asserted instead of assumed |
| S06 | 2026-10-30 (retrieved) | github | https://github.com/riflosnake/HumanCursor | A maintained human-cursor library models variable speed, acceleration and curvature, adds `scroll_into_view_of_element` and slider drag, and states its purpose as evading bot detection |
| S07 | 2026-10-30 (retrieved) | github | https://github.com/patrikoss/pyclick | Bezier movement with tunable internal knots, `distortion` (shiver) and `tween` (acceleration profile) — the simplest published curved-path parameterisation |
| S08 | 2026-10-30 (retrieved) | github | https://github.com/AsfhtgkDavid/windmouse | WindMouse packaged with gravity/wind/max-step/damped-distance knobs and a `hold_button` drag path; derives from S09 |
| S09 | 2021-04-25 (modified 2026-05-24) | engineering-blog | https://ben.land/post/2021/04/25/windmouse-human-mouse-movement/ | WindMouse: cursor has inertia, constant gravity toward the target and smoothly varying wind; velocity is clipped to `[M0/2, M0]`; default `G0=9 W0=3 M0=15 D0=12`; wind damped by √3 near the target produces overshoot-and-correct; mouse updates arrive near 10 ms and humans move about 5–10 px/ms; angular distribution is what makes linear interpolation detectable |
| S10 | 1954-06 | paper | https://doi.org/10.1037/h0055392 | Fitts: movement time scales with `log2(1 + D/W)`, so duration must depend on the target size, not a constant |
| S11 | 1985-07 | paper | https://doi.org/10.1523/JNEUROSCI.05-07-01688.1985 | Minimum-jerk reaches a bell-shaped velocity profile (6th-order polynomial), the timing model our `minJerk` approximates |
| S12 | 2026-06-12 | paper | https://arxiv.org/abs/2606.14525 | 10k-site measurement: 82% of blocks are attributable to bot detection, headless 15% vs 7% elsewhere, header spoofing explains 75% of headless-only blocks, and JS environment probing is wider than block rates show |
| S13 | 2023-04-11 (v3) | paper | https://arxiv.org/abs/2207.13394 | BeCAPTCHA-Type: 136M keystroke events from 168k subjects; synthetic keystroke data is realistic but detectable with large labelled data, and hard to detect only in few-shot settings |
| S14 | 2026-07-22 | x-post | https://x.com/benswerd/status/2079732411731153385 | A practitioner reports researching "CDP for trusted click events for web automation" — trusted input over CDP is discussed as an open problem |
| S15 | 2026-03-14 | x-post | https://x.com/omarsar0/status/2032897113101631987 | Driving the user's own live Chrome session over CDP (no separate automation browser) is presented as the practical way to keep a real profile |
| S16 | 2026-04-20 | x-post | https://x.com/techwith_ram/status/2046275064279204157 | A ~592-line CDP-only browser harness is presented as sufficient for real tasks, i.e. no Playwright dependency is required |
| S17 | 2016-01-18 | stackoverflow | https://stackoverflow.com/questions/34853588/how-do-you-trigger-an-istrusted-true-click-event-using-javascript-in-a-chrome | A content script cannot fabricate `isTrusted=true`; the accepted path is a debugger/CDP one |
| S18 | 2017-06-17 | stackoverflow | https://stackoverflow.com/questions/44608734/using-chrome-devtools-protocol-input-dispatchkeyevent-or-input-dispatchmouseeven | Input events carry no `DOM.NodeId`; the caller must convert node → x/y itself, so a ref-based API owns that conversion and must record the box it used |
| S19 | 2019-03-08 | stackoverflow | https://stackoverflow.com/questions/55059006/simulate-a-real-human-mouse-click-in-pure-javascript | Answers restate that pure-JS "real human click" is not achievable; only a trusted input channel changes the outcome |
| S20 | 2026-10-30 (retrieved) | issue-tracker | https://issues.chromium.org/issues/40943840 | `Input.dispatchMouseEvent` cannot open a native `<select>` popup, so select/toggle needs a keyboard or JS path and must report which one |

Types covered: official-docs (4), github (4), paper (4), x-post (3),
stackoverflow (3), engineering-blog (1), issue-tracker (1) = 20 sources, 7 types.

Dates for S14–S16 are derived from the status id (snowflake:
`(id >> 22) + 1288834974657`) because x.com serves a login wall to fetchers; the
id-to-date step is reproducible but the post text was read from a search-index
snippet, not from the post page. Treated as weak provenance in `RESEARCH.md` §6.

## Internal evidence (not counted toward the 20)

| id | date | file | claim |
|---|---|---|---|
| I01 | 2026-10-30 | `program/ERRORS.md` E-H001…E-H015 | Known failures this note must not rediscover: opt-in `human`, duplicate pointer engine, wheel without pointer, DOM-only drag, hover without dwell, OOPIF click timeout, invisible-iframe occlusion, schema drift, redaction, fake pass, budget overrun |
| I02 | 2026-10-30 | `lib/human.js`, `lib/tools.js`, `lib/tools-actions.js` | Current surface and timing caps quoted in `RESEARCH.md` §2 (read-only, not modified) |
| I03 | 2026-10-29 | `docs/REPORT-fix-human-typo.md`, `docs/advanced-forms.md` | Prior human-typing and forms work already in the tree |

## Dropped (do not cite)

- `gist.github.com/BenLand100/29b39637ee1a2f0b1b06` — HTTP 404; the WindMouse
  gist id was wrong. S09 (author's own post) and S08 replace it.
- `doi.org/10.1037/h0061266` — Crossref resolved it to "The Purdue Pegboard"
  (1948), not Fitts. Fitts is S10 (`10.1037/h0055392`).
- PubMed article pages return a cookie wall to non-browser clients; PMIDs were
  checked through the E-utilities API instead (S10, S11 dates).
- Captcha/solver sources (reCAPTCHA docs, 2captcha demo pages, xCaptcha probes)
  were removed on the 2026-10-30 scope change, not because they failed.

---

# Captcha delta — wave 4 (2026-10-31)

Scope note: the captcha lane was re-opened for wave-4 research only. These rows
are kept **separate** from S01–S20 so the human-interaction set stays at 20 with
its 7 types. The captcha lane's own prior table in `docs/captcha/RESEARCH.md` has
17 rows (ids 1–17); the rows below are new and do not repeat any of them.

Confidence: `high` = official page read directly during this fetch; `med` =
official but partial capture, or reputational/secondary; `weak` = snippet only
(not used to make a decision). Reasoning and per-target use: `RESEARCH-CAPTCHA-WAVE4.md` §9.

| id | date | type | url | claim it supports |
|---|---|---|---|---|
| C01 | updated 2025-07-25 | official-docs | https://developers.google.com/recaptcha/docs/verify | `siteverify` takes `secret` + `response`; a token is valid 2 minutes and validated once; reuse returns `timeout-or-duplicate` |
| C02 | updated 2026-02-09 | official-docs | https://developers.google.com/recaptcha/docs/faq | v2 test keys always pass ("No CAPTCHA"); >1,000 QPS or >1,000,000 calls/month requires Enterprise; v2 over quota shows "This site is exceeding the reCAPTCHA quota"; network reputation block reads "your computer or network may be sending automated queries" |
| C03 | 2024-10-08 | official-docs | https://developers.google.com/recaptcha/docs/invisible | Invisible variant uses `data-size="invisible"` and `grecaptcha.execute()`, returning a token through the callback with no checkbox |
| C04 | updated 2026-02-10 | official-docs | https://developers.google.com/identity/gsi/web/guides/overview | Google sign-in is described as an account chooser over the user's accounts and returns an ID token to the relying party |
| C05 | modified 2019-07-01 | official-docs | https://cloud.google.com/terms/service-terms-20190701 | GCP Service Specific Terms with a dedicated §28 reCAPTCHA Enterprise section; section body was not captured, so no quote is used |
| C06 | page dated 2026-10-28 | official-docs | https://ai.google.dev/gemini-api/docs/rate-limits | Limits are per project in RPM/TPM/RPD; exceeding them returns 429 RESOURCE_EXHAUSTED; preview models are more restricted |
| C07 | 2026-10-31 (retrieved) | official-docs | https://ai.google.dev/gemini-api/docs/image-understanding | Inline base64 image data is accepted and may be interleaved with text in one request |
| C08 | 2026-10-31 (retrieved) | official-docs | https://ai.google.dev/gemini-api/docs/pricing | Image input is billed as tokens (about 560 tokens / $0.0011 per image on the image-generation tier), so per-call cost is small but non-zero |
| C09 | 2026-10-31 (retrieved) | official-docs | https://docs.ollama.com/capabilities/vision | Vision models take an `images` array; the REST API expects base64 payloads |
| C10 | 2026-10-31 (retrieved) | official-docs | https://docs.ollama.com/api/openai-compatibility | OpenAI-compatible `/v1/chat/completions` supports vision with base64 data; remote image URLs are not supported |
| C11 | 2026-10-31 (retrieved) | github | https://github.com/ggml-org/llama.cpp/blob/master/docs/multimodal.md | `llama-server` serves multimodal models over an OpenAI-compatible `/chat/completions` using libmtmd and a `--mmproj` projector |
| C12 | 2026-10-31 (retrieved) | github | https://github.com/JaidedAI/EasyOCR | `gpu=False` runs CPU-only; `readtext()` returns text plus boxes; models load from a local directory when downloads are disabled |
| C13 | answer 2017-02-03 | stackoverflow (via API) | https://api.stackexchange.com/2.3/questions/42017068 | The checkbox-only state cannot be forced; triggering depends on risk/behaviour, and abnormal request volume gets a challenge |
| C14 | 2026-10-31 (retrieved) | official-docs | https://2captcha.com/terms-of-service | Prohibits spam, illegal access, brute force and stolen cards; the service is framed as lawful/authorised use |
| C15 | © 2026 (retrieved) | official-docs | https://xcaptcha.com/ | Vendor states challenges rotate between task types and claims solver services such as 2Captcha do not solve it; free snippet integration |
| C16 | submitted 2025-12-12 | paper | https://arxiv.org/html/2512.11323v1 | CAPTURE: a benchmark and evaluation for LVLMs on CAPTCHA resolving — VLM accuracy is task-dependent, not assumed |
| C17 | submitted 2025-06-06 (v6 2025-11-17) | paper | https://arxiv.org/abs/2506.05982 | MCA-Bench: a multimodal CAPTCHA benchmark that fine-tunes a cracking agent per CAPTCHA category, showing per-type solvability varies with interaction depth |

Types covered: official-docs (12), github (2), stackoverflow (1), paper (2) =
17 sources, 4 types; 9 distinct domains (developers.google.com, cloud.google.com,
ai.google.dev, docs.ollama.com, github.com, api.stackexchange.com, 2captcha.com,
xcaptcha.com, arxiv.org).

Dropped, do not cite:

- `policies.google.com/terms` — served an identity/consent page, not the API terms.
- `cloud.google.com/terms/recaptcha` — HTTP 404.
- `reddit.com/r/computervision/...` — login wall; the `.json` endpoint returned
  "whoa there, pardner". No Reddit row is included, so the required
  practitioner spread rests on C13 and C15.
- `stackoverflow.com/questions/42017068` — HTTP 403 to this client; the answer was
  read through the StackExchange API instead (C13).
- `xcaptcha.com/docs` — SPA shell with no server-rendered text; C15 uses the
  landing page for the vendor claims.
- X/Twitter search for local-VLM captcha posts — no results; this delta has no
  x-post row.
- `support.google.com/recaptcha` audio-challenge sentence — snippet only; treated
  as weak provenance and not used as a design input.
