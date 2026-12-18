// test/integration/lease-restart-recovery.test.mjs — BR14 restart/rehydration proof.
//
// BR14 scope is deliberately narrow. It asks for three things about a worker
// (MV3 service worker) restart:
//
//   1. real rehydration of lease state, not just the existence of persistence code;
//   2. no ownership stealing after the restart;
//   3. no pretending that an in-flight effect was cancelled.
//
// What this file can and cannot prove offline
// -------------------------------------------
// The "restart" here is a genuine cold `TabLeases` instance built against a
// storage area that already holds the previous worker's bytes. That is the real
// recovery input: `ensureLoaded()/hydrate()` are the only code that turns those
// bytes back into records, and every instance runs production source unmodified.
// It is NOT the same as terminating a real service worker inside Chrome: Chrome's
// own timing, `chrome.storage.session` lifetime and event ordering are outside
// this harness. That part is BR16 (live), and no claim here covers it.
//
// Storage semantics matter for the claim. `TabLeases._storageArea()` defaults to
// `chrome.storage.session`, which Chrome keeps across service-worker restarts
// but clears when the browser session ends. So every guarantee below is scoped
// to "service worker restarted, browser still running". Browser restart,
// extension reload/reinstall and profile restore are NOT covered by BR14.
//
// Honesty rule for gaps: a guarantee the source does not have is never asserted
// as if it did. Where the code is unsafe, the test asserts the observed unsafe
// behaviour and labels it `GAP-BR14-xx` so a later fix has an exact RED, and it
// states the reachability limit next to the gap. Where a guarantee exists, the
// test asserts the guarantee.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases, LEASE_STORAGE_KEY } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function clock(start = 10_000) {
  let t = start;
  return { now: () => t, set: (v) => (t = v), advance: (ms) => (t += ms) };
}

/**
 * An in-memory storage area shaped like `chrome.storage.local`/`.session`:
 * `get(key)` resolves to `{ [key]: value }`, `set(obj)` merges shallowly, both
 * are async, and payloads are JSON round-tripped (what a real extension store
 * does to them).
 *
 * `gate` blocks reads so a test can hold hydration genuinely in flight.
 * `failWrites` makes `set` reject, like a quota or transport failure.
 */
function memoryArea(seed = {}) {
  const data = JSON.parse(JSON.stringify(seed));
  const area = {
    getCalls: 0,
    setCalls: 0,
    writes: [],
    gate: null,
    failRead: null,
    failWrites: false,
    async get(key) {
      area.getCalls += 1;
      if (area.failRead) throw area.failRead;
      if (area.gate) await area.gate;
      if (key === null || key === undefined) return JSON.parse(JSON.stringify(data));
      const keys = Array.isArray(key) ? key : [key];
      const out = {};
      for (const k of keys) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k]));
      return out;
    },
    async set(obj) {
      area.setCalls += 1;
      if (area.failWrites) throw new Error("QUOTA_BYTES quota exceeded");
      const copy = JSON.parse(JSON.stringify(obj));
      for (const k of Object.keys(copy)) data[k] = copy[k];
      area.writes.push(copy);
    },
    peek: () => JSON.parse(JSON.stringify(data)),
    leases: () => JSON.parse(JSON.stringify(data?.[LEASE_STORAGE_KEY]?.leases ?? {})),
  };
  return area;
}

/** A durable payload exactly as `_snapshot()` writes it: `{ v: 1, leases }`. */
const durable = (leases) => ({ [LEASE_STORAGE_KEY]: { v: 1, leases } });

/** A record shaped like the one `lease()` persists (no closing marker). */
function leasedRecord(tabId, clientId, { gen = `gen-${tabId}`, expiresAt = 70_000, mark = null } = {}) {
  return {
    tabId,
    clientId,
    createdAt: 1_000,
    renewedAt: 1_000,
    expiresAt,
    ttlMs: Math.max(1_000, expiresAt - 1_000),
    mark,
    gen,
  };
}

const settleWrites = (leases) => leases._q;

/**
 * The production composition: chrome mock -> real CdpManager -> real registerTools
 * (which builds its own `TabLeases` over `chrome.storage.session`) -> real
 * dispatcher. Only `tool.call` is used, exactly as the extension is driven.
 *
 * A pre-seeded `sessionStorage` is therefore a real cold-start recovery: the
 * instance is created after the bytes already exist, with no in-memory state.
 */
function makeWorld({ tabs, sessionStorage = {} }) {
  const mock = createChromeMock({ tabs, sessionStorage });
  const cdp = new CdpManager({ callTimeoutMs: 150 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const ctx = registerTools(rpc, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br14-restart" }),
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
  const call = async (clientId, name, args = {}) => {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return response;
  };
  return { mock, cdp, store, leases: ctx.leases, call };
}

// ---------------------------------------------------------------------------
// 1. Real rehydration
// ---------------------------------------------------------------------------

test("restart: a cold instance rehydrates the previous worker's lease from the durable payload", async () => {
  const c = clock();
  const area = memoryArea();

  // Worker #1 leases tab 7 and its write is acknowledged.
  const first = new TabLeases({ now: c.now, area });
  await first.ensureLoaded();
  const live = first.lease(7, "agent-a", 60_000, { mark: "ephemeral" });
  await settleWrites(first);

  // Control: the durable payload really holds the record, with the real gen.
  const before = area.leases();
  assert.equal(before["7"]?.clientId, "agent-a", "the first worker's lease must be durable before we call it a restart");
  assert.equal(before["7"]?.gen, live.gen);

  // Worker #2: brand-new instance, same bytes. No in-process state is carried.
  const second = new TabLeases({ now: c.now, area });
  assert.equal(second.map.size, 0, "a cold instance starts with an empty in-memory map");
  assert.equal(second.record(7), null, "nothing is known before hydration");
  assert.equal(second.list().length, 0);

  await second.ensureLoaded();

  const restored = second.record(7);
  assert.ok(restored, "hydration must rebuild the record, not just read bytes");
  assert.equal(restored.tabId, 7);
  assert.equal(restored.clientId, "agent-a", "the owner survives the restart");
  assert.equal(restored.gen, live.gen, "the lease generation survives, so old tokens cannot be replayed as new ones");
  assert.equal(restored.mark, "ephemeral");
  assert.equal(restored.createdAt, live.createdAt, "createdAt is preserved, not reset to restart time");
  assert.equal(restored.renewedAt, live.renewedAt);
  assert.equal(restored.expiresAt, live.expiresAt);
  assert.equal(second.assertAccess(7, "agent-a").clientId, "agent-a", "the owner can still use its own lease");
  assert.equal(area.setCalls, 1, "hydrating an active lease must not rewrite the store");

  // The same bytes hydrate through the documented alias, and are not rewritten.
  const third = new TabLeases({ now: c.now, area });
  await third.hydrate();
  assert.equal(third.record(7)?.gen, live.gen, "hydrate() is the same recovery path as ensureLoaded()");
  assert.equal(area.setCalls, 1);
});

test("restart: hydration drops expired records but keeps an expired record that still carries a closing marker", async () => {
  const c = clock(10_000);
  const expiredPlain = leasedRecord(1, "agent-a", { expiresAt: 9_000 });
  const expiredClosing = {
    ...leasedRecord(2, "agent-a", { expiresAt: 9_000, gen: "gen-2", mark: "ephemeral" }),
    closing: { gen: "gen-2", kind: "close", token: "tok-2", startedAt: 8_000, unresolvedAt: 8_500 },
  };
  const area = memoryArea(durable({ "1": expiredPlain, "2": expiredClosing }));

  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();

  assert.equal(leases.record(1), null, "an expired lease with no marker is not a lease any more");
  assert.ok(leases.record(2), "an expired lease with a closing marker is quarantine state and must survive");
  assert.equal(leases.isClosing(2), true);
  assert.equal(leases.record(2).closing.token, "tok-2", "the close token survives so recovery can resolve it exactly once");

  await settleWrites(leases);
  const persisted = area.leases();
  assert.equal(persisted["1"], undefined, "the pruned record is also removed from the durable copy");
  assert.equal(persisted["2"]?.closing?.token, "tok-2", "the quarantine record is never pruned by age");
});

// ---------------------------------------------------------------------------
// 2. No ownership stealing
// ---------------------------------------------------------------------------

test("restart: after hydration client B is refused at every ownership-checked mutating entry point", async () => {
  const c = clock();
  const area = memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) }));
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();
  const setCallsAfterHydrate = area.setCalls;

  const refusal = (e) => {
    assert.equal(e.code, "E_TAB_LEASED", `expected E_TAB_LEASED, got ${e.code}: ${e.message}`);
    assert.equal(e.details?.owner, "agent-a", "the refusal must name the real owner");
    return true;
  };

  assert.throws(() => leases.lease(7, "agent-b", 60_000), refusal, "lease() must not hand over a live foreign lease");
  assert.throws(() => leases.acquire(7, "agent-b", 60_000), refusal, "acquire() is the same entry point as lease()");
  assert.throws(() => leases.assertAccess(7, "agent-b"), refusal, "a foreign client cannot use the leased tab");

  await assert.rejects(
    () => leases.reserveDurable(7, "not-the-generation", "close"),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "lease_replaced",
    "a guessed generation is rejected as a replaced lease",
  );

  assert.deepEqual(leases.release(7, "agent-b"), {
    released: false,
    reason: "not_owner",
    tabId: 7,
    owner: "agent-a",
    remainingMs: 60_000,
  });
  await assert.rejects(
    () => leases.cleanupResolve(7, "agent-b", "gen-a"),
    refusal,
    "B cannot resolve A's quarantine",
  );

  // Nothing above wrote, and the recovered record is byte-identical: every
  // refused call left the owner and generation untouched.
  assert.equal(area.setCalls, setCallsAfterHydrate, "a refused acquire/release/resolve must never write");
  const rehydrated = new TabLeases({ now: c.now, area });
  await rehydrated.ensureLoaded();
  assert.equal(rehydrated.record(7)?.clientId, "agent-a");
  assert.equal(rehydrated.record(7)?.gen, "gen-a");
});

test("restart: the recovered lease is refused to B through the real dispatcher, and the refusal is not a blanket deny", async () => {
  const world = makeWorld({
    tabs: [
      { id: 7, title: "Held", url: "https://held.test/", active: false, windowId: 3 },
      { id: 8, title: "Free", url: "https://free.test/", active: false, windowId: 3 },
    ],
    sessionStorage: durable({
      "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: Date.now() + 600_000 }),
    }),
  });

  const stolen = await world.call("agent-b", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 60_000 });
  assert.equal(stolen.error?.data?.code, "E_TAB_LEASED", `B must be refused after restart, got: ${JSON.stringify(stolen.result)}`);
  assert.equal(stolen.error.data.details?.owner, "agent-a", "the wire error names the recovered owner");
  assert.equal(stolen.error.data.details?.tabId, 7);

  // A second mutating door: tabs_close with the recovered generation must also
  // be refused, because the `o()` guard asserts access before any lease write.
  const closed = await world.call("agent-b", "tabs_close", { tabId: 7, expectedGen: "gen-a" });
  assert.equal(closed.error?.data?.code, "E_TAB_LEASED", "B cannot close A's recovered tab by naming its generation");
  assert.equal(closed.error.data.details?.owner, "agent-a");

  // Control: the refusal is specific to the recovered lease, not a blanket deny.
  const free = await world.call("agent-b", "tabs_lease", { action: "lease", tabId: 8, ttlMs: 60_000 });
  assert.equal(free.error, undefined, `leasing an unleased tab must still work: ${JSON.stringify(free.error)}`);
  assert.equal(free.result.data.tabId, 8);

  // The recovered owner is still the owner from the tool layer's point of view.
  const ownerList = await world.call("agent-a", "tabs_lease", { action: "list" });
  assert.equal(ownerList.result.data.leases.find((l) => l.tabId === 7)?.clientId, "agent-a");

  // Exactly one write happened - the control lease. The two refusals wrote
  // nothing, and the recovered owner is what remains persisted for tab 7.
  const writes = world.mock.callsOf("storage.session.set");
  assert.equal(writes.length, 1, `only the control lease may be written, got ${writes.length} writes`);
  assert.equal(writes[0].args[0][LEASE_STORAGE_KEY].leases["7"].clientId, "agent-a", "the recovered owner is what is persisted");
  assert.equal(writes[0].args[0][LEASE_STORAGE_KEY].leases["8"].clientId, "agent-b");
});

test("GAP-BR14-02 closed: reserve and reserveDurable refuse a foreign owner", async () => {
  // This was GAP-BR14-02. reserveDurable(tabId, expectedGen, kind) checked only
  // the generation, and the generation is visible in the durable payload, so any
  // caller who knew it could stamp a closing marker on another client's lease.
  // The guard was caller-side only: lib/tools/tabs.js ran after o(), which
  // asserts access.
  //
  // The class now takes an optional clientId and refuses a mismatch, so the
  // fence is class-side. Production passes the caller's id from tabs_close.
  // The parameter is optional and checked only when supplied, so existing
  // callers keep their behaviour and this is an additive hardening.
  const c = clock();
  const area = memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) }));
  const leases = new TabLeases({ now: c.now, area });
  await leases.ensureLoaded();

  // a foreign owner is refused and no marker is written
  await assert.rejects(
    () => leases.reserveDurable(7, "gen-a", "close", "agent-b"),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "not_owner",
    "a foreign client must not be able to reserve this lease",
  );
  assert.ok(!leases.record(7)?.closing, "no foreign closing marker may be written");

  // the real owner is still allowed
  const reserved = await leases.reserveDurable(7, "gen-a", "close", "agent-a");
  assert.equal(reserved.gen, "gen-a", "the owner must still be able to reserve");
  assert.ok(leases.record(7)?.closing, "the owner's closing marker is written as before");

  // the sync variant has the same rule
  const c2 = clock();
  const area2 = memoryArea(durable({ "8": leasedRecord(8, "agent-a", { gen: "gen-8", expiresAt: 70_000 }) }));
  const leases2 = new TabLeases({ now: c2.now, area: area2 });
  await leases2.ensureLoaded();

  assert.throws(
    () => leases2.reserve(8, "gen-8", "cleanup", "agent-b"),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "not_owner",
    "sync reserve() must refuse a foreign owner too",
  );
  assert.ok(leases2.reserve(8, "gen-8", "cleanup", "agent-a").token, "the owner may still reserve");

  // and the old two-argument call still works, because the check is additive
  const c3 = clock();
  const area3 = memoryArea(durable({ "9": leasedRecord(9, "agent-a", { gen: "gen-9", expiresAt: 70_000 }) }));
  const leases3 = new TabLeases({ now: c3.now, area: area3 });
  await leases3.ensureLoaded();
  assert.ok((await leases3.reserveDurable(9, "gen-9", "close")).token, "a caller that omits clientId keeps working");
});

test("restart: an absence event before hydration defers, writes nothing, and applies exactly once after hydration", async () => {
  const c = clock(10_000);
  const closing = {
    ...leasedRecord(7, "agent-a", { expiresAt: 9_000, gen: "gen-7", mark: "ephemeral" }),
    closing: { gen: "gen-7", kind: "close", token: "tok-7", startedAt: 9_000 },
  };
  const area = memoryArea(durable({ "7": closing, "8": leasedRecord(8, "agent-a", { expiresAt: 70_000, gen: "gen-8" }) }));
  const leases = new TabLeases({ now: c.now, area });

  // Production order: chrome.tabs.onRemoved fires before the first tool call.
  assert.equal(leases.onTabRemoved(7).status, "not_ready", "an unread store cannot prove absence");
  assert.equal(leases.onTabRemoved(7).status, "not_ready", "a repeated event is still only deferred");
  assert.equal(area.setCalls, 0, "a deferred absence must not write over the durable store");

  await leases.ensureLoaded();

  assert.equal(leases.record(7), null, "the deferred absence is applied after hydration");
  assert.equal(leases.record(8)?.clientId, "agent-a", "an unrelated recovered record is untouched");
  await settleWrites(leases);
  assert.equal(area.leases()["7"], undefined, "and the closed record is durably dropped");
  assert.equal(area.leases()["8"].gen, "gen-8", "the unrelated record stays durable");

  assert.equal(leases.onTabRemoved(7).status, "closed", "a later event for the same id is idempotent");
});

test("GAP-BR14-01 FIXED: a cold acquire hydrates first, so it can never overwrite a durably owned lease", async () => {
  // The defect this replaces: `lease()/acquire()` read only `this.map` and never
  // checked `_loadedOnce` or the durable store, so a cold instance would grant a
  // foreign client and overwrite the stored owner (and rotate its `gen`).
  //
  // The fix is a class-side fence in `lease()`: when the instance is cold
  // (`_loadedOnce === false`), an id it has never seen, and a readable store is
  // present, it awaits `ensureLoaded()` before deciding. `acquire()` inherits it
  // because it delegates to `lease()`. This test still proves the original
  // hazard is gone - it is not a restatement of the source comment.
  const c = clock();
  const area = memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) }));

  const cold = new TabLeases({ now: c.now, area });
  assert.equal(cold._loadedOnce, false, "the instance must really be cold for this to mean anything");
  assert.equal(cold._deferrable(7), true, "the class recognises that this id is unknown-but-on-disk");

  const refusal = (e) => {
    assert.equal(e.code, "E_TAB_LEASED", `a cold foreign acquire must be refused, got ${e.code}: ${e.message}`);
    assert.equal(e.details?.owner, "agent-a", "the refusal names the durable owner");
    assert.equal(e.details?.tabId, 7);
    return true;
  };

  // Both doors: `lease()` and `acquire()`. `acquire()` throws synchronously once
  // the instance is warm, so each door gets its own cold instance - which is
  // also the faithful shape (each is a separate worker waking up).
  await assert.rejects(() => cold.lease(7, "agent-b", 60_000), refusal, "lease() must not steal a durable lease");
  const coldAcquire = new TabLeases({ now: c.now, area: memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) })) });
  await assert.rejects(() => coldAcquire.acquire(7, "agent-b", 60_000), refusal, "acquire() is the same entry point");
  await settleWrites(cold);

  // The durable owner and its generation are untouched: no grant, no write.
  const persisted = area.leases();
  assert.equal(persisted["7"].clientId, "agent-a", "the durable owner is NOT overwritten");
  assert.equal(persisted["7"].gen, "gen-a", "the generation does not rotate, so agent-a's held gen survives");
  assert.equal(area.setCalls, 0, "a refused acquire never writes");

  // And the instance is no longer cold: the fence hydrated it exactly once.
  assert.equal(cold._loadedOnce, true, "the fence hydrated the store instead of guessing");
  assert.equal(cold.record(7)?.clientId, "agent-a", "the recovered truth is now in the map");

  // A fresh observer recovers the same world: nothing self-heals into a theft.
  const after = new TabLeases({ now: c.now, area });
  await after.ensureLoaded();
  assert.equal(after.record(7)?.clientId, "agent-a", "recovery still sees agent-a as owner");

  // ---- Paired controls: the fence must not over-block legitimate cold work ----
  // Control A: cold + no lease on disk is still granted normally.
  const cleanArea = memoryArea();
  const coldClean = new TabLeases({ now: c.now, area: cleanArea });
  const clean = await coldClean.lease(9, "agent-b", 30_000);
  assert.equal(clean.clientId, "agent-b", "a clean cold acquire must still be granted");
  assert.equal(clean.tabId, 9);
  await settleWrites(coldClean);
  assert.equal(cleanArea.leases()["9"].clientId, "agent-b", "and it is durable");

  // Control B: cold + the caller's OWN lease on disk renews instead of blocking.
  const ownArea = memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) }));
  const coldOwn = new TabLeases({ now: c.now, area: ownArea });
  const renewed = await coldOwn.lease(7, "agent-a", 60_000);
  assert.equal(renewed.clientId, "agent-a", "the owner's own renewal is not blocked by the fence");
  assert.equal(renewed.gen, "gen-a", "renewal keeps the generation");
  await settleWrites(coldOwn);
  assert.equal(ownArea.leases()["7"].gen, "gen-a");

  // Control C: a concurrent in-flight `ensureLoaded()` shares the single flight,
  // so the fence cannot be bypassed by racing hydration.
  const raceArea = memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) }));
  const racer = new TabLeases({ now: c.now, area: raceArea });
  const inFlight = racer.ensureLoaded();
  await assert.rejects(() => racer.lease(7, "agent-b", 60_000), refusal, "a racing cold acquire is still refused");
  await inFlight;
  await settleWrites(racer);
  assert.equal(raceArea.leases()["7"].clientId, "agent-a", "the race cannot overwrite the durable owner");

  // Control D: a warm instance keeps the exact old path - synchronous, no read.
  const warmArea = memoryArea();
  const warm = new TabLeases({ now: c.now, area: warmArea });
  await warm.ensureLoaded();
  const readsAfterHydrate = warmArea.getCalls;
  const syncLease = warm.lease(11, "agent-a", 60_000);
  assert.notEqual(typeof syncLease?.then, "function", "warm lease() must stay synchronous");
  assert.equal(syncLease.clientId, "agent-a");
  assert.equal(warmArea.getCalls, readsAfterHydrate, "a warm lease() performs no extra storage read");
});

// ---------------------------------------------------------------------------
// 4. In-flight effects: honest unknown, never "cancelled"
// ---------------------------------------------------------------------------

test("restart: a close that was in flight survives as quarantine and is reported unknown, never cancelled or closed", async () => {
  const c = clock(10_000);
  const area = memoryArea();
  const worker = new TabLeases({ now: c.now, area });
  await worker.ensureLoaded();
  const live = worker.lease(7, "agent-a", 60_000, { mark: "ephemeral" });
  await settleWrites(worker);

  // The worker reserves the close, then the durable ack fails. Production fails
  // closed: `unresolvedAt` is stamped, no irreversible command is allowed.
  area.failWrites = true;
  await assert.rejects(
    () => worker.reserveDurable(7, live.gen, "close"),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "storage_uncertain",
  );
  const inFlight = worker.record(7);
  assert.ok(inFlight?.closing, "the marker exists in memory");
  assert.equal(inFlight.closing.unresolvedAt, c.now(), "the failure is stamped, not swallowed");
  assert.ok(inFlight.closing.token, "the reservation token is the only closure authority");

  // Disk state for the lost-ack variant: the marker write reached storage but
  // the acknowledgement never came back. That exact interleaving cannot be
  // produced from one process (either `set` resolves or it rejects), so the disk
  // image is built from the record the failed reservation actually produced.
  const marker = JSON.parse(JSON.stringify(inFlight));
  const restartedArea = memoryArea(durable({ "7": marker }));

  // Worker restarts. It has no memory of the in-flight command.
  const recovered = new TabLeases({ now: c.now, area: restartedArea });
  await recovered.ensureLoaded();

  const rec = recovered.record(7);
  assert.ok(rec?.closing, "the in-flight marker survives the restart");
  assert.equal(rec.closing.token, marker.closing.token, "the token survives, so resolution stays idempotent");
  assert.equal(rec.closing.unresolvedAt, marker.closing.unresolvedAt, "the uncertainty timestamp is preserved, not erased");
  assert.equal(recovered.isClosing(7), true);

  // Truthfulness: nothing in the recovered state claims the effect was cancelled
  // or the tab closed. Check the whole record, not one field.
  assert.equal(/cancel/i.test(JSON.stringify(rec)), false, "the recovered record must never claim cancellation");
  assert.equal(/"closed"/i.test(JSON.stringify(rec)), false, "the recovered record must never claim closure");

  // Every mutating path stays blocked, including the owner's own.
  assert.throws(
    () => recovered.lease(7, "agent-a", 60_000),
    (e) => e.code === "E_TAB_LEASED" && e.details?.reason === "cleanup_in_progress",
    "the owner cannot pretend the close did not happen by re-leasing",
  );
  assert.equal(recovered.release(7, "agent-a").reason, "cleanup_in_progress", "the owner cannot release a quarantined tab");
  assert.equal(recovered.clearTab(7), false, "an administrative clear cannot unlock quarantine");
  assert.equal(recovered.releaseAll(), 0, "a bulk release cannot unlock quarantine");
  // `kept` is the honest report: the tab is still held by quarantine, not released.
  assert.deepEqual(await recovered.cleanup("agent-a"), { closed: [], kept: [7], released: [] });

  // A replayed close ACK from the dead worker is not proof of closure.
  assert.deepEqual(recovered.onClosed(7, { token: rec.closing.token, gen: rec.gen }), {
    status: "quarantined",
    tabId: 7,
    reason: "absence_unconfirmed",
  });
  assert.equal(recovered.record(7)?.closing?.token, rec.closing.token, "the quarantined record stays durable");

  // A stale reservation from before the restart is likewise not accepted as closure.
  assert.deepEqual(recovered.onClosed(7, { token: "made-up", gen: rec.gen }), {
    status: "quarantined",
    tabId: 7,
    reason: "stale_reservation",
  });

  // Only a positive tab-gone answer resolves it - and then it reports `closed`
  // for the tab, with a closeId, not "cancelled" for the effect.
  const present = createChromeMock({
    tabs: [{ id: 7, title: "Still here", url: "https://still.test/", active: false, windowId: 3 }],
  });
  assert.deepEqual(await recovered.cleanupResolve(7, "agent-a", rec.gen), {
    status: "quarantined",
    tabId: 7,
    resolved: false,
  }, "a present tab must not be resolved");

  // Remove the tab from the real chrome mock and probe again.
  present.state.tabs.length = 0;
  const resolved = await recovered.cleanupResolve(7, "agent-a", rec.gen);
  assert.equal(resolved.status, "closed", "a positive absence resolves the quarantine");
  assert.equal(resolved.resolved, true);
  assert.equal(recovered.record(7), null, "and the record is dropped only after that positive answer");
});

test("restart: an in-memory tombstone is not durable, so a post-restart replay is quarantined instead of trusted", async () => {
  const c = clock();
  const area = memoryArea();
  const worker = new TabLeases({ now: c.now, area });
  await worker.ensureLoaded();
  const live = worker.lease(7, "agent-a", 60_000);
  await settleWrites(worker);

  // The previous worker observed a real absence and wrote a tombstone. That
  // tombstone lives in `this.closed`, which is never persisted.
  const absence = worker.onTabRemoved(7);
  assert.equal(absence.status, "closed");
  await settleWrites(worker);
  assert.equal(worker._tomb({ tabId: 7, gen: live.gen, token: null })?.gen, live.gen, "the live worker has the tombstone");

  // A stale close ACK arrives against the restarted worker. There is no live
  // record and no tombstone, so the honest answer is quarantine - not `closed`.
  const recovered = new TabLeases({ now: c.now, area });
  await recovered.ensureLoaded();
  assert.equal(recovered._tomb({ tabId: 7, gen: live.gen, token: null }), null, "tombstones do not survive restart");
  assert.deepEqual(recovered.onClosed(7, { token: "tok", gen: live.gen }), {
    status: "quarantined",
    tabId: 7,
    reason: "stale_reservation",
  });

  // A re-delivered real absence is still authoritative: `onRemoved` is the
  // evidence, and it closes exactly once without a tombstone.
  assert.equal(recovered.onTabRemoved(7).status, "closed");
  assert.equal(recovered.onTabRemoved(7).status, "closed", "the duplicate is idempotent, not a second closure");
});

test("GAP-BR14-03 closed: the first status after a restart reports the durable leases", async () => {
  // This was GAP-BR14-03. TOOLS.set("status") returned leases.list() without
  // awaiting ensureLoaded(), so the first call after a restart reported
  // leases: [] while a live lease was still durable. An operator could not tell
  // "no leases" from "not loaded yet".
  //
  // status now hydrates first. The reported list must match the durable store on
  // the very first call, without any other door having run.
  const world = makeWorld({
    tabs: [{ id: 7, title: "Held", url: "https://held.test/", active: false, windowId: 3 }],
    sessionStorage: durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: Date.now() + 600_000 }) })
  });

  const first = await world.call("agent-a", "status", {});
  assert.equal(first.error, undefined, JSON.stringify(first.error));
  assert.equal(first.result.data.leases.length, 1, "the first status must already see the durable lease");
  assert.equal(first.result.data.leases[0].clientId, "agent-a", "and report its real owner");

  // Reading status still grants nothing: a different client cannot take over.
  const thief = await world.call("agent-b", "tabs_lease", { action: "lease", tabId: 7 });
  assert.equal(thief.error?.data?.code, "E_TAB_LEASED", "reading status has no effect on ownership");
});

test("restart: a failed storage read is never reported as an empty store, and the dispatcher fails closed on it", async () => {
  const c = clock(10_000);
  const area = memoryArea(durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: 70_000 }) }));
  area.failRead = new Error("transport disconnected");
  const leases = new TabLeases({ now: c.now, area });

  // The crash-shaped failure: the worker woke, the store did not answer.
  await assert.rejects(() => leases.ensureLoaded(), /transport disconnected/);
  assert.equal(leases._loadedOnce, false, "a failed read must never claim the store is loaded");
  assert.equal(leases.record(7), null, "and the instance has no record it could present as truth");
  assert.equal(leases.list().length, 0);
  assert.equal(area.setCalls, 0, "an unread store must not be rewritten by the read path itself");

  // Recovery on the same instance: the retry hydrates the real record and does
  // not rewrite the active lease.
  area.failRead = null;
  await leases.ensureLoaded();
  assert.equal(leases.record(7)?.clientId, "agent-a", "the retry recovers the true owner");
  assert.equal(leases.record(7)?.gen, "gen-a");
  assert.equal(area.setCalls, 0, "recovering an active lease still writes nothing");

  // The dispatcher door is the one that matters, and it fails closed: with the
  // read failing, no acquire is attempted and nothing is written.
  const world = makeWorld({
    tabs: [{ id: 7, title: "Held", url: "https://held.test/", active: false, windowId: 3 }],
    sessionStorage: durable({ "7": leasedRecord(7, "agent-a", { gen: "gen-a", expiresAt: Date.now() + 600_000 }) }),
  });
  const realGet = world.mock.chrome.storage.session.get;
  let failRead = true;
  world.mock.chrome.storage.session.get = async (key) => {
    if (failRead) throw new Error("transport disconnected");
    return realGet(key);
  };

  const blocked = await world.call("agent-b", "tabs_lease", { action: "lease", tabId: 7 });
  assert.ok(blocked.error, "an unhydrated worker must not grant a lease");
  // The hydration failure surfaces as a generic internal error, not as a lease
  // grant and not as a fabricated "no owner" answer. That is fail-closed but
  // uninformative; recorded rather than asserted as ideal.
  assert.equal(blocked.error.data.code, "E_INTERNAL");
  assert.match(blocked.error.message, /transport disconnected/);
  assert.equal(world.mock.callsOf("storage.session.set").length, 0, "a failed read writes nothing");

  // Once the store answers, the recovered owner wins and B is refused normally.
  failRead = false;
  const owner = await world.call("agent-a", "tabs_lease", { action: "lease", tabId: 7 });
  assert.equal(owner.error, undefined, JSON.stringify(owner.error));
  assert.equal(owner.result.data.leaseGen, "gen-a", "the owner's own renewal keeps its generation");

  const thief = await world.call("agent-b", "tabs_lease", { action: "lease", tabId: 7 });
  assert.equal(thief.error?.data?.code, "E_TAB_LEASED");
  assert.equal(thief.error.data.details?.owner, "agent-a");
});
