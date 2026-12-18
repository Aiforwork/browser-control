# wave4-captcha-solver lane report

Date: 2026-10-31. Lane: `wave4-captcha-solver` (D2: local-first VLM, hosted
fallback). Worktree `D:\wt\occ\integration-wave4`, branch `integration/wave-4`.
No commit was made.

## Scope

Host-side tile solver only. No `lib/captcha/**`, no `mcp/**`, no
`package.json`/`manifest.json`, no `D:\Tools`, no captcha site was contacted, no
live captcha run. The extension already submits `challengeTiles:[i,j]`; wiring
this solver into `test/live/captcha-demo-e2e.mjs` waits for P1 (captcha
integration), so this lane cannot claim a live solve.

## Files changed

| File | Change |
|---|---|
| `scripts/captcha-vlm.mjs` | new. `parseTileAnswer`, `solveTiles`, `describePlan`, `redact`, CLI `--self-test`/`--plan`/`--image` |
| `test/unit/captcha-vlm.test.mjs` | new. 17 tests, local `node:http` fakes for Ollama and OpenAI-compatible endpoints; no external network |
| `docs/human/reports/wave4-captcha-solver.md` | this report |

## Contract

### `parseTileAnswer(raw, { cellCount = 8, expected = 2, minConfidence = 0.5 })`

Accepts a fenced JSON block, the first balanced JSON object in prose, or an
already-parsed object. Returns:

```json
{ "ok": true, "tiles": [7, 3], "confidence": 0.92 }
```

or, fail closed:

```json
{ "ok": false, "tiles": [], "confidence": 0, "reason": "E_VLM_TILES", "message": "tiles must be distinct" }
```

Stable reasons, checked in this order:

| Reason | When |
|---|---|
| `E_VLM_PARSE` | no JSON object, or `JSON.parse` fails |
| `E_VLM_TILES` | not an array, wrong count, non-integer, out of `0..cellCount-1`, or duplicate indices |
| `E_VLM_CONFIDENCE` | missing, non-finite, or `< minConfidence` |

Exactly `expected` **distinct integer** indices are required. A numeric string
such as `"3"` is rejected as a tile (fail closed); a numeric string confidence
such as `"0.9"` is accepted after `Number()` because it is still finite.

### `solveTiles({ imageBase64, mime, cellCount, expected, prompt, mode, timeoutMs, fetchImpl, env })`

Returns:

```json
{ "ok": true, "via": "local", "model": "…", "tiles": [2, 5], "confidence": 0.9,
  "elapsedMs": 812, "attempts": [{ "via": "local", "backend": "ollama", "ms": 812 }],
  "raw": "<sanitized, max 200 chars>" }
```

On failure it resolves (never throws for a backend fault):

```json
{ "ok": false, "reason": "E_VLM_UNAVAILABLE", "tiles": [], "confidence": 0,
  "elapsedMs": 2500, "attempts": [{ "via": "local", "error": "E_VLM_TIMEOUT", "detail": "…" }] }
```

`attempts[]` records every attempt, including a skipped local backend
(`error: "local_not_configured"`, `ms: 0`). Attempt errors: `E_VLM_NETWORK`,
`E_VLM_TIMEOUT`, `E_VLM_HTTP`, `E_VLM_JSON`, `E_VLM_EMPTY`, `E_VLM_PARSE`,
`E_VLM_TILES`, `E_VLM_CONFIDENCE`. A missing image returns `E_VLM_INPUT`.

### Backend order

1. **Local VLM** (first, skipped when `CAPTCHA_VLM_MODEL` is unset):
   - Ollama `POST /api/chat` with
     `{ model, stream: false, messages: [{ role: "user", content: prompt,
     images: [base64] }], options: { temperature: 0 } }`, reading
     `message.content`;
   - OpenAI-compatible `POST /v1/chat/completions` with an
     `image_url` data URI, selected by `CAPTCHA_VLM_PROTOCOL=openai` or a URL
     ending in `/v1/chat/completions`, reading `choices[0].message.content`.
2. **Hosted Gemini** when `GEMINI_API_KEY` is set: existing repo pattern
   (`generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`,
   inline `inline_data` base64, `responseMimeType: application/json`), reading
   `candidates[0].content.parts[].text`.
3. **Hosted OpenAI-compatible fallback** when both `CAPTCHA_VLM_FALLBACK_URL`
   and `CAPTCHA_VLM_FALLBACK_MODEL` are set; `CAPTCHA_VLM_FALLBACK_KEY` is
   optional.

`mode` controls the plan: `auto` = local then hosted, `local` = local only
(never calls hosted), `hosted` = hosted only (never builds the local backend).
Each backend gets **one retry** (two attempts), and every attempt has its own
`AbortSignal.timeout(timeoutMs)` deadline (default 120000 ms). Local and hosted
are never run in parallel.

## Environment contract (keys are env-only)

| Variable | Needed when | Default | Meaning |
|---|---|---|---|
| `CAPTCHA_VLM_URL` | local, optional | `http://127.0.0.1:11434/api/chat` | Local chat endpoint |
| `CAPTCHA_VLM_MODEL` | local | unset → local skipped (`local_not_configured`) | Model the local server actually serves |
| `CAPTCHA_VLM_KEY` | local, optional | none | Bearer token for the local endpoint |
| `CAPTCHA_VLM_PROTOCOL` | local, optional | inferred from the URL | `openai` switches the request body to `image_url` |
| `GEMINI_API_KEY` | hosted Gemini | none | Enables the Gemini backend |
| `GEMINI_MODEL` | hosted Gemini, optional | `gemini-3-flash-preview` (repo's existing default; override with a model your project can call) | Gemini model |
| `CAPTCHA_VLM_FALLBACK_URL` | hosted fallback | none | OpenAI-compatible endpoint |
| `CAPTCHA_VLM_FALLBACK_MODEL` | hosted fallback | none | Required, with the URL, for the fallback to count as configured |
| `CAPTCHA_VLM_FALLBACK_KEY` | hosted fallback, optional | none | Bearer token for the fallback |

### Model examples (not availability claims)

- Local: point `CAPTCHA_VLM_MODEL` at a multimodal model your server already
  serves. A 4–8 B vision model from a family such as `qwen2.5vl`, `llava`, or
  `minicpm-v` is the intended class. Nothing is bundled, downloaded, or assumed
  to be installed; there is deliberately no local model default.
- Hosted: `GEMINI_MODEL` defaults to the repo's existing
  `gemini-3-flash-preview` only because that is the pattern already used by
  `test/live/captcha-demo-e2e.mjs`; override it with any model the key can call.
  `CAPTCHA_VLM_FALLBACK_MODEL` must name a model the configured endpoint serves.

## Security / no-key rule

- Keys are read from the environment only. They are never written to the repo,
  logs, JSON output, or evidence.
- `redact()` replaces every configured key value, `?key=`/`?token=` query
  values, `Authorization`/`Bearer` values, Gemini `AIza…`/`sk-…` shapes, data
  URIs, and the base64 image itself. `result.raw` is sanitized and capped at
  200 chars; `attempts[].detail` is sanitized and capped at 160 chars.
- `--plan` prints booleans and a sanitized URL only. On this host
  `GEMINI_API_KEY` was present, so the plan honestly reported `hosted=true`;
  the key itself was not printed. A clean host prints `hosted=false`.
- The solver returns tiles only. It does not submit an answer or claim a solve;
  the caller must still check challenge liveness and page acceptance.

## Tests

`node --test test/unit/captcha-vlm.test.mjs` — 17/17, no external network
(local `node:http` fakes; spawned CLI children use a scrubbed env):

```text
✔ V1: parseTileAnswer accepts fenced JSON and JSON inside prose (1.6775ms)
✔ V2: duplicate, out-of-range, wrong-count and non-integer tiles fail with E_VLM_TILES (0.2391ms)
✔ V3: confidence is finite and at least minConfidence, otherwise E_VLM_CONFIDENCE (0.1865ms)
✔ V4: no JSON or invalid JSON fails with E_VLM_PARSE (0.1205ms)
✔ V5: local Ollama success sends images[] with no key and reports via local (34.9189ms)
✔ V6: an OpenAI-compatible local endpoint gets an image_url data URI and its key header (7.8733ms)
✔ V7: local 503 retries once, then the hosted fallback answers with its own key (10.7172ms)
✔ V8: a local timeout is recorded per attempt and falls back to hosted (140.9022ms)
✔ V9: low confidence falls back in auto mode and fails closed in local mode (13.364ms)
✔ V10: mode hosted skips the local backend entirely (4.5217ms)
✔ V11: both backends failing resolves with E_VLM_UNAVAILABLE and structured attempts (6.9722ms)
✔ V12: keys, authorization values and the image never appear in result or attempt details (3.9888ms)
✔ V13: describePlan reports booleans and never prints the key (0.3235ms)
✔ V14: CLI --self-test exits 0 (49.0399ms)
✔ V15: CLI --plan prints configured booleans without secrets (45.8921ms)
✔ V16: CLI --image prints masked JSON and exits 0 on a solved challenge (84.899ms)
✔ V17: usage errors exit 2 (133.0868ms)
ℹ tests 17
ℹ suites 0
ℹ pass 17
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 622.1042
```

## Acceptance — exact output

```text
$ node scripts/captcha-vlm.mjs --self-test
OK captcha-vlm self-test: 13 checks (parse codes, local, fallback, fail-closed, redaction, plan)
exit=0
```

```text
$ node scripts/captcha-vlm.mjs --plan
captcha-vlm plan (no network): local=false hosted=true
local: url=http://127.0.0.1:11434/api/chat protocol=ollama model=unset
hosted: gemini=true (gemini-3-flash-preview) fallback=false (unset)
exit=0
```

(`hosted=true` means this host has `GEMINI_API_KEY`; the value is not printed.
No network call was made.)

```text
$ node scripts/wave4-doctor.mjs --lane wave4-captcha-solver --plan <plan>
OK doctor plan: 3 file(s) inside wave4-captcha-solver
exit=0
```

```text
$ node scripts/wave4-eval.mjs --offline
WAVE-4 EVAL (offline) | bridge: ws://127.0.0.1:18760 | browsers: 0
STEP         STATUS    DETAIL
contract     PASS      96 tools, 8 actions
evidence     PASS      87 rows, 1 evidence gap(s)
os_honesty   PASS
no_synthetic PASS
tests        PASS      957 pass, 0 fail
live         BLOCKED   live step requires --live
evidence gaps: battery_state (Emulation.setBatteryState)
EVAL 5/6 PASS, 0 FAIL, 1 BLOCKED | out: not written
exit=0
```

Baseline was 940 tests; this lane adds 17 (`957`).

```text
$ node scripts/gate.mjs
PASS  manifest         MV3, least privilege, popup + icons
PASS  files            41 modules present
PASS  parse            143 JS files parse
PASS  mv3-constraints  no dynamic import / top-level await / eval
PASS  contract         96 tools, 96 mapped actions, 3 views in sync
PASS  docs             README tool count = 96
PASS  agents           67 OpenCode subagents + registry
PASS  skill            agent skill pack present
PASS  architecture     public API snapshot stable; import graph acyclic
PASS  size-budget      lib/*.js gzip 169.3KB / 172KB; total lib gzip 343.0KB / 345KB; raw 1178.5KB; largest 57.9KB
PASS  secrets          no credentials in shipped code
PASS  tests            957 passed
PASS  bridge-security  origin + token rejection verified against a real bridge

13/13 gates passed
exit=0
```

## Live status

`live: BLOCKED (host solver only; wiring to test/live/captcha-demo-e2e.mjs waits for P1 captcha integration)`

## Unmeasured / not claimed

- Local VLM accuracy on the login-page stylized glyphs is **unmeasured**.
- Local latency on this CPU-only host is unmeasured; the research budget is
  ~60 s per image before the hosted path is a better trade.
- The Gemini backend was not called (tests are offline). The fallback path was
  exercised against a local OpenAI-compatible fake, not a paid provider.
- No live captcha success is claimed. Targets 1–2 remain proven only on the old
  `D:\Tools` build; target 3 remains unsolved until P1 wires this solver.

## Risks

- Backend body drift (Ollama `images[]` vs OpenAI `image_url`) is pinned by
  body-capture tests V5/V6.
- The solver deliberately does not implement challenge-liveness
  (`E_CHALLENGE_GONE`, research G3) or page acceptance; those belong to the P1
  wiring and must stay fail closed.
- A retry re-sends the same image. It never runs local and hosted in parallel,
  so a single-use challenge is not double-answered by this module.

## Process note

A syntax slip (mixing `??` with `||` in `describePlan`) was caught by
`node --check scripts/captcha-vlm.mjs` before any test ran; the gate's `parse`
check covers the same file. Proposed error-log entry is in the lane handoff.
