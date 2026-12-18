# Human CDP signals — fixable vs non-fixable

Scope: the `human-cdp` lane. Captcha is frozen and out of scope. This page
separates signals an extension can control from signals that live below the
browser and must be reported as native.

## Fixable / controllable from the extension

| Signal | Where it is observed | Lane control |
|---|---|---|
| `Runtime.enable` side effects (serialization getters, console interceptors) | page JS probes, `Function.prototype.toString` integrity | Do **not** enable on attach. `cdp.enableConsole()` turns Runtime+Log on exactly once; a tool must call it before reading `getConsole()`. |
| `Log.enable` / console listeners | page JS / DevTools detection | Same lazy path as `Runtime`. |
| `Network.enable` | request interception timing, extra events | Enabled only by `network`, `cookies`, `session_*`, HAR/mock flows. |
| Focus emulation (`Emulation.setFocusEmulationEnabled`) | `document.hasFocus()`, visibility quirks | Off by default. Explicit `ensureAttached(tab,{focus:true})`. |
| Forced active lifecycle (`Page.setWebLifecycleState`) | page visibility / throttling probes | Off by default. Explicit `keepAlive:true`. |
| `navigator.webdriver` | Sannysoft, CreepJS, fingerprint.com | **Not patched by default.** A headed Chrome reports its native value. Any patch is explicit opt-in. |
| `Function.prototype.toString` | CreepJS "lies", tamper checks | **Not patched by default.** Masking is opt-in only. |
| Canvas / WebGL / Audio hashes | fingerprint.com, browserleaks | **Not patched by default.** Seeded noise only when `applyStealthPatch(..., {optIn:true, mainWorld:true})`. |
| `Page.addScriptToEvaluateOnNewDocument` injection | page can enumerate injected behaviour | Never called on attach. Main-world injection requires two explicit opt-ins. |
| Extra globals / `cdc_*` style names | CreepJS, generic detectors | Extension adds no page globals on attach. |
| CDP domain set | DevTools/automation heuristics | `cdp.diagnostics(tabId)` / `cdp.surface(tabId)` report exactly which domains are enabled and whether stealth is off/opt-in; `audit{mode:"signals"}` returns the same redacted view. |

Policy object: `describeStealthPolicy()` returns
`{ autoApply:false, requireOptIn:true, mainWorldDefault:false, patches:[...] }`.
`applyStealthPatch()` refuses with `opt_in_required` or
`main_world_opt_in_required` and makes no CDP call when refused.

## Non-fixable by an extension (report as native)

| Signal | Observed by | Why an extension cannot change it |
|---|---|---|
| TLS / JA3 / JA4 fingerprint | tls.peet.ws, browserleaks.com/tls | Cipher order and TLS extensions are set by the network stack. |
| TCP/IP fingerprint (TTL, window size, options) | bot.incolumitas.com, iphey | Kernel/OS network stack. |
| ASN / datacenter IP / proxy reputation | iphey, bot.incolumitas.com | Owned by the hosting/network provider. |
| DNS resolver / rDNS | leakage tests | Configured by the OS/network, not the extension. |
| HTTP header order and casing | tls.peet.ws header section | Produced by Chrome's network layer. |
| HTTP/2 frame ordering / priority | tls.peet.ws | Chromium network stack. |
| `Accept-Language` derived from OS locale | many sites | Browser/OS setting, not a page patch. |
| Hardware GPU model, screen DPI, platform | browserleaks | Real device/browser values; spoofing them creates a detectable lie. |

These are recorded as `N/A — native` in the site matrix. Do not claim a pass,
and do not patch them.

## Verification used by this lane

```bash
node --check lib/cdp.js
node --check lib/stealth-v2.mjs
node --check lib/tools-extras.js
node --test test/unit/cdp-surface.test.mjs
```

Default attach assertion: no `Runtime.enable`, `Log.enable`, `Network.enable`,
`Emulation.setFocusEmulationEnabled`, or `Page.setWebLifecycleState`; no
`Page.addScriptToEvaluateOnNewDocument`; no synthetic `Runtime.evaluate`.

## Residual risks (honest)

- Merely attaching `chrome.debugger` can be observable in some environments;
  this lane reduces the domain surface but cannot make attachment invisible.
- Lazily enabling console loses messages emitted before the first
  `enableConsole()` call. That is the cost of not enabling `Runtime`/`Log` on
  attach.
- **Resolved in `integration/human-v2`:** `console_messages` (in `lib/tools.js`)
  now calls `cdp.enableConsole(id)` before reading the buffer, so the single
  registration enables `Runtime`/`Log` lazily on first use. Re-registering the
  tool from `lib/tools-extras.js` stays rejected because
  `scripts/release.mjs:countTools` treats a second
  `TOOLS.set("console_messages", …)` as a duplicate (79 tools / 0 duplicates).
  Coverage: `test/unit/tools.test.mjs` (enable before read) and
  `test/unit/cdp-surface.test.mjs` (Runtime + Log enabled exactly once).
- `wait_for{networkIdle}` and `assert{kind:"network"}` observe traffic only after
  something enabled `Network` (the `network`/`cookies`/session tools do). Without
  that, "idle" is unobserved, not proven idle. Run `network` first or add
  `enableNetwork()` in the owning tool.
- Existing explicit `emulate {action:"stealth"}` from `lib/auth.js` remains an
  opt-in user action; this lane does not guarantee it improves any specific
  site and recommends against using it on a normal headed Chrome.
- A third-party detector can still fingerprint the real browser. No claim is
  made that any site passes.
