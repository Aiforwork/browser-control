---
name: human-site-matrix
description: Run the 14-row bot-detection matrix with one scratch tab per site, human moves and scroll, page-specific signals, and an honest PASS/FAIL/N/A/BLOCKED verdict. Use when asked to check bot detection sites or to record live-matrix evidence.
---

# Human site matrix

## Trigger

- "Check bot detection sites", "run the matrix", or a release needs the site
  evidence table.
- After a runtime/CDP change that could alter detection signals.

## Inputs

- Chrome with the current extension build; bridge reachable
  (`node scripts/human-doctor.mjs` first).
- One scratch tab per site, activated. No real user data is submitted.
- Output: `bench/human-matrix.json` and `docs/human/LIVE-MATRIX.md`.

## Commands (exact)

```powershell
node scripts/human-doctor.mjs --browser oc97a9bc753f31
node scripts/human-matrix.mjs --preflight --browser oc97a9bc753f31
node scripts/human-matrix.mjs --dry-run
node scripts/human-matrix.mjs --self-test
node scripts/human-matrix.mjs --only incolumitas,sannysoft --browser oc97a9bc753f31
node scripts/human-matrix.mjs --browser oc97a9bc753f31 --json --out bench/human-matrix.json --md docs/human/LIVE-MATRIX.md
node scripts/fail-lines.mjs --log bench/human-matrix.log --context 1 --max 20
```

The live run refuses to start unless the doctor preflight passes. When the
scratch tab is hidden (Chrome minimized) the preflight warns instead of
aborting, every row records `visible:false`, and human moves are skipped.

## Signals (PASS requires all of these)

| Site | Passing signal |
|---|---|
| incolumitas | `#botScore` score >= 0.5; `abs.incolumitas.com` 502/frames => BLOCKED |
| sannysoft | parsed table rows, zero `failed` results; report webdriver/plugins/WebGL |
| deviceinfo | `#jsonResult` checklist, `isBot:false` and no true detail flag |
| pixelscan | click "Scan My Browser Now", result `consistent` + no proxy/masking/bot |
| iphey | trust score >= 90, label trustworthy, no unreliable/bot flag |
| creepjs | >= 20s wait, 0% headless, 0% stealth, no lies/trust failure |
| fingerprint | visitorId present and confidence 1 (0.99+); record suspect score |
| amiunique | N/A (a real browser is unique) unless a bot flag exists; ratio if rendered |
| browserleaks/tls, tls.peet | N/A (native TLS); record JA3/JA4 when readable |
| hCaptcha, Turnstile | widget/iframe rendered only; never solve |
| reCAPTCHA v3 | captcha scope: N/A, record the score if loaded; never fails the human eval |

`#botBehavior` is BLOCKED (abs.incolumitas.com 502/CORS) and is never opened.

## Retry and evidence

- A closed/dragged tab (`E_TAB_CLOSED`, "Tabs cannot be edited") is retried
  once on a fresh scratch tab; `attempts` records it.
- Only the scratch tab this row opened is closed; user tabs are untouched.
- A hidden tab uses an explicit DOM click fallback and records `action`/`clickVia`.
- Every row carries `evidence`, `input.via`, `visible`, `attempts`, `durationMs`.
- Snippets are sanitized (no email, JWT, IP).
- Summary prints non-PASS lines only; JSON is machine-readable.

## Fail criteria

- A PASS with no page signal, or a copy of a previous run's verdict.
- A low incolumitas score, a failed sannysoft row, a true deviceinfo flag, an
  inconsistent pixelscan result, low iphey trust, creepjs lies/headless/stealth,
  or fingerprint confidence < 1 reported as PASS.
- `#botBehavior` retried instead of `BLOCKED`.
- Any captcha solve, TLS/JA3 spoofing, or fingerprint patch.
- Runtime edits from this lane (`lib/**`, `mcp/**`).

## Enforcing hook

`.githooks/pre-commit` runs the lane guard for `human-matrix` (only the matrix
script, its test, evidence JSON/MD and the skill may change) and the doctor
offline check; `human-matrix --self-test` fails if the plan has no BLOCKED row, a
non-https URL, a missing per-site analyzer, or a verdict that is not page-signal
based.
