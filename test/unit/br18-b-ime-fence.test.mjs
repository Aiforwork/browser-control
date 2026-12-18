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
const NODE_ID = 5001;
const URL_ = "https://br18b.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "textbox", name: "Field", parent: 1, backendNodeId: NODE_ID },
]);

const MARK_INSPECT = "draggable:Boolean(el.draggable)";

const INSPECT_VALUE = {
  tag: "input",
  type: "text",
  contentEditable: false,
  disabled: false,
  readOnly: false,
  multiple: false,
  checked: null,
  hasValue: true,
  value: "",
  editable: true,
  options: null,
  draggable: false,
};

function world({ active = true } = {}) {
  const state = {
    arm: null,
    fired: false,
    afterIndex: null,
    imeCount: 0,
    domText: "",
    rejectComposition: false,
  };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

  const fire = () => {
    if (!state.arm) return;
    const { fn } = state.arm;
    state.arm = null;
    state.fired = true;
    state.afterIndex = sent.length;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ tabId, method, params, sessionId });
    const decl = String(params?.functionDeclaration ?? "");
    const expr = String(params?.expression ?? "");
    const point = state.arm?.point ?? null;

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }

    if (point === "focus" && method === "DOM.focus") fire();
    if (method === "Input.imeSetComposition") {
      state.imeCount += 1;
      if (point === "ime_step" && state.imeCount === state.arm.step) fire();
      if (state.rejectComposition) throw new Error("IME composition unsupported");
      return {};
    }
    if (method === "Input.insertText") {
      state.domText = String(params?.text ?? "");
      return {};
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("document.readyState")) {
        return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      }
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("window.innerWidth")) return { result: { value: "1200,800" } };
      if (expr.includes("document.hidden")) return { result: { value: true } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: NODE_ID } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes(MARK_INSPECT)) {
        return { result: { value: { ...INSPECT_VALUE, value: state.domText } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br18b-fixture" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const resolve = waiters.get(msg.id);
    if (!resolve) return;
    waiters.delete(msg.id);
    resolve(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return p;
  };
  return { state, mock, cdp, store, call, sent };
}

async function prepared(options = {}) {
  const w = world(options);
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /textbox "Field" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, `fixture textbox missing from snapshot:\n${snap.result.text}`);
  assert.equal(w.cdp.docIdentity(TAB)?.known, true);
  return { ...w, ref };
}

const STEPS_10 = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10"];
const imeCompositionsOf = (list) => list.filter((c) => c.method === "Input.imeSetComposition");
const insertsOf = (list) => list.filter((c) => c.method === "Input.insertText");
const keyEventsOf = (list) => list.filter((c) => c.method === "Input.dispatchKeyEvent");
const inputAll = (list) => list.filter((c) => /^Input\./.test(String(c.method ?? "")));

const arm = (w, point, fn, step = null) => {
  w.state.arm = { point, fn, step };
};
const loaderMutation = () => (cdp) => {
  cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
};

const assertStale = (res) => {
  assert.ok(res.error, `expected E_STALE_REF, got success: ${JSON.stringify(res.result ?? null)}`);
  assert.equal(res.error.data?.code, "E_STALE_REF", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
};

test("POSITIVE: 10-step composition dispatches all 10 imeSetComposition, 1 insertText, and verifies read-back", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("ime", { tabId: TAB, ref: w.ref, text: "s10", composition: STEPS_10 });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  assert.equal(imeCompositionsOf(after).length, 10);
  assert.equal(insertsOf(after).length, 1);
  assert.equal(res.result.data.applied, "s10");
  assert.equal(res.result.data.via, "cdp");
});

test("BACKGROUND: type refuses before focusing the target or dispatching input", async () => {
  const w = await prepared({ active: false });
  const mark = w.sent.length;
  const res = await w.call("type", { tabId: TAB, ref: w.ref, text: "must-not-focus" });

  assert.ok(res.error, "background typing is explicitly refused");
  assert.equal(res.error.data?.code, "E_TAB_BACKGROUND", JSON.stringify(res.error));
  assert.equal(res.error.data?.details?.effectState, "not_sent");
  const after = w.sent.slice(mark);
  assert.equal(after.filter((x) => x.method === "DOM.focus").length, 0, "refusal precedes page focus handlers");
  assert.equal(inputAll(after).length, 0, "refusal precedes all CDP Input dispatch");
});

test("BACKGROUND: IME refuses before focusing the target or starting composition", async () => {
  const w = await prepared({ active: false });
  const mark = w.sent.length;
  const res = await w.call("ime", { tabId: TAB, ref: w.ref, text: "must-not-compose", composition: ["m"] });

  assert.ok(res.error, "background IME is explicitly refused");
  assert.equal(res.error.data?.code, "E_TAB_BACKGROUND", JSON.stringify(res.error));
  assert.equal(res.error.data?.details?.effectState, "not_sent");
  const after = w.sent.slice(mark);
  assert.equal(after.filter((x) => x.method === "DOM.focus").length, 0);
  assert.equal(inputAll(after).length, 0);
});

test("STALE: 10-step composition with loader change before step 5 stops at 4 dispatched and never commits", async () => {
  const w = await prepared();
  arm(w, "ime_step", loaderMutation(), 4);
  const mark = w.sent.length;
  const res = await w.call("ime", { tabId: TAB, ref: w.ref, text: "s10", composition: STEPS_10 });
  assert.equal(w.state.fired, true);
  assertStale(res);
  const sinceMark = w.sent.slice(mark);
  assert.equal(imeCompositionsOf(sinceMark).length, 4);
  assert.equal(insertsOf(sinceMark).length, 0);
  assert.equal(keyEventsOf(sinceMark).length, 0);
  assert.equal(inputAll(w.sent.slice(w.state.afterIndex)).length, 0);
});

test("STALE: loader change on the 10th imeSetComposition refuses Input.insertText commit", async () => {
  const w = await prepared();
  arm(w, "ime_step", loaderMutation(), 10);
  const mark = w.sent.length;
  const res = await w.call("ime", { tabId: TAB, ref: w.ref, text: "s10", composition: STEPS_10 });
  assert.equal(w.state.fired, true);
  assertStale(res);
  const sinceMark = w.sent.slice(mark);
  assert.equal(imeCompositionsOf(sinceMark).length, 10);
  assert.equal(insertsOf(sinceMark).length, 0);
  assert.equal(keyEventsOf(sinceMark).length, 0);
  assert.equal(inputAll(w.sent.slice(w.state.afterIndex)).length, 0);
});

test("STALE: loader change during focusElement refuses before 1st imeSetComposition", async () => {
  const w = await prepared();
  arm(w, "focus", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("ime", { tabId: TAB, ref: w.ref, text: "s10", composition: STEPS_10 });
  assert.equal(w.state.fired, true);
  assertStale(res);
  const sinceMark = w.sent.slice(mark);
  assert.equal(imeCompositionsOf(sinceMark).length, 0);
  assert.equal(insertsOf(sinceMark).length, 0);
  assert.equal(inputAll(w.sent.slice(w.state.afterIndex)).length, 0);
});

test("UNSUPPORTED: rejected Input.imeSetComposition throws E_UNSUPPORTED without fallback", async () => {
  const w = await prepared();
  w.state.rejectComposition = true;
  const mark = w.sent.length;
  const res = await w.call("ime", { tabId: TAB, ref: w.ref, text: "s10", composition: STEPS_10 });
  assert.ok(res.error);
  assert.equal(res.error.data?.code, "E_UNSUPPORTED", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
  const sinceMark = w.sent.slice(mark);
  assert.equal(insertsOf(sinceMark).length, 0);
  assert.equal(keyEventsOf(sinceMark).length, 0);
});
