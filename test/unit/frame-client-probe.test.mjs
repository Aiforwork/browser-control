// test/unit/frame-client-probe.test.mjs — offline apparatus controls for the BR10 live
// probe's lifecycle helpers.
//
// These are NOT product tests and NOT Chrome tests. They exercise the REAL exported
// helpers used by test/live/frame-client-identity.mjs main() at their fault seams:
// allocation, durable ledger gating, owned unzip-child settlement, partial server
// startup, and final persistence denying PASS. No browser, no CDP, no fixtures, no
// network: fakes are injected only through the helper's own `deps` parameter.
//
// Import must stay side-effect free: the probe has a module guard, so importing it here
// never runs main, never refuses, never calls process.exit and never spawns Chrome.

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allocateOwned,
  createLedger,
  startServers,
  unzipOwned,
  persistFinal,
  earlyFailureReport,
  stopOwnedChild,
  discoverChildFrame,
  FixtureInterceptionError,
  createInterceptionRecord,
  runInterceptedBoxRead,
  noteBoxRouting,
  withDeadline,
  PROFILE_PREFIX,
  WORK_PREFIX,
} from "../live/frame-client-identity.mjs";

const quiet = () => {};

test("importing the probe has no side effects (no exit, no browser, no refusal)", async () => {
  assert.equal(typeof allocateOwned, "function");
  assert.equal(typeof createLedger, "function");
  assert.equal(typeof startServers, "function");
  assert.equal(typeof unzipOwned, "function");
  assert.equal(typeof persistFinal, "function");
  assert.equal(typeof withDeadline, "function");
  assert.equal(typeof PROFILE_PREFIX, "string");
  assert.equal(typeof WORK_PREFIX, "string");
});

// ---------------------------------------------------------------- (1) allocation

test("allocation failure after the first path keeps and reports what was really created", () => {
  let made = 0;
  const deps = {
    mkdtempSync: (prefix) => {
      made += 1;
      if (made === 2) throw new Error("disk full on second mkdtemp");
      return join(tmpdir(), `${prefix}FAKE`);
    },
    mkdirSync: () => {},
  };
  const result = allocateOwned({ stamp: 1, deps });
  assert.equal(result.ok, false);
  assert.equal(result.failedAt, "work");
  assert.match(result.error, /disk full/);
  // The first allocation must survive in the record so it can be cleaned up.
  assert.equal(result.owned.allocations.length, 1);
  assert.equal(result.owned.allocations[0].key, "profile");
  assert.ok(result.owned.profile);
  assert.equal(result.owned.work, null, "the failed allocation must not be recorded as owned");
  assert.equal(result.owned.unpackDir, null);
});

test("allocation all-good positive: three real paths in dependency order", () => {
  const base = mkdtempSync(join(tmpdir(), "br10-alloc-control-"));
  const result = allocateOwned({ base, stamp: 1 });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.owned.allocations.map((a) => a.key),
    ["profile", "work", "unpackDir"],
  );
  for (const entry of result.owned.allocations) assert.ok(entry.path, `${entry.key} must have a path`);
  assert.ok(result.owned.unpackDir.startsWith(result.owned.work), "unpackDir must live inside work");
  assert.ok(result.owned.work.startsWith(base), "work must live inside the allocated base");
});

// -------------------------------------------------------------------- (2) ledger

test("a failed ledger write returns a failure that gates the next operation", () => {
  const ledger = createLedger({
    ledgerPath: join(tmpdir(), "br10-never-written.json"),
    deps: {
      mkdirSync: quiet,
      writeFileSync: () => {
        throw new Error("EPERM ledger");
      },
    },
  });
  const first = ledger.flush("allocated", { x: 1 });
  assert.equal(first.ok, false, "a failed write must not report success");
  assert.match(first.error, /EPERM/);
  assert.equal(ledger.writes.at(-1).ok, false);
  // The caller gates on this value; a truthy result here would allow a spawn.
  assert.notEqual(first.ok, true);
});

test("ledger all-good positive records every phase in order", () => {
  const written = [];
  const ledger = createLedger({
    ledgerPath: join(tmpdir(), "br10-ledger.json"),
    deps: { mkdirSync: quiet, writeFileSync: (_p, body) => written.push(JSON.parse(body)) },
  });
  assert.equal(ledger.flush("allocated", { a: 1 }).ok, true);
  assert.equal(ledger.flush("unzipped", { b: 2 }).ok, true);
  assert.deepEqual(
    written.map((w) => w.phase),
    ["allocated", "unzipped"],
  );
  assert.equal(ledger.writes.every((w) => w.ok), true);
});

// ------------------------------------------------------- (3) owned unzip settlement

function fakeChild({ exitOnKill = true } = {}) {
  const child = new EventEmitter();
  child.pid = 4242;
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    if (exitOnKill) setTimeout(() => child.emit("exit", null, "SIGTERM"), 0);
  };
  return child;
}

test("unzip refuses to await when the durable PID write fails, and does not claim settlement", async () => {
  const child = fakeChild({ exitOnKill: true });
  const owned = {};
  let spawned = false;
  const err = await unzipOwned({
    zipPath: "C:/z.zip",
    destDir: "C:/w",
    owned,
    deps: {
      spawn: () => {
        spawned = true;
        return child;
      },
    },
    flushLedger: () => ({ ok: false, error: "EPERM" }),
    limits: { cmdMs: 500 },
  }).then(
    () => null,
    (e) => e,
  );
  assert.ok(spawned, "the child was already spawned when the ledger failed");
  assert.ok(err, "the helper must throw rather than continue");
  assert.match(String(err.message), /ledger-write-failed/);
  assert.equal(owned.psChild.killIntent, true, "kill intent is recorded");
});

test("unzip kill intent is NOT settlement: an unobserved exit stays unsettled", async () => {
  const child = fakeChild({ exitOnKill: false }); // never emits exit
  const owned = {};
  const err = await unzipOwned({
    zipPath: "C:/z.zip",
    destDir: "C:/w",
    owned,
    deps: { spawn: () => child },
    flushLedger: () => ({ ok: true }),
    limits: { cmdMs: 60 },
  }).then(
    () => null,
    (e) => e,
  );
  assert.ok(err, "an unsettled child must fail the step");
  assert.equal(owned.psChild.killIntent, true);
  assert.equal(owned.psChild.settled, false, "kill intent must never be read as settlement");
  assert.equal(owned.psChild.exitCode, null);
  assert.match(String(err.message), /NEVER settled/);
});

test("unzip all-good positive observes a real exit code", async () => {
  const child = fakeChild({ exitOnKill: false });
  const owned = {};
  setTimeout(() => child.emit("exit", 0, null), 0);
  await unzipOwned({
    zipPath: "C:/z.zip",
    destDir: "C:/w",
    owned,
    deps: { spawn: () => child },
    flushLedger: () => ({ ok: true }),
    limits: { cmdMs: 500 },
  });
  assert.equal(owned.psChild.settled, true);
  assert.equal(owned.psChild.exitCode, 0);
  assert.equal(owned.psChild.killIntent, false);
});

// --------------------------------------------------- (4) partial server startup

function fakeServer({ failListen = false } = {}) {
  const server = new EventEmitter();
  server.closed = false;
  server.closeAllConnections = () => {};
  server.address = () => ({ port: 5555 });
  server.listen = (_port, _host, cb) => {
    if (failListen) setTimeout(() => server.emit("error", new Error(`EADDRINUSE ${_host}`)), 0);
    else setTimeout(cb, 0);
  };
  server.close = (cb) => {
    server.closed = true;
    if (cb) setTimeout(cb, 0);
    return server;
  };
  return server;
}

test("second listen failure closes the first server and reports closedAll", async () => {
  const servers = [fakeServer(), fakeServer({ failListen: true })];
  let index = 0;
  const result = await startServers({
    specs: [
      { label: "child", host: "127.0.0.2", handler: quiet },
      { label: "root", host: "127.0.0.1", handler: quiet },
    ],
    deps: { createServer: () => servers[index++] },
    limits: { cmdMs: 500 },
  });
  assert.equal(result.ok, false);
  assert.equal(result.closedAll, true);
  assert.match(result.error, /EADDRINUSE/);
  assert.equal(servers[0].closed, true, "the already-listening server must be closed");
  assert.equal(servers[1].closed, true, "the failed server must also be closed (no leaked handle)");
});

test("server startup all-good positive returns both listening servers", async () => {
  const servers = [fakeServer(), fakeServer()];
  let index = 0;
  const result = await startServers({
    specs: [
      { label: "child", host: "127.0.0.2", handler: quiet },
      { label: "root", host: "127.0.0.1", handler: quiet },
    ],
    deps: { createServer: () => servers[index++] },
    limits: { cmdMs: 500 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.servers.length, 2);
  assert.equal(servers.some((s) => s.closed), false);
});

// ------------------------------------------------ (5) final persistence denies PASS

test("failed final ledger write denies PASS", () => {
  const result = persistFinal({
    ledger: { flush: () => ({ ok: false, error: "EPERM ledger" }) },
    evidencePath: join(tmpdir(), "unused.json"),
    evidence: { status: "PASS_SCOPED" },
    deps: { mkdirSync: quiet, writeFileSync: quiet },
  });
  assert.equal(result.ok, false);
  assert.equal(result.ledgerWrite.ok, false);
});

test("failed final evidence write denies PASS", () => {
  const result = persistFinal({
    ledger: { flush: () => ({ ok: true }) },
    evidencePath: join(tmpdir(), "unused.json"),
    evidence: { status: "PASS_SCOPED" },
    deps: {
      mkdirSync: quiet,
      writeFileSync: () => {
        throw new Error("ENOSPC evidence");
      },
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.evidenceWrite.ok, false);
  assert.match(result.evidenceWrite.error, /ENOSPC/);
});

test("final persistence all-good positive", () => {
  const result = persistFinal({
    ledger: { flush: () => ({ ok: true }) },
    evidencePath: join(tmpdir(), "unused.json"),
    evidence: { status: "PASS_SCOPED" },
    deps: { mkdirSync: quiet, writeFileSync: quiet },
  });
  assert.equal(result.ok, true);
  assert.equal(result.ledgerWrite.ok, true);
  assert.equal(result.evidenceWrite.ok, true);
});

// ------------------------------------- (A) durable per-path receipt gates allocation

test("a failed durable path receipt stops the NEXT allocation", () => {
  let made = 0;
  const receipts = [];
  const deps = {
    mkdtempSync: (prefix) => {
      made += 1;
      return join(tmpdir(), `${prefix}FAKE${made}`);
    },
    mkdirSync: () => {},
  };
  const result = allocateOwned({
    stamp: 1,
    deps,
    receipt: (key, path) => {
      receipts.push({ key, path });
      // The receipt fails on the FIRST path: nothing further may be allocated.
      return { ok: key !== "profile", error: key === "profile" ? "EPERM receipt" : null };
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.failedAt, "profile");
  assert.equal(result.stage, "receipt");
  assert.match(result.error, /EPERM receipt/);
  assert.equal(made, 1, "the failed receipt must prevent the second allocation entirely");
  assert.equal(result.owned.profile, receipts[0].path, "the created path is still recorded for cleanup");
  assert.equal(result.owned.work, null);
});

test("receipts are written for every path on success, in order", () => {
  const base = mkdtempSync(join(tmpdir(), "br10-receipt-control-"));
  const receipts = [];
  const result = allocateOwned({
    base,
    stamp: 1,
    receipt: (key, path) => {
      receipts.push({ key, path });
      return { ok: true };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(
    receipts.map((r) => r.key),
    ["profile", "work", "unpackDir"],
  );
  assert.equal(receipts.length, result.owned.allocations.length);
});

// ------------------------------------------- (A) early failure report, no Chrome

test("early failure with no Chrome reports exact retained paths and never claims cleanup PASS", () => {
  const created = [];
  const result = earlyFailureReport({
    owned: { profile: join(tmpdir(), `${PROFILE_PREFIX}kept`), work: null, unpackDir: null },
    deps: {
      rmSync: () => {
        throw new Error("EBUSY in use");
      },
    },
  });
  assert.equal(result.startups, 0);
  assert.equal(result.chromeAllocated, false);
  assert.equal(result.cleanupPassClaimed, false);
  assert.equal(result.removed.profile, "retained-remove-failed");
  assert.equal(result.retained.length, 1);
  assert.ok(result.retainedPaths[0].includes(PROFILE_PREFIX), "the exact owned path must be reported");
  assert.equal(created.length, 0);
});

test("early failure refuses to delete a path that is not provably contained and prefixed", () => {
  let removed = false;
  const result = earlyFailureReport({
    owned: { profile: "D:/somewhere/foreign-dir", work: null, unpackDir: null },
    deps: {
      rmSync: () => {
        removed = true;
      },
    },
  });
  assert.equal(removed, false, "an unproven path must never be deleted");
  assert.equal(result.removed.profile, "retained-uncontained");
  assert.equal(result.cleanupPassClaimed, false);
  assert.ok(result.retainedPaths.includes("D:/somewhere/foreign-dir"));
});

test("early failure all-good positive removes only its own contained path", () => {
  const base = mkdtempSync(join(tmpdir(), "br10-early-control-"));
  const dir = mkdtempSync(join(base, PROFILE_PREFIX));
  const result = earlyFailureReport({ owned: { profile: dir, work: null, unpackDir: null }, base });
  assert.equal(result.removed.profile, true);
  assert.equal(result.retained.length, 0);
  assert.equal(result.cleanupPassClaimed, false);
});

// ------------------------------- (B) failure before WS forces own-child stop-and-await

test("failure before WS settles: own child is force-stopped, awaited, and never PASS-eligible", async () => {
  const child = fakeChild({ exitOnKill: true });
  child.exitCode = null;
  child.signalCode = null;
  let killed = false;
  child.kill = () => {
    killed = true;
    setTimeout(() => {
      child.exitCode = 0;
      child.signalCode = "SIGTERM";
      child.emit("exit", 0, "SIGTERM");
    }, 0);
    return true;
  };
  const result = await stopOwnedChild({
    child,
    pid: 4242,
    deps: { processKill: () => { throw Object.assign(new Error("gone"), { code: "ESRCH" }); } },
    limits: { settleMs: 500 },
  });
  assert.equal(killed, true, "our own child must actually be signalled");
  assert.equal(result.attempted, true);
  assert.equal(result.killIntent, true);
  assert.equal(result.observedExit, true);
  assert.equal(result.pidGone, true);
  assert.equal(result.settled, true);
  assert.equal(result.naturalPassEligible, false, "a forced stop must never read as a natural PASS");
});

test("own child that cannot be signalled fails closed and stays retained", async () => {
  const child = fakeChild({ exitOnKill: false });
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    throw new Error("EPERM cannot signal");
  };
  const result = await stopOwnedChild({
    child,
    pid: 4242,
    deps: { processKill: () => undefined }, // pid still alive
    limits: { settleMs: 40 },
  });
  assert.equal(result.attempted, true);
  assert.equal(result.forcedStop, false);
  assert.equal(result.observedExit, false);
  assert.equal(result.pidGone, false);
  assert.equal(result.settled, false, "an unsettled child must not be reported as settled");
  assert.equal(result.naturalPassEligible, false);
});

test("own-child stop all-good natural positive: an already-exited child is not signalled", async () => {
  const child = fakeChild({ exitOnKill: false });
  child.exitCode = 0;
  child.signalCode = null;
  let killed = false;
  child.kill = () => {
    killed = true;
    return true;
  };
  const result = await stopOwnedChild({ child, pid: 4242, deps: { processKill: quiet } });
  assert.equal(killed, false, "a naturally exited child must not be signalled");
  assert.equal(result.attempted, false);
  assert.equal(result.alreadyExited, true);
  assert.equal(result.exitCode, 0);
});

// -------------------------------------- child discovery: late session + no bootstrap
//
// These exercise the REAL discoverChildFrame helper used by main(). The manager is a
// minimal stand-in for the frame-list/identity API only; no Chrome, no CDP, no network.

function fakeManager({ frames = [], identityOf = () => null } = {}) {
  return {
    listFrames: () => frames,
    frameIdFor: (_tabId, alias) => frames.find((f) => f.alias === alias)?.frameId ?? null,
    docIdentity: (_tabId, frameId) => identityOf(frameId),
  };
}

const discovered = (f) => ({ alias: f.alias, sessionId: f.sessionId, frameId: f.frameId });

test("REGRESSION (BR10 live blocker): discovery must bootstrap a late child session whose identity is not yet proven", async () => {
  // Models the REAL mechanism: identity becomes known ONLY when bootstrap(tabId, sessionId)
  // runs for that session. This is exactly what the observed live run lacked — the frame
  // was present (alias f1, session BA64…, matching URL) but never proven.
  const late = { alias: "f1", sessionId: "BA64A566D702AAEB5C6362909194F94E", frameId: "FC", url: "http://127.0.0.2:62935/child1" };
  const proven = new Set();
  const manager = fakeManager({
    frames: [late],
    identityOf: () => ({ known: proven.has(late.sessionId), loaderId: proven.has(late.sessionId) ? "L-CHILD" : null }),
  });
  const bootstrapCalls = [];
  const bootstrap = (tabId, sessionId) => {
    bootstrapCalls.push({ tabId, sessionId });
    proven.add(sessionId); // a real bootstrap makes identity known
    return Promise.resolve(true);
  };
  let ticks = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap,
    timeoutMs: 1000,
    pollMs: 1,
    now: () => ticks,
    sleepFn: async () => {
      ticks += 1;
    },
  });
  // REQUIRED behaviour: an unproven but matching session must be bootstrapped, not skipped.
  assert.deepEqual(
    bootstrapCalls,
    [{ tabId: 1, sessionId: late.sessionId }],
    "discovery must bootstrap the matching unproven session",
  );
  assert.deepEqual(found, discovered(late), "the late child must be discovered after bootstrap proves it");
});

test("late child that IS already proven still resolves without an extra bootstrap", async () => {
  const frame = { alias: "f1", sessionId: "S1", frameId: "FC", url: "http://127.0.0.2:62935/child1" };
  const manager = fakeManager({ frames: [frame], identityOf: () => ({ known: true, loaderId: "L-OK" }) });
  const bootstrapCalls = [];
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: (tabId, sessionId) => {
      bootstrapCalls.push({ tabId, sessionId });
      return Promise.resolve(true);
    },
    timeoutMs: 1000,
    pollMs: 1,
    now: () => 0,
    sleepFn: async () => {},
  });
  assert.deepEqual(found, discovered(frame));
  assert.deepEqual(bootstrapCalls, [], "an already-proven child must not trigger a redundant bootstrap");
});

test("discovery never returns a frame whose identity stays unknown (no fabricated child)", async () => {
  const frame = { alias: "f1", sessionId: "S1", frameId: "FC", url: "http://127.0.0.2:1/child1" };
  const manager = fakeManager({ frames: [frame], identityOf: () => ({ known: false, loaderId: null }) });
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    timeoutMs: 10,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "an unproven identity must never be reported as a discovered child");
});

test("discovery positive: an already-proven matching child is returned on the first pass", async () => {
  const frame = { alias: "f2", sessionId: "S2", frameId: "FG", url: "http://127.0.0.2:9/child1" };
  const manager = fakeManager({ frames: [frame], identityOf: () => ({ known: true, loaderId: "L-OK" }) });
  let slept = false;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    timeoutMs: 1000,
    pollMs: 1,
    now: () => 0,
    sleepFn: async () => {
      slept = true;
    },
  });
  assert.deepEqual(found, discovered(frame));
  assert.equal(slept, false, "a proven child must be returned without waiting");
});

test("discovery ignores frames whose URL does not match the target child", async () => {
  const other = { alias: "f1", sessionId: "S1", frameId: "OTHER", url: "http://127.0.0.1:1/root" };
  const manager = fakeManager({
    frames: [other],
    identityOf: () => ({ known: true, loaderId: "L-OK" }),
  });
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    timeoutMs: 5,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "a non-matching URL must not be selected");
});

test("a missing frameId alone is NOT proof of exclusion: it is still attempted via bootstrap", async () => {
  // Corrected expectation: a null frameId is exactly what a late session looks like before
  // bootstrap establishes it. The frame must not be returned without a real identity, but
  // it must not be silently excluded either. Here the bootstrap never succeeds, so the
  // result stays fail-closed while the attempt is still observable.
  const noFrame = { alias: "f2", sessionId: "S2", frameId: null, url: "http://127.0.0.2:1/child1" };
  const manager = fakeManager({
    frames: [noFrame],
    identityOf: () => ({ known: false, loaderId: null }),
  });
  const calls = [];
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: (tabId, sessionId) => {
      calls.push({ tabId, sessionId });
      return Promise.resolve(false);
    },
    timeoutMs: 5,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "no invented return without a real proven frameId");
  assert.ok(calls.length >= 1, `a frameId-less matching frame must still be attempted (calls=${calls.length})`);
});

test("a busy/failed bootstrap is retried within the deadline instead of suppressing discovery", async () => {
  // Models the tab-keyed identityProbe: a probe held for another session makes the first
  // bootstrap resolve false WITHOUT proving this session. That must not be permanent.
  const frame = { alias: "f1", sessionId: "S1", frameId: "FC", url: "http://127.0.0.2:7/child1" };
  const proven = new Set();
  const manager = fakeManager({
    frames: [frame],
    identityOf: () => ({ known: proven.has("S1"), loaderId: proven.has("S1") ? "L-CHILD" : null }),
  });
  const calls = [];
  const bootstrap = (tabId, sessionId) => {
    calls.push({ tabId, sessionId });
    // First attempt: busy because the tab-keyed probe is held by another session.
    if (calls.length === 1) return Promise.resolve(false);
    proven.add(sessionId); // later attempt genuinely proves it
    return Promise.resolve(true);
  };
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap,
    timeoutMs: 20,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.deepEqual(found && { alias: found.alias, sessionId: found.sessionId, frameId: found.frameId }, discovered(frame));
  assert.equal(calls.length, 2, "exactly one busy attempt plus one successful retry");
  assert.deepEqual(calls[0], { tabId: 1, sessionId: "S1" });
  assert.deepEqual(calls[1], { tabId: 1, sessionId: "S1" });
});

test("bootstrap that never succeeds fails closed at the deadline with a bounded call count", async () => {
  const frame = { alias: "f1", sessionId: "S1", frameId: "FC", url: "http://127.0.0.2:7/child1" };
  const manager = fakeManager({ frames: [frame], identityOf: () => ({ known: false, loaderId: null }) });
  let calls = 0;
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: () => {
      calls += 1;
      return Promise.resolve(false); // permanently busy
    },
    timeoutMs: 5,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "an unprovable session must never be returned");
  assert.ok(calls >= 2, `retries must happen (calls=${calls})`);
  assert.ok(calls <= 6, `retries must stay bounded by the deadline (calls=${calls})`);
});

test("a throwing bootstrap does not abort discovery and stays fail-closed", async () => {
  const frame = { alias: "f1", sessionId: "S1", frameId: "FC", url: "http://127.0.0.2:7/child1" };
  const manager = fakeManager({ frames: [frame], identityOf: () => ({ known: false, loaderId: null }) });
  let calls = 0;
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: () => {
      calls += 1;
      throw new Error("probe busy");
    },
    timeoutMs: 4,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "a throwing bootstrap must not fabricate or crash discovery");
  assert.ok(calls >= 2, `a transient throw must be retried (calls=${calls})`);
  assert.ok(calls <= 5, `retries must stay bounded (calls=${calls})`);
});

// ------------------------- bootstrap matrix: no frameId yet (the deterministic gap)
//
// A late-attached flattened session registers with frameId:null and only gains a frameId
// once bootstrap runs (registerFrame reads sessionFrames, which applyFrameTree fills).
// Discovery currently does `frameIdFor(...) -> if (!fid) continue` BEFORE bootstrapping,
// so this session can never be proven. This is a known bootstrap REQUIREMENT, not a
// fabricated frame: the identity still comes from the manager after a real bootstrap.

function lateFrameManager({ url = "http://127.0.0.2:5/child1", alias = "f1", sessionId = "S-LATE" } = {}) {
  const frame = { alias, sessionId, frameId: null, url };
  const proven = new Set();
  const manager = {
    listFrames: () => [frame],
    frameIdFor: (_tab, a) => (a === alias && proven.has(sessionId) ? "FC-LATE" : null),
    docIdentity: (_tab, fid) => ({ known: fid === "FC-LATE" && proven.has(sessionId), loaderId: proven.has(sessionId) ? "L-LATE" : null }),
  };
  return { manager, frame, proven };
}

test("MATRIX (RED): a matching late session with NO frameId is bootstrapped, then discovered", async () => {
  const { manager, frame, proven } = lateFrameManager();
  const calls = [];
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: (tabId, sessionId) => {
      calls.push({ tabId, sessionId });
      // Real bootstrap contract: establishes the frameId AND the proven identity.
      proven.add(sessionId);
      return Promise.resolve(true);
    },
    timeoutMs: 20,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.deepEqual(calls, [{ tabId: 1, sessionId: frame.sessionId }], "the frameId-less matching session must be bootstrapped");
  assert.deepEqual(found, { alias: frame.alias, sessionId: frame.sessionId, frameId: "FC-LATE" });
});

test("MATRIX: without a bootstrap, a frameId-less session is never invented into a return", async () => {
  const { manager } = lateFrameManager();
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    timeoutMs: 4,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "no bootstrap means no invented frame/identity");
});

test("MATRIX: a bootstrap that still never establishes frameId stays excluded", async () => {
  const { manager } = lateFrameManager();
  let calls = 0;
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: () => {
      calls += 1;
      return Promise.resolve(false); // never establishes the frameId
    },
    timeoutMs: 5,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "an unestablished frameId must never be returned");
  assert.ok(calls >= 1, `the bootstrap must actually be attempted (calls=${calls})`);
});

test("MATRIX: non-matching URL and session-less frames stay excluded even with bootstrap", async () => {
  const nonMatching = { alias: "f1", sessionId: "S-A", frameId: null, url: "http://127.0.0.1:5/root" };
  const noSession = { alias: "f2", sessionId: null, frameId: null, url: "http://127.0.0.2:5/child1" };
  const proven = new Set();
  const manager = {
    listFrames: () => [nonMatching, noSession],
    frameIdFor: (_tab, alias) => (proven.has(alias) ? "FC-X" : null),
    docIdentity: (_tab, fid) => ({ known: fid === "FC-X", loaderId: fid === "FC-X" ? "L-X" : null }),
  };
  const calls = [];
  let clock = 0;
  const found = await discoverChildFrame({
    manager,
    tabId: 1,
    matchUrl: "127.0.0.2",
    bootstrap: (tabId, sessionId) => {
      calls.push({ tabId, sessionId });
      proven.add("f1");
      proven.add("f2");
      return Promise.resolve(true);
    },
    timeoutMs: 5,
    pollMs: 1,
    now: () => clock,
    sleepFn: async () => {
      clock += 1;
    },
  });
  assert.equal(found, null, "a non-matching URL and a session-less frame must never be selected");
  assert.deepEqual(calls, [], "excluded frames must not even be bootstrapped");
});

// ------------------------------- interception observability at the real seam
//
// The BR10 live run reported seamFired:false with a product E_NOT_INTERACTIVE. That is NOT
// proof the box ran on the wrong session: the fixture precondition throw happens AFTER the
// real read and BEFORE Object.assign(fired,true), and getViewportBox absorbs a non-STALE_REF
// error into `null`. These controls prove the record survives that absorption.

test("an early precondition throw is RECORDED even when the callee absorbs it", async () => {
  const record = createInterceptionRecord({ sessionId: "S1", capturedSessionId: "S1" });
  const absorbed = await runInterceptedBoxRead({
    record,
    realSend: async () => ({ cx: 1, cy: 1 }),
    navigate: () => {
      throw new Error("no observed child loader before navigation");
    },
    navigateUrl: "http://127.0.0.2:1/child2",
  }).then(
    () => null,
    (error) => error,
  );
  // The product side would see only `null` box -> E_NOT_INTERACTIVE; the record still knows.
  assert.ok(absorbed instanceof FixtureInterceptionError, "a private fixture error must be thrown");
  assert.equal(absorbed.fixture, true);
  assert.equal(absorbed.stage, "navigate");
  assert.equal(record.entered, true, "entered must be true because it is set BEFORE the await");
  assert.equal(record.fixtureStage, "navigate");
  assert.match(record.fixtureError, /no observed child loader before navigation/);
  assert.equal(record.completed, false, "an absorbed early throw must not look completed");
  assert.equal(record.boxRead, "ok", "the real box read did happen before the fixture failed");
  assert.equal(record.routedToCapturedChild, true, "routing is recorded independently of the failure");
});

test("a private fixture error carries no public product error code", () => {
  const error = new FixtureInterceptionError("navigate", new Error("boom"));
  assert.equal(error.code, undefined, "a fixture fault must not masquerade as an E_* product code");
  assert.equal(error.fixture, true);
  assert.equal(error.stage, "navigate");
});

test("positive interception path: entered, completed, fired-equivalent, identity before/after", async () => {
  const record = createInterceptionRecord({
    sessionId: "S1",
    capturedSessionId: "S1",
    identityBefore: { known: true, loaderId: "L-A" },
  });
  const completed = [];
  const box = await runInterceptedBoxRead({
    record,
    realSend: async () => ({ cx: 7, cy: 9 }),
    identityOf: () => ({ known: true, loaderId: "L-B" }),
    navigate: async () => {},
    navigateUrl: "http://127.0.0.2:1/child2",
    onCompleted: (done) => completed.push(done.identityAfter?.loaderId),
  });
  assert.deepEqual(box, { cx: 7, cy: 9 });
  assert.equal(record.entered, true);
  assert.equal(record.completed, true);
  assert.equal(record.fixtureError, null);
  assert.equal(record.identityBefore.loaderId, "L-A");
  assert.equal(record.identityAfter.loaderId, "L-B", "identity must be re-read after the navigation");
  assert.deepEqual(completed, ["L-B"], "the fired-equivalent callback runs only on a completed path");
});

test("a refresh failure is recorded as its own stage, not as a navigation failure", async () => {
  const record = createInterceptionRecord({ sessionId: "S1", capturedSessionId: "S1" });
  const error = await runInterceptedBoxRead({
    record,
    realSend: async () => ({ cx: 1, cy: 1 }),
    navigate: async () => {},
    refresh: () => {
      throw new Error("snapshot refused");
    },
  }).then(
    () => null,
    (e) => e,
  );
  assert.equal(error.stage, "refresh");
  assert.equal(record.fixtureStage, "refresh");
  assert.match(record.fixtureError, /snapshot refused/);
  assert.equal(record.entered, true);
});

test("routing ledger records session vs captured child for every box read", () => {
  const reads = [];
  noteBoxRouting(reads, { sessionId: "S1", capturedSessionId: "S1" });
  noteBoxRouting(reads, { sessionId: null, capturedSessionId: "S1" });
  noteBoxRouting(reads, { sessionId: "S2", capturedSessionId: "S1" });
  assert.deepEqual(
    reads.map((r) => r.routedToCapturedChild),
    [true, false, false],
    "routing is recorded per read so a mismatch is provable, not inferred",
  );
});
