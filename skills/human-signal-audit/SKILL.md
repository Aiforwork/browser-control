---
name: human-signal-audit
description: Score the event and fingerprint signals an extension can actually control (pointerrawupdate, coalesced events, beforeinput, composition, visibility, pressure/tilt, webdriver, CDP surface) and list the native non-fixable ones. Use when a site reports automation, or before claiming a signal is handled.
---

# Human signal audit

## Trigger

- A detection site mentions headless, CDP, webdriver, or missing raw input.
- After a CDP/runtime change that could alter the event surface.
- Before claiming a signal is "handled" without a page-observed count.

## Inputs

- A capture JSON with `events` and `globals`, or a live scratch tab.
- Named signals: `pointerrawupdate`, `coalesced`, `beforeinput`,
  `compositionstart/end`, `visibilitychange`, `focus/blur`, `pressure`,
  `tilt`, `webdriver`, `cdpDomains`.

## Commands (exact)

```powershell
node scripts/human-signals.mjs --self-test
node scripts/human-signals.mjs --input <capture.json>
node scripts/human-signals.mjs --input <capture.json> --json
node scripts/human-signals.mjs --live --browser <id>
```

## Pass criteria

- `OK signals: 10/10 fixable present, 8 non-fixable native (N/A)`.
- Every gap id is named in a failure line, never hidden in an aggregate score.
- `navigator.webdriver` is the native `false` on headed Chrome; CDP domain list
  is read from the extension surface, not inferred from the page.

## Fail criteria

- Any `FAIL signals [E_SIGNAL_GAP]` line.
- Patching `navigator.webdriver`, prototypes, canvas/WebGL/audio, or spoofing TLS.
- Claiming the non-fixable rows (TLS/JA3, TCP/IP, ASN/IP, DNS, header order,
  HTTP/2 frames, OS locale, GPU/DPI) as extension-fixable.
- A missing signal recorded as "not applicable" without a reason.

## Enforcing hook

`.githooks/pre-commit` checks the `human-signals` lane allowlist and runs the
doctor offline check; `human-signals --self-test` and its unit test fail when a
gap is not named or when a non-fixable row is treated as fixable. The probe adds
observational listeners only and never patches a built-in.
