# AUDIT-PHASE-B — policy · session · redaction · popup (T46–T50)

Audited tree: `audit/phase-b` @ `dac07b3` (branch base = `main`).
Worktree: `D:\Tools\opencode-chrome-extension-worktrees\audit-phase-b`.
Product code was **not** modified. No test file was added to the tree; every
reproduction below was executed from a scratch script outside the repo, except
B-6, which used one `evaluate` on a scratch `about:blank` tab (opened and closed).

## 0. Baseline (measured, not copied from PLAN)

| Command | Result |
|---|---|
| `npm test` | **320 / 320 pass**, 0 fail (`node --test "test/**/*.test.mjs"`) |
| `node scripts/gate.mjs` | **12 / 12**, 45 tools, lib 321.6 KB, largest 64.0 KB, tests 320 |
| live bridge | online: `chrome_capabilities` answered "45 tool — 14 read, 27 write, 4 destructive", protocol 2, extension reports `2.14.0` |
| live browser | one `about:blank` scratch tab opened and closed for the CSS check in B-6 |

`docs/PLAN-v2.15.md` still says 318 tests; the real number is 320. Cosmetic, but
the next loop should not treat the plan's numbers as a baseline.

## 1. Threat model of the new surface

| Attacker controls | Reaches | Verdict |
|---|---|---|
| **A web page** | nothing directly: `manifest.json` has no `externally_connectable`, no `content_scripts`, no `web_accessible_resources`; the only input path is page content that the *agent* reads (prompt injection). | Sound as an IPC boundary. Injection remains the real risk and is documented (README "Prompt injection"). |
| **A local bridge client** (has the pairing token) | every tool, including `evaluate` and `cdp_raw`. The new T49 tools additionally read/write the **profile cookie jar** without the `cookies` permission. | Policy is explicitly "hàng rào cho agent/user, không phải sandbox" (README:606). That is honest, but see B-7/B-8/B-11: the *new* tools widen what a `denied` list appears to promise. |
| **A downloaded session JSON** | `session_import` → validated before any CDP write, domain/localStorage scoped to `data.origins`; `origins` is attacker-chosen, so the allowlist is the only real control. | Scoping is real (narrowed to the origin host, no sibling spread). But the legacy `cookies` tool bypasses it entirely (B-3). |
| **A recorded trace / scenario** | `workflow_export` never executes; `trace_replay` executes handlers **without policy** (B-2) and the export can carry a bare secret (B-4). | Broken control (B-2), leak (B-4). |
| **The popup** | `oc:*` messages are unauthenticated but only extension contexts can send them today. Popup is documented local control (owner-agnostic lease revoke). | Sound today; harden for the first content script / WebMCP bridge (B-13). |

## 2. Findings

Severity: **P1** = a documented control fails through a normal, non-escaping tool
call; **P2** = control exists but is incomplete / leaky / mis-documented with a
security consequence; **P3** = residual risk or documentation defect.

---

### B-1 · P1 · `session_export` ignores `allowedOrigins` when `origins` is omitted

**Files:** `lib/policy.js:136` (`targetOrigins`), `lib/session.js:289-292`.

**Evidence.** `targetOrigins()` only inspects the *explicit* `args.origins`:

```js
if (tool === "session_export") for (const o of originList(args.origins)) add(o);
```

When `origins` is absent (the documented default: "scope = origin của tab hiện
tại") the policy sees an empty origin list, so `originAllowed()` passes. The
handler then uses `tabOrigin` and returns that origin's cookies and
localStorage. `README.md:590` and `docs/session-state.md:140` say `allowedOrigins`
is checked for `session_export`.

**Repro** (scratch script, real `registerDispatcher` → `registerTools` → `FakeCdp`):

```js
await setPolicy({ allowedOrigins: ["https://app.allowed.test"], denied: [], requireConfirm: [] });
// tab 1 is on https://evil.test/inbox
await call("session_export", { tabId: 1, includeLocalStorage: true });
```

Result:

```
error            : none
cookies returned : [{"name":"sid","value":"EVIL-SESSION","domain":".evil.test", ...}]
localStorage     : {"https://evil.test":{"auth":"EVIL-LS"}}
CDP calls        : Network.enable, Network.getAllCookies, Runtime.evaluate
```

**Impact.** With an allowlist configured, an agent (or prompt-injected agent)
reads the session cookies / localStorage of any tab the user happens to have
open, and ships them to the client. This is the exact control T49 claims.

**Fix.** Resolve the effective origins before the policy gate. Either
(a) move the "default to tab origin" decision into `dispatch`/policy by passing
`tabUrl` into `checkPolicy`, or (b) have `targetOrigins("session_export")` emit a
sentinel (`null`) when `args.origins` is empty and the allowlist is non-empty, so
the call is denied with `origin_not_allowed` and a hint to pass `origins`
explicitly.

**Test.** Integration: allowlist `[TAB_ORIGIN]`, tab on `evil.test`,
`session_export {tabId}` → `E_POLICY_DENIED`, `cdp.calls.length === 0`; and the
allowlisted path still works with an explicit `origins`.

---

### B-2 · P1 · `trace_replay` runs tool handlers without policy

**File:** `lib/tools-trace.js:115-149` (the loop calls `TOOLS.get(step.tool)` and
`fn(stepArgs)` directly).

**Evidence.** Policy lives only in `lib/dispatch.js:56`, i.e. only on the
`tool.call` wire. Replay is a second execution path that never calls
`enforcePolicy`. `denied` and `requireConfirm` are therefore bypassed for every
replayable tool; only `REPLAY_BLOCKED` (a fixed list) applies.

**Repro:**

```js
await call("tabs_list", {});                       // recorded in trace
await setPolicy({ denied: ["tabs_list"] });
await call("tabs_list", {});                       // E_POLICY_DENIED  (control works)
await call("trace", { action: "replay", confirm: true, confirmDestructive: true });
```

Result:

```
direct denied    : E_POLICY_DENIED
replay error     : none
replay rows      : [{... "tool":"tabs_list","ok":true}, {... "tool":"tabs_list","ok":true}]
tabs.query delta : 2 (handler ran despite denied)
```

The same applies to `click`/`type`/`navigate` steps and to
`requireConfirm:["click:submit"]`. A user who denies `click` still gets clicks
through replay. `allowedOrigins` is not re-checked either, so a trace recorded
before the allowlist was tightened still navigates outside it.

**Impact.** The primary governance control (T46) has a second, unguarded
execution path added in T48. For a prompt-injected agent the cheapest bypass of
`denied` is `trace_replay`.

**Fix.** Call `enforcePolicy(await getPolicy(), { tool: step.tool, args: stepArgs })`
inside the loop (before `fn(stepArgs)`), map the failure to
`{ok:false, code:"E_POLICY_DENIED", skipped:true, reason:"policy"}` and count it
in `blocked`; keep `stopOnError` semantics. Optionally refuse replay entirely
when the policy changed after the entries were recorded (store a policy hash on
the entry).

**Test.** Integration: record `tabs_list`/`navigate`, set `denied`, replay, assert
`rows[].code === "E_POLICY_DENIED"` and that the handler was not invoked.

---

### B-3 · P1 · the legacy `cookies` tool voids the T49 origin scoping and the allowlist

**Files:** `lib/tools.js:1200-1245`; no mapping in `lib/policy.js:107-143`.

`cookies {action:"set"|"get"|"delete"}` takes `domain`/`url` directly and calls
`Network.setCookie` / `Network.getCookies` with no origin check, no `confirm`,
and no action mapping in policy. `docs/session-state.md:23` warns that an
untrusted import "có thể set cookie cho domain bất kỳ **trong** `origins`" —
true for `session_import`, irrelevant while `cookies` exists.

**Repro:**

```js
await setPolicy({ allowedOrigins: ["https://app.allowed.test"], denied: ["session_import"] });
await call("cookies", { tabId: 1, action: "set", domain: "evil.test", name: "sid", value: "x" });
```

```
cookies set evil : WRITTEN
setCookie params : [{"name":"sid","value":"x","domain":"evil.test","path":"/"}]
```

**Impact.** The T49 scoping (cookie domain ⊆ `data.origins`, localStore key ⊆
`origins`, `confirm:true`) is not a property of the product, only of one tool.
Any client can still plant a session-fixation cookie on any registrable domain,
and `cookies get` reads them back, both outside `allowedOrigins`.

**Fix.** Add `cookies` to `targetOrigins` (`args.url` and
`https://<domain><path>`), map `cookies:set`/`delete` into `requireConfirm`
defaults (or a new `confirm` gate in the handler), and state in
`docs/session-state.md` that `cookies` is the lower-level escape hatch. Longer
term: deprecate the overlapping tool.

**Test.** Integration: allowlist active → `cookies set domain=evil.test` is
`E_POLICY_DENIED`; `cookies set` without `confirm:true` is `E_CONFIRM_REQUIRED`.

---

### B-4 · P2 · `workflow_export` copies `assert.attrValue` verbatim (secret in the export)

**Files:** `lib/workflow.js:61-76` (`RULES.assert.safe` includes `attrValue`),
`lib/trace.js:14-17` (neither `SENSITIVE_KEY` nor `DROP_KEY` matches
`attrValue`).

`assert {assertState:"attribute", attribute:"value", attrValue:"…"}` is a normal
way to verify a hidden field; the value can be a CSRF token, a card number or a
session id. If the selector does not look sensitive, `sensitiveTarget` is false
and `safeArgs()` copies `attrValue` straight into the scenario JSON that is
returned to the agent in `text` + `data.scenario`.

**Repro** (full path: `trace.record` → `trace.dump` → `buildWorkflowScenario`):

```
4111111111111111                         trace="4111111111111111"  export="4111111111111111"
eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.SIG trace="eyJ…"               export="eyJ…"
csrf-9f8e7d6c5b4a                        trace="csrf-9f8e7d6c5b4a" export="csrf-9f8e7d6c5b4a"
```

(Only values that match the `Bearer …` / `token=…` regexes are redacted;
`4111111111111111` is not.)

**Impact.** The module's stated principle is "password/token/cc thì bỏ hoàn toàn".
A scenario file is exactly the artifact users are told to review and commit
(`docs/workflow-recorder.md`), so this leaks into VCS.

**Fix.** Route `attrValue` (and any future scalar `assert` payload) through
`payloadOf()`, or add `attrValue` to `trace.DROP_KEY`. Keep `attribute` (the
name) since it is not sensitive. Add `isSensitiveHint` on `attribute`/`attrValue`.

**Test.** Unit: entry with `attrValue:"4111111111111111"` → step is
`needsInput`/`unmapped`, export JSON does not contain the digits.

---

### B-5 · P2 · a single malformed `allowedOrigins` entry silently disables the allowlist (fail-open)

**Files:** `lib/policy.js:59-65` (`getPolicy`) and `:51-58` (`sanitize`).

`normalizePolicy` throws on the first bad origin; `getPolicy` then falls back to
`sanitize`, which drops bad entries. If the *whole* list collapses to `[]`,
`originAllowed()` treats it as **allow all**. A space-separated list typed into
the textarea is the realistic trigger (`splitLines`/`list` only split on newline
and comma).

**Repro:**

```js
await chrome.storage.local.set({ opencodeChromePolicy: {
  allowedOrigins: ["https://app.allowed.test https://other.test"], denied: [], requireConfirm: [] } });
await call("navigate", { tabId: 1, url: "https://evil.test/x" });
```

```
navigate evil : ALLOWED (fail-open)
```

Note `getPolicy()`'s outer `catch` also returns `POLICY_DEFAULTS` (allow-all) on
any storage error, and no notice reaches `lastError`.

**Impact.** Governance silently disappears on a typo; the user believes the
allowlist is active. The existing `policy.test.mjs` corruption case is a
different shape (the valid entry survives), so nothing covers this path.

**Fix.** Distinguish "empty by intent" from "empty after dropping invalid data":
if the stored list was non-empty and produced zero valid origins, return
`allowedOrigins: ["about:invalid"]`-style deny-all (or a dedicated
`broken:true` flag) and surface it in the popup/lastError. Keep the current
behaviour for genuinely empty input.

**Test.** `getPolicy()` with one unparseable entry → `checkPolicy(navigate evil)`
denied; valid sibling entries are still kept.

---

### B-6 · P2 · screenshot redaction can report `redacted:true` without hiding the field

**File:** `lib/mask.js:46-65` (`el.style.visibility = 'hidden'`), read back at
`lib/tools.js:899` (`redactedCount = mask.count`).

`count` comes from the page (`marked.size`), not from a verified visibility
state. A page rule with `!important` beats a *normal* inline declaration, so the
element stays visible while the tool reports "Da an N phan tu nhay cam" and
`redacted: true`.

**Live evidence** (user's Chrome via the extension's own `evaluate` on a scratch
`about:blank` tab, then closed):

```html
<style>.pw{visibility:visible !important}</style>
<input class="pw" id="pw" type="password" value="hunter2">
```

```js
const prev = el.style.visibility || '';
el.style.visibility = 'hidden';            // exactly what hideExpression does
getComputedStyle(el).visibility            // => "visible"
```

```
{"before":"visible","inline":"hidden","computedAfterMask":"visible"}
```

This proves the DOM primitive; it is not a pixel-level screenshot test (see §4).

**Impact.** False "redacted" claim on exactly the pages (bank/checkout widgets)
that care. `test/unit/screenshot-redaction.test.mjs:109` explicitly asserts that
"count comes from the page", so no test can catch it.

**Fix.** Set the property with priority
(`el.style.setProperty('visibility','hidden','important')`) and then verify
`getComputedStyle(el).visibility === 'hidden'` for every matched element; count
only verified elements and fail closed (`E_INTERNAL`, no image) if any matched
element is still visible. Restore must clear the priority it set.

**Test.** Fixture page with `!important` CSS; assert either the element's
computed visibility is `hidden` or the tool throws without capturing.

---

### B-7 · P2 · `redactSensitive:false` is not expressible in policy

**File:** `lib/tools.js:869` (`const redactSensitive = args.redactSensitive !== false;`).

The off-switch is a plain argument with no policy action. `denied:["screenshot"]`
is all-or-nothing, and `visual_capture`/`visual_compare` (`includeDiff`) and
`cdp_raw {method:"Page.captureScreenshot"}` are separate paths anyway.
`docs/sensitive-redaction.md:50` only asks the caller to be careful.

**Impact.** A prompt-injected agent that is asked to "take a screenshot" can pass
`redactSensitive:false` and exfiltrate a checkout form even when the operator
configured `requireConfirm:["screenshot"]` (it can also supply `confirm:true`,
since confirm is caller-asserted). The default is safe; the *policy* cannot keep
it safe.

**Fix.** `actionsFor("screenshot", args)` should add `screenshot:unredacted` when
`args.redactSensitive === false` (and the same for `visual_diff`), so operators
can `deny`/`requireConfirm` it. Document the action in README's policy table.

**Test.** Unit `actionsFor` + integration: `denied:["screenshot:unredacted"]`
rejects the call before the handler.

---

### B-8 · P2 · `cdp_raw` maps only four methods, so `denied`/`requireConfirm` are advisory while raw CDP is enabled (default)

**File:** `lib/policy.js:107-121` (`CDP_EQUIVALENTS`).

Mapped: `Page.navigate`, `Page.navigateToHistoryEntry`, `DOM.setFileInputFiles`,
`Page.setDownloadBehavior`. Not mapped: `Network.setCookie`,
`Network.getAllCookies`, `Storage.getCookies`, `Runtime.evaluate`,
`Network.getResponseBody`, `Fetch.*`. `allowRawCdp` defaults to **true**
(`lib/config.js:12`).

**Impact.** `denied:["session_import"]`, `denied:["session_export"]`,
`denied:["evaluate"]`, `denied:["network"]` are all bypassable with one
`cdp_raw` call, and the README limitation (line 606) mentions only "origin"
bypasses, not that `denied` itself is ineffective. Combined with B-3 this means
the cookie surface has no policy at all.

**Fix (choose one, cheap first).**
1. Documentation: state in README §Policy that `denied`/`requireConfirm` do not
   constrain `cdp_raw`, and recommend `denied:["cdp_raw"]` (or
   `allowRawCdp:false`) whenever `denied` is used as a control.
2. Code: map the cookie/evaluate/response-body methods to their action names,
   and flip `allowRawCdp` to `false` for new installs (popup already has the
   toggle).

**Test.** Unit: `actionsFor("cdp_raw",{method:"Network.setCookie"})` contains
`session_import` and `cookies:set`; integration: deny those → blocked.

---

### B-9 · P2 · turning `autoAllowDownloads` off is a no-op

**Files:** `background.js:323-331` + call sites `:258`, `:340`;
`lib/downloads.js:118-125`.

```js
async function applyAutoDownload(cfg) {
  if (!cfg?.autoAllowDownloads) return;                 // <- "off" does nothing
  const r = await setAutoAllowDownloads(true, "<all_urls>");
  ...
}
```

`setAutoAllowDownloads(false, …)` (setting `ask`) exists and is unit-tested, but
no production call site uses it.

**Impact.** Once the extension has run, `contentSettings.automaticDownloads`
stays `allow` for `<all_urls>` forever, including after the user unchecks
"Tự động cho phép download (mọi site)". The checkbox promises a state the code
cannot reach. (Default is `true`, so this is set on the first boot of every
install.)

**Fix.** Always call `setAutoAllowDownloads(Boolean(cfg.autoAllowDownloads), "<all_urls>")`
and persist/report the result; treat a failure as a visible warning instead of
`console.warn`.

**Test.** Background integration with a `contentSettings` mock: `oc:set-config`
`{autoAllowDownloads:false}` → last recorded setting is `ask`.

---

### B-10 · P2 · docs claim session tools are tab-scoped; they operate on the profile cookie store

**Files:** `lib/session.js:302` (`Network.getAllCookies`), `:385`
(`Network.setCookie` with an explicit `domain`); `docs/session-state.md:24-25`.

The docs say: "mọi thao tác đi qua CDP trên tab đã attach …, nên chỉ áp dụng cho
tab đang điều khiển". Both statements are false for cookies: `getAllCookies`
returns the whole profile jar (then filters by domain), and `Network.setCookie`
writes to the shared jar, visible to every tab and persisting after the tab is
closed. The tab only determines whether the debugger can attach.
`README.md:616-619` repeats the "qua CDP trên tab đã attach" framing without the
tab-scope claim, so it is less wrong but still misleading.

**Impact.** A reader concludes the blast radius is one tab; in reality it is
every tab of that registrable domain, before and after the run. This is the
sentence that makes B-1/B-3 look harmless.

**Fix.** Rewrite that paragraph: reads are profile-wide then domain-filtered,
writes are profile-wide and persistent; `tabId` only selects the CDP session.
Optionally record `cookieStoreId`/partition and state that partitions are not
isolated.

**Test.** Doc-only; no test. (A live check is listed in §4 as not performed.)

---

### B-11 · P2 · `session_export` is advertised as `readOnly: true`

**File:** `lib/capabilities.js:23` (`"session_export"` in `READ_ONLY`).

`readOnlyHint` is the annotation MCP clients use to auto-approve a call. The
"read" returns live session cookies and localStorage — credential material. A
client that only prompts for `write`/`destructive` will exfiltrate sessions with
no user prompt. This is a deliberate choice, not an accident:
`test/unit/capabilities.test.mjs:36-40` asserts `readOnly === true` and
`requiresConfirm === false`, so revisiting it means changing the test on purpose.

**Fix.** Keep `readOnly` (it is technically true) but add a first-class
`sensitive: true` + `requiresConfirm: true` for `session_export` (or move it out
of `READ_ONLY` and document it as a sensitive read). Update
`test/unit/capabilities.test.mjs` and the MCP annotation mapping in the same PR.

**Test.** Capabilities unit: `capabilityFor("session_export")` carries the
sensitive marker; contract test stays 45/45.

---

### B-12 · P3 · client identity is client-asserted, so ref/lease/trace isolation is cooperative

**Files:** `lib/dispatch.js:31` (`clientId = params?.clientId || "default"`),
`bench/scenario-runner.mjs:152` (the runner picks its own id).

`AGENTS.md` invariant #2 says the bridge assigns `clientId` per IDE. The
extension trusts whatever arrives on the wire; the in-repo runner demonstrates
that a client can choose any string. Two clients claiming the same id share the
snapshot store and defeat the lease (`assertAccess` compares the same string).

**Impact.** Not a boundary against a client that already holds the token (same
model as B-8), but it breaks the *correctness* invariant that two IDEs cannot
click each other's refs, and it lets a client read another client's trace dump
(`trace` is filtered by the same string). `docs/AUDIT-CODE.md:24` already notes
the bridge is out of audit scope, so this is a residual.

**Fix.** Either have the bridge stamp and strip `clientId` (out of repo) and say
so in this repo's protocol doc, or document explicitly that isolation is
cooperative.

**Test.** None in-repo is possible without a bridge contract; add a
`docs/protocol` note and an assertion in the bridge's own tests.

---

### B-13 · P3 · `oc:*` popup messages do not check the sender

**File:** `background.js:233-320`.

Every `oc:*` handler (`set-config` incl. token, `set-policy`, `trace-dump` with
`all:true`, `leases release`, `reload`) runs for any message that reaches
`chrome.runtime.onMessage`. Today that is only extension pages (no
`externally_connectable`, no content script), so it is sound. It stops being
sound the moment T51/T52 add a content script or a page bridge.

**Fix.** `if (sender?.id !== chrome.runtime.id || sender.tab) return {ok:false,error:"E_FORBIDDEN"}`
before the switch; add a test that a message with a `sender.tab` is rejected.

---

### B-14 · P3 · lease revoke/baselines are worker-memory only; the popup doc omits it

**Files:** `lib/leases.js` (Map), `lib/tools-visual.js` (`baselines` Map),
`docs/popup-control-center.md:63-74`.

Leases and baselines live in module memory. A service-worker restart clears
them: the Leases tab shows nothing and an agent's lease silently disappears, so
two agents can act on the same tab until one re-leases. The popup doc says the
popup "thu hồi được lease của bất kỳ agent nào" without the restart caveat.

**Impact.** Coordination only (leases are explicitly "không phải security
boundary"), but the operator-visible behaviour is surprising.

**Fix.** Doc line in §5 and §6 ("mất sau khi worker restart") — §6 already says
it for baselines, §5 does not. Optionally persist leases in
`chrome.storage.session` (T55 pattern) in a later task.

---

### B-15 · P3 · `denied:["navigate"]` does not cover `navigate_back` / `navigate_forward` / `navigate_reload`

`lib/policy.js:107` maps `Page.navigateToHistoryEntry` → `navigate` only for
`cdp_raw`; the native tools keep their own action names
(`test/unit/policy.test.mjs:63` asserts this deliberately). README's limitation
mentions back/forward only for *origin*, not for `denied`. Doc-only: add one
sentence, or map the three tools to the `navigate` action in `actionsFor` for
symmetry with `cdp_raw`.

---

### Smaller nits (no security impact)

- `docs/PLAN-v2.15.md:9` says 318 tests; the tree has 320.
- `cookies get` prints cookie values (including `httpOnly`) in `text` — that is
  the pre-existing behaviour that makes B-3 matter. Trace is safe here:
  `trace.safeResult` keeps only `SAFE_RESULT_KEYS`, and `cookies` is not one.
- `lib/trace.js:67` `SAFE_RESULT_KEYS` has no `url`; the `k === "url"` branch at
  line 173 is dead. Harmless.

## 3. Verified claims (what the controls *do* deliver)

| Claim | Evidence |
|---|---|
| Policy is enforced server-side in `dispatch` before every handler, including `cdp_raw` | `test/integration/policy.test.mjs` (9 cases); repro B-2 shows a direct deny returns `E_POLICY_DENIED` before the handler |
| `confirm` must be the boolean `true`; `"true"` is rejected | `test/unit/policy.test.mjs:151-153` |
| `denied` wins over `requireConfirm`; `cdp_raw Page.navigate` inherits `navigate` deny/confirm/origin | `test/unit/policy.test.mjs:156-184` |
| `session_import` gates on `confirm:true` **before** any CDP call and validates the whole payload before writing | `test/unit/session.test.mjs`, `test/integration/session-policy.test.mjs:122-135` (both assert `cdp.calls.length === 0` on the refused paths) |
| Cookie domains are narrowed to the matching origin host (no sibling spread) and localStorage keys must be in `origins` | `lib/session.js:143-159`, `validateCookie` 184-188; unit tests |
| Screenshot mask runs **before** capture and is restored in `finally`, including the clip-retry path; a mask error fails closed with no image | `test/unit/screenshot-redaction.test.mjs` (8 cases, incl. call order and both capture attempts) |
| Trace drops cookie/localStorage payloads and keeps only counts for session tools | `test/integration/session-policy.test.mjs:137-150` |
| Popup renders page-derived strings with `textContent` only; no inline handlers; CSP unchanged | `test/unit/popup.test.mjs` static checks; `popup.html:282`, no `on*=` |
| The web cannot message the extension | `manifest.json` (no `externally_connectable`, no `content_scripts`, no `web_accessible_resources`), gate `manifest` |
| Config cannot point at a remote bridge | `lib/config.js:37-40` (ws:// + loopback only) + CSP `connect-src` |
| Worker restart durability: policy/config in `storage.local`; trace/lastError/leases/baselines memory-only and documented | `lib/policy.js:59-71`, `lib/config.js`, `lib/trace.js:1-9`, `docs/popup-control-center.md:59` |
| `workflow_export` never runs a step and blocks replay of the dangerous tools | `lib/tools-trace.js:228-260`, `lib/workflow.js:1-16`; `REPLAY_BLOCKED` |
| Redirect/iframe/tab-origin gaps of `allowedOrigins` are *not* silent for origins: README says policy is not a sandbox | `README.md:606-609` (this is why B-1/B-3/B-8 are framed as gaps in the *specific* claims, not as "policy is broken") |

## 4. Not tested (explicit)

- **No end-to-end live run of the T46–T50 build.** The loaded extension reports
  `2.14.0`; I did not reload the unpacked extension in the user's Chrome (it
  would interrupt their session and is not reversible).
  - Reproduced by execution: **B-1, B-2, B-3, B-4, B-5** (scratch Node script
    against the real modules) and **B-6** (live `getComputedStyle`).
  - Established by code + test reading, not execution: **B-7, B-9, B-11, B-12,
    B-13, B-14, B-15**; **B-8** and **B-10** additionally rest on the CDP
    contract, not on a measured browser state.
- **No pixel inspection of a real screenshot** under the B-6 condition. The
  reproduction is `getComputedStyle` in a real Chrome via the extension's own
  `evaluate`, which is the primitive `mask.js` relies on; it is not a
  `Page.captureScreenshot` diff.
- **`Network.setCookie` profile scope** (B-10) is asserted from the CDP contract
  and the code path, not measured with two real tabs.
- **The bridge's `clientId` handling** (B-12) is in
  `../opencode-chrome-mcp` and out of this worktree; `bench/scenario-runner.mjs`
  proves only the extension side accepts a caller-chosen id.
- **`npm run scenario:all` / `npm run live`** were not run: they drive the real
  browser (open/close/navigate tabs) and would mutate the user's profile.
- **No test of the popup UI in a browser** (acknowledged in
  `docs/popup-control-center.md:127`); the popup findings are code-reading.
- **WebMCP (T51):** no code exists in this branch, so there is nothing to
  execute. Forward-looking requirement captured as T67 below.

## 5. Test gaps introduced by Phase B

| Gap | File that should own it |
|---|---|
| `session_export` with default (tab) origins under an allowlist | `test/integration/session-policy.test.mjs` |
| `trace_replay` re-checks policy / leases per step | new `test/integration/trace-replay-policy.test.mjs` |
| Mask actually hides (computed style), `!important` page CSS | `test/unit/screenshot-redaction.test.mjs` (+ fixture) |
| Policy fail-open on a whole-invalid `allowedOrigins` | `test/unit/policy.test.mjs` |
| `cookies` tool vs `allowedOrigins` / `session_import` deny | `test/integration/policy.test.mjs` |
| `attrValue` (and raw, non-`Bearer` secrets) in workflow export | `test/unit/workflow.test.mjs` |
| `autoAllowDownloads:false` writes `ask` | `test/integration/popup-control.test.mjs` |
| `oc:*` messages with a `sender.tab` are rejected | `test/integration/popup-control.test.mjs` |

## 6. Proposed tasks (for `agents/tasks.json` — not edited here)

| ID | P | Title | Acceptance |
|---|---|---|---|
| T60 | P1 | `session_export` policy uses effective origins | B-1 repro denied; explicit-origins path still green |
| T61 | P1 | `trace_replay` enforces policy per step | B-2 repro: `denied` step is blocked, handler not called |
| T62 | P1 | Put `cookies` under policy (or deprecate it) | B-3 repro denied; `requireConfirm` on `cookies:set` |
| T63 | P2 | `attrValue`/scalar assert payloads never leave via workflow export | B-4 repro: card number absent, step `needsInput` |
| T64 | P2 | Policy fail-closed on unparseable allowlist + visible warning | B-5 repro denied; `lastError`/popup shows the reason |
| T65 | P2 | Verify mask hides (computed style, `!important`) | fixture test: hidden or `E_INTERNAL`, never `redacted:true` while visible |
| T66 | P2 | `screenshot:unredacted` action | `denied`/`requireConfirm` gate `redactSensitive:false` |
| T67 | P2 | `cdp_raw` sensitive-method mapping + `allowRawCdp` default | cookie/evaluate methods inherit their actions; docs updated; WebMCP `actionsFor("webmcp_call")` adds `webmcp_call:<tool>` + tab origin |
| T68 | P2 | `autoAllowDownloads:false` writes `ask` | B-9 repro |
| T69 | P3 | Doc/annotation pass: profile-scope wording, `session_export` sensitivity, lease restart caveat, clientId cooperation, popup sender check | docs match B-9/B-10/B-12/B-13/B-14 |

## 7. Bottom line for the next loop

Policy enforcement exists and is well tested on the `tool.call` path, but three
normal tools reach around it: `session_export` (B-1), `trace_replay` (B-2) and
`cookies` (B-3). Those three should land before any new capability (WebMCP,
forms, network replay) is added, because every new tool inherits the same
"policy lives in one place" assumption. The redaction work is structurally sound
(ordering, restore, fail-closed) but its *claim* is stronger than the code can
verify (B-6) and it is one boolean away from being off (B-7).
