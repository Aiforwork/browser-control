// human-pointer lane: real CDP pointer path (no new dependency).
//
// Proves what the tool actually dispatched: curvature, monotonic progress,
// overshoot + correction, press -> move* -> release order with a buttons
// bitmask, measured dwell/leave, a non-empty text selection, and rejection of
// a fully occluded target before any mouse event leaves the extension.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { buildHumanPath, fitPathDuration, pickExitPoint, setLastCursor } from "../../lib/human.js";

const BOX = { x: 200, y: 150, w: 140, h: 40, cx: 270, cy: 170 };
const FREE = [{ free: true }, { free: true }, { free: true }, { free: true }, { free: true }];
const BLOCKED = [{ free: false }, { free: false }, { free: false }, { free: false }, { free: false }];

function setup({ occluded = false, selection = "Hello human" } = {}) {
  const chromeMock = createChromeMock({ tabs: [{ id: 1, title: "Pointer", url: "https://pointer.test/", active: true, windowId: 10 }] });
  const mouse = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      mouse.push({ ...params, at: Date.now() });
      return {};
    }
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 4242 } };
    if (method === "Runtime.releaseObject") return {};
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.startsWith("document.querySelector(")) return { result: { objectId: "obj:sel" } };
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      if (expr.includes("window.getSelection")) return { result: { value: selection } };
      return { result: { value: null } };
    }
    if (method === "Runtime.callFunctionOn") {
      const body = String(params.functionDeclaration ?? "");
      // Order matters: the actionability probe also contains getBoundingClientRect.
      if (body.includes("elementsFromPoint")) {
        return {
          result: {
            value: {
              found: true,
              w: BOX.w,
              h: BOX.h,
              x: BOX.x,
              y: BOX.y,
              style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
              hitTest: occluded ? BLOCKED : FREE,
              blocker: occluded ? { tag: "div", id: "overlay" } : null,
            },
          },
        };
      }
      if (body.includes("getClientRects")) return { result: { value: { ax: 210, ay: 168, bx: 420, by: 168 } } };
      if (body.includes("setSelectionRange")) return { result: { value: { text: selection, length: selection.length, kind: "input" } } };
      if (body.includes("getBoundingClientRect")) return { result: { value: { ...BOX } } };
      if (body.includes("el.blur")) return { result: { value: { ok: true } } };
      if (body.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, mouse, chrome: chromeMock, call: (name, args) => TOOLS.get(name)(args) };
}

// Resizable card: the mouseMoved frames between press and release grow the
// box exactly by the pointer delta, which is the page-observed resize signal
// drag_handle must prove. `accept:false` simulates a page with no handle there.
function setupResize({ accept = true } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Resize", url: "https://resize.test/", active: true, windowId: 10 }] });
  const mouse = [];
  const box = { x: 200, y: 150, w: 220, h: 160 };
  let start = null;
  let maxDx = 0;
  let maxDy = 0;
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      mouse.push({ ...params, at: Date.now() });
      if (params.type === "mousePressed") {
        start = { x: Number(params.x), y: Number(params.y) };
        maxDx = 0;
        maxDy = 0;
      } else if (params.type === "mouseMoved" && params.buttons === 1 && start) {
        maxDx = Math.max(maxDx, Number(params.x) - start.x);
        maxDy = Math.max(maxDy, Number(params.y) - start.y);
        if (accept) {
          box.w = 220 + maxDx;
          box.h = 160 + maxDy;
        }
      } else if (params.type === "mouseReleased") {
        start = null;
      }
      return {};
    }
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 4242 } };
    if (method === "Runtime.releaseObject") return {};
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.startsWith("document.querySelector(")) return { result: { objectId: "obj:sel" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      return { result: { value: null } };
    }
    if (method === "Runtime.callFunctionOn") {
      const body = String(params.functionDeclaration ?? "");
      if (body.includes("elementsFromPoint")) return { result: { value: { found: true, ...box, style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" }, hitTest: FREE, blocker: null } } };
      if (body.includes("getBoundingClientRect")) return { result: { value: { ...box, cx: box.x + box.w / 2, cy: box.y + box.h / 2 } } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, mouse, box, call: (name, args) => TOOLS.get(name)(args) };
}

// Exit-intent page: the mock only reports a native mouseleave when a CDP
// mouseMoved actually left the viewport (y<0). `fire:false` models a page that
// swallows the event; `rejectNegative:true` models a CDP host that clamps it.
function setupExit({ fire = true, popup = false, rejectNegative = false } = {}) {
  const chromeMock = createChromeMock({ tabs: [{ id: 1, title: "Exit", url: "https://exit.test/", active: true, windowId: 10 }] });
  const mouse = [];
  let lastY = 100;
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      mouse.push({ ...params, at: Date.now() });
      if (Number(params.y) < 0 && rejectNegative) throw new Error("Invalid parameters: y must be >= 0");
      lastY = Number(params.y);
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("addEventListener")) return { result: { value: { installed: true } } };
      if (expr.includes("__occExitIntent")) {
        const left = fire && lastY < 0;
        return {
          result: {
            value: {
              installed: true,
              events: left ? [{ type: "mouseleave", relatedTarget: null, relatedTargetNull: true, clientX: 400, clientY: -8, isTrusted: true, at: Date.now() }] : [],
              popup: left && popup ? { tag: "DIV", role: "dialog" } : null,
            },
          },
        };
      }
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, mouse, chrome: chromeMock, call: (name, args) => TOOLS.get(name)(args) };
}

// Sensor emulation page: CDP readings are only accepted when the browser
// actually delivers devicemotion/deviceorientation. `deliver:false` models a
// page that observes nothing; `available:false` models a host without sensor
// override. No page event is ever synthesized by the tool.
// W3C DeviceOrientation quaternion -> alpha/beta/gamma. The page-side sensor
// fusion reports euler angles; the fixture derives them from the CDP quaternion
// so the test proves the tool sent the documented reading, not a raw object.
function quatToEuler(q) {
  if (!q) return null;
  const { x = 0, y = 0, z = 0, w = 1 } = q;
  const deg = (r) => (r * 180) / Math.PI;
  const alpha = Math.atan2(2 * (z * y + w * x), 1 - 2 * (y * y + x * x));
  const beta = Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - x * z))));
  const gamma = Math.atan2(2 * (w * z + y * x), 1 - 2 * (z * z + y * y));
  return { alpha: deg(alpha), beta: deg(beta), gamma: deg(gamma) };
}

function setupSensor({ deliver = true, available = true, pageFallback = true, pageReject = null } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Sensors", url: "https://sensors.test/", active: true, windowId: 10 }] });
  const state = { enabled: new Set(), motion: 0, orientation: 0, lastMotion: null, lastOrientation: null, enableCalls: [], readings: [] };
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Emulation.setSensorOverrideEnabled") {
      state.enableCalls.push({ ...params });
      if (!available) throw new Error("Emulation.setSensorOverrideEnabled is not available");
      if (params.enabled === false) state.enabled.delete(params.type);
      else state.enabled.add(params.type);
      return {};
    }
    if (method === "Page.setDeviceOrientationOverride") {
      if (pageReject) throw new Error(pageReject);
      state.orientation += pageFallback ? 1 : 0;
      state.lastOrientation = { alpha: Number(params.alpha ?? 0), beta: Number(params.beta ?? 0), gamma: Number(params.gamma ?? 0), absolute: false, isTrusted: true };
      return {};
    }
    if (method === "Page.clearDeviceOrientationOverride") return {};
    if (method === "Emulation.setSensorOverrideReadings") {
      state.readings.push({ type: params.type, reading: params.reading });
      const r = params.reading ?? {};
      if (deliver && params.type === "accelerometer") {
        state.motion += 1;
        const xyz = r.xyz ?? r;
        state.lastMotion = { x: Number(xyz.x ?? 0), y: Number(xyz.y ?? 0), z: Number(xyz.z ?? 0), isTrusted: true };
      }
      if (deliver && (params.type === "absolute-orientation" || params.type === "relative-orientation")) {
        const euler = quatToEuler(r.quaternion) ?? { alpha: Number(r.alpha ?? 0), beta: Number(r.beta ?? 0), gamma: Number(r.gamma ?? 0) };
        state.orientation += 1;
        state.lastOrientation = { ...euler, absolute: Boolean(r.absolute), isTrusted: true };
      }
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("addEventListener")) return { result: { value: { installed: true } } };
      if (expr.includes("__occSensor")) return { result: { value: { installed: true, motion: state.motion, orientation: state.orientation, lastMotion: state.lastMotion, lastOrientation: state.lastOrientation } } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { state, cdp, call: (name, args) => TOOLS.get(name)(args) };
}

// Permission page: chrome.contentSettings is stubbed and recorded. The grant
// only becomes visible when governance (storage) and allow:true are both set.
function setupPermission({ governance = false, available = true } = {}) {
  const chromeMock = createChromeMock({
    tabs: [{ id: 1, title: "Perm", url: "https://perm.test/page", active: true, windowId: 10 }],
    storage: governance ? { humanPermissionsAllowed: true } : {},
  });
  const sets = [];
  const settings = { camera: "ask", microphone: "ask" };
  for (const name of ["camera", "microphone"]) {
    chromeMock.chrome.contentSettings[name] = {
      set: async (o) => { sets.push({ name, ...o }); settings[name] = o.setting; },
      get: async () => ({ setting: settings[name] }),
    };
  }
  if (!available) {
    delete chromeMock.chrome.contentSettings.camera;
    delete chromeMock.chrome.contentSettings.microphone;
  }
  const cdp = new FakeCdp(() => ({}));
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { sets, settings, call: (name, args) => TOOLS.get(name)(args) };
}

const moves = (mouse) => mouse.filter((e) => e.type === "mouseMoved");
const project = (p, from, dir) => (p.x - from.x) * dir.x + (p.y - from.y) * dir.y;

// The projection along the from->to axis must be unimodal: it rises (with
// overshoot when the transit is long), peaks, then comes back onto the target.
function assertApproachThenCorrection(sent, from, to) {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const dir = { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
  const proj = sent.map((p) => project(p, from, dir));
  let peak = 0;
  for (let i = 1; i < proj.length; i++) if (proj[i] > proj[peak]) peak = i;
  for (let i = 1; i <= peak; i++) {
    assert.ok(proj[i] >= proj[i - 1] - 1, `approach step ${i} moved backwards (${proj[i].toFixed(1)} < ${proj[i - 1].toFixed(1)})`);
  }
  for (let i = peak + 1; i < proj.length; i++) {
    assert.ok(proj[i] <= proj[i - 1] + 1, `correction step ${i} must come back toward the target (${proj[i].toFixed(1)} > ${proj[i - 1].toFixed(1)})`);
  }
  assert.equal(Math.round(proj.at(-1)), Math.round(len), "the path must end on the target projection");
  return { len, dir, peak, beyond: proj.filter((p) => p > len + 1).length };
}

test("P1.1: mouse_move dispatches a curved, monotonic path with dtMs > 0 and a measured duration", async () => {
  const { mouse, call } = setup();
  const res = await call("mouse_move", { tabId: 1, x: 620, y: 380, durationMs: 90 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  const sent = moves(mouse);
  assert.ok(sent.length >= 8, `expected a multi-point path, got ${sent.length}`);
  assert.equal(res.data.points, sent.length);

  const from = res.data.human.from;
  const to = res.data.human.to;
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const dir = { x: (to.x - from.x) / len, y: (to.y - from.y) / len };
  // Curvature: at least one point leaves the straight from->to line.
  const lateral = Math.max(...sent.map((p) => Math.abs((p.x - from.x) * -dir.y + (p.y - from.y) * dir.x)));
  assert.ok(lateral > 2, `path must curve, max lateral=${lateral.toFixed(1)}`);
  // Monotonic approach (rounding tolerance), then correction when it overshoots.
  assertApproachThenCorrection(sent, from, to);
  // Every point carried a positive dt and the total matches the measured clock.
  assert.ok(res.data.minDtMs >= 1, "every point must have dtMs > 0");
  assert.ok(res.data.measuredMs > 0);
  assert.ok(res.data.measuredMs >= res.data.intendedMs * 0.6, `measured ${res.data.measuredMs} vs intended ${res.data.intendedMs}`);
  const span = sent.at(-1).at - sent[0].at;
  assert.ok(span >= res.data.intendedMs * 0.6, `dispatch span ${span}ms must reflect the intended ${res.data.intendedMs}ms`);
  assert.deepEqual({ x: sent.at(-1).x, y: sent.at(-1).y }, { x: to.x, y: to.y });
});

test("P1.2: a transit longer than 260px overshoots, then corrects back onto the target", async () => {
  const { mouse, call } = setup();
  const res = await call("mouse_move", { tabId: 1, x: 1000, y: 700, windMouse: false, durationMs: 60 });
  const sent = moves(mouse);
  const from = res.data.human.from;
  const to = { x: 1000, y: 700 };
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  assert.ok(len > 260, `fixture must exceed the 260px overshoot threshold, got ${Math.round(len)}`);
  const shape = assertApproachThenCorrection(sent, from, to);
  assert.ok(shape.beyond >= 1, "expected at least one point past the target");
  assert.deepEqual({ x: sent.at(-1).x, y: sent.at(-1).y }, to);
});

test("P1.3: drag is mousePressed -> >=4 mouseMoved with buttons=1 -> mouseReleased", async () => {
  const { mouse, call } = setup();
  const res = await call("drag", { tabId: 1, from: { x: 240, y: 160 }, to: { x: 520, y: 360 }, durationMs: 40 });
  assert.equal(res.data.via, "cdp");
  const pressed = mouse.findIndex((e) => e.type === "mousePressed");
  const released = mouse.findIndex((e) => e.type === "mouseReleased");
  assert.ok(pressed === 0, "the press must be the first pointer event");
  assert.ok(released > pressed, "release must follow the move trail");
  assert.deepEqual(
    mouse.slice(pressed, released + 1).map((e) => e.type),
    ["mousePressed", ...Array(released - pressed - 1).fill("mouseMoved"), "mouseReleased"],
  );
  assert.ok(mouse.slice(pressed, released).every((e) => e.buttons === 1), "press and every move keep buttons=1");
  assert.equal(mouse[released].buttons, 0, "release clears the buttons bitmask");
  assert.ok(res.data.points >= 4, `expected >=4 move points, got ${res.data.points}`);
  assert.ok(res.data.measuredMs > 0);
  assert.deepEqual({ x: mouse[released].x, y: mouse[released].y }, { x: 520, y: 360 });
});

test("P1.3b: drag shift=true carries the Shift modifier on every pointer event", async () => {
  const { mouse, call } = setup();
  const res = await call("drag", { tabId: 1, from: { x: 240, y: 160 }, to: { x: 520, y: 360 }, durationMs: 40, shift: true });
  assert.equal(res.data.modifiers & 8, 8);
  const pointerEvents = mouse.filter((e) => ["mousePressed", "mouseMoved", "mouseReleased"].includes(e.type));
  assert.ok(pointerEvents.length >= 4);
  assert.ok(pointerEvents.every((e) => (e.modifiers & 8) === 8), "Shift must reach page pointer events");
});

test("P1.4: hover waits dwellMs (measured), then leaves the target when leaveAfter is set", async () => {
  const { mouse, call } = setup();
  const res = await call("hover", { tabId: 1, x: 500, y: 400, dwellMs: 40, leaveAfter: true });
  assert.equal(res.data.via, "cdp");
  assert.ok(res.data.dwellMs >= 32, `measured dwell ${res.data.dwellMs}ms must be close to 40ms`);
  assert.ok(res.data.leftAfter, "leftAfter evidence must be reported");
  const sent = moves(mouse);
  assert.ok(sent.length >= 2, "one move onto the target plus one move away");
  assert.deepEqual({ x: sent[0].x, y: sent[0].y }, { x: 500, y: 400 });
  const away = sent.at(-1);
  assert.ok(Math.hypot(away.x - 500, away.y - 400) > 120, "the pointer must end far from the hover point");
  assert.deepEqual({ x: res.data.leftAfter.x, y: res.data.leftAfter.y }, { x: away.x, y: away.y });
});

test("P1.5: mouse_out parks the pointer outside the box and can blur the element", async () => {
  const { mouse, call } = setup();
  const res = await call("mouse_out", { tabId: 1, selector: "#field", blur: true });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.blurred, true);
  const away = moves(mouse).at(-1);
  const inside = away.x >= BOX.x && away.x <= BOX.x + BOX.w && away.y >= BOX.y && away.y <= BOX.y + BOX.h;
  assert.equal(inside, false, `exit point (${away.x},${away.y}) must be outside the target box`);
});

test("P1.6: select_text performs a real drag selection and asserts it is non-empty", async () => {
  const { mouse, call } = setup({ selection: "Hello human" });
  const res = await call("select_text", { tabId: 1, selector: "#quote", durationMs: 40 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.text, "Hello human");
  assert.ok(res.data.length > 0);
  const sent = moves(mouse);
  assert.ok(sent.length >= 6, `expected a drag trail, got ${sent.length}`);
  const press = mouse.find((e) => e.type === "mousePressed");
  assert.deepEqual({ x: press.x, y: press.y }, { x: 210, y: 168 }, "starts at the first text rect");
  assert.deepEqual({ x: sent.at(-1).x, y: sent.at(-1).y }, { x: res.data.focus.x, y: res.data.focus.y });
});

test("P1.7: a fully occluded target is rejected before any pointer event", async () => {
  const { mouse, call } = setup({ occluded: true });
  const err = await call("mouse_move", { tabId: 1, selector: "#blocked", durationMs: 20 }).then(() => null, (e) => e);
  assert.ok(err, "an occluded target must throw");
  assert.equal(err.code, "E_NOT_INTERACTIVE");
  assert.equal(err.details.reason, "occluded");
  assert.equal(err.details.blocker.id, "overlay");
  assert.equal(mouse.length, 0, "no mouse event may be dispatched at an occluded target");
});

const DND_ENTRIES = [
  { backendNodeId: 6001, role: "button", name: "Card" },
  { backendNodeId: 6002, role: "listitem", name: "Lane" },
];
function setupDnd({ accepted = true } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "DnD", url: "https://dnd.test/", active: true, windowId: 10 }] });
  const mouse = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") { mouse.push({ ...params }); return {}; }
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 6001 } };
    if (method === "Runtime.releaseObject") return {};
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      return { result: { value: null } };
    }
    if (method === "Runtime.callFunctionOn") {
      const body = String(params.functionDeclaration ?? "");
      if (body.includes("elementsFromPoint")) {
        return { result: { value: { found: true, w: 120, h: 40, x: 200, y: 160, style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" }, hitTest: FREE, blocker: null } } };
      }
      if (body.includes("getBoundingClientRect")) return { result: { value: { x: 200, y: 160, w: 120, h: 40, cx: 260, cy: 180 } } };
      if (body.includes("DragEvent")) {
        return { result: { value: accepted
          ? { ok: true, accepted: true, draggable: true, targetDraggable: true, events: { dragstart: false, dragenter: false, dragover: true, drop: true, dragend: false }, dataTypes: ["text/plain"] }
          : { ok: true, accepted: false, draggable: false, events: { dragover: false, drop: false }, dataTypes: [] } } };
      }
      return { result: { value: null } };
    }
    return {};
  });
  const store = new SnapshotStore();
  store.set(undefined, 1, { entries: DND_ENTRIES.map((entry) => ({ ...entry })) });
  registerTools({}, cdp, { store, getConfig: () => ({}) });
  return { mouse, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

test("P1.9: drag_and_drop proves HTML5 DnD and reports via=dom + applied evidence", async () => {
  const { mouse, call } = setupDnd();
  const res = await call("drag_and_drop", { ref: "e6001", dragTo: "e6002", text: "lane" });
  assert.equal(res.data.via, "dom");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.applied.accepted, true);
  assert.equal(res.data.applied.drop, true);
  assert.deepEqual(res.data.applied.dataTypes, ["text/plain"]);
  assert.equal(res.data.source.ref, "e6001");
  assert.equal(res.data.target.ref, "e6002");
  assert.equal(mouse.length, 0, "HTML5 DnD must not emit mouse events");
});

test("P1.10: a page that rejects dragover/drop is E_UNSUPPORTED, never a silent success", async () => {
  const { call } = setupDnd({ accepted: false });
  const err = await call("drag_and_drop", { ref: "e6001", dragTo: "e6002" }).then(() => null, (e) => e);
  assert.ok(err, "rejected drop must throw");
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.equal(err.details.stage, "dragover");
});

test("P1.11: html5:false is the documented mouse alias of drag and says so", async () => {
  const { mouse, call } = setupDnd();
  const res = await call("drag_and_drop", { ref: "e6001", dragTo: "e6002", html5: false, durationMs: 20 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.aliasOf, "drag");
  assert.equal(res.data.applied.moved, true);
  assert.ok(mouse.some((e) => e.type === "mousePressed"), "alias must drive the trusted mouse path");
});

test("P1.8: path helpers keep dt > 0, honour durationMs exactly, and park outside the target", () => {
  const path = buildHumanPath({ x: 0, y: 0 }, { x: 400, y: 300 }, { windMouse: false, steps: 8, jitter: 0 });
  assert.ok(path.length >= 8);
  assert.ok(path.every((p) => p.dtMs > 0), "buildHumanPath must never emit dtMs <= 0");
  assert.deepEqual({ x: path.at(-1).x, y: path.at(-1).y }, { x: 400, y: 300 });
  const fitted = fitPathDuration(path.map((p) => ({ ...p })), 100);
  assert.equal(fitted.reduce((n, p) => n + p.dtMs, 0), 100);

  const box = { x: 100, y: 100, w: 200, h: 100 };
  const exit = pickExitPoint(box, { w: 1280, h: 800 });
  const inside = exit.x >= box.x && exit.x <= box.x + box.w && exit.y >= box.y && exit.y <= box.y + box.h;
  assert.equal(inside, false);
  assert.deepEqual(pickExitPoint(box, { w: 1280, h: 800 }, { x: 12, y: 34 }), { x: 12, y: 34 });
});

// ---------------------------------------------------------------- wave3 L2
function setupSelection({ caret = 5, appliedCaret = null, selected = "hello world", selectionState = null, tabOrder = null } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Sel", url: "https://sel.test/", active: true, windowId: 10 }] });
  const mouse = [];
  let tabIndex = 0;
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchMouseEvent") { mouse.push({ ...params }); return {}; }
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 7001 } };
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "Runtime.releaseObject") return {};
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      if (expr.includes("rangeCount")) return { result: { value: selected === null ? { text: "", length: 0, rangeCount: 0, isCollapsed: true } : { text: selected.slice(0, 4000), length: selected.length, rangeCount: 1, isCollapsed: false } } };
      if (expr.includes("document.activeElement")) {
        if (!tabOrder) return { result: { value: { tag: "BODY", id: null, role: null, name: "", text: "", inside: true, visible: true } } };
        return { result: { value: tabOrder[Math.min(tabIndex++, tabOrder.length - 1)] } };
      }
      return { result: { value: null } };
    }
    if (method === "Runtime.callFunctionOn") {
      const body = String(params.functionDeclaration ?? "");
      if (body.includes("elementsFromPoint")) return { result: { value: { found: true, w: 300, h: 80, x: 200, y: 150, style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" }, hitTest: FREE, blocker: null } } };
      if (body.includes("setSelectionRange")) return { result: { value: { ok: true, start: 0, end: 0 } } };
      if (body.includes("createTreeWalker")) return { result: { value: { x: 210, y: 168, height: 20, width: 0, offset: caret, found: true } } };
      if (body.includes("const type = tag === 'input'")) return { result: { value: { tag: "input", type: "text", contentEditable: false, disabled: false, readOnly: false, multiple: false, checked: null, hasValue: true, value: "hello world", editable: true, options: null, draggable: false } } };
      if (body.includes("selectionStart") && body.includes("focused")) return { result: { value: selectionState ?? { focused: true, selectionStart: appliedCaret === null ? caret : appliedCaret, selectionEnd: appliedCaret === null ? caret : appliedCaret, selectionText: "", activeTag: "DIV", activeId: "editor" } } };
      if (body.includes("setSelectionRange")) return { result: { value: { ok: true, start: 0, end: 0 } } };
      if (body.includes("getBoundingClientRect")) return { result: { value: { x: 200, y: 150, w: 300, h: 80, cx: 350, cy: 190 } } };
      return { result: { value: null } };
    }
    return {};
  });
  const store = new SnapshotStore();
  store.set(undefined, 1, { entries: [{ backendNodeId: 7001, role: "textbox", name: "Editor" }] });
  registerTools({}, cdp, { store, getConfig: () => ({}) });
  return { cdp, mouse, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

test("P1.12: place_caret clicks the Range rect and proves selectionStart", async () => {
  const { mouse, call } = setupSelection({ caret: 5 });
  const res = await call("place_caret", { ref: "e7001", offset: 5, human: false });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.offset, 5);
  assert.equal(res.data.applied, 5);
  const press = mouse.find((e) => e.type === "mousePressed");
  const release = mouse.find((e) => e.type === "mouseReleased");
  assert.deepEqual({ x: press.x, y: press.y }, { x: 210, y: 168 }, "click lands on the measured caret rect");
  assert.deepEqual({ x: release.x, y: release.y }, { x: 210, y: 168 });
});

test("P1.13: place_caret rejects a page caret that differs from the requested offset", async () => {
  const { call } = setupSelection({ caret: 5, appliedCaret: 4 });
  const err = await call("place_caret", { ref: "e7001", offset: 5, human: false }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_ASSERTION_FAILED");
  assert.equal(err.details.applied, 4);
});

test("P1.14: marquee drags a rubber band and requires a non-empty page selection", async () => {
  const { mouse, call } = setupSelection({ selected: "hello world" });
  const res = await call("marquee", { from: { x: 220, y: 170 }, to: { x: 420, y: 190 }, durationMs: 40 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.applied.length, 11);
  assert.ok(mouse.filter((e) => e.type === "mouseMoved").length >= 8, "marquee needs a real drag trail");
  const empty = setupSelection({ selected: null });
  await assert.rejects(() => empty.call("marquee", { from: { x: 220, y: 170 }, to: { x: 420, y: 190 }, durationMs: 40 }), (e) => e.code === "E_ASSERTION_FAILED");
});

test("P1.15: select_range extends a caret with trusted Shift+Arrow and proves the range", async () => {
  const { cdp, call } = setupSelection({ selectionState: { focused: true, selectionStart: 0, selectionEnd: 3, selectionText: "Hel", activeTag: "INPUT", activeId: "q" } });
  const res = await call("select_range", { ref: "e7001", start: 0, end: 3, human: false });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, "caret_set_via_dom");
  assert.deepEqual(res.data.applied, { start: 0, end: 3, text: "Hel" });
  const arrows = cdp.callsOf("Input.dispatchKeyEvent").filter((c) => c.params.key === "ArrowRight" && (c.params.type === "keyDown" || c.params.type === "rawKeyDown"));
  assert.equal(arrows.length, 3, "one Shift+ArrowRight per selected character");
  assert.ok(arrows.every((c) => (c.params.modifiers & 8) === 8), "every arrow carries the Shift modifier");
});

test("P1.16: select_range rejects a page range that does not match the request", async () => {
  const { call } = setupSelection({ selectionState: { focused: true, selectionStart: 0, selectionEnd: 1, selectionText: "H", activeTag: "INPUT", activeId: "q" } });
  const err = await call("select_range", { ref: "e7001", start: 0, end: 3, human: false }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_ASSERTION_FAILED");
  assert.equal(err.details.applied.end, 1);
});

test("P1.17: tab_order reports each focused element and whether focus stays inside a container", async () => {
  const { cdp, call } = setupSelection({ tabOrder: [
    { tag: "INPUT", id: "a", role: null, name: "A", text: "", inside: true, visible: true },
    { tag: "INPUT", id: "b", role: null, name: "B", text: "", inside: true, visible: true },
    { tag: "BUTTON", id: "submit", role: null, name: "", text: "Go", inside: false, visible: true },
  ] });
  const res = await call("tab_order", { tabId: 1, count: 3, container: "#form" });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.sequence.length, 3);
  assert.equal(res.data.trapped, false, "focus left the container on the third Tab");
  assert.equal(cdp.callsOf("Input.dispatchKeyEvent").filter((c) => c.params.key === "Tab" && (c.params.type === "keyDown" || c.params.type === "rawKeyDown")).length, 3);
});

test("P1.18: double click sends two press/release pairs with a pointer entry between them", async () => {
  const { mouse, call } = setup();
  const res = await call("click", { tabId: 1, selector: "#btn", clickCount: 2, human: false });
  assert.equal(res.data.via, "cdp");
  const events = mouse.map((e) => e.type);
  const press1 = events.indexOf("mousePressed");
  const release1 = events.indexOf("mouseReleased");
  const press2 = events.indexOf("mousePressed", press1 + 1);
  const release2 = events.indexOf("mouseReleased", press2 + 1);
  assert.ok(press1 >= 0 && release1 > press1 && press2 > release1 && release2 > press2, `bad pair order: ${events.join(",")}`);
  assert.deepEqual([mouse[press1].clickCount, mouse[press2].clickCount], [1, 2]);
  assert.ok(mouse.slice(release1 + 1, press2).some((e) => e.type === "mouseMoved"), "a pointer entry move sits between the pairs");
  assert.equal(res.data.pairs, 2);
  assert.equal(res.data.entryMoves, 1);
});


// ---------------------------------------------------------------- wave3B K
import { pathKinematics, fittsFit, hoverJitter, keystrokeMetrics, hoverIntentMs } from "../../lib/human/kinematics.mjs";

test("K1: pathKinematics measures curvature, velocity, acceleration/jerk, sub-movements and overshoot", () => {
  const pts = [];
  for (let i = 0; i <= 12; i++) pts.push({ x: i * 40, y: 100 + Math.sin(i / 2) * 8, t: i * 16 });
  pts.push({ x: 500, y: 101, t: 208 }); // overshoot past x=480
  pts.push({ x: 480, y: 100, t: 224 }); // correction back onto the end
  const m = pathKinematics(pts);
  assert.equal(m.samples, 15);
  assert.ok(m.efficiency > 0.85 && m.efficiency <= 1, `efficiency ${m.efficiency}`);
  assert.ok(m.curvature > 0, "curved path must report curvature");
  assert.ok(m.peakVelocity > 0 && m.velocity.count >= 10);
  assert.ok(m.acceleration.count > 0 && m.jerk.count > 0);
  assert.ok(m.subMovements >= 1);
  assert.ok(m.overshoot.maxPx > 1, `overshoot ${m.overshoot.maxPx}`);
  assert.equal(m.overshoot.corrected, true);
  assert.deepEqual(m.endpoints.last, { x: 480, y: 100 });
});

test("K2: a straight move has efficiency 1 and no overshoot", () => {
  const m = pathKinematics([{ x: 0, y: 0, t: 0 }, { x: 100, y: 0, t: 50 }, { x: 200, y: 0, t: 100 }]);
  assert.equal(m.efficiency, 1);
  assert.equal(m.curvature, 0);
  assert.equal(m.overshoot.corrected, false);
});

test("K3: fittsFit recovers a positive slope from observed durations", () => {
  const fit = fittsFit([{ distance: 200, width: 40, duration: 300 }, { distance: 400, width: 40, duration: 380 }, { distance: 800, width: 40, duration: 460 }]);
  assert.equal(fit.samples, 3);
  assert.ok(fit.b > 0, `b=${fit.b}`);
  assert.ok(fit.r2 > 0.99, `r2=${fit.r2}`);
  assert.equal(fittsFit([{ distance: 100, width: 20, duration: 200 }]).reason, "need_at_least_2_samples");
});

test("K4: hoverJitter recognises 0.5-3px jitter with direction changes and <1px drift", () => {
  const base = [{ x: 300, y: 200, t: 0 }, { x: 301.4, y: 200, t: 30 }, { x: 299.2, y: 200, t: 60 }, { x: 300.8, y: 200, t: 90 }, { x: 299.6, y: 200, t: 120 }, { x: 300.2, y: 200, t: 150 }];
  const j = hoverJitter(base);
  assert.ok(j.amplitude >= 0.5 && j.amplitude <= 3, `amplitude ${j.amplitude}`);
  assert.ok(j.directionChanges >= 3, `changes ${j.directionChanges}`);
  assert.ok(j.netDrift < 1, `drift ${j.netDrift}`);
  assert.equal(j.isJitter, true);
  assert.equal(hoverIntentMs({ enterAt: 1000, commitAt: 1120 }), 120);
  assert.equal(hoverIntentMs({ enterAt: 1200, commitAt: 1000 }), null);
});

test("K5: keystrokeMetrics derives dwell/flight, cadence and correction rate from timestamps", () => {
  const m = keystrokeMetrics([
    { type: "keydown", key: "a", timeStamp: 0 }, { type: "keyup", key: "a", timeStamp: 60 },
    { type: "keydown", key: "b", timeStamp: 100 }, { type: "keyup", key: "b", timeStamp: 155 },
    { type: "keydown", key: "Backspace", timeStamp: 200 }, { type: "keyup", key: "Backspace", timeStamp: 240 },
    { type: "keydown", key: "c", timeStamp: 300 }, { type: "keyup", key: "c", timeStamp: 340 },
  ]);
  assert.equal(m.keys, 4);
  assert.equal(m.dwell.count, 4);
  assert.equal(m.flight.count, 3);
  assert.equal(m.backspaces, 1);
  assert.equal(m.correctionRate, 0.25);
  assert.ok(m.cadenceKeysPerSec > 0);
  assert.equal(m.durationMs, 340);
});

// ---------------------------------------------------------------- wave3B wiring
function setupKinematics({ events = [] } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Kin", url: "https://kin.test/", active: true, windowId: 10 }] });
  const mouse = [];
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchMouseEvent") { mouse.push({ ...params }); return {}; }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("__ocMoveRec")) {
        if (expr.includes("events.slice")) return { result: { value: { ok: true, events } } };
        return { result: { value: { ok: true } } };
      }
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  setLastCursor(1, { x: 100, y: 100 });
  return { mouse, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

const PAGE_MOVE = [
  { type: "move", x: 100, y: 100, timeStamp: 1000 },
  { type: "move", x: 180, y: 120, timeStamp: 1040 },
  { type: "move", x: 260, y: 160, timeStamp: 1080 },
  { type: "move", x: 340, y: 200, timeStamp: 1120 },
  { type: "move", x: 400, y: 220, timeStamp: 1160 },
];

test("K6: mouse_move reports page-sourced kinematics with sample counts", async () => {
  const { call } = setupKinematics({ events: PAGE_MOVE });
  const res = await call("mouse_move", { x: 400, y: 220, human: true, durationMs: 60 });
  assert.equal(res.data.metrics.source, "page");
  assert.equal(res.data.metrics.samples, PAGE_MOVE.length);
  assert.ok(res.data.metrics.efficiency > 0.85, `efficiency ${res.data.metrics.efficiency}`);
  assert.ok(res.data.metrics.peakVelocity > 0);
  assert.ok(res.data.metrics.velocity.count >= 4);
  assert.equal(res.data.metrics.endpoints.last.x, 400);
});

test("K7: hover intent + jitter are measured from page events, not planned only", async () => {
  const jitter = [
    { type: "move", x: 401, y: 200, timeStamp: 2000 },
    { type: "move", x: 399, y: 201, timeStamp: 2030 },
    { type: "move", x: 401, y: 200, timeStamp: 2060 },
    { type: "move", x: 399.4, y: 200, timeStamp: 2090 },
    { type: "move", x: 400.2, y: 200, timeStamp: 2120 },
  ];
  const { call } = setupKinematics({ events: jitter });
  const res = await call("hover", { x: 400, y: 200, human: true, dwellMs: 120, hoverIntent: true, intentMs: 30 });
  assert.equal(res.data.metrics.pointer.source, "page");
  assert.equal(res.data.metrics.hoverJitter.source, "page");
  assert.equal(res.data.metrics.hoverJitter.isJitter, true);
  assert.ok(res.data.metrics.hoverIntent.intentMs >= 20, `intent ${res.data.metrics.hoverIntent.intentMs}`);
});

test("K8: exit_intent requires a real native mouseleave, never a fake claim", async () => {
  // Canonical runtime is the A-side implementation: passive page listeners plus
  // a native mouseleave with relatedTarget=null after the pointer crosses y<0.
  // K's duplicate registration was folded into it (one TOOLS.set, A evidence).
  const ok = setupExit();
  const res = await ok.call("exit_intent", { tabId: 1, x: 400 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.observed.mouseleave.type, "mouseleave");
  assert.equal(res.data.observed.mouseleave.relatedTargetNull, true);
  assert.equal(res.data.observed.mouseleave.isTrusted, true);
  assert.ok(ok.mouse.at(-1).y < 0, "the pointer must really move above the viewport");
  assert.ok(ok.mouse.some((e) => e.y === 0), "the pointer crosses the top edge before leaving");
  const none = setupExit({ fire: false });
  const err = await none.call("exit_intent", { tabId: 1, x: 400, timeoutMs: 120 }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_ASSERTION_FAILED");
  assert.equal(err.details.reason, "no_native_mouseleave");
});
test("P1.19: drag_handle resizes through a trusted press -> move -> release and proves the box delta", async () => {
  const { mouse, call } = setupResize();
  const res = await call("drag_handle", { tabId: 1, selector: "#card", deltaX: 60, deltaY: 40, human: false });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.requested.deltaX, 60);
  assert.ok(res.data.applied.deltaX >= 20, `observed width delta ${res.data.applied.deltaX}`);
  assert.ok(res.data.applied.deltaY >= 20, `observed height delta ${res.data.applied.deltaY}`);
  const types = mouse.map((e) => e.type);
  const press = types.indexOf("mousePressed");
  const release = types.lastIndexOf("mouseReleased");
  assert.ok(press >= 0 && release > press, "press precedes release");
  assert.ok(types.slice(press + 1, release).some((t) => t === "mouseMoved"), "moves happen while the handle is held");
  assert.ok(mouse.slice(press + 1, release).every((e) => (e.params ?? e).buttons === 1), "every held move carries buttons=1");
  // The press lands on the bottom-right handle inside the measured box.
  assert.ok(mouse[press].x <= 420 && mouse[press].x >= 400, `handle x ${mouse[press].x}`);
  assert.ok(mouse[press].y <= 310 && mouse[press].y >= 290, `handle y ${mouse[press].y}`);
});

test("P1.20: drag_handle refuses to claim a resize the page did not apply", async () => {
  const { call } = setupResize({ accept: false });
  const err = await call("drag_handle", { tabId: 1, selector: "#card", deltaX: 60, human: false }).then(() => null, (e) => e);
  assert.ok(err, "an ignored handle must throw");
  assert.equal(err.code, "E_ASSERTION_FAILED");
  assert.equal(err.details.reason, "box_delta_too_small");
  assert.equal(err.details.applied.deltaX, 0);
});

test("P1.21: drag_handle rejects a delta below the 20px evidence floor", async () => {
  const { call } = setupResize();
  const err = await call("drag_handle", { tabId: 1, selector: "#card", deltaX: 12 }, ).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_BAD_ARGS");
});

test("P1.22: exit_intent drives the pointer out of the viewport and proves a native mouseleave", async () => {
  const { mouse, call } = setupExit();
  const res = await call("exit_intent", { tabId: 1, x: 400 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.observed.mouseleave.type, "mouseleave");
  assert.equal(res.data.observed.mouseleave.relatedTargetNull, true);
  assert.equal(res.data.observed.mouseleave.isTrusted, true);
  assert.ok(mouse.at(-1).y < 0, `last pointer y ${mouse.at(-1).y} must be outside the viewport`);
  assert.ok(mouse.some((e) => e.y === 0), "the pointer crosses the top edge before leaving");
});

test("P1.23: exit_intent throws when the page emits no native mouseleave", async () => {
  const { call } = setupExit({ fire: false });
  const err = await call("exit_intent", { tabId: 1, x: 400, timeoutMs: 120 }).then(() => null, (e) => e);
  assert.ok(err, "no page event means no pass");
  assert.equal(err.code, "E_ASSERTION_FAILED");
  assert.equal(err.details.reason, "no_native_mouseleave");
});

test("P1.24: exit_intent is E_UNSUPPORTED when CDP rejects out-of-viewport coordinates", async () => {
  const { call } = setupExit({ rejectNegative: true });
  const err = await call("exit_intent", { tabId: 1, x: 400 }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.equal(err.details.reason, "negative_pointer_rejected");
});

test("P1.25: snap_window uses chrome.windows.update and reports the observed state", async () => {
  const { chrome, call } = setup();
  const res = await call("snap_window", { tabId: 1, state: "left" });
  assert.equal(res.data.via, "chrome.windows");
  assert.equal(res.data.applied.state, "snappedLeft");
  assert.equal(res.data.observed.state, "snappedLeft");
  const calls = chrome.callsOf("windows.update");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args[1], { state: "snappedLeft" });
  const normal = await call("snap_window", { tabId: 1, state: "normal" });
  assert.equal(normal.data.observed.state, "normal");
});

test("P1.26: alt_tab is E_UNSUPPORTED with the missing OS capability, never a fake switch", async () => {
  const { call } = setup();
  const err = await call("alt_tab", { tabId: 1 }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.equal(err.details.capability, "os_window_switcher");
  assert.equal(err.details.available, false);
});

test("P1.27: snap_window is E_UNSUPPORTED when the host has no chrome.windows API", async () => {
  const { call } = setup();
  const saved = globalThis.chrome.windows;
  delete globalThis.chrome.windows;
  try {
    const err = await call("snap_window", { tabId: 1, state: "right" }).then(() => null, (e) => e);
    assert.ok(err);
    assert.equal(err.code, "E_UNSUPPORTED");
  } finally {
    globalThis.chrome.windows = saved;
  }
});

test("P1.28: orientation uses Page.setDeviceOrientationOverride and never the sensor override", async () => {
  const { state, cdp, call } = setupSensor();
  const res = await call("orientation", { tabId: 1, alpha: 10, beta: 20, gamma: 30 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.fallbackReason, null);
  assert.equal(res.data.path, "page_device_orientation_override");
  assert.equal(res.data.applied.gamma, 30);
  assert.ok(state.orientation >= 1, "page must observe deviceorientation");
  assert.equal(state.lastOrientation.gamma, 30);
  assert.equal(state.enableCalls.filter((c) => c.type === "absolute-orientation").length, 0, "orientation never enables the sensor override");
  const methods = cdp.calls.map((c) => c.method);
  assert.ok(!methods.some((m) => m.startsWith("DeviceOrientation.")), "the blocked DeviceOrientation domain is never used");
  const exprs = cdp.callsOf("Runtime.evaluate").map((c) => String(c.params.expression ?? ""));
  assert.ok(!exprs.some((e) => e.includes("dispatchEvent")), "events are browser-generated, never DOM-dispatched");
});

test("P1.29: tilt reuses the orientation sensor and proves beta/gamma", async () => {
  const { state, call } = setupSensor();
  const res = await call("tilt", { tabId: 1, beta: 28, gamma: 6 });
  assert.equal(res.data.via, "cdp");
  assert.equal(state.lastOrientation.beta, 28);
  assert.equal(state.lastOrientation.gamma, 6);
  assert.equal(res.data.applied.beta, 28);
});

test("P1.30: shake sends alternating accelerometer readings and requires devicemotion", async () => {
  const { state, call } = setupSensor();
  const res = await call("shake", { tabId: 1, count: 4 });
  assert.equal(res.data.via, "cdp");
  assert.ok(state.motion >= 2, `expected devicemotion samples, got ${state.motion}`);
  assert.ok(res.data.applied.samples >= 2);
  const xs = state.readings.filter((r) => r.type === "accelerometer").map((r) => Number((r.reading.xyz ?? r.reading).x ?? 0));
  assert.ok(new Set(xs).size > 1, "the readings must actually change to model a shake");
  assert.ok(state.readings.every((r) => r.type !== "accelerometer" || r.reading.xyz), "accelerometer readings use the documented xyz payload");
});

test("P1.31: orientation fails closed with the host gap when chrome.debugger lacks the page override", async () => {
  const { state, call } = setupSensor({ pageReject: "-32601 'DeviceOrientation.setDeviceOrientationOverride' wasn't found", pageFallback: false });
  const err = await call("orientation", { tabId: 1, gamma: 15 }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.deepEqual(err.details.missing, ["cdp_orientation_override_unavailable"]);
  assert.match(err.details.pageOverrideError, /-32601/);
  assert.equal(err.details.transport, "chrome.debugger");
  assert.equal(state.enableCalls.length, 0, "no sensor override fallback for orientation");
});

test("P1.32: sensors are E_UNSUPPORTED when no page event is observed", async () => {
  const { call } = setupSensor({ deliver: false, pageFallback: false });
  const err = await call("orientation", { tabId: 1, gamma: 15, timeoutMs: 120 }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.equal(err.details.reason, "sensor_events_not_observed");
});

test("P1.32b: orientation falls back to Page.setDeviceOrientationOverride when sensor readings emit nothing", async () => {
  const { state, call } = setupSensor({ deliver: false, pageFallback: true });
  const res = await call("orientation", { tabId: 1, gamma: 15, timeoutMs: 120 });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.path, "page_device_orientation_override");
  assert.equal(state.lastOrientation.gamma, 15);
  assert.ok(res.data.observed.events >= 1);
});

test("P1.33: permission never grants without governance and explicit allow:true", async () => {
  const denied = setupPermission({ governance: false });
  const err = await denied.call("permission", { tabId: 1, name: "camera", action: "allow", allow: true }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_PERMISSION_DENIED");
  assert.equal(err.details.reason, "governance_not_allowed");
  assert.equal(denied.sets.length, 0, "no content setting may be written");

  const governed = setupPermission({ governance: true });
  const err2 = await governed.call("permission", { tabId: 1, name: "camera", action: "allow" }).then(() => null, (e) => e);
  assert.ok(err2);
  assert.equal(err2.code, "E_PERMISSION_DENIED");
  assert.equal(err2.details.reason, "explicit_allow_required");
  assert.equal(governed.sets.length, 0);
});

test("P1.34: permission grants under governance and reset is reversible", async () => {
  const { sets, call } = setupPermission({ governance: true });
  const granted = await call("permission", { tabId: 1, name: "camera", action: "allow", allow: true });
  assert.equal(granted.data.via, "chrome.contentSettings");
  assert.equal(granted.data.applied.setting, "allow");
  assert.equal(granted.data.observed.setting, "allow");
  assert.deepEqual(sets[0], { name: "camera", primaryPattern: "https://perm.test/*", setting: "allow" });
  const reset = await call("permission", { tabId: 1, name: "camera", action: "reset" });
  assert.equal(reset.data.applied.setting, "ask");
  assert.equal(reset.data.observed.setting, "ask");
  assert.equal(reset.data.reversible, true);
  assert.deepEqual(sets.at(-1), { name: "camera", primaryPattern: "https://perm.test/*", setting: "ask" });
});

test("P1.35: permission reports status without writing and E_UNSUPPORTED without contentSettings", async () => {
  const { sets, call } = setupPermission();
  const status = await call("permission", { tabId: 1, name: "microphone" });
  assert.equal(status.data.observed.setting, "ask");
  assert.equal(status.data.applied, null);
  assert.equal(sets.length, 0);

  const missing = setupPermission({ available: false });
  const err = await missing.call("permission", { tabId: 1, name: "camera" }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.equal(err.details.reason, "content_settings_unavailable");
});

test("P1.36: voice and biometric return E_UNSUPPORTED with the missing native capability", async () => {
  const { call } = setupPermission();
  const voice = await call("voice", { tabId: 1 }).then(() => null, (e) => e);
  assert.ok(voice);
  assert.equal(voice.code, "E_UNSUPPORTED");
  assert.equal(voice.details.capability, "microphone_capture");
  assert.ok(voice.details.missing.includes("os_microphone"));
  assert.equal(voice.details.syntheticAudio, false);

  const bio = await call("biometric", { tabId: 1 }).then(() => null, (e) => e);
  assert.ok(bio);
  assert.equal(bio.code, "E_UNSUPPORTED");
  assert.equal(bio.details.capability, "platform_biometric");
  assert.equal(bio.details.emulatedAlternative.kind, "emulated");
});

test("P1.37: snap_window reports E_UNSUPPORTED when Chrome rejects the snapped state", async () => {
  const { call } = setup();
  const saved = globalThis.chrome.windows.update;
  globalThis.chrome.windows.update = async () => { throw new Error("Invalid value for argument 2. Property 'state': Expected 'normal'"); };
  try {
    const err = await call("snap_window", { tabId: 1, state: "left" }).then(() => null, (e) => e);
    assert.ok(err);
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.equal(err.details.reason, "state_rejected");
    assert.equal(err.details.state, "snappedLeft");
  } finally {
    globalThis.chrome.windows.update = saved;
  }
});


