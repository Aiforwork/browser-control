import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";

// The scroll tool dispatched a wheel and reported `N steps dispatched` even when
// the browser discarded the wheel and the page never moved. Found on real Chrome
// on 2026-11-25: the first wheel after attach/reset can be dropped, and the tool
// could not tell that apart from success.
//
// The fix reads the position before and after and reports the measured movement.
// These tests pin that behaviour in both directions so the tool can never again
// claim a scroll that did not happen, and never claims failure when it did.

function setup({ scrollDelta = 0 } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Long page", url: "https://probe.test/", active: true, windowId: 1 }],
  });

  let pos = 0;

  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression || "");
      // readViewport evaluates JSON.stringify({x,y,w,h}) and parses the string.
      if (expr.includes("scrollX") && expr.includes("innerWidth")) {
        return { result: { value: JSON.stringify({ x: 0, y: pos, w: 1280, h: 800 }) } };
      }
      return { result: { value: JSON.stringify({ x: 0, y: pos, w: 1280, h: 800 }) } };
    }
    return {};
  });

  // Apply the wheel effect: either the page moves by scrollDelta, or it does not.
  const rawSend = cdp.send.bind(cdp);
  cdp.send = async (tabId, method, params = {}, opts = {}) => {
    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseWheel") {
      pos += scrollDelta;
      return {};
    }
    return rawSend(tabId, method, params, opts);
  };

  cdp.pageEpoch = () => 0;
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L1", attachEpoch: 0, epoch: 0 });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, leases: new TabLeases(), getConfig: () => ({}) });
  return { store, cdp, pos: () => pos };
}

test("BR-WHEEL-01: a scroll that moved reports moved:true and no warning", async () => {
  const { store } = setup({ scrollDelta: 400 });
  store.set("default", 1, {
    url: "https://probe.test/",
    epoch: 0,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 0 } },
    entries: [{ backendNodeId: 1, role: "RootWebArea", name: "doc", frame: null }],
  });

  const res = await TOOLS.get("scroll")({ tabId: 1, y: 400, __clientId: "default" });
  assert.equal(res.data.moved, true, "a real movement must be reported as moved");
  assert.equal(res.data.movedY, 400, "the measured delta must be the real one");
  assert.doesNotMatch(String(res.text), /khong doi vi tri/, "no warning when the page moved");
});

test("BR-WHEEL-02: a discarded wheel reports moved:false and warns instead of claiming success", async () => {
  const { store } = setup({ scrollDelta: 0 }); // browser discards every wheel
  store.set("default", 1, {
    url: "https://probe.test/",
    epoch: 0,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 0 } },
    entries: [{ backendNodeId: 1, role: "RootWebArea", name: "doc", frame: null }],
  });

  const res = await TOOLS.get("scroll")({ tabId: 1, y: 400, __clientId: "default" });
  assert.equal(res.data.moved, false, "a discarded wheel must not look like movement");
  assert.equal(res.data.movedY, 0);
  assert.match(String(res.text), /khong doi vi tri/, "the caller must be told nothing moved");
});
