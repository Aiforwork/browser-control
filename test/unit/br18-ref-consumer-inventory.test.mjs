import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E } from "../../lib/errors.js";

// Canonical BR18+WaveA+WaveB inventory: all 100 registered tools
const ALL_100_TOOLS = [
  "activate_window", "alt_tab", "assert", "audit", "autocomplete", "autofill_pick",
  "biometric", "blur", "canvas_inspect", "capabilities", "cdp_raw", "checkbox", "clear",
  "click", "console_messages", "cookies", "copy", "cut", "date",
  "device", "downloads", "drag", "drag_and_drop", "drag_handle", "emulate",
  "evaluate", "exit_intent", "fill_form", "find", "focus", "handle_dialog",
  "highlight", "hotkey", "hover", "ime", "key_down", "key_up",
  "marquee", "media", "mouse_move", "mouse_out", "navigate", "navigate_back",
  "navigate_forward", "navigate_reload", "network", "orientation", "page_scroll", "paste",
  "pdf", "perf_trace", "permission", "place_caret", "press_key", "radio",
  "read_text", "redo", "release", "reload_self", "reset", "resize_window",
  "screenshot", "scroll", "scroll_into_view", "select_all", "select_option", "select_range",
  "select_text", "session_export", "session_import", "set_browser_label", "set_value", "shake",
  "slider", "snap_window", "snapshot", "status", "stop_loading", "stroke_path", "submit",
  "tab_order", "tabs_activate", "tabs_close", "tabs_lease", "tabs_list", "tabs_open",
  "tiktok_follow", "tilt", "toggle", "touch", "trace", "type", "undo",
  "upload_file", "validate", "visual_diff", "voice", "wait_for", "webmcp_call",
  "webmcp_list"
].sort();

// Ref consumers categorized in BR18 (36 tools)
const REF_CONSUMERS = [
  "assert", "autofill_pick", "blur", "checkbox", "clear",
  "click", "date", "drag", "drag_and_drop", "drag_handle",
  "fill_form", "focus", "highlight", "hover", "ime",
  "media", "mouse_move", "mouse_out", "place_caret", "radio",
  "read_text", "reset", "screenshot", "scroll", "scroll_into_view",
  "select_option", "select_range", "select_text", "set_value", "slider",
  "submit", "toggle", "touch", "type", "upload_file", "validate"
].sort();

function setup() {
  createChromeMock({
    tabs: [{ id: 1, title: "Test", url: "https://test.local/", active: true, windowId: 10 }]
  });
  const store = new SnapshotStore();
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") return { result: { value: "1280,800" } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      return { result: { value: { x: 10, y: 10, w: 100, h: 30, cx: 60, cy: 25, insideViewport: true, ok: true } } };
    }
    return {};
  });
  cdp.pageEpoch = () => 1;
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L1", attachEpoch: 1 });
  registerTools({}, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  return { store, cdp };
}

test("BR18-INV-01: Registered tools total exactly 100 and match inventory", () => {
  setup();
  const registered = [...TOOLS.keys()].sort();
  assert.equal(registered.length, 100, "Tool registry must contain exactly 100 tools");
  assert.deepEqual(registered, ALL_100_TOOLS, "Registered tools must match canonical 100-tool inventory");
});

test("BR18-INV-02: Ref-bearing consumers set matches frozen inventory", () => {
  setup();
  for (const tool of REF_CONSUMERS) {
    assert.ok(TOOLS.has(tool), `Ref consumer ${tool} must exist in TOOLS registry`);
  }
  assert.equal(REF_CONSUMERS.length, 36);
  assert.ok(!REF_CONSUMERS.includes("press_key"), "press_key must be OUT_OF_SCOPE");
  assert.ok(!REF_CONSUMERS.includes("paste"), "paste must be OUT_OF_SCOPE");
});

test("BR18-INV-03: Fenced consumers enforce document identity live checks", async () => {
  const { store, cdp } = setup();
  // Populate a store entry using store.set
  const snapRecord = store.set("default", 1, {
    url: "https://test.local/",
    epoch: 1,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 1 } },
    entries: [
      { backendNodeId: 100, role: "combobox", name: "Select Option", frame: null }
    ]
  });
  const generatedRef = snapRecord.entries[0].ref;

  // Mutate docIdentity to simulate document navigation/re-attachment
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L2_NEW", attachEpoch: 1 });

  // select_option must throw STALE_REF immediately at fence()
  await assert.rejects(
    async () => {
      await TOOLS.get("select_option")({ tabId: 1, ref: generatedRef, value: "opt1", __clientId: "default" });
    },
    (err) => {
      assert.equal(err.code, E.STALE_REF);
      return true;
    },
    "select_option must reject stale document identity with E_STALE_REF"
  );
});

test("BR18-INV-04 closed: scroll_into_view refuses a ref that is not in the snapshot", async () => {
  const { store } = setup();
  assert.equal(store.get("default", 1), null, "the store is empty for this client");

  // This was the proven gap. targetNode parsed /^e(\d+)$/ and used the number as
  // a backendNodeId, so an uncaptured e99999 reached CDP. BR18-F changed it to
  // resolve through SnapshotStore, so the same call must now be refused.
  await assert.rejects(
    async () => {
      await TOOLS.get("scroll_into_view")({ tabId: 1, ref: "e99999", __clientId: "default" });
    },
    (err) => {
      assert.ok(
        [E.REF_NOT_FOUND, E.NEED_SNAPSHOT].includes(err.code),
        `an uncaptured ref must be refused, not forwarded (got ${err.code})`
      );
      return true;
    }
  );

  // Control: a ref that IS in the snapshot still resolves.
  const rec = store.set("default", 1, {
    url: "https://probe.test/",
    epoch: 1,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 1 } },
    entries: [{ backendNodeId: 4242, role: "button", name: "Target", frame: null }],
  });
  const realRef = rec.entries[0].ref;
  const res = await TOOLS.get("scroll_into_view")({ tabId: 1, ref: realRef, __clientId: "default" });;
  assert.ok(res, "a ref from the current snapshot must still scroll");
  assert.equal(res.data.ref, realRef);
});
