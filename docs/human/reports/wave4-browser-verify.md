# WAVE-4 browser verification

Date: 2026-10-31. Verifier: orchestrator (live bridge, not a subagent claim).

## Environment

| Item | Value |
|---|---|
| Bridge | `ws://127.0.0.1:18760` reachable |
| Browsers | 3 connected; used `oc97a9bc753f31` |
| User agent | Chrome/156.0.0.0 (Chromium 156) |
| Extension build | **v2.41.0** (base build, not this worktree) |
| Method | JSON-RPC `tool.call` over the bridge, scratch tab, closed in `finally` |
| Page | `https://example.com/` (title `Example Domain`) |

The loaded extension is the base build. It does not contain the worktree's
sensor/mouse work, so rows for those actions prove deployment state, not code
quality. They are recorded as `BLOCKED`, never `PASS`.

## Results

| Check | Result | Observed evidence | Time |
|---|---|---|---|
| `device pen.hover` | **PASS** | page: `total:3`, `byType {pointermove:2, pointerover:1}`, `byPointerType {pen:3}`, `trusted:3` | 10.08s |
| `device pen.tap` | **REFUTED** | `E_ASSERTION_FAILED: Page khong nhan pointerdown tu pen` at (300,300) | 2.5s timeout |
| `device battery` (0.42, discharging) | **BLOCKED (host)** | `E_UNSUPPORTED: Emulation.setBatteryState wasn't found` on Chrome 156 | - |
| `device mouse.wheel_tilt` | **BLOCKED (not deployed)** | `E_BAD_ARGS: device action khong ho tro: mouse` | - |
| `device sensor.magnetometer` | **BLOCKED (not deployed)** | `E_BAD_ARGS: device action khong ho tro: sensor` | - |
| `device gesture.edge_swipe_left` | **BLOCKED (timeout)** | `tool.call` timed out at 20s; no result | >20s |
| `device window.restore` | **not reached** | probe aborted after the gesture timeout | - |
| `device capabilities` (registry) | **PASS (static)** | 87 rows, 37 supported, 0 OS-scope supported | - |

## Reading

- Pen hover produces trusted pen pointer events on a real page, so the input
  path itself works. **Pen tap does not**, on the same page and coordinates.
  Root cause is in the read-back, not the dispatch: `waitPen` returns as soon
  as *any* pointer event exists, which can be the initial `mouseMoved`, and the
  `pointerdown` assertion then runs before the press lands. Hover passed
  because it only requires totals. Fix belongs to the device lane, with a test
  that advances the observation in steps so the race fails deterministically.
- Battery emulation is refused correctly (fail closed) but the capability is
  claimed as `emulated`; Chrome 156 does not expose
  `Emulation.setBatteryState`. The matrix must show this as a host gap, not as
  a working capability.
- `gesture.edge_swipe_left` hanging past 20s is unresolved. It might be the
  bridge serialising calls after the 10s pen hover, or the gesture poll loop.
  Retry alone would be speculation; the lane needs a bounded timeout test.
- New surfaces cannot be judged until the worktree build is loaded into a
  browser. That requires explicit approval and must not touch the copy under
  `D:\Tools`.

## Verdict

`REFUTED pen.tap` and `BLOCKED battery on Chrome 156`. The worktree's
sensor/mouse claims remain `UNVERIFIED` in a real browser; the unit suite alone
does not upgrade them to `PASS`.

## Worktree build re-verification (2026-10-31)

The loaded Chrome build under `D:\Tools` is frozen and still serves the old
code, so a separate off-screen Chrome 156 instance (`--window-position=-32000,-32000`)
was started with a throwaway profile via `node scripts/wave4-chrome.mjs --probe --human-eval`
and the worktree extension was loaded through CDP
`Extensions.loadUnpacked` (`D:\wt\occ\integration-wave4`,
extension id `lgbkkhmipibkoaochohppcdokangllaa`, browser id
`ocf7f4c3bb78fe`, label `wave4-build`, `focusStolen: false`). The user's Chrome
and `D:\Tools` were not modified.

| Action | Result | Observed on the page |
|---|---|---|
| `device pen.hover` | **PASS** | `total:5`, `pointermove:2`, `pointerover:2`, `pen:5`, trusted 5 |
| `device pen.tap` | **PASS** | `pointerdown:1`, `pointerup:1`, `pen:5`, trusted 5 |
| `device pen.barrel` | **PASS** | `byButton {"2":2}`, `pointerdown:1`, `pointerup:1`, trusted 6 |
| `device pen.stroke` | **PASS** | `pointerdown:1`, `pointermove:9`, `pointerup:1`, `pen:15`, trusted 15 |
| `device gesture.edge_swipe_left` | **PASS** | `touchstart:1`, `touchmove:10`, `touchend:1`, `maxTouches:1`, last event trusted |
| `device gesture.two_finger_tap` | **PASS** | `touchstart:2`, `touchend:2`, `maxTouches:2`, trusted |
| `device gesture.three_finger_swipe` | **PASS** | `touchstart:3`, `touchmove:11`, `touchend:3`, `maxTouches:3`, trusted |
| `device gesture.pinch4` | **PASS** | `touchstart:4`, `touchmove:25`, `touchend:4`, `maxTouches:4`, trusted |
| `device gesture.pinch5` | **PASS** | `touchstart:5`, `touchmove:17`, `touchend:5`, `maxTouches:5`, trusted |
| `device mouse.hover_preview` | **PASS** | `pointerover:2`, `pointermove:4`, no button press, trusted |
| `device mouse.hover_preview_parked_repeat` | **PASS** | `pointerover:2`, `pointermove:4` on 2nd consecutive hover at `(200,200)` (`D47` / `E-28` fix) |
| `device mouse.wheel_tilt` | **PASS** | `wheel:1`, `dx:90`, `dy:0`, trusted |
| `device mouse.right_drag` | **PASS** | `pointerdown:1`, `pointermove:7`, `pointerup:1`, `contextmenu:1`, `buttons:[2]`, trusted |
| `device mouse.drag_threshold` | **PASS** | `pointerdown:1`, `pointermove:7`, `pointerup:1`, `buttons:[0]`, trusted |
| `device mouse.middle_click` | **PASS** | `auxclick:1`, `mousedown:1`, `mouseup:1`, `buttons:[1]`, trusted |
| `device sensor.gps` | **PASS** | `navigator.geolocation` read back `latitude:21.0285, longitude:105.8542, accuracy:15`, override cleared |
| `device sensor.magnetometer` | **PASS** | `Magnetometer` reading `{x:18, y:-9, z:40}` (`readings:1`), override disabled |
| `device sensor.ambient_light` | **PASS** | `AmbientLightSensor` reading `{illuminance:350}` (`readings:1`), override disabled |
| `device sensor.shake` | **PASS** | `devicemotion` `events:4`, `last: {x:14, y:8, z:9.8, isTrusted:true}` |
| `device sensor.tilt_browser_cdp` | **PASS** | `deviceorientation` `beta:28, gamma:6, isTrusted:true` via browser-level CDP fallback (`browserWsUrl`) |
| `device sensor.tilt` | **BLOCKED (host)** | `E_UNSUPPORTED: Page.setDeviceOrientationOverride khong kha dung tren chrome.debugger: -32601` (`missing: ["cdp_orientation_override_unavailable"]`, `E-23`) |
| `device battery` | **BLOCKED (host)** | `E_UNSUPPORTED: Emulation.setBatteryState ... -32601` (`missing: ["Emulation.setBatteryState"]`, `E-09`) |
| `human-eval --target all` (Groups A–H) | **PASS** | `8/8 groups, 44/44 steps` (`A1..A6`, `B1..B5`, `C1..C5`, `D1..D6`, `E1..E5`, `F1..F5`, `G1..G5`, `H1..H6`) |

Evidence file: `docs/human/reports/wave4-observed-build.json` (generated by `scripts/wave4-chrome.mjs --probe --human-eval`).
`node scripts/wave4-eval.mjs --live --observed docs/human/reports/wave4-observed-build.json --out`
reports `20 observed PASS row(s), 0 FAIL row(s)`, exit 0.

The `pen.tap` race (`E-08`), bounded gesture deadline, and `mouse.hover_preview`
parked-cursor boundary (`E-28` / `D47`) fixes are all verified on a real page,
not only by unit tests. Battery (`E-09`) and `sensor.tilt` over
`chrome.debugger` (`E-23`) remain `BLOCKED` with explicit `missing[]` because
the host/transport does not expose those CDP methods; neither is relabelled
`PASS`.

Note: the main Chrome session still runs the old build. Switching it requires
`chrome://extensions` → Developer mode → Load unpacked →
`D:\wt\occ\integration-wave4` (manual, because Chrome 156 ignores
`--load-extension` on the branded binary and the running instance has no
browser-level debugging port).
