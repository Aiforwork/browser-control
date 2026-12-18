// test/integration/multi-client.test.mjs
//
// Regression test cho loi da chung minh bang live test:
//   IDE-A snapshot: [0] Alpha
//   IDE-B snapshot cung tab (DOM doi): [0] Zeta
//   IDE-A click [0]  -> truoc day bam nham Zeta
//
// Test nay chay qua dung duong RpcServer -> TOOLS -> store, voi clientId khac
// nhau nhu bridge that su gan.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { toWireError } from "../../lib/errors.js";
import { trace } from "../../lib/trace.js";

function page(withZeta = false) {
  const spec = [{ role: "RootWebArea" }, { role: "main", parent: 0 }];
  if (withZeta) spec.push({ role: "button", name: "Zeta", parent: 1 });
  spec.push({ role: "button", name: "Alpha", parent: 1 });
  spec.push({ role: "button", name: "Beta", parent: 1 });
  return axTree(spec);
}

function makeWorld() {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Test", url: "https://a.test/", active: true, windowId: 10 }],
  });
  const state = { tree: page(false), clicks: [] };

  const cdp = {
    sessions: new Map(),
    getConsole: () => [],
    getRequests: () => [],
    getBlockedUrls: () => [],
    setBlockedUrls: () => {},
    async ensureAttached() {},
    async detach() {},
    async detachAll() {},
    pageEpoch: () => 0,
    assertNoDialog() {},
    async send(tabId, method, params = {}) {
      if (method === "Accessibility.getFullAXTree") return state.tree;
      if (method === "Runtime.evaluate") {
        const e = String(params.expression ?? "");
        if (e.includes("visibilityState")) return { result: { value: "hidden" } };
        if (e.includes("document.readyState")) {
          return { result: { value: { readyState: "complete", url: "https://a.test/", title: "Test", visibility: "hidden" } } };
        }
        if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
        return { result: { value: true } };
      }
      if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
      if (method === "Runtime.callFunctionOn") {
        const decl = String(params.functionDeclaration ?? "");
        if (decl.includes("getBoundingClientRect")) {
          return { result: { value: { x: 0, y: 0, w: 100, h: 30, cx: 50, cy: 15 } } };
        }
        if (decl.includes("el.click()")) {
          state.clicks.push(Number(String(params.objectId).replace("obj:", "")));
          return { result: { value: { ok: true, tag: "BUTTON" } } };
        }
        return { result: { value: { tag: "BUTTON", text: "", disabled: false, value: null } } };
      }
      return {};
    },
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const ctx = registerTools(rpc, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "testbrowser" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id !== undefined) {
      const w = waiters.get(msg.id);
      if (w) {
        waiters.delete(msg.id);
        w(msg);
      }
    }
  };

  async function call(clientId, name, args = {}) {
    const id = seq++;
    const p = new Promise((r) => waiters.set(id, r));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return p;
  }

  return { mock, state, cdp, rpc, store, call, leases: ctx.leases };
}

test("IDE-A's ref still clicks Alpha after IDE-B snapshots the same tab", async () => {
  const { state, call } = makeWorld();

  const a = await call("c1", "snapshot", { tabId: 1 });
  assert.equal(a.result.data.generation, 1);
  const alphaRef = /button "Alpha" \[ref=(e\d+)\]/.exec(a.result.text)[1];
  const alphaBackend = Number(alphaRef.slice(1));

  // IDE-B thay trang doi va tu snapshot -> store cua A khong bi dung toi.
  state.tree = page(true);
  const b = await call("c2", "snapshot", { tabId: 1 });
  const zetaRef = /button "Zeta" \[ref=(e\d+)\]/.exec(b.result.text)[1];

  // A click ref cu -> dung Alpha.
  const clickA = await call("c1", "click", { tabId: 1, ref: alphaRef });
  assert.equal(clickA.result.data.via, "dom");
  assert.equal(state.clicks.at(-1), alphaBackend);
  assert.equal(clickA.result.data.ref, alphaRef);

  // A click index 0 -> van la Alpha trong snapshot CUA A.
  await call("c1", "click", { tabId: 1, element_index: 0 });
  assert.equal(state.clicks.at(-1), alphaBackend, "index 0 of client A must stay Alpha");

  // Ref ma client B chua tung thay trong snapshot cua no -> bi tu choi.
  const wrong = await call("c2", "click", { tabId: 1, ref: "e999999" });
  assert.ok(wrong.error, "unknown ref must be rejected");
  assert.match(wrong.error.message, /E_REF_NOT_FOUND/);

  // B click index 0 -> Zeta (snapshot cua B).
  await call("c2", "click", { tabId: 1, element_index: 0 });
  assert.equal(state.clicks.at(-1), Number(zetaRef.slice(1)));
});

test("legacy callers without clientId share the default store", async () => {
  const { call } = makeWorld();
  const a = await call(undefined, "snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(a.result.text)[1];
  const click = await call(undefined, "click", { tabId: 1, ref });
  assert.equal(click.result.data.ref, ref);
});

test("find refreshes the AX view and exact matching keeps a unique textbox target", async () => {
  const { call, state } = makeWorld();
  await call("find-a", "snapshot", { tabId: 1, frames: false });
  state.tree = axTree([
    { role: "RootWebArea" },
    { role: "main", parent: 0 },
    { role: "textbox", name: "Layer name", parent: 1 },
    { role: "textbox", name: "Layer name helper", parent: 1 },
  ]);
  const found = await call("find-a", "find", { tabId: 1, role: "textbox", text: "Layer name", exact: true });
  assert.equal(found.result?.data?.count, 1, JSON.stringify(found));
  assert.equal(found.result?.data?.matches?.[0]?.name, "Layer name");
  assert.equal(found.result?.data?.matches?.[0]?.role, "textbox");
});

test("refs from a different tab are rejected", async () => {
  const { call } = makeWorld();
  const snap = await call("c1", "snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)[1];
  // Fake co 1 tab; dung tabId 2 de store khong co snapshot.
  const res = await call("c1", "click", { tabId: 2, ref });
  assert.ok(res.error);
  assert.match(res.error.message, /E_(NEED_SNAPSHOT|TAB_CLOSED|REF_NOT_FOUND)/);
});

test("navigate invalidates refs so stale clicks cannot hit the new page", async () => {
  const { call } = makeWorld();
  const snap = await call("c1", "snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)[1];
  await call("c1", "navigate", { tabId: 1, url: "https://b.test/", waitUntil: "none" });
  const res = await call("c1", "click", { tabId: 1, ref });
  assert.ok(res.error);
  assert.match(res.error.message, /E_NEED_SNAPSHOT|E_REF_NOT_FOUND/);
});

test("dispatcher records trace with generation, error code, and redacted secrets", async () => {
  const { call } = makeWorld();
  trace.clear({ all: true });
  const snap = await call("trace-a", "snapshot", { tabId: 1 });
  const generation = snap.result.data.generation;
  await call("trace-a", "evaluate", { tabId: 1, expression: "1+1", token: "super-secret", cookie: "sid=1" });
  const bad = await call("trace-a", "click", { tabId: 1, ref: "e999999" });
  assert.ok(bad.error);
  const dump = trace.dump({ clientId: "trace-a" });
  assert.equal(dump.entries[0].tool, "snapshot");
  assert.equal(dump.entries[0].generation, generation);
  assert.equal(dump.entries[0].clientId, "trace-a");
  assert.ok(dump.entries.some((e) => !e.ok && e.code));
  assert.equal(JSON.stringify(dump).includes("super-secret"), false);
  assert.equal(JSON.stringify(dump).includes("sid=1"), false);
  assert.equal(trace.dump({ clientId: "other" }).count, 0);
});

test("trace generation follows the active-tab fallback when tabId is omitted", async () => {
  const { call } = makeWorld();
  trace.clear({ all: true });
  const snap = await call("gen-a", "snapshot", { tabId: 1 });
  const generation = snap.result.data.generation;
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)[1];
  await call("gen-a", "click", { ref });
  const dump = trace.dump({ clientId: "gen-a" });
  const click = dump.entries.find((e) => e.tool === "click");
  assert.ok(click);
  assert.equal(click.generation, generation);
  assert.equal(click.tabId, 1);
});

test("tab lease blocks another client and only the owner can unlease", async () => {
  const { call } = makeWorld();
  const lease = await call("lease-a", "tabs_lease", { tabId: 1, action: "lease", ttlMs: 60_000 });
  assert.equal(lease.result.data.clientId, "lease-a");

  const owner = await call("lease-a", "snapshot", { tabId: 1 });
  assert.ok(owner.result?.data?.generation);

  const denied = await call("lease-b", "snapshot", { tabId: 1 });
  assert.ok(denied.error);
  assert.match(denied.error.message, /E_TAB_LEASED/);

  const deniedRelease = await call("lease-b", "tabs_lease", { tabId: 1, action: "unlease" });
  assert.ok(deniedRelease.error);
  assert.match(deniedRelease.error.message, /E_TAB_LEASED/);

  const released = await call("lease-a", "tabs_lease", { tabId: 1, action: "unlease" });
  assert.equal(released.result.data.released, true);
  const allowed = await call("lease-b", "snapshot", { tabId: 1 });
  assert.ok(allowed.result?.data?.generation);
});

test("tabs_close and release clear leases", async () => {
  const first = makeWorld();
  await first.call("close-a", "tabs_lease", { tabId: 1, action: "lease", ttlMs: 60_000 });
  assert.equal(first.leases.list().length, 1);
  await first.call("close-a", "tabs_close", { tabId: 1 });
  assert.equal(first.leases.list().length, 0);

  const second = makeWorld();
  await second.call("release-a", "tabs_lease", { tabId: 1, action: "lease", ttlMs: 60_000 });
  await second.call("release-a", "release", {});
  assert.equal(second.leases.list().length, 0);
});
