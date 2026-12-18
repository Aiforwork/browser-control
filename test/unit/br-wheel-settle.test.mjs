import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";

// Regression guard for a bug I introduced and then found on real Chrome.
//
// The first version of the measured-movement reporting read scrollY immediately
// after the wheel. Wheel scrolling is animated, so that read lands before the
// page moves. On a 4370px page it reported "khong doi vi tri" on 5 of 6 trials
// where the page really moved 600px. A false negative is as dishonest as the
// false success it replaced: the agent retries work that already succeeded.
//
// The fix polls until the position settles before judging. These tests emulate
// a page that only moves on the SECOND read, which is what animation looks like
// from the outside.

function setup({ moveOnRead = 1 } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Long page", url: "https://probe.test/", active: true, windowId: 1 }],
  });

  let pos = 0;
  let readCount = 0;
  let pendingMove = 0;

  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression || "");
      if (expr.includes("scrollX") && expr.includes("innerWidth")) {
        readCount += 1;
        // apply the pending move only after the configured number of reads,
        // modelling a scroll that finishes asynchronously
        if (pendingMove && readCount >= moveOnRead) {
          pos += pendingMove;
          pendingMove = 0;
        }
        return { result: { value: JSON.stringify({ x: 0, y: pos, w: 1280, h: 800 }) } };
      }
      return { result: { value: JSON.stringify({ x: 0, y: pos, w: 1280, h: 800 }) } };
    }
    return {};
  });

  const rawSend = cdp.send.bind(cdp);
  cdp.send = async (tabId, method, params = {}, opts = {}) => {
    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseWheel") {
      // the move is queued, not applied instantly
      pendingMove = 400;
      readCount = 0;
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
  return { store };
}

test("BR-WHEEL-05: a scroll that settles after the first read is not reported as a no-op", async () => {
  // The move only appears on read 2: an immediate read would see 0 and lie.
  setup({ moveOnRead: 2 });

  const res = await TOOLS.get("scroll")({ tabId: 1, y: 400, __clientId: "default" });
  assert.equal(res.data.moved, true, "an animated scroll must not be reported as no movement");
  assert.doesNotMatch(String(res.text), /khong doi vi tri/);
});

test("BR-WHEEL-06: a page that never moves is still reported as no movement", async () => {
  setup({ moveOnRead: 999 }); // the move never materialises within the settle window

  const res = await TOOLS.get("scroll")({ tabId: 1, y: 400, __clientId: "default" });
  assert.equal(res.data.moved, false);
  assert.match(String(res.text), /khong doi vi tri/);
});
