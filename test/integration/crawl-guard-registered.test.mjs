// test/integration/crawl-guard-registered.test.mjs - NX05B registered guard route.
//
// Drives the REAL production composition (RpcServer -> registerDispatcher ->
// registerTools -> network handler -> crawl-guard + fetch-arbiter + TabLeases)
// against the chrome mock. Naming: "crawl-guard-registered" distinguishes this
// extension-side integration fixture from the MCP owner's `crawl-mcp.test.mjs`.
//
// Focus: cleanup linearization and absence-only teardown.
//  - present tab NEVER ends a guard and never yields `closed`
//  - confirmed absence writes the journal, drops the guard and then `guard_end`
//    returns `closed` exactly once, idempotently
//  - `cleanup_resolve` keeps quarantine while the tab is present
//  - a guarded/closing tab cannot be re-leased or detached by another client

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

function makeWorld({ tabs = [{ id: 11, title: "Guard", url: "https://a.test/", active: false, windowId: 3 }] } = {}) {
  const mock = createChromeMock({ tabs });
  const cdp = new CdpManager({ callTimeoutMs: 150 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const leases = new TabLeases();
  registerTools(rpc, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "crawl-guard-registered" }),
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
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return response;
  };
  return { mock, cdp, store, leases, call };
}

async function openGuard(world, tabId = 11, clientId = "c1") {
  const leased = await world.call("tabs_lease", { action: "lease", tabId, mark: "ephemeral", ttlMs: 120000 }, clientId);
  assert.equal(leased.error, undefined, JSON.stringify(leased.error));
  const leaseGen = leased.result.data.leaseGen;
  const begun = await world.call("network", { action: "guard_begin", tabId, leaseGen, runId: "r1", origins: ["https://a.test"] }, clientId);
  assert.equal(begun.error, undefined, JSON.stringify(begun.error));
  return { leaseGen, guardId: begun.result.data.guardId, tabId };
}

test("a present tab can never end a guard or report closed", async () => {
  const world = makeWorld();
  const guard = await openGuard(world);

  const ended = await world.call("network", {
    action: "guard_end", tabId: guard.tabId, guardId: guard.guardId,
    leaseGen: guard.leaseGen, closeId: "deadbeef",
  });
  assert.equal(ended.result.data.ok, false);
  assert.equal(ended.result.data.status, "changed");
  assert.equal(ended.result.data.reason, "tab_present");

  // The guard record survives: status is still active afterwards.
  const status = await world.call("network", { action: "guard_status", tabId: guard.tabId, guardId: guard.guardId });
  assert.equal(status.result.data.ok, true);
  assert.equal(status.result.data.status, "active");
});

test("confirmed absence writes the journal, drops the guard, then guard_end is idempotent", async () => {
  const world = makeWorld();
  const guard = await openGuard(world);

  // Removal first, under the durable reservation; the guard stays installed.
  const closed = await world.call("tabs_close", { tabId: guard.tabId, expectedGen: guard.leaseGen });
  assert.equal(closed.error, undefined, JSON.stringify(closed.error));
  assert.equal(closed.result.data.status, "closed");
  const closeId = closed.result.data.closeId;
  assert.equal(typeof closeId, "string");

  // Local state is dropped before guard_end. A gone tab cannot be status-queried
  // at all (guard_status is a live-tab action), so the record must already be
  // absent locally rather than merely reported inactive.
  const afterClose = await world.call("network", { action: "guard_status", tabId: guard.tabId, guardId: guard.guardId });
  assert.equal(afterClose.error?.data?.code, "E_TAB_CLOSED");
  assert.equal(afterClose.result, undefined);

  const ended = await world.call("network", {
    action: "guard_end", tabId: guard.tabId, guardId: guard.guardId,
    leaseGen: guard.leaseGen, closeId,
  });
  assert.equal(ended.result.data.ok, true);
  assert.equal(ended.result.data.status, "closed");

  // Idempotent for the identical tuple.
  const again = await world.call("network", {
    action: "guard_end", tabId: guard.tabId, guardId: guard.guardId,
    leaseGen: guard.leaseGen, closeId,
  });
  assert.equal(again.result.data.ok, true);
  assert.equal(again.result.data.status, "closed");
});

test("a wrong closeId or leaseGen releases nothing", async () => {
  const world = makeWorld();
  const guard = await openGuard(world);
  await world.call("tabs_close", { tabId: guard.tabId, expectedGen: guard.leaseGen });

  const wrongClose = await world.call("network", {
    action: "guard_end", tabId: guard.tabId, guardId: guard.guardId,
    leaseGen: guard.leaseGen, closeId: "not-the-close-id",
  });
  assert.equal(wrongClose.result.data.ok, false);
  assert.equal(wrongClose.result.data.reason, "journal_missing");

  const wrongGen = await world.call("network", {
    action: "guard_end", tabId: guard.tabId, guardId: guard.guardId,
    leaseGen: "stale-gen", closeId: "anything",
  });
  assert.equal(wrongGen.result.data.ok, false);
});

test("cleanup_resolve keeps quarantine while the tab is present", async () => {
  const world = makeWorld();
  const guard = await openGuard(world);

  // Simulate an uncertain removal: reservation persisted, removal not observed.
  const reservation = await world.leases.reserveDurable(guard.tabId, guard.leaseGen, "cleanup");
  assert.equal(typeof reservation.token, "string");

  const resolved = await world.call("tabs_lease", { action: "cleanup_resolve", tabId: guard.tabId, expectedGen: guard.leaseGen });
  assert.equal(resolved.error, undefined, JSON.stringify(resolved.error));
  assert.equal(resolved.result.data.status, "quarantined");
  assert.equal(resolved.result.data.resolved, false);

  // Still non-leaseable by anyone, including the owner.
  const releasе = await world.call("tabs_lease", { action: "lease", tabId: guard.tabId, mark: "ephemeral" });
  assert.equal(releasе.error?.data?.code, "E_TAB_LEASED");

  // The guard is untouched by a present-tab resolve.
  const status = await world.call("network", { action: "guard_status", tabId: guard.tabId, guardId: guard.guardId });
  assert.equal(status.result.data.status, "active");
});

test("cleanup_resolve closes only on observed absence and never re-issues removal", async () => {
  const world = makeWorld();
  const guard = await openGuard(world);
  await world.leases.reserveDurable(guard.tabId, guard.leaseGen, "cleanup");

  // The tab really disappears (user closed it): remove from the browser's own
  // tab list, then fire the event the extension listens to.
  await world.mock.chrome.tabs.remove(guard.tabId);
  world.mock.emitTabRemoved(guard.tabId);

  const removalsBefore = world.mock.callsOf("tabs.remove").length;
  const resolved = await world.call("tabs_lease", { action: "cleanup_resolve", tabId: guard.tabId, expectedGen: guard.leaseGen });
  assert.equal(resolved.result.data.status, "closed");
  assert.equal(resolved.result.data.resolved, true);
  assert.equal(typeof resolved.result.data.closeId, "string");
  assert.equal(world.mock.callsOf("tabs.remove").length, removalsBefore, "resolve must never re-issue removal");
});

test("a guarded tab cannot be re-leased by another owner or detached by the default close path", async () => {
  const world = makeWorld();
  const guard = await openGuard(world);

  const foreign = await world.call("tabs_lease", { action: "lease", tabId: guard.tabId, mark: "ephemeral" }, "c2");
  assert.equal(foreign.error?.data?.code, "E_TAB_LEASED");

  const detachBefore = world.mock.callsOf("debugger.detach").length;
  const closed = await world.call("tabs_close", { tabId: guard.tabId });
  assert.equal(closed.error?.data?.code, "E_TAB_LEASED");
  assert.equal(closed.error?.data?.details?.reason, "guard_active");
  assert.equal(world.mock.callsOf("debugger.detach").length, detachBefore, "default close must not detach a guarded tab");
});
