// test/unit/read-text-revision.test.mjs - NX05B link-capture revision binding.
//
// Exercises the REAL registered read_text handler through RpcServer -> dispatch
// -> TOOLS against the real CdpManager + SnapshotStore. The binding under test is
// the ADR 6.2 three-way fence:
//   cached.identity.revision === pre === post  AND  cached.epoch === pageEpoch
// The revision is the one the capture itself stored (identity.revision, set by
// lib/ax.js to revEnd/navRevision). There is no synthetic record field: read_text
// resolves the same document through the real producer.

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

const TAB = 3;
const URL_ = "https://a.test/p";
const TREE = axTree([
  { role: "RootWebArea", name: "P" },
  { role: "main", parent: 0 },
  { role: "link", name: "Next", parent: 1 },
]);

const LINKS_PAYLOAD = {
  url: URL_,
  title: "P",
  mode: "links",
  count: 1,
  links: [{ text: "Next", href: "https://a.test/next", external: false, id: "l1" }],
  text: "- [Next](https://a.test/next)",
  scanExhaustive: true,
};

function makeWorld() {
  const mock = createChromeMock({ tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 1 }] });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Runtime.evaluate" && String(params?.expression ?? "").includes("links")) {
      return { result: { value: LINKS_PAYLOAD } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const leases = new TabLeases();
  registerTools(rpc, cdp, { store, leases, getConfig: () => ({}) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "read-text-revision" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    waiter(msg);
  };
  async function call(name, args = {}, clientId = "c1") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({
      jsonrpc: "2.0", id, method: "tool.call",
      params: { name, arguments: args, clientId },
    }));
    return response;
  }
  return { mock, cdp, store, leases, call };
}

/** A real registered snapshot: the only producer of capture identity. */
async function realSnapshot(world, args = {}) {
  const res = await world.call("snapshot", {
    tabId: TAB, observation: true, frames: false, diff: false, force: true, ...args,
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const rec = world.store.get("c1", TAB);
  assert.ok(rec, "snapshot must persist a capture record");
  return { res, rec };
}

async function readLinks(world, args = {}, clientId = "c1") {
  return world.call("read_text", { tabId: TAB, mode: "links", observation: true, ...args }, clientId);
}

test("the real snapshot producer stores identity.revision equal to navRevision (no synthetic field)", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  const { res, rec } = await realSnapshot(world);

  assert.equal(rec.identity?.mode, "proven");
  assert.equal(typeof rec.identity.revision, "string");
  assert.equal(rec.identity.revision, world.cdp.navRevision(TAB), "identity.revision is the capture revEnd");
  assert.equal(Object.prototype.hasOwnProperty.call(rec, "observationRevision"), false,
    "the producer must not write a synthetic observationRevision field");
  assert.equal(res.result.data.observation.revision, rec.identity.revision, "the emitted token equals the stored revision");
});

test("registered snapshot -> read_text keeps the token for the same unmodified document", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  const { rec } = await realSnapshot(world);

  const res = await readLinks(world);
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const observation = res.result.data.observation;
  assert.ok(observation, "same-document observation must be proven");
  assert.equal(observation.identity.mode, "proven");
  assert.equal(observation.revision, rec.identity.revision);
  assert.equal(observation.revision, world.cdp.navRevision(TAB));
  assert.equal(observation.epoch, rec.epoch);
  assert.equal(res.result.data.links.length, 1);
});

test("a navigation BEFORE link collection invalidates the token (cached !== pre)", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  await realSnapshot(world);

  // Same-document navigation after the capture bumps navRevision.
  world.mock.emitDebuggerEvent(TAB, "Page.navigatedWithinDocument", { frameId: "ROOT", url: URL_ + "#x" });
  const res = await readLinks(world);
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.observation, null, "a stale capture must not yield a token");
  assert.equal(res.result.data.links.length, 1, "links are still read, just untrusted");
});

test("a navigation DURING the await invalidates the token (pre !== post)", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  await realSnapshot(world);

  const rawSend = world.cdp.rawSend.bind(world.cdp);
  world.cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Runtime.evaluate" && String(params?.expression ?? "").includes("links")) {
      world.mock.emitDebuggerEvent(TAB, "Page.navigatedWithinDocument", { frameId: "ROOT", url: URL_ + "#mid" });
      return { result: { value: LINKS_PAYLOAD } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  const res = await readLinks(world);
  assert.equal(res.result.data.observation, null, "a mid-await navigation must invalidate");
});

test("a stale capture (older document) can never be re-proven", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-OLD", url: URL_ } });
  const { rec } = await realSnapshot(world);
  const oldRevision = rec.identity.revision;

  // A real full-document navigation replaces the frame document and epoch.
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-NEW", url: URL_ + "?new" },
  });
  assert.notEqual(world.cdp.navRevision(TAB), oldRevision, "fixture must actually advance the document");

  const res = await readLinks(world);
  assert.equal(res.result.data.observation, null);
});

test("epoch mismatch and unstable capture both invalidate the token", async () => {
  const epochWorld = makeWorld();
  await epochWorld.cdp.ensureAttached(TAB);
  epochWorld.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  await realSnapshot(epochWorld);
  epochWorld.cdp.epochs.set(TAB, 9);
  assert.equal((await readLinks(epochWorld)).result.data.observation, null);

  // Unstable: the document identity is unknown at capture time, so the producer
  // stores mode:"unstable" and there is nothing to prove.
  const unstableWorld = makeWorld();
  await unstableWorld.cdp.ensureAttached(TAB);
  await realSnapshot(unstableWorld);
  assert.equal(unstableWorld.store.get("c1", TAB).identity?.mode, "unstable");
  assert.equal((await readLinks(unstableWorld)).result.data.observation, null);
});

test("no caller-supplied revision, proof or identity can forge the token", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  const { rec } = await realSnapshot(world);
  world.mock.emitDebuggerEvent(TAB, "Page.navigatedWithinDocument", { frameId: "ROOT", url: URL_ + "#x" });

  const res = await readLinks(world, {
    revision: rec.identity.revision,
    proof: rec.identity.revision,
    identity: { mode: "proven", revision: rec.identity.revision },
  });
  assert.equal(res.result.data.observation, null, "caller arguments must not satisfy the fence");
});

test("a live capture from a different client cannot prove this client's token", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  await realSnapshot(world);

  // c2 never captured; its read must not borrow c1's proven identity.
  const foreign = await readLinks(world, {}, "c2");
  assert.equal(foreign.result.data.observation, null);
});

test("without observation:true the response shape is unchanged and carries no token", async () => {
  const world = makeWorld();
  await world.cdp.ensureAttached(TAB);
  world.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L1", url: URL_ } });
  await realSnapshot(world);
  const res = await world.call("read_text", { tabId: TAB, mode: "links" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal("observation" in res.result.data, false);
  assert.equal(res.result.data.links.length, 1);
});
