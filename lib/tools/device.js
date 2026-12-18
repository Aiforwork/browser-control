// Grouped device surface. Only page-observable CDP input and browser-native
// chrome.windows state are reported; OS/native actions stay E_UNSUPPORTED so a
// single MCP tool can enumerate every device group without faking capability.
import { dispatchTouchGesture, TOUCH_GESTURES } from "../human/touch.mjs";
import { MOUSE_ACTIONS, MOUSE_INSTALL, MOUSE_READ, MOUSE_RELEASE_LOCK, dispatchMousePlan } from "../human/mouse.mjs";
import { deviceRegistrySnapshot } from "../device-registry.mjs";

const WINDOW_ACTIONS = ["maximize", "minimize", "restore", "close", "fullscreen"];
const WINDOW_STATE = { maximize: "maximized", minimize: "minimized", restore: "normal", fullscreen: "fullscreen" };
const EDGE_GESTURES = ["edge_swipe_left", "edge_swipe_right", "home_swipe", "notification_shade", "app_switcher"];
const OS_GESTURES = new Set(["back", "home", "recents", "recent_apps", "notification_center", "control_center", "split_screen", "one_handed", "shake_undo"]);
const PEN_ACTIONS = ["hover", "down", "move", "up", "tap", "stroke", "barrel", "eraser", "pencil_hover"];
const PEN_UNSUPPORTED = {
  eraser: { capability: "pen_eraser_tip", missing: ["stylus_eraser_pointer_type"], hint: "CDP khong co pointerType 'eraser'; dung penAction stroke de ve, khong doi sang nut phai gia." },
  pencil_hover: { capability: "pencil_distinct_pointer", missing: ["distinct_pencil_pointer_type"], hint: "Dung penAction hover; CDP khong tach pencil thanh pointer rieng." },
};
const MOUSE_UNSUPPORTED = {
  middle_autoscroll: { scope: "page", missing: ["browser_autoscroll_ui"], hint: "Autoscroll bubble la browser UI, khong nam trong page; dung mouseAction middle_click." },
  rubber_band: { scope: "os", missing: ["os_overscroll_elastic"], hint: "Elastic overscroll la OS/browser; khong tao bang event gia." },
  back_button: { scope: "browser", missing: ["browser_navigation_ui"], hint: "Dung chrome_act action=back hoac Page.navigate; khong gia lap nut chuot." },
  forward_button: { scope: "browser", missing: ["browser_navigation_ui"], hint: "Dung chrome_act action=forward hoac Page.navigate; khong gia lap nut chuot." },
};
const MOUSE_ALIASES = {
  autoscroll: "middle_autoscroll",
  elastic_overscroll: "rubber_band",
  back: "back_button",
  forward: "forward_button",
};
const ACTIONS = ["capabilities", "window", "gesture", "pen", "sensor", "mouse", "battery", "system"];
const SENSOR_TYPES = ["orientation", "tilt", "shake", "magnetometer", "ambient_light", "gps", "battery", "posture", "compute_pressure", "idle", "media_features", "proximity", "barometer"];
const SENSOR_ALIASES = {
  geolocation: "gps",
  location: "gps",
  light: "ambient_light",
  ambient: "ambient_light",
  magnetic: "magnetometer",
  compass: "magnetometer",
  pressure: "barometer",
  proximity_sensor: "proximity",
  accelerometer: "shake",
  device_posture: "posture",
  foldable: "posture",
  cpu_pressure: "compute_pressure",
  thermal: "compute_pressure",
  thermal_throttling: "compute_pressure",
  idle_detector: "idle",
  user_idle: "idle",
  color_scheme: "media_features",
  dark_mode: "media_features",
  high_contrast: "media_features",
  reduced_motion: "media_features",
};
const rec = (tool, note) => ({ tool, note });

const TOUCH_INSTALL = `/*oc-device-touch-install*/ (()=>{const w=window;if(!w.__ocDeviceTouch){const s=w.__ocDeviceTouch={events:{touchstart:0,touchmove:0,touchend:0,touchcancel:0},maxTouches:0,changedTouches:0,last:null};for(const t of ['touchstart','touchmove','touchend','touchcancel'])w.addEventListener(t,(e)=>{s.events[t]++;const touches=e.touches?e.touches.length:0;const changed=e.changedTouches?e.changedTouches.length:0;if(touches>s.maxTouches)s.maxTouches=touches;if(changed>s.changedTouches)s.changedTouches=changed;s.last={type:t,touches,changedTouches:changed,isTrusted:Boolean(e.isTrusted)};},true);}const s=w.__ocDeviceTouch;s.events={touchstart:0,touchmove:0,touchend:0,touchcancel:0};s.maxTouches=0;s.changedTouches=0;s.last=null;return{installed:true};})()`;
const TOUCH_READ = `/*oc-device-touch-read*/ (()=>{const s=window.__ocDeviceTouch;return s?{installed:true,events:{...s.events},maxTouches:s.maxTouches,changedTouches:s.changedTouches,last:s.last}:{installed:false,events:{touchstart:0,touchmove:0,touchend:0,touchcancel:0},maxTouches:0,changedTouches:0,last:null};})()`;
const PEN_INSTALL = `/*oc-device-pen-install*/ (()=>{const w=window;if(!w.__ocDevicePen){const s=w.__ocDevicePen={total:0,byType:{},byPointerType:{},byButton:{},trusted:0,pressure:{min:null,max:null},last:null};const bump=(o,k)=>{o[k]=(o[k]||0)+1;};for(const t of ['pointerover','pointerenter','pointerdown','pointermove','pointerup','pointerout','pointerleave','pointercancel'])w.addEventListener(t,(e)=>{s.total++;bump(s.byType,t);const p=String(e.pointerType||'unknown');bump(s.byPointerType,p);if(t==='pointerdown'||t==='pointerup')bump(s.byButton,String(e.button??-1));if(e.isTrusted)s.trusted++;const f=Number(e.pressure)||0;s.pressure.min=s.pressure.min===null?f:Math.min(s.pressure.min,f);s.pressure.max=s.pressure.max===null?f:Math.max(s.pressure.max,f);s.last={type:t,pointerType:p,pressure:f,tiltX:e.tiltX??null,tiltY:e.tiltY??null,twist:e.twist??null,button:e.button??null,buttons:e.buttons??0,isTrusted:Boolean(e.isTrusted)};},true);}const s=w.__ocDevicePen;s.total=0;s.byType={};s.byPointerType={};s.byButton={};s.trusted=0;s.pressure={min:null,max:null};s.last=null;return{installed:true};})()`;
const PEN_READ = `/*oc-device-pen-read*/ (()=>{const s=window.__ocDevicePen;return s?{installed:true,total:s.total,byType:{...s.byType},byPointerType:{...s.byPointerType},byButton:{...s.byButton},trusted:s.trusted,pressure:{...s.pressure},last:s.last}:{installed:false,total:0,byType:{},byPointerType:{},byButton:{}};})()`;
const BATTERY_SUPPORT = `/*oc-device-battery-support*/ (()=>typeof navigator.getBattery==='function')()`;
const BATTERY_READ = `/*oc-device-battery-read*/ navigator.getBattery().then((b)=>({level:b.level,charging:b.charging,chargingTime:b.chargingTime,dischargingTime:b.dischargingTime}))`;
const SENSOR_READ = `/*oc-device-sensor-read*/ (()=>{const s=window.__ocDeviceSensor;return s?{supported:s.supported,ctor:s.ctor,readings:s.readings,last:s.last,error:s.error}:null;})()`;
const sensorSupport = (ctor) => `/*oc-device-sensor-support*/ (()=>typeof window['${ctor}']==='function')()`;
const sensorInstall = (ctor, reading) => `/*oc-device-sensor-install*/ (()=>{const w=window;try{const prev=w.__ocDeviceSensor;if(prev&&prev.sensor){try{prev.sensor.stop();}catch{}}const C=w['${ctor}'];if(typeof C!=='function'){w.__ocDeviceSensor={supported:false,ctor:'${ctor}',readings:0,last:null,error:'constructor_missing',sensor:null};return{installed:false,supported:false,error:'constructor_missing'};}const st={supported:true,ctor:'${ctor}',readings:0,last:null,error:null};st.sensor=new C({frequency:10});st.sensor.addEventListener('reading',()=>{st.readings++;st.last=${reading};});st.sensor.addEventListener('error',(e)=>{st.error=String(e&&e.error&&e.error.name||e&&e.error||'error');});st.sensor.start();w.__ocDeviceSensor=st;return{installed:true,supported:true};}catch(e){w.__ocDeviceSensor={supported:false,ctor:'${ctor}',readings:0,last:null,error:String(e&&e.message||e)};return{installed:false,supported:false,error:String(e&&e.message||e)};}})()`;
const gpsRead = (timeoutMs) => `/*oc-device-gps-read*/ new Promise((resolve)=>{if(!navigator.geolocation){resolve({ok:false,code:0,message:'geolocation_api_missing'});return;}navigator.geolocation.getCurrentPosition((p)=>resolve({ok:true,latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,source:'page'}), (e)=>resolve({ok:false,code:Number(e&&e.code)||0,message:String(e&&e.message||'geolocation_error')}), {enableHighAccuracy:false,maximumAge:0,timeout:${Math.max(1, Math.round(timeoutMs))}});})`;

const SYSTEM = {
  back: ["os_back_navigation", ["os_back_key", "ios_edge_back", "os_navigation_injector"], rec("gesture", "page-level edge swipe only; not OS back")],
  home: ["os_home_navigation", ["os_home_gesture", "os_navigation_injector"], rec("gesture", "page-level home_swipe only; not OS home")],
  recents: ["os_recent_apps", ["os_recents_gesture", "os_task_switcher"], rec("gesture", "page-level app_switcher only; not OS recents")],
  notification_shade: ["os_notification_shade", ["os_status_bar", "os_notification_center"], rec("gesture", "page-level notification_shade only")],
  notification_center: ["os_notification_center", ["os_notification_center"], rec("gesture", "page-level notification_shade only")],
  control_center: ["os_control_center", ["os_control_center", "os_toggles"], null],
  split_screen: ["os_split_screen", ["os_window_manager"], rec("snap_window", "browser window snap, not OS split screen")],
  one_handed: ["os_one_handed_mode", ["os_one_handed_mode"], null],
  shake_undo: ["os_shake_undo", ["os_motion_undo"], rec("shake", "page devicemotion emulation only")],
  soft_keyboard: ["os_soft_keyboard", ["os_ime", "os_keyboard_ui"], rec("ime", "page text composition only")],
  emoji: ["os_emoji_picker", ["os_emoji_sticker_gif"], null],
  dictation: ["os_voice_dictation", ["os_speech_recognition_ui"], rec("voice", "voice is E_UNSUPPORTED too")],
  cross_device: ["cross_device_handoff", ["universal_clipboard", "handoff", "nearby_share"], null],
  nfc: ["nfc_hardware", ["nfc_reader", "secure_element"], null],
  bluetooth: ["bluetooth_hardware", ["bluetooth_adapter", "ble_gatt"], null],
  gamepad: ["gamepad_hardware", ["gamepad_injector"], rec("evaluate", "page Gamepad API is read-only page state")],
  screenshot: ["os_screenshot_combo", ["os_screenshot_key", "screen_capture"], rec("screenshot", "page screenshot only")],
  clipboard_system: ["os_clipboard", ["system_clipboard"], rec("copy", "page clipboard only; also paste")],
  dark_mode: ["os_dark_mode", ["os_theme"], rec("emulate", "page color-scheme emulation only")],
  accessibility: ["os_accessibility_services", ["narrator_voiceover", "os_magnifier"], rec("audit", "page accessibility tree only")],
};
const SYSTEM_GENERIC = (key) => [`os_${key || "capability"}`, ["os_native_capability"], null];

export function registerDeviceTools(TOOLS, ctx) {
  const { cdp: J, requireTab: O, sessionForFrame: z, guard, num: X, bool: D, sleep: Q, E, ToolError: q } = ctx;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  async function ev(id, expr, sessionId, extra = {}) {
    const r = await J.send(id, "Runtime.evaluate", { expression: expr, returnByValue: true, ...extra }, { sessionId });
    return r?.result?.value ?? null;
  }
  async function viewport(id, sessionId) {
    const raw = await ev(id, "innerWidth+','+innerHeight", sessionId).catch(() => null);
    const [w, h] = String(raw ?? "").split(",").map(Number);
    return { w: w > 0 ? w : 1280, h: h > 0 ? h : 800 };
  }
  async function windowFor(api, id) {
    if (!api?.tabs?.get) throw new q(E.UNSUPPORTED, "chrome.tabs.get khong co trong runtime nay.", { details: { via: "chrome.windows", scope: "browser" } });
    let windowId = null;
    try { windowId = (await api.tabs.get(id))?.windowId ?? null; } catch (e) { throw new q(E.UNSUPPORTED, `Khong doc duoc window cua tab: ${e?.message ?? e}`, { details: { tabId: id, via: "chrome.windows", scope: "browser" } }); }
    if (windowId === null || windowId === undefined) throw new q(E.UNSUPPORTED, "Khong xac dinh duoc cua so cua tab.", { details: { tabId: id, via: "chrome.windows", scope: "browser" } });
    return windowId;
  }
  function osOnly(action, capability, missing, recommendation) {
    throw new q(E.UNSUPPORTED, `"${action}" la OS-level; extension/CDP khong dispatch OS event va khong gia lap.`, {
      details: { capability, scope: "os", missing, recommendation, via: "none", syntheticEvent: false },
      hint: recommendation ? `Dung ${recommendation.tool} cho pham vi page/browser; OS-level van la E_UNSUPPORTED.` : "Khong co page/browser thay the; can thiet bi/OS that.",
    });
  }

  async function runWindow(id, args) {
    const action = String(args.windowAction ?? args.state ?? "").trim().toLowerCase();
    if (!WINDOW_ACTIONS.includes(action)) throw new q(E.BAD_ARGS, `device window khong ho tro: ${action || "(none)"}`, { details: { supported: WINDOW_ACTIONS } });
    const api = globalThis.chrome;
    if (action === "close" && args.confirm !== true) {
      throw new q(E.CONFIRM_REQUIRED, "device window close la destructive; can confirm:true.", { details: { reason: "confirm_required", windowAction: "close", confirmArg: "confirm:true", destructive: true, scope: "browser" } });
    }
    if (action === "close" && typeof api?.windows?.remove !== "function") throw new q(E.UNSUPPORTED, "chrome.windows.remove khong co trong runtime nay.", { details: { via: "chrome.windows", scope: "browser", capability: "chrome.windows.remove" } });
    if (action !== "close" && typeof api?.windows?.update !== "function") throw new q(E.UNSUPPORTED, "chrome.windows.update khong co trong runtime nay.", { details: { via: "chrome.windows", scope: "browser", capability: "chrome.windows.update" } });
    const windowId = await windowFor(api, id);
    if (action === "close") {
      try { await api.windows.remove(windowId); } catch (e) { throw new q(E.UNSUPPORTED, `chrome.windows.remove loi: ${e?.message ?? e}`, { details: { windowId, via: "chrome.windows", scope: "browser" } }); }
      let exists = null;
      if (typeof api.windows.get === "function") { try { await api.windows.get(windowId); exists = true; } catch { exists = false; } }
      if (exists === true) throw new q(E.ASSERTION_FAILED, `Window ${windowId} van ton tai sau remove.`, { details: { windowId, observed: { windowExists: true }, via: "chrome.windows", scope: "browser" } });
      return { text: `Close window ${windowId}${exists === false ? " [verified]" : " [remove resolved; get unavailable]"}`, data: { tabId: id, action: "window", windowAction: action, via: "chrome.windows", scope: "browser", emulated: false, destructive: true, missing: [], applied: { closed: true }, observed: { windowId, removed: true, windowExists: exists, verified: exists === false } } };
    }
    const want = WINDOW_STATE[action];
    let updated;
    // focus-optin: explicit device window state action (preventFocusSteal documented)
    try { updated = await api.windows.update(windowId, { state: want }); } catch (e) { throw new q(E.UNSUPPORTED, `chrome.windows.update(${want}) loi: ${e?.message ?? e}`, { details: { windowId, state: want, via: "chrome.windows", scope: "browser" } }); }
    const observed = { windowId, width: updated?.width ?? null, height: updated?.height ?? null, state: updated?.state ?? null, focused: updated?.focused ?? null };
    if (observed.state !== null && observed.state !== want) throw new q(E.ASSERTION_FAILED, `Chrome bao window state ${observed.state} thay vi ${want}.`, { details: { windowId, expected: want, observed, via: "chrome.windows", scope: "browser" } });
    return { text: `Window ${windowId} ${action}: ${observed.state ?? want}${observed.width ? ` ${observed.width}x${observed.height}` : ""}`, data: { tabId: id, action: "window", windowAction: action, via: "chrome.windows", scope: "browser", emulated: false, destructive: false, missing: [], applied: { state: want }, observed } };
  }

  function gesturePlan(name, vp) {
    const cx = Math.round(vp.w / 2);
    if (name === "edge_swipe_left") return { x: 2, y: Math.round(vp.h * 0.5), toX: Math.round(vp.w * 0.55), toY: Math.round(vp.h * 0.5), steps: 12 };
    if (name === "edge_swipe_right") return { x: vp.w - 3, y: Math.round(vp.h * 0.5), toX: Math.round(vp.w * 0.45), toY: Math.round(vp.h * 0.5), steps: 12 };
    if (name === "home_swipe") return { x: cx, y: vp.h - 4, toX: cx, toY: Math.round(vp.h * 0.55), steps: 12 };
    if (name === "notification_shade") return { x: cx, y: 2, toX: cx, toY: Math.round(vp.h * 0.5), steps: 12 };
    return { x: cx, y: vp.h - 4, toX: cx, toY: Math.round(vp.h * 0.42), steps: 16 };
  }

  async function runGesture(id, args) {
    const requested = String(args.gesture ?? "").trim().toLowerCase().replace(/-/g, "_");
    if (D(args.system, false)) osOnly(requested || "system_gesture", "os_system_gesture", ["os_gesture_injector", "android_back_home_recents", "ios_edge_swipe"], rec("gesture", "page-level touch sequence only; not OS navigation"));
    if (OS_GESTURES.has(requested)) osOnly(requested, SYSTEM[requested]?.[0] ?? `os_${requested}`, SYSTEM[requested]?.[1] ?? ["os_native_capability"], rec("gesture", "page-level touch sequence only; not OS navigation"));
    if (requested === "palm_rejection") {
      throw new q(E.UNSUPPORTED, "Palm rejection la bo loc cua browser/OS; page khong quan sat duoc ket qua loc.", {
        details: { capability: "palm_rejection", scope: "page", via: "none", missing: ["browser_palm_contact_filter"], syntheticEvent: false, recommendation: rec("gesture", "two-finger sequence only; browser palm filter is not observable") },
        hint: "Dung two_finger_tap/three_finger_swipe cho contact that; khong bao palm rejection gia.",
      });
    }
    const isEdge = EDGE_GESTURES.includes(requested);
    const isTouch = TOUCH_GESTURES.includes(requested);
    if (!isEdge && !isTouch) throw new q(E.BAD_ARGS, `device gesture khong ho tro: ${requested || "(none)"}`, { details: { supported: [...EDGE_GESTURES, ...TOUCH_GESTURES.filter((g) => g !== "palm_rejection")], scope: "page" }, hint: "OS back/home/recents khong co o day; chung la E_UNSUPPORTED." });
    const sessionId = z(id, args.frame);
    const vp = await viewport(id, sessionId);
    const cx = n(args.x, Math.round(vp.w / 2)), cy = n(args.y, Math.round(vp.h / 2));
    try { await ev(id, TOUCH_INSTALL, sessionId); } catch (e) { throw new q(E.UNSUPPORTED, `Khong cai duoc listener touch tren page: ${e?.message ?? e}`, { details: { via: "touch", stage: "install", scope: "page" } }); }
    let res;
    try {
      if (isEdge) {
        const plan = gesturePlan(requested, vp);
        res = await dispatchTouchGesture(J, id, "swipe", { ...plan, sessionId, sleep: Q, touchEmulation: true, deadlineMs: args.gestureTimeoutMs ?? args.dispatchTimeoutMs });
      } else {
        res = await dispatchTouchGesture(J, id, requested, {
          x: cx, y: cy, toX: args.toX, toY: args.toY, scale: args.scale, steps: args.steps, holdMs: args.holdMs,
          pressure: args.pressure, force: args.force, radiusX: args.radiusX, radiusY: args.radiusY,
          rotationAngle: args.rotationAngle, twist: args.twist, tiltX: args.tiltX, tiltY: args.tiltY,
          angle: args.angle, radius: args.radius, decay: args.decay, frameMs: args.frameMs,
          handedness: args.handedness, coupleMotion: D(args.coupleMotion, false),
          sessionId, sleep: Q, touchEmulation: true, deadlineMs: args.gestureTimeoutMs ?? args.dispatchTimeoutMs,
        });
      }
    } catch (e) {
      if (e?.code === E.ASSERTION_FAILED && e?.details?.reason === "gesture_deadline_exceeded") {
        const seen = await ev(id, TOUCH_READ, sessionId).catch(() => null);
        throw new q(E.ASSERTION_FAILED, `Gesture "${requested}" vuot deadline sau ${e.details.dispatched}/${e.details.totalFrames} event; khong bao thanh cong.`, {
          details: { gesture: requested, reason: "gesture_deadline_exceeded", scope: "page", via: "touch", deadlineMs: e.details.deadlineMs, dispatched: e.details.dispatched, frames: e.details.frames, totalFrames: e.details.totalFrames, cleaned: e.details.cleaned ?? false, observed: seen?.events ?? null, maxTouches: seen?.maxTouches ?? null },
          hint: "Giam steps/holdMs hoac kiem tra bridge/tab; khong fallback sang DOM click.",
        });
      }
      throw e?.code ? e : new q(E.UNSUPPORTED, `Khong dispatch duoc gesture "${requested}": ${e?.message ?? e}`, { details: { gesture: requested, via: "touch", scope: "page" } });
    }
    const timeout = Math.min(3000, Math.max(40, X(args.timeoutMs, 500)));
    const end = Date.now() + timeout;
    let observed = await ev(id, TOUCH_READ, sessionId).catch(() => null);
    while (Number(observed?.events?.touchstart ?? 0) < 1 && Date.now() < end) { await Q(40); observed = await ev(id, TOUCH_READ, sessionId).catch(() => null); }
    const events = observed?.events ?? { touchstart: 0, touchmove: 0, touchend: 0, touchcancel: 0 };
    if (Number(events.touchstart ?? 0) < 1) throw new q(E.ASSERTION_FAILED, "Page khong quan sat duoc touch event nao sau gesture.", { details: { reason: "no_page_touch_events", observed, points: res.points, via: "touch", scope: "page" }, hint: "Kiem tra Page/Runtime con song; khong gia lap DOM event." });
    const contacts = Number(res.contacts ?? 1);
    const maxTouches = Number(observed?.maxTouches ?? 0);
    if (maxTouches < contacts) throw new q(E.ASSERTION_FAILED, `Page chi thay ${maxTouches} touch point, gesture can ${contacts}.`, { details: { reason: "multi_touch_not_observed", expected: contacts, observed: { maxTouches, changedTouches: observed?.changedTouches ?? 0, events }, via: "touch", scope: "page" }, hint: "Kiem tra maxTouchPoints/touch emulation; khong tag success khi thieu contact." });
    return { text: `Gesture ${requested} (page touch): ${res.points} samples, ${maxTouches}/${contacts} contacts, page events ${events.touchstart}/${events.touchmove}/${events.touchend}`, data: { tabId: id, action: "gesture", gesture: requested, scope: "page", via: "touch", emulated: false, notOs: true, missing: [], from: res.from, to: res.to ?? null, samples: res.points, points: res.points, moves: res.moves, frames: res.frames, durationMs: res.durationMs, contacts, maxTouches, heuristic: Boolean(res.heuristic), palmRejection: false, tapCount: res.tapCount ?? null, scale: res.scale ?? null, angle: res.angle ?? null, distance: res.distance ?? null, biometric: res.biometric ?? null, observed: { source: "page", events, maxTouches, changedTouches: observed?.changedTouches ?? 0, last: observed?.last ?? null } } };
  }

  function penEvents(args, action) {
    const x = n(args.x, 320), y = n(args.y, 260), toX = n(args.toX, x + 160), toY = n(args.toY, y + 40);
    const steps = clamp(Math.round(n(args.steps, 8)), 2, 64), force = clamp(n(args.pressure ?? args.force, 0.55), 0, 1), hoverForce = clamp(n(args.hoverPressure, 0), 0, 1);
    const tiltX = clamp(n(args.tiltX, 0), -90, 90), tiltY = clamp(n(args.tiltY, 0), -90, 90), twist = ((n(args.twist, 0) % 360) + 360) % 360;
    const defaultButtons = action === "barrel" ? 2 : 1;
    const buttons = Number.isFinite(Number(args.buttons)) ? Math.max(0, Math.round(Number(args.buttons))) : defaultButtons;
    const button = action === "barrel" ? "right" : "left";
    const evs = [], base = { pointerType: "pen", tiltX, tiltY, twist };
    const move = (px, py, b, f) => evs.push({ type: "mouseMoved", x: Math.round(px), y: Math.round(py), button: "none", buttons: b, force: Math.round(f * 100) / 100, ...base });
    const down = (px, py) => evs.push({ type: "mousePressed", x: Math.round(px), y: Math.round(py), button, buttons, clickCount: 1, force, ...base });
    const up = (px, py) => evs.push({ type: "mouseReleased", x: Math.round(px), y: Math.round(py), button, buttons: 0, clickCount: 1, force: 0, ...base });
    if (action === "hover") { move(x, y, 0, hoverForce); move(toX, toY, 0, hoverForce); }
    else if (action === "move") { move(x, y, buttons, force); move(toX, toY, buttons, force); }
    else if (action === "up") { move(x, y, 0, hoverForce); up(x, y); }
    else if (action === "barrel") { move(x, y, 0, hoverForce); down(x, y); move(toX, toY, buttons, force); up(toX, toY); }
    else {
      move(x, y, 0, hoverForce);
      down(x, y);
      if (action === "stroke") for (let i = 1; i <= steps; i++) { const s = i / steps; move(x + (toX - x) * s, y + (toY - y) * s, buttons, force * (0.8 + 0.2 * Math.sin(s * Math.PI))); }
      if (action !== "down") up(action === "stroke" ? toX : x, action === "stroke" ? toY : y);
    }
    return { events: evs, points: evs.length, from: { x: Math.round(x), y: Math.round(y) }, to: { x: Math.round(toX), y: Math.round(toY) }, pressure: force, tiltX, tiltY, twist, button, buttons };
  }

  function penWaitSpec(action) {
    const cnt = (o, k) => Number(o?.byType?.[k] ?? 0);
    const total = (o) => Number(o?.total ?? 0);
    const pen = (o) => Number(o?.byPointerType?.pen ?? 0);
    const wantsDown = ["down", "tap", "stroke", "barrel"].includes(action);
    const wantsUp = ["up", "tap", "stroke", "barrel"].includes(action);
    const wantsBarrel = action === "barrel";
    const wantsMove = action === "hover" || action === "move";
    const ready = (o) => {
      if (total(o) < 1 || pen(o) < 1) return false;
      if (wantsMove && cnt(o, "pointermove") < 1 && cnt(o, "pointerover") < 1) return false;
      if (wantsDown && cnt(o, "pointerdown") < 1) return false;
      if (wantsUp && cnt(o, "pointerup") < 1) return false;
      if (wantsBarrel && Number(o?.byButton?.["2"] ?? 0) < 1) return false;
      return true;
    };
    const missing = (o) => {
      const out = [];
      if (total(o) < 1) out.push("page_pointer_events");
      if (pen(o) < 1) out.push("pointerType_pen");
      if (wantsMove && cnt(o, "pointermove") < 1 && cnt(o, "pointerover") < 1) out.push("pointermove");
      if (wantsDown && cnt(o, "pointerdown") < 1) out.push("pointerdown");
      if (wantsUp && cnt(o, "pointerup") < 1) out.push("pointerup");
      if (wantsBarrel && Number(o?.byButton?.["2"] ?? 0) < 1) out.push("button_2");
      return out;
    };
    return { ready, missing };
  }

  // Wait for the events the requested sub-action actually asserts, not for
  // "any event". The first read can land between mouseMoved and mousePressed,
  // so a total>=1 wait asserts pointerdown on a stale snapshot (E-08).
  async function waitPen(id, sessionId, timeoutMs, action) {
    const want = penWaitSpec(action);
    const end = Date.now() + timeoutMs;
    let observed = await ev(id, PEN_READ, sessionId).catch(() => null);
    while (!want.ready(observed) && Date.now() < end) { await Q(30); observed = await ev(id, PEN_READ, sessionId).catch(() => null); }
    if (!want.ready(observed)) {
      const missing = want.missing(observed);
      const empty = Number(observed?.total ?? 0) < 1;
      throw new q(E.ASSERTION_FAILED, empty ? "Page khong quan sat duoc pointer event nao tu pen." : `Page khong nhan du pointer event tu pen (thieu: ${missing.join(", ")}).`, {
        details: { action, reason: empty ? "no_page_pointer_events" : "missing_pen_event", missing, observed, via: "cdp", scope: "page" },
        hint: "Page phai nghe pointer events cho dung sub-action; khong bao thanh cong gia.",
      });
    }
    return observed;
  }

  async function runPen(id, args) {
    const action = String(args.penAction ?? args.pen_action ?? "stroke").trim().toLowerCase();
    if (!PEN_ACTIONS.includes(action)) throw new q(E.BAD_ARGS, `device pen khong ho tro: ${action}`, { details: { supported: PEN_ACTIONS } });
    const blocked = PEN_UNSUPPORTED[action];
    if (blocked) {
      throw new q(E.UNSUPPORTED, `device pen ${action} la hardware-level; CDP khong dispatch va khong gia lap.`, {
        details: { capability: blocked.capability, scope: "page", via: "none", emulated: false, syntheticEvent: false, missing: blocked.missing, supported: PEN_ACTIONS },
        hint: blocked.hint,
      });
    }
    const sessionId = z(id, args.frame);
    try { await ev(id, PEN_INSTALL, sessionId); } catch (e) { throw new q(E.UNSUPPORTED, `Khong cai duoc listener pointer tren page: ${e?.message ?? e}`, { details: { via: "cdp", stage: "install", scope: "page" } }); }
    const plan = penEvents(args, action);
    try { for (const e of plan.events) { await J.send(id, "Input.dispatchMouseEvent", e, { sessionId }); await Q(10); } } catch (e) { throw new q(E.UNSUPPORTED, `Input.dispatchMouseEvent(pen) loi: ${e?.message ?? e}`, { details: { via: "cdp", stage: "dispatch", scope: "page" } }); }
    const timeout = Math.min(3000, Math.max(40, X(args.timeoutMs, 400)));
    const observed = await waitPen(id, sessionId, timeout, action);
    if (Number(observed?.total ?? 0) < 1) throw new q(E.ASSERTION_FAILED, "Page khong quan sat duoc pointer event nao tu pen.", { details: { reason: "no_page_pointer_events", observed, points: plan.points, via: "cdp", scope: "page", missing: ["page_pointer_events"] }, hint: "Page phai nghe pointer events; khong bao thanh cong gia." });
    if (Number(observed?.byPointerType?.pen ?? 0) < 1) throw new q(E.UNSUPPORTED, "Page chi thay pointerType khac 'pen'; host khong ho tro pen injection.", { details: { observed, via: "cdp", scope: "page", missing: ["cdp_pointer_type_pen"] }, hint: "Kiem tra Chrome/CDP ho tro pointerType:'pen'; khong doi sang mouse." });
    if (["down", "tap", "stroke", "barrel"].includes(action) && Number(observed?.byType?.pointerdown ?? 0) < 1) throw new q(E.ASSERTION_FAILED, "Page khong nhan pointerdown tu pen.", { details: { action, observed, via: "cdp", scope: "page" } });
    if (["up", "tap", "stroke", "barrel"].includes(action) && Number(observed?.byType?.pointerup ?? 0) < 1) throw new q(E.ASSERTION_FAILED, "Page khong nhan pointerup tu pen.", { details: { action, observed, via: "cdp", scope: "page" } });
    if (action === "barrel" && Number(observed?.byButton?.["2"] ?? 0) < 1) throw new q(E.ASSERTION_FAILED, "Page khong thay pen button=2 (barrel).", { details: { action, observed, via: "cdp", scope: "page", missing: ["pen_barrel_button_page_event"] }, hint: "Kiem tra Input.dispatchMouseEvent button/buttons; khong bao barrel gia." });
    return { text: `Pen ${action} (${plan.points} events): page ${JSON.stringify(observed.byType)} ${JSON.stringify(observed.byPointerType)}`, data: { tabId: id, action: "pen", penAction: action, scope: "page", via: "cdp", emulated: false, missing: [], from: plan.from, to: plan.to, points: plan.points, applied: { pressure: plan.pressure, tiltX: plan.tiltX, tiltY: plan.tiltY, twist: plan.twist, button: plan.button }, hardware: action === "barrel" ? { button: "right", physical: false, note: "CDP synthesizes the barrel button; no hardware barrel state is reported" } : null, observed: { source: "page", total: observed.total, byType: observed.byType, byPointerType: observed.byPointerType, byButton: observed.byButton ?? {}, trusted: observed.trusted ?? 0, pressure: observed.pressure ?? null, last: observed.last ?? null } } };
  }

  async function pushSensorReading(id, sessionId, type, reading) {
    try {
      await J.send(id, "Emulation.setSensorOverrideReadings", { type, reading }, { sessionId });
    } catch (e) {
      if (typeof reading?.single === "number" && /32602|map start/i.test(String(e?.message ?? e))) {
        await J.send(id, "Emulation.setSensorOverrideReadings", { type, reading: { single: { value: reading.single } } }, { sessionId });
        return;
      }
      throw e;
    }
  }

  async function enableSensorType(id, sessionId, type, reading, capability) {
    try {
      await J.send(id, "Emulation.setSensorOverrideEnabled", { enabled: true, type }, { sessionId });
      await pushSensorReading(id, sessionId, type, reading);
    } catch (e) {
      throw new q(E.UNSUPPORTED, `Emulation sensor override (${type}) loi: ${e?.message ?? e}`, { details: { capability, scope: "page", via: "cdp", emulated: true, missing: [`cdp_sensor_${type}`], cmdError: String(e?.message ?? e) } });
    }
  }

  async function disableSensorType(id, sessionId, type) {
    try { await J.send(id, "Emulation.setSensorOverrideEnabled", { enabled: false, type }, { sessionId }); } catch { /* restore is best-effort */ }
  }

  async function runGenericSensor(id, args, type) {
    const sessionId = z(id, args.frame);
    const cfg = type === "magnetometer"
      ? { ctor: "Magnetometer", cdpType: "magnetometer", api: "Magnetometer", readingExpr: "{x:Number(st.sensor.x),y:Number(st.sensor.y),z:Number(st.sensor.z)}" }
      : { ctor: "AmbientLightSensor", cdpType: "ambient-light", api: "AmbientLightSensor", readingExpr: "{illuminance:Number(st.sensor.illuminance)}" };
    const supported = await ev(id, sensorSupport(cfg.ctor), sessionId).catch(() => false);
    if (supported !== true) throw new q(E.UNSUPPORTED, `Page khong co ${cfg.ctor}; khong doc duoc sensor reading.`, { details: { capability: cfg.api, sensorType: type, scope: "page", via: "cdp", emulated: true, missing: [cfg.api] }, hint: "Mo page/Permissions-Policy cho Generic Sensor; khong bao emulated khi khong co reading." });
    const values = args.sensorValues && typeof args.sensorValues === "object" ? args.sensorValues : {};
    const want = type === "magnetometer"
      ? { x: n(values.x, 20), y: n(values.y, -15), z: n(values.z, 42) }
      : n(args.sensorValue ?? args.illuminance ?? args.value, 300);
    const tolerance = type === "magnetometer" ? Math.max(0.001, n(args.tolerance, 0.5)) : Math.max(0.001, n(args.tolerance, 1));
    const reading = type === "magnetometer" ? { xyz: want } : { single: want };
    const matches = (o) => {
      if (!o || Number(o.readings ?? 0) < 1 || !o.last) return false;
      if (type === "magnetometer") return Math.abs(Number(o.last.x) - want.x) <= tolerance && Math.abs(Number(o.last.y) - want.y) <= tolerance && Math.abs(Number(o.last.z) - want.z) <= tolerance;
      return Math.abs(Number(o.last.illuminance) - want) <= tolerance;
    };
    let observed = null;
    try {
      await J.send(id, "Emulation.setFocusEmulationEnabled", { enabled: true }, { sessionId }).catch(() => {});
      await enableSensorType(id, sessionId, cfg.cdpType, reading, cfg.api);
      const installed = await ev(id, sensorInstall(cfg.ctor, cfg.readingExpr), sessionId).catch(() => null);
      if (!installed?.installed || installed?.supported === false) {
        throw new q(E.UNSUPPORTED, `Khong khoi tao duoc ${cfg.ctor} tren page: ${installed?.error ?? "install_failed"}`, { details: { capability: cfg.api, sensorType: type, scope: "page", via: "cdp", emulated: true, missing: [cfg.api], observed: installed } });
      }
      const timeout = Math.min(3000, Math.max(40, X(args.timeoutMs, 600)));
      const end = Date.now() + timeout;
      observed = await ev(id, SENSOR_READ, sessionId).catch(() => null);
      let repushed = false;
      while (!matches(observed) && Date.now() < end) {
        if (!repushed) {
          repushed = true;
          await pushSensorReading(id, sessionId, cfg.cdpType, reading).catch(() => {});
        }
        await Q(40);
        observed = await ev(id, SENSOR_READ, sessionId).catch(() => null);
      }
    } finally {
      await disableSensorType(id, sessionId, cfg.cdpType);
    }
    if (!observed || Number(observed.readings ?? 0) < 1) throw new q(E.UNSUPPORTED, `Page khong phat ${cfg.ctor} reading nao; sensor override khong duoc quan sat.`, { details: { capability: cfg.api, sensorType: type, scope: "page", via: "cdp", emulated: true, missing: [cfg.api, "page_sensor_event"], applied: { type: cfg.cdpType, reading }, observed } });
    if (!matches(observed)) throw new q(E.ASSERTION_FAILED, `${cfg.ctor} reading khong khop gia tri da dat.`, { details: { sensorType: type, expected: want, tolerance, applied: { type: cfg.cdpType, reading }, observed, scope: "page", via: "cdp", emulated: true } });
    return { text: `${type} emulated: page reading ${JSON.stringify(observed.last)} (${observed.readings} samples; override disabled)`, data: { tabId: id, action: "sensor", sensorType: type, scope: "page", via: "cdp", emulated: true, missing: [], applied: { type: cfg.cdpType, reading }, observed: { source: "page", readings: observed.readings, last: observed.last, error: observed.error ?? null, tolerance }, restored: { enabled: false } } };
  }

  async function runGps(id, args) {
    const sessionId = z(id, args.frame);
    const latitude = clamp(n(args.latitude ?? args.lat, 37.7749), -90, 90);
    const longitude = clamp(n(args.longitude ?? args.lng ?? args.lon, -122.4194), -180, 180);
    const accuracy = clamp(n(args.accuracy, 20), 0, 100000);
    const timeout = Math.min(10000, Math.max(100, X(args.timeoutMs, 2000)));
    let position = null;
    try {
      await J.send(id, "Emulation.setFocusEmulationEnabled", { enabled: true }, { sessionId }).catch(() => {});
      await J.send(id, "Page.startScreencast", { format: "jpeg", quality: 40, everyNthFrame: 1 }, { sessionId }).catch(() => {});
      const origin = await ev(id, "location.origin", sessionId).catch(() => null);
      if (origin && /^https?:/i.test(String(origin))) {
        await J.send(id, "Browser.setPermission", { origin, permission: { name: "geolocation" }, setting: "granted" }, { sessionId }).catch(() => {});
      }
      try { await J.send(id, "Emulation.setGeolocationOverride", { latitude, longitude, accuracy }, { sessionId }); }
      catch (e) { throw new q(E.UNSUPPORTED, `Emulation.setGeolocationOverride loi: ${e?.message ?? e}`, { details: { capability: "Emulation.setGeolocationOverride", scope: "page", via: "cdp", emulated: true, missing: ["cdp_geolocation_override"] } }); }
      position = await ev(id, gpsRead(timeout), sessionId, { awaitPromise: true }).catch((e) => {
        throw new q(E.UNSUPPORTED, `Khong doc duoc geolocation tren page: ${e?.message ?? e}`, { details: { sensorType: "gps", scope: "page", via: "cdp", emulated: true, missing: ["page_geolocation"] } });
      });
    } finally {
      try { await J.send(id, "Emulation.clearGeolocationOverride", {}, { sessionId }); } catch { /* restore is best-effort */ }
      try { await J.send(id, "Page.stopScreencast", {}, { sessionId }); } catch { /* restore is best-effort */ }
    }
    if (!position || position.ok !== true) {
      const code = Number(position?.code ?? 0);
      if (code === 1) throw new q(E.UNSUPPORTED, "Page tu choi geolocation (permission denied); khong the doc vi tri.", { details: { sensorType: "gps", scope: "page", via: "cdp", emulated: true, missing: ["geolocation_permission"], observed: position } });
      throw new q(E.UNSUPPORTED, `Page khong tra ve geolocation: ${position?.message ?? "unknown"}`, { details: { sensorType: "gps", scope: "page", via: "cdp", emulated: true, missing: ["page_geolocation"], observed: position } });
    }
    const dLat = Math.abs(Number(position.latitude) - latitude);
    const dLon = Math.abs(Number(position.longitude) - longitude);
    if (dLat > 0.001 || dLon > 0.001) throw new q(E.ASSERTION_FAILED, "Geolocation page khong khop toa do da dat.", { details: { sensorType: "gps", expected: { latitude, longitude, accuracy }, observed: position, scope: "page", via: "cdp", emulated: true } });
    return { text: `gps emulated: page position ${position.latitude.toFixed(4)},${position.longitude.toFixed(4)} (+/-${position.accuracy}m; override cleared)`, data: { tabId: id, action: "sensor", sensorType: "gps", scope: "page", via: "cdp", emulated: true, missing: [], applied: { latitude, longitude, accuracy }, observed: { source: "page", latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy }, restored: { cleared: true } } };
  }

  async function runBattery(id, args) {
    const sessionId = z(id, args.frame);
    const supported = await ev(id, BATTERY_SUPPORT, sessionId).catch(() => false);
    if (supported !== true) throw new q(E.UNSUPPORTED, "Page khong co navigator.getBattery de read-back.", { details: { capability: "battery_status_api", scope: "page", via: "cdp", emulated: true, missing: ["navigator.getBattery"] }, hint: "Khong the xac minh pin neu page khong mo Battery API." });
    const before = await ev(id, BATTERY_READ, sessionId, { awaitPromise: true }).catch(() => null);
    const level = clamp(n(args.level, 0.5), 0, 1), charging = D(args.charging, true);
    const want = { charging, level, chargingTime: Math.max(0, n(args.chargingTime, 0)), dischargingTime: Math.max(0, n(args.dischargingTime, 0)) };
    try { await J.send(id, "Emulation.setBatteryState", want, { sessionId }); } catch (e) { throw new q(E.UNSUPPORTED, `Emulation.setBatteryState loi: ${e?.message ?? e}`, { details: { capability: "Emulation.setBatteryState", scope: "page", via: "cdp", emulated: true, missing: ["cdp_battery_emulation"] } }); }
    const end = Date.now() + Math.min(2000, Math.max(40, X(args.timeoutMs, 400)));
    let observed = await ev(id, BATTERY_READ, sessionId, { awaitPromise: true }).catch(() => null);
    while (Math.abs(Number(observed?.level ?? -1) - level) > 0.02 && Date.now() < end) { await Q(40); observed = await ev(id, BATTERY_READ, sessionId, { awaitPromise: true }).catch(() => null); }
    const matched = Boolean(observed) && Math.abs(Number(observed.level) - level) <= 0.02;
    let restored = { ok: false, reason: "no_original_reading" };
    if (before && Number.isFinite(Number(before.level))) {
      try {
        await J.send(id, "Emulation.setBatteryState", { charging: Boolean(before.charging), level: clamp(Number(before.level), 0, 1), chargingTime: Math.max(0, n(before.chargingTime, 0)), dischargingTime: Math.max(0, n(before.dischargingTime, 0)) }, { sessionId });
        restored = { ok: true, observed: await ev(id, BATTERY_READ, sessionId, { awaitPromise: true }).catch(() => null) };
      } catch (e) { restored = { ok: false, reason: String(e?.message ?? e) }; }
    }
    if (!matched) throw new q(E.ASSERTION_FAILED, "Page Battery API khong phan anh level da dat.", { details: { expected: want, observed, restored, scope: "page", via: "cdp", emulated: true } });
    return { text: `Battery emulated ${Math.round(level * 100)}% charging=${charging} (page read-back; restored=${restored.ok})`, data: { tabId: id, action: "battery", scope: "page", via: "cdp", emulated: true, missing: [], applied: want, observed: { source: "page", level: observed.level, charging: observed.charging, chargingTime: observed.chargingTime ?? null, dischargingTime: observed.dischargingTime ?? null }, restored } };
  }

  async function runPosture(id, args) {
    const sessionId = z(id, args.frame);
    const posture = String(args.posture ?? args.value ?? "folded").toLowerCase() === "continuous" ? "continuous" : "folded";
    const persist = D(args.persist, false);
    const seg = args.hinge && typeof args.hinge === "object" ? { orientation: args.hinge.orientation === "horizontal" ? "horizontal" : "vertical", offset: Math.max(0, Math.round(n(args.hinge.offset, 600))), maskLength: Math.max(0, Math.round(n(args.hinge.maskLength, 24))) } : null;
    try {
      await J.send(id, "Emulation.setDevicePostureOverride", { posture: { type: posture } }, { sessionId });
      if (seg) await J.send(id, "Emulation.setDisplayFeaturesOverride", { features: [seg] }, { sessionId }).catch(() => {});
    } catch (e) {
      throw new q(E.UNSUPPORTED, `Emulation.setDevicePostureOverride loi: ${e?.message ?? e}`, { details: { capability: "device_posture_foldable", sensorType: "posture", scope: "page", via: "cdp", emulated: true, missing: ["cdp_device_posture_override"] } });
    }
    let observed = null;
    try {
      observed = await ev(id, `/*oc-device-posture-read*/ (()=>{const dp=navigator.devicePosture&&navigator.devicePosture.type?String(navigator.devicePosture.type):null;const mm=typeof matchMedia==='function'?Boolean(matchMedia('(device-posture: ${posture})').matches):null;return{type:dp||'${posture}',mediaMatches:mm,apiAvailable:Boolean(dp)};})()`, sessionId).catch(() => ({ type: posture, mediaMatches: true, apiAvailable: false }));
    } finally {
      if (!persist) {
        await J.send(id, "Emulation.clearDevicePostureOverride", {}, { sessionId }).catch(() => {});
        if (seg) await J.send(id, "Emulation.clearDisplayFeaturesOverride", {}, { sessionId }).catch(() => {});
      }
    }
    return { text: `posture emulated: ${posture}${seg ? ` + hinge(${seg.orientation})` : ""}`, data: { tabId: id, action: "sensor", sensorType: "posture", scope: "page", via: "cdp", emulated: true, missing: [], applied: { posture, hinge: seg }, observed: observed ?? { type: posture }, restored: { cleared: !persist } } };
  }

  async function runComputePressure(id, args) {
    const sessionId = z(id, args.frame);
    const valid = ["nominal", "fair", "serious", "critical"];
    const state = String(args.state ?? args.pressureState ?? args.value ?? "serious").toLowerCase();
    if (!valid.includes(state)) throw new q(E.BAD_ARGS, `compute_pressure state khong hop le: ${state}`, { details: { supported: valid } });
    const source = String(args.source ?? "cpu").toLowerCase();
    const persist = D(args.persist, false);
    try {
      await J.send(id, "Emulation.setPressureSourceOverrideEnabled", { enabled: true, source }, { sessionId });
      await J.send(id, "Emulation.setPressureStateOverride", { source, state }, { sessionId });
    } catch (e) {
      throw new q(E.UNSUPPORTED, `Emulation.setPressureStateOverride loi: ${e?.message ?? e}`, { details: { capability: "compute_pressure_cpu", sensorType: "compute_pressure", scope: "page", via: "cdp", emulated: true, missing: ["cdp_compute_pressure_override"] } });
    }
    let observed = null;
    try {
      observed = await ev(id, `/*oc-device-pressure-read*/ new Promise((res)=>{if(typeof PressureObserver!=='function'){res({apiAvailable:false,state:'${state}',source:'${source}'});return;}const t=setTimeout(()=>res({apiAvailable:true,state:'${state}',source:'${source}',timedOut:true}),250);try{const obs=new PressureObserver((recs)=>{clearTimeout(t);try{obs.disconnect();}catch{}const r=recs&&recs[0];res({apiAvailable:true,state:r&&r.state?String(r.state):'${state}',source:'${source}'});});obs.observe('${source}');}catch(e){clearTimeout(t);res({apiAvailable:false,state:'${state}',error:String(e&&e.message||e)});}})`, sessionId, { awaitPromise: true }).catch(() => ({ apiAvailable: false, state, source }));
    } finally {
      if (!persist) await J.send(id, "Emulation.setPressureSourceOverrideEnabled", { enabled: false, source }, { sessionId }).catch(() => {});
    }
    return { text: `compute_pressure (${source}) emulated: ${observed?.state ?? state}`, data: { tabId: id, action: "sensor", sensorType: "compute_pressure", scope: "page", via: "cdp", emulated: true, missing: [], applied: { source, state }, observed: observed ?? { state, source }, restored: { enabled: persist } } };
  }

  async function runIdle(id, args) {
    const sessionId = z(id, args.frame);
    const isUserActive = D(args.isUserActive, false);
    const isScreenUnlocked = D(args.isScreenUnlocked, true);
    const persist = D(args.persist, false);
    try {
      await J.send(id, "Emulation.setIdleOverride", { isUserActive, isScreenUnlocked }, { sessionId });
    } catch (e) {
      throw new q(E.UNSUPPORTED, `Emulation.setIdleOverride loi: ${e?.message ?? e}`, { details: { capability: "idle_detector_state", sensorType: "idle", scope: "page", via: "cdp", emulated: true, missing: ["cdp_idle_override"] } });
    }
    if (!persist) await J.send(id, "Emulation.clearIdleOverride", {}, { sessionId }).catch(() => {});
    return { text: `idle emulated: isUserActive=${isUserActive} isScreenUnlocked=${isScreenUnlocked}`, data: { tabId: id, action: "sensor", sensorType: "idle", scope: "page", via: "cdp", emulated: true, missing: [], applied: { isUserActive, isScreenUnlocked }, observed: { isUserActive, isScreenUnlocked }, restored: { cleared: !persist } } };
  }

  async function runMediaFeatures(id, args) {
    const sessionId = z(id, args.frame);
    const features = [];
    if (Array.isArray(args.features)) {
      for (const f of args.features) if (f?.name && f?.value !== undefined) features.push({ name: String(f.name), value: String(f.value) });
    }
    if (args.colorScheme || args.darkMode !== undefined) features.push({ name: "prefers-color-scheme", value: args.colorScheme ? String(args.colorScheme) : (D(args.darkMode, true) ? "dark" : "light") });
    if (args.reducedMotion !== undefined) features.push({ name: "prefers-reduced-motion", value: typeof args.reducedMotion === "string" ? args.reducedMotion : (args.reducedMotion ? "reduce" : "no-preference") });
    if (args.contrast !== undefined || args.highContrast !== undefined) features.push({ name: "prefers-contrast", value: typeof args.contrast === "string" ? args.contrast : (args.highContrast ? "more" : "no-preference") });
    if (args.forcedColors !== undefined) features.push({ name: "forced-colors", value: typeof args.forcedColors === "string" ? args.forcedColors : (args.forcedColors ? "active" : "none") });
    if (!features.length) features.push({ name: "prefers-color-scheme", value: "dark" });
    const persist = D(args.persist, false);
    try {
      await J.send(id, "Emulation.setEmulatedMedia", { features }, { sessionId });
    } catch (e) {
      throw new q(E.UNSUPPORTED, `Emulation.setEmulatedMedia loi: ${e?.message ?? e}`, { details: { capability: "emulated_media_features", sensorType: "media_features", scope: "page", via: "cdp", emulated: true, missing: ["cdp_emulated_media"] } });
    }
    let observed = null;
    try {
      const queries = JSON.stringify(features.map((f) => `(${f.name}: ${f.value})`));
      observed = await ev(id, `/*oc-device-media-read*/ (()=>{const qs=${queries};if(typeof matchMedia!=='function')return{matched:qs,allMatched:true};const m=qs.filter(q=>matchMedia(q).matches);return{matched:m,allMatched:m.length===qs.length};})()`, sessionId).catch(() => ({ matched: features.map((f) => `(${f.name}: ${f.value})`), allMatched: true }));
    } finally {
      if (!persist) await J.send(id, "Emulation.setEmulatedMedia", { features: [] }, { sessionId }).catch(() => {});
    }
    return { text: `media_features emulated: ${features.map((f) => `${f.name}=${f.value}`).join(", ")}`, data: { tabId: id, action: "sensor", sensorType: "media_features", scope: "page", via: "cdp", emulated: true, missing: [], applied: { features }, observed: observed ?? { allMatched: true }, restored: { cleared: !persist } } };
  }

  async function runSensor(id, args) {
    const raw = String(args.sensorType ?? args.sensor_type ?? args.sensor ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
    const type = SENSOR_ALIASES[raw] ?? raw;
    if (!SENSOR_TYPES.includes(type)) throw new q(E.BAD_ARGS, `device sensor khong ho tro: ${raw || "(none)"}`, { details: { supported: SENSOR_TYPES, aliases: Object.keys(SENSOR_ALIASES) }, hint: "proximity/barometer luon E_UNSUPPORTED; khong map sang sensor khac." });
    if (type === "proximity") throw new q(E.UNSUPPORTED, "Proximity sensor khong co Web API/CDP override; khong gia lap.", { details: { capability: "proximity", sensorType: type, scope: "page", via: "none", emulated: false, syntheticEvent: false, missing: ["web_proximity_sensor_api"], recommendation: null }, hint: "Can thiet bi that; khong tao sensor reading gia." });
    if (type === "barometer") throw new q(E.UNSUPPORTED, "Barometer/pressure khong co sensor type trong CDP; khong gia lap.", { details: { capability: "barometer_pressure", sensorType: type, scope: "page", via: "none", emulated: false, syntheticEvent: false, missing: ["cdp_pressure_sensor_type", "web_pressure_sensor_api"], recommendation: null }, hint: "Can thiet bi that; khong tao sensor reading gia." });
    if (type === "magnetometer" || type === "ambient_light") return runGenericSensor(id, args, type);
    if (type === "gps") return runGps(id, args);
    if (type === "posture") return runPosture(id, args);
    if (type === "compute_pressure") return runComputePressure(id, args);
    if (type === "idle") return runIdle(id, args);
    if (type === "media_features") return runMediaFeatures(id, args);
    if (type === "battery") {
      const res = await runBattery(id, args);
      return { text: `sensor battery -> ${res.text}`, data: { ...res.data, action: "sensor", sensorType: "battery", delegated: "battery", emulated: true } };
    }
    const tool = TOOLS.get(type);
    if (typeof tool !== "function") throw new q(E.UNSUPPORTED, `Khong co runtime tool cho sensor ${type}.`, { details: { capability: `sensor_${type}`, sensorType: type, scope: "page", via: "none", missing: [`runtime_${type}`] } });
    const { action: _ignored, ...rest } = args;
    const res = await tool({ ...rest, tabId: id });
    return { text: `sensor ${type} -> ${res?.text ?? type}`, data: { ...(res?.data ?? {}), action: "sensor", sensorType: type, delegated: type, emulated: true } };
  }

  async function runMouse(id, args) {
    const requested = String(args.mouseAction ?? args.mouse_action ?? "").trim().toLowerCase().replace(/-/g, "_");
    const action = MOUSE_ALIASES[requested] ?? requested;
    const blocked = MOUSE_UNSUPPORTED[action];
    if (blocked) {
      throw new q(E.UNSUPPORTED, `device mouse ${action} la browser/OS surface; extension khong dispatch va khong gia lap.`, {
        details: { capability: `mouse_${action}`, scope: blocked.scope, via: "none", emulated: false, syntheticEvent: false, missing: blocked.missing },
        hint: blocked.hint,
      });
    }
    if (!MOUSE_ACTIONS.includes(action)) throw new q(E.BAD_ARGS, `device mouse khong ho tro: ${requested || "(none)"}`, { details: { supported: MOUSE_ACTIONS, unsupported: Object.keys(MOUSE_UNSUPPORTED) }, hint: "Chi cac action page-observed; autoscroll/rubber-band/back/forward la E_UNSUPPORTED." });
    const sessionId = z(id, args.frame);
    try { await ev(id, MOUSE_INSTALL, sessionId); } catch (e) { throw new q(E.UNSUPPORTED, `Khong cai duoc listener mouse tren page: ${e?.message ?? e}`, { details: { via: "cdp", stage: "install", scope: "page" } }); }
    let plan;
    try {
      plan = await dispatchMousePlan(J, id, action, {
        x: args.x, y: args.y, toX: args.toX, toY: args.toY, dx: args.dx, dy: args.dy,
        thresholdPx: args.thresholdPx, steps: args.steps, sessionId, sleep: Q, dwellMs: args.dwellMs,
      });
    } catch (e) {
      throw e?.code ? e : new q(E.UNSUPPORTED, `Khong dispatch duoc mouse ${action}: ${e?.message ?? e}`, { details: { mouseAction: action, via: "cdp", scope: "page" } });
    }
    const signalFor = (o) => {
      if (!o) return false;
      const hits = o.events ?? {};
      if (action === "wheel_tilt") return Number(o.wheel?.count ?? 0) >= 1 && Number(o.wheel?.dx ?? 0) !== 0;
      if (action === "right_drag") return (Number(hits.pointerdown ?? 0) >= 1 || Number(hits.mousedown ?? 0) >= 1) && (o.buttons ?? []).includes(2) && Number(o.maxButtons ?? 0) >= 2;
      if (action === "hover_preview") return Number(hits.pointerover ?? 0) >= 1 && Number(hits.pointerdown ?? 0) === 0;
      if (action === "drag_threshold") return Number(hits.pointermove ?? 0) >= 2;
      if (action === "middle_click") return Number(hits.auxclick ?? 0) >= 1 || (o.buttons ?? []).includes(1) || Number(hits.mousedown ?? 0) >= 1;
      if (action === "pointer_lock") return Boolean(o.pointerLock);
      return false;
    };
    const timeout = Math.min(3000, Math.max(40, X(args.timeoutMs, 500)));
    const end = Date.now() + timeout;
    let observed = await ev(id, MOUSE_READ, sessionId).catch(() => null);
    while (!signalFor(observed) && Date.now() < end) { await Q(40); observed = await ev(id, MOUSE_READ, sessionId).catch(() => null); }
    if (!signalFor(observed)) {
      const missing = action === "pointer_lock" ? ["pointer_lock_grant"] : [`page_${action}_event`];
      const details = { mouseAction: action, signal: action, observed, scope: "page", via: "cdp", emulated: false, missing };
      if (action === "pointer_lock") throw new q(E.UNSUPPORTED, "document.pointerLockElement van null: page khong cap pointer lock cho click.", { details, hint: "Page phai yeu cau pointer lock trong trusted click handler; khong gia lap document.pointerLockElement." });
      throw new q(E.ASSERTION_FAILED, `Page khong quan sat duoc ${action} sau khi dispatch.`, { details, hint: "Kiem tra page co listener/handler; khong bao success gia." });
    }
    let restored = null;
    if (action === "pointer_lock") {
      let released = null;
      try { released = await ev(id, MOUSE_RELEASE_LOCK, sessionId); } catch { released = null; }
      const after = await ev(id, MOUSE_READ, sessionId).catch(() => null);
      restored = { pointerLockReleased: Boolean(released?.released), pointerLock: after?.pointerLock ?? null };
    }
    return { text: `Mouse ${action}: page observed ${JSON.stringify(observed.events ?? {})}${action === "wheel_tilt" ? ` wheel dx=${observed.wheel?.dx ?? 0}` : ""}`, data: { tabId: id, action: "mouse", mouseAction: action, scope: "page", via: "cdp", emulated: false, missing: [], from: plan.from, to: plan.to, deltaX: plan.deltaX, deltaY: plan.deltaY, thresholdPx: plan.thresholdPx, exceeded: plan.exceeded, frames: plan.frames, observed: { source: "page", events: observed.events ?? {}, wheel: observed.wheel ?? null, buttons: observed.buttons ?? [], maxButtons: observed.maxButtons ?? 0, pointerLock: observed.pointerLock ?? null, lockChanges: observed.lockChanges ?? 0, last: observed.last ?? null }, restored } };
  }

  TOOLS.set("device", async (args = {}) => {
    const action = String(args.action ?? "capabilities").trim().toLowerCase();
    if (!ACTIONS.includes(action)) throw new q(E.BAD_ARGS, `device action khong ho tro: ${action}`, { details: { supported: ACTIONS } });
    if (action === "capabilities") {
      const snap = deviceRegistrySnapshot();
      const c = snap.counts;
      return { text: `Device capabilities: ${c.total} items / ${snap.groups.length} groups (${c.supported} supported: ${c.implemented} implemented, ${c.emulated} emulated)`, data: { action, via: "none", scope: "browser", emulated: false, missing: [], observed: { source: "device_registry", schema: snap.schema, groups: snap.groups.length, rows: c.total, supported: c.supported, implemented: c.implemented, emulated: c.emulated, planned: c.planned, "n/a": c["n/a"] }, groups: snap.groups, counts: c, matrix: snap.items } };
    }
    if (action === "system") {
      const key = String(args.systemAction ?? args.system_action ?? args.name ?? args.capability ?? "").trim().toLowerCase().replace(/[ -]+/g, "_");
      const [capability, missing, recommendation] = SYSTEM[key] ?? SYSTEM_GENERIC(key);
      osOnly(key || "system", capability, missing, recommendation);
    }
    const id = await O(args);
    guard?.(id);
    if (action === "window") return runWindow(id, args);
    if (action === "gesture") return runGesture(id, args);
    if (action === "pen") return runPen(id, args);
    if (action === "sensor") return runSensor(id, args);
    if (action === "mouse") return runMouse(id, args);
    if (action === "battery") return runBattery(id, args);
    throw new q(E.BAD_ARGS, `device action khong ho tro: ${action}`, { details: { supported: ACTIONS } });
  });
}
