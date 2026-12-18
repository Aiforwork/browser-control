// Adversarial probe written by the coordinator, independent of the subagent's test
// file. It drives the REGISTERED tools through RpcServer -> dispatch -> TOOLS and
// reads the dispatch ledger, then checks the invariants the amendment froze.
//
// Run: node --test test/unit/zz-probe-drag-invariants.test.mjs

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
const URL_ = "https://probe-drag.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Source", parent: 1, backendNodeId: SRC },
  { role: "button", name: "Target", parent: 1, backendNodeId: DST },
]);

function world() {
  const state = { arm: null, fired: false, moves: 0, throwPlainAt: null };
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

    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseMoved") {
      state.moves += 1;
      if (state.moves === 3) fire();
      if (state.throwPlainAt === state.moves) throw new Error("plain failure mid-path");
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

const presses = (l) => l.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed");
const releases = (l) => l.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseReleased");
const navChange = (w) => () =>
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });

test("P1 success: one press, one release at target, no cleanupRelease", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.src }, to: { ref: w.dst }, human: false, steps: 4 });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  assert.equal(presses(after).length, 1, "exactly one press");
  assert.equal(releases(after).length, 1, "exactly one release");
  assert.equal(res.result.data.cleanupRelease ?? false, false, "success must not report cleanupRelease");
});

test("P2 mid-path nav: press/release balanced, release NOT at target, cleanupRelease true", async () => {
  const w = await prepared();
  w.state.arm = navChange(w);
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.src }, to: { ref: w.dst }, human: false, steps: 12 });
  assert.equal(w.state.fired, true, "seam must fire");
  assert.equal(res.result, undefined, "must not report success");
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));

  const after = w.sent.slice(mark);
  assert.equal(presses(after).length - releases(after).length, 0, "button must not be left down");

  // The release must not be at the target coordinates: that would be a drop.
  const to = res.error.data.details.cleanupPoint;
  assert.ok(to && typeof to.x === "number", `cleanupPoint missing: ${JSON.stringify(res.error.data.details)}`);
  const rel = releases(after);
  assert.equal(rel.length, 1, "exactly one release (the cleanup)");
  const rp = rel[0].params;
  assert.equal(rp.x, to.x, "release x must equal cleanupPoint");
  assert.equal(rp.y, to.y, "release y must equal cleanupPoint");
  assert.equal(res.error.data.details.cleanupRelease, true, "cleanupRelease must be true");
});

test("P3 plain Error mid-path: still reported as ToolError with cleanupRelease", async () => {
  const w = await prepared();
  w.state.throwPlainAt = 3;
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.src }, to: { ref: w.dst }, human: false, steps: 12 });
  assert.equal(res.result, undefined, "must not report success");
  assert.ok(res.error, "must surface an error");
  const d = res.error.data?.details;
  assert.ok(d && "cleanupRelease" in d, `details.cleanupRelease missing: ${JSON.stringify(res.error)}`);
  const after = w.sent.slice(mark);
  assert.equal(presses(after).length - releases(after).length, 0, "button must not be left down after a plain throw");
});
