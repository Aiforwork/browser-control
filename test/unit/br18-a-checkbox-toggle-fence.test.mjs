import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

const TAB = 1;
const NODE_ID = 6001;
const URL_ = "https://br18a.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "checkbox", name: "Agree", parent: 1, backendNodeId: NODE_ID },
]);

class FakeHTMLInputElement {
  constructor(onClick) {
    this.tagName = "INPUT";
    this.type = "checkbox";
    this.checked = false;
    this.disabled = false;
    this.isConnected = true;
    this._onClick = onClick;
  }
  getAttribute() {
    return null;
  }
  hasAttribute() {
    return false;
  }
  click() {
    this._onClick();
    this.checked = !this.checked;
  }
}

function world(initialChecked = false) {
  const state = {
    arm: null,
    fired: false,
    afterIndex: null,
    clicks: 0,
    el: null,
  };
  state.el = new FakeHTMLInputElement(() => {
    state.clicks += 1;
  });
  state.el.checked = initialChecked;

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

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }
    if (method === "DOM.resolveNode") {
      if (state.arm?.point === "resolve" && Number(params?.backendNodeId) === NODE_ID) {
        fire();
      }
      return { object: { objectId: `obj:${params.backendNodeId}` } };
    }
    if (method === "Runtime.callFunctionOn") {
      const ctx = vm.createContext({
        HTMLInputElement: FakeHTMLInputElement,
        setTimeout,
        Promise,
      });
      const fn = vm.runInContext(`(${decl})`, ctx);
      const value = await fn.call(state.el);
      return { result: { value } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br18a-fixture" }),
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

async function prepared(initialChecked = false) {
  const w = world(initialChecked);
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /checkbox "Agree" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, `missing checkbox ref in snapshot:\n${snap.result.text}`);
  assert.equal(w.cdp.docIdentity(TAB)?.known, true);
  return { ...w, ref };
}

const callFns = (list) => list.filter((c) => c.method === "Runtime.callFunctionOn");

test("POSITIVE (checkbox): unchanged loader runs 1 callFunctionOn and flips checked", async () => {
  const w = await prepared(false);
  const mark = w.sent.length;
  const res = await w.call("checkbox", { tabId: TAB, ref: w.ref, checked: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.checked, true);
  assert.equal(callFns(w.sent.slice(mark)).length, 1);
  assert.equal(w.state.clicks, 1);
  assert.equal(w.state.el.checked, true);
});

test("IDEMPOTENCY (checkbox): already checked performs zero clicks and stays checked", async () => {
  const w = await prepared(true);
  const mark = w.sent.length;
  const res = await w.call("checkbox", { tabId: TAB, ref: w.ref, checked: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.checked, true);
  assert.equal(callFns(w.sent.slice(mark)).length, 1);
  assert.equal(w.state.clicks, 0);
  assert.equal(w.state.el.checked, true);
});

test("STALE (checkbox): loader change on DOM.resolveNode throws E_STALE_REF with zero callFunctionOn after seam", async () => {
  const w = await prepared(false);
  w.state.arm = {
    point: "resolve",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("checkbox", { tabId: TAB, ref: w.ref, checked: true });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  assert.equal(callFns(w.sent.slice(w.state.afterIndex)).length, 0);
  assert.equal(w.state.clicks, 0);
  assert.equal(w.state.el.checked, false);
});

test("POSITIVE (toggle): unchanged loader runs 1 callFunctionOn and flips checked", async () => {
  const w = await prepared(false);
  const mark = w.sent.length;
  const res = await w.call("toggle", { tabId: TAB, ref: w.ref, checked: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.applied, true);
  assert.equal(res.result.data.changed, true);
  assert.equal(callFns(w.sent.slice(mark)).length, 1);
  assert.equal(w.state.clicks, 1);
  assert.equal(w.state.el.checked, true);
});

test("IDEMPOTENCY (toggle): already checked performs zero clicks, reports changed false and ok", async () => {
  const w = await prepared(true);
  const mark = w.sent.length;
  const res = await w.call("toggle", { tabId: TAB, ref: w.ref, checked: true });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.applied, true);
  assert.equal(res.result.data.changed, false);
  assert.equal(callFns(w.sent.slice(mark)).length, 1);
  assert.equal(w.state.clicks, 0);
  assert.equal(w.state.el.checked, true);
});

test("STALE (toggle): loader change on DOM.resolveNode throws E_STALE_REF with zero callFunctionOn after seam", async () => {
  const w = await prepared(false);
  w.state.arm = {
    point: "resolve",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("toggle", { tabId: TAB, ref: w.ref, checked: true });
  assert.equal(w.state.fired, true);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF");
  assert.equal(callFns(w.sent.slice(w.state.afterIndex)).length, 0);
  assert.equal(w.state.clicks, 0);
  assert.equal(w.state.el.checked, false);
});
