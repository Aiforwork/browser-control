// Does fill_form's layer 1 and layer 2 actually RUN? Mutation testing could not answer that:
// removing either one left the suite green. This file answers it by observing execution order
// instead of deleting code.
//
// MEASURED (2026-11-26, main @ 109383d), by tagging each call site inside fill_form's own body
// and reading the order in which they print:
//
//   both layers present   ->  L2 (per-field beforeCall)  ->  L3 (STALE_REF rethrow)
//   layer 1 removed       ->  L2                        ->  L3
//
// Two facts follow, and both matter:
//
//   1. Layer 2 fires on every write and is what refuses a stale field. It sits inside
//      setFieldValue, after the field's inspection and before the write.
//   2. Layer 1 does NOT fire in these scenarios. It is a check that runs before the NEXT field's
//      H(), so it only fires when field N succeeds and field N+1 exists. The refusal always
//      happens first at layer 2, which is reached earlier in the same field.
//
// Earlier I recorded "layer 1 arms when field 1 has a snapshot, inspected=1 proves it". That was
// wrong: inspected=1 was the FIRST field's inspection, and the refusal came from layer 2 on the
// SECOND field. The counter could not tell those apart. A stack trace named the frame:
//
//   at _p (lib/tools.js)
//   at beforeCall (lib/tools/forms.js:162)     <- layer 2
//   at async i (lib/forms.js:10)
//
// This file keeps layer 2 proven and records layer 1's real role rather than overstating it.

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
const N1 = 9201;
const N2 = 9202;
const N3 = 9203;
const URL_ = "https://ff-layers.test/";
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
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);
  const hooks = { afterInspect: null };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ method, params });
    const expr = String(params?.expression ?? "");
    const decl = String(params?.functionDeclaration ?? "");

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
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
        const out = { result: { value: { tag: "input", type: "text", contentEditable: false, disabled: false, readOnly: false, multiple: false, checked: null, hasValue: true, value: "", editable: true, options: null, draggable: false } } };
        // Let a test act between the inspection returning and the setter being reached.
        if (hooks.afterInspect) {
          const fn = hooks.afterInspect;
          hooks.afterInspect = null;
          fn();
        }
        return out;
      }
      if (decl.includes(MARK_SETTER)) {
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
    getIdentity: () => ({ instanceId: "ffl" }),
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
  return { mock, cdp, store, call, sent, hooks };
}

async function prepared() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const r1 = /textbox "F1" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const r2 = /textbox "F2" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const r3 = /textbox "F3" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(r1 && r2 && r3, snap.result.text);
  return { ...w, r1, r2, r3 };
}

const setters = (list) =>
  list.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_SETTER));

const inspects = (list) =>
  list.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(MARK_INSPECT));

test("MEASURE: a healthy three-field form inspects and writes each field once", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [{ ref: w.r1, value: "a" }, { ref: w.r2, value: "b" }, { ref: w.r3, value: "c" }],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));

  const after = w.sent.slice(mark);
  // This is the positive control for the measurement itself: if either counter were zero, a
  // later "refused before the write" claim would be vacuous.
  assert.equal(inspects(after).length, 3, `each field inspected once; got ${inspects(after).length}`);
  assert.equal(setters(after).length, 3, `each field written once; got ${setters(after).length}`);
});

test("LAYER 2 fires: a loader change after field 2's inspection refuses before its setter", async () => {
  const w = await prepared();
  // Act exactly between field 2's inspection returning and setFieldValue reaching the write.
  // Layer 2 (beforeCall inside setFieldValue) is the only fence on that path.
  let fieldInspections = 0;
  w.hooks.afterInspect = () => {};
  const inner = w.cdp.rawSend;
  w.cdp.rawSend = async (...a) => {
    const out = await inner(...a);
    if (a[1] === "Runtime.callFunctionOn" && String(a[2]?.functionDeclaration ?? "").includes(MARK_INSPECT)) {
      fieldInspections += 1;
      if (fieldInspections === 2) {
        w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "x" } });
      }
    }
    return out;
  };

  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [{ ref: w.r1, value: "a" }, { ref: w.r2, value: "b" }, { ref: w.r3, value: "c" }],
  });

  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error ?? res.result?.data?.allOk)}`);

  const after = w.sent.slice(mark);
  const inspected = inspects(after).length;
  const written = setters(after).length;

  // Measured: 2 inspections (field 1 and field 2) and 1 write (field 1 only). Field 2's
  // inspection happened, then the loader changed, then layer 2 refused at the write.
  assert.equal(written, 1, `only field 1 may be written; got ${written}`);
  assert.equal(inspected, 2, `field 3 must never be inspected; got ${inspected}`);
});

test("LAYER 2 is the refusing frame, not the initial resolve", async () => {
  const w = await prepared();
  // Same seam, but assert the shape that layer 2 produces: the field was inspected (so H()
  // succeeded) and the write did not happen (so the refusal is after inspection).
  let n = 0;
  const inner = w.cdp.rawSend;
  w.cdp.rawSend = async (...a) => {
    const out = await inner(...a);
    if (a[1] === "Runtime.callFunctionOn" && String(a[2]?.functionDeclaration ?? "").includes(MARK_INSPECT)) {
      n += 1;
      if (n === 1) w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "y" } });
    }
    return out;
  };

  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [{ ref: w.r1, value: "a" }, { ref: w.r2, value: "b" }],
  });

  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  // Field 1 was inspected and the change landed, so field 1's write is refused by layer 2.
  assert.equal(inspects(after).length, 1, "exactly one inspection: field 1");
  assert.equal(setters(after).length, 0, "zero writes: the fence refused before the setter");
});

test("CONTROL: selector-first form fills cleanly on a healthy document", async () => {
  const w = await prepared();
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [{ selector: "#first", value: "s" }, { ref: w.r2, value: "b" }],
  });
  assert.equal(res.error, undefined, `selector-first must not be refused: ${JSON.stringify(res.error)}`);
  assert.equal(res.result.data.allOk, true);
});

// ── Layer 1 independent proof ──
// Layer 1 is the inter-field guard recheck at the TOP of the loop (`if (guard) recheck(...)`),
// BEFORE H() and BEFORE setFieldValue().
//
// Why field 2 MUST be a CSS selector here:
//   If field 2 were a ref, H() would independently call l() and refuse before inspectField,
//   masking the deletion of Layer 1. With a trailing CSS selector field, H() returns
//   snapshot:null and Layer 2 (`recheck(entry, null, id)`) is a no-op — so Layer 1 is the
//   SOLE fence that prevents field 2 from being resolved, inspected, and written.
//   Removing `if (guard) recheck(...)` causes field 2 to be inspected and written (2/2).
test("LAYER 1 fires: a loader change between field 1's write and a trailing selector field refuses before H() or inspection", async () => {
  const w = await prepared();

  const inner = w.cdp.rawSend;
  let setterCount = 0;
  w.cdp.rawSend = async (...a) => {
    const out = await inner(...a);
    if (a[1] === "Runtime.callFunctionOn" && String(a[2]?.functionDeclaration ?? "").includes(MARK_SETTER)) {
      setterCount += 1;
      if (setterCount === 1) {
        // Field 1 just finished writing. Emit a navigation before iteration 2 starts.
        w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-layer1", url: URL_ + "l1" } });
      }
    }
    return out;
  };

  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [{ ref: w.r1, value: "a" }, { selector: "#first", value: "b" }],
  });

  assert.equal(res.result, undefined, `Layer 1 must abort the form; got ${JSON.stringify(res.result ?? null)}`);
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error ?? null)}`);

  const after = w.sent.slice(mark);
  const inspected = inspects(after).length;
  const written = setters(after).length;
  const selectorLookups = after.filter(
    (c) => c.method === "Runtime.evaluate" && String(c.params?.expression ?? "").includes("document.querySelector"),
  ).length;

  assert.equal(written, 1, `only field 1 may be written; got ${written}`);
  assert.equal(inspected, 1, `Layer 1 must refuse before field 2 is inspected; got ${inspected}`);
  assert.equal(selectorLookups, 0, `Layer 1 must refuse before field 2 selector lookup H(); got ${selectorLookups}`);
});
