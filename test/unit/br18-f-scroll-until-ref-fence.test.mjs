// BR18-F part 2: scroll{until:{ref}} still parsed /^e(\d+)$/ and used the number as a
// backendNodeId, so any string of that shape reached CDP with no store lookup and no
// identity check. scroll_into_view had the same bypass and was fixed; until.ref kept it.
//
// Scope: the REGISTERED `scroll` tool with until:{ref}, main frame.
// Not until:{selector}, not until:{text}, not scroll_into_view (covered elsewhere).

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
const NODE = 9001;
const URL_ = "https://br18-until.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "region", name: "Results", parent: 1, backendNodeId: NODE },
]);

function world() {
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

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
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1200,800" } };
      if (expr.includes("scrollX")) return { result: { value: { x: 0, y: 0 } } };
      if (expr.includes("innerHeight")) return { result: { value: 800 } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: NODE } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "Runtime.callFunctionOn") {
      // getViewportBox: report the element as already visible so probeUntil settles on
      // the first pass. Visibility is not what this file tests; identity is.
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 100, h: 40, cx: 60, cy: 30, insideViewport: true } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "until" }),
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
  return { mock, cdp, store, call, sent };
}

async function prepared() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /region "Results" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);
  return { ...w, ref };
}

test("CLOSED: until.ref that is not in the snapshot is refused, not forwarded to CDP", async () => {
  const w = world();
  assert.equal(w.store.get("c1", TAB), null, "store is empty for this client");

  // Before the fix this shape reached CDP as backendNodeId 99999 and scrolled forever.
  const res = await w.call("scroll", { tabId: TAB, deltaY: 300, until: { ref: "e99999" }, untilTimeoutMs: 300 });
  assert.ok(res.error, "an uncaptured until.ref must be refused, not scrolled");
  const code = res.error?.data?.code;
  assert.ok(
    ["E_REF_NOT_FOUND", "E_NEED_SNAPSHOT", "E_BAD_ARGS"].includes(code),
    `refused with the wrong code: ${code}: ${res.error?.message}`,
  );
  assert.equal(res.result, undefined, "a refusal must not also return a scroll result");

  // And it must not have probed that node over CDP.
  assert.equal(
    w.sent.filter((c) => c.method === "DOM.resolveNode" && Number(c.params?.backendNodeId) === 99999).length,
    0,
    "no CDP resolve for a ref that is not in the snapshot",
  );
});

test("CONTROL: a ref that IS in the snapshot still scrolls and reports found", async () => {
  const w = await prepared();
  const res = await w.call("scroll", { tabId: TAB, deltaY: 300, until: { ref: w.ref }, untilTimeoutMs: 2000 });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.until.found, true);
  assert.equal(res.result.data.until.kind, "ref");
});

test("CLOSED: until.ref from an older snapshot is refused even though the shape is valid", async () => {
  const w = await prepared();
  const oldRef = w.ref;

  // Replace the snapshot with one that does not contain that ref. The digits are still
  // a perfectly shaped e<number>, so a regex path would accept it.
  const rec = w.store.get("c1", TAB);
  w.store.set("c1", TAB, {
    url: rec.url,
    title: rec.title,
    epoch: rec.epoch,
    identity: rec.identity,
    doc: rec.doc,
    entries: rec.entries.filter((e) => e.ref !== oldRef),
  });
  assert.equal(w.store.get("c1", TAB).entries.some((e) => e.ref === oldRef), false, "fixture must drop the ref");

  const res = await w.call("scroll", { tabId: TAB, deltaY: 200, until: { ref: oldRef }, untilTimeoutMs: 300 });
  assert.ok(res.error, "a ref absent from the current snapshot must be refused");
  assert.equal(res.error?.data?.code, "E_REF_NOT_FOUND", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
});

// ── New tests added for string-form until:"eN" bypass and mid-scroll drift ──

test("CLOSED: string-form until:\"eN\" without a snapshot is refused, not forwarded to CDP", async () => {
  // Before the fix, typeof raw === "string" with /^e\d+$/ shape returned a raw
  // {kind:"ref", backendNodeId:N} without any store lookup, so a never-captured
  // ref bypassed the fence and reached CDP directly.
  const w = world();
  assert.equal(w.store.get("c1", TAB), null, "store is empty");

  const res = await w.call("scroll", { tabId: TAB, deltaY: 300, until: "e99999", untilTimeoutMs: 300 });
  assert.ok(res.error, "string-form until:\"eN\" must be refused when no snapshot exists");
  const code = res.error?.data?.code;
  assert.equal(code, "E_NEED_SNAPSHOT", `expected E_NEED_SNAPSHOT on empty store, got ${code}: ${res.error?.message}`);
  assert.equal(res.result, undefined, "must not return a scroll result");

  // CDP must not have been asked to resolve the rogue backend node.
  assert.equal(
    w.sent.filter((c) => c.method === "DOM.resolveNode" && Number(c.params?.backendNodeId) === 99999).length,
    0,
    "no CDP resolve for a string-form ref not in the snapshot",
  );
});

test("CLOSED: string-form until:\"eN\" from an older snapshot is refused", async () => {
  const w = await prepared();
  const oldRef = w.ref;

  // Drop the ref from the store so the string form has no matching entry.
  const rec = w.store.get("c1", TAB);
  w.store.set("c1", TAB, {
    url: rec.url,
    title: rec.title,
    epoch: rec.epoch,
    identity: rec.identity,
    doc: rec.doc,
    entries: rec.entries.filter((e) => e.ref !== oldRef),
  });

  // Pass the ref as a string — the old code accepted this shape via regex only.
  const res = await w.call("scroll", { tabId: TAB, deltaY: 200, until: oldRef, untilTimeoutMs: 300 });
  assert.ok(res.error, "string-form ref absent from the snapshot must be refused");
  assert.equal(res.error?.data?.code, "E_REF_NOT_FOUND", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
});

test("CONTROL: string-form until:\"eN\" that IS in the snapshot scrolls and reports found", async () => {
  const w = await prepared();
  // Pass the ref as a plain string rather than {ref:...} — both should work
  // identically after the fix.
  const res = await w.call("scroll", { tabId: TAB, deltaY: 300, until: w.ref, untilTimeoutMs: 2000 });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.until.found, true);
  assert.equal(res.result.data.until.kind, "ref");
});

test("CLOSED: wheelAction mid-scroll epoch drift throws E_STALE_REF", async () => {
  // Prove that a navigation that happens DURING the until loop (after the first
  // wheel dispatch, before the element becomes visible) is detected and refused.
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /region "Results" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);

  // Override rawSend: keep the target offscreen (y=2000) so probeUntil returns
  // visible:false and the until loop dispatches wheel steps, then emit a
  // navigation right after the first mouseWheel dispatch.
  let dispatchCount = 0;
  const inner = w.cdp.rawSend;
  w.cdp.rawSend = async (...a) => {
    const [, method, params] = a;
    if (method === "Runtime.callFunctionOn" && String(params?.functionDeclaration ?? "").includes("getBoundingClientRect")) {
      return { result: { value: { x: 10, y: 2000, w: 100, h: 40, cx: 60, cy: 2020, insideViewport: false } } };
    }
    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseWheel") {
      dispatchCount += 1;
      if (dispatchCount === 1) {
        w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });
      }
    }
    return inner(...a);
  };

  const res = await w.call("scroll", { tabId: TAB, deltaY: 300, until: { ref }, untilTimeoutMs: 2000 });
  assert.equal(dispatchCount, 1, `loop must stop after the first wheel dispatch on drift; got ${dispatchCount}`);
  assert.equal(res.result, undefined, `mid-scroll navigation must not succeed; got ${JSON.stringify(res.result)}`);
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF mid-scroll, got ${JSON.stringify(res.error ?? null)}`);
});

test("CLOSED: wheelAction mid-scroll same-epoch loaderId drift (string until) throws E_STALE_REF", async () => {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /region "Results" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);

  let dispatchCount = 0;
  const inner = w.cdp.rawSend;
  w.cdp.rawSend = async (...a) => {
    const [, method, params] = a;
    if (method === "Runtime.callFunctionOn" && String(params?.functionDeclaration ?? "").includes("getBoundingClientRect")) {
      return { result: { value: { x: 10, y: 2000, w: 100, h: 40, cx: 60, cy: 2020, insideViewport: false } } };
    }
    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseWheel") {
      dispatchCount += 1;
      if (dispatchCount === 1) {
        const existing = w.cdp.frameDocs.get(TAB)?.get("ROOT");
        if (existing) w.cdp.frameDocs.get(TAB).set("ROOT", { ...existing, loaderId: "L-DRIFT" });
      }
    }
    return inner(...a);
  };

  const res = await w.call("scroll", { tabId: TAB, deltaY: 300, until: ref, untilTimeoutMs: 2000 });
  assert.equal(dispatchCount, 1, `loop must stop after 1 wheel dispatch on same-epoch loader drift; got ${dispatchCount}`);
  assert.equal(res.result, undefined);
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF on same-epoch loader drift, got ${JSON.stringify(res.error ?? null)}`);
});
