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

function makeWorld() {
  const mock = createChromeMock({
    tabs: [
      { id: 7, title: "F7", url: "https://f7.test/", active: false, windowId: 10, index: 1 },
      { id: 8, title: "F8", url: "https://f8.test/", active: false, windowId: 10, index: 2 },
    ],
  });
  const cdp = new CdpManager({ callTimeoutMs: 150 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const leases = new TabLeases({ now: () => Date.now() });
  registerTools(rpc, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br15-wave2-token-scope" }),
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
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return response;
  }
  return { mock, leases, call };
}

async function borrowFixture(world) {
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  await world.leases._q;
  const minted = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen: leased.result.data.leaseGen,
  });
  const borrowed = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: minted.result.data.grant.grantId,
  });
  return borrowed.result.data.borrow.token;
}

test("borrow_state exposes the borrow token to the borrower and withholds it from every other client", async () => {
  const world = makeWorld();
  const token = await borrowFixture(world);

  const asBorrower = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(asBorrower.error, undefined);
  assert.equal(asBorrower.result.data.own, true);
  assert.equal(Object.hasOwn(asBorrower.result.data.borrow, "token"), true);
  assert.equal(asBorrower.result.data.borrow.token, token);

  const asOther = await world.call("attacker-c", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(asOther.error, undefined);
  assert.equal(asOther.result.data.own, false);
  assert.equal(Object.hasOwn(asOther.result.data.borrow, "token"), false);
  assert.equal("token" in asOther.result.data.borrow, false);
  assert.equal(JSON.stringify(asOther.result.data).includes(token), false);

  assert.equal(asOther.result.data.borrow.clientId, "borrower-b");
  assert.equal(asOther.result.data.active, true);
  assert.equal(asOther.result.data.borrowed, true);
});

test("a client that is not the borrower still cannot return the tab even when it names the real token", async () => {
  const world = makeWorld();
  const token = await borrowFixture(world);

  const stolen = await world.call("attacker-c", "tabs_lease", { action: "borrow_return", tabId: 7, token });
  assert.notEqual(stolen.error, undefined);
  assert.equal(stolen.result, undefined);
  assert.equal(stolen.error.data.details.reason, "wrong_borrower");

  const stillMine = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(stillMine.result.data.active, true);
  assert.equal(stillMine.result.data.borrow.clientId, "borrower-b");

  const ownReturn = await world.call("borrower-b", "tabs_lease", { action: "borrow_return", tabId: 7, token });
  assert.equal(ownReturn.error, undefined);
  assert.equal(ownReturn.result.data.returned, true);
});

test("borrow_state on a tab with no borrow keeps borrow:null and reports own:false", async () => {
  const world = makeWorld();
  const none = await world.call("anyone", "tabs_lease", { action: "borrow_state", tabId: 8 });
  assert.equal(none.error, undefined);
  assert.equal(none.result.data.borrow, null);
  assert.equal(none.result.data.active, false);
  assert.equal(none.result.data.own, false);
});
