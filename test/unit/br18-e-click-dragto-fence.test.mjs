// BR18-E follow-up: click.dragTo / dropSelector had no mid-flight identity fence.
//
// Scope: the REGISTERED `click` tool with dragTo (ref) and dropSelector (CSS), main
// frame, HTML5 DragEvent path (dom.dragDropBetween). Not the pointer drag family.
//
// The gap is not in the tool. The tool fences before calling dragDropBetween, but the
// helper then awaits its own DOM.resolveNode(dst) and only afterwards runs the effect.
// That inner hop is the window, so the fence must be forwarded into the helper
// (beforeCall) and run immediately before the DragEvent chain.
//
// Seam: mutate the loader on the helper's own resolve of the destination. That runs
// after every tool-level fence and before the effect, which is precisely the window.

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
const SRC = 7001;
const DST = 7002;
const URL_ = "https://br18-dragto.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Source", parent: 1, backendNodeId: SRC },
  { role: "button", name: "Target", parent: 1, backendNodeId: DST },
]);

function world() {
  const state = { arm: null, fired: false };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

  const fire = () => {
    if (!state.arm) return;
    const fn = state.arm;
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

    // The helper's own destination resolve. It runs after the tool-level fences and
    // before the DragEvent chain, so mutating here is the real interleave.
    if (method === "DOM.resolveNode" && Number(params?.backendNodeId) === DST) {
      if (!state.helperResolved) {
        state.helperResolved = true;
        return { object: { objectId: `obj:${DST}` } };
      }
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (expr.includes("document.querySelector")) return { result: { objectId: "obj:sel", subtype: "node" } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: DST } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes("draggable:Boolean(el.draggable)")) {
        return { result: { value: { tag: "button", type: null, contentEditable: false, disabled: false, readOnly: false, multiple: false, checked: null, hasValue: false, value: "", editable: false, options: null, draggable: true } } };
      }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 100, h: 30, cx: 60, cy: 25, insideViewport: true } } };
      }
      if (decl.includes("elementsFromPoint")) {
        return { result: { value: { found: true, scrolled: false, w: 100, h: 30, x: 10, y: 10, style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" }, hitTest: [1, 2, 3, 4, 5].map(() => ({ free: true })), blocker: null, disabled: false, ariaDisabled: false } } };
      }
      if (decl.includes("DragEvent")) {
        return { result: { value: { ok: true, accepted: true, events: { dragstart: false, dragenter: false, dragover: false, drop: false, dragend: false }, dataTypes: ["text/plain"], draggable: true } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "dragto" }),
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
  const src = /button "Source" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(src, snap.result.text);
  return { ...w, src };
}

const dragEventsDispatched = (list) =>
  list.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes("DragEvent"));

const navChange = (w) => () =>
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });

test("POSITIVE: dragTo(ref) with a stable document dispatches the DragEvent chain once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, ref: w.src, dragTo: `e${DST}` });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.accepted, true);
  assert.equal(dragEventsDispatched(w.sent.slice(mark)).length, 1);
});

test("POSITIVE: dropSelector path also dispatches the DragEvent chain once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, ref: w.src, dropSelector: "#target" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(dragEventsDispatched(w.sent.slice(mark)).length, 1);
});

test("STALE: loader change inside the helper refuses before any DragEvent", async () => {
  const w = await prepared();

  // Arm on the helper's resolve: it fires the mutation and then lets the call return,
  // so the beforeCall fence sees the new loader.
  const rawResolveHook = () => w.state.arm = null;
  void rawResolveHook;

  // Re-wrap rawSend to mutate AFTER the helper's dst resolve is returned.
  const inner = w.cdp.rawSend;
  let armed = true;
  w.cdp.rawSend = async (...a) => {
    const out = await inner(...a);
    if (armed && a[1] === "DOM.resolveNode" && Number(a[2]?.backendNodeId) === DST) {
      armed = false;
      w.state.fired = true;
      navChange(w)();
    }
    return out;
  };

  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, ref: w.src, dragTo: `e${DST}` });

  assert.equal(w.state.fired, true, "the seam must fire");
  assert.equal(res.result, undefined, "must not report success");
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));
  assert.equal(dragEventsDispatched(w.sent.slice(mark)).length, 0, "no DragEvent chain against a stale document");
});

test("STALE: dropSelector is fenced at the same point", async () => {
  const w = await prepared();
  const inner = w.cdp.rawSend;
  let armed = true;
  w.cdp.rawSend = async (...a) => {
    const out = await inner(...a);
    if (armed && a[1] === "DOM.resolveNode" && Number(a[2]?.backendNodeId) === DST) {
      armed = false;
      w.state.fired = true;
      navChange(w)();
    }
    return out;
  };
  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, ref: w.src, dropSelector: "#target" });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));
  assert.equal(dragEventsDispatched(w.sent.slice(mark)).length, 0);
});
