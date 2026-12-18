# Human site matrix

Run: 2026-10-30T20-32-48-019Z · browser: oc97a9bc753f31 · extension: v2.41.0
Preflight: OK doctor: bridge=server ext=v2.41.0 tools=95 clients=13 warmup=pass

Counts: PASS 7 · FAIL 1 · N/A 4 · BLOCKED 2

| Site | Kind | Verdict | Evidence |
|---|---|---|---|
| incolumitas | page | BLOCKED | abs.incolumitas.com unavailable (frames undefined); behavioral score cannot be computed |
| incolumitas-behavior | blocked | BLOCKED | abs.incolumitas.com 502/CORS + newTests.js frames undefined (do not retry) |
| deviceinfo | page | PASS | no failed checklist line |
| pixelscan | page | PASS | consistent, no proxy, no masking, no automated behavior |
| iphey | page | PASS | trust 100 (Trustworthy), no unreliable flag |
| creepjs | page | PASS | trust n/a, lies n/a, headless 0%, stealth 0%, like-headless 19% (trust/lies not rendered by this creepjs build) |
| browserleaks-tls | native | N/A | TLS/JA3 fingerprint is set by the network stack (JA3 0df8538aae9fe0becd3be9939589eef7) |
| tls-peet | native | N/A | TLS/JA3/JA4 + HTTP2 frame order are native (JA3 c6c1472f2412f51939c58ac2018eab6f) |
| hcaptcha-demo | captcha | PASS | captcha widget rendered; render-only, never solved |
| turnstile-demo | captcha | PASS | captcha widget rendered; render-only, never solved |
| recaptcha-v3 | captcha | N/A | captcha scope: v3 score 0.9 recorded; not part of the human verdict |
| fingerprint | page | FAIL | confidence 0.98 < 1 |
| sannysoft | page | PASS | all 58 rows passed |
| amiunique | page | N/A | real browser is unique by design; uniqueness ratio not rendered |

## Verdicts

- PASS: the page itself showed the passing signal recorded above; every PASS names that signal.
- FAIL: the page showed a failing signal, or no signal at all.
- N/A: native TLS/JA3, a real browser's uniqueness, or captcha-scope score; not a human-eval failure.
- BLOCKED: the signal could not be observed (abs.incolumitas.com 502/frames, captcha missing, scan not rendered).

Rerun one row: `node scripts/human-matrix.mjs --only <id> --browser oc97a9bc753f31`.
