import test from "node:test";
import assert from "node:assert/strict";
import { TabLeases, LEASE_STORAGE_KEY } from "../../lib/leases.js";

function clock(start = 10_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

function spyArea(initial = {}) {
  const data = JSON.parse(JSON.stringify(initial));
  const area = {
    getCalls: 0,
    setCalls: 0,
    writeGate: null,
    readFailure: null,
    get: async (key) => {
      area.getCalls += 1;
      if (area.readFailure) throw area.readFailure;
      if (area.writeGate) await area.writeGate;
      if (key === null || key === undefined) return JSON.parse(JSON.stringify(data));
      const keys = Array.isArray(key) ? key : [key];
      const out = {};
      for (const k of keys) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k]));
      return out;
    },
    set: async (obj) => {
      area.setCalls += 1;
      const copy = JSON.parse(JSON.stringify(obj));
      for (const k of Object.keys(copy)) data[k] = copy[k];
    },
    peek: () => JSON.parse(JSON.stringify(data)),
  };
  return area;
}

function watchPersist(leases) {
  let calls = 0;
  const orig = leases._persist.bind(leases);
  leases._persist = (...args) => {
    calls += 1;
    return orig(...args);
  };
  return () => calls;
}

test("mintBorrowGrant returns bounded 60s single-use grant without writing storage", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const owned = leases.lease(7, "owner-a", 60_000);
  await leases._q;
  const writesBefore = area.setCalls;

  const minted = leases.mintBorrowGrant({
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerGen: owned.gen,
  });

  assert.equal(minted.ok, true);
  assert.equal(typeof minted.grant.grantId, "string");
  assert.ok(minted.grant.grantId.length > 0);
  assert.equal(minted.grant.tabId, 7);
  assert.equal(minted.grant.requesterClientId, "borrower-b");
  assert.equal(minted.grant.ownerClientId, "owner-a");
  assert.equal(minted.grant.ownerGen, owned.gen);
  assert.equal(minted.grant.expiresAt, 70_000);
  assert.equal(minted.grant.usedAt, null);
  assert.equal(area.setCalls, writesBefore);

  for (let i = 0; i < 80; i += 1) {
    leases.mintBorrowGrant({ tabId: 7, requesterClientId: `req-${i}`, ownerGen: owned.gen });
  }
  assert.equal(leases.grants.size, 64);
});

test("borrow refuses missing, not-found, expired, replayed, wrong-tab, wrong-requester, and ownerGen-mismatch grants with zero writes", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const owned = leases.lease(7, "owner-a", 120_000);
  const otherTab = leases.lease(8, "owner-a", 120_000);
  await leases._q;
  const persistCount = watchPersist(leases);
  const baseSets = area.setCalls;

  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-b" }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "borrow_confirmation_required" && e.details?.grantRequired === true && e.details?.owner === "owner-a",
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, baseSets);

  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-b", grantId: "unknown-grant" }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "grant_not_found" && e.details?.grantRequired === true,
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, baseSets);

  const shortGrant = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  c.advance(60_000);
  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-b", grantId: shortGrant.grant.grantId }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "grant_expired",
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, baseSets);

  const wrongTabGrant = leases.mintBorrowGrant({ tabId: 8, requesterClientId: "borrower-b", ownerGen: otherTab.gen });
  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-b", grantId: wrongTabGrant.grant.grantId }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "grant_tab_mismatch",
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, baseSets);

  const wrongReqGrant = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  await assert.rejects(
    () => leases.borrow(7, { clientId: "intruder-c", grantId: wrongReqGrant.grant.grantId }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "wrong_requester",
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, baseSets);

  const wrongGenGrant = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: "stale-gen" });
  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-b", grantId: wrongGenGrant.grant.grantId }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "owner_gen_mismatch",
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, baseSets);

  const validGrant = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  const accepted = await leases.borrow(7, { clientId: "borrower-b", grantId: validGrant.grant.grantId });
  assert.equal(accepted.ok, true);
  await leases._q;
  const setsAfterBorrow = area.setCalls;
  const persistsAfterBorrow = persistCount();
  assert.equal(setsAfterBorrow, baseSets + 1);

  const ret = await leases.returnBorrow(7, { clientId: "borrower-b", token: accepted.borrow.token });
  assert.equal(ret.returned, true);
  await leases._q;
  const setsAfterReturn = area.setCalls;
  const persistsAfterReturn = persistCount();
  assert.equal(setsAfterReturn, setsAfterBorrow + 1);

  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-b", grantId: validGrant.grant.grantId }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "grant_replayed",
  );
  assert.equal(persistCount(), persistsAfterReturn);
  assert.equal(area.setCalls, setsAfterReturn);
  assert.equal(leases.borrowState(7), null);
});

test("borrow refuses not_leased, closing, guard_active, and already_borrowed with zero writes and preserves precondition order", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const guardedTabs = new Set();
  const leases = new TabLeases({
    now: c.now,
    area,
    guard: { isActive: (id) => guardedTabs.has(Number(id)) },
  });
  await leases.ensureLoaded();
  const persistCount = watchPersist(leases);

  const gUnleased = leases.mintBorrowGrant({ tabId: 99, requesterClientId: "borrower-b", ownerGen: null });
  await assert.rejects(
    () => leases.borrow(99, { clientId: "borrower-b", grantId: gUnleased.grant.grantId }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "not_leased",
  );
  assert.equal(persistCount(), 0);
  assert.equal(area.setCalls, 0);

  const l7 = leases.lease(7, "owner-a", 60_000);
  const l8 = leases.lease(8, "owner-a", 60_000);
  const l9 = leases.lease(9, "owner-a", 60_000);
  leases.reserve(8, l8.gen, "close", "owner-a");
  guardedTabs.add(9);
  await leases._q;
  const baseSets = area.setCalls;
  const basePersists = persistCount();

  await assert.rejects(
    () => leases.borrow(8, { clientId: "borrower-b" }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "cleanup_in_progress",
  );
  assert.equal(persistCount(), basePersists);
  assert.equal(area.setCalls, baseSets);

  await assert.rejects(
    () => leases.borrow(9, { clientId: "borrower-b" }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "guard_active",
  );
  assert.equal(persistCount(), basePersists);
  assert.equal(area.setCalls, baseSets);

  const g7b = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: l7.gen });
  const g7c = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-c", ownerGen: l7.gen });
  await leases.borrow(7, { clientId: "borrower-b", grantId: g7b.grant.grantId });
  await leases._q;
  const setsBeforeDup = area.setCalls;
  const persistsBeforeDup = persistCount();

  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-c", grantId: "bogus" }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "grant_not_found",
  );
  await assert.rejects(
    () => leases.borrow(7, { clientId: "borrower-c", grantId: g7c.grant.grantId }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "already_borrowed",
  );
  assert.equal(persistCount(), persistsBeforeDup);
  assert.equal(area.setCalls, setsBeforeDup);
  assert.equal(leases.grants.get(g7c.grant.grantId).usedAt, null);
});

test("cold borrow hydrates before reading the durable record, blocks GAP-BR14-01 adoption, allows valid cold borrow, and fails closed on read error", async () => {
  const c = clock(10_000);
  const seed = {
    [LEASE_STORAGE_KEY]: {
      v: 2,
      leases: {
        "7": {
          tabId: 7,
          clientId: "owner-a",
          createdAt: 5_000,
          renewedAt: 5_000,
          expiresAt: 70_000,
          ttlMs: 60_000,
          mark: null,
          gen: "gen-durable-7",
          closing: null,
        },
      },
    },
  };
  const area = spyArea(seed);

  const cold = new TabLeases({ now: c.now, area });
  assert.equal(cold._loadedOnce, false);
  const staleGrant = cold.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: null });

  await assert.rejects(
    () => cold.borrow(7, { clientId: "borrower-b", grantId: staleGrant.grant.grantId }),
    (e) => e.code === "E_CONFIRM_REQUIRED" && e.details?.reason === "owner_gen_mismatch" && e.details?.owner === "owner-a",
  );
  assert.equal(cold._loadedOnce, true);
  assert.equal(area.getCalls, 1);
  assert.equal(area.setCalls, 0);
  assert.equal(cold.record(7)?.clientId, "owner-a");
  assert.equal(cold.record(7)?.gen, "gen-durable-7");
  assert.equal(cold.borrowState(7), null);

  const validArea = spyArea(seed);
  const coldValid = new TabLeases({ now: c.now, area: validArea });
  const validGrant = coldValid.mintBorrowGrant({
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerClientId: "owner-a",
    ownerGen: "gen-durable-7",
  });
  const okBorrow = await coldValid.borrow(7, { clientId: "borrower-b", grantId: validGrant.grant.grantId });
  assert.equal(okBorrow.ok, true);
  assert.equal(coldValid.record(7)?.gen, "gen-durable-7");
  await coldValid._q;
  assert.equal(validArea.setCalls, 1);

  const failArea = spyArea(seed);
  failArea.readFailure = new Error("session read failed");
  const coldFail = new TabLeases({ now: c.now, area: failArea });
  const failGrant = coldFail.mintBorrowGrant({
    tabId: 7,
    requesterClientId: "borrower-b",
    ownerClientId: "owner-a",
    ownerGen: "gen-durable-7",
  });
  await assert.rejects(() => coldFail.borrow(7, { clientId: "borrower-b", grantId: failGrant.grant.grantId }), /session read failed/);
  assert.equal(coldFail._loadedOnce, false);
  assert.equal(failArea.setCalls, 0);
});

test("borrow -> return with no move keeps gen byte-identical and excludes gen from borrow payloads", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const owned = leases.lease(7, "owner-a", 60_000);
  const preGen = owned.gen;

  const { grant } = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: preGen });
  const original = { windowId: 10, index: 3, prevTabId: 6, nextTabId: 8 };
  const borrowed = await leases.borrow(7, { clientId: "borrower-b", grantId: grant.grantId, original });

  assert.equal(borrowed.ok, true);
  assert.equal("gen" in borrowed, false);
  assert.equal("leaseGen" in borrowed, false);
  assert.equal("gen" in borrowed.borrow, false);
  assert.equal("ownerGen" in borrowed.borrow, false);
  assert.equal(borrowed.borrow.movedObserved, false);
  assert.deepEqual(borrowed.borrow.original, original);
  assert.equal(leases.record(7).gen, preGen);

  const state = leases.borrowState(7);
  assert.equal(state.token, borrowed.borrow.token);
  assert.equal("gen" in state, false);

  leases.lease(7, "owner-a", 120_000);
  assert.equal(leases.borrowState(7).expiresAt, borrowed.borrow.expiresAt);
  assert.equal(leases.record(7).gen, preGen);

  const ret = await leases.returnBorrow(7, { clientId: "borrower-b", token: borrowed.borrow.token });
  assert.equal(ret.returned, true);
  assert.equal(ret.restoreAllowed, true);
  assert.deepEqual(ret.original, original);
  assert.equal(ret.gen, preGen);
  assert.equal(leases.record(7).gen, preGen);
  assert.equal(leases.borrowState(7), null);
});

test("borrow -> movedObserved -> return clears borrow and refuses restore without moving", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const owned = leases.lease(7, "owner-a", 60_000);
  const { grant } = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  const original = { windowId: 10, index: 1, prevTabId: null, nextTabId: 8 };
  const { borrow } = await leases.borrow(7, { clientId: "borrower-b", grantId: grant.grantId, original });
  await leases._q;

  const baseSets = area.setCalls;
  assert.equal(leases.markBorrowMoved(999, "onMoved"), null);
  assert.equal(area.setCalls, baseSets);

  c.advance(500);
  const movedState = leases.markBorrowMoved(7, "onMoved");
  assert.equal(movedState.movedObserved, true);
  assert.deepEqual(movedState.forfeited, { reason: "onMoved", at: 10_500 });
  assert.equal(leases.borrowState(7).movedObserved, true);

  const ret = await leases.returnBorrow(7, { clientId: "borrower-b", token: borrow.token });
  assert.equal(ret.returned, false);
  assert.equal(ret.movedByUser, true);
  assert.equal(ret.restoreAllowed, false);
  assert.deepEqual(ret.original, original);
  assert.equal(leases.borrowState(7), null);
  assert.equal(leases.record(7).gen, owned.gen);
});

test("borrow expiry forfeits borrow, refuses return, keeps lease owned, and return refusals write nothing", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const owned = leases.lease(7, "owner-a", 120_000);
  const { grant } = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  const { borrow } = await leases.borrow(7, { clientId: "borrower-b", grantId: grant.grantId });
  await leases._q;
  const setsBeforeRefusal = area.setCalls;

  await assert.rejects(
    () => leases.returnBorrow(999, { clientId: "borrower-b", token: borrow.token }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "not_borrowed",
  );
  await assert.rejects(
    () => leases.returnBorrow(7, { clientId: "borrower-b", token: "wrong-token" }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "borrow_token_mismatch",
  );
  await assert.rejects(
    () => leases.returnBorrow(7, { clientId: "intruder-c", token: borrow.token }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "wrong_borrower",
  );
  assert.equal(area.setCalls, setsBeforeRefusal);

  c.advance(30_000);
  const expiredView = leases.borrowState(7);
  assert.equal(expiredView.forfeited.reason, "borrow_expired");
  assert.equal(area.setCalls, setsBeforeRefusal);
  await assert.rejects(
    () => leases.returnBorrow(7, { clientId: "borrower-b", token: borrow.token }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "borrow_expired" && e.details?.returned === false && e.details?.forfeited?.reason === "borrow_expired",
  );
  await leases._q;
  assert.equal(area.setCalls, setsBeforeRefusal + 1);
  await assert.rejects(
    () => leases.returnBorrow(7, { clientId: "borrower-b", token: borrow.token }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "borrow_expired",
  );
  await leases._q;
  assert.equal(area.setCalls, setsBeforeRefusal + 1);
  const state = leases.borrowState(7);
  assert.equal(state.forfeited.reason, "borrow_expired");
  assert.equal(leases.record(7)?.clientId, "owner-a");
  assert.equal(leases.record(7)?.gen, owned.gen);
  assert.equal(leases.assertOwnerMayDispatch(7, "owner-a").clientId, "owner-a");

  const nextGrant = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-c", ownerGen: owned.gen });
  const reborrowed = await leases.borrow(7, { clientId: "borrower-c", grantId: nextGrant.grant.grantId });
  assert.equal(reborrowed.ok, true);
});

test("hydration persists borrow in v2, reads v1 payloads, and forces persisted borrows to forfeit without move right", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const worker1 = new TabLeases({ now: c.now, area });
  await worker1.ensureLoaded();
  const owned = worker1.lease(7, "owner-a", 120_000);
  const { grant } = worker1.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  const original = { windowId: 10, index: 2, prevTabId: 6, nextTabId: 8 };
  const { borrow } = await worker1.borrow(7, { clientId: "borrower-b", grantId: grant.grantId, original });
  await worker1._q;

  const persisted = area.peek()[LEASE_STORAGE_KEY];
  assert.equal(persisted.v, 2);
  assert.equal(persisted.leases["7"].borrow.token, borrow.token);

  c.advance(1_000);
  const worker2 = new TabLeases({ now: c.now, area });
  await worker2.ensureLoaded();
  await worker2._q;

  const recoveredBorrow = worker2.borrowState(7);
  assert.ok(recoveredBorrow);
  assert.equal(recoveredBorrow.forfeited.reason, "restart_unverified");
  assert.equal(recoveredBorrow.forfeited.at, 11_000);
  assert.equal(area.peek()[LEASE_STORAGE_KEY].leases["7"].borrow.forfeited.reason, "restart_unverified");
  assert.equal(worker2.record(7).gen, owned.gen);
  assert.equal(worker2.assertOwnerMayDispatch(7, "owner-a").clientId, "owner-a");

  const worker3 = new TabLeases({ now: c.now, area });
  await assert.rejects(
    () => worker3.returnBorrow(7, { clientId: "borrower-b", token: borrow.token }),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "restart_unverified" && e.details?.returned === false,
  );

  const v1Area = spyArea({
    [LEASE_STORAGE_KEY]: {
      v: 1,
      leases: {
        "3": {
          tabId: 3,
          clientId: "legacy-owner",
          createdAt: 1_000,
          renewedAt: 1_000,
          expiresAt: 80_000,
          ttlMs: 79_000,
          mark: "deliverable",
          gen: "gen-v1",
          closing: null,
        },
        "4": {
          tabId: 4,
          clientId: "legacy-owner-2",
          createdAt: 1_000,
          renewedAt: 1_000,
          expiresAt: 80_000,
          ttlMs: 79_000,
          mark: null,
          gen: "gen-v1-b",
          closing: null,
          borrow: {
            token: "tok-v1-b",
            clientId: "borrower-legacy",
            grantId: "g-v1",
            startedAt: 2_000,
            expiresAt: 50_000,
            original: { windowId: 1, index: 0, prevTabId: null, nextTabId: null },
            movedObserved: false,
          },
        },
      },
    },
  });
  const workerV1 = new TabLeases({ now: c.now, area: v1Area });
  await workerV1.ensureLoaded();
  assert.equal(workerV1.record(3)?.clientId, "legacy-owner");
  assert.equal(workerV1.record(3)?.gen, "gen-v1");
  assert.equal(workerV1.borrowState(4)?.forfeited?.reason, "restart_unverified");
  assert.equal(workerV1.assertOwnerMayDispatch(4, "legacy-owner-2").clientId, "legacy-owner-2");
});

test("assertOwnerMayDispatch refuses mutating owner during active borrow and allows reader and post-return dispatch", async () => {
  const c = clock(10_000);
  const area = spyArea();
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const owned = leases.lease(7, "owner-a", 120_000);

  assert.equal(leases.assertOwnerMayDispatch(7, "owner-a").clientId, "owner-a");

  const { grant } = leases.mintBorrowGrant({ tabId: 7, requesterClientId: "borrower-b", ownerGen: owned.gen });
  const { borrow } = await leases.borrow(7, { clientId: "borrower-b", grantId: grant.grantId });

  assert.throws(
    () => leases.assertOwnerMayDispatch(7, "owner-a"),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "borrowed" && e.details?.owner === "owner-a" && e.details?.borrower === "borrower-b",
  );
  assert.throws(
    () => leases.assertOwnerMayDispatch(7, "stranger-x"),
    (e) => e.code === "E_TAB_LEASED" && e.details?.owner === "owner-a" && e.details?.reason !== "borrowed",
  );

  assert.equal(leases.assertAccess(7, "owner-a").clientId, "owner-a");
  assert.equal(leases.assertOwnerMayDispatch(7, "owner-a", { readOnly: true }).clientId, "owner-a");
  assert.equal(leases.assertOwnerMayDispatch(7, "owner-a", { mutating: false }).clientId, "owner-a");

  await leases.returnBorrow(7, { clientId: "borrower-b", token: borrow.token });
  assert.equal(leases.assertOwnerMayDispatch(7, "owner-a").clientId, "owner-a");
});
