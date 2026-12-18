// Human core slice guard (human-slices lane).
//
// The move-only split of lib/human.js into lib/human/*.mjs and of
// hover/scroll/press_key out of lib/tools.js must not change the public
// surface, the tool registry, the registration order, or the CDP payloads.

import test from "node:test";
import assert from "node:assert/strict";
import * as human from "../../lib/human.js";
import * as humanIndex from "../../lib/human/index.mjs";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";

// Snapshot of the pre-split public surface of lib/human.js. Every name must
// stay exported and stay callable; additions are allowed only with a new test.
const HUMAN_EXPORTS = [
  "buildBezierPath",
  "buildTouchGesturePoints",
  "buildTypingSchedule",
  "buildTypingScheduleV2",
  "buildWindMousePath",
  "dispatchTouchGesture",
  "fittsDurationMs",
  "getLastCursor",
  "minJerk",
  "moveHumanPointer",
  "pickTargetPoint",
  "planHoldSteps",
  "planSliderSteps",
  "setLastCursor",
].sort();

// Snapshot of TOOLS insertion order before the extraction (47 tools).
const TOOL_ORDER = [
  "tabs_list", "tabs_open", "tabs_close", "tabs_activate", "tabs_lease",
  "navigate", "navigate_back", "navigate_forward", "navigate_reload",
  "snapshot", "find", "hover", "set_value", "press_key", "scroll",
  "screenshot", "read_text", "evaluate", "cdp_raw", "console_messages",
  "wait_for", "fill_form", "select_option", "checkbox", "cookies", "network",
  "downloads", "upload_file", "handle_dialog", "status", "set_browser_label",
  "reload_self", "release", "pdf", "emulate", "audit", "highlight", "trace",
  "session_export", "session_import", "visual_diff", "click", "type",
  "assert", "webmcp_list", "webmcp_call", "capabilities",
];

function setup() {
  createChromeMock({
    tabs: [{ id: 1, title: "Core", url: "https://core.test/", active: true, windowId: 10 }],
  });
  const mouse = [];
  const keys = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") {
      mouse.push(params);
      return {};
    }
    if (method === "Input.dispatchKeyEvent") {
      keys.push(params);
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("scrollX")) {
        return { result: { value: JSON.stringify({ x: 0, y: 600, h: 800 }) } };
      }
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, mouse, keys, call: (name, args) => TOOLS.get(name)(args) };
}

test("H1.1: lib/human.js keeps every pre-split export as a function", () => {
  // Additions are allowed for feature lanes; removals/renames are not.
  for (const name of HUMAN_EXPORTS) {
    assert.equal(typeof human[name], "function", `${name} must stay a function`);
  }
});

test("H1.2: the original 47 tools stay registered in the original order", async () => {
  setup();
  const keys = [...TOOLS.keys()];
  assert.ok(TOOLS.size >= TOOL_ORDER.length, `expected at least ${TOOL_ORDER.length} tools, got ${TOOLS.size}`);
  // Feature lanes may add tools; they may not reorder or remove an original one.
  assert.deepEqual(keys.filter((k) => TOOL_ORDER.includes(k)), TOOL_ORDER);
});

test("H1.8: lib/human/index.mjs exposes every facade export by reference", () => {
  for (const name of HUMAN_EXPORTS) {
    assert.equal(humanIndex[name], human[name], `${name} must be the same binding`);
  }
});

test("H1.3: hover keeps the mouseMoved payload for the non-human path", async () => {
  const { mouse, call } = setup();
  const res = await call("hover", { tabId: 1, x: 123, y: 45 });
  const moves = mouse.filter((m) => m.type === "mouseMoved");
  // movePointer emits the transit, then hover re-asserts the hover position with
  // explicit button/pointerType so pages that key off pointerType see a mouse.
  assert.equal(moves.length, 2);
  assert.deepEqual(moves[0], { type: "mouseMoved", x: 123, y: 45, buttons: 0 });
  assert.deepEqual(moves[1], {
    type: "mouseMoved",
    x: 123,
    y: 45,
    button: "none",
    buttons: 0,
    pointerType: "mouse",
  });
  assert.match(res.text, /^Hover /);
  assert.equal(res.data.tabId, 1);
  assert.equal(res.data.x, 123);
  assert.equal(res.data.y, 45);
  assert.equal(res.data.ref, null);
});

test("H1.4: press_key keeps keyDown/keyUp pairs, hold and repeat semantics", async () => {
  const { keys, call } = setup();
  const res = await call("press_key", { tabId: 1, key: "a", repeat: 2, activate: false });
  assert.deepEqual(
    keys.map((k) => k.type),
    ["keyDown", "keyUp", "keyDown", "keyUp"],
  );
  assert.ok(keys.every((k) => k.key === "a" && k.code === "KeyA"));
  assert.equal(res.data.key, "a");
  assert.equal(res.data.heldMs, 0);
  assert.equal(res.data.repeat, 2);
  assert.equal(res.text, 'Key "a" (a) x2');
});

test("H1.5: scroll stays registered; gesture behavior is owned by human-scroll.test.mjs", async () => {
  const { call } = setup();
  const res = await call("scroll", { tabId: 1, delta_x: 10, delta_y: -300, x: 11, y: 22 });
  assert.equal(res.data.tabId, 1);
  assert.ok(res.text.startsWith("Scroll "), `unexpected text: ${res.text}`);
});

// ---------------------------------------------------------------- human-runtime
// Media/stop_loading/window controls added by the human-runtime lane. Each
// test asserts the declared path (dom vs cdp vs chrome.windows) and the
// observed value, and that an unavailable host is E_UNSUPPORTED.

function setupRuntime({ media = null, pageViewport = null } = {}) {
  const chrome = createChromeMock({
    tabs: [{ id: 1, title: "Runtime", url: "https://runtime.test/", active: true, windowId: 10 }],
    windows: [{ id: 10, focused: false, width: 1280, height: 800 }],
  });
  const calls = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    calls.push({ method, params });
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      const action = /const action="([a-z]+)"/.exec(expr)?.[1] ?? null;
      if (expr.includes("querySelectorAll('video,audio')") && media) {
        const applied = action === "seek" ? { currentTime: 30 } : action === "volume" ? { volume: 0.4, muted: false } : action === "pause" ? { paused: true } : action === "fullscreen" ? { fullscreen: true } : { playing: true };
        return { result: { value: { ok: true, applied, observed: { tag: "video", paused: action === "pause", currentTime: action === "seek" ? 30 : 1.2, duration: 120, volume: 0.4, muted: false, readyState: 4, fullscreen: action === "fullscreen" } } } };
      }
      if (expr.includes("querySelectorAll('video,audio')")) return { result: { value: { ok: false, reason: "no_media_element" } } };
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      if (expr.includes("window.innerWidth")) return { result: { value: pageViewport } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { chrome, cdp, calls, call: (name, args) => TOOLS.get(name)(args) };
}

test("R1.4: media play/seek are declared via=dom and return the observed media state", async () => {
  const { call } = setupRuntime({ media: true });
  const play = await call("media", { tabId: 1, action: "play" });
  assert.equal(play.data.via, "dom");
  assert.equal(play.data.fallbackReason, null);
  assert.deepEqual(play.data.applied, { playing: true });
  assert.equal(play.data.observed.tag, "video");
  const seek = await call("media", { tabId: 1, action: "seek", value: 30 });
  assert.deepEqual(seek.data.applied, { currentTime: 30 });
  assert.equal(seek.data.observed.currentTime, 30);
});

test("R1.5: media on a page with no <video>/<audio> is E_UNSUPPORTED, not a fake ok", async () => {
  const { call } = setupRuntime({ media: false });
  const err = await call("media", { tabId: 1, action: "play" }).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.code, "E_UNSUPPORTED");
  assert.equal(err.details.reason, "no_media_element");
});

test("R1.6: stop_loading uses CDP Page.stopLoading and reports via=cdp", async () => {
  const { call, calls } = setupRuntime();
  const res = await call("stop_loading", { tabId: 1 });
  assert.equal(res.data.via, "cdp");
  assert.deepEqual(res.data.applied, { stopped: true });
  assert.ok(calls.some((c) => c.method === "Page.stopLoading"));
});

test("R1.7: resize_window/activate_window use chrome.windows and report the observed bounds/focus", async () => {
  const { call, chrome } = setupRuntime();
  const resized = await call("resize_window", { tabId: 1, width: 900, height: 700 });
  assert.equal(resized.data.via, "chrome.windows");
  assert.deepEqual(resized.data.applied, { width: 900, height: 700 });
  assert.equal(resized.data.observed.width, 900);
  assert.equal(resized.data.observed.height, 700);
  const activated = await call("activate_window", { tabId: 1, activate: false });
  assert.deepEqual(activated.data.applied, { focused: true });
  assert.equal(activated.data.observed.focused, true);
  const updates = chrome.calls.filter((c) => c.name === "windows.update").map((c) => c.args);
  assert.ok(updates.some(([, props]) => props.state === "normal" && props.width === 900 && props.height === 700));
  assert.ok(updates.some(([, props]) => props.focused === true));
});

test("R1.7b: resize_window reports the measured page viewport separately from OS window bounds", async () => {
  const { call } = setupRuntime({ pageViewport: { innerWidth: 1280, innerHeight: 800, clientWidth: 1280, clientHeight: 800, scrollWidth: 1280 } });
  const resized = await call("resize_window", { tabId: 1, width: 1440, height: 900 });
  assert.deepEqual(resized.data.applied, { width: 1440, height: 900 });
  assert.deepEqual(resized.data.observed.pageViewport, { innerWidth: 1280, innerHeight: 800, clientWidth: 1280, clientHeight: 800, scrollWidth: 1280 });
  assert.equal(resized.data.observed.pageViewportMatchesRequested, false);
});

test("R1.8: a host without chrome.windows reports E_UNSUPPORTED for resize/activate", async () => {
  const { call } = setupRuntime();
  const saved = globalThis.chrome.windows;
  delete globalThis.chrome.windows;
  try {
    for (const name of ["resize_window", "activate_window"]) {
      const err = await call(name, { tabId: 1, width: 800, height: 600 }).then(() => null, (e) => e);
      assert.ok(err, `${name} must throw`);
      assert.equal(err.code, "E_UNSUPPORTED");
    }
  } finally {
    globalThis.chrome.windows = saved;
  }
});
