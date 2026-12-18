---
name: focus-steal-audit
description: Audit, prevent, and verify against implicit browser/OS focus stealing in OpenCode Browser Control (`preventFocusSteal`). Use when adding or modifying Chrome Extension / CDP tools that touch `chrome.windows`, `chrome.tabs`, `Page.bringToFront`, or background tab interaction.
---

# Focus Steal Audit (`focus-steal-audit`)

## When to Use

- Auditing or modifying any code in `lib/**`, `background.js`, or `popup.js` that interacts with browser tabs, windows, or CDP `Page`/`Emulation` domains.
- Investigating user reports where Chrome jumps in front of the IDE/Terminal or switches the user's active tab during background automation.
- Running the static guard (`scripts/focus-guard.mjs`), unit suite (`test/unit/focus-guard.test.mjs`), or 9-step live evaluation (`test/live/focus-guard.mjs`).

## Three Focus Layers (Mental Model)

1. **OS Foreground Window (`chrome.windows.update({ focused: true })`, `Page.bringToFront`)**:
   - Calls Win32 `SetForegroundWindow` / macOS `activateIgnoringOtherApps`, pulling Chrome over the user's IDE or terminal.
   - **Rule**: Never call implicitly when `preventFocusSteal: true`. Only allowed on explicit caller opt-in (`activate_window`, `focusWindow: true`, `bringToFront: true`, or `preventFocusSteal: false`).
2. **Intra-Window Active Tab (`chrome.tabs.update(id, { active: true })`, `chrome.tabs.create({ active: true })`, `chrome.tabs.highlight`)**:
   - Switches the visible tab inside a Chrome window without raising the OS window. Still disrupts the user if they are viewing another tab in the same window.
   - **Rule**: `tabs_open` must default to `active: false` when `preventFocusSteal: true` unless `active: true && focusWindow: true`. Explicit tab tools (`tabs_activate`) may switch the tab in its window without focusing the OS window.
3. **Renderer / CDP Focus Emulation (`Emulation.setFocusEmulationEnabled({ enabled: true })` + `Page.setWebLifecycleState({ state: "active" })` + `Page.startScreencast`)**:
   - Enables `document.hasFocus() === true`, CSS `:focus`, keyboard/input dispatch, and compositor frame generation in background tabs with zero OS or tab disruption.
   - **Rule**: Default path for `press_key`, `type`, `screenshot`, and `wait_for` on background tabs.

## Static Guard (`scripts/focus-guard.mjs`)

`scripts/focus-guard.mjs` scans `lib/**/*.{js,mjs}`, `background.js`, and `popup.js` for 5 focus-sensitive patterns:

1. `windows.update(... { focused: true })`
2. `windows.create(... { focused: true })`
3. `Page.bringToFront`
4. `tabs.update(... { active: true })`
5. `tabs.highlight(...)`

### Opt-in Exemption Rule

Every call matching one of the 5 patterns is rejected unless its innermost enclosing function scope contains **both**:
1. A comment annotation: `// focus-optin: <reason>` or `/* focus-optin: <reason> */` (use block comments inside single-line functions such as `lib/tools.js`).
2. A policy check referencing `preventFocusSteal`, `focusAllowed`, or `tabOpenActiveAllowed`.

## Verification Workflow

1. **Self-test the static guard**:
   ```powershell
   node scripts/focus-guard.mjs --self-test
   ```
2. **Scan the repository (or staged files)**:
   ```powershell
   node scripts/focus-guard.mjs
   node scripts/focus-guard.mjs --staged
   ```
3. **Run unit tests**:
   ```powershell
   node --test test/unit/focus-guard.test.mjs
   ```
4. **Run the 9-step live evaluation** (requires MCP bridge + Chrome extension connected; outputs `bench/focus-eval.json`):
   ```powershell
   node test/live/focus-guard.mjs --json bench/focus-eval.json
   ```

## Hard Stops

- Never mark a live step `PASS` when the bridge or browser extension is unreachable — record `BLOCKED` with the missing dependency.
- Never count step 8 (`captcha-ensure-tab-awake`) as a live `PASS` — it is unit-tested in `test/unit/captcha-2captcha.test.mjs` and recorded as `N/A` in live runs.
- Never bypass `.githooks/pre-commit` with `--no-verify`.
