// D04: fill_form stays PARTIAL, and this file records precisely why - including one
// hypothesis of mine that measurement refuted.
//
// The PARTIAL reason, measured: only the E_STALE_REF rethrow in the per-field catch is
// load-bearing. Dropping it turns this file RED; dropping the inter-field guard recheck
// alone, or the per-field beforeCall alone, does not.
//
// THE HYPOTHESIS I HAD, AND WHY IT WAS WRONG. I reasoned that because
//   guard is set by  if(!guard&&snapshot)guard={entry,snapshot}
// a CSS-selector first field (snapshot:null) would leave guard null and disable the
// inter-field check for every later field. Instrumenting the tool showed guard IS set - by
// the first field that has a snapshot, which need not be the first field:
//
//   field ref=e9102 selector=null   snapshot=gen1 identity="proven"  -> guard SET
//   field ref=null   selector=#first snapshot=NULL                   -> guard unchanged
//
// I then "fixed" it by requiring snapshot.identity, which is a no-op: every captured record
// carries an identity, and every field without a snapshot is a selector, so the extra
// condition can only reject hand-built records the capture path never produces. It was
// reverted rather than left in to look thorough.
//
// So the guard is not the weak layer here. The per-field rethrow is, and that is what the
// mutations in this file's sibling (br18-d-fill-form-transaction.test.mjs) already showed.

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
const N1 = 9101;
const N2 = 9102;
const N3 = 9103;
const URL_ = "https://br18-fillform-d04.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "textbox", name: "F1", parent: 1, backendNodeId: N1 },
  { role: "textbox", name: "F2", parent: 1, backendNodeId: N2 },
  { role: "textbox", name: "F3", parent: 1, backendNodeId: N3 },
]);

const MARK_INSPECT = "draggable:Boolean(el.draggable)";
const MARK_SETTER = "HTMLTextAreaElement.prototype:(el instanceof HTMLInputElement";

function world() {
  const state = { arm: null, fired: false, setters: 0 };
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
    const obj = String(params?.objectId ?? "");

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }

    // Seam A: the first REF field's inspection (node N2). Fires after the selector field
    // has already been filled, i.e. when guard would have been set only if field 1 gave a
    // snapshot.
    if (state.arm?.point === "ref2" && method === "Runtime.callFunctionOn" && decl.includes(MARK_INSPECT) && obj === `obj:${N2}`) {
      fire();
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("document.querySelector")) return { result: { objectId: "obj:sel:first", subtype: "node" } };
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: N1 } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes(MARK_INSPECT)) {
        return { result: { value: { tag: "input", type: "text", contentEditable: false, disabled: false, readOnly: false, multiple: false, checked: null, hasValue: true, value: "", editable: true, options: null, draggable: false } } };
      }
      if (decl.includes(MARK_SETTER)) {
        state.setters += 1;
        // dom.setNativeValue reads back q.value; echo what was written so the tool's own
        // mismatch reporting does not fire for a healthy field.
        const m = /next=([^;]+);/.exec(decl);
        let next = "";
        if (m) { try { next = JSON.parse(m[1]); } catch { next = ""; } }
        return { result: { value: { ok: true, value: next, tag: "INPUT" } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "ff" }),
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
  const r2 = /textbox "F2" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const r3 = /textbox "F3" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(r2 && r3, snap.result.text);
  return { ...w, r2, r3 };
}

const navChange = (w) => () =>
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });

test("KNOWN: ref fields after a ref first field are refused when the loader changes", async () => {
  const w = await prepared();
  w.state.arm = { point: "ref2", fn: navChange(w) };
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { ref: w.r2, value: "a" },
      { ref: w.r3, value: "b" },
    ],
  });
  assert.equal(w.state.fired, true, "the seam must fire");
  assert.equal(res.result, undefined, "a lost identity must abort the form");
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));
});

test("selector first field: the form still refuses when the document changes mid-fill", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "ref2",
    fn: () => w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } }),
  };

  // Field 1 is a selector: H() returns snapshot:null, so `guard` is never assigned.
  // Field 2 is a ref. With guard null the inter-field recheck is skipped; only the
  // per-field beforeCall inside setFieldValue can refuse, and it does, because H() for
  // field 2 ran AFTER the mutation. Whichever layer refuses, the form must NOT silently
  // continue and must NOT report 3/3.
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { selector: "#first", value: "s" },
      { ref: w.r2, value: "a" },
      { ref: w.r3, value: "b" },
    ],
  });

  assert.equal(w.state.fired, true, "the seam must fire");

  // Must refuse, not degrade. Accepting "reports a partial fill" here would let the
  // pre-fix behaviour pass: before the guard change this call returned a normal result.
  assert.equal(res.result, undefined, `must not return a result after the document changed; got ${JSON.stringify(res.result?.data ?? null)}`);
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error ?? null)}`);
});

test("CONTROL: three healthy ref fields still fill 3/3", async () => {
  const w = await prepared();
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { ref: w.r2, value: "a" },
      { ref: w.r3, value: "b" },
    ],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.allOk, true);
});
