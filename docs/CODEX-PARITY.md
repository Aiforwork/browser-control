# OpenAI Codex `@Chrome` (`control-chrome`) Parity Matrix (T72)

This document maps the OpenAI Codex `@Chrome` (`control-chrome`) runtime APIs (`tabs`, `NavigationAPI`, `AXAPI`, `MouseAPI`, `KeyboardAPI`, `TabClipboardAPI`, `pageAssets`, `botDetection`, `elementInfo`, and page helpers) to `opencode-chrome-extension` tools and parameters.

---

## 1. 1-to-1 API & Tool Comparison Matrix

| Codex `@Chrome` Namespace / Method | Codex Behavior | `opencode-chrome-extension` Tool & Parameters | Parity & Advantages |
|---|---|---|---|
| `tabs.listAll()` | Lists open browser tabs (`id`, `url`, `title`, `active`, `windowId`) | `tabs_list` (`chrome_tab` `action: "list"`) | **Full Parity+** — also includes group, audible, pinned, and active lease state |
| `tabs.create({ url })` | Creates a new tab (defaults to `about:blank` or URL) | `tabs_create` (`chrome_tab` `action: "new"`, `url`) | **Full Parity+** — URL scheme security guard (`sanitizeUrl`) |
| `tabs.claimTab({ tabId, expectedUrl, expectedTitle })` | Claims an existing user tab with URL/title snapshot guard | `tabs_lease` (`action: "claim"` / `"lease"`, `tabId`, `expectedUrl`, `expectedTitle`) | **Full Parity+** — fail-closed `E_BAD_ARGS` on URL/title drift + multi-client TTL lease |
| `tabs.markDeliverable(tabId)` / `tabs.markHandoff(tabId)` | Marks a tab to stay open after turn completion | `tabs_lease` (`action: "mark"`, `tabId`, `mark: "deliverable" \| "handoff" \| "ephemeral"`) | **Full Parity+** — persisted across MV3 SW suspension in `chrome.storage.session` |
| Turn-end tab cleanup | Closes unmarked/ephemeral agent tabs while preserving deliverables/handoffs/user tabs | `tabs_lease` (`action: "cleanup"`) | **Full Parity** — returns `{ closed, kept, released }` |
| `tab.nav.goto(url, opts)` | Navigates tab and waits for load/network settle | `navigate` (`url`, `waitUntil`, `timeoutMs`) | **Full Parity+** — page epoch tracking + dialog detection |
| `tab.nav.back()` / `forward()` / `reload()` | History traversal and reload | `navigate_back`, `navigate_forward`, `navigate_reload` | **Full Parity** |
| `tab.ax.snapshot()` / `find()` | Accessibility tree snapshot & semantic node search | `snapshot` (`interactiveOnly`, `diff`, `frames`), `find` (`role`, `text`, `label`) | **Full Parity+** — cross-iframe refs, generation-guarded `e<backendNodeId>`, self-heal hints |
| `tab.ax.click(target)` / `focus(target)` | Semantic click / focus via AX node | `click` (`ref`, `selector`, `waitActionable`, `selfHeal`) | **Full Parity+** — hit-test + automatic DOM click fallback when occluded/backgrounded |
| `tab.ax.setValue(target, value)` | Sets input/textarea/select/contenteditable value | `set_value` (`ref`, `selector`, `value`, `kind`) & `fill_form` | **Full Parity+** — React/Vue native prototype setter + temporal (`date`/`time`/`week`) validation |
| `tab.ax.selectText(target, { text, prefix, suffix, selectionType })` | Selects or positions cursor (`select`, `before`, `after`) around substring | `type` / `set_value` (`selectText: { text, prefix, suffix, selectionType }`) | **Full Parity** — works on `<input>`, `<textarea>`, and `contenteditable` DOM ranges |
| `tab.mouse.click(x, y, { button, clickCount, holdMs / duration })` | Coordinate or target click with optional press-and-hold duration | `click` (`x`, `y`, `ref`, `button`, `click_count`, `holdMs` / `duration`) | **Full Parity** — clamps `holdMs` to `0..10000ms` and reports `data.heldMs` |
| `tab.mouse.move(x, y)` / `wheel(dx, dy)` / `drag(...)` | Pointer movement, wheel scroll, drag-and-drop | `hover`, `scroll`, `drag` / `click` (`dragTo` / `dropSelector`) | **Full Parity** |
| `tab.keyboard.press(key, { holdMs / duration })` | Key press with modifiers and optional hold duration | `press_key` (`key`, `holdMs` / `duration`) | **Full Parity** — supports chords (`Control+Shift+K`) + `holdMs` (`0..10000ms`) |
| `tab.keyboard.type(text, { delayMs })` | Character-by-character or instant text entry | `type` (`text`, `slowly`, `delayMs`, `submit`, `clear`) | **Full Parity** |
| `tab.clipboard.paste(text)` | Dispatches `ClipboardEvent('paste')` with `DataTransfer` fallback | `type` (`paste: true`, `text`, `clear`) | **Full Parity** — synthetic `ClipboardEvent` + `execCommand`/range fallback |
| `tab.elementInfo(x, y)` / `elementInfo(target)` | Returns `{ tagName, id, role, name, testId, selector, box, attributes }` | `assert` (`kind: "element_info"`, `x`, `y`, `ref`, `selector`) & `read_text` (`elementInfo: true` / `attribute: "*"` / `x, y`) | **Full Parity** — works by `(x, y)` point, `ref`, or CSS `selector` |
| `tab.pageAssets.list()` | Inventories rendered images, stylesheets, scripts, fonts, videos, and inline SVGs | `audit` (`mode: "assets"`, `maxAssets`) | **Full Parity** — combines DOM, `getComputedStyle` backgrounds, `performance` resources, and `<svg>` |
| `tab.botDetection()` | Classifies Cloudflare/reCAPTCHA/hCaptcha/DataDome/PerimeterX/403 blocks | `audit` (`mode: "bot_detection"`) | **Full Parity** — returns `{ blocked, reason, provider, evidence }` |
| `tab.screenshot(opts)` | Viewport, element, or full-page screenshot | `screenshot` (`ref`, `fullPage`, `clip`, `redactSensitive`) | **Full Parity+** — automatic fail-closed sensitive field redaction (`password`, CC, `[data-sensitive]`) |
| `tab.fetchJson` / `fetchText` / `eval` | In-page evaluation & network inspection | `evaluate`, `network`, `network_MOCK` / `intercept` | **Full Parity+** — includes full CDP network interception, HAR export, and WebMCP discovery |

---

## 2. Usage Examples for New Parity Capabilities (T72)

### 2.1 Claiming a Tab with Snapshot Guard & Deliverable/Handoff Lifecycle
```json
// 1. Claim an existing tab only if URL/title still match what the agent observed:
{
  "tool": "tabs_lease",
  "args": {
    "action": "claim",
    "tabId": 42,
    "expectedUrl": "https://github.com/org/repo/pull/12",
    "expectedTitle": "Pull Request #12",
    "mark": "deliverable"
  }
}

// 2. Mark an agent-created scratch tab as ephemeral:
{
  "tool": "tabs_lease",
  "args": { "action": "mark", "tabId": 99, "mark": "ephemeral" }
}

// 3. End-of-turn cleanup (closes ephemeral tab 99, keeps deliverable tab 42 open):
{
  "tool": "tabs_lease",
  "args": { "action": "cleanup" }
}
```

### 2.2 Held Click & Held Key (`holdMs`)
```json
// Hold left mouse button for 1200ms on a press-and-hold button:
{ "tool": "click", "args": { "ref": "e104", "holdMs": 1200 } }

// Hold Space key for 500ms:
{ "tool": "press_key", "args": { "key": "Space", "holdMs": 500 } }
```

### 2.3 Substring Selection (`selectText`) in Inputs & ContentEditable
```json
// Select "world" after "Hello " and replace it with "OpenCode":
{
  "tool": "type",
  "args": {
    "ref": "e201",
    "selectText": { "text": "world", "prefix": "Hello ", "selectionType": "select" },
    "text": "OpenCode"
  }
}
```

### 2.4 Page Assets Inventory & Bot Detection (`audit`)
```json
// Inventory page assets and inline SVGs:
{ "tool": "audit", "args": { "mode": "assets", "maxAssets": 100 } }

// Check if page is blocked by a bot challenge or CAPTCHA:
{ "tool": "audit", "args": { "mode": "bot_detection" } }
```

### 2.5 Point & Target `elementInfo`
```json
// Inspect element at viewport coordinates (240, 180):
{ "tool": "assert", "args": { "kind": "element_info", "x": 240, "y": 180 } }

// Or via read_text:
{ "tool": "read_text", "args": { "selector": "button.primary", "elementInfo": true } }
```
