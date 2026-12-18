# MCP human action surface

Schema source of truth: `mcp/src/index.js` (`chrome_act`). Runtime names:
`lib/protocol.js` (`TOOL_NAMES`). Risk source of truth:
`lib/capabilities.js`, exposed by `chrome_capabilities` as
`tools[].risk/readOnly/destructive/idempotent/openWorld/requiresConfirm`.

Every row maps 1:1 to a `TOOLS.set(<name>)` runtime tool, except the rows under
“Pending runtime” which are declared in the contract before the implementation
lands. `chrome_act` accepts no alias and rejects any action outside `ACT_ACTIONS`.

## Actions added by the human lanes

| action | params | risk | example |
|---|---|---|---|
| `mouse_move` | `ref`\|`selector`\|`x,y` \| `dx,dy`; `human`, `steps`, `durationMs`, `windMouse`, `jitter` | write, idempotent | `{"action":"mouse_move","dx":-120,"dy":40}` |
| `drag` | `from:{ref\|selector\|x,y}` → `to:{...}`; `button`, `holdMs`, `steps`, `human` | write | `{"action":"drag","from":{"ref":"e12"},"to":{"ref":"e34"}}` |
| `select_text` | `ref`\|`selector`; `anchor`/`focus` or `startRef`/`endRef`; `human` | write, idempotent | `{"action":"select_text","ref":"e7","startRef":"e7","endRef":"e9"}` |
| `mouse_out` | `ref`\|`selector`\|`x,y`; `leaveTo:{x,y}`, `blur` | write, idempotent | `{"action":"mouse_out","ref":"e12","blur":true}` |
| `page_scroll` | `direction:up\|down`, `count`; `human`, `pauseMs` | write | `{"action":"page_scroll","direction":"down","count":2}` |
| `scroll_into_view` | `ref`\|`selector`; `align:start\|center\|end\|nearest`, `force` | write, idempotent | `{"action":"scroll_into_view","ref":"e42","align":"center"}` |
| `key_down` | `key`, `modifiers`, `holdMs` (tie `key_up`) | write | `{"action":"key_down","key":"Shift"}` |
| `key_up` | `key` (optional = last held), `modifiers` | write, idempotent | `{"action":"key_up","key":"Shift"}` |
| `hotkey` | `keys:["Control","A"]` or `"Ctrl+A"`; `holdMs`, `repeat` | write, openWorld | `{"action":"hotkey","keys":["Control","Shift","T"]}` |
| `copy` | `holdMs`; focus the target first | write, idempotent, openWorld | `{"action":"copy"}` |
| `cut` | `holdMs`; focus the target first | destructive, openWorld, **confirm** | `{"action":"cut"}` |
| `paste` | `text` (optional clipboard seed), `holdMs` | write, openWorld | `{"action":"paste","text":"hello"}` |
| `undo` | `holdMs` | write | `{"action":"undo"}` |
| `redo` | `holdMs` | write | `{"action":"redo"}` |
| `select_all` | `holdMs` | write, idempotent | `{"action":"select_all"}` |
| `autocomplete` | `strategy:arrowdown\|arrowup\|tab\|enter\|escape`, `keyDelayMs` | write | `{"action":"autocomplete","strategy":"arrowdown"}` |
| `focus` | `ref`\|`selector` | write, idempotent | `{"action":"focus","ref":"e5"}` |
| `blur` | `ref`\|`selector` | write, idempotent | `{"action":"blur","ref":"e5"}` |
| `validate` | `ref`\|`selector`; `valid:true\|false` to assert | read, idempotent | `{"action":"validate","ref":"e5","valid":false}` |
| `toggle` | `ref`\|`selector`; `checked` (default true) | write, idempotent | `{"action":"toggle","ref":"e8","checked":false}` |
| `radio` | `ref`\|`selector`; `value` or `label` | write, idempotent | `{"action":"radio","ref":"e9","value":"express"}` |
| `date` | `ref`\|`selector`; `value` ISO or `dd/mm/yyyy` (alias `date`) | write, idempotent | `{"action":"date","ref":"e10","value":"2026-10-30"}` |
| `slider` | `ref`\|`selector`; `value` number; `human`, `steps` | write, idempotent | `{"action":"slider","ref":"e11","value":70}` |
| `submit` | `ref`\|`selector` inside the form | destructive, openWorld, **confirm** | `{"action":"submit","ref":"e20"}` |
| `reset` | `ref`\|`selector` inside the form | destructive, idempotent, **confirm** | `{"action":"reset","ref":"e20"}` |
| `touch` | `gesture:tap\|double_tap\|long_press\|swipe\|pinch\|rotate\|drag\|fling`; `x,y`, `toX,toY`, `angle`, `scale`, `steps`, `holdMs` | write, idempotent, openWorld | `{"action":"touch","gesture":"swipe","x":200,"y":600,"toY":200}` |
| `drag_and_drop` | `from:{ref\|selector\|x,y}` → `to:{...}`; `button`, `holdMs`, `steps`, `human` | write | `{"action":"drag_and_drop","from":{"ref":"e12"},"to":{"ref":"e34"}}` |
| `media` | `mediaAction:play\|pause\|seek\|volume\|fullscreen\|zoom`; `ref`\|`selector`; `value` (seek seconds, volume `0..1`, fullscreen `true\|false`); `human` | write, idempotent, openWorld | `{"action":"media","mediaAction":"seek","ref":"e4","value":2}` |
| `resize_window` | `width`, `height` (px) | write, idempotent | `{"action":"resize_window","width":900,"height":660}` |
| `activate_window` | `tabId`\|`browser`; `human` | write, idempotent, openWorld | `{"action":"activate_window"}` |
| `clear` | `ref`\|`selector` (input, textarea, contenteditable) | destructive, idempotent, **confirm** | `{"action":"clear","ref":"e7"}` |
| `stop_loading` | `tabId`\|`browser` | write, idempotent | `{"action":"stop_loading"}` |
| `ime` | `text` (commit string), `language` (metadata hint); `ref`\|`selector` | write | `{"action":"ime","ref":"e7","text":"xin chào","language":"vi"}` |
| `place_caret` | `ref`\|`selector`; `offset` (0..length) | write, idempotent | `{"action":"place_caret","ref":"e7","offset":5}` |
| `marquee` | `from:{x,y\|ref\|selector}` → `to:{...}`; `steps` | write | `{"action":"marquee","from":{"x":120,"y":200},"to":{"x":520,"y":420}}` |
| `select_range` | `ref`\|`selector`; `start`, `end` (0-based, `end != start`) | write, idempotent | `{"action":"select_range","ref":"e7","start":0,"end":5}` |
| `tab_order` | `count` (1..50), `direction:forward`; `trap`, `container` (focus selector) | write | `{"action":"tab_order","count":5,"container":"#form"}` |
| `drag_handle` | `ref`\|`selector`; `deltaX`/`deltaY`, `minDelta`, `handle:{ref\|selector\|x,y}`, `steps`, `durationMs`, `approachMs` | write | `{"action":"drag_handle","selector":".splitter","deltaX":80}` |
| `exit_intent` | `x`, `startY`, `overshoot`, `timeoutMs` | write | `{"action":"exit_intent","overshoot":8}` |
| `autofill_pick` | `ref`\|`selector`; `option` (visible label), `settleMs`, `verifyMs` | write, idempotent | `{"action":"autofill_pick","ref":"e12","option":"Ada Lovelace"}` |
| `snap_window` | `state:left\|right\|normal\|snappedLeft\|snappedRight` | write, idempotent, openWorld | `{"action":"snap_window","state":"left"}` |
| `alt_tab` | — (OS window switcher is not reachable from CDP) | write, openWorld, **E_UNSUPPORTED** | `{"action":"alt_tab"}` |
| `orientation` | `alpha`, `beta`, `gamma`, `absolute`, `tolerance`, `timeoutMs` | write, idempotent | `{"action":"orientation","alpha":0,"beta":30,"gamma":5}` |
| `tilt` | `alpha`, `beta`, `gamma`, `tolerance`, `timeoutMs` | write, idempotent | `{"action":"tilt","beta":28,"gamma":6}` |
| `shake` | `count` (2..10), `amplitude`, `timeoutMs` | write | `{"action":"shake","count":6,"amplitude":14}` |
| `permission` | `name:camera\|microphone`, `permissionAction:status\|allow\|block\|reset`, `origin` | write, idempotent, **sensitive** | `{"action":"permission","name":"camera","permissionAction":"status"}` |
| `voice` | — (needs real OS microphone) | write, openWorld, **E_UNSUPPORTED** | `{"action":"voice"}` |
| `biometric` | — (needs OS platform authenticator) | write, openWorld, **E_UNSUPPORTED** | `{"action":"biometric"}` |
| `device` | grouped device surface, six sub-actions: `capabilities` (read), `window` (`windowAction:maximize\|minimize\|restore\|close\|fullscreen`, `confirm`), `gesture` (`gesture:edge_swipe_left\|edge_swipe_right\|home_swipe\|notification_shade\|app_switcher`), `pen` (`penAction:hover\|down\|move\|up\|tap\|stroke`, `x`,`y`,`toX`,`toY`,`steps`,`pressure`,`tiltX`,`tiltY`,`twist`,`buttons`), `battery` (`level`,`charging`,`chargingTime`,`dischargingTime`), `system` (`systemAction`/`name`: OS capability). The sub-action is inferred from the fields present (`systemAction` > `windowAction` > `penAction` > `gesture` > `level`/`charging` > `capabilities`); `action` stays the `chrome_act` name. | write; `capabilities` read; `window close` destructive + **confirm**; `gesture`/`pen` page write; `battery` emulated; `system` **E_UNSUPPORTED** | `{"action":"device","windowAction":"maximize"}`, `{"action":"device","gesture":"edge_swipe_left"}`, `{"action":"device","level":0.2,"charging":false}` |
| `stroke_path` | `points` / `bezier` / `strokes[]`; `pace:ai_turbo\|balanced\|livestream`; `style:lineart\|sketch\|hatching\|calligraphy\|fill_sweep\|glazing\|raw`; `pointerMode:pen\|mouse\|auto`; `pressure`/`minPressure`/`maxPressure`, `taperIn`/`taperOut`, `roughness`, `cornerAngleDeg`, `cornerBraking`, `hoverTransit`, `normalized`, `canvasRect`, `clampToBounds`, `autoCanvas` | write | `{"action":"stroke_path","style":"lineart","pace":"ai_turbo","normalized":true,"autoCanvas":true,"points":[[0.2,0.2],[0.5,0.4],[0.8,0.2]]}` |
| `canvas_inspect` *(via `chrome_page`)* | `selector`, `allFrames`, `minSize`, `includeShadow`, `probeInk`, `undoProbe`, `probePoint` | read | `{"action":"canvas_inspect","allFrames":true}` |

## Runtime landed (no pending list)

All six late actions — `drag_and_drop`, `media`, `resize_window`,
`activate_window`, `clear` and `stop_loading` — are registered by the runtime
(`lib/tools/pointer.js`, `lib/tools/forms.js`, `lib/tools-actions.js`). Wave 3
adds `ime/place_caret/marquee/select_range/tab_order`, and the K/A set adds
`drag_handle/exit_intent/autofill_pick/snap_window/alt_tab/orientation/tilt/
shake/permission/voice/biometric` for 95. Wave 4 adds the grouped `device`
tool (`capabilities/window/gesture/pen/battery/system`) for 96 total, one MCP
name instead of six. Three of them are declared surface that always refuse:
`alt_tab` (OS window switcher), `voice` (real OS
microphone) and `biometric` (OS platform authenticator) return
`E_UNSUPPORTED` with a reason and never synthesize input. `device` action
`system` is the fourth: OS back/home/recents, notification shade, soft
keyboard, NFC/BLE, cross-device and peripheral hardware are not exposed by
CDP, so it returns `E_UNSUPPORTED` with `details.capability`, `missing` and
`scope:"os"` instead of mapping to a page gesture. `permission` reads or
writes the camera/microphone content setting through governance
(`humanPermissionsAllowed`) and is marked `sensitive`. The `PENDING_RUNTIME`
list in `lib/protocol.js` was deleted with the first six, so:

- `chrome_act` forwards to a tool that exists; a name in `protocol.js` that has
  no `TOOLS.set` registration is a contract bug, not a planned gap;
- `test/unit/mcp-human-tools.test.mjs` M1.2 asserts 96/96 in both directions
  (registry ⊇ protocol and protocol ⊇ registry) and fails if
  `PENDING_RUNTIME` is reintroduced, so an action can never again be declared
  ahead of its runtime;
- the gate `contract` check and
  `test/integration/popup-control.test.mjs` (`toolCount === TOOLS.size`) read
  `96 tools, 96 mapped actions`.

There is no "delete it from the list when it lands" step any more: land the
handler and the `TOOL_NAMES` entry in the same commit.


## Rules

- `requiresConfirm` is derived from `destructive`; only `cut`, `submit`, `reset`
  and `clear` require confirmation. `paste`/`undo`/`redo` intentionally do not,
  so normal editing does not turn into a confirm loop.
- `openWorld` marks actions that leave the document: system clipboard
  (`copy`/`cut`/`paste`), browser shortcuts (`hotkey`), form submission
  (`submit`), touch emulation (`touch`), media playback that pulls remote data
  (`media`) and raising a separate window (`activate_window`).
- `media` cannot use `action` for its sub-command because `chrome_act` already
  owns that field: send `mediaAction`. A missing `mediaAction` throws instead of
  guessing a default, and `value` accepts number/boolean for `seek`, `volume`
  and `fullscreen`.
- `clear` is destructive because typed content can be lost irreversibly; it asks
  for confirmation like `cut`. Prefer `set_value` with the intended text when the
  goal is replacing a value rather than emptying a field.
- `paste` pastes into the focused element; pass `ref`/`selector` to `focus`
  first. The runtime rejects a `paste` call that carries a ref.
- `tab_order` walks Tab forward only. `direction:"backward"` is rejected at the
  MCP layer (the runtime has no Shift+Tab walk), and `trap:true` requires
  `container`; both MCP-only fields are stripped before dispatch.
- `ime.language` is metadata: the runtime commits `text` through composition +
  `insertText` and does not branch on the language.
- `permission` cannot use `action` for its sub-command: send
  `permissionAction`. It is `sensitive` because it changes a security setting;
  `allow` still requires the extension governance flag and returns
  `E_PERMISSION_DENIED` otherwise.
- `snap_window` reports the state Chrome actually applied; an OS window manager
  that refuses the snap yields `E_UNSUPPORTED`/`E_ASSERTION_FAILED`, not a pass.
- `alt_tab`, `voice` and `biometric` are declared so callers get a typed
  `E_UNSUPPORTED` with a reason instead of "unknown tool". They never fake
  keystrokes, audio or biometrics.
- `device` is one grouped tool, not six actions: `capabilities` is the only
  read-only sub-action, `window close` is destructive and needs `confirm:true`,
  `gesture`/`pen` are page-scope writes that must be observed by page
  listeners, `battery` is CDP emulation with a page read-back and
  `emulated:true` (never a real battery claim), and `system` is OS-level and
  always `E_UNSUPPORTED` (`scope:"os"`, `via:"none"`) — it never silently
  degrades to a page gesture. `window` uses `chrome.windows`, so
  maximize/minimize/restore/fullscreen read the state Chrome applied; an OS
  window manager that refuses yields `E_UNSUPPORTED`/`E_ASSERTION_FAILED`.
- `validate` is the only read-only human action: it reports
  `valid`, `message`, validity flags and every invalid sibling field.
- `touch` runtime ships on `feat/human-touch`; until it merges, the live
  registry is one name behind `TOOL_NAMES` and the contract test records that
  explicitly instead of hiding it.

## Existing actions reused (not listed above)

`hover`, `scroll`, `click`, `type`, `press_key`, `set_value`, `fill_form`,
`select_option`, `checkbox`, `upload_file`, `handle_dialog`. `scroll` gained
`until`, `pauseMs`, `backtrack`, `backtrackRatio`, `horizontal`, `mode` and
camelCase `deltaX`/`deltaY`; `hover` gained `dwellMs`, `leaveAfter`, `leaveTo`,
`leaveBlur`.

## 2FA / MFA / TOTP / WebAuthn (`chrome_page`)

| action | params | purpose |
|---|---|---|
| `emulate_totp_fill` | `secret`\|`totpSecret`\|`otpAuthUri`\|`recoveryCode`\|`sourceTabId`\|`enroll`; `autoConfirm`, `switchToTotp`, `switchTimeoutMs`, `boundaryStrategy:next\|wait`, `useCdpKeys`, `verifyAfterSubmit`, `autoRetryNextWindow`, `verifyDelayMs`, `frameId` | Trusted CDP OTP/recovery fill across main DOM, open Shadow DOM, and OOPIF/subframes; QR/Base32 enrollment and post-submit retry |
| `emulate_extract_otp` | `sourceTabId`, `revealSecret` | Extract 6–8 digit OTPs, magic links, `otpauth://` URIs, Base32 setup keys, and backup codes |
| `emulate_webauthn_add_credential` | `credentialId`, `rpId`, `privateKey`, `userHandle`, `signCount`, `isResidentCredential` | Seed a PKCS#8 P-256 passkey into the virtual CTAP2 authenticator |
| `emulate_webauthn_set_uv` | `isUserVerified` | Toggle virtual authenticator user verification state |
| `wait_for` | `mfaResolved:true` \| `pushApproved:true`, `bringToFront:false` | Wait for MFA/Push/Passkey completion (`state -> authenticated`) without stealing focus |

