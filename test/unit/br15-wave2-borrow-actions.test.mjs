import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases, LEASE_STORAGE_KEY } from "../../lib/leases.js";
import { POLICY_KEY } from "../../lib/policy.js";
import { toWireError } from "../../lib/errors.js";

function clock(start = 10_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

function assertNoGenKeys(node, path = "root") {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => assertNoGenKeys(item, `${path}[${idx}]`));
    return;
  }
  for (const forbidden of ["gen", "leaseGen", "ownerGen"]) {
    assert.equal(Object.hasOwn(node, forbidden), false, `${path} must not contain ${forbidden}`);
    assert.equal(forbidden in node, false, `${path} must not inherit ${forbidden}`);
  }
  for (const [k, v] of Object.entries(node)) {
    assertNoGenKeys(v, `${path}.${k}`);
  }
}

const mocks = [];

function makeWorld({
  tabs = [
    { id: 7, title: "Fixture 7", url: "https://fixture-7.test/", active: false, windowId: 10, index: 1 },
    { id: 8, title: "Fixture 8", url: "https://fixture-8.test/", active: false, windowId: 10, index: 2 },
  ],
  sessionStorage = {},
  storage = {},
  startTime = 10_000,
} = {}) {
  const mock = createChromeMock({ tabs, sessionStorage, storage });
  mocks.push(mock);
  const cdp = new CdpManager({ callTimeoutMs: 150 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const clockRef = clock(startTime);
  const leases = new TabLeases({ now: clockRef.now });
  const ctx = registerTools(rpc, cdp, {
    store,
    leases,
    getConfig: () => ({ allowRawCdp: true }),
  });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br15-wave2-fixture" }),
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

test("tabs_lease borrow_mint -> borrow -> borrow_state -> borrow_return lifecycle works without gen or chrome.tabs.move", async () => {
  const world = makeWorld();
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  assert.equal(leased.error, undefined);
  const ownerGen = leased.result.data.leaseGen;
  assert.equal(typeof ownerGen, "string");
  await world.leases._q;
  const writesAfterLease = world.mock.callsOf("storage.session.set").length;

  const minted = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  assert.equal(minted.error, undefined);
  assert.equal(minted.result.data.ok, true);
  assert.equal(minted.result.data.tabId, 7);
  assert.equal(minted.result.data.movePerformed, false);
  assert.equal(typeof minted.result.data.grant.grantId, "string");
  assert.ok(minted.result.data.grant.grantId.length > 0);
  assert.equal(minted.result.data.grant.requesterClientId, "borrower-b");
  assert.equal(minted.result.data.grant.ownerClientId, "owner-a");
  assertNoGenKeys(minted.result);
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterLease);

  const preState = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(preState.error, undefined);
  assert.equal(preState.result.data.tabId, 7);
  assert.equal(preState.result.data.active, false);
  assert.equal(preState.result.data.borrowed, false);
  assert.equal(preState.result.data.borrow, null);
  assert.equal(preState.result.data.movePerformed, false);
  assertNoGenKeys(preState.result);
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterLease);

  const original = { windowId: 10, index: 1, prevTabId: 6, nextTabId: 8 };
  const borrowed = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: minted.result.data.grant.grantId,
    original,
  });
  assert.equal(borrowed.error, undefined);
  assert.equal(borrowed.result.data.ok, true);
  assert.equal(borrowed.result.data.tabId, 7);
  assert.equal(borrowed.result.data.movePerformed, false);
  assert.equal(borrowed.result.data.borrow.clientId, "borrower-b");
  assert.equal(borrowed.result.data.borrow.grantId, minted.result.data.grant.grantId);
  assert.equal(typeof borrowed.result.data.borrow.token, "string");
  assert.deepEqual(borrowed.result.data.borrow.original, original);
  assertNoGenKeys(borrowed.result);
  await world.leases._q;
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterLease + 1);
  assert.equal(world.leases.record(7).gen, ownerGen);

  const activeState = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(activeState.error, undefined);
  assert.equal(activeState.result.data.tabId, 7);
  assert.equal(activeState.result.data.active, true);
  assert.equal(activeState.result.data.borrowed, true);
  assert.equal(activeState.result.data.movePerformed, false);
  assert.equal(activeState.result.data.borrow.token, borrowed.result.data.borrow.token);
  assert.equal(activeState.result.data.borrow.clientId, "borrower-b");
  assertNoGenKeys(activeState.result);
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterLease + 1);

  const returned = await world.call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(returned.error, undefined);
  assert.equal(returned.result.data.tabId, 7);
  assert.equal(returned.result.data.returned, true);
  assert.equal(returned.result.data.movedByUser, false);
  assert.equal(returned.result.data.restoreAllowed, true);
  assert.equal(returned.result.data.movePerformed, false);
  assert.deepEqual(returned.result.data.original, original);
  assertNoGenKeys(returned.result);
  await world.leases._q;
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterLease + 2);
  assert.equal(world.leases.record(7).gen, ownerGen);

  const postState = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(postState.error, undefined);
  assert.equal(postState.result.data.active, false);
  assert.equal(postState.result.data.borrowed, false);
  assert.equal(postState.result.data.borrow, null);
  assert.equal(postState.result.data.movePerformed, false);
  assertNoGenKeys(postState.result);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease borrow refuses missing, replayed, wrong-requester, and ownerGen-mismatch grants with E_CONFIRM_REQUIRED and zero writes", async () => {
  const world = makeWorld();
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;
  await world.leases._q;
  const writesBefore = world.mock.callsOf("storage.session.set").length;

  const missingGrant = await world.call("borrower-b", "tabs_lease", { action: "borrow", tabId: 7 });
  assert.equal(missingGrant.error?.data?.code, "E_CONFIRM_REQUIRED");
  assert.equal(missingGrant.error.data.details?.reason, "borrow_confirmation_required");
  assertNoGenKeys(missingGrant.error);

  const wrongReqMint = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  assertNoGenKeys(wrongReqMint.result);
  const wrongReq = await world.call("intruder-c", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: wrongReqMint.result.data.grant.grantId,
  });
  assert.equal(wrongReq.error?.data?.code, "E_CONFIRM_REQUIRED");
  assert.equal(wrongReq.error.data.details?.reason, "wrong_requester");
  assertNoGenKeys(wrongReq.error);

  const staleMint = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen: "stale-gen",
  });
  assertNoGenKeys(staleMint.result);
  const staleBorrow = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: staleMint.result.data.grant.grantId,
  });
  assert.equal(staleBorrow.error?.data?.code, "E_CONFIRM_REQUIRED");
  assert.equal(staleBorrow.error.data.details?.reason, "owner_gen_mismatch");
  assertNoGenKeys(staleBorrow.error);
  assert.equal(world.mock.callsOf("storage.session.set").length, writesBefore);

  const validMint = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  const grantId = validMint.result.data.grant.grantId;
  const accepted = await world.call("borrower-b", "tabs_lease", { action: "borrow", tabId: 7, grantId });
  assert.equal(accepted.error, undefined);
  assert.equal(accepted.result.data.movePerformed, false);
  const ret = await world.call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: accepted.result.data.borrow.token,
  });
  assert.equal(ret.error, undefined);
  assert.equal(ret.result.data.returned, true);
  assertNoGenKeys(ret.result);
  await world.leases._q;
  const writesAfterReturn = world.mock.callsOf("storage.session.set").length;

  const replayed = await world.call("borrower-b", "tabs_lease", { action: "borrow", tabId: 7, grantId });
  assert.equal(replayed.error?.data?.code, "E_CONFIRM_REQUIRED");
  assert.equal(replayed.error.data.details?.reason, "grant_replayed");
  assertNoGenKeys(replayed.error);
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterReturn);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease borrow refuses already-borrowed and unleased tabs with E_TAB_LEASED and zero writes", async () => {
  const world = makeWorld();
  const unleasedMint = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 8,
    requesterClientId: "borrower-b",
    ownerGen: null,
  });
  assert.equal(unleasedMint.error, undefined);
  assertNoGenKeys(unleasedMint.result);
  const unleasedBorrow = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 8,
    grantId: unleasedMint.result.data.grant.grantId,
  });
  assert.equal(unleasedBorrow.error?.data?.code, "E_TAB_LEASED");
  assert.equal(unleasedBorrow.error.data.details?.reason, "not_leased");
  assertNoGenKeys(unleasedBorrow.error);
  assert.equal(world.mock.callsOf("storage.session.set").length, 0);

  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;
  const mintB = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  const mintC = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-c",
    ownerGen,
  });
  const borrowB = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: mintB.result.data.grant.grantId,
  });
  assert.equal(borrowB.error, undefined);
  assert.equal(borrowB.result.data.movePerformed, false);
  await world.leases._q;
  const writesBeforeDup = world.mock.callsOf("storage.session.set").length;

  const grantCId = mintC.result.data.grant.grantId;
  const dupBorrow = await world.call("borrower-c", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: grantCId,
  });
  assert.equal(dupBorrow.error?.data?.code, "E_TAB_LEASED");
  assert.equal(dupBorrow.error.data.details?.reason, "already_borrowed");
  assert.equal(dupBorrow.error.data.details?.owner, "owner-a");
  assertNoGenKeys(dupBorrow.error);
  assert.equal(world.mock.callsOf("storage.session.set").length, writesBeforeDup);
  assert.equal(world.leases.grants.get(grantCId).usedAt, null);

  const state = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(state.result.data.active, true);
  assert.equal(state.result.data.borrow.clientId, "borrower-b");
  assertNoGenKeys(state.result);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease borrow_return refuses non-borrowed, wrong-borrower, and wrong-token callers with E_TAB_LEASED and zero writes", async () => {
  const world = makeWorld();
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;
  await world.leases._q;
  const writesBefore = world.mock.callsOf("storage.session.set").length;

  const notBorrowed = await world.call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: "any-token",
  });
  assert.equal(notBorrowed.error?.data?.code, "E_TAB_LEASED");
  assert.equal(notBorrowed.error.data.details?.reason, "not_borrowed");
  assert.equal(world.mock.callsOf("storage.session.set").length, writesBefore);

  const minted = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  const borrowed = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: minted.result.data.grant.grantId,
  });
  await world.leases._q;
  const writesAfterBorrow = world.mock.callsOf("storage.session.set").length;

  const wrongCaller = await world.call("intruder-c", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(wrongCaller.error?.data?.code, "E_TAB_LEASED");
  assert.equal(wrongCaller.error.data.details?.reason, "wrong_borrower");
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterBorrow);

  const wrongToken = await world.call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: "wrong-token",
  });
  assert.equal(wrongToken.error?.data?.code, "E_TAB_LEASED");
  assert.equal(wrongToken.error.data.details?.reason, "borrow_token_mismatch");
  assert.equal(world.mock.callsOf("storage.session.set").length, writesAfterBorrow);

  const stillActive = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(stillActive.result.data.active, true);
  assert.equal(stillActive.result.data.movePerformed, false);
  assertNoGenKeys(stillActive.result);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease borrow and borrow_state hydrate durable storage on a cold instance before reading", async () => {
  const world = makeWorld({
    sessionStorage: {
      [LEASE_STORAGE_KEY]: {
        v: 2,
        leases: {
          "7": {
            tabId: 7,
            clientId: "owner-a",
            createdAt: 5_000,
            renewedAt: 5_000,
            expiresAt: 80_000,
            ttlMs: 75_000,
            mark: null,
            gen: "durable-gen-7",
            closing: null,
          },
        },
      },
    },
  });
  assert.equal(world.leases._loadedOnce, false);

  const staleMint = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen: null,
  });
  assertNoGenKeys(staleMint.result);

  const staleBorrow = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: staleMint.result.data.grant.grantId,
  });
  assert.equal(staleBorrow.error?.data?.code, "E_CONFIRM_REQUIRED");
  assert.equal(staleBorrow.error.data.details?.reason, "owner_gen_mismatch");
  assert.equal(staleBorrow.error.data.details?.owner, "owner-a");
  assert.equal(world.leases._loadedOnce, true);
  assert.equal(world.mock.callsOf("storage.session.set").length, 0);

  const validMint = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen: "durable-gen-7",
  });
  const okBorrow = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: validMint.result.data.grant.grantId,
  });
  assert.equal(okBorrow.error, undefined);
  assert.equal(okBorrow.result.data.movePerformed, false);
  assertNoGenKeys(okBorrow.result);
  assert.equal(world.leases.record(7).gen, "durable-gen-7");
  await world.leases._q;

  const coldStateWorld = makeWorld({
    sessionStorage: world.mock.state.session,
    startTime: 11_000,
  });
  assert.equal(coldStateWorld.leases._loadedOnce, false);
  const coldState = await coldStateWorld.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(coldState.error, undefined);
  assert.equal(coldStateWorld.leases._loadedOnce, true);
  assert.equal(coldState.result.data.active, false);
  assert.equal(coldState.result.data.borrowed, false);
  assert.equal(coldState.result.data.movePerformed, false);
  assert.equal(coldState.result.data.borrow.forfeited.reason, "restart_unverified");
  assertNoGenKeys(coldState.result);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
  assert.equal(coldStateWorld.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease borrow actions are case-insensitive", async () => {
  const world = makeWorld();
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;

  const minted = await world.call("host-ui", "tabs_lease", {
    action: "BORROW_MINT",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  assert.equal(minted.error, undefined);
  assert.equal(minted.result.data.movePerformed, false);
  assertNoGenKeys(minted.result);

  const borrowed = await world.call("borrower-b", "tabs_lease", {
    action: "BORROW",
    tabId: 7,
    grantId: minted.result.data.grant.grantId,
  });
  assert.equal(borrowed.error, undefined);
  assert.equal(borrowed.result.data.movePerformed, false);
  assertNoGenKeys(borrowed.result);

  const state = await world.call("borrower-b", "tabs_lease", { action: "BoRrOw_StAtE", tabId: 7 });
  assert.equal(state.error, undefined);
  assert.equal(state.result.data.active, true);
  assert.equal(state.result.data.movePerformed, false);
  assertNoGenKeys(state.result);

  const returned = await world.call("borrower-b", "tabs_lease", {
    action: "BORROW_RETURN",
    tabId: 7,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(returned.error, undefined);
  assert.equal(returned.result.data.returned, true);
  assert.equal(returned.result.data.movePerformed, false);
  assertNoGenKeys(returned.result);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease borrow_return reports returned:false and movedByUser:true without gen when move signal observed", async () => {
  const world = makeWorld();
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;
  const minted = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  const borrowed = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: minted.result.data.grant.grantId,
    original: { windowId: 10, index: 1, prevTabId: 6, nextTabId: 8 },
  });
  assert.equal(borrowed.error, undefined);

  world.leases.markBorrowMoved(7, "onMoved");
  const movedState = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: 7 });
  assert.equal(movedState.error, undefined);
  assert.equal(movedState.result.data.active, false);
  assert.equal(movedState.result.data.borrowed, false);
  assert.equal(movedState.result.data.movePerformed, false);
  assert.equal(movedState.result.data.borrow.movedObserved, true);
  assertNoGenKeys(movedState.result);

  const ret = await world.call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(ret.error, undefined);
  assert.equal(ret.result.data.returned, false);
  assert.equal(ret.result.data.movedByUser, true);
  assert.equal(ret.result.data.restoreAllowed, false);
  assert.equal(ret.result.data.movePerformed, false);
  assertNoGenKeys(ret.result);
  assert.equal(world.leases.record(7).gen, ownerGen);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("tabs_lease preserves unknown-action errors, validates tabId, and respects policy confirm gate", async () => {
  const world = makeWorld({
    storage: {
      [POLICY_KEY]: {
        allowedOrigins: [],
        denied: [],
        requireConfirm: ["tabs_lease:borrow"],
      },
    },
  });
  const leased = await world.call("owner-a", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;
  await world.leases._q;
  const writesBefore = world.mock.callsOf("storage.session.set").length;

  const unknown = await world.call("owner-a", "tabs_lease", { action: "borrow_bogus", tabId: 7 });
  assert.equal(unknown.error?.data?.code, "E_BAD_ARGS");
  assert.match(unknown.error.message, /action:\s*borrow_bogus/);

  const blankTabId = await world.call("borrower-b", "tabs_lease", { action: "borrow_state", tabId: "" });
  assert.equal(blankTabId.error?.data?.code, "E_BAD_ARGS");

  const missingTabId = await world.call("borrower-b", "tabs_lease", { action: "borrow_state" });
  assert.equal(missingTabId.error?.data?.code, "E_BAD_ARGS");

  const minted = await world.call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  const grantId = minted.result.data.grant.grantId;

  const policyDenied = await world.call("borrower-b", "tabs_lease", { action: "borrow", tabId: 7, grantId });
  assert.equal(policyDenied.error?.data?.code, "E_CONFIRM_REQUIRED");
  assert.equal(policyDenied.error.data.details?.reason, "confirm_required");
  assert.equal(world.mock.callsOf("storage.session.set").length, writesBefore);
  assert.equal(world.leases.grants.get(grantId).usedAt, null);

  const policyAllowed = await world.call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId,
    confirm: true,
  });
  assert.equal(policyAllowed.error, undefined);
  assert.equal(policyAllowed.result.data.movePerformed, false);
  assertNoGenKeys(policyAllowed.result);
  assert.equal(world.mock.callsOf("tabs.move").length, 0);
});

test("across all wave 2 borrow action tests, chrome.tabs.move is never called", () => {
  assert.ok(mocks.length >= 8);
  const totalMoves = mocks.reduce((sum, mock) => sum + mock.callsOf("tabs.move").length, 0);
  assert.equal(totalMoves, 0);
});
