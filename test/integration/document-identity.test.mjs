// test/integration/document-identity.test.mjs — NX01b at the real action boundary.
//
// Uses the real RpcServer -> registerDispatcher -> registered TOOLS path with
// only chrome.* mocked. Proves that a stale or unknown document identity
// rejects a ref BEFORE a new action CDP dispatch occurs.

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
const URL_ = "https://ident.test/";

const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Alpha", parent: 1, backendNodeId: 5001 },
]);

function world() {
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();

  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      return { frameTree: { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } } };
    }
    if (method === "Runtime.evaluate") {
      const e = String(params.expression ?? "");
      if (e.includes("readyState")) {
        return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      }
      return { result: { value: null } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:5001" } };
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 0, y: 0, w: 100, h: 30, cx: 50, cy: 15 } } };
      }
      return { result: { value: { ok: true, tag: "BUTTON", text: "Alpha", value: null, disabled: false } } };
    }
    if (method === "Runtime.evaluate" && String(params.expression ?? "").includes("innerWidth")) {
      return { result: { value: "1200,800" } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const leases = new TabLeases();
  registerTools(rpc, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "ident-fixture" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const w = waiters.get(msg.id);
    if (!w) return;
    waiters.delete(msg.id);
    w(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return p;
  };
  return { mock, cdp, store, leases, call };
}

const clickDispatches = (mock) =>
  mock.calls.filter(
    (c) =>
      c.name === "debugger.sendCommand" &&
      ["Input.dispatchMouseEvent", "Input.insertText", "DOM.scrollIntoViewIfNeeded", "Runtime.callFunctionOn"].includes(
        c.args?.[1],
      ) &&
      String(c.args?.[2]?.expression ?? c.args?.[2]?.functionDeclaration ?? "").length >= 0,
  ).length;

test("a known loader change rejects an old ref before any new action dispatch", async () => {
  const { mock, cdp, call } = world();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });

  const snap = await call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);

  const before = clickDispatches(mock);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" },
  });

  const res = await call("click", { tabId: TAB, ref });
  assert.ok(res.error, "stale ref must be rejected");
  assert.match(String(res.error.message), /E_STALE_REF/);
  assert.equal(clickDispatches(mock), before, "no new action CDP dispatch may occur for a stale ref");
});

test("unknown document identity refuses an action ref", async () => {
  const { mock, cdp, call } = world();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await call("snapshot", { tabId: TAB, frames: false });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref);

  // A detach clears proven identity; a fresh attach is not yet proven.
  mock.emitDetach(TAB, "canceled_by_user");
  await cdp.ensureAttached(TAB);
  assert.equal(cdp.docIdentity(TAB).known, false);

  const before = clickDispatches(mock);
  const res = await call("click", { tabId: TAB, ref });
  assert.ok(res.error, "unknown identity must refuse the ref");
  assert.match(String(res.error.message), /E_STALE_REF/);
  assert.equal(clickDispatches(mock), before);
});

test("a ref still works within the same proven document", async () => {
  const { mock, cdp, call } = world();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await call("snapshot", { tabId: TAB, frames: false });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];

  const before = clickDispatches(mock);
  const ok = await call("click", { tabId: TAB, ref });
  assert.equal(ok.error, undefined, JSON.stringify(ok.error));
  assert.ok(clickDispatches(mock) > before, "a same-document ref must still dispatch");
});

// INT_R2_SLOT

// ---------------------------------------- NX01b R2 registered-path acceptance
// Real RpcServer -> registerDispatcher -> TOOLS; only chrome.* is mocked.

function r2World() {
  const state = {
    main: TREE,
    child: axTree([
      { role: "RootWebArea", name: "C" },
      { role: "main", parent: 0 },
      { role: "button", name: "Child-1", parent: 1, backendNodeId: 6001 },
    ]),
    frameTreeCalls: 0,
    holdFrameTree: false,
    releaseFrameTree: null,
  };
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();

  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") return sessionId ? state.child : state.main;
    if (method === "Page.getFrameTree") {
      state.frameTreeCalls += 1;
      if (state.holdFrameTree) await new Promise((r) => { state.releaseFrameTree = r; });
      const id = sessionId ? "CHILD" : "ROOT";
      return { frameTree: { frame: { id, parentId: sessionId ? "ROOT" : null, loaderId: `L-${id}`, url: URL_ } } };
    }
    if (method === "Runtime.evaluate") {
      const e = String(params.expression ?? "");
      if (e.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
      return { result: { value: null } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:node" } };
    if (method === "Runtime.callFunctionOn") {
      const d = String(params.functionDeclaration ?? "");
      if (d.includes("getBoundingClientRect")) return { result: { value: { x: 0, y: 0, w: 80, h: 24, cx: 40, cy: 12 } } };
      return { result: { value: { ok: true, tag: "BUTTON", text: "x", disabled: false } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "r2" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const w = waiters.get(msg.id);
    if (!w) return;
    waiters.delete(msg.id);
    w(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return p;
  };
  return { state, mock, cdp, store, call };
}

// Any post-snapshot CDP command is an "action dispatch" for this assertion:
// a refused ref must produce none at all, regardless of which primitive the
// click implementation would have used.
const actionDispatches = (mock) =>
  mock.calls.filter(
    (c) =>
      c.name === "debugger.sendCommand" &&
      ["Input.dispatchMouseEvent", "Input.insertText", "Runtime.callFunctionOn", "DOM.scrollIntoViewIfNeeded", "DOM.getBoxModel"].includes(c.args?.[1]),
  ).length;
const baselineDispatches = (mock) =>
  mock.calls.filter((c) => c.name === "debugger.sendCommand").length;

test("registered child loader change refuses an old ref with zero action dispatch", async () => {
  const { mock, cdp, call } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  const snap = await call("snapshot", { tabId: TAB, frames: true, maxFrames: 1 });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const childRef = /button "Child-1" \[ref=([^\]]+)\]/.exec(snap.result.text)?.[1];
  assert.ok(childRef, snap.result.text);

  // The child document navigates: loader changes.
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "CHILD", parentId: "ROOT", loaderId: "L-CHILD-2", url: URL_ + "c2" },
  }, "S1");

  const before = actionDispatches(mock);
  const click = await call("click", { tabId: TAB, ref: childRef });
  assert.ok(click.error, "a stale child ref must be refused");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(actionDispatches(mock), before, "no new action CDP after a stale child identity");
});

test("find-produced snapshot persists proof and refuses a stale child ref", async () => {
  const { mock, cdp, store, call } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  const found = await call("find", { tabId: TAB, role: "button", frames: true, maxFrames: 1 });
  assert.equal(found.error, undefined, JSON.stringify(found.error));
  const rec = store.get("c1", TAB);
  assert.ok(rec, "find must produce a stored snapshot");
  assert.equal(rec.identity?.mode, "proven", "find must persist a proven capture");
  assert.ok(Array.isArray(rec.frameDocs));

  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "CHILD", parentId: "ROOT", loaderId: "L-CHILD-2", url: URL_ + "c2" },
  }, "S1");
  const before = actionDispatches(mock);
  const ref = rec.entries.find((e) => e.frame)?.ref;
  if (ref) {
    const click = await call("click", { tabId: TAB, ref });
    assert.ok(click.error, "a stale ref from a find-produced snapshot must be refused");
    assert.equal(actionDispatches(mock), before);
  }
});

test("stable same-document navigation keeps a child action working", async () => {
  const { mock, cdp, call } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  const snap = await call("snapshot", { tabId: TAB, frames: true, maxFrames: 1 });
  const childRef = /button "Child-1" \[ref=([^\]]+)\]/.exec(snap.result.text)?.[1];
  const before = actionDispatches(mock);
  const click = await call("click", { tabId: TAB, ref: childRef });
  assert.equal(click.error, undefined, JSON.stringify(click.error));
  assert.ok(actionDispatches(mock) > before, "a stable proven child ref must still dispatch");
});

test("session bootstrap preserves main and siblings through the registered path", async () => {
  const { mock, cdp } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ } });
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "SIB", parentId: "ROOT", loaderId: "L-SIB", url: URL_ + "sib" },
  });
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: URL_ },
  });
  assert.equal(await cdp.bootstrapIdentity(TAB, "S1"), true);
  assert.equal(cdp.mainFrameId(TAB), "ROOT");
  assert.equal(cdp.docIdentity(TAB, "ROOT").loaderId, "L-ROOT");
  assert.equal(cdp.docIdentity(TAB, "SIB").loaderId, "L-SIB");
  assert.equal(cdp.docIdentity(TAB, "CHILD").loaderId, "L-CHILD");
});

test("a single bootstrap slot per tab admits only one getFrameTree", async () => {
  const { state, cdp } = r2World();
  await cdp.ensureAttached(TAB);
  state.holdFrameTree = true;
  const root = cdp.bootstrapIdentity(TAB);
  const s1 = await cdp.bootstrapIdentity(TAB, "S1");
  const s2 = await cdp.bootstrapIdentity(TAB, "S2");
  assert.equal(s1, false);
  assert.equal(s2, false);
  assert.equal(state.frameTreeCalls, 1, "only one in-flight read per tab");
  state.releaseFrameTree?.();
  assert.equal(await root, true);
});

test("a bounded frame-tree timeout yields unknown with zero action dispatch", async () => {
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "D", url: URL_, active: true, windowId: 10 }],
    cdp: (_tabId, method) => (method === "Page.getFrameTree" ? new Promise(() => {}) : {}),
  });
  const cdp = new CdpManager({ callTimeoutMs: 40 });
  cdp.init();
  await cdp.ensureAttached(TAB);
  const started = Date.now();
  assert.equal(await cdp.bootstrapIdentity(TAB), false);
  assert.ok(Date.now() - started < 5000);
  assert.equal(cdp.docIdentity(TAB).known, false);
  assert.equal(actionDispatches(mock), 0);
});


// R2FIX_SLOT

// ------------------------------- ER-NX01B-R2-01 / R2-04 registered action gate
// These must fail before the fix: the real registered click path accepts an
// unstable capture and an old ref across a debugger re-attach.

test("R2-01: a capture raced by a soft navigation is refused at the registered click", async () => {
  const { mock, cdp, store, call } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ } });

  // Race the capture: fire a soft navigation while the AX tree is being read.
  const rawSend = cdp.rawSend.bind(cdp);
  let fired = false;
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    const out = await rawSend(tabId, method, params, timeoutMs, sessionId);
    if (method === "Accessibility.getFullAXTree" && !fired) {
      fired = true;
      mock.emitDebuggerEvent(tabId, "Page.navigatedWithinDocument", { frameId: "ROOT", url: URL_ + "#race" });
    }
    return out;
  };

  const snap = await call("snapshot", { tabId: TAB, frames: false, diff: true });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const rec = store.get("c1", TAB);
  assert.equal(rec.identity?.mode, "unstable", "a mid-read soft nav must make the capture unstable");

  const ref = rec.entries.find((e) => e.backendNodeId)?.ref;
  assert.ok(ref);
  const before = mock.calls.filter((c) => c.name === "debugger.sendCommand").length;
  const click = await call("click", { tabId: TAB, ref });

  assert.ok(click.error, "an unstable capture must not authorize an action");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(click.error.data?.details?.reason, "capture_unstable");
  assert.equal(
    mock.calls.filter((c) => c.name === "debugger.sendCommand").length,
    before,
    "no new action CDP may run for an unstable capture",
  );
});

test("R2-04: a captured ref is refused after a real detach/re-attach with the same loader", async () => {
  const { mock, cdp, store, call } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ } });

  const snap = await call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const rec = store.get("c1", TAB);
  assert.equal(rec.identity?.mode, "proven");
  const ref = rec.entries.find((e) => e.backendNodeId)?.ref;
  const epochBefore = cdp.attachEpoch(TAB);

  // Positive control: the same ref works before the re-attach.
  const ok = await call("click", { tabId: TAB, ref });
  assert.equal(ok.error, undefined, JSON.stringify(ok.error));

  // Real detach -> re-attach -> bootstrap: same loader, new attach epoch.
  await cdp.detach(TAB);
  await cdp.ensureAttached(TAB);
  assert.equal(await cdp.bootstrapIdentity(TAB), true);
  assert.equal(cdp.attachEpoch(TAB), epochBefore + 1, "attach epoch must advance");
  assert.equal(cdp.docIdentity(TAB).loaderId, "L-ROOT", "same loader is preserved");

  const before = mock.calls.filter((c) => c.name === "debugger.sendCommand").length;
  const click = await call("click", { tabId: TAB, ref });
  assert.ok(click.error, "an old ref must be refused after a re-attach");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(click.error.data?.details?.reason, "attach_changed");
  assert.equal(
    mock.calls.filter((c) => c.name === "debugger.sendCommand").length,
    before,
    "no new action CDP may run after a re-attach",
  );
});

test("R2-H1: an identity-capable manager with a proof-less record denies instead of downgrading", async () => {
  const { mock, cdp, store, call } = r2World();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-ROOT", url: URL_ } });
  const snap = await call("snapshot", { tabId: TAB, frames: false });
  const rec = store.get("c1", TAB);
  const ref = rec.entries.find((e) => e.backendNodeId)?.ref;

  // Simulate a producer that forgot the proof on an identity-capable manager.
  store.set("c1", TAB, {
    url: rec.url,
    title: rec.title,
    entries: rec.entries.map((e) => ({ ...e })),
    epoch: rec.epoch,
    source: "manual",
  });
  const stripped = store.get("c1", TAB);
  assert.equal(stripped.identity, null, "fixture must have no proof");

  const before = mock.calls.filter((c) => c.name === "debugger.sendCommand").length;
  const click = await call("click", { tabId: TAB, ref });
  assert.ok(click.error, "a proof-less record must not act on an identity-capable manager");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(
    mock.calls.filter((c) => c.name === "debugger.sendCommand").length,
    before,
  );
});

// R2-09/R2-10_SLOT

// ------------------------- ER-NX01B R2-09 / R2-10 captured-alias binding
// The action gate must bind THIS entry.frame alias to its OWN captured
// frameDocs record and to proof.frames[capturedFrameId], and must require
// capturedFrameId === live frameId BEFORE any attach/loader comparison.
// A live-membership lookup is unsound: it can borrow another alias's proof.

function rebindWorld() {
  const state = {
    main: TREE,
    child: axTree([
      { role: "RootWebArea", name: "C" },
      { role: "main", parent: 0 },
      { role: "button", name: "Child-1", parent: 1, backendNodeId: 6001 },
    ]),
    roots: {},
  };
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();

  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") return sessionId ? state.child : state.main;
    if (method === "Page.getFrameTree") {
      const id = sessionId ? (state.roots[sessionId] ?? null) : "ROOT";
      if (sessionId && !id) throw new Error("no root for session");
      return { frameTree: { frame: { id, parentId: sessionId ? "ROOT" : null, loaderId: "SHARED", url: URL_ } } };
    }
    if (method === "Runtime.evaluate") {
      const e = String(params.expression ?? "");
      if (e.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
      return { result: { value: null } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:node" } };
    if (method === "Runtime.callFunctionOn") {
      const d = String(params.functionDeclaration ?? "");
      if (d.includes("getBoundingClientRect")) return { result: { value: { x: 0, y: 0, w: 80, h: 24, cx: 40, cy: 12 } } };
      return { result: { value: { ok: true, tag: "BUTTON", text: "x", disabled: false } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "rebind" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const w = waiters.get(msg.id);
    if (!w) return;
    waiters.delete(msg.id);
    w(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return p;
  };
  return { state, mock, cdp, store, call };
}

const dispatches = (mock) =>
  mock.calls.filter(
    (c) =>
      c.name === "debugger.sendCommand" &&
      ["Input.dispatchMouseEvent", "Input.insertText", "Runtime.callFunctionOn", "DOM.scrollIntoViewIfNeeded", "DOM.getBoxModel"].includes(c.args?.[1]),
  ).length;

test("R2-09: a missing captured child proof denies even when the later child loader equals MAIN", async () => {
  const { state, mock, cdp, store, call } = rebindWorld();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "SHARED", url: URL_ } });
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", { sessionId: "S1", targetInfo: { targetId: "T1", type: "iframe", url: URL_ } });

  // Child is UNKNOWN at capture time: no frameDocs record, no proof.frames entry.
  const snap = await call("snapshot", { tabId: TAB, frames: true, maxFrames: 1 });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const rec = store.get("c1", TAB);
  assert.equal(rec.identity?.mode, "proven");
  assert.deepEqual(rec.frameDocs, [], "fixture: child must be unknown at capture");
  assert.deepEqual(Object.keys(rec.identity.frames), [], "fixture: no captured child proof");
  const childRef = rec.entries.find((e) => e.frame)?.ref;
  const childIdx = rec.entries.findIndex((e) => e.frame);
  assert.ok(childRef, "fixture must capture a child entry");

  // Later the child becomes known with the SAME loader as main.
  state.roots.S1 = "FC";
  assert.equal(await cdp.bootstrapIdentity(TAB, "S1"), true);
  assert.equal(cdp.frameIdFor(TAB, "f1"), "FC");
  assert.equal(cdp.docIdentity(TAB, "FC").loaderId, "SHARED", "fixture: identical loader");

  const before = dispatches(mock);
  const click = await call("click", { tabId: TAB, ref: childRef });
  assert.ok(click.error, "a missing captured child proof must deny (ref)");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(click.error.data?.details?.reason, "identity_unknown");
  assert.equal(dispatches(mock), before, "no action CDP for a missing captured child proof");

  const beforeIdx = dispatches(mock);
  const clickIdx = await call("click", { tabId: TAB, element_index: childIdx });
  assert.ok(clickIdx.error, "a missing captured child proof must deny (element_index)");
  assert.equal(clickIdx.error.data?.details?.reason, "identity_unknown");
  assert.equal(dispatches(mock), beforeIdx, "no action CDP via element_index either");
});

test("R2-10: a same-session FC->FG alias rebind refuses the old FC entry", async () => {
  const { state, mock, cdp, store, call } = rebindWorld();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "SHARED", url: URL_ } });
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", { sessionId: "S1", targetInfo: { targetId: "T1", type: "iframe", url: URL_ } });
  state.roots.S1 = "FC";
  assert.equal(await cdp.bootstrapIdentity(TAB, "S1"), true);

  const snap = await call("snapshot", { tabId: TAB, frames: true, maxFrames: 1 });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const rec = store.get("c1", TAB);
  assert.deepEqual(rec.frameDocs.map((d) => [d.alias, d.frameId]), [["f1", "FC"]]);
  const childRef = rec.entries.find((e) => e.frame)?.ref;
  const childIdx = rec.entries.findIndex((e) => e.frame);

  // Positive control: the captured FC ref still works before the rebind.
  const okBefore = await call("click", { tabId: TAB, ref: childRef });
  assert.equal(okBefore.error, undefined, JSON.stringify(okBefore.error));

  // Same session S1 rebinds to FG, independently legitimate loader SHARED.
  state.roots.S1 = "FG";
  cdp.sessionFrames.delete(`${TAB}:S1`);
  assert.equal(await cdp.bootstrapIdentity(TAB, "S1"), true);
  assert.equal(cdp.frameIdFor(TAB, "f1"), "FG", "alias must be repointed in place");
  assert.equal(cdp.docIdentity(TAB, "FG").loaderId, "SHARED", "fixture: identical loader");

  const before = dispatches(mock);
  const click = await call("click", { tabId: TAB, ref: childRef });
  assert.ok(click.error, "a stale captured FC entry must be refused after the rebind (ref)");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(click.error.data?.details?.reason, "identity_unknown");
  assert.equal(dispatches(mock), before, "no action CDP after the rebind");

  const beforeIdx = dispatches(mock);
  const clickIdx = await call("click", { tabId: TAB, element_index: childIdx });
  assert.ok(clickIdx.error, "a stale captured FC entry must be refused after the rebind (element_index)");
  assert.equal(clickIdx.error.data?.details?.reason, "identity_unknown");
  assert.equal(dispatches(mock), beforeIdx);
});

test("R2-10 composite: cross-alias detach/rebind must not borrow another alias proof", async () => {
  const { state, mock, cdp, store, call } = rebindWorld();
  await cdp.ensureAttached(TAB);
  mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "SHARED", url: URL_ } });

  // Two independently legitimate children, both loader SHARED.
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", { sessionId: "S1", targetInfo: { targetId: "T1", type: "iframe", url: URL_ } });
  state.roots.S1 = "FC";
  assert.equal(await cdp.bootstrapIdentity(TAB, "S1"), true);
  mock.emitDebuggerEvent(TAB, "Target.attachedToTarget", { sessionId: "S2", targetInfo: { targetId: "T2", type: "iframe", url: URL_ } });
  state.roots.S2 = "FG";
  assert.equal(await cdp.bootstrapIdentity(TAB, "S2"), true);

  const snap = await call("snapshot", { tabId: TAB, frames: true, maxFrames: 5 });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const rec = store.get("c1", TAB);
  const docs = rec.frameDocs.map((d) => [d.alias, d.frameId]).sort();
  assert.deepEqual(docs, [["f1", "FC"], ["f2", "FG"]], "fixture: two aliases, two Frame.ids");
  assert.ok(rec.identity.frames.FC && rec.identity.frames.FG, "fixture: both proofs captured");
  const f1Ref = rec.entries.find((e) => e.frame === "f1")?.ref;
  const f1Idx = rec.entries.findIndex((e) => e.frame === "f1");

  // Detach FG clears its ownership; then S1 is allowed to rebind onto FG.
  mock.emitDebuggerEvent(TAB, "Page.frameDetached", { frameId: "FG" });
  state.roots.S1 = "FG";
  cdp.sessionFrames.delete(`${TAB}:S1`);
  assert.equal(await cdp.bootstrapIdentity(TAB, "S1"), true);
  assert.equal(cdp.frameIdFor(TAB, "f1"), "FG", "fixture: f1 repointed onto FG");

  // A live-membership lookup would find proof.frames.FG (captured via f2) and accept.
  const before = dispatches(mock);
  const click = await call("click", { tabId: TAB, ref: f1Ref });
  assert.ok(click.error, "the old f1/FC entry must not borrow f2's captured FG proof");
  assert.match(String(click.error.message), /E_STALE_REF/);
  assert.equal(click.error.data?.details?.reason, "identity_unknown");
  assert.equal(dispatches(mock), before, "no action CDP for a cross-alias borrow");

  const beforeIdx = dispatches(mock);
  const clickIdx = await call("click", { tabId: TAB, element_index: f1Idx });
  assert.ok(clickIdx.error, "cross-alias borrow must also deny via element_index");
  assert.equal(dispatches(mock), beforeIdx);
});
