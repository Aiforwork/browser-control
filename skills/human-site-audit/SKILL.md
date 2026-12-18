---
name: human-site-audit
description: Record bounded, page-observed compatibility evidence on requested browser diagnostic sites, keeping host gaps, fixture tests and CAPTCHA solving separate.
---

# Human site audit

Use when explicitly asked to check diagnostic sites or when a named regression
requires a site check. Use owned scratch tabs and explicit browser ids; avoid
real user data, account submissions and CAPTCHA solving. This is compatibility
observation, not a promise to evade detection.

The historical reference list contains `bot.incolumitas.com`,
`deviceandbrowserinfo.com/are_you_a_bot`, `pixelscan.net`, `iphey.com`,
`creepjs`, `browserleaks.com/tls`, `tls.peet.ws/api/all`,
`accounts.hcaptcha.com/demo`, `demo.turnstile.workers.dev`,
`recaptcha-demo.appspot.com/recaptcha-v3-requests-scores.php`,
`fingerprint.com/demo`, `bot.sannysoft.com`, and `amiunique.org`.
Resolve the actual intended URL and current availability before opening it;
an informal project name such as `creepjs` is not a navigable URL.

For each requested site, record URL, run time, candidate/browser identity,
page signal, expected condition, actual condition and verdict. PASS requires
the named observed condition. FAIL requires an observed mismatch. Unavailable
sites, missing permission and unmeasured behavior are BLOCKED/UNVERIFIED.
TLS, JA3/JA4, IP reputation and native hardware cannot be changed or established
by an extension-only test; mark them EXCLUDED with a concrete scope reason,
without fabricating a native measurement.

Fixture checks remain separate:

```powershell
rtk proxy node scripts/human-eval.mjs --target human
rtk proxy node --test test/unit/human-eval-contract.test.mjs
rtk proxy node scripts/fail-lines.mjs --log <site-run.log> --context 1 --max 20 --json
rtk proxy node scripts/program-guard.mjs --lane human-live --staged
```

`human-eval --target all` currently runs the local human fixture; it does not
visit this external site list. A green fixture cannot certify external sites.
Keep site records in a distinct dated report. The live lane writes evidence
only; fixes belong in the relevant implementation lane. Failure digests cap
matching records, not necessarily physical output lines. Close only tabs owned
by this audit and never convert skipped or blocked cases into successful ones.
