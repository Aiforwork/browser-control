import test from "node:test";
import assert from "node:assert/strict";
import { TabLeases, LEASE_STORAGE_KEY } from "../../lib/leases.js";

function clock(start = 1_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

test("lease blocks another client and allows the owner", () => {
  const c = clock();
  const leases = new TabLeases({ now: c.now });
  const l = leases.lease(7, "a", 5000);
  assert.equal(l.remainingMs, 5000);
  assert.equal(leases.assertAccess(7, "a").clientId, "a");
  assert.throws(
    () => leases.assertAccess(7, "b"),
    (e) => e.code === "E_TAB_LEASED" && e.details.owner === "a" && e.details.remainingMs === 5000,
  );
  assert.throws(() => leases.lease(7, "b", 5000), (e) => e.code === "E_TAB_LEASED");
});

test("expired lease no longer blocks and is purged", () => {
  const c = clock();
  const leases = new TabLeases({ now: c.now });
  leases.lease(1, "a", 1000);
  c.advance(1001);
  assert.equal(leases.assertAccess(1, "b"), null);
  assert.equal(leases.list().length, 0);
});

test("only the owner can release; clearTab removes regardless", () => {
  const c = clock();
  const leases = new TabLeases({ now: c.now });
  leases.lease(2, "a", 5000);
  const denied = leases.release(2, "b");
  assert.equal(denied.released, false);
  assert.equal(denied.reason, "not_owner");
  assert.equal(leases.assertAccess(2, "a").clientId, "a");
  assert.equal(leases.release(2, "a").released, true);
  leases.lease(2, "a", 5000);
  assert.equal(leases.clearTab(2), true);
  assert.equal(leases.stats().count, 0);
});

test("releaseClient only removes that client's leases", () => {
  const leases = new TabLeases({ now: () => 1000 });
  leases.lease(1, "a", 5000);
  leases.lease(2, "b", 5000);
  assert.equal(leases.releaseClient("a"), 1);
  assert.equal(leases.list().length, 1);
  assert.equal(leases.list()[0].clientId, "b");
});

test("B-14: leases persist to session storage, restore active leases after restart, and prune expired ones", async () => {
  const c = clock(10_000);
  const sessionData = {};
  const area = {
    get: async (key) => (key ? { [key]: sessionData[key] } : { ...sessionData }),
    set: async (obj) => Object.assign(sessionData, obj),
  };

  const leases1 = new TabLeases({ now: c.now, area });
  // Production discipline: hydrate before the first lease, so these stay warm
  // synchronous calls. (A cold lease() would also hydrate now: GAP-BR14-01.)
  await leases1.ensureLoaded();
  leases1.lease(1, "agent-a", 5000); // expires at 15_000
  leases1.lease(2, "agent-b", 2000); // expires at 12_000
  await leases1._q;

  // Advance clock so tab 2 expires (t = 13_000) while tab 1 remains active (2000ms left)
  c.advance(3000);

  // Simulate MV3 worker restart: cold TabLeases instance against the same session storage
  const leases2 = new TabLeases({ now: c.now, area });
  assert.equal(leases2.list().length, 0, "cold before hydrate");
  await leases2.hydrate();

  const active = leases2.list();
  assert.equal(active.length, 1);
  assert.equal(active[0].tabId, 1);
  assert.equal(active[0].clientId, "agent-a");
  assert.equal(active[0].remainingMs, 2000);
  assert.equal(leases2.assertAccess(2, "any"), null, "expired lease on tab 2 must be pruned");
  assert.throws(() => leases2.assertAccess(1, "agent-b"), (e) => e.code === "E_TAB_LEASED");

  // Releasing updates session storage
  leases2.release(1, "agent-a");
  await leases2._q;
  const leases3 = new TabLeases({ now: c.now, area });
  await leases3.hydrate();
  assert.equal(leases3.list().length, 0);
});

/** An in-memory session area with a controllable, deferred initial read. */
function deferredArea(initial = {}) {
  const data = JSON.parse(JSON.stringify(initial));
  const area = {
    getCalls: 0,
    setCalls: 0,
    writeGate: null,
    readFailure: null,
    get: async () => {
      area.getCalls += 1;
      if (area.readFailure) throw area.readFailure;
      if (area.writeGate) await area.writeGate;
      return JSON.parse(JSON.stringify(data));
    },
    set: async (obj) => {
      area.setCalls += 1;
      const copy = JSON.parse(JSON.stringify(obj));
      for (const k of Object.keys(data)) delete data[k];
      Object.assign(data, copy);
    },
    peek: () => JSON.parse(JSON.stringify(data)),
    seed: (obj) => { for (const k of Object.keys(data)) delete data[k]; Object.assign(data, JSON.parse(JSON.stringify(obj))); },
  };
  return area;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

const closingMarker = (tabId, genValue, token) => ({
  tabId,
  clientId: "agent-a",
  createdAt: 1,
  renewedAt: 1,
  expiresAt: 1, // already expired: only the closing marker keeps it alive
  ttlMs: 1000,
  mark: "ephemeral",
  gen: genValue,
  closing: { gen: genValue, kind: "close", token, startedAt: 100 },
});

test("durability: an unrelated onRemoved before hydration never persists or drops unknown closing markers", async () => {
  const c = clock(10_000);
  const area = deferredArea({ [LEASE_STORAGE_KEY]: { v: 1, leases: { "7": closingMarker(7, "g7", "t7") } } });
  const leases = new TabLeases({ area, now: c.now });

  // Production order: chrome.tabs.onRemoved fires before any tool hydrates.
  const out = leases.onTabRemoved(999);
  assert.equal(out.status, "not_ready", "an unknown absence must not resolve against an unread store");

  await leases.ensureLoaded();
  const persisted = area.peek()[LEASE_STORAGE_KEY].leases;
  assert.deepEqual(Object.keys(persisted), ["7"], "the stored closing marker is never wiped by an unrelated event");
  assert.equal(persisted["7"].closing.token, "t7", "the durable token is preserved");
  assert.equal(leases.record(7)?.closing?.token, "t7", "hydration restores the marker");
  assert.equal(leases.isClosing(7), true);
});

test("durability: a delayed storage read still lands before any absence write", async () => {
  const c = clock(10_000);
  const area = deferredArea({ [LEASE_STORAGE_KEY]: { v: 1, leases: { "7": closingMarker(7, "g7", "t7") } } });
  // The initial read is genuinely in flight when the unrelated event arrives.
  let open = null;
  area.writeGate = new Promise((resolve) => { open = resolve; });
  const leases = new TabLeases({ area, now: c.now });

  const out = leases.onTabRemoved(999);
  assert.equal(out.status, "not_ready");
  assert.equal(area.setCalls, 0, "no write can be issued while the read is pending");
  open();
  await leases.ensureLoaded();
  assert.equal(area.peek()[LEASE_STORAGE_KEY].leases["7"].closing.token, "t7");
  assert.equal(leases.record(7).closing.token, "t7");
  assert.equal(area.setCalls, 0, "an unrelated id still never writes");
});

test("durability: a failed storage read stays fail-closed and retryable, never wipes markers", async () => {
  const c = clock(10_000);
  const area = deferredArea({ [LEASE_STORAGE_KEY]: { v: 1, leases: { "7": closingMarker(7, "g7", "t7") } } });
  area.readFailure = new Error("transport disconnected");
  const leases = new TabLeases({ area, now: c.now });

  const blocked = leases.onTabRemoved(999);
  assert.equal(blocked.status, "not_ready");
  await assert.rejects(() => leases.ensureLoaded(), /transport disconnected/);
  assert.equal(leases._loadedOnce, false, "a failed read never claims the store is loaded");
  assert.equal(area.setCalls, 0, "no write is attempted from an unread store");
  assert.equal(area.peek()[LEASE_STORAGE_KEY].leases["7"].closing.token, "t7", "the marker survives");

  // Retry after the read recovers: the same store hydrates normally.
  area.readFailure = null;
  await leases.ensureLoaded();
  assert.equal(leases.record(7).closing.token, "t7");
  assert.equal(leases._loadedOnce, true);
});

test("durability: the hydrated absence event still journals once and a later duplicate is idempotent", async () => {
  const c = clock(10_000);
  const area = deferredArea({ [LEASE_STORAGE_KEY]: { v: 1, leases: { "7": closingMarker(7, "g7", "t7") } } });
  const leases = new TabLeases({ area, now: c.now });
  // A faithful guard: it owns the record and only journals while it has one,
  // exactly like lib/crawl-guard.mjs:onConfirmedAbsence.
  const live = new Map();
  const journal = [];
  leases.guard = {
    seed: (tabId, genValue) => live.set(tabId, { gen: genValue, closeId: `close-${tabId}` }),
    onConfirmedAbsence: ({ tabId, leaseGen }) => {
      const record = live.get(tabId);
      if (!record || (leaseGen && record.gen !== leaseGen)) return null;
      journal.push({ tabId, leaseGen });
      live.delete(tabId);
      return { closeId: record.closeId };
    },
    closeIdFor: (tabId) => (journal.find(j => j.tabId === tabId) ? `close-${tabId}` : null),
  };
  leases.guard.seed(7, "g7");
  await leases.ensureLoaded();

  const out = leases.onTabRemoved(7);
  assert.equal(out.status, "closed");
  assert.equal(out.closeId, "close-7");
  assert.equal(journal.length, 1, "a genuinely gone tab still journals exactly once");
  assert.equal(leases.record(7), null, "the hydrated lease is dropped by the authoritative event");
  await leases._q;
  assert.equal(area.peek()[LEASE_STORAGE_KEY].leases["7"], undefined, "the durable record is dropped");

  const dup = leases.onTabRemoved(7);
  assert.equal(dup.status, "closed", "a duplicate event is idempotent");
  assert.equal(journal.length, 1, "the duplicate never journals twice");

  // Control: a hydrated event for a closed tab and the event-before-ACK order
  // are unchanged.
  const control = new TabLeases({
    area: deferredArea({ [LEASE_STORAGE_KEY]: { v: 1, leases: { "9": closingMarker(9, "g9", "t9") } } }),
    now: c.now,
  });
  await control.ensureLoaded();
  const early = control.onTabRemoved(9);
  assert.equal(early.status, "closed");
  const late = control.onClosed(9, { token: "t9", gen: "g9" });
  assert.equal(late.status, "closed", "event-before-ACK ordering still resolves");
  assert.equal(late.closeId, early.closeId);
});

test("durability: a deferred absence is applied exactly once after hydration, not lost", async () => {
  const c = clock(10_000);
  const area = deferredArea({ [LEASE_STORAGE_KEY]: { v: 1, leases: { "7": closingMarker(7, "g7", "t7"), "8": closingMarker(8, "g8", "t8") } } });
  const leases = new TabLeases({ area, now: c.now });
  const live = new Map();
  const journal = [];
  leases.guard = {
    onConfirmedAbsence: ({ tabId, leaseGen }) => {
      const record = live.get(tabId);
      if (!record || (leaseGen && record.gen !== leaseGen)) return null;
      journal.push({ tabId, leaseGen });
      live.delete(tabId);
      return { closeId: `close-${tabId}` };
    },
  };
  live.set(7, { gen: "g7" });
  live.set(8, { gen: "g8" });

  // A real tab really closed while the worker was still hydrating.
  assert.equal(leases.onTabRemoved(7).status, "not_ready");
  assert.equal(leases.onTabRemoved(7).status, "not_ready", "a repeated event is still only deferred");
  await leases.ensureLoaded();

  assert.deepEqual(journal.map(j => j.tabId), [7], "the deferred absence is applied once, after hydration");
  assert.equal(leases.record(7), null, "the closed tab is resolved");
  assert.equal(leases.record(8)?.closing?.token, "t8", "an unrelated closing marker is untouched");
  assert.equal(leases.isClosing(8), true);
  await leases._q;
  assert.equal(area.peek()[LEASE_STORAGE_KEY].leases["7"], undefined, "the closed record is durably dropped");
  assert.equal(area.peek()[LEASE_STORAGE_KEY].leases["8"].closing.token, "t8", "and the other marker stays durable");

  // A later event for the same id never journals a second time.
  assert.equal(leases.onTabRemoved(7).status, "closed");
  assert.equal(journal.length, 1);
});
