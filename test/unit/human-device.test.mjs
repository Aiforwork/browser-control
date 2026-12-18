// human-device lane: the grouped `device` runtime tool (WAVE-4).
//
// Proves the honest split: chrome.windows state is observed, page gestures and
// pen are real CDP input with page-observed events, battery/sensor emulation is
// labelled and verified through a page read-back, and every OS-only or
// hardware-only action is E_UNSUPPORTED with capability/missing - never a
// synthetic DOM event. The capabilities matrix is the item-level registry.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { deviceRegistrySnapshot } from "../../lib/device-registry.mjs";
import { buildTypingSchedule } from "../../lib/human/typing.mjs";
import { hicksDecisionMs, sigmaLognormalFit, steeringLawMetrics } from "../../lib/human/kinematics.mjs";
import { buildSigmaLognormalPath, buildSteeringCorridorPath } from "../../lib/human/pointer.mjs";
import { simulateReadingPlan, sessionPacingMultiplier } from "../../lib/human/session.mjs";
import { buildTouchGesturePoints, dispatchTouchGesture } from "../../lib/human/touch.mjs";
import { substringSpanExpression, formatSelectionExpression, dragSelectedTextExpression } from "../../lib/human/selection.mjs";

const REQUIRED_GROUPS = [
  "input_page", "browser_window", "android_native",
  "desktop_native", "peripheral_cross_device", "identity_realism",
];

const PEN_OFF = { installed: true, total: 0, byType: {}, byPointerType: {}, byButton: {}, trusted: 0, pressure: { min: null, max: null }, last: null };
const PEN_ON = {
  installed: true, total: 6, byType: { pointermove: 4, pointerdown: 1, pointerup: 1 },
  byPointerType: { pen: 6 }, byButton: { 0: 2 }, trusted: 6, pressure: { min: 0.4, max: 0.7 },
  last: { type: "pointerup", pointerType: "pen", pressure: 0, tiltX: 12, tiltY: -9, twist: 30, buttons: 0, isTrusted: true },
};

const TOUCH_ON = {
  installed: true,
  events: { touchstart: 1, touchmove: 6, touchend: 1, touchcancel: 0 },
  maxTouches: 5,
  changedTouches: 5,
  last: { type: "touchend", touches: 0, changedTouches: 1, isTrusted: true },
};

function setup({
  batteryApi = true,
  batteryIgnore = false,
  batteryMissing = false,
  penRead = PEN_ON,
  touchRead = null,
  mouseRead = null,
  pointerLockOnClick = false,
  sensor = {},
  sensorSingleMapRequired = false,
  gps = null,
  pageOrientationError = null,
} = {}) {
  const chromeMock = createChromeMock({
    tabs: [{ id: 1, title: "Device", url: "https://device.test/", active: true, windowId: 10 }],
    windows: [{ id: 10, width: 1200, height: 800, state: "normal", focused: true }],
  });
  const touches = [];
  const mouse = [];
  const battery = [];
  const sensorEnabled = [];
  const sensorReadings = [];
  const pageOrientation = [];
  const geo = [];
  const evals = [];
  let cell = { level: 0.8, charging: true, chargingTime: 0, dischargingTime: 0 };
  let mouseLock = false;
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchTouchEvent") { touches.push(params); return {}; }
    if (method === "Input.dispatchMouseEvent") {
      mouse.push(params);
      if (pointerLockOnClick && params.type === "mousePressed") mouseLock = true;
      return {};
    }
    if (method === "Emulation.setBatteryState") {
      battery.push(params);
      if (batteryMissing) throw new Error("'Emulation.setBatteryState' wasn't found (-32601)");
      if (!batteryIgnore) cell = { level: params.level, charging: params.charging, chargingTime: params.chargingTime ?? 0, dischargingTime: params.dischargingTime ?? 0 };
      return {};
    }
    if (method === "Emulation.setSensorOverrideEnabled") { sensorEnabled.push(params); return {}; }
    if (method === "Emulation.setSensorOverrideReadings") {
      // Chrome 156 rejects an array here with -32602: `reading` is one SensorReading.
      if (Array.isArray(params.reading)) throw new Error("Invalid parameters (-32602): reading must be a SensorReading object");
      if (sensorSingleMapRequired && typeof params.reading?.single === "number") {
        throw new Error("Invalid parameters (-32602): Failed to deserialize params.reading.single - CBOR: map start expected");
      }
      sensorReadings.push(params);
      return {};
    }
    if (method === "Page.setDeviceOrientationOverride") {
      if (pageOrientationError) throw new Error(pageOrientationError);
      pageOrientation.push({ op: "set", ...params });
      return {};
    }
    if (method === "Page.clearDeviceOrientationOverride") { pageOrientation.push({ op: "clear" }); return {}; }
    if (method === "Emulation.setGeolocationOverride") { geo.push({ op: "set", ...params }); return {}; }
    if (method === "Emulation.clearGeolocationOverride") { geo.push({ op: "clear" }); return {}; }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      evals.push(expr);
      if (expr.includes("oc-device-touch-install")) return { result: { value: { installed: true } } };
      if (expr.includes("oc-device-touch-read")) return { result: { value: touchRead ?? TOUCH_ON } };
      if (expr.includes("oc-device-pen-install")) return { result: { value: { installed: true } } };
      if (expr.includes("oc-device-pen-read")) {
        const base = typeof penRead === "function" ? penRead() : penRead;
        return { result: { value: base } };
      }
      if (expr.includes("oc-device-battery-support")) return { result: { value: batteryApi } };
      if (expr.includes("oc-device-battery-read")) return { result: { value: { ...cell } } };
      if (expr.includes("oc-device-sensor-support")) return { result: { value: sensor.supported ?? false } };
      if (expr.includes("oc-device-sensor-install") || expr.includes("oc-sensor-install")) return { result: { value: sensor.install ?? { installed: true, supported: true } } };
      if (expr.includes("oc-device-sensor-read") || expr.includes("oc-sensor-read")) {
        const base = typeof sensor.read === "function" ? sensor.read({ pageOrientation, sensorEnabled, sensorReadings }) : sensor.read;
        return { result: { value: base ?? null } };
      }
      if (expr.includes("oc-device-gps-read")) return { result: { value: gps ?? { ok: false, code: 2, message: "position_unavailable" } } };
      if (expr.includes("oc-device-posture-read")) return { result: { value: { postureApi: true, postureType: "folded", viewportSegments: 2 } } };
      if (expr.includes("oc-device-pressure-install")) return { result: { value: { supported: true, installed: true } } };
      if (expr.includes("oc-device-pressure-read")) return { result: { value: { supported: true, records: 1, last: { state: "serious", source: "cpu" }, error: null } } };
      if (expr.includes("oc-device-idle-read")) return { result: { value: { idleApi: true, isUserActive: false, isScreenUnlocked: true } } };
      if (expr.includes("oc-device-media-read")) {
        return {
          result: {
            value: {
              prefersColorSchemeDark: true,
              prefersColorSchemeLight: false,
              prefersReducedMotion: false,
              prefersContrastMore: true,
              forcedColorsActive: false,
            },
          },
        };
      }
      if (expr.includes("oc-device-mouse-install")) return { result: { value: { installed: true } } };
      if (expr.includes("oc-device-mouse-release-lock")) { mouseLock = false; return { result: { value: { released: true } } }; }
      if (expr.includes("oc-device-mouse-read")) {
        const base = typeof mouseRead === "function" ? mouseRead() : (mouseRead ?? {});
        return {
          result: {
            value: {
              installed: true,
              events: {},
              wheel: { count: 0, dx: 0, dy: 0 },
              buttons: [],
              maxButtons: 0,
              lockChanges: mouseLock ? 1 : 0,
              last: null,
              ...base,
              pointerLock: mouseLock ? { tag: "CANVAS", id: null } : (base.pointerLock ?? null),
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
  return {
    chrome: chromeMock.chrome,
    calls: chromeMock.calls,
    cdp,
    touches,
    mouse,
    battery,
    sensorEnabled,
    sensorReadings,
    pageOrientation,
    geo,
    evals,
    call: (args) => TOOLS.get("device")(args),
  };
}

test("D1: capabilities reports the item-level registry for all six groups", async () => {
  const { call } = setup();
  const res = await call({ action: "capabilities" });
  assert.equal(res.data.via, "none");
  assert.equal(res.data.scope, "browser");
  assert.equal(res.data.observed.source, "device_registry");
  assert.equal(res.data.observed.schema, "device-capability/1");

  const snap = deviceRegistrySnapshot();
  const batteryRow = res.data.matrix.find((row) => row.id === "battery_state");
  assert.equal(batteryRow.support, false, "an unavailable host CDP method is not a supported capability");
  assert.ok(batteryRow.missing.includes("cdp_battery_emulation"));
  assert.equal(res.data.observed.rows, snap.counts.total);
  assert.equal(res.data.observed.groups, 6);
  assert.deepEqual(res.data.groups.map((g) => g.id), REQUIRED_GROUPS);
  assert.deepEqual(res.data.counts, snap.counts);
  assert.equal(res.data.matrix.length, snap.items.length);

  const ids = new Set();
  for (const row of res.data.matrix) {
    assert.ok(row.id && !ids.has(row.id), `unique id ${row.id}`);
    ids.add(row.id);
    assert.ok(REQUIRED_GROUPS.includes(row.group), `known group ${row.group}`);
    assert.ok(["T1", "T2", "T3"].includes(row.tier), `tier ${row.id}`);
    assert.ok(["implemented", "emulated", "planned", "n/a"].includes(row.status), `status ${row.id}`);
    assert.ok(["page", "browser", "os", "device"].includes(row.scope), `scope ${row.id}`);
    assert.equal(typeof row.support, "boolean");
    assert.equal(typeof row.emulated, "boolean");
    assert.equal(row.support, row.status === "implemented" || row.status === "emulated", `derived support ${row.id}`);
    assert.equal(row.emulated, row.status === "emulated", `derived emulated ${row.id}`);
    assert.ok(Array.isArray(row.missing), `missing ${row.id}`);
    if (row.tier === "T3") assert.equal(row.support, false, `T3 must not claim support: ${row.id}`);
    if (row.support === false) assert.ok(row.missing.length > 0, `unsupported row names a gap: ${row.id}`);
    if (row.support === true) assert.ok(String(row.evidence ?? "").length > 0, `supported row cites evidence: ${row.id}`);
  }
  assert.equal(res.data.matrix.filter((r) => r.support).some((r) => r.scope === "os"), false, "nothing OS-level is supported");
  for (const id of ["magnetometer", "ambient_light", "geolocation", "touch_sequences", "pen_pointer", "mouse_wheel_tilt", "battery_state"]) {
    assert.ok(ids.has(id), `registry keeps ${id}`);
  }
});

test("D2: window maximize reports the observed chrome.windows state", async () => {
  const { call, calls } = setup();
  const res = await call({ tabId: 1, action: "window", windowAction: "maximize" });
  assert.equal(res.data.via, "chrome.windows");
  assert.equal(res.data.scope, "browser");
  assert.equal(res.data.observed.state, "maximized");
  assert.equal(res.data.observed.width, 1200);
  assert.equal(res.data.observed.height, 800);
  assert.equal(res.data.observed.focused, true);
  assert.ok(calls.some((c) => c.name === "windows.update" && c.args[1].state === "maximized"));
});

test("D3: window close requires confirm:true and never removes the window early", async () => {
  const { call, chrome } = setup();
  let removed = 0;
  chrome.windows.remove = async () => { removed += 1; };
  await assert.rejects(() => call({ tabId: 1, action: "window", windowAction: "close" }), (err) => {
    assert.equal(err.code, "E_CONFIRM_REQUIRED");
    assert.equal(err.details.destructive, true);
    return true;
  });
  assert.equal(removed, 0);
});

test("D4: confirmed close verifies the window is gone", async () => {
  const { call, chrome } = setup();
  let removed = 0;
  chrome.windows.remove = async () => { removed += 1; };
  chrome.windows.get = async () => { throw new Error("No window with id: 10"); };
  const res = await call({ tabId: 1, action: "window", windowAction: "close", confirm: true });
  assert.equal(removed, 1);
  assert.equal(res.data.via, "chrome.windows");
  assert.equal(res.data.destructive, true);
  assert.equal(res.data.observed.windowExists, false);
  assert.equal(res.data.observed.verified, true);
});

test("D5: missing chrome.windows.update is E_UNSUPPORTED, not a fake resize", async () => {
  const { call, chrome } = setup();
  delete chrome.windows.update;
  await assert.rejects(() => call({ tabId: 1, action: "window", windowAction: "restore" }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.equal(err.details.via, "chrome.windows");
    assert.equal(err.details.scope, "browser");
    return true;
  });
});

test("D6: gesture dispatches a trusted page touch sequence and reports page events", async () => {
  const { call, touches } = setup();
  const res = await call({ tabId: 1, action: "gesture", gesture: "notification_shade" });
  assert.equal(res.data.scope, "page");
  assert.equal(res.data.via, "touch");
  assert.equal(res.data.notOs, true);
  assert.ok(res.data.points > 0);
  assert.ok(res.data.samples > 0);
  assert.equal(res.data.observed.events.touchstart, 1);
  assert.ok(res.data.observed.events.touchmove >= 4);
  assert.deepEqual(touches.map((t) => t.type).slice(0, 1), ["touchStart"]);
  assert.equal(touches.at(-1).type, "touchEnd");
  assert.ok(touches[0].touchPoints[0].y <= 2, "top-edge start");
});

test("D7: gesture system:true is OS scope and dispatches nothing", async () => {
  const { call, touches } = setup();
  await assert.rejects(() => call({ tabId: 1, action: "gesture", gesture: "home_swipe", system: true }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.equal(err.details.scope, "os");
    assert.ok(Array.isArray(err.details.missing) && err.details.missing.length);
    assert.equal(err.details.recommendation.tool, "gesture");
    return true;
  });
  assert.equal(touches.length, 0);
});

test("D8: pen stroke uses pointerType pen and reports page-observed pointer events", async () => {
  const { call, mouse } = setup();
  const res = await call({ tabId: 1, action: "pen", penAction: "stroke", x: 200, y: 300, toX: 420, toY: 360, pressure: 0.7, tiltX: 12, tiltY: -9, twist: 30 });
  assert.equal(res.data.scope, "page");
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.emulated, false);
  assert.ok(res.data.observed.total >= 1);
  assert.ok(res.data.observed.byPointerType.pen >= 1);
  assert.ok(res.data.observed.byType.pointerdown >= 1);
  assert.ok(res.data.observed.byType.pointerup >= 1);
  const down = mouse.find((e) => e.type === "mousePressed");
  const up = mouse.find((e) => e.type === "mouseReleased");
  assert.equal(down.pointerType, "pen");
  assert.equal(down.force, 0.7);
  assert.equal(down.tiltX, 12);
  assert.equal(down.tiltY, -9);
  assert.equal(down.twist, 30);
  assert.equal(up.pointerType, "pen");
  assert.ok(mouse.filter((e) => e.type === "mouseMoved" && e.pointerType === "pen").length >= 2);
  assert.ok(res.data.points >= 4);
});

test("D9: pen with no page pointer events is E_ASSERTION_FAILED, never success", async () => {
  const { call } = setup({ penRead: PEN_OFF });
  await assert.rejects(() => call({ tabId: 1, action: "pen", penAction: "hover", x: 10, y: 20, timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_ASSERTION_FAILED");
    assert.equal(err.details.observed.total, 0);
    assert.equal(err.details.via, "cdp");
    return true;
  });
});

test("D10: battery is labelled emulated and verified through the page Battery API", async () => {
  const { call, battery } = setup();
  const res = await call({ tabId: 1, action: "battery", level: 0.25, charging: false });
  assert.equal(res.data.emulated, true);
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.scope, "page");
  assert.equal(res.data.observed.level, 0.25);
  assert.equal(res.data.observed.charging, false);
  assert.equal(res.data.restored.ok, true);
  assert.equal(battery.length, 2, "override + restore");
  assert.deepEqual(battery[0], { charging: false, chargingTime: 0, dischargingTime: 0, level: 0.25 });
  assert.deepEqual(battery[1], { charging: true, chargingTime: 0, dischargingTime: 0, level: 0.8 });
});

test("D11: no page Battery API means E_UNSUPPORTED and no emulation command", async () => {
  const { call, battery } = setup({ batteryApi: false });
  await assert.rejects(() => call({ tabId: 1, action: "battery", level: 0.5 }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.equal(err.details.emulated, true);
    assert.equal(err.details.scope, "page");
    return true;
  });
  assert.equal(battery.length, 0);
});

test("battery and sensor routes fail closed when the host lacks battery emulation", async () => {
  for (const route of [{ action: "battery" }, { action: "sensor", sensorType: "battery" }]) {
    const { call, battery, evals } = setup({ batteryMissing: true });
    await assert.rejects(() => call({ tabId: 1, ...route, level: 0.5 }), (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.equal(err.details.capability, "Emulation.setBatteryState");
      assert.equal(err.details.scope, "page");
      assert.deepEqual(err.details.missing, ["cdp_battery_emulation"]);
      return true;
    });
    assert.equal(battery.length, 1, "one rejected override; no retry or fake restoration");
    assert.equal(evals.filter((expr) => expr.includes("oc-device-battery-read")).length, 1,
      "only the original state was read; no successful postcondition is claimed");
  }
});

test("D12: system OS actions are always E_UNSUPPORTED with a recommendation", async () => {
  const { call, touches, mouse } = setup();
  for (const systemAction of ["back", "soft_keyboard", "nfc", "cross_device", "control_center"]) {
    await assert.rejects(() => call({ action: "system", systemAction }), (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.equal(err.details.scope, "os");
      assert.equal(err.details.syntheticEvent, false);
      assert.ok(err.details.capability);
      assert.ok(Array.isArray(err.details.missing) && err.details.missing.length);
      assert.ok("recommendation" in err.details);
      return true;
    });
  }
  assert.equal(touches.length, 0);
  assert.equal(mouse.length, 0);
});

test("D15: a read-back mismatch still restores the original battery state", async () => {
  const { call, battery } = setup({ batteryIgnore: true });
  await assert.rejects(() => call({ tabId: 1, action: "battery", level: 0.1, charging: false, timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_ASSERTION_FAILED");
    assert.equal(err.details.restored.ok, true);
    return true;
  });
  assert.equal(battery.length, 2);
  assert.equal(battery[1].level, 0.8);
});

test("D13: no device action synthesizes DOM events", async () => {
  const { call, evals } = setup({ mouseRead: { events: { wheel: 1 }, wheel: { count: 1, dx: 80, dy: 0 } } });
  await call({ tabId: 1, action: "gesture", gesture: "edge_swipe_left" });
  await call({ tabId: 1, action: "pen", penAction: "tap", x: 100, y: 120 });
  await call({ tabId: 1, action: "mouse", mouseAction: "wheel_tilt", x: 100, y: 120, dx: 80 });
  assert.equal(evals.filter((e) => /dispatchEvent|\.click\(|new\s+(Mouse|Touch|Pointer)Event/.test(e)).length, 0);
});

test("D14: unknown actions are rejected instead of silently doing nothing", async () => {
  const { call } = setup();
  await assert.rejects(() => call({ action: "explode" }), (err) => err.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, action: "window", windowAction: "teleport" }), (err) => err.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, action: "pen", penAction: "squash" }), (err) => err.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, action: "gesture", gesture: "wiggle" }), (err) => err.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, action: "mouse", mouseAction: "teleport" }), (err) => err.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "laser" }), (err) => err.code === "E_BAD_ARGS");
});

test("D16: multi-touch gestures report the observed contact count", async () => {
  const { call, touches } = setup();
  const cases = [
    ["two_finger_tap", 2],
    ["three_finger_swipe", 3],
    ["pinch4", 4],
    ["pinch5", 5],
  ];
  for (const [gesture, contacts] of cases) {
    touches.length = 0;
    const res = await call({ tabId: 1, action: "gesture", gesture, x: 400, y: 300, toX: 420, toY: 220 });
    assert.equal(res.data.contacts, contacts, `${gesture} contacts`);
    assert.equal(res.data.maxTouches, 5, `${gesture} page maxTouches`);
    assert.equal(touches[0].type, "touchStart");
    assert.equal(touches[0].touchPoints.length, contacts, `${gesture} dispatches ${contacts} points`);
    assert.equal(res.data.palmRejection, false);
  }
});

test("D17: a multi-touch gesture the page sees as one contact is E_ASSERTION_FAILED", async () => {
  const { call } = setup({ touchRead: { ...TOUCH_ON, maxTouches: 1, changedTouches: 1 } });
  await assert.rejects(() => call({ tabId: 1, action: "gesture", gesture: "two_finger_tap", x: 400, y: 300 }), (err) => {
    assert.equal(err.code, "E_ASSERTION_FAILED");
    assert.equal(err.details.reason, "multi_touch_not_observed");
    assert.equal(err.details.expected, 2);
    assert.equal(err.details.observed.maxTouches, 1);
    return true;
  });
});

test("D18: palm rejection is not observable and dispatches nothing", async () => {
  const { call, touches } = setup();
  await assert.rejects(() => call({ tabId: 1, action: "gesture", gesture: "palm_rejection", x: 300, y: 300 }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["browser_palm_contact_filter"]);
    assert.equal(err.details.syntheticEvent, false);
    return true;
  });
  assert.equal(touches.length, 0);
});

test("D19: pen barrel uses the right button and reports button=2 page events", async () => {
  const { call, mouse } = setup({ penRead: { ...PEN_ON, byButton: { 2: 1, 0: 2 } } });
  const res = await call({ tabId: 1, action: "pen", penAction: "barrel", x: 220, y: 260, toX: 300, toY: 300 });
  assert.equal(res.data.hardware.button, "right");
  assert.equal(res.data.hardware.physical, false);
  assert.ok(res.data.observed.byButton["2"] >= 1);
  const down = mouse.find((e) => e.type === "mousePressed");
  assert.equal(down.pointerType, "pen");
  assert.equal(down.button, "right");
  assert.equal(down.buttons, 2);
});

test("D20: pen eraser and pencil hover fail closed inside the pen action", async () => {
  const { call, mouse } = setup();
  await assert.rejects(() => call({ tabId: 1, action: "pen", penAction: "eraser" }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["stylus_eraser_pointer_type"]);
    assert.equal(err.details.syntheticEvent, false);
    return true;
  });
  await assert.rejects(() => call({ tabId: 1, action: "pen", penAction: "pencil_hover" }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["distinct_pencil_pointer_type"]);
    return true;
  });
  assert.equal(mouse.length, 0);
});

test("D21: mouse wheel tilt requires a page wheel event with deltaX", async () => {
  const { call, mouse } = setup({ mouseRead: { events: { wheel: 1, pointerover: 1 }, wheel: { count: 1, dx: 120, dy: 0 } } });
  const res = await call({ tabId: 1, action: "mouse", mouseAction: "wheel_tilt", x: 300, y: 200, dx: 120 });
  assert.equal(res.data.scope, "page");
  assert.equal(res.data.deltaX, 120);
  assert.equal(res.data.observed.wheel.dx, 120);
  const wheel = mouse.find((e) => e.type === "mouseWheel");
  assert.equal(wheel.deltaX, 120);
});

test("D22: mouse right drag and middle click report the pointer buttons", async () => {
  const drag = setup({ mouseRead: { events: { pointerdown: 1, pointermove: 4 }, buttons: [2], maxButtons: 2 } });
  const dragRes = await drag.call({ tabId: 1, action: "mouse", mouseAction: "right_drag", x: 200, y: 200, toX: 320, toY: 260 });
  assert.equal(dragRes.data.mouseAction, "right_drag");
  assert.deepEqual(dragRes.data.observed.buttons, [2]);
  assert.equal(dragRes.data.observed.maxButtons, 2);
  assert.equal(drag.mouse.find((e) => e.type === "mousePressed").button, "right");

  const middle = setup({ mouseRead: { events: { auxclick: 1 }, buttons: [1] } });
  const middleRes = await middle.call({ tabId: 1, action: "mouse", mouseAction: "middle_click", x: 210, y: 210 });
  assert.ok(middleRes.data.observed.events.auxclick >= 1);
  const press = middle.mouse.find((e) => e.type === "mousePressed");
  assert.equal(press.button, "middle");
  assert.equal(press.buttons, 4);
});

test("D23: hover preview must not press, drag threshold reports pointermove", async () => {
  const hover = setup({ mouseRead: { events: { pointerover: 2, pointerdown: 0 } } });
  const hoverRes = await hover.call({ tabId: 1, action: "mouse", mouseAction: "hover_preview", x: 150, y: 150, toX: 190, toY: 170, dwellMs: 0 });
  assert.equal(hoverRes.data.mouseAction, "hover_preview");
  assert.equal(hover.mouse.some((e) => e.type === "mousePressed"), false);

  const drag = setup({ mouseRead: { events: { pointermove: 6 } } });
  const dragRes = await drag.call({ tabId: 1, action: "mouse", mouseAction: "drag_threshold", x: 120, y: 130, thresholdPx: 4 });
  assert.equal(dragRes.data.thresholdPx, 4);
  assert.equal(dragRes.data.exceeded, false);
  assert.ok(dragRes.data.observed.events.pointermove >= 2);
});

test("D24: pointer lock success is read from document.pointerLockElement and released", async () => {
  const { call, evals } = setup({ pointerLockOnClick: true, mouseRead: { events: { pointerdown: 1, pointerup: 1 } } });
  const res = await call({ tabId: 1, action: "mouse", mouseAction: "pointer_lock", x: 400, y: 300 });
  assert.equal(res.data.observed.pointerLock.tag, "CANVAS");
  assert.equal(res.data.restored.pointerLockReleased, true);
  assert.equal(res.data.restored.pointerLock, null);
  assert.ok(evals.some((e) => e.includes("oc-device-mouse-release-lock")));
});

test("D25: pointer lock without a grant is E_UNSUPPORTED, not success", async () => {
  const { call } = setup({ mouseRead: { events: { pointerdown: 1, pointerup: 1 } } });
  await assert.rejects(() => call({ tabId: 1, action: "mouse", mouseAction: "pointer_lock", x: 400, y: 300, timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["pointer_lock_grant"]);
    assert.equal(err.details.observed.pointerLock, null);
    return true;
  });
});

test("D26: mouse actions with no page signal are E_ASSERTION_FAILED", async () => {
  const { call } = setup({ mouseRead: {} });
  await assert.rejects(() => call({ tabId: 1, action: "mouse", mouseAction: "wheel_tilt", x: 100, y: 100, timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_ASSERTION_FAILED");
    assert.deepEqual(err.details.missing, ["page_wheel_tilt_event"]);
    return true;
  });
});

test("D27: browser/OS mouse surfaces are E_UNSUPPORTED and dispatch nothing", async () => {
  const { call, mouse } = setup();
  const cases = [
    ["middle_autoscroll", "page", "browser_autoscroll_ui"],
    ["autoscroll", "page", "browser_autoscroll_ui"],
    ["rubber_band", "os", "os_overscroll_elastic"],
    ["elastic_overscroll", "os", "os_overscroll_elastic"],
    ["back_button", "browser", "browser_navigation_ui"],
    ["forward", "browser", "browser_navigation_ui"],
  ];
  for (const [action, scope, missing] of cases) {
    await assert.rejects(() => call({ tabId: 1, action: "mouse", mouseAction: action }), (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.equal(err.details.scope, scope, action);
      assert.deepEqual(err.details.missing, [missing], action);
      assert.equal(err.details.syntheticEvent, false);
      return true;
    });
  }
  assert.equal(mouse.length, 0);
});

test("D28: magnetometer override is emulated and matched by a page reading", async () => {
  const { call, sensorEnabled, sensorReadings } = setup({
    sensor: {
      supported: true,
      install: { installed: true, supported: true },
      read: { supported: true, ctor: "Magnetometer", readings: 4, last: { x: 12, y: -7, z: 33 }, error: null },
    },
  });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "magnetometer", sensorValues: { x: 12, y: -7, z: 33 } });
  assert.equal(res.data.emulated, true);
  assert.equal(res.data.scope, "page");
  assert.deepEqual(res.data.applied.reading, { xyz: { x: 12, y: -7, z: 33 } });
  assert.deepEqual(res.data.observed.last, { x: 12, y: -7, z: 33 });
  assert.deepEqual(res.data.restored, { enabled: false });
  assert.equal(sensorEnabled.length, 2);
  assert.equal(sensorEnabled[0].enabled, true);
  assert.equal(sensorEnabled[0].type, "magnetometer");
  assert.equal(sensorEnabled[1].enabled, false);
  assert.equal(sensorReadings[0].type, "magnetometer");
});

test("D29: ambient light reads back the single-value sensor", async () => {
  const { call, sensorReadings } = setup({
    sensor: {
      supported: true,
      install: { installed: true, supported: true },
      read: { supported: true, ctor: "AmbientLightSensor", readings: 3, last: { illuminance: 420 }, error: null },
    },
  });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "light", sensorValue: 420 });
  assert.equal(res.data.sensorType, "ambient_light");
  assert.deepEqual(res.data.applied.reading, { single: 420 });
  assert.equal(res.data.observed.last.illuminance, 420);
  assert.equal(sensorReadings[0].type, "ambient-light");
});

test("D30: sensor mismatch is E_ASSERTION_FAILED and still disables the override", async () => {
  const { call, sensorEnabled } = setup({
    sensor: {
      supported: true,
      install: { installed: true, supported: true },
      read: { supported: true, ctor: "Magnetometer", readings: 2, last: { x: 0, y: 0, z: 0 }, error: null },
    },
  });
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "magnetometer", sensorValues: { x: 12, y: -7, z: 33 }, timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_ASSERTION_FAILED");
    assert.equal(err.details.sensorType, "magnetometer");
    return true;
  });
  assert.equal(sensorEnabled.length, 2);
  assert.equal(sensorEnabled[1].enabled, false);
});

test("D31: missing page sensor API is E_UNSUPPORTED without an override", async () => {
  const { call, sensorEnabled } = setup({ sensor: { supported: false } });
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "magnetometer" }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["Magnetometer"]);
    assert.equal(err.details.emulated, true);
    return true;
  });
  assert.equal(sensorEnabled.length, 0);
});

test("D32: no page sensor reading is E_UNSUPPORTED and names the missing event", async () => {
  const { call, sensorEnabled } = setup({
    sensor: {
      supported: true,
      install: { installed: true, supported: true },
      read: { supported: true, ctor: "Magnetometer", readings: 0, last: null, error: null },
    },
  });
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "magnetometer", timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["Magnetometer", "page_sensor_event"]);
    return true;
  });
  assert.equal(sensorEnabled.length, 2, "override is enabled then disabled");
});

test("D33: gps override is verified by the page position and cleared", async () => {
  const { call, geo } = setup({ gps: { ok: true, latitude: 10.5, longitude: 106.7, accuracy: 12, source: "page" } });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "location", latitude: 10.5, longitude: 106.7, accuracy: 12 });
  assert.equal(res.data.emulated, true);
  assert.equal(res.data.sensorType, "gps");
  assert.equal(res.data.observed.latitude, 10.5);
  assert.equal(res.data.observed.longitude, 106.7);
  assert.deepEqual(res.data.restored, { cleared: true });
  assert.deepEqual(geo.map((g) => g.op), ["set", "clear"]);
  assert.equal(geo[0].latitude, 10.5);
});

test("D34: geolocation permission denial is E_UNSUPPORTED and the override is cleared", async () => {
  const { call, geo } = setup({ gps: { ok: false, code: 1, message: "User denied Geolocation" } });
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "gps", latitude: 1, longitude: 2 }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["geolocation_permission"]);
    return true;
  });
  assert.deepEqual(geo.map((g) => g.op), ["set", "clear"]);
});

test("D35: proximity and barometer fail closed with no synthetic reading", async () => {
  const { call, cdp } = setup();
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "proximity" }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["web_proximity_sensor_api"]);
    assert.equal(err.details.syntheticEvent, false);
    return true;
  });
  await assert.rejects(() => call({ tabId: 1, action: "sensor", sensorType: "pressure" }), (err) => {
    assert.equal(err.code, "E_UNSUPPORTED");
    assert.deepEqual(err.details.missing, ["cdp_pressure_sensor_type", "web_pressure_sensor_api"]);
    return true;
  });
  assert.equal(cdp.callsOf("Emulation.setSensorOverrideEnabled").length, 0);
});

test("D36: sensor battery delegates to the labelled battery emulation", async () => {
  const { call, battery } = setup();
  const res = await call({ tabId: 1, action: "sensor", sensorType: "battery", level: 0.4, charging: true });
  assert.equal(res.data.action, "sensor");
  assert.equal(res.data.sensorType, "battery");
  assert.equal(res.data.delegated, "battery");
  assert.equal(res.data.emulated, true);
  assert.equal(res.data.observed.level, 0.4);
  assert.equal(battery.length, 2);
});

// E-08 live regression: the first PEN_READ can land after the initial
// mouseMoved and before mousePressed. The old waitPen returned on total>=1 and
// the pointerdown assertion ran on that stale read. The observation now
// advances per read (not per wall clock), so the race is deterministic.
const PEN_MOVE_ONLY = {
  installed: true, total: 1, byType: { pointermove: 1 }, byPointerType: { pen: 1 }, byButton: {},
  trusted: 1, pressure: { min: 0, max: 0 }, last: { type: "pointermove", pointerType: "pen", pressure: 0, button: -1, isTrusted: true },
};
const PEN_PRESSED = {
  installed: true, total: 4, byType: { pointermove: 2, pointerdown: 1, pointerup: 1 }, byPointerType: { pen: 4 },
  byButton: { 0: 2 }, trusted: 4, pressure: { min: 0, max: 0.55 }, last: { type: "pointerup", pointerType: "pen", pressure: 0, button: 0, isTrusted: true },
};

test("D37: pen.tap waits for the pointerdown/pointerup it asserts, not the first event", async () => {
  let read = 0;
  const { call } = setup({ penRead: () => (read++ === 0 ? PEN_MOVE_ONLY : PEN_PRESSED) });
  const res = await call({ tabId: 1, action: "pen", penAction: "tap", x: 300, y: 300, timeoutMs: 400 });
  assert.equal(res.data.observed.byType.pointerdown, 1);
  assert.equal(res.data.observed.byType.pointerup, 1);
  assert.ok(read >= 2, `re-read after the move-only observation (${read})`);
});

test("D38: pen.tap that never sees pointerdown fails with the missing event, never success", async () => {
  const { call } = setup({ penRead: PEN_MOVE_ONLY });
  await assert.rejects(() => call({ tabId: 1, action: "pen", penAction: "tap", x: 300, y: 300, timeoutMs: 40 }), (err) => {
    assert.equal(err.code, "E_ASSERTION_FAILED");
    assert.ok(Array.isArray(err.details.missing), "details.missing is the event that never arrived");
    assert.ok(err.details.missing.includes("pointerdown"), `missing=${err.details.missing}`);
    assert.equal(err.details.observed.total, 1);
    return true;
  });
});

test("D39: pen.barrel waits for the byButton[2] observation it asserts", async () => {
  let read = 0;
  const noBarrel = { ...PEN_PRESSED, byButton: { 0: 2 } };
  const withBarrel = { ...PEN_PRESSED, byButton: { 2: 1, 0: 2 } };
  const { call } = setup({ penRead: () => (read++ < 2 ? noBarrel : withBarrel) });
  const res = await call({ tabId: 1, action: "pen", penAction: "barrel", x: 220, y: 260, timeoutMs: 400 });
  assert.equal(res.data.observed.byButton["2"], 1);
  assert.ok(read >= 3, `re-read until the barrel button landed (${read})`);
});

test("D40: a gesture over a huge distance is capped and completes inside the deadline", async () => {
  const { call } = setup();
  const started = Date.now();
  const res = await call({ tabId: 1, action: "gesture", gesture: "swipe", x: 10, y: 10, toX: 1e9, toY: -1e9, steps: 999, timeoutMs: 400 });
  const elapsed = Date.now() - started;
  assert.ok(res.data.frames > 0);
  assert.ok(res.data.frames <= 64, `interpolated events capped (${res.data.frames})`);
  assert.ok(elapsed < 5000, `completed in ${elapsed}ms`);
});

test("D41: a gesture that outruns its deadline fails closed with dispatched/observed counts", async () => {
  const { call, touches } = setup();
  const started = Date.now();
  await assert.rejects(
    () => call({ tabId: 1, action: "gesture", gesture: "long_press", x: 200, y: 200, holdMs: 5000, gestureTimeoutMs: 120 }),
    (err) => {
      assert.equal(err.code, "E_ASSERTION_FAILED");
      assert.equal(err.details.reason, "gesture_deadline_exceeded");
      assert.ok(err.details.dispatched >= 1, `dispatched=${err.details.dispatched}`);
      assert.ok(err.details.observed && typeof err.details.observed === "object");
      return true;
    },
  );
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `failed closed in ${elapsed}ms`);
  assert.ok(touches.length >= 1, "at least the touchStart reached CDP");
});

// E-19/E-20 live evidence: Chrome 156 over chrome.debugger rejects
// Page.setDeviceOrientationOverride with -32601, while browser-level CDP can
// deliver a trusted event. Orientation now uses only the page override: null or
// missing beta/gamma fails closed, and the sensor override is never enabled for
// orientation (it returns wrong values and poisons the tab). Shake, magnetometer
// and ambient light keep their single-object readings.
test("D42: orientation uses Page.setDeviceOrientationOverride and never the sensor override", async () => {
  const { call, cdp, pageOrientation, sensorEnabled } = setup({
    sensor: {
      read: ({ pageOrientation: pages }) => (pages.some((c) => c.op === "set")
        ? { installed: true, orientation: 1, lastOrientation: { alpha: 0, beta: 28, gamma: 6, absolute: false, isTrusted: true } }
        : { installed: true, orientation: 0, lastOrientation: null }),
    },
  });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "tilt", beta: 28, gamma: 6 });
  assert.equal(res.data.path, "page_device_orientation_override");
  assert.equal(res.data.applied.beta, 28);
  assert.equal(res.data.applied.gamma, 6);
  assert.equal(res.data.observed.last.beta, 28);
  assert.equal(res.data.observed.last.gamma, 6);
  assert.equal(res.data.observed.events, 1);
  const firstPage = pageOrientation.find((c) => c.op === "set");
  assert.equal(firstPage.beta, 28);
  assert.equal(firstPage.gamma, 6);
  const methods = cdp.calls.map((c) => c.method);
  const pageAt = methods.indexOf("Page.setDeviceOrientationOverride");
  const sensorAt = methods.indexOf("Emulation.setSensorOverrideEnabled");
  assert.ok(pageAt >= 0, "page override command was sent");
  assert.ok(sensorAt === -1 || pageAt < sensorAt, "page override is tried before any sensor override");
  assert.equal(sensorEnabled.length, 0, "no sensor override is enabled when the page event matches");
  assert.ok(pageOrientation.some((c) => c.op === "clear"), "page override is cleared in finally");
});

test("D43: -32601 from the Page override is a precise host gap and never enables the sensor override", async () => {
  const { call, cdp, sensorEnabled, sensorReadings, pageOrientation } = setup({
    pageOrientationError: "-32601 'DeviceOrientation.setDeviceOrientationOverride' wasn't found",
  });
  await assert.rejects(
    () => cdp.send(1, "Emulation.setSensorOverrideReadings", { type: "absolute-orientation", reading: [{ quaternion: { x: 0, y: 0, z: 0, w: 1 } }] }),
    /-32602/,
    "Chrome 156 rejects an array reading",
  );
  await assert.rejects(
    () => call({ tabId: 1, action: "sensor", sensorType: "tilt", beta: 28, gamma: 6 }),
    (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.deepEqual(err.details.missing, ["cdp_orientation_override_unavailable"]);
      assert.match(err.details.pageOverrideError, /-32601/);
      assert.equal(err.details.transport, "chrome.debugger");
      assert.equal(err.details.reason, "cdp_orientation_override_unavailable");
      assert.equal(err.details.observedEvents, 0);
      assert.match(err.hint, /browser-level CDP/);
      return true;
    },
  );
  assert.equal(sensorEnabled.length, 0, "orientation never calls setSensorOverrideEnabled");
  assert.equal(sensorReadings.length, 0, "no orientation sensor reading is pushed");
  assert.equal(pageOrientation.length, 0, "a failed page override is not cleared");
});

test("D44: ambient light uses the ambient-light type and one single-value object", async () => {
  const { call, sensorReadings } = setup({
    sensor: {
      supported: true,
      install: { installed: true, supported: true },
      read: { supported: true, ctor: "AmbientLightSensor", readings: 2, last: { illuminance: 420 }, error: null },
    },
  });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "light", sensorValue: 420 });
  assert.equal(sensorReadings.length, 1);
  assert.equal(sensorReadings[0].type, "ambient-light");
  assert.ok(!Array.isArray(sensorReadings[0].reading));
  assert.deepEqual(sensorReadings[0].reading, { single: 420 });
  assert.equal(res.data.applied.type, "ambient-light");
  assert.deepEqual(res.data.applied.reading, { single: 420 });
});

test("D45: shake sends xyz reading objects, not arrays", async () => {
  const { call, sensorReadings } = setup({
    sensor: { read: { installed: true, motion: 2, lastMotion: { x: 14, y: 8, z: 9.8, isTrusted: true } } },
  });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "shake", count: 2, intervalMs: 20 });
  const accel = sensorReadings.filter((r) => r.type === "accelerometer");
  const gyro = sensorReadings.filter((r) => r.type === "gyroscope");
  assert.equal(accel.length, 2);
  assert.equal(gyro.length, 2);
  for (const r of [...accel, ...gyro]) {
    assert.ok(!Array.isArray(r.reading), `${r.type} reading is one object`);
    assert.ok(r.reading.xyz && ["x", "y", "z"].every((k) => Number.isFinite(Number(r.reading.xyz[k]))), `${r.type} reading carries xyz`);
  }
  assert.equal(res.data.sensor, "devicemotion");
});

test("D46: a null-valued deviceorientation event is never counted as a success", async () => {
  const { call, sensorEnabled } = setup({
    sensor: {
      read: { installed: true, orientation: 1, lastOrientation: { alpha: null, beta: null, gamma: null, absolute: false, isTrusted: true } },
    },
  });
  await assert.rejects(
    () => call({ tabId: 1, action: "sensor", sensorType: "tilt", beta: 28, gamma: 6, timeoutMs: 80 }),
    (err) => {
      assert.equal(err.code, "E_ASSERTION_FAILED");
      assert.equal(err.details.reason, "null_orientation_event");
      assert.equal(err.details.observed.beta, null);
      assert.equal(err.details.observedEvents, 1);
      return true;
    },
  );
  assert.equal(sensorEnabled.length, 0, "orientation never falls back to a sensor override");
});

test("D47: hover_preview steps to an outside pre-entry point first so a parked cursor still fires pointerover", async () => {
  const hover = setup({ mouseRead: { events: { pointerover: 1, pointermove: 4, pointerdown: 0 } } });
  const res = await hover.call({ tabId: 1, action: "mouse", mouseAction: "hover_preview", x: 200, y: 200, toX: 200, toY: 200, dwellMs: 0 });
  assert.equal(res.data.mouseAction, "hover_preview");
  assert.equal(hover.mouse.some((e) => e.type === "mousePressed"), false);
  assert.ok(hover.mouse.length >= 4, "includes pre-entry move before target moves");
  const first = hover.mouse[0];
  assert.ok(first.x !== 200 || first.y !== 200, `first move (${first.x},${first.y}) must leave the parked point (200,200)`);
  const last = hover.mouse.at(-1);
  assert.ok(Math.abs(last.x - 200) <= 2 && Math.abs(last.y - 200) <= 2, "ends on the target hover coordinate");
});

test("D48: ambient_light sensor override falls back to { single: { value } } when CDP CBOR requires a map", async () => {
  const { call, sensorReadings } = setup({
    sensorSingleMapRequired: true,
    sensor: {
      supported: true,
      install: { installed: true, supported: true },
      read: ({ sensorReadings: sr }) => {
        const last = sr.at(-1)?.reading?.single;
        const val = typeof last === "object" ? last?.value : last;
        return val ? { supported: true, ctor: "AmbientLightSensor", readings: 1, last: { illuminance: val }, error: null } : null;
      },
    },
  });
  const res = await call({ tabId: 1, action: "sensor", sensorType: "ambient_light", sensorValue: 350, timeoutMs: 120 });
  assert.equal(res.data.sensorType, "ambient_light");
  assert.equal(res.data.observed.last.illuminance, 350);
  assert.ok(sensorReadings.some((r) => r.reading?.single?.value === 350), "pushed { single: { value: 350 } }");
});

test("D49: orientation rejects non-loopback browserWsUrl and fails closed when Page override returns -32601", async () => {
  const { call, sensorEnabled } = setup({
    pageOrientationError: "-32601 'DeviceOrientation.setDeviceOrientationOverride' wasn't found",
  });
  await assert.rejects(
    () => call({ tabId: 1, action: "sensor", sensorType: "tilt", beta: 28, gamma: 6, browserWsUrl: "ws://evil.example.com:9333/devtools/browser/123" }),
    (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.deepEqual(err.details.missing, ["cdp_orientation_override_unavailable"]);
      return true;
    },
  );
  assert.equal(sensorEnabled.length, 0);
});

test("D50: context-aware buildTypingSchedule disables rollover and default typos for password/otp fields", () => {
  const pw = buildTypingSchedule("the_secret_pass_123", { profile: "realistic", fieldType: "password", wpm: 75 });
  assert.equal(pw.some((k) => k.rollover), false, "password field never uses N-key rollover");
  assert.equal(pw.some((k) => k.typo), false, "password field suppresses default random typos");
  const normal = buildTypingSchedule("the_secret_pass_123", { profile: "realistic", fieldType: "text", wpm: 75, typoRate: 0 });
  const pwTotal = pw.reduce((s, k) => s + k.dwellMs + Math.max(0, k.flightMs), 0);
  const normalTotal = normal.reduce((s, k) => s + k.dwellMs + Math.max(0, k.flightMs), 0);
  assert.ok(pwTotal > normalTotal, "password typing uses a more deliberate cadence than plain text");
});

test("D51: Wave 6 kinematics — Sigma-Lognormal, Steering Law corridor, and Hick's Law decision latency", () => {
  const slnPts = buildSigmaLognormalPath({ x: 80, y: 120 }, { x: 540, y: 360 }, { width: 60, height: 32, seed: 42 });
  assert.ok(slnPts.length >= 10, "Sigma-Lognormal produces multi-sample trajectory");
  assert.equal(slnPts.at(-1).x, 540);
  assert.equal(slnPts.at(-1).y, 360);
  const fit = sigmaLognormalFit(slnPts);
  assert.ok(fit.strokes >= 1, "extracts at least 1 lognormal sub-movement stroke");
  assert.ok(Number.isFinite(fit.logMu) && fit.logSigma >= 0.05, `logSigma=${fit.logSigma}`);

  const steerPts = buildSteeringCorridorPath({ x: 100, y: 100 }, { x: 380, y: 240 }, {
    corridorWidth: 24,
    corner: { x: 380, y: 100 },
    seed: 17,
  });
  assert.ok(steerPts.length >= 10);
  const steer = steeringLawMetrics(steerPts, { corridorWidth: 24 });
  assert.ok(steer.indexOfDifficulty > 5, `steering ID=${steer.indexOfDifficulty}`);
  assert.ok(steer.expectedDurationMs > 200);

  const h1 = hicksDecisionMs(1);
  const h8 = hicksDecisionMs(8);
  assert.ok(h8 > h1 + 150, `8 choices (${h8}ms) adds logarithmic decision time over 1 choice (${h1}ms)`);
});

test("D52: Wave 6 session realism and mobile handedness + touch-gyro sensor consistency", async () => {
  const plan = simulateReadingPlan({ wordCount: 180, wpm: 240, viewportHeight: 700, saccadePx: 160 });
  assert.equal(plan.wordCount, 180);
  assert.ok(plan.fixations >= 6 && plan.steps.length === plan.fixations);
  assert.ok(plan.totalDwellMs >= 500);
  assert.ok(plan.totalScrollPx > 0);

  const warmup = sessionPacingMultiplier({ startedAt: 1000 }, { now: 2000 });
  const cruising = sessionPacingMultiplier({ startedAt: 1000 }, { now: 60_000 });
  const fatigued = sessionPacingMultiplier({ startedAt: 1000 }, { now: 600_000 });
  assert.equal(warmup.phase, "warm_up");
  assert.equal(cruising.phase, "steady");
  assert.equal(fatigued.phase, "fatigued");
  assert.ok(warmup.dwellMultiplier > cruising.dwellMultiplier, "initial action warms up slower than cruising speed");
  assert.ok(fatigued.dwellMultiplier > 1.05 && fatigued.recommendedTypoRate > cruising.recommendedTypoRate, "long session increases fatigue and typo rate");

  const rightSwipe = buildTouchGesturePoints("swipe", { x: 200, y: 500, toX: 200, toY: 220, handedness: "right" });
  const leftSwipe = buildTouchGesturePoints("swipe", { x: 200, y: 500, toX: 200, toY: 220, handedness: "left" });
  assert.equal(rightSwipe[0].touchPoints[0].rotationAngle, 28, "right-handed thumb contact ellipse tilts 28 deg");
  assert.equal(leftSwipe[0].touchPoints[0].rotationAngle, 332, "left-handed thumb contact ellipse tilts 332 deg (-28 deg)");
  assert.equal(rightSwipe[0].touchPoints[0].tiltX, 12);
  assert.equal(leftSwipe[0].touchPoints[0].tiltX, -12);

  const { cdp, sensorReadings, touches } = setup();
  const touchRes = await dispatchTouchGesture(cdp, 1, "tap", { x: 180, y: 420, handedness: "right", coupleMotion: true });
  assert.equal(touchRes.biometric.handedness, "right");
  assert.equal(touchRes.biometric.sensorCoupled, true);
  assert.ok(touches.length >= 2);
  assert.ok(sensorReadings.some((r) => r.type === "accelerometer"), "coupled touch dispatches accelerometer micro-impulse");
});

test("D53: Wave 6 substring selection, rich-text formatting, Shift-Click extend, and dragSelectedTo", () => {
  const spanExpr = substringSpanExpression({ query: "important phrase", occurrence: 1, select: true });
  assert.ok(spanExpr.includes("important phrase") && spanExpr.includes("getClientRects"));
  const fmtExpr = formatSelectionExpression(["bold", "highlight"], { color: "#ffeb3b" });
  assert.ok(fmtExpr.includes("fontWeight") && fmtExpr.includes("hiliteColor") && fmtExpr.includes("#ffeb3b"));
  const dragExpr = dragSelectedTextExpression({ toSelector: "#drop-zone", toX: 420, toY: 310 });
  assert.ok(dragExpr.includes("#drop-zone") && dragExpr.includes("caretRangeFromPoint"));
});

test("D54: Wave 6 modern CDP sensors — posture, compute_pressure, idle, and media_features", async () => {
  const { call, cdp } = setup();

  const postureRes = await call({ tabId: 1, action: "sensor", sensorType: "posture", posture: "folded" });
  assert.equal(postureRes.data.sensorType, "posture");
  assert.equal(postureRes.data.applied.posture, "folded");
  assert.equal(postureRes.data.observed.postureType, "folded");
  assert.ok(cdp.callsOf("Emulation.setDevicePostureOverride").length >= 1);
  assert.ok(cdp.callsOf("Emulation.clearDevicePostureOverride").length >= 1);

  const pressureRes = await call({ tabId: 1, action: "sensor", sensorType: "compute_pressure", state: "serious" });
  assert.equal(pressureRes.data.sensorType, "compute_pressure");
  assert.equal(pressureRes.data.applied.state, "serious");
  assert.equal(pressureRes.data.observed.last.state, "serious");
  assert.ok(cdp.callsOf("Emulation.setPressureStateOverride").length >= 1);

  const idleRes = await call({ tabId: 1, action: "sensor", sensorType: "idle", isUserActive: false, isScreenUnlocked: true });
  assert.equal(idleRes.data.sensorType, "idle");
  assert.equal(idleRes.data.applied.isUserActive, false);
  assert.ok(cdp.callsOf("Emulation.setIdleOverride").length >= 1);
  assert.ok(cdp.callsOf("Emulation.clearIdleOverride").length >= 1);

  const mediaRes = await call({ tabId: 1, action: "sensor", sensorType: "media_features", colorScheme: "dark", contrast: "more" });
  assert.equal(mediaRes.data.sensorType, "media_features");
  assert.equal(mediaRes.data.observed.prefersColorSchemeDark, true);
  assert.equal(mediaRes.data.observed.prefersContrastMore, true);
  assert.ok(cdp.callsOf("Emulation.setEmulatedMedia").length >= 2);
});




