// test/unit/lease-boundaries.test.mjs — NX01a behavioural lease-boundary repro.
//
// These tests exercise the REAL registered dispatcher (RpcServer -> registerTools
// -> registerDispatcher), not a reimplemented pseudo-handler. Two cross-owner
// seams were source-located during planning and are UNREPRODUCED until this file
// fails for a behavioural reason:
//
//   1. tabs_lease action=cleanup_duplicates ignores lease ownership and closes
//      foreign leased tabs plus unleased user tabs.
//   2. release calls CdpManager.detachAll()/SnapshotStore.clear() and therefore
//      detaches foreign CDP sessions and wipes foreign snapshots.
//
// A behavioural RED here is the prerequisite for a minimal product fix in a
// separate assignment. Do not weaken these expectations to make the suite green.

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

const TREE = axTree([
  { role: "RootWebArea" },
  { role: "main", parent: 0 },
  { role: "button", name: "Alpha", parent: 1 },
]);

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

/**
 * Build the real stack: chrome mock + real CdpManager + real TOOLS +
 * real dispatcher. The dispatcher is the only entry point used by the tests.
 */
function makeWorld({ tabs }) {
  const mock = createChromeMock({ tabs });
  const cdp = new CdpManager();
  cdp.init();

  // Serve one stable AX tree; everything else goes through the chrome mock.
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const clockRef = clock();
  const leases = new TabLeases({ now: clockRef.now });
  const ctx = registerTools(rpc, cdp, {
    store,
    leases,
    getConfig: () => ({ allowRawCdp: true }),
  });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "lease-boundary-fixture" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = (error) => toWireError(error);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    waiter(msg);
  };

  async function call(clientId, name, args = {}) {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tool.call",
        params: { name, arguments: args, clientId },
      }),
    );
    return response;
  }

  return { mock, cdp, rpc, store, leases: ctx.leases, clock: clockRef, call };
}

/**
 * Pause the real `cdp.detach` for one tab exactly once, so a test can change
 * lease ownership inside the await window between detach and tabs.remove.
 */
function pauseDetach(world, tabIdToPause) {
  const original = world.cdp.detach.bind(world.cdp);
  let releaseFn = null;
  let enteredResolve = null;
  let paused = false;
  const entered = new Promise((resolve) => {
    enteredResolve = resolve;
  });
  world.cdp.detach = async (tabId) => {
    if (Number(tabId) === Number(tabIdToPause) && !paused) {
      paused = true;
      enteredResolve();
      await new Promise((resolve) => {
        releaseFn = resolve;
      });
    }
    return original(tabId);
  };
  return { entered, release: () => releaseFn?.() };
}

/**
 * Pause the real chrome.tabs.remove for one tab exactly once, so a test can
 * mutate the lease clock/map during an already-authorised removal.
 */
function pauseRemove(world, tabIdToPause) {
  const original = world.mock.chrome.tabs.remove;
  let releaseFn = null;
  let enteredResolve = null;
  let paused = false;
  const entered = new Promise((resolve) => {
    enteredResolve = resolve;
  });
  world.mock.chrome.tabs.remove = async (tabId) => {
    if (Number(tabId) === Number(tabIdToPause) && !paused) {
      paused = true;
      enteredResolve();
      await new Promise((resolve) => {
        releaseFn = resolve;
      });
    }
    return original(tabId);
  };
  return { entered, release: () => releaseFn?.() };
}

function leaseRows(leases) {
  return leases
    .list()
    .map((l) => ({ tabId: l.tabId, clientId: l.clientId }))
    .sort((a, b) => a.tabId - b.tabId);
}

function removedTabIds(mock) {
  return mock
    .callsOf("tabs.remove")
    .map((c) => Number(c.args[0]))
    .sort((a, b) => a - b);
}

function detachedTabIds(mock) {
  return mock
    .callsOf("debugger.detach")
    .map((c) => Number(c.args[0].tabId))
    .sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Seam 1: cleanup_duplicates must only close caller-owned eligible tabs.
// ---------------------------------------------------------------------------
test("cleanup_duplicates as client A closes only A-owned tabs and preserves B-leased and unleased user tabs", async () => {
  const world = makeWorld({
    tabs: [
      // The active tab establishes the duplicate URL for this window.
      { id: 1, title: "dup-active", url: "https://dup.test/", active: true, windowId: 10 },
      // A-owned duplicate: the only tab this call may close.
      { id: 2, title: "dup-a", url: "https://dup.test/", active: false, windowId: 10 },
      // Foreign leased duplicate: must survive, and B's lease must survive.
      { id: 3, title: "dup-b", url: "https://dup.test/", active: false, windowId: 10 },
      // Unleased user duplicate: caller does not own it; must survive.
      { id: 4, title: "dup-user", url: "https://dup.test/", active: false, windowId: 10 },
      // Unleased user tab with a unique URL: must survive.
      { id: 5, title: "unique-user", url: "https://user.test/", active: false, windowId: 10 },
    ],
  });

  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000);
  world.leases.lease(3, "client-b", 60_000);

  const result = await world.call("client-a", "tabs_lease", { action: "cleanup_duplicates" });
  assert.equal(result.error, undefined, JSON.stringify(result.error));

  // Exact evidence, not just a count.
  assert.deepEqual(
    removedTabIds(world.mock),
    [2],
    `cleanup_duplicates removed the wrong tabs; remaining=${JSON.stringify(world.mock.state.tabs.map((t) => t.id))}`,
  );
  assert.deepEqual(result.result.data.closed, [2]);
  assert.deepEqual(
    world.mock.state.tabs.map((t) => t.id).sort((a, b) => a - b),
    [1, 3, 4, 5],
  );
  assert.deepEqual(leaseRows(world.leases), [{ tabId: 3, clientId: "client-b" }]);

  // Foreign lease is still enforceable after the cleanup.
  const foreignRead = await world.call("client-b", "snapshot", { tabId: 3, frames: false });
  assert.ok(foreignRead.result?.data?.generation, "client B must still be able to use its leased tab");
  const foreignDenied = await world.call("client-a", "snapshot", { tabId: 3, frames: false });
  assert.match(String(foreignDenied.error?.message), /E_TAB_LEASED/);
});

// ---------------------------------------------------------------------------
// Seam 2: release must only detach the caller's sessions and clear caller state.
// ---------------------------------------------------------------------------
test("release as client A detaches only A sessions and preserves B sessions, snapshots and leases", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "A tab", url: "https://a.test/", active: true, windowId: 10 },
      { id: 3, title: "B tab", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });

  await world.leases.ensureLoaded();
  world.leases.lease(1, "client-a", 60_000);
  world.leases.lease(3, "client-b", 60_000);

  // Real snapshots attach each tab, populate each client's store, and prove
  // both clients were actually active before A releases.
  const aSnapshot = await world.call("client-a", "snapshot", { tabId: 1, frames: false });
  assert.equal(aSnapshot.error, undefined, JSON.stringify(aSnapshot.error));
  const bSnapshot = await world.call("client-b", "snapshot", { tabId: 3, frames: false });
  assert.equal(bSnapshot.error, undefined, JSON.stringify(bSnapshot.error));
  assert.equal(world.cdp.sessions.has(1), true);
  assert.equal(world.cdp.sessions.has(3), true);
  const attachedBeforeRelease = [...world.cdp.sessions.keys()].sort((a, b) => a - b);

  const released = await world.call("client-a", "release", {});
  assert.equal(released.error, undefined, JSON.stringify(released.error));
  assert.equal(released.result.data.leasesReleased, 1);

  // A's effects are applied.
  assert.equal(world.cdp.sessions.has(1), false);
  assert.equal(world.store.get("client-a", 1), null);
  assert.equal(world.leases.list().some((l) => l.tabId === 1), false);

  // B's session, snapshot and lease are preserved.
  assert.deepEqual(
    detachedTabIds(world.mock),
    [1],
    `release detached foreign tabs; attached before release=${JSON.stringify(attachedBeforeRelease)}`,
  );
  assert.equal(world.cdp.sessions.has(3), true, "client B session must survive client A release");
  assert.ok(world.store.get("client-b", 3)?.generation, "client B snapshot must survive client A release");
  assert.deepEqual(leaseRows(world.leases), [{ tabId: 3, clientId: "client-b" }]);
});

// ---------------------------------------------------------------------------
// Controls: already-protected tab paths must stay protected.
// ---------------------------------------------------------------------------
test("cleanup_duplicates keeps a foreign-leased tab that is not a URL duplicate", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "A active", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "A dup", url: "https://a.test/", active: false, windowId: 10 },
      { id: 6, title: "B leased unique", url: "https://b.test/", active: false, windowId: 10 },
      { id: 7, title: "User unique", url: "https://user.test/", active: false, windowId: 10 },
    ],
  });

  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000);
  world.leases.lease(6, "client-b", 60_000);

  const result = await world.call("client-a", "tabs_lease", { action: "cleanup_duplicates" });
  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [2]);
  assert.deepEqual(result.result.data.closed, [2]);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 6), true);
  assert.deepEqual(leaseRows(world.leases), [{ tabId: 6, clientId: "client-b" }]);
});

test("release is idempotent for the caller and keeps a later client's fresh snapshot", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "A tab", url: "https://a.test/", active: true, windowId: 10 },
      { id: 3, title: "B tab", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });

  await world.leases.ensureLoaded();
  world.leases.lease(1, "client-a", 60_000);

  const first = await world.call("client-a", "release", {});
  assert.equal(first.error, undefined, JSON.stringify(first.error));
  const second = await world.call("client-a", "release", {});
  assert.equal(second.error, undefined, JSON.stringify(second.error));
  assert.equal(second.result.data.leasesReleased, 0);

  // A different client's snapshot must remain readable after both releases.
  const bSnapshot = await world.call("client-b", "snapshot", { tabId: 3, frames: false });
  assert.ok(bSnapshot.result?.data?.generation);
  const again = await world.call("client-a", "release", {});
  assert.equal(again.error, undefined, JSON.stringify(again.error));
  assert.ok(world.store.get("client-b", 3)?.generation);
});

test("cleanup_duplicates with no leases closes no user tabs at all", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "Active", url: "https://work.test/", active: true, windowId: 10 },
      { id: 4, title: "Dup", url: "https://work.test/", active: false, windowId: 10 },
      { id: 5, title: "Blank", url: "about:blank", active: false, windowId: 10 },
    ],
  });

  const result = await world.call("client-a", "tabs_lease", { action: "cleanup_duplicates" });
  assert.equal(result.error, undefined, JSON.stringify(result.error));
  // Unleased never means owned: a caller with no lease cannot delete user tabs.
  assert.deepEqual(removedTabIds(world.mock), []);
  assert.deepEqual(result.result.data.closed, []);
  assert.deepEqual(
    world.mock.state.tabs.map((t) => t.id).sort((a, b) => a - b),
    [1, 4, 5],
  );

  const cleanTabs = await world.call("client-a", "tabs_lease", { action: "clean_tabs" });
  assert.equal(cleanTabs.error, undefined, JSON.stringify(cleanTabs.error));
  assert.deepEqual(removedTabIds(world.mock), []);
});

// ---------------------------------------------------------------------------
// Race: ownership changes during the await between detach and tabs.remove.
// ---------------------------------------------------------------------------
async function startCleanup(world, action) {
  const pending = world.call("client-a", "tabs_lease", { action });
  // Let the dispatcher reach the paused detach before mutating ownership.
  await new Promise((resolve) => setTimeout(resolve, 5));
  return pending;
}

test("cleanup_duplicates re-checks ownership after delayed detach: A to B reassignment keeps B's tab", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "dup-active", url: "https://dup.test/", active: true, windowId: 10 },
      { id: 2, title: "dup-a", url: "https://dup.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000);
  const gate = pauseDetach(world, 2);

  const pending = startCleanup(world, "cleanup_duplicates");
  await gate.entered;
  // Ownership changes while A's detach is still awaiting.
  world.leases.clearTab(2);
  world.leases.lease(2, "client-b", 60_000);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [], "no NEW tabs.remove may run after ownership changed");
  assert.deepEqual(result.result.data.closed, []);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), true);
  assert.deepEqual(leaseRows(world.leases), [{ tabId: 2, clientId: "client-b" }]);
});

test("cleanup_duplicates re-checks ownership after delayed detach: A to unleased keeps the user tab", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "dup-active", url: "https://dup.test/", active: true, windowId: 10 },
      { id: 2, title: "dup-a", url: "https://dup.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000);
  const gate = pauseDetach(world, 2);

  const pending = startCleanup(world, "cleanup_duplicates");
  await gate.entered;
  world.leases.clearTab(2);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), []);
  assert.deepEqual(result.result.data.closed, []);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), true);
  assert.deepEqual(leaseRows(world.leases), []);
});

test("cleanup re-checks ownership after delayed detach: A to B reassignment keeps B's tab and lease", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000, { mark: "ephemeral" });
  const gate = pauseDetach(world, 2);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  world.leases.clearTab(2);
  world.leases.lease(2, "client-b", 60_000);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), []);
  assert.deepEqual(result.result.data.closed, []);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), true);
  assert.deepEqual(leaseRows(world.leases), [{ tabId: 2, clientId: "client-b" }]);
});

test("cleanup re-checks ownership after delayed detach: A to unleased keeps the user tab", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000, { mark: "ephemeral" });
  const gate = pauseDetach(world, 2);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  world.leases.clearTab(2);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), []);
  assert.deepEqual(result.result.data.closed, []);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), true);
  assert.deepEqual(leaseRows(world.leases), []);
});

test("cleanup still closes an undisturbed A-owned ephemeral tab and reports it once", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000, { mark: "ephemeral" });

  const result = await world.call("client-a", "tabs_lease", { action: "cleanup" });
  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [2]);
  assert.deepEqual(result.result.data.closed, [2]);
  assert.deepEqual(result.result.data.released, []);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), false);
  assert.deepEqual(leaseRows(world.leases), []);
});

test("cleanup refuses an expired lease whose TTL lapses while detach awaits", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 5_000, { mark: "ephemeral" });
  const gate = pauseDetach(world, 2);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  // Advance past expiry while A's detach is still awaiting.
  world.clock.advance(6_000);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [], "expired lease must not authorise a NEW tabs.remove");
  assert.deepEqual(result.result.data.closed, []);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), true);
  // Unpurged expired entry is not ownership; it is not resurrected either.
  assert.equal(world.leases.list().some((l) => l.tabId === 2), false);
});

test("cleanup never dispatches for a lease that expires while an earlier detach awaits", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral-two", url: "https://b.test/", active: false, windowId: 10 },
      { id: 3, title: "ephemeral-three", url: "https://c.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(3, "client-a", 60_000, { mark: "ephemeral" });
  world.leases.lease(2, "client-a", 5_000, { mark: "ephemeral" });
  const gate = pauseDetach(world, 3);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  // Tab 2's TTL lapses while tab 3's detach is still awaiting.
  world.clock.advance(6_000);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(
    removedTabIds(world.mock),
    [3],
    "only the unexpired lease may be removed; the expired one gets no destructive dispatch",
  );
  assert.deepEqual(result.result.data.closed, [3]);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), true);
  assert.equal(world.leases.list().some((l) => l.tabId === 2), false);
});

test("cleanup reports closed when the lease expires during an already-authorised tabs.remove", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 5_000, { mark: "ephemeral" });
  const gate = pauseRemove(world, 2);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  // The remove was already authorised; the clock expires while it is running.
  world.clock.advance(6_000);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [2]);
  assert.deepEqual(result.result.data.closed, [2], "a completed removal must be reported as closed");
  assert.equal(result.result.data.kept.includes(2), false);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), false);
});

test("cleanup reports closed when onRemoved clears the lease during tabs.remove", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000, { mark: "ephemeral" });
  const gate = pauseRemove(world, 2);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  // Simulate chrome.tabs.onRemoved firing before the remove promise resolves.
  world.leases.clearTab(2);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [2]);
  assert.deepEqual(result.result.data.closed, [2]);
  assert.equal(result.result.data.kept.includes(2), false);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 2), false);
});

test("cleanup never deletes a replacement lease record after a successful removal", async () => {
  const world = makeWorld({
    tabs: [
      { id: 1, title: "keep", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "ephemeral", url: "https://b.test/", active: false, windowId: 10 },
    ],
  });
  await world.leases.ensureLoaded();
  world.leases.lease(2, "client-a", 60_000, { mark: "ephemeral" });
  const gate = pauseRemove(world, 2);

  const pending = startCleanup(world, "cleanup");
  await gate.entered;
  world.leases.clearTab(2);
  world.leases.lease(2, "client-b", 60_000);
  gate.release();
  const result = await pending;

  assert.equal(result.error, undefined, JSON.stringify(result.error));
  assert.deepEqual(removedTabIds(world.mock), [2]);
  assert.deepEqual(result.result.data.closed, [2]);
  assert.deepEqual(
    leaseRows(world.leases),
    [{ tabId: 2, clientId: "client-b" }],
    "a fresh record acquired during removal must survive",
  );
});

test("current protected tab paths keep denying foreign access", async () => {
  const world = makeWorld({
    tabs: [{ id: 1, title: "A tab", url: "https://a.test/", active: true, windowId: 10 }],
  });

  await world.leases.ensureLoaded();
  world.leases.lease(1, "client-a", 60_000);

  const foreignRead = await world.call("client-b", "snapshot", { tabId: 1, frames: false });
  assert.match(String(foreignRead.error?.message), /E_TAB_LEASED/);

  const foreignClose = await world.call("client-b", "tabs_close", { tabId: 1 });
  assert.match(String(foreignClose.error?.message), /E_TAB_LEASED/);
  assert.equal(world.mock.state.tabs.some((t) => t.id === 1), true);
  assert.deepEqual(removedTabIds(world.mock), []);

  const foreignUnlease = await world.call("client-b", "tabs_lease", { tabId: 1, action: "unlease" });
  assert.match(String(foreignUnlease.error?.message), /E_TAB_LEASED/);
  assert.deepEqual(leaseRows(world.leases), [{ tabId: 1, clientId: "client-a" }]);

  const ownerRead = await world.call("client-a", "snapshot", { tabId: 1, frames: false });
  assert.ok(ownerRead.result?.data?.generation);

  const ownerUnlease = await world.call("client-a", "tabs_lease", { tabId: 1, action: "unlease" });
  assert.equal(ownerUnlease.result.data.released, true);
});
