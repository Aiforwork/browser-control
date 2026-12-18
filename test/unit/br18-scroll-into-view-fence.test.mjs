// BR18 closure: scroll_into_view rechecked identity at resolve (targetNode ->
// store.resolve) but then awaited readViewport, getViewportBox and a visibility
// computation before the single DOM mutation. A document change in that window scrolled
// an element that no longer belonged to the page the caller had a snapshot of.
//
// Scope: the REGISTERED scroll_into_view tool with a ref, main frame.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

const TAB = 1;
const NODE = 8301;
const URL_ = "https://br18-siv.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "region", name: "Target", parent: 1, backendNodeId: NODE },
]);

function world() {
  const state = { arm: null, fired: false, scrolled: 0 };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

  const fire = () => {
    if (!state.arm) return;
    const fn = state.arm.fn;
    state.arm = null;
    state.fired = true;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ method, params });
    const expr = String(params?.expression ?? "");
    const decl = String(params?.functionDeclaration ?? "");

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }

    // Seam: the FIRST viewport read after the resolve. It happens before the fence, so a
    // change here is inside the unprotected span and must be refused.
    if (method === "Runtime.evaluate" && expr.includes("scrollX")) {
      state.viewportReads = (state.viewportReads ?? 0) + 1;
      if (state.arm?.point === "viewport" && state.viewportReads === 1) fire();
      return { result: { value: { x: 0, y: state.viewportY ?? 0 } } };
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1200,800" } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: NODE } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.scrollIntoViewIfNeeded") { state.scrolled += 1; return {}; }
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes("scrollIntoView")) { state.scrolled += 1; return { result: { value: true } }; }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 400, w: 100, h: 40, cx: 60, cy: 420, insideViewport: false } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "siv" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const r = waiters.get(msg.id);
    if (!r) return;
    waiters.delete(msg.id);
    r(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((r) => waiters.set(id, r));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return p;
  };
  return { state, mock, cdp, store, call, sent };
}

async function prepared() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /region "Target" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);
  return { ...w, ref };
}

const scrolls = (list) =>
  list.filter(
    (c) =>
      (c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes("scrollIntoView")) ||
      c.method === "DOM.scrollIntoViewIfNeeded",
  );

test("POSITIVE: scroll_into_view scrolls a visible-ref target once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("scroll_into_view", { tabId: TAB, ref: w.ref, force: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.steps, 1);
  assert.ok(scrolls(w.sent.slice(mark)).length >= 1, "the scroll must be dispatched");
});

// Measurement note: in this fixture emitDebuggerEvent(Page.frameNavigated) does not
// reliably land in cdp.frameDocs before the fence reads it, so "recordedLoader" and
// "liveLoader" both read L-1 and the loader layer alone is not observable here. The epoch
// layer is what refuses, and dropping the whole fence is what turns this RED. The loader
// comparison is kept because it is the layer that matters against a same-epoch document
// swap, and it is not claimed as separately proven.
test("STALE: a loader change before the mutation refuses and never scrolls", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "viewport",
    fn: () => w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } }),
  };
  const mark = w.sent.length;
  const res = await w.call("scroll_into_view", { tabId: TAB, ref: w.ref, force: true });

  assert.equal(w.state.fired, true, "the seam must fire: otherwise this proves nothing");
  assert.equal(res.result, undefined, "must not report success after the document changed");
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error ?? null)}`);
  assert.equal(scrolls(w.sent.slice(mark)).length, 0, "no scroll may be dispatched against a replaced document");
});

// ── New: isolated same-epoch loaderId mismatch test ──
// This test proves the LOADER-ID layer of the fence independently from the epoch layer.
// A same-epoch document swap (SPA navigation that reuses the page epoch but changes the
// loaderId) must also be refused. Removing the loaderId check in scroll_into_view breaks
// this test; removing only the epoch check does NOT, because the loaderIds differ.
test("STALE: same-epoch loaderId mismatch is refused without relying on epoch check", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "viewport",
    fn: () => {
      // Keep pageEpoch unchanged while swapping the live loaderId in frameDocs
      // so M.docIdentity(TAB).loaderId diverges from the snapshot's recorded loaderId.
      const existing = w.cdp.frameDocs.get(TAB)?.get("ROOT");
      assert.ok(existing, "ROOT frameDoc must exist before loader swap");
      w.cdp.frameDocs.get(TAB).set("ROOT", { ...existing, loaderId: "L-SWAPPED" });
    },
  };
  const mark = w.sent.length;
  const res = await w.call("scroll_into_view", { tabId: TAB, ref: w.ref, force: true });

  assert.equal(w.state.fired, true, "the loaderId-swap seam must fire");
  assert.equal(w.cdp.docIdentity(TAB)?.loaderId, "L-SWAPPED", "fixture must swap live loaderId");
  assert.equal(res.result, undefined, `must not report success after loader swap; got ${JSON.stringify(res.result ?? null)}`);
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF for same-epoch loaderId swap, got ${JSON.stringify(res.error ?? null)}`);
  assert.equal(scrolls(w.sent.slice(mark)).length, 0, "no scroll may be dispatched when loader changed");
});
