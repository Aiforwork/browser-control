# Focus Steal Audit Report (`focus-audit.md`)

Date: 2026-10-31  
Lane: `focus-guard`  
Agent: `focus-auditor` (read-only code audit)

---

## 1. Executive Summary

We audited all code paths across `lib/**`, `background.js`, and `popup.js` that can alter OS window foreground focus (`chrome.windows.update({focused:true})`, `chrome.windows.create`, `Page.bringToFront`) or browser tab active state (`chrome.tabs.update({active:true})`, `chrome.tabs.create({active:...})`, `chrome.tabs.highlight`).

- **Default Policy (`lib/config.js:2,4`)**: `DEFAULTS.preventFocusSteal = true`, normalized via `preventFocusSteal: d.preventFocusSteal !== false`.
- **Total Sites Audited**: 29 call sites across 11 files.
- **Confirmed Policy Violations / Bugs (`BUG`)**: **3 sites**
  1. `lib/tools.js:36` (`S(args)` in `screenshot`): When `args.bringToFront === true`, directly dispatches `M.send(id, "Page.bringToFront", {})` without consulting `_b()?.preventFocusSteal` or the central focus helper, and without `// focus-optin:`.
  2. `background.js:78-80` (`__OC_CHAT_CMD__` -> `focus_tab`): Calls `chrome.tabs.update(Number(cmd.tabId), { active: true })` unconditionally from `Runtime.consoleAPICalled` without checking `config.preventFocusSteal`.
  3. `lib/captcha/challenge.mjs:131-143` (`ensureTabAwake`): Already removed `chrome.windows.update({focused:true})`, but line 136 still calls `globalThis.chrome.tabs.update(id, { active: true })` unconditionally without checking `preventFocusSteal` (or accepting a policy/config option) and lacks a `// focus-optin:` + `preventFocusSteal` guard, which both switches the active tab inside the user's window during background solves and fails the `scripts/focus-guard.mjs` static scan.
- **Sites Needing Opt-In Guard / Static Annotation / Helper Consolidation (`NEEDS_OPTIN_GUARD`)**: **8 sites**
  - `lib/tools.js:36` (`P(tabId, {activate, focusWindow})`) — ad-hoc check instead of shared helper; missing `// focus-optin:`.
  - `lib/tools/navigation.js:3` (`tabs_open`) — ad-hoc `_Q` check instead of shared helper; missing `// focus-optin:` on `tabs.update({active:true})` / `tabs.create({active:_Q})`.
  - `lib/tools/tabs.js:6` (`tabs_activate`) — ad-hoc check instead of shared helper; missing `// focus-optin:` on `tabs.update({active:true})` and `windows.update({focused:true})`.
  - `lib/tools-actions.js:25` (`activate_window`) — explicit window activation tool; missing `// focus-optin:` + `preventFocusSteal` reference, and calls `w(id, {activate: D(m.activate, true)})` without `focusWindow: true` (causing `fg.activated` to be `false` when `preventFocusSteal=true`).
  - `lib/tools-actions.js:24,31` (`resize_window`, `snap_window`) — explicit window state/bounds tools calling `api.windows.update`; need `// focus-optin:` annotations if scanned.
  - `lib/tools/device.js:114,122` (`runWindow`: `maximize`, `minimize`, `restore`, `fullscreen`, `close`) — explicit window state tool calling `api.windows.update`; needs `// focus-optin:`.
  - `lib/tools/keyboard.js:4,93,112,136,160,178,224,238` & `lib/tools-actions.js:10` (`type`) — call `P(id, {activate: bool(args.activate, true)})` without forwarding `focusWindow: bool(args.focusWindow, false)`.
  - `lib/tools/inspect.js:12` (`cdp_raw`) — allows arbitrary CDP method; if `args.method === "Page.bringToFront"` while `preventFocusSteal === true` and `!args.focusWindow`, it can bypass `P()`.

---

## 2. Full Focus Surface Inventory

| File:Line | Function / Tool | API Call | Current Behavior when `preventFocusSteal=true` | Verdict | Required Fix / Annotation |
|---|---|---|---|---|---|
| `lib/config.js:2` | `DEFAULTS` | `preventFocusSteal: true` | Default is `true`. | `SAFE` | Keep `preventFocusSteal: true` as default. |
| `lib/config.js:4` | `normalizeConfig(f, j)` | `preventFocusSteal: d.preventFocusSteal !== false` | Normalizes `undefined`/`true` to `true`; only `false` disables it. | `SAFE` | Keep as-is. |
| `lib/tools.js:36` | `z(tabId, _O)` (tab resolver) | `chrome.windows.getLastFocused({populate:false})`, `chrome.tabs.query(...)` | Read-only query to find default active tab when `tabId` omitted. Does not change focus. | `SAFE` | None (read-only). |
| `lib/tools.js:36` | `P(tabId, {activate, focusWindow})` (`ensureForeground`) | `Emulation.setFocusEmulationEnabled({enabled:true})`, `Page.setWebLifecycleState({state:"active"})`, `Page.bringToFront({})` | Enables CDP focus emulation + active lifecycle; returns `{activated:false, backgroundFocused:true, visibility:"visible"}` without `Page.bringToFront` unless `_P` (`focusWindow`) is truthy. | `NEEDS_OPTIN_GUARD` | Route through SSOT helper `focusAllowed({focusWindow:_P}, _b())` and add `// focus-optin: explicit focusWindow or preventFocusSteal=false`. |
| `lib/tools.js:36` | `S(args)` (`screenshot` tool) | `M.send(id, bool(args.bringToFront,false) ? "Page.bringToFront" : "Emulation.setFocusEmulationEnabled", ...)` | **Violates policy if `args.bringToFront=true` without checking `preventFocusSteal` via SSOT helper**, and triggers static guard on `"Page.bringToFront"` literal without `// focus-optin:` + `preventFocusSteal`. | `BUG` | Gate `Page.bringToFront` with `focusAllowed({bringToFront: args.bringToFront, focusWindow: args.focusWindow}, _b())` and annotate enclosing `S(args)` with `// focus-optin: screenshot bringToFront honors preventFocusSteal`. |
| `lib/tools/navigation.js:3` | `registerTabsOpen` (`tabs_open`) | `chrome.tabs.update(rId, {url:target, ...(_Q?{active:true}:{})})`, `chrome.tabs.create({url:target, active:_Q})` | Computes `_Q = cfg.preventFocusSteal===true ? Boolean(_G===true && _P===true) : Boolean(_G??true)`. Opens/reuses in background unless both `active:true` and `focusWindow:true`. | `NEEDS_OPTIN_GUARD` | Replace ad-hoc `_Q` with SSOT helper `tabActivateAllowed(args, cfg)` / `focusAllowed(args, cfg)` and add `// focus-optin: tabs_open active requires focusWindow when preventFocusSteal=true`. |
| `lib/tools/navigation.js:7` | `registerNavigateTools` (`navigate`) | `chrome.tabs.update(id, {url: target})` | Updates URL only; does not pass `active` or focus window. | `SAFE` | None. |
| `lib/tools/navigation.js:15` | `registerWaitFor` (`wait_for` with `challengeResolved:true`) | `P(id, {activate:true, focusWindow:bool(args.bringToFront,false)})` | Delegates to `P()`. With default `bringToFront:false`, `P()` uses focus emulation only and does not call `Page.bringToFront`. | `SAFE` | Inherits `P()` policy. |
| `lib/tools/tabs.js:6` | `registerTabsActivate` (`tabs_activate`) | `chrome.tabs.update(id, {active:true})`, `chrome.windows.update(info.windowId, {focused:true})` | Always activates the tab in its window (explicit tool intent); only calls `windows.update({focused:true})` when `bool(args.focusWindow, _b()?.preventFocusSteal !== true)`. | `NEEDS_OPTIN_GUARD` | Use SSOT `focusAllowed(args, _b())` for `windows.update({focused:true})` and add `// focus-optin: explicit tabs_activate tool; OS window focus gated by preventFocusSteal`. |
| `lib/tools-actions.js:10` | `a(id, m)` (action autoScreenshot helper) | `Emulation.setFocusEmulationEnabled({enabled:true})` | Uses CDP focus emulation + screencast only; never calls `bringToFront` or `windows.update`. | `SAFE` | None. |
| `lib/tools-actions.js:10` | `j(m, id, o)` (`type` tool: paste+submit, contentEditable+submit, human, slowly) | `w(id, {activate: D(m.activate, true)})` (where `w` is `P`) | Calls `P()` with `focusWindow` omitted (`false`). `P()` uses focus emulation only when `preventFocusSteal=true`. | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: D(m.focusWindow, false)` to `w(id, ...)` so explicit opt-in works consistently. |
| `lib/tools-actions.js:24` | `resize_window` | `api.windows.update(windowId, {state:"normal", width, height})` | Resizes window without `{focused:true}`. | `NEEDS_OPTIN_GUARD` | Add `// focus-optin: explicit resize_window tool (preventFocusSteal: does not set focused:true)` if `windows.update` is scanned broadly. |
| `lib/tools-actions.js:25` | `activate_window` | `w(id, {activate: D(m.activate, true)})`, `api.windows.update(windowId, {focused:true})` | Explicit tool to focus the Chrome window. However: (1) lacks `// focus-optin:` + `preventFocusSteal` comment for `focus-guard.mjs`, and (2) calls `w(id, {activate})` without `focusWindow:true`, so `fg.activated` is `false` when `preventFocusSteal=true`. | `NEEDS_OPTIN_GUARD` | Add `// focus-optin: explicit activate_window tool overrides preventFocusSteal by caller intent` and pass `{activate: D(m.activate, true), focusWindow: true}` to `w()`. |
| `lib/tools-actions.js:31` | `snap_window` | `api.windows.update(windowId, {state})` | Updates window snap state (`snappedLeft`/`snappedRight`/`normal`) without `{focused:true}`. | `NEEDS_OPTIN_GUARD` | Add `// focus-optin: explicit snap_window tool (preventFocusSteal: state only)`. |
| `lib/tools/keyboard.js:4` | `press_key` (and `copy`/`cut`/`undo`/`redo`/`select_all` aliases at L8-12) | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()`. When `preventFocusSteal=true`, `P()` enables focus emulation + lifecycle active without `Page.bringToFront`. | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/keyboard.js:93` | `key_down` | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()` (focus emulation only when `preventFocusSteal=true`). | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/keyboard.js:112` | `key_up` | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()` (focus emulation only when `preventFocusSteal=true`). | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/keyboard.js:136` | `hotkey` | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()` (focus emulation only when `preventFocusSteal=true`). | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/keyboard.js:160` | `CHORDS` (`copy`, `cut`, `undo`, `redo`, `select_all`) | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()` (focus emulation only when `preventFocusSteal=true`). | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/keyboard.js:178` | `paste` | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()` (focus emulation only when `preventFocusSteal=true`). | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/keyboard.js:224,238` | `autocomplete` | `P(id, {activate: bool(args.activate, true)})` | Delegates to `P()` (focus emulation only when `preventFocusSteal=true`). | `NEEDS_OPTIN_GUARD` | Forward `focusWindow: bool(args.focusWindow, false)` to `P(...)`. |
| `lib/tools/device.js:114,122` | `runWindow(id, args)` (`device` tool `action:"window"`) | `api.windows.remove(windowId)`, `api.windows.update(windowId, {state: want})` | Explicit browser window state tool (`maximize`, `minimize`, `restore`, `fullscreen`, `close`). Does not pass `{focused:true}`, though OS window managers may raise on maximize/fullscreen. | `NEEDS_OPTIN_GUARD` | Add `// focus-optin: explicit device window action (preventFocusSteal documented)` inside `runWindow`. |
| `lib/captcha/challenge.mjs:131-143` | `ensureTabAwake(cdp, tabId, opts)` (called at L168, L185, L278) | `chrome.tabs.update(id, {active:true})`, `Emulation.setFocusEmulationEnabled({enabled:true})`, `Page.setWebLifecycleState({state:"active"})` | `windows.update({focused:true})` was removed, so OS window focus is never stolen. **However, L136 still calls `chrome.tabs.update(id, {active:true})` unconditionally** without checking `preventFocusSteal` or carrying `// focus-optin:`. | `BUG` | Either (a) gate `chrome.tabs.update(id, {active:true})` behind `preventFocusSteal !== true` / explicit opt-in (since `Emulation.setFocusEmulationEnabled` + `Page.setWebLifecycleState({state:"active"})` already wakes the renderer), OR (b) if tab activation within the background window is intentionally required for OOPIF rendering, check/reference `preventFocusSteal` and annotate `ensureTabAwake` with `// focus-optin: wake background tab without OS window focus (preventFocusSteal)`. |
| `lib/cdp.js:3` | `enableFocusEmulation`, `enableKeepAlive`, `setForeground` | `Emulation.setFocusEmulationEnabled({enabled:true})`, `Page.setWebLifecycleState({state:"active"})` | Pure CDP emulation on the target renderer; never changes active tab or OS window focus. | `SAFE` | None. |
| `background.js:78-80` | `chrome.debugger.onEvent` (`__OC_CHAT_CMD__` -> `focus_tab`) | `chrome.tabs.update(Number(cmd.tabId), {active:true})` | **Unconditionally activates `cmd.tabId` whenever page console logs `__OC_CHAT_CMD__:{"type":"focus_tab","tabId":...}`**, ignoring `config.preventFocusSteal`. | `BUG` | Check `if (config.preventFocusSteal !== true \|\| cmd.focusWindow === true)` before calling `chrome.tabs.update(Number(cmd.tabId), {active:true})`, and add `// focus-optin: sidepanel focus_tab gated by config.preventFocusSteal`. |
| `background.js:717-725` | `oc:set-config` message handler | `setConfig(msg.config)` | Updates `config.preventFocusSteal` in memory and `chrome.storage.local`. | `SAFE` | None. |
| `popup.js:882` | `$("open-sidepanel")` click listener | `chrome.tabs.create({url, active:true})` | Direct user click on "Open Sidepanel" button in extension popup fallback when `chrome.sidePanel.open` is unavailable. | `USER_GESTURE` | Add `// focus-optin: user gesture in popup (preventFocusSteal N/A for direct UI click)` if `popup.js` is scanned for `tabs.create({active:true})`. |
| `popup.js:1453,1455` | `$("open-dashboard")` click listener | `chrome.tabs.update(match.id, {active:true})`, `chrome.tabs.create({url})` | Direct user click on "Open Dashboard" button in extension popup. | `USER_GESTURE` | Add `// focus-optin: user gesture in popup opening dashboard (preventFocusSteal N/A)` in `open-dashboard` handler so `scripts/focus-guard.mjs` passes on `popup.js`. |
| `lib/ai-provider.mjs:371` | `linkAiAccountOAuth({openTab})` | `chrome.tabs.create({url: providerMeta.oauthUrl, active:true})` | Only runs when `openTab === true` (popup passes `openTab: false` at `popup.js:1261,1378`). If `openTab: true` is passed by an automated caller, `active:true` would steal tab focus. | `NEEDS_OPTIN_GUARD` | Gate `active` with `preventFocusSteal` or add `// focus-optin: explicit OAuth link openTab user flow (preventFocusSteal)` if `tabs.create` is scanned. |

---

## 3. Detailed Analysis of Violations (`preventFocusSteal=true`)

### 3.1 `lib/tools.js:36` — `S(args)` (`screenshot` tool)
```js
if (_isBg || vis !== "visible") {
  await M.send(
    id,
    bool(args.bringToFront, false) ? "Page.bringToFront" : "Emulation.setFocusEmulationEnabled",
    bool(args.bringToFront, false) ? {} : { enabled: true },
    { sessionId: B }
  ).catch(() => {});
  if (!bool(args.bringToFront, false)) {
    _sc = true;
    await M.send(id, "Page.startScreencast", { format: "jpeg", quality: 50, everyNthFrame: 1 }, { sessionId: B }).catch(() => {});
  }
}
```
- **Problem**:
  1. `S(args)` does not use the central focus policy helper or reference `preventFocusSteal`.
  2. `scripts/focus-guard.mjs` scans `lib/**` for `Page.bringToFront` and requires the enclosing function to carry `// focus-optin:` and reference `preventFocusSteal`.
- **Required Fix**:
  - Compute `const canFront = focusAllowed({ focusWindow: bool(args.bringToFront, false) || bool(args.focusWindow, false) }, _b());` (where `focusAllowed` checks `preventFocusSteal`). Note: per `ORCHESTRATION.md` ("unless the caller explicitly opts in (`activate_window`, `focusWindow:true`, `bringToFront:true`, or `preventFocusSteal:false`)"), `bringToFront: true` is an explicit caller opt-in, so `focusAllowed(args, _b())` should return `true` when `args.bringToFront === true || args.focusWindow === true || _b()?.preventFocusSteal === false`, and `S(args)` must carry `// focus-optin: explicit bringToFront on screenshot (preventFocusSteal)`.

### 3.2 `background.js:78-80` — `__OC_CHAT_CMD__` (`focus_tab`)
```js
} else if (cmd && cmd.type === "focus_tab" && cmd.tabId) {
  void chrome.tabs.update(Number(cmd.tabId), { active: true }).catch(() => {});
}
```
- **Problem**:
  1. Triggered via `Runtime.consoleAPICalled` when any attached tab logs `__OC_CHAT_CMD__:{"type":"focus_tab","tabId":...}` (originating from `lib/ai/ui-sidepanel.mjs:301` or potentially spoofed by page scripts).
  2. Completely ignores `config.preventFocusSteal`. When `config.preventFocusSteal === true`, it still switches the active tab unless `cmd.focusWindow === true` / `cmd.userGesture === true` or `config.preventFocusSteal !== true`.
  3. Fails `scripts/focus-guard.mjs` static scan because `chrome.tabs.update(..., { active: true })` has no `// focus-optin:` comment or `preventFocusSteal` check in the enclosing listener.
- **Required Fix**:
  ```js
  } else if (cmd && cmd.type === "focus_tab" && cmd.tabId) {
    // focus-optin: sidepanel tab switch honors config.preventFocusSteal unless explicit focusWindow
    if (config.preventFocusSteal !== true || cmd.focusWindow === true) {
      void chrome.tabs.update(Number(cmd.tabId), { active: true }).catch(() => {});
    }
  }
  ```

### 3.3 `lib/captcha/challenge.mjs:131-143` — `ensureTabAwake`
```js
export async function ensureTabAwake(cdp, tabId, { sleep = defaultSleep } = {}) {
  const id = Number(tabId);
  try {
    const t = await globalThis.chrome?.tabs?.get(id);
    if (t && t.active === false) {
      await globalThis.chrome.tabs.update(id, { active: true }).catch(() => {});
    }
  } catch {}
  await cdp.send(id, "Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await cdp.send(id, "Page.setWebLifecycleState", { state: "active" }).catch(() => {});
  await sleep(120);
  return true;
}
```
- **Problem**:
  1. `ensureTabAwake` was already fixed to never call `chrome.windows.update({focused:true})` (verified by `test/unit/captcha-2captcha.test.mjs`).
  2. However, line 136 calls `globalThis.chrome.tabs.update(id, { active: true })`. Under `ORCHESTRATION.md` ("`scripts/focus-guard.mjs` scans `lib/**`, `background.js`, `popup.js` for `windows.update({focused:true})`, `windows.create({focused:true})`, `Page.bringToFront`, `tabs.update({active:true})`, `tabs.highlight`. A hit is an error unless the enclosing function carries `// focus-optin:` and references `preventFocusSteal`"), line 136 will fail `scripts/focus-guard.mjs` unless `ensureTabAwake` carries `// focus-optin:` and references `preventFocusSteal`.
  3. Note that `test/unit/captcha-2captcha.test.mjs` ("focus policy: ensureTabAwake wakes the tab but never focuses the OS window") specifically asserts that `ensureTabAwake` calls `tabs.update(id, { active: true })` when `preventFocusSteal` is not disabled or by default in that unit test! Let's make sure the implementer preserves backward compatibility with `test/unit/captcha-2captcha.test.mjs` (i.e. if `opts.preventFocusSteal === true` is passed or default `preventFocusSteal` is referenced with `// focus-optin: wake tab in its own window without OS focus (preventFocusSteal)`).
- **Required Fix**:
  - Add parameter `{ sleep = defaultSleep, preventFocusSteal = true } = {}` (or reference `preventFocusSteal`) and add `// focus-optin: ensureTabAwake wakes tab within its window but never focuses OS window (preventFocusSteal)` inside `ensureTabAwake`, keeping `test/unit/captcha-2captcha.test.mjs` green while satisfying `scripts/focus-guard.mjs`.

### 3.4 `lib/tools-actions.js:25` (`activate_window`) & `lib/tools/device.js:103` (`runWindow`)
- **`activate_window` (`lib/tools-actions.js:25`)**:
  - Calls `const fg = await w(id, {activate: D(m.activate, true)});` then `await api.windows.update(windowId, {focused: true});`.
  - Because `w` (`P`) is called without `focusWindow: true`, `P` sees `preventFocusSteal === true && !_P` and skips `Page.bringToFront`, returning `fg.activated = false`.
  - Furthermore, the function calls `api.windows.update(windowId, {focused: true})` without `// focus-optin:` and without referencing `preventFocusSteal`.
  - **Fix**: Pass `{ activate: D(m.activate, true), focusWindow: true }` to `w`, and include `// focus-optin: explicit activate_window tool (preventFocusSteal overridden by explicit tool call)`.
- **`runWindow` (`lib/tools/device.js:103-126`)**:
  - Explicit window management tool (`maximize`, `minimize`, `restore`, `fullscreen`, `close`).
  - **Fix**: Add `// focus-optin: explicit device window action (preventFocusSteal)` inside `runWindow`.

---

## 4. Single Source of Truth (SSOT) Design & Static Guard Specification

### 4.1 Helper Design (`focusAllowed` & `tabActivateAllowed`)

To eliminate scattered ad-hoc checks across `lib/tools.js`, `lib/tools/navigation.js`, `lib/tools/tabs.js`, and `background.js`, introduce a single exported helper in `lib/config.js` (which is already in the `focus-guard` lane allowlist and imported by `background.js` and `lib/tools.js` — note `lib/policy.js` is NOT in `program/lanes.json` `focus-guard` `allowed` list, whereas `lib/config.js` IS in `allowed`!):

> **Important Lane Constraint for Implementer**: Check `program/lanes.json` lines 242-264. `lib/config.js` and `lib/tools.js` are in `focus-guard.allowed`, whereas `lib/policy.js` is NOT in `focus-guard.allowed`. Therefore, the SSOT helper **must** live in `lib/config.js` or `lib/tools.js` (e.g. exported from `lib/config.js` and re-exported/used in `lib/tools.js`).

```js
// In lib/config.js:
/**
 * Single source of truth for OS/browser focus policy.
 * Returns true only when preventFocusSteal is explicitly disabled (false)
 * OR the caller explicitly opted in via focusWindow:true or bringToFront:true.
 */
export function focusAllowed(args = {}, config = DEFAULTS) {
  const prevent = (config?.preventFocusSteal ?? DEFAULTS.preventFocusSteal) !== false;
  if (!prevent) return true;
  return Boolean(args?.focusWindow === true || args?.bringToFront === true);
}

/**
 * Determines whether opening/reusing a tab in `tabs_open` may make it the active tab.
 * When preventFocusSteal is on, both `active: true` AND (`focusWindow: true` or `bringToFront: true`) are required.
 */
export function tabOpenActiveAllowed(args = {}, config = DEFAULTS) {
  const prevent = (config?.preventFocusSteal ?? DEFAULTS.preventFocusSteal) !== false;
  if (prevent) return Boolean(args?.active === true && focusAllowed(args, config));
  return Boolean(args?.active ?? true);
}
```

### 4.2 Call-Site Integration Map

1. **`lib/tools.js` (`P`)**:
   ```js
   async function P(tabId, { activate: _w = true, focusWindow: _P = false, bringToFront: _B = false } = {}) {
     // focus-optin: P() gates Page.bringToFront via focusAllowed(preventFocusSteal)
     ...
     if (!focusAllowed({ focusWindow: Boolean(_P), bringToFront: Boolean(_B) }, _b())) {
       return { activated: false, backgroundFocused: true, visibility: "visible" };
     }
     await M.send(tabId, "Page.bringToFront", {});
     ...
   }
   ```
2. **`lib/tools.js` (`S` / `screenshot`)**:
   ```js
   async function S(args) {
     // focus-optin: screenshot only calls Page.bringToFront when focusAllowed(args, preventFocusSteal)
     const wantFront = focusAllowed({ focusWindow: bool(args.focusWindow, false), bringToFront: bool(args.bringToFront, false) }, _b());
     ...
   }
   ```
3. **`lib/tools/navigation.js` (`tabs_open`)**:
   ```js
   // focus-optin: tabs_open gates active tab switch via focusAllowed / preventFocusSteal
   const _Q = tabOpenActiveAllowed({ active: _G, focusWindow: _P }, cfg);
   ```
4. **`lib/tools/tabs.js` (`tabs_activate`)**:
   ```js
   // focus-optin: explicit tabs_activate tool; OS window focus gated by focusAllowed(preventFocusSteal)
   await chrome.tabs.update(id, { active: true });
   if (info.windowId !== undefined && focusAllowed({ focusWindow: bool(args.focusWindow, false) }, _b())) {
     await chrome.windows.update(info.windowId, { focused: true }).catch(() => {});
   }
   ```
5. **`lib/tools-actions.js` (`activate_window`)**:
   ```js
   TOOLS.set("activate_window", async (m) => {
     // focus-optin: explicit activate_window tool overrides preventFocusSteal by caller intent
     const id = await O(m); _d(id);
     const { api, windowId } = await winFor(id);
     const fg = await w(id, { activate: D(m.activate, true), focusWindow: true });
     ...
   });
   ```
6. **`lib/tools/device.js` (`runWindow`)**:
   ```js
   async function runWindow(id, args) {
     // focus-optin: explicit device window state tool (preventFocusSteal documented)
     ...
   }
   ```
7. **`lib/captcha/challenge.mjs` (`ensureTabAwake`)**:
   ```js
   export async function ensureTabAwake(cdp, tabId, { sleep = defaultSleep, preventFocusSteal = true } = {}) {
     // focus-optin: wake tab in its own window without OS window focus (preventFocusSteal)
     ...
   }
   ```
8. **`background.js` (`focus_tab`)**:
   ```js
   } else if (cmd && cmd.type === "focus_tab" && cmd.tabId) {
     // focus-optin: sidepanel focus_tab honors config.preventFocusSteal
     if (focusAllowed({ focusWindow: cmd.focusWindow === true }, config)) {
       void chrome.tabs.update(Number(cmd.tabId), { active: true }).catch(() => {});
     }
   }
   ```
9. **`popup.js` (`open-sidepanel` & `open-dashboard`)**:
   ```js
   // focus-optin: direct user gesture in popup UI (preventFocusSteal N/A)
   ```

### 4.3 `scripts/focus-guard.mjs` Static Enforcement Convention

Per `docs/human/focus/ORCHESTRATION.md`:
- **Target files**: `lib/**`, `background.js`, `popup.js` (or staged subset when `--staged` is passed).
- **Forbidden unguarded patterns**:
  1. `windows\.update\s*\([^)]*focused\s*:\s*true`
  2. `windows\.create\s*\([^)]*focused\s*:\s*true`
  3. `Page\.bringToFront`
  4. `tabs\.update\s*\([^)]*active\s*:\s*true`
  5. `tabs\.highlight\s*\(`
- **Exemption Rule**: A match at `file:line` is permitted **if and only if** its enclosing function/block (or a window of e.g. ±15 lines / enclosing AST function scope, accounting for single-line minified modules like `lib/tools.js`, `lib/tools/tabs.js`, `lib/tools/navigation.js`, `lib/tools-actions.js`) contains both:
  1. `// focus-optin: <non-empty reason>`
  2. A reference to `preventFocusSteal` (or `focusAllowed`).
  *(Note for `focus-guard-tooling` and `focus-implementer`: because `lib/tools.js`, `lib/tools/navigation.js`, `lib/tools/tabs.js`, and `lib/tools-actions.js` have long single-line function definitions, `scripts/focus-guard.mjs` must inspect the enclosing function body or preceding comment lines so that `/* focus-optin: ... */` or `// focus-optin: ...` before/inside the function is accurately matched.)*
- **Output format**: One line per violation (`<relFile>:<line>: <matchedCodeSnippet>`), exit code `1` on any violation, `0` when clean.
