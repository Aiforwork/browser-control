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
const NODE_1 = 5001;
const NODE_2 = 5002;
const NODE_3 = 5003;
const URL_ = "https://br18d.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "textbox", name: "Field1", parent: 1, backendNodeId: NODE_1 },
  { role: "textbox", name: "Field2", parent: 1, backendNodeId: NODE_2 },
  { role: "textbox", name: "Field3", parent: 1, backendNodeId: NODE_3 },
]);

const MARK_INSPECT = "draggable:Boolean(el.draggable)";
const MARK_SETTER = "HTMLTextAreaElement.prototype:(el instanceof HTMLInputElement";
const MARK_TEMPORAL = "badInput:Boolean(el.validity&&el.validity.badInput)";

const BASE_INSPECT = {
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

function world() {
  const state = {
    arm: null,
    fired: false,
    afterIndex: null,
    inspectByObj: {},
    temporalApplied: "2026-10-25",
    valuesByObj: new Map(),
  };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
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
    const obj = String(params?.objectId ?? "");

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }
    if (
      state.arm?.point === "inspect2" &&
      method === "Runtime.callFunctionOn" &&
      decl.includes(MARK_INSPECT) &&
      obj === `obj:${NODE_2}`
    ) {
      fire();
    }
    if (method === "Runtime.evaluate") {
      if (expr.includes("document.querySelector")) {
        return { result: { objectId: "obj:sel:#f3", subtype: "node" } };
      }
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: NODE_3 } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      if (decl.includes(MARK_INSPECT)) {
        return { result: { value: { ...BASE_INSPECT, ...(state.inspectByObj[obj] ?? {}) } } };
      }
      if (decl.includes(MARK_TEMPORAL)) {
        return {
          result: {
            value: { ok: true, applied: state.temporalApplied, type: "date", badInput: false, valid: true },
          },
        };
      }
      if (decl.includes(MARK_SETTER)) {
        const m = /next=([^;]+);/.exec(decl);
        let next = "";
        if (m) {
          try {
            next = JSON.parse(m[1]);
          } catch {
            next = "";
          }
        }
        state.valuesByObj.set(obj, next);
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
    getIdentity: () => ({ instanceId: "br18d-fixture" }),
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

async function prepared() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const r1 = /textbox "Field1" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const r2 = /textbox "Field2" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const r3 = /textbox "Field3" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(r1 && r2 && r3, `missing refs in snapshot:\n${snap.result.text}`);
  assert.equal(w.cdp.docIdentity(TAB)?.known, true);
  return { ...w, r1, r2, r3 };
}

const resolvesFor = (list, nodeId) =>
  list.filter((c) => c.method === "DOM.resolveNode" && Number(c.params?.backendNodeId) === nodeId);

const settersFor = (list, nodeId) =>
  list.filter(
    (c) =>
      c.method === "Runtime.callFunctionOn" &&
      String(c.params?.objectId ?? "") === `obj:${nodeId}` &&
      String(c.params?.functionDeclaration ?? "").includes(MARK_SETTER),
  );

test("POSITIVE: 3 healthy fields fill 3/3 allOk", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { ref: w.r1, value: "one" },
      { ref: w.r2, value: "two" },
      { ref: w.r3, value: "three" },
    ],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const data = res.result.data;
  assert.equal(data.total, 3);
  assert.equal(data.okCount, 3);
  assert.equal(data.failed, 0);
  assert.equal(data.allOk, true);
  const after = w.sent.slice(mark);
  assert.equal(settersFor(after, NODE_1).length, 1);
  assert.equal(settersFor(after, NODE_2).length, 1);
  assert.equal(settersFor(after, NODE_3).length, 1);
});

test("STALE: navigation during field 2 inspectField aborts with E_STALE_REF and never touches field 3", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "inspect2",
    fn: () => {
      w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
        frame: { id: "ROOT", loaderId: "L-2", url: "https://br18d.test/next" },
      });
    },
  };
  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { ref: w.r1, value: "one" },
      { ref: w.r2, value: "two" },
      { ref: w.r3, value: "three" },
    ],
  });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  const afterMark = w.sent.slice(mark);
  assert.equal(resolvesFor(afterMark, NODE_3).length, 0);
  assert.equal(settersFor(afterMark, NODE_3).length, 0);
});

test("STALE: navigation during field 2 inspectField aborts before trailing selector field 3", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "inspect2",
    fn: () => {
      w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
        frame: { id: "ROOT", loaderId: "L-2", url: "https://br18d.test/next" },
      });
    },
  };
  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { ref: w.r1, value: "one" },
      { ref: w.r2, value: "two" },
      { selector: "#f3", value: "three" },
    ],
  });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  const afterMark = w.sent.slice(mark);
  assert.equal(
    afterMark.filter((c) => c.method === "Runtime.evaluate" && String(c.params?.expression ?? "").includes("#f3")).length,
    0,
  );
  assert.equal(resolvesFor(afterMark, NODE_3).length, 0);
  assert.equal(settersFor(afterMark, NODE_3).length, 0);
});

test("REGRESSION: malformed date on field 2 keeps partial fill 2/3, allOk false, E_BAD_ARGS, and still fills field 3", async () => {
  const w = await prepared();
  w.state.inspectByObj[`obj:${NODE_2}`] = { type: "date" };
  w.state.temporalApplied = "";
  const mark = w.sent.length;
  const res = await w.call("fill_form", {
    tabId: TAB,
    fields: [
      { ref: w.r1, value: "one" },
      { ref: w.r2, value: "2026-02-30" },
      { ref: w.r3, value: "three" },
    ],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const data = res.result.data;
  assert.equal(data.total, 3);
  assert.equal(data.okCount, 2);
  assert.equal(data.failed, 1);
  assert.equal(data.allOk, false);
  assert.equal(data.results[1].ok, false);
  assert.equal(data.results[1].code, "E_BAD_ARGS");
  assert.equal(data.results[2].ok, true);
  assert.equal(data.results[2].applied, "three");
  const after = w.sent.slice(mark);
  assert.equal(settersFor(after, NODE_3).length, 1);
});
