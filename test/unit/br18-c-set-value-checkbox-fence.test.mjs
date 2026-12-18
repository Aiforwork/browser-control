// BR18-C gap closure: `set_value` on a checkbox reaches k(), which accepted beforeCall
// from the start of that slice, but no test ever drove it. The wiring was correct and
// unproven - the mutation "drop beforeCall from k()" was green.
//
// Scope: the REGISTERED `set_value` tool with a ref pointing at an <input type=checkbox>,
// main frame. Not fill_form (which reaches k() by a different path and is covered
// separately), not the select/temporal/text setters.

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
const NODE = 8001;
const URL_ = "https://br18-setvalue-checkbox.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "checkbox", name: "Agree", parent: 1, backendNodeId: NODE },
]);

const MARK_INSPECT = "draggable:Boolean(el.draggable)";
const MARK_CHECKBOX_SET = "if(el.checked !== ";

function world() {
  const state = { arm: null, fired: false, clicks: 0 };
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

    // Seam: the field inspection has returned; the tool now holds the entry and is
    // about to write. Mutating here is the window beforeCall must cover.
    if (state.arm?.point === "inspect" && method === "Runtime.callFunctionOn" && decl.includes(MARK_INSPECT)) {
      fire();
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: NODE } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes(MARK_INSPECT)) {
        return {
          result: {
            value: {
              tag: "input", type: "checkbox", contentEditable: false, disabled: false,
              readOnly: false, multiple: false, checked: false, hasValue: true,
              value: "on", editable: false, options: null, draggable: false,
            },
          },
        };
      }
      if (decl.includes(MARK_CHECKBOX_SET)) {
        state.clicks += 1;
        return { result: { value: { ok: true, checked: true } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "setvalue-cb" }),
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
  const ref = /checkbox "Agree" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);
  return { ...w, ref };
}

const setterDispatched = (list) =>
  list.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_CHECKBOX_SET));

const navChange = (w) => () =>
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });

test("POSITIVE: set_value on a checkbox flips it with one setter dispatch", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("set_value", { tabId: TAB, ref: w.ref, value: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(setterDispatched(w.sent.slice(mark)).length, 1, "exactly one checkbox setter dispatch");
  assert.equal(w.state.clicks, 1);
});

test("STALE: loader change after inspectField refuses set_value on a checkbox with zero writes", async () => {
  const w = await prepared();
  w.state.arm = { point: "inspect", fn: navChange(w) };
  const mark = w.sent.length;
  const res = await w.call("set_value", { tabId: TAB, ref: w.ref, value: true });

  assert.equal(w.state.fired, true, "the seam must fire");
  assert.equal(res.result, undefined, "must not report success");
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));
  assert.equal(
    setterDispatched(w.sent.slice(mark)).length,
    0,
    "no checkbox write may be dispatched against a stale document",
  );
  assert.equal(w.state.clicks, 0, "the in-page el.click() must never run");
});
