import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";

// Root cause of the wheel stall, measured on Chrome 156/158 on 2026-11-25:
//
//   tab hidden:            Input.dispatchMouseEvent  ~5033 ms, or times out
//   focus emulation on:    Input.dispatchMouseEvent  ~30-1000 ms
//   Runtime.evaluate:      18 ms in both cases
//
// So the renderer is healthy and Chrome throttles the Input domain for a
// background tab. click() already handles this by detecting a hidden tab and
// falling back to a DOM click. scroll() did not: it sent the wheel, waited out
// the 4 s timeout, and reported E_CDP_TIMEOUT with the wheel never delivered.
//
// These tests pin the fallback: a hidden tab must not go through Input.

function setup({ visibility = "visible" } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Long page", url: "https://probe.test/", active: true, windowId: 1 }],
  });

  let pos = 0;
  const wheelCalls = [];
  const scrollByCalls = [];

  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression || "");
      if (expr.includes("visibilityState")) return { result: { value: visibility } };
      if (expr.includes("window.scrollBy")) {
        const m = /window\.scrollBy\((-?\d+),(-?\d+)\)/.exec(expr);
        if (m) {
          scrollByCalls.push({ dx: Number(m[1]), dy: Number(m[2]) });
          pos += Number(m[2]);
        }
        return { result: { value: 1 } };
      }
      return { result: { value: JSON.stringify({ x: 0, y: pos, w: 1280, h: 800 }) } };
    }
    return {};
  });

  const rawSend = cdp.send.bind(cdp);
  cdp.send = async (tabId, method, params = {}, opts = {}) => {
    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseWheel") {
      wheelCalls.push(params);
      // a hidden tab would hang here; the fix must not reach this line
      if (visibility === "hidden") {
        const err = new Error("Input.dispatchMouseEvent khong phan hoi sau 4000ms");
        err.code = "E_CDP_TIMEOUT";
        throw err;
      }
      pos += Number(params.deltaY) || 0;
      return {};
    }
    return rawSend(tabId, method, params, opts);
  };

  cdp.pageEpoch = () => 0;
  cdp.docIdentity = () => ({ known: true, frameId: "ROOT", loaderId: "L1", attachEpoch: 0, epoch: 0 });

  const store = new SnapshotStore();
  registerTools({}, cdp, { store, leases: new TabLeases(), getConfig: () => ({}) });
  store.set("default", 1, {
    url: "https://probe.test/",
    epoch: 0,
    doc: { loaderId: "L1" },
    identity: { mode: "proven", main: { frameId: "ROOT", loaderId: "L1", attachEpoch: 0 } },
    entries: [{ backendNodeId: 1, role: "RootWebArea", name: "doc", frame: null }],
  });
  return { wheelCalls, scrollByCalls, pos: () => pos };
}

test("BR-HIDDEN-01: a hidden tab scrolls without touching the Input domain", async () => {
  const h = setup({ visibility: "hidden" });
  const res = await TOOLS.get("scroll")({ tabId: 1, y: 400, __clientId: "default" });

  assert.deepEqual(h.wheelCalls, [], "a hidden tab must not dispatch a wheel");
  assert.ok(h.scrollByCalls.length >= 1, "a hidden tab must scroll from inside the document");
  assert.ok(h.pos() > 0, "the page must actually move");
  assert.equal(res.data.moved, true);
});

test("BR-HIDDEN-02: a visible tab still uses the real wheel", async () => {
  const h = setup({ visibility: "visible" });
  const res = await TOOLS.get("scroll")({ tabId: 1, y: 400, __clientId: "default" });

  assert.ok(h.wheelCalls.length >= 1, "a visible tab must use the wheel, not the fallback");
  assert.deepEqual(h.scrollByCalls, [], "no DOM fallback on a visible tab");
  assert.equal(res.data.moved, true);
});
