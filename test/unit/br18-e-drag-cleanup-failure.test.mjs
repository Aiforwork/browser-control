// Coordinator probe #2: the two invariants that neither the subagent's suite nor my
// first probe covered. Measured gaps, not hypotheticals:
//
//   GAP 1  cleanupRelease:cleanOk is honest only when the cleanup send itself FAILS,
//          and no committed test ever makes it fail. Mutating it to `true` was green.
//   GAP 2  if the cleanup send fails, does the code still avoid claiming the button
//          was released, and does it surface cleanupError?
//
// Run: node --test test/unit/zz-probe-drag-cleanup-failure.test.mjs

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
const SRC = 6001;
const DST = 6002;
const URL_ = "https://probe-cleanup.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Source", parent: 1, backendNodeId: SRC },
  { role: "button", name: "Target", parent: 1, backendNodeId: DST },
]);

function world() {
  const state = { arm: null, fired: false, moves: 0, failCleanupRelease: false, pressSeen: false };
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

    if (method === "Input.dispatchMouseEvent") {
      if (params?.type === "mousePressed") state.pressSeen = true;
      if (params?.type === "mouseMoved") {
        state.moves += 1;
        if (state.moves === 3) fire();
      }
      // Refuse ONLY the cleanup release: that is the release that arrives after the
      // identity change, i.e. the one dispatched from the finally block.
      if (params?.type === "mouseReleased" && state.failCleanupRelease && state.pressSeen) {
        throw new Error("cleanup release refused by transport");
      }
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("window.innerWidth")) return { result: { value: "1200,800" } };
      if (expr.includes("document.hidden")) return { result: { value: true } };
      if (expr.includes("scrollX")) return { result: { value: { x: 0, y: 0 } } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: SRC } };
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
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "probe" }),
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
  const dst = /button "Target" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(src && dst, snap.result.text);
  return { ...w, src, dst };
}

test("GAP1: when the cleanup send FAILS, cleanupRelease must be false (not true)", async () => {
  const w = await prepared();
  w.state.arm = () =>
    w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });
  w.state.failCleanupRelease = true;

  const res = await w.call("drag", { tabId: TAB, from: { ref: w.src }, to: { ref: w.dst }, human: false, steps: 12 });

  assert.equal(w.state.fired, true, "seam must fire");
  assert.equal(res.result, undefined, "must not report success");
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));

  const d = res.error.data.details;
  assert.ok(d, "details must exist");
  // The honest value: the cleanup did NOT succeed, so the caller must be told so.
  assert.equal(d.cleanupRelease, false, `cleanup failed, so cleanupRelease must be false, got ${JSON.stringify(d.cleanupRelease)}`);
  // And it must say why, so nobody reads "false" as "there was nothing to clean".
  assert.ok(d.cleanupError, `cleanupError must be present when the cleanup send failed: ${JSON.stringify(d)}`);
});
