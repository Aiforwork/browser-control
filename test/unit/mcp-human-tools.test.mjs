// human-mcp lane: 1:1 contract between the runtime registry, protocol.js,
// the chrome_act action map and the capability manifest.
//
// The MCP schema is the only schema source, so this test reads mcp/src/index.js
// as text instead of importing it (importing starts the stdio server). The
// runtime registry is built for real, which is what catches the five chord
// actions that lib/tools/keyboard.js registers inside a loop.
//
// Integration note (human-v2): the six actions that used to sit in
// `PENDING_RUNTIME` (drag_and_drop, media, resize_window, activate_window,
// clear, stop_loading) are registered by the runtime now. Wave 3 adds five
// interaction actions (ime, place_caret, marquee, select_range, tab_order) and
// the K/A set adds eleven more (drag_handle, exit_intent, autofill_pick,
// snap_window, alt_tab, orientation, tilt, shake, permission, voice,
// biometric). Wave 4 adds the grouped `device` tool, which keeps the
// page/browser device surface at one MCP name instead of six. perf_trace adds
// one tool that reads the CDP Tracing buffer. The pending seam stays deleted,
// so this file asserts 98/98 with no pending names and no empty-list escape
// hatch.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import * as protocol from "../../lib/protocol.js";
import { buildCapabilities, capabilityFor } from "../../lib/capabilities.js";

const { TOOL_NAMES } = protocol;

const MCP_SRC = readFileSync(new URL("../../mcp/src/index.js", import.meta.url), "utf8");
const CAP_SRC = readFileSync(new URL("../../lib/capabilities.js", import.meta.url), "utf8");

const NEW_ACTIONS = [
  "mouse_move",
  "drag",
  "select_text",
  "mouse_out",
  "page_scroll",
  "scroll_into_view",
  "key_down",
  "key_up",
  "hotkey",
  "copy",
  "cut",
  "paste",
  "undo",
  "redo",
  "select_all",
  "autocomplete",
  "focus",
  "blur",
  "validate",
  "toggle",
  "radio",
  "date",
  "slider",
  "submit",
  "reset",
  "touch",
];
const BASE_COUNT = 47;
// Declared by human-mcp-v2 as PENDING_RUNTIME and landed by the
// human-runtime-v2 lane; they are ordinary registered actions now.
const RUNTIME_LANDED_ACTIONS = [
  "drag_and_drop",
  "media",
  "resize_window",
  "activate_window",
  "clear",
  "stop_loading",
];
// Wave 3 runtime actions, landed on feat/wave3-features before this contract.
const WAVE3_ACTIONS = ["ime", "place_caret", "marquee", "select_range", "tab_order"];
// Wave-3 K/A runtime actions: two are OS/native-only (alt_tab, voice,
// biometric) and answer E_UNSUPPORTED, but they are declared surface.
const WAVE3_KA_ACTIONS = ["drag_handle", "exit_intent", "autofill_pick", "snap_window", "alt_tab", "orientation", "tilt", "shake", "permission", "voice", "biometric"];
// Wave 4: one grouped device tool, six sub-actions, no alias at this layer.
const WAVE4_ACTIONS = ["device"];
// Wave 5 (Wave A drawing motor): organic curved multi-stroke execution.
const WAVE5_DRAW_ACTIONS = ["stroke_path"];
// Wave 5B (Universal canvas probe): read-only canvas geometry & pointer-mode probing on chrome_page.
const WAVE5_PAGE_ACTIONS = ["canvas_inspect"];
// Perf trace: one tool (`start|stop|status`) that reads the CDP Tracing buffer.
// TikTok batch follow (one grouped tool, session-scoped, no ref surface).
const TIKTOK_ACTIONS = ["tiktok_follow"];
const PERF_ACTIONS = ["perf_trace"];
const ACTIONS = [...NEW_ACTIONS, ...RUNTIME_LANDED_ACTIONS, ...WAVE3_ACTIONS, ...WAVE3_KA_ACTIONS, ...WAVE4_ACTIONS, ...WAVE5_DRAW_ACTIONS];
const EXPECTED_COUNT = BASE_COUNT + ACTIONS.length + WAVE5_PAGE_ACTIONS.length + TIKTOK_ACTIONS.length + PERF_ACTIONS.length;
const DESTRUCTIVE = ["cut", "submit", "reset", "clear"];
const READ_ONLY = ["validate"];
const OPEN_WORLD = ["hotkey", "copy", "cut", "paste", "submit", "touch", "media", "activate_window"];

function block(name) {
  const start = MCP_SRC.indexOf(`const ${name} = {`);
  assert.ok(start >= 0, `${name} missing from mcp/src/index.js`);
  const end = MCP_SRC.indexOf("};", start);
  return MCP_SRC.slice(start, end);
}

function mapOf(name) {
  return Object.fromEntries(
    [...block(name).matchAll(/^\s*([A-Za-z0-9_]+):\s*"([A-Za-z0-9_]+)"/gm)].map((m) => [m[1], m[2]]),
  );
}

const ACT_ACTIONS = mapOf("ACT_ACTIONS");

function chromeActSchema() {
  const start = MCP_SRC.indexOf('"chrome_act",');
  assert.ok(start >= 0);
  const end = MCP_SRC.indexOf("async ({ action, ...args })", start);
  assert.ok(end > start);
  return MCP_SRC.slice(start, end);
}

function registryNames() {
  createChromeMock({
    tabs: [{ id: 1, title: "Contract", url: "https://contract.test/", active: true, windowId: 1 }],
  });
  registerTools({}, new FakeCdp(() => ({})), { store: new SnapshotStore(), getConfig: () => ({}) });
  return [...TOOLS.keys()];
}

test("M1.1: protocol declares the 47 base tools plus the human actions and perf_trace", () => {
  assert.equal(EXPECTED_COUNT, 100, "47 base + 50 human actions + canvas_inspect + perf_trace + tiktok_follow");
  assert.equal(TOOL_NAMES.length, EXPECTED_COUNT);
  assert.equal(new Set(TOOL_NAMES).size, EXPECTED_COUNT, "no duplicate names");
  assert.deepEqual(TOOL_NAMES.slice(BASE_COUNT), [...ACTIONS, ...WAVE5_PAGE_ACTIONS, ...TIKTOK_ACTIONS, ...PERF_ACTIONS]);
  assert.equal(TOOL_NAMES.at(-1), "perf_trace", "perf_trace is declared last");
  assert.equal(TOOL_NAMES[BASE_COUNT - 1], "webmcp_call", "existing order is preserved");
});

test("M1.2: runtime TOOLS registry is 1:1 with protocol, with no pending gap", () => {
  const names = registryNames();
  assert.equal(names.length, EXPECTED_COUNT, "all 100 tools registered");
  assert.equal(new Set(names).size, names.length, "each tool is registered exactly once");
  const extra = names.filter((n) => !TOOL_NAMES.includes(n));
  assert.deepEqual(extra, [], "runtime tools missing from protocol.js");
  const missing = TOOL_NAMES.filter((n) => !names.includes(n));
  assert.deepEqual(missing, [], "protocol names the runtime does not register");
  // 1:1 in both directions: same 96 names, no aliases, no extras.
  assert.deepEqual([...names].sort(), [...TOOL_NAMES].sort(), "registry set equals protocol set");
  // The pending seam must stay deleted, not merely emptied: an empty list would
  // silently absorb the next declared-but-unregistered action.
  assert.equal(Object.hasOwn(protocol, "PENDING_RUNTIME"), false, "PENDING_RUNTIME is gone");
});

test("M1.3: every human action maps 1:1 to the runtime tool of the same name", () => {
  for (const action of ACTIONS) {
    assert.equal(ACT_ACTIONS[action], action, `chrome_act action ${action}`);
  }
  assert.equal(new Set(ACTIONS.map((a) => ACT_ACTIONS[a])).size, ACTIONS.length, "no alias in this layer");
});

test("M1.4: every protocol tool is reachable from an MCP action map or direct call", () => {
  const reachable = new Set([
    ...Object.values(mapOf("TAB_ACTIONS")),
    ...Object.values(mapOf("PAGE_ACTIONS")),
    ...Object.values(ACT_ACTIONS),
    ...[...MCP_SRC.matchAll(/call\(\s*"([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
  ]);
  const unreachable = TOOL_NAMES.filter((n) => !reachable.has(n));
  assert.deepEqual(unreachable, []);
  const unknown = [...reachable].filter((n) => !TOOL_NAMES.includes(n));
  assert.deepEqual(unknown, [], "MCP maps to a runtime method that does not exist");
});

test("M1.5: chrome_act schema declares the params each new action needs", () => {
  const schema = chromeActSchema();
  const required = {
    mouse_move: ["dx", "dy", "steps", "durationMs", "jitter"],
    drag: ["from", "to", "holdMs", "steps"],
    select_text: ["anchor", "focus", "startRef", "endRef"],
    mouse_out: ["leaveTo", "blur"],
    page_scroll: ["direction", "count"],
    scroll_into_view: ["align", "force"],
    key_down: ["modifiers"],
    key_up: ["modifiers"],
    hotkey: ["keys", "chord"],
    copy: ["holdMs"],
    cut: ["holdMs"],
    paste: ["text"],
    undo: ["holdMs"],
    redo: ["holdMs"],
    select_all: ["holdMs"],
    autocomplete: ["strategy", "keyDelayMs"],
    validate: ["valid"],
    toggle: ["checked"],
    radio: ["label"],
    date: ["date", "value"],
    slider: ["value"],
    touch: ["gesture", "angle", "scale", "steps"],
    drag_and_drop: ["from", "to", "holdMs", "steps"],
    media: ["mediaAction"],
    resize_window: ["width", "height"],
    ime: ["text", "language"],
    place_caret: ["offset"],
    marquee: ["from", "to"],
    select_range: ["start", "end"],
    tab_order: ["count", "direction", "trap", "container"],
    drag_handle: ["deltaX", "deltaY", "minDelta", "handle", "approachMs"],
    exit_intent: ["startY", "overshoot", "timeoutMs"],
    autofill_pick: ["option", "settleMs", "verifyMs"],
    snap_window: ["state"],
    orientation: ["alpha", "beta", "gamma", "absolute", "tolerance"],
    tilt: ["alpha", "beta", "gamma", "tolerance"],
    shake: ["count", "amplitude", "timeoutMs"],
    permission: ["permissionAction", "origin", "name"],
    stroke_path: ["strokes", "points", "bezier", "style", "pace", "pointerMode", "taperIn", "taperOut", "roughness", "hoverTransit", "normalized", "canvasRect", "clampToBounds", "autoCanvas"],
    device: [
      "windowAction",
      "gesture",
      "penAction",
      "mouseAction",
      "sensorType",
      "sensorValue",
      "sensorValues",
      "latitude",
      "longitude",
      "accuracy",
      "dx",
      "dy",
      "thresholdPx",
      "dwellMs",
      "level",
      "charging",
      "chargingTime",
      "dischargingTime",
      "systemAction",
      "name",
      "confirm",
      "x",
      "y",
      "toX",
      "toY",
      "steps",
      "pressure",
      "tiltX",
      "tiltY",
      "twist",
      "buttons",
      "timeoutMs",
    ],
  };
  for (const [action, fields] of Object.entries(required)) {
    assert.ok(action in ACT_ACTIONS, `${action} present in ACT_ACTIONS`);
    for (const field of fields) {
      assert.match(schema, new RegExp(`\\b${field}:\\s`), `${action} needs schema field ${field}`);
    }
  }
  assert.match(schema, /z\.enum\(\[[^\]]*"rotate"[^\]]*"drag"[^\]]*"fling"[^\]]*\]\)/, "touch gesture enum");
  assert.match(schema, /gesture:\s*z\.enum\(\[[^\]]*"swipe"[^\]]*\]\)/, "touch/click gesture enum");
  for (const field of ["until", "pauseMs", "backtrack", "horizontal", "mode", "deltaX", "deltaY"]) {
    assert.match(schema, new RegExp(`\\b${field}:\\s`), `scroll needs schema field ${field}`);
  }
});

test("M1.6: chrome_act only accepts actions from ACT_ACTIONS", () => {
  const schema = chromeActSchema();
  assert.match(schema, /action:\s*z\.enum\(Object\.keys\(ACT_ACTIONS\)\)/);
  assert.equal(Object.hasOwn(ACT_ACTIONS, "not_a_real_action"), false);
  const accepted = new Set(Object.keys(ACT_ACTIONS));
  assert.throws(() => {
    if (!accepted.has("not_a_real_action")) throw new Error("action khong hop le");
  }, /khong hop le/);
});

test("M1.7: capabilities cover every action with all four risk flags", () => {
  const doc = buildCapabilities({ version: "test", toolNames: TOOL_NAMES });
  assert.equal(doc.toolCount, EXPECTED_COUNT);
  assert.equal(doc.riskCounts.read + doc.riskCounts.write + doc.riskCounts.destructive, EXPECTED_COUNT);
  for (const action of ACTIONS) {
    const entry = doc.tools.find((t) => t.name === action);
    assert.ok(entry, `${action} listed by buildCapabilities`);
    for (const flag of ["readOnly", "destructive", "idempotent", "openWorld"]) {
      assert.equal(typeof entry[flag], "boolean", `${action}.${flag} must be a boolean`);
    }
    assert.equal(entry.requiresConfirm, entry.destructive, `${action} confirm follows destructive`);
    assert.deepEqual(capabilityFor(action), entry);
  }
});

test("M1.8: risk intent is explicit per action (read/destructive/openWorld/idempotent)", () => {
  for (const action of READ_ONLY) {
    assert.equal(capabilityFor(action).risk, "read");
    assert.equal(capabilityFor(action).readOnly, true);
  }
  for (const action of DESTRUCTIVE) {
    assert.equal(capabilityFor(action).destructive, true, `${action} destructive`);
    assert.equal(capabilityFor(action).requiresConfirm, true, `${action} needs confirm`);
  }
  for (const action of ACTIONS.filter((a) => !DESTRUCTIVE.includes(a))) {
    assert.equal(capabilityFor(action).destructive, false, `${action} must not be destructive`);
    assert.equal(capabilityFor(action).requiresConfirm, false, `${action} must not ask confirm`);
  }
  for (const action of OPEN_WORLD) assert.equal(capabilityFor(action).openWorld, true, `${action} openWorld`);
  for (const action of ["focus", "blur", "toggle", "radio", "date", "slider", "mouse_move", "touch", "place_caret", "select_range", "autofill_pick", "snap_window", "orientation", "tilt", "permission"]) {
    assert.equal(capabilityFor(action).idempotent, true, `${action} idempotent`);
  }
  for (const action of ["drag", "page_scroll", "key_down", "paste", "undo", "redo", "autocomplete", "ime", "marquee", "tab_order", "drag_handle", "exit_intent", "alt_tab", "shake", "voice", "biometric"]) {
    assert.equal(capabilityFor(action).idempotent, false, `${action} must not claim idempotent`);
  }
});

test("M1.9: late-landed human actions carry explicit risk metadata, never a default", () => {
  const EXPECTED = {
    drag_and_drop: { destructive: false, idempotent: false, openWorld: false },
    media: { destructive: false, idempotent: true, openWorld: true },
    resize_window: { destructive: false, idempotent: true, openWorld: false },
    activate_window: { destructive: false, idempotent: true, openWorld: true },
    clear: { destructive: true, idempotent: true, openWorld: false },
    stop_loading: { destructive: false, idempotent: true, openWorld: false },
  };
  for (const action of RUNTIME_LANDED_ACTIONS) {
    const entry = capabilityFor(action);
    // The source of truth must name the action; a name that only reaches the
    // default branch of capabilityFor would silently ship "write, not idempotent".
    assert.match(CAP_SRC, new RegExp(`\\b${action}:\\[`), `${action} needs an explicit risk tuple`);
    assert.equal(entry.readOnly, false, `${action} is not read-only`);
    for (const [flag, value] of Object.entries(EXPECTED[action])) {
      assert.equal(entry[flag], value, `${action}.${flag}`);
    }
    // Same convention as cut/submit/reset: `destructive` is the flag that
    // drives requiresConfirm, `risk` stays "write" for a write that asks confirm.
    assert.equal(entry.destructive, EXPECTED[action].destructive, `${action}.destructive`);
    assert.equal(entry.requiresConfirm, entry.destructive, `${action} confirm follows destructive`);
  }
  assert.equal(capabilityFor("media").idempotent, true, "play/pause/seek re-apply safely");
  assert.equal(capabilityFor("activate_window").openWorld, true, "it raises a window outside the page");
  assert.equal(capabilityFor("clear").requiresConfirm, true, "clearing typed content is destructive");
  for (const action of RUNTIME_LANDED_ACTIONS.filter((a) => a !== "clear")) {
    assert.equal(capabilityFor(action).destructive, false, `${action} must not be destructive`);
    assert.equal(capabilityFor(action).requiresConfirm, false, `${action} must not ask confirm`);
  }
});

test("M1.12: wave-3 actions have explicit risk tuples and a tab_order guard", () => {
  const EXPECTED = {
    ime: { idempotent: false, openWorld: false },
    place_caret: { idempotent: true, openWorld: false },
    marquee: { idempotent: false, openWorld: false },
    select_range: { idempotent: true, openWorld: false },
    tab_order: { idempotent: false, openWorld: false },
  };
  for (const action of WAVE3_ACTIONS) {
    assert.match(CAP_SRC, new RegExp(`\\b${action}:\\[`), `${action} needs an explicit risk tuple`);
    const entry = capabilityFor(action);
    assert.equal(entry.readOnly, false, `${action} is not read-only`);
    assert.equal(entry.destructive, false, `${action} is not destructive`);
    assert.equal(entry.requiresConfirm, false, `${action} does not ask confirm`);
    for (const [flag, value] of Object.entries(EXPECTED[action])) {
      assert.equal(entry[flag], value, `${action}.${flag}`);
    }
  }
  const schema = chromeActSchema();
  assert.match(schema, /direction:\s*z\.enum\(\[[^\]]*"forward"[^\]]*"backward"[^\]]*\]\)/, "tab_order direction enum");
  const handlerStart = MCP_SRC.indexOf('if (action === "tab_order")');
  const handler = MCP_SRC.slice(handlerStart, handlerStart + 1400);
  assert.match(handler, /direction === "backward"/, "backward is rejected, not silently forwarded");
  assert.match(handler, /trap === true && !rest\.container/, "trap needs a container");
  assert.match(handler, /return dispatch\(ACT_ACTIONS, action, rest\)/, "MCP-only fields are stripped");
});

test("M1.13: K/A actions carry explicit risk tuples; permission is sensitive; unsupported stays declared", () => {
  const EXPECTED = {
    drag_handle: { idempotent: false, openWorld: false },
    exit_intent: { idempotent: false, openWorld: false },
    autofill_pick: { idempotent: true, openWorld: false },
    snap_window: { idempotent: true, openWorld: true },
    alt_tab: { idempotent: false, openWorld: true },
    orientation: { idempotent: true, openWorld: false },
    tilt: { idempotent: true, openWorld: false },
    shake: { idempotent: false, openWorld: false },
    permission: { idempotent: true, openWorld: false },
    voice: { idempotent: false, openWorld: true },
    biometric: { idempotent: false, openWorld: true },
  };
  for (const action of WAVE3_KA_ACTIONS) {
    assert.match(CAP_SRC, new RegExp(`\\b${action}:\\[`), `${action} needs an explicit risk tuple`);
    const entry = capabilityFor(action);
    assert.equal(entry.readOnly, false, `${action} is not read-only`);
    assert.equal(entry.destructive, false, `${action} is not destructive`);
    assert.equal(entry.requiresConfirm, false, `${action} does not ask confirm`);
    for (const [flag, value] of Object.entries(EXPECTED[action])) {
      assert.equal(entry[flag], value, `${action}.${flag}`);
    }
  }
  assert.equal(capabilityFor("permission").sensitive, true, "permission changes a security setting");
  for (const action of ["alt_tab", "voice", "biometric"]) {
    assert.ok(TOOL_NAMES.includes(action), `${action} is declared even though the runtime refuses it`);
    assert.ok(action in ACT_ACTIONS, `${action} is reachable from chrome_act`);
  }
  const start = MCP_SRC.indexOf('if (action === "permission")');
  const handler = MCP_SRC.slice(start, start + 600);
  assert.match(handler, /permissionAction \?\? "status"/, "permission sub-action defaults to status");
  assert.match(handler, /action: permissionAction \?\? "status"/, "sub-action replaces chrome_act action");
});

test("M1.10: one contract view drift is reported as a single missing-names line", () => {
  const protocol = new Set(TOOL_NAMES);
  const capabilities = new Set(
    buildCapabilities({ version: "test", toolNames: TOOL_NAMES }).tools.map((t) => t.name),
  );
  const actions = new Set([
    ...Object.values(mapOf("TAB_ACTIONS")),
    ...Object.values(mapOf("PAGE_ACTIONS")),
    ...Object.values(ACT_ACTIONS),
    ...[...MCP_SRC.matchAll(/call\(\s*"([A-Za-z0-9_]+)"/g)].map((m) => m[1]),
  ]);

  const drift = (views) => {
    const all = new Set([...views.protocol, ...views.capabilities, ...views.actions]);
    const missing = [...all]
      .filter((n) => !views.protocol.has(n) || !views.capabilities.has(n) || !views.actions.has(n))
      .sort();
    return missing.length ? [`MISSING human-mcp: ${missing.join(", ")}`] : [];
  };

  assert.deepEqual(drift({ protocol, capabilities, actions }), [], "protocol == capabilities == chrome_act");
  assert.equal(protocol.size, capabilities.size, "one capabilities entry per protocol name");
  for (const name of protocol) assert.ok(actions.has(name), `${name} has no chrome_act action`);

  const withoutMedia = new Set([...actions].filter((n) => n !== "media"));
  const withoutMediaProtocol = new Set([...protocol].filter((n) => n !== "stop_loading"));
  assert.deepEqual(drift({ protocol, capabilities, actions: withoutMedia }), ["MISSING human-mcp: media"]);
  assert.deepEqual(
    drift({ protocol: withoutMediaProtocol, capabilities, actions }),
    ["MISSING human-mcp: stop_loading"],
    "a capabilities entry with no protocol name is drift too",
  );
  assert.deepEqual(drift({ protocol, capabilities: new Set(), actions }), [
    `MISSING human-mcp: ${[...protocol].sort().join(", ")}`,
  ]);
});

test("M1.11: media takes its sub-action from mediaAction, not from chrome_act action", () => {
  const schema = chromeActSchema();
  assert.match(
    schema,
    /mediaAction:\s*z\s*\.enum\(\[[^\]]*"play"[^\]]*"pause"[^\]]*"seek"[^\]]*"volume"[^\]]*"fullscreen"[^\]]*\]\)/,
    "mediaAction enum has exactly the 5 real actions",
  );
  assert.doesNotMatch(schema, /mediaAction:\s*z\s*\.enum\(\[[^\]]*"zoom"/, "zoom must be absent from mediaAction enum");
  assert.doesNotMatch(schema, /mediaAction:\s*z\s*\.enum\(\[[^\]]*"status"/, "no phantom media action");
  const handler = MCP_SRC.slice(MCP_SRC.indexOf('if (action === "media")'), MCP_SRC.indexOf("return dispatch(ACT_ACTIONS, action, args);"));
  assert.match(handler, /if \(!args\.mediaAction\)/, "missing mediaAction must throw, not guess");
  assert.doesNotMatch(handler, /"zoom"/, "zoom must not appear in the media handler error message");
  assert.match(handler, /return dispatch\(ACT_ACTIONS, action, \{ \.\.\.rest, action: mediaAction \}\)/, "sub-action is forwarded");
});

test("M1.14: device is one grouped tool with eight sub-actions and honest OS denial", () => {
  // 1:1 wiring: chrome_act action "device" -> runtime tool "device", no alias.
  assert.equal(ACT_ACTIONS.device, "device", "grouped tool maps to itself");
  assert.ok(TOOL_NAMES.includes("device"), "declared in protocol.js");
  assert.match(CAP_SRC, /\bdevice:\[/, "device needs an explicit risk tuple");

  const entry = capabilityFor("device");
  assert.equal(entry.risk, "write", "top-level device is a write");
  assert.equal(entry.readOnly, false);
  assert.equal(entry.destructive, false, "window close is destructive, the tool is not");
  assert.equal(entry.requiresConfirm, false);

  const actions = entry.actions;
  assert.deepEqual(Object.keys(actions).sort(), [
    "battery",
    "capabilities",
    "gesture",
    "mouse",
    "pen",
    "sensor",
    "system",
    "window",
  ]);
  assert.equal(actions.capabilities.risk, "read");
  assert.equal(actions.capabilities.readOnly, true);
  assert.equal(actions.capabilities.requiresConfirm, false);
  assert.equal(actions.window.close.risk, "destructive", "window close is destructive");
  assert.equal(actions.window.close.destructive, true);
  assert.equal(actions.window.close.requiresConfirm, true);
  for (const sub of ["maximize", "minimize", "restore", "fullscreen"]) {
    assert.equal(actions.window[sub].destructive, false, `window ${sub} is not destructive`);
    assert.equal(actions.window[sub].requiresConfirm, false, `window ${sub} does not ask confirm`);
  }
  for (const sub of ["gesture", "pen", "sensor", "mouse", "battery", "system"]) {
    assert.equal(actions[sub].risk, "write", `device ${sub} is a write`);
    assert.equal(actions[sub].readOnly, false, `device ${sub} is not read-only`);
    assert.equal(actions[sub].destructive, false, `device ${sub} is not destructive`);
  }

  const schema = chromeActSchema();
  assert.match(
    schema,
    /gesture:\s*z[\s\S]*?"edge_swipe_left"[\s\S]*?"notification_shade"[\s\S]*?"app_switcher"/,
    "device gesture enum is declared",
  );
  assert.match(schema, /windowAction:\s*z[\s\S]*?"close"/, "windowAction enum includes close");
  assert.match(schema, /penAction:\s*z[\s\S]*?"stroke"[\s\S]*?"eraser"[\s\S]*?"pencil_hover"/, "penAction enum is declared");
  assert.match(schema, /sensorType:\s*z[\s\S]*?"magnetometer"[\s\S]*?"ambient_light"[\s\S]*?"gps"[\s\S]*?"proximity"[\s\S]*?"barometer"/, "sensorType enum is declared");
  assert.match(schema, /mouseAction:\s*z[\s\S]*?"wheel_tilt"[\s\S]*?"pointer_lock"[\s\S]*?"middle_click"/, "mouseAction enum is declared");
  assert.match(schema, /latitude:\s*z\.number\(\)/, "gps latitude");
  assert.match(schema, /longitude:\s*z\.number\(\)/, "gps longitude");
  assert.match(schema, /systemAction:\s*z\s*\.string\(\)/, "systemAction takes an OS capability name");
  assert.match(schema, /confirm:\s*z\.boolean\(\)/, "window close needs confirm");
  assert.match(schema, /buttons:\s*z\.number\(\)/, "pen buttons");
  assert.doesNotMatch(schema, /name:\s*z\s*\.enum\(\[[^\]]*"camera"/, "name is not limited to permission targets");

  const start = MCP_SRC.indexOf('if (action === "device")');
  assert.ok(start > 0, "device has its own dispatch branch");
  const handler = MCP_SRC.slice(start, start + 1800);
  assert.match(
    handler,
    /"system"[\s\S]*"window"[\s\S]*"pen"[\s\S]*"mouse"[\s\S]*"sensor"[\s\S]*"gesture"[\s\S]*"battery"[\s\S]*"capabilities"/,
    "sub-action is inferred from the fields that are present",
  );
  assert.match(
    handler,
    /dispatch\(ACT_ACTIONS, action, \{ \.\.\.args, action: sub \}\)/,
    "the inferred sub-action replaces the chrome_act action",
  );
});

test("M1.15: chrome_page and chrome_act schemas exclude 2FA/TOTP/OTP and virtual WebAuthn", () => {
  const pageActions = mapOf("PAGE_ACTIONS");
  for (const act of [
    "emulate_totp",
    "emulate_totp_fill",
    "emulate_extract_otp",
    "emulate_webauthn_enable",
    "emulate_webauthn_status",
    "emulate_webauthn_add_credential",
    "emulate_webauthn_set_uv",
    "emulate_webauthn_credentials",
    "emulate_webauthn_clear",
    "emulate_webauthn_disable",
  ]) {
    assert.equal(pageActions[act], undefined, `PAGE_ACTIONS.${act} must be removed`);
  }
  const start = MCP_SRC.indexOf('"chrome_page",');
  const end = MCP_SRC.indexOf("async ({ action, ...args })", start);
  const pageSchema = MCP_SRC.slice(start, end);
  for (const field of ["mfaResolved", "pushApproved"]) {
    assert.match(pageSchema, new RegExp(`\\b${field}:\\s`), `chrome_page keeps passive HITL field ${field}`);
  }
  for (const field of [
    "switchToTotp",
    "switchTimeoutMs",
    "boundaryStrategy",
    "useCdpKeys",
    "enroll",
    "autoConfirm",
    "verifyAfterSubmit",
    "autoRetryNextWindow",
    "verifyDelayMs",
    "frameId",
    "revealSecret",
    "sourceTabId",
    "credentialId",
    "privateKey",
    "rpId",
    "userHandle",
    "signCount",
  ]) {
    assert.doesNotMatch(pageSchema, new RegExp(`\\b${field}:\\s`), `chrome_page must not expose 2FA/WebAuthn field ${field}`);
  }
});
