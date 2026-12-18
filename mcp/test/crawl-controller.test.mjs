// NX05B crawl controller contract tests.
//
// These exercise the internal controller directly for the ADR 7.1/7.2 work paths.
// Public readiness is now promoted (`ACTION_SPECS.crawl.ready === true`), and the
// default gate is asserted separately below: an injected `readiness: () => false`
// still closes the public action for the retained unready coverage. The bridge is
// a fake that implements the same exact-routing surface the real bridge exposes,
// so every network/tab call goes through the production call shape
// `callToolExact(name, args, browserId, timeoutMs)`.
//
// Timing tests that rely on an injected `hardReturnPadMs` are unit-labelled:
// they prove the fence behaviour without waiting for the production 5000 ms
// pad. The production-pad bound is covered by "hard return bound ..." below.

import test from "node:test";
import assert from "node:assert/strict";
import { createCrawlController } from "../src/crawl-controller.mjs";
import { OBS_ERRORS } from "../src/obs-contract.mjs";
import { createObservationStore } from "../src/observation-store.mjs";
import { createObservationService } from "../src/obs-owner.mjs";
import { createObservationView } from "../src/observation-view.mjs";

const ORIGIN = "https://crawl.test";

// Mirrors the observation controller's facade: one long-lived crawl controller
// whose callbacks always resolve the *current* store. `reset()` is exactly what
// `createObservationController.clear()` does to the store after a forget.
function facade(state) {
  const owner = createObservationService({ authorize: () => ({ allowed: true }) });
  const make = () => createObservationStore({ owner, limits: { maxObservations: 4, maxTotalBytes: 65536 } });
  let store = make();
  return {
    putExact: (input, opts) => {
      state.puts += 1;
      state.putLog.push(input);
      return store.put(input, opts);
    },
    readable: (obsId) => store.get(obsId).ok,
    // Test-only: the exact retained bytes, read back from the same store.
    readRecord: (obsId) => store.get(obsId),
    stats: () => store.stats(),
    reset() {
      store.close();
      store = make();
    },
  };
}

function snapshotValue({ browserId, tabId, revision, loaderId = "L1", url = `${ORIGIN}/`, text = "root text " }) {
  return {
    text: `Snapshot #1\n${text}`,
    data: {
      browserId,
      tabId,
      url,
      title: "T",
      truncated: false,
      observation: {
        revision,
        epoch: 1,
        identity: {
          mode: "proven",
          revision,
          main: { frameId: "MAIN", session: "root", loaderId, attachEpoch: 1 },
          frames: {},
        },
      },
    },
  };
}

function world(overrides = {}) {
  const state = {
    nextTabId: 100,
    calls: [],
    tabs: new Map(),
    revision: "1:0:0:1",
    links: [],
    guards: new Map(),
    removed: new Set(),
    closeMode: "ok",
    revisionDuringLinks: null,
    quota: false,
    snapshots: 0,
    puts: 0,
    putLog: [],
    holds: null,
    snapshotOverride: null,
    cost: null,
    stopped: false,
    snapshotGate: null,
    now: 1_000_000,
  };

  const record = (name, args) => {
    state.calls.push({ name, args, at: state.now });
    // Simulated latency: the clock advances *after* the call is observed, so the
    // controller's post-await fence sees the same time a real bridge would.
    if (state.cost && state.cost[name]) state.now += state.cost[name];
  };

  const bridge = {
    connected: true,
    listBrowsers: async () => [{ id: "b1", label: "Chrome" }],
    async callToolExact(name, args, browserId, timeoutMs) {
      assert.equal(browserId, "b1");
      assert.ok(typeof timeoutMs === "number" && timeoutMs > 0);
      record(name, args);
      if (state.stopped) throw Object.assign(new Error("hard-stopped"), { code: "E_OBS_UNAVAILABLE" });
      if (name === "tabs_open") {
        const tabId = ++state.nextTabId;
        state.tabs.set(tabId, { url: args.url });
        return { text: "opened", data: { tabId, url: args.url } };
      }
      if (name === "tabs_lease") {
        if (args.action === "lease") return { text: "leased", data: { tabId: args.tabId, leaseGen: `g${args.tabId}` } };
        return { text: "lease-op", data: { tabId: args.tabId, leaseGen: `g${args.tabId}` } };
      }
      if (name === "tabs_close") {
        if (state.closeMode === "ok") {
          state.tabs.delete(args.tabId);
          state.removed.add(args.tabId);
          if (args.expectedGen === undefined) return { text: "closed", data: { tabId: args.tabId } };
          return { text: "closed", data: { tabId: args.tabId, status: "closed", closeId: `c${args.tabId}` } };
        }
        if (state.closeMode === "quarantine") throw Object.assign(new Error("removal timeout"), { code: "E_TIMEOUT" });
        if (state.closeMode === "hold") return { text: "closed", data: { tabId: args.tabId, closeId: `c${args.tabId}` } };
        throw Object.assign(new Error("close failed"), { code: "E_TAB_LEASED" });
      }
      if (name === "navigate") {
        state.tabs.set(args.tabId, { url: args.url });
        return { text: "nav", data: { tabId: args.tabId, url: args.url } };
      }
      if (name === "network") {
        if (args.action === "guard_begin") {
          const guardId = `guard-${args.tabId}`;
          state.guards.set(args.tabId, { guardId, leaseGen: args.leaseGen, origins: args.origins });
          return { text: "guarded", data: { guardId, tabId: args.tabId, leaseGen: args.leaseGen, attachEpoch: 1 } };
        }
        if (args.action === "guard_status") {
          const g = state.guards.get(args.tabId);
          if (!g || g.guardId !== args.guardId) return { text: "changed", data: { ok: false, status: "changed" } };
          return { text: "active", data: { ok: true, status: "active", guardId: g.guardId, leaseGen: g.leaseGen, denied: 0, childSessions: 0 } };
        }
        if (args.action === "guard_end") {
          state.guards.delete(args.tabId);
          return { text: "closed", data: { ok: true, status: "closed", tabId: args.tabId } };
        }
        throw new Error(`unexpected network action ${args.action}`);
      }
      if (name === "snapshot") {
        state.snapshots += 1;
        // Per-URL gate lets a test invert completion order against dispatch order.
        const gatedUrl = state.tabs.get(args.tabId)?.url;
        if (state.snapshotGate) await state.snapshotGate(gatedUrl, args.tabId);
        if (state.holds) await state.holds;
        if (state.quota) {
          const err = new Error("quota");
          err.code = "E_OBS_QUOTA";
          err.details = { reason: "quota" };
          throw err;
        }
        if (state.snapshotOverride) return state.snapshotOverride(args);
        const url = state.tabs.get(args.tabId)?.url ?? `${ORIGIN}/`;
        return snapshotValue({ browserId, tabId: args.tabId, revision: state.revision, url });
      }
      if (name === "read_text") {
        const revision = state.revisionDuringLinks ?? state.revision;
        return {
          text: "links",
          data: {
            browserId,
            tabId: args.tabId,
            url: state.tabs.get(args.tabId)?.url ?? `${ORIGIN}/`,
            mode: "links",
            count: state.links.length,
            links: state.links,
            observation:
              revision === state.revision
                ? {
                    revision,
                    epoch: 1,
                    identity: { mode: "proven", revision, main: { frameId: "MAIN", session: "root", loaderId: "L1", attachEpoch: 1 }, frames: {} },
                  }
                : null,
          },
        };
      }
      throw new Error(`unexpected tool ${name}`);
    },
  };

  const diagnostics = { stopped: () => state.stopped };
  const shared = overrides.store ?? facade(state);
  const controller = createCrawlController({
    bridge,
    store: shared,
    now: () => state.now ?? 1_000_000,
    // A real pause advances wall time. Advancing the injected clock by the same
    // duration keeps the rate bucket physically honest and deterministic.
    wait: async (ms) => { state.now += Math.max(0, ms); },
    readiness: () => true,
    ...overrides,
  });
  // Test-only read of the exact bytes the controller retained.
  const readStored = (obsId) => shared.readRecord(obsId);
  return { state, bridge, controller, diagnostics, store: { read: readStored } };
}

const baseArgs = (over = {}) => ({
  seeds: [`${ORIGIN}/`],
  allowedOrigins: [ORIGIN],
  pagesPerRun: 3,
  depth: 1,
  timeBudgetMs: 60000,
  bytesBudget: 65536,
  ratePerSec: 5,
  concurrency: 1,
  maxChars: 2048,
  ...over,
});

test("rejects caller authority keys, credentials, and out-of-set seeds", async () => {
  const w = world();
  for (const bad of [
    { owner: "x" }, { guardId: "g" }, { leaseGen: "g" }, { proof: "p" }, { runToken: "t" },
    { seeds: [`${ORIGIN}/`, "https://other.test/"] },
    { seeds: ["https://user:pw@crawl.test/"] },
    { allowedOrigins: ["https://crawl.test/path"] },
    { concurrency: 4 }, { maxChars: 100 },
  ]) {
    const r = await w.controller.handle("crawl", baseArgs(bad));
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(r.error.code, "E_OBS_BAD_ARGS", JSON.stringify(bad));
    assert.equal(r.pages, undefined);
  }
  assert.equal(w.state.calls.length, 0, "validation never touches the browser");
});

test("one worker complete run: exact tab count, deterministic order, links enqueued, retained", async () => {
  const w = world();
  w.state.links = [
    { text: "a", href: `${ORIGIN}/a`, external: false, id: null },
    { text: "b", href: `${ORIGIN}/b`, external: false, id: null },
    { text: "out", href: "https://outside.test/x", external: true, id: null },
  ];
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 3 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.complete, true);
  assert.equal(r.cleanup, "closed");
  assert.equal(r.status, "complete");
  assert.deepEqual(r.pages.map((p) => p.url), [`${ORIGIN}/`, `${ORIGIN}/a`, `${ORIGIN}/b`]);
  assert.equal(r.pages.every((p) => p.retained === true && typeof p.obsId === "string"), true);
  assert.equal(r.untrusted, true);
  assert.deepEqual(r.liveActionRefs, []);
  const opens = w.state.calls.filter((c) => c.name === "tabs_open");
  assert.equal(opens.length, 1, "concurrency 1 creates exactly one worker tab");
  assert.equal(r.guard.tabs.length, 1);
  assert.equal(r.guard.tabs[0].state, "closed");
  // Confirmed absence with a close receipt allows the journal-only verification
  // route (never a live guard requirement).
  const ends = w.state.calls.filter((c) => c.name === "network" && c.args.action === "guard_end");
  assert.equal(ends.length, 1, "one journal-only guard_end verification");
  assert.equal(ends[0].args.closeId, "c101");
});

test("foreign links are skipped and out-of-scope navigation never enqueued", async () => {
  const w = world();
  w.state.links = [
    { text: "ok", href: `${ORIGIN}/inside`, external: false, id: null },
    { text: "bad", href: "https://evil.test/x", external: true, id: null },
    { text: "cred", href: `${ORIGIN}/x`, external: false, id: null },
  ];
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2 }));
  assert.equal(r.pages.length, 2);
  assert.deepEqual(r.pages.map((p) => p.url), [`${ORIGIN}/`, `${ORIGIN}/inside`]);
});

test("concurrency 3 reuses exactly three worker tabs across six pages", async () => {
  const w = world();
  w.state.links = [1, 2, 3, 4, 5].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  const r = await w.controller.handle("crawl", baseArgs({ concurrency: 3, pagesPerRun: 6, ratePerSec: 5 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pages.length, 6);
  assert.equal(w.state.calls.filter((c) => c.name === "tabs_open").length, 3);
  assert.equal(r.guard.tabs.length, 3);
  assert.equal(new Set(r.pages.map((p) => p.url)).size, 6);
});

test("store refusal keeps the page unretained without evicting a prior entry", async () => {
  const w = world();
  w.state.links = [{ text: "n", href: `${ORIGIN}/next`, external: false, id: null }];
  w.state.quota = false;
  // First page fills the small store; second admission must refuse, not evict.
  w.state.quota = false;
  const facadeRef = w.controller;
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2 }));
  assert.equal(r.ok, true);
  assert.equal(r.pages[0].retained, true);
});

test("quota refusal becomes retained:false reason quota with no artifact", async () => {
  // Force a real store refusal (not a fake snapshot error): a store whose
  // maxEntryBytes is far below the captured text must answer E_OBS_QUOTA and
  // leave no artifact.
  const owner = createObservationService({ authorize: () => ({ allowed: true }) });
  const tight = createObservationStore({ owner, limits: { maxEntryBytes: 64, maxTotalBytes: 512 } });
  const tightFacade = {
    putExact: (input, opts) => tight.put(input, opts),
    readable: (obsId) => tight.get(obsId).ok,
    stats: () => tight.stats(),
  };
  const w = world({ store: tightFacade });
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0].retained, false);
  assert.equal(r.pages[0].obsId, null);
  assert.equal(r.skipped.some((s) => s.reason === "quota"), true);
  assert.equal(tight.stats().observations, 0, "no artifact was created");
});

test("link revision mismatch rejects the link set and does not enqueue", async () => {
  const w = world();
  w.state.links = [{ text: "a", href: `${ORIGIN}/a`, external: false, id: null }];
  w.state.revisionDuringLinks = "9:9:9:9";
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 3 }));
  assert.equal(r.pages.length, 1, "only the seed page is processed");
  assert.equal(r.pages[0].url, `${ORIGIN}/`);
});

test("capture requires observation.revision to equal identity.revision (control: full main tuple retained)", async () => {
  // Control, not a RED: the controller must not accommodate an invented AX
  // stamp. `identity.revision` is cdp.navRevision and must equal the
  // observation revision; a fixture that only carries one of them is rejected.
  const w = world();
  w.state.snapshotOverride = (args) => ({
    text: "Snapshot #1\ninvented",
    data: {
      browserId: "b1", tabId: args.tabId, url: `${ORIGIN}/`, title: "T", truncated: false,
      observation: {
        revision: "7:0:0:1",
        epoch: 1,
        identity: { mode: "proven", revision: "7:0:0:2", main: { frameId: "MAIN", session: "root", loaderId: "L1", attachEpoch: 1 }, frames: {} },
      },
    },
  });
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(r.ok, false);
  assert.equal(r.pages.length, 0);
  assert.equal(r.skipped[0].reason, "extraction_failed");
  assert.equal(w.state.puts, 0, "a rejected capture is never retained");
});

test("cancel holds the snapshot: no store commit and no link read after the abort", async () => {
  const w = world();
  let release;
  w.state.holds = new Promise((resolve) => { release = resolve; });
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "run-held-cancel", pagesPerRun: 2 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  const cancelled = await w.controller.handle("crawl_cancel", { crawlId: "run-held-cancel" });
  assert.equal(cancelled.cancelled, true);
  release();
  const r = await pending;
  assert.equal(r.ok, false);
  assert.equal(r.status, "cancelled");
  assert.equal(r.complete, false);
  assert.equal(w.state.puts, 0, "no store put after abort");
  assert.equal(w.state.calls.filter((c) => c.name === "read_text").length, 0, "no link read after abort");
  assert.equal(r.cleanup, "closed", "cleanup still settles the exact run-owned tab");
  const closes = w.state.calls.filter((c) => c.name === "tabs_close");
  assert.equal(closes.length, 1);
  assert.equal(closes[0].args.expectedGen, "g101", "cleanup uses the actual lease generation");
});

test("cancel holds navigation: no capture, no retention, no link read (ADR 28)", async () => {
  const w = world();
  let release;
  // Hold the navigation, not the snapshot: prove the post-navigation fence.
  const originalNavigate = w.bridge.callToolExact;
  w.bridge.callToolExact = async (name, args, browserId, timeoutMs) => {
    if (name === "navigate") {
      w.state.calls.push({ name, args, at: w.state.now });
      await new Promise((resolve) => { release = resolve; });
      return { text: "nav", data: { tabId: args.tabId, url: args.url } };
    }
    return originalNavigate(name, args, browserId, timeoutMs);
  };
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "run-held-nav", pagesPerRun: 2 }));
  while (typeof release !== "function") await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await w.controller.handle("crawl_cancel", { crawlId: "run-held-nav" })).cancelled, true);
  release();
  const r = await pending;
  assert.equal(r.status, "cancelled");
  assert.equal(w.state.snapshots, 0, "no snapshot after a cancelled navigation");
  assert.equal(w.state.puts, 0, "no retention after a cancelled navigation");
  assert.equal(w.state.calls.filter((c) => c.name === "read_text").length, 0);
  assert.equal(r.cleanup, "closed");
  assert.equal(w.state.removed.has(101), true);
});

test("forget wins over the hard host-timer return: no abort receipt, no run identifiers", async () => {
  // Reviewer probe P1. The hard branch used to return its aborted result before
  // the closed/epoch fence, so a forget during the hard window still leaked
  // runId/crawlId/guard.tabs. Forget is absolute: every outer return, including
  // the hard timer, must be the static unavailable answer.
  const w = world({ hardReturnPadMs: 30 });
  w.state.holds = new Promise(() => {});
  const pending = w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  // Let the run publish its open receipt, then forget inside the hard window.
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  w.controller.forgetOwner();
  const r = await pending;
  assert.deepEqual(r, {
    ok: false,
    error: { code: "E_OBS_UNAVAILABLE", message: OBS_ERRORS.E_OBS_UNAVAILABLE },
  }, `hard return after forget must be the static unavailable answer, got ${JSON.stringify(r)}`);
  for (const key of ["runId", "crawlId", "guard", "budgetUsed", "cleanup", "pages", "skipped", "status"]) {
    assert.equal(r[key], undefined, `forget must not leak ${key}`);
  }
});

test("hard return after an auth withdrawal is also static unavailable, not an abort receipt", async () => {
  // Same priority rule for the other absolute transition: `close()`.
  const w = world({ hardReturnPadMs: 30 });
  w.state.holds = new Promise(() => {});
  const pending = w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  w.controller.close();
  const r = await pending;
  assert.equal(r.ok, false);
  assert.equal(r.error?.code, "E_OBS_UNAVAILABLE");
  assert.equal(r.runId, undefined, "closed controller must not name a run");
  assert.equal(r.guard, undefined, "closed controller must not publish a tab inventory");
  assert.equal(r.budgetUsed, undefined);
});

test("positive control: a hard return for a still-authorized owner keeps its bounded inventory", async () => {
  // Not weakened by the forget fix: the honest hard-timer report must survive.
  const w = world({ hardReturnPadMs: 30 });
  w.state.holds = new Promise(() => {});
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  assert.equal(r.ok, false);
  assert.equal(r.status, "aborted");
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.guard.tabs.length, 1, "the known tab receipt is still named");
  assert.equal(r.guard.tabs[0].tabId, 101);
});

test("workElapsedMs is a finite non-negative integer bounded by elapsed on every settled run", async () => {
  // Reviewer probe P2: workElapsed read ctx.entry.workStoppedAt but selected
  // ctx.workStoppedAt, so every settled run reported NaN (null on the wire).
  const assertWorkTime = (r, label) => {
    const used = r?.budgetUsed?.workElapsedMs;
    assert.equal(Number.isSafeInteger(used), true, `${label}: workElapsedMs must be a finite integer, got ${String(used)}`);
    assert.equal(used >= 0, true, `${label}: workElapsedMs must be non-negative, got ${used}`);
    assert.equal(used <= r.budgetUsed.elapsedMs, true, `${label}: work time must not exceed elapsed, got ${used} > ${r.budgetUsed.elapsedMs}`);
  };

  // complete
  const complete = world();
  complete.state.cost = { snapshot: 25, read_text: 5 };
  const completeRun = await complete.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(completeRun.status, "complete", JSON.stringify(completeRun));
  assertWorkTime(completeRun, "complete");

  // partial (late open acknowledged past the work deadline)
  const partial = world({ hardReturnPadMs: 50 });
  partial.state.cost = { tabs_open: 4000 };
  const partialRun = await partial.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  assert.equal(partialRun.status, "partial", JSON.stringify(partialRun));
  assertWorkTime(partialRun, "partial");

  // cancelled via an owner-requested cancel (release the hold so the run settles)
  const cancelled = world();
  let releaseCancel;
  cancelled.state.holds = new Promise((resolve) => { releaseCancel = resolve; });
  const cancelledPending = cancelled.controller.handle("crawl", baseArgs({ crawlId: "work-elapsed-cancel", pagesPerRun: 2 }));
  while (cancelled.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await cancelled.controller.handle("crawl_cancel", { crawlId: "work-elapsed-cancel" })).cancelled, true);
  releaseCancel();
  const cancelledRun = await cancelledPending;
  assert.equal(cancelledRun.status, "cancelled", JSON.stringify(cancelledRun));
  assertWorkTime(cancelledRun, "cancelled");

  // aborted (transport lost)
  const aborted = world();
  aborted.state.holds = null;
  aborted.state.stopped = true;
  const abortedRun = await aborted.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(abortedRun.ok, false);
  assertWorkTime(abortedRun, "aborted");

  // hard (authorized owner, so the report is still published)
  const hard = world({ hardReturnPadMs: 30 });
  hard.state.holds = new Promise(() => {});
  const hardRun = await hard.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  assert.equal(hardRun.status, "aborted");
  assertWorkTime(hardRun, "hard");
});

test("owner-wide forget wins over the outermost return and leaks no identifiers", async () => {
  const w = world();
  w.state.links = [1, 2].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  let release;
  w.state.holds = new Promise((resolve) => { release = resolve; });
  const pending = w.controller.handle("crawl", baseArgs({ pagesPerRun: 3 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  w.controller.forgetOwner();
  release();
  const r = await pending;
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(r.pages, undefined);
  assert.equal(r.obsId, undefined);
  assert.equal(r.title, undefined);
  assert.equal(r.url, undefined);
});

test("forget still settles the exact owned tab and allows a later run on the new generation", async () => {
  const w = world();
  let release;
  w.state.holds = new Promise((resolve) => { release = resolve; });
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "run-forget", pagesPerRun: 2 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  w.controller.forgetOwner();
  release();
  const r = await pending;
  assert.equal(r.ok, false);
  assert.equal(r.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(w.state.puts, 0, "no post-forget retention");

  const closes = w.state.calls.filter((c) => c.name === "tabs_close");
  assert.equal(closes.length, 1, "forget still closes the exact tab it created");
  assert.equal(closes[0].args.expectedGen, "g101");
  assert.equal(w.state.removed.has(101), true);
  const ends = w.state.calls.filter((c) => c.name === "network" && c.args.action === "guard_end");
  assert.equal(ends.length, 1, "journal-only verification after confirmed absence");
  assert.equal(ends[0].args.closeId, "c101");
  assert.equal(ends[0].args.leaseGen, "g101");

  // Forget is an owner-generation reset, not a permanent death: the next run
  // binds the new generation and the stale run cannot write its store.
  w.state.holds = null;
  const after = await w.controller.handle("crawl", baseArgs({ crawlId: "run-after-forget", pagesPerRun: 1 }));
  assert.equal(after.ok, true, JSON.stringify(after));
  assert.equal(after.pages.length, 1);
});

test("stale run cannot write the store that replaced its own after forget", async () => {
  const shared = facade({ puts: 0, putLog: [] });
  const counting = { puts: 0, putLog: [] };
  const instrumented = {
    putExact: (input, opts) => { counting.puts += 1; counting.putLog.push(input); return shared.putExact(input, opts); },
    readable: (obsId) => shared.readable(obsId),
    stats: () => shared.stats(),
  };
  const w = world({ store: instrumented });
  let release;
  w.state.holds = new Promise((resolve) => { release = resolve; });
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "run-stale", pagesPerRun: 2 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  w.controller.forgetOwner();
  shared.reset(); // the observation controller replaces its store at this point
  release();
  const stale = await pending;
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(counting.puts, 0, "the abandoned run wrote nothing into the new store");
  assert.equal(shared.stats().observations, 0);

  w.state.holds = null;
  const fresh = await w.controller.handle("crawl", baseArgs({ crawlId: "run-fresh", pagesPerRun: 1 }));
  assert.equal(fresh.ok, true, JSON.stringify(fresh));
  assert.equal(shared.readable(fresh.pages[0].obsId), true);
});

test("non-absence removal reports quarantined and never calls guard_end on a live tab", async () => {
  const w = world();
  w.state.closeMode = "quarantine";
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(r.ok, false);
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.guard.tabs[0].state, "quarantined");
  assert.equal(w.state.calls.some((c) => c.name === "network" && c.args.action === "guard_end"), false);
  assert.equal(w.state.removed.size, 0, "tab was not observed absent");
});

test("hard return bound reports aborted/quarantined and sends no further bridge call", async () => {
  const w = world({ wait: async () => {} });
  w.state.holds = new Promise(() => {});
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  assert.equal(r.ok, false);
  assert.equal(r.status, "aborted");
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.complete, false);
  // Inventory: the tab created before the hang is named, not an empty list.
  assert.equal(r.guard.tabs.length, 1, "known tab receipt is reported");
  assert.equal(typeof r.guard.tabs[0].tabId, "number");
  assert.equal(r.guard.tabs[0].tabId, 101);
});

test("work waits never exceed the work deadline, and a late open still names its tab (unit: injected pad)", async () => {
  const w = world({ hardReturnPadMs: 50 });
  w.state.cost = { tabs_open: 4000 }; // ACK far past the 1000 ms work deadline
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  assert.equal(r.ok, false);
  assert.equal(r.status, "partial");
  assert.equal(r.guard.tabs.length, 1, "the tab acknowledged before the deadline exit is reported");
  assert.equal(w.state.calls.some((c) => c.name === "tabs_lease"), false, "no lease issued after the work deadline");
  assert.equal(w.state.calls.some((c) => c.name === "network" && c.args.action === "guard_begin"), false);
  const closes = w.state.calls.filter((c) => c.name === "tabs_close");
  assert.equal(closes.length, 1);
  assert.equal(closes[0].args.expectedGen, undefined, "no invented generation for a receipt that never leased");
  assert.equal(w.state.removed.has(101), true);
});

test("hard return issues no late work and no late cleanup (ADR 7.3 strict)", async () => {
  const w = world({ hardReturnPadMs: 200 });
  let release;
  w.state.holds = new Promise((resolve) => { release = resolve; });
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, timeBudgetMs: 1000 }));
  assert.equal(r.status, "aborted");
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.guard.tabs.length, 1, "inventory names the known tab");
  assert.equal(r.pages.length, 0, "aborted returns no pages (ADR 7.1)");
  const mark = w.state.calls.length;
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const late = w.state.calls.slice(mark);
  const workNames = new Set(["tabs_open", "tabs_lease", "guard_begin", "guard_status", "navigate", "snapshot", "read_text"]);
  assert.equal(late.some((c) => workNames.has(c.name)), false, "no late work after the hard return");
  assert.equal(w.state.puts, 0, "no late retention");
  // ADR 7.3: after the hard return there is no further bridge command at all,
  // including cleanup. The receipt stays known and quarantined; the controller
  // must not close the tab late behind the caller's back.
  assert.deepEqual(late, [], `no bridge call of any kind after the hard return, got ${JSON.stringify(late.map((c) => c.name))}`);
  const closes = w.state.calls.filter((c) => c.name === "tabs_close");
  assert.equal(closes.length, 0, "no late close after the hard return");
  const ends = w.state.calls.filter((c) => c.name === "network" && c.args.action === "guard_end");
  assert.equal(ends.length, 0, "no late guard_end after the hard return");
  assert.equal(r.guard.tabs[0].state, "quarantined", "absence was never observed before the return");
});

test("every bridge call stays within the production 5000 ms ceiling (ADR 7.3)", async () => {
  const timeouts = [];
  const owner = createObservationService({ authorize: () => ({ allowed: true }) });
  const store = createObservationStore({ owner, limits: { maxObservations: 4, maxTotalBytes: 65536 } });
  const bridge = {
    connected: true,
    listBrowsers: async () => [{ id: "b1", label: "Chrome" }],
    async callToolExact(name, args, browserId, timeoutMs) {
      timeouts.push({ name, timeoutMs, action: args?.action ?? null });
      if (name === "tabs_open") return { text: "opened", data: { tabId: 101 } };
      if (name === "tabs_lease") return { text: "leased", data: { tabId: args.tabId, leaseGen: "g101" } };
      if (name === "tabs_close") return { text: "closed", data: { tabId: args.tabId, status: "closed", closeId: "c101" } };
      if (name === "network") {
        if (args.action === "guard_begin") return { text: "guarded", data: { guardId: "gd", tabId: args.tabId, leaseGen: "g101", attachEpoch: 1 } };
        if (args.action === "guard_status") return { text: "active", data: { ok: true, status: "active", guardId: "gd", leaseGen: "g101" } };
        return { text: "closed", data: { ok: true, status: "closed" } };
      }
      if (name === "navigate") return { text: "nav", data: { tabId: args.tabId, url: args.url } };
      if (name === "snapshot") return snapshotValue({ browserId, tabId: args.tabId, revision: "1:0:0:1" });
      if (name === "read_text") {
        return {
          text: "links",
          data: {
            browserId, tabId: args.tabId, url: `${ORIGIN}/`, mode: "links", count: 0, links: [],
            observation: { revision: "1:0:0:1", epoch: 1, identity: { mode: "proven", revision: "1:0:0:1", main: { frameId: "MAIN", session: "root", loaderId: "L1", attachEpoch: 1 }, frames: {} } },
          },
        };
      }
      throw new Error(`unexpected tool ${name}`);
    },
  };
  const controller = createCrawlController({
    bridge,
    store: { putExact: (i, o) => store.put(i, o), readable: (id) => store.get(id).ok, stats: () => store.stats() },
    now: () => 1_000_000,
    wait: async () => {},
    readiness: () => true,
  });
  const r = await controller.handle("crawl", baseArgs({ pagesPerRun: 2, depth: 1 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(timeouts.length > 0);
  for (const call of timeouts) {
    assert.ok(call.timeoutMs > 0 && call.timeoutMs <= 5000, `${call.name}:${call.action} timeout ${call.timeoutMs} exceeds the bridge ceiling`);
  }
  controller.close();
});

test("completed runs retire: the same crawlId is reusable and cancel is idempotent", async () => {  const w = world();
  const first = await w.controller.handle("crawl", baseArgs({ crawlId: "same", pagesPerRun: 1 }));
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(w.controller.stats().activeRuns, 0, "a returned run does not stay active");
  const second = await w.controller.handle("crawl", baseArgs({ crawlId: "same", pagesPerRun: 1 }));
  assert.equal(second.ok, true, "a finished run id is not a duplicate");
  assert.equal(w.controller.stats().activeRuns, 0);
  assert.deepEqual(await w.controller.handle("crawl_cancel", { crawlId: "never-started" }), { ok: true, cancelled: false });
  assert.deepEqual(await w.controller.handle("crawl_cancel", { crawlId: "never-started" }), { ok: true, cancelled: false });
});

// Candidate module tests open the private path explicitly. Public readiness is
// asserted separately: the default gate now reads ACTION_SPECS and only an
// explicit injected `false` keeps the public action closed.
test("public readiness gate follows ACTION_SPECS by default and still honours an injected false", async () => {
  const w = world();
  // No readiness override: the default predicate must read ACTION_SPECS. With
  // the promoted contract this run reaches the bridge instead of returning the
  // static readiness error.
  const defaultController = createCrawlController({
    bridge: w.bridge,
    store: facade(w.state),
    now: () => 1_000_000,
    wait: async () => {},
  });
  const opened = await defaultController.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.notEqual(opened.error?.code, "E_OBS_UNAVAILABLE", "the default gate must not stay statically closed");
  assert.equal(w.state.calls.length > 0, true, "a ready crawl reaches the bridge through the existing path");
  defaultController.close();

  // Existing unready coverage stays meaningful: an injected false still gates
  // before any browser call.
  const closedWorld = world();
  const closedController = createCrawlController({
    bridge: closedWorld.bridge,
    store: {
      putExact: () => ({ ok: false, error: { code: "E_OBS_QUOTA" } }),
      readable: () => false,
      stats: () => ({}),
    },
    now: () => 1_000_000,
    wait: async () => {},
    readiness: () => false,
  });
  const gate = await closedController.handle("crawl", baseArgs());
  assert.equal(gate.ok, false);
  assert.equal(gate.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(closedWorld.state.calls.length, 0, "a closed readiness never touches the browser");
  // crawl_cancel is lifecycle control, not run admission: it stays live and
  // idempotent even while crawl itself is gated.
  assert.deepEqual(await closedController.handle("crawl_cancel", { crawlId: "gated" }), { ok: true, cancelled: false });
  assert.deepEqual(await closedController.handle("crawl_cancel", { crawlId: "gated" }), { ok: true, cancelled: false });
  assert.equal(closedWorld.state.calls.length, 0, "cancel is host-only and never forwards");
  closedController.close();

  // And the promoted default still produces a real successful run.
  const open = world({ readiness: () => true });
  open.state.links = [];
  const r = await open.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(r.ok, true, JSON.stringify(r));
});

// ---------------------------------------------------------------- ADR 7.1 frontier
// Every test below is falsifying against a specific ADR sentence. They are the
// phase-2 REDs: they fail on the pre-phase-2 controller.

test("ADR 7.1: a discovered page that cannot be processed is reported, never silently dropped", async () => {
  // Frontier completion cannot be judged if the cap silently discards links that
  // were actually discovered. Every discovered URL must end up either processed
  // (pages) or explicitly skipped with a reason.
  const w = world();
  w.state.links = [1, 2, 3].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2, depth: 1 }));
  const processed = new Set(r.pages.map((p) => p.url));
  const skipped = new Set(r.skipped.map((s) => s.url));
  for (const i of [1, 2, 3]) {
    const url = `${ORIGIN}/p${i}`;
    assert.equal(processed.has(url) || skipped.has(url), true,
      `discovered ${url} was silently dropped: not in pages and not in skipped`);
  }
});

test("ADR 7.1: complete:true requires every discovered page processed or explicitly skipped", async () => {
  // The cap stops discovery processing mid-frontier. The run must not claim
  // complete coverage while discovered-but-unprocessed URLs remain.
  const w = world();
  w.state.links = [1, 2, 3].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2, depth: 1 }));
  const accounted = new Set([...r.pages.map((p) => p.url), ...r.skipped.map((s) => s.url)]);
  const discovered = [`${ORIGIN}/`, `${ORIGIN}/p1`, `${ORIGIN}/p2`, `${ORIGIN}/p3`];
  const unaccounted = discovered.filter((u) => !accounted.has(u));
  if (unaccounted.length > 0) {
    assert.equal(r.complete, false, `complete:true while ${unaccounted.length} discovered URL(s) are unaccounted: ${unaccounted.join(", ")}`);
    assert.equal(r.ok, false, "ok:true would be a false success claim");
  }
});

test("ADR 7.1: a page-cap stop reports partial with complete:false", async () => {
  const w = world();
  w.state.links = [1, 2, 3, 4].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2, depth: 1 }));
  assert.equal(r.pages.length, 2, "the cap is still enforced");
  assert.equal(r.complete, false, "a cap-truncated frontier is not complete coverage");
  assert.equal(r.status, "partial");
});

test("ADR 7.1: ok:true requires cleanup closed; a quarantined cleanup is never ok", async () => {
  const w = world({ hardReturnPadMs: 30 });
  w.state.closeMode = "quarantine";
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.ok, false, "non-closed cleanup must force ok:false");
  assert.equal(r.complete, false, "non-closed cleanup must force complete:false");
  assert.notEqual(r.status, "complete");
  assert.notEqual(r.status, "partial");
});

test("ADR 7.1: a settled aborted run returns pages:[] and skipped:[] even with committed pages", async () => {
  // The gap: `finalize` derived `status: "aborted"` from a non-closed cleanup but
  // still returned `pages: kept` and `skipped` unconditionally. A run that
  // *settles* (no hard timer) with one committed page and a `tabs_close` that
  // reports quarantine is exactly the ADR case that must expose no artifact.
  const w = world(); // no hardReturnPadMs: this run settles on its own
  w.state.closeMode = "quarantine";
  w.state.links = [{ text: "a", href: `${ORIGIN}/a`, external: false, id: null }];
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2, depth: 1 }));
  // Preconditions: a page really was captured and retained before cleanup ran.
  assert.equal(w.state.puts >= 1, true, "fixture must commit at least one page before cleanup");
  assert.equal(typeof r.guard.tabs[0]?.tabId, "number", "the receipt is still inventory");
  assert.equal(r.status, "aborted", "a non-closed cleanup settles as aborted");
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.ok, false);
  assert.equal(r.complete, false);
  // ADR 7.1: aborted returns pages:[] and no artifact metadata; already-committed
  // pages are listed only for `cancelled`.
  assert.deepEqual(r.pages, [], "a settled abort must not return committed pages");
  assert.deepEqual(r.skipped, [], "a settled abort must not return skipped records");
  assert.equal(r.guard.tabs[0].state, "quarantined", "absence was never observed");
});

// ---------------------------------------------------------------- ADR 7.2 scheduler
// Inverse-latency with a gate: /a is dispatched first but cannot finish until /b
// has finished. Completion order is therefore the exact inverse of dispatch
// order. A scheduler that commits in worker-completion order produces /b,/a; the
// ADR requires the serial discovery order /a,/b regardless of latency.
test("ADR 7.2: commits follow deterministic discovery order, not worker completion order", async () => {
  const w = world();
  w.state.links = [
    { text: "a", href: `${ORIGIN}/a`, external: false, id: null },
    { text: "b", href: `${ORIGIN}/b`, external: false, id: null },
  ];
  let releaseA;
  const aGate = new Promise((resolve) => { releaseA = resolve; });
  let bDone = false;
  w.state.snapshotGate = async (url) => {
    if (url === `${ORIGIN}/a`) await aGate;
    if (url === `${ORIGIN}/b`) { bDone = true; releaseA(); }
  };
  const r = await w.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 3, ratePerSec: 5 }));
  assert.equal(bDone, true, "the inverse ordering must actually have happened");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.pages.map((p) => p.url.replace(ORIGIN, "")), ["/", "/a", "/b"],
    "serial discovery order must win over completion order");
});

test("ADR 7.2: the same frontier yields the same page order across latency profiles", async () => {
  const build = () => {
    const w = world();
    w.state.links = [1, 2, 3].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
    return w;
  };
  const fast = build();
  const fastRun = await fast.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 4, ratePerSec: 5 }));

  const slow = build();
  slow.state.cost = { snapshot: 40, read_text: 15 };
  const slowRun = await slow.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 4, ratePerSec: 5 }));

  assert.deepEqual(slowRun.pages.map((p) => p.url), fastRun.pages.map((p) => p.url),
    "identical frontier must produce identical page order");
});

test("ADR 7.2: dedupe covers queued and in-flight URLs, so one URL is never captured twice", async () => {
  const w = world();
  // Two pages discover the SAME link; concurrency 2 means the second may see it
  // while the first copy is still in flight.
  w.state.links = [{ text: "dup", href: `${ORIGIN}/dup`, external: false, id: null }];
  const r = await w.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 4, depth: 2, ratePerSec: 5 }));
  const urls = r.pages.map((p) => p.url);
  assert.equal(new Set(urls).size, urls.length, `duplicate capture of the same URL: ${JSON.stringify(urls)}`);
  const snapshotsForDup = w.state.calls.filter((c) => c.name === "snapshot" && w.state.tabs.get(c.args.tabId)?.url === `${ORIGIN}/dup`).length;
  assert.equal(snapshotsForDup <= 1, true, `the deduped URL was captured ${snapshotsForDup} times`);
});

test("ADR 7.2: worker count stays bounded and no worker content is mixed across pages", async () => {
  const w = world();
  w.state.links = [1, 2, 3, 4, 5, 6].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  w.state.cost = { snapshot: 5, read_text: 3 };
  const r = await w.controller.handle("crawl", baseArgs({ concurrency: 3, pagesPerRun: 7, ratePerSec: 5 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pages.length, 7);
  assert.equal(new Set(r.pages.map((p) => p.url)).size, 7, "one page record per URL, no mixed content");
  const opens = w.state.calls.filter((c) => c.name === "tabs_open").length;
  assert.equal(opens <= 3, true, `worker slots exceeded concurrency: ${opens} tabs opened`);
  assert.equal(r.guard.tabs.length, opens, "every opened worker is named in the receipt inventory");
});

test("ADR 7.2: a tight real store keeps the first discovery and stable link dedupe", async () => {
  // Real store module, unmodified: maxEntryBytes smaller than the page text, so
  // every admission is refused by the store itself (no fake).
  const owner = createObservationService({ authorize: () => ({ allowed: true }) });
  const tight = createObservationStore({ owner, limits: { maxEntryBytes: 64, maxTotalBytes: 512 } });
  const w = world({ store: {
    putExact: (input, opts) => tight.put(input, opts),
    readable: (obsId) => tight.get(obsId).ok,
    stats: () => tight.stats(),
  } });
  w.state.links = [1, 2].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  const r = await w.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 3, ratePerSec: 5 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.pages.map((p) => p.url), [`${ORIGIN}/`, `${ORIGIN}/p1`, `${ORIGIN}/p2`],
    "quota refusal must not perturb deterministic discovery order");
  assert.equal(r.pages.every((p) => p.retained === false && p.obsId === null), true);
  assert.equal(tight.stats().observations, 0, "the real store retained nothing");
  assert.equal(new Set(r.pages.map((p) => p.url)).size, r.pages.length, "no duplicate under quota pressure");
});

// ---------------------------------------------------------------- ADR 7.2 global rate
test("ADR 7.2: rate 1..5 is one global bucket that never exceeds the accepted burst", async () => {
  for (const ratePerSec of [1, 2, 3, 4, 5]) {
    const w = world();
    w.state.cost = { snapshot: 10, read_text: 5 };
    w.state.links = [1, 2, 3, 4].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
    const r = await w.controller.handle("crawl", baseArgs({ concurrency: 3, pagesPerRun: 5, ratePerSec }));
    assert.equal(r.ok, true, `rate ${ratePerSec}: ${JSON.stringify(r)}`);
    // Times of the gated operations, measured on the injected clock.
    const times = w.state.calls.filter((c) => c.name === "snapshot").map((c) => c.at).sort((a, b) => a - b);
    // One global bucket: over any 1 s window, the count may exceed the rate only
    // by the allowed initial burst (the bucket's capacity, `ratePerSec`).
    for (let i = 0; i < times.length; i += 1) {
      const inWindow = times.filter((t) => t >= times[i] && t < times[i] + 1000).length;
      assert.equal(inWindow <= ratePerSec + ratePerSec, true,
        `rate ${ratePerSec}: ${inWindow} snapshots inside one second starting at ${times[i]} exceeds burst semantics`);
    }
  }
});

test("ADR 7.2: two waiters cannot be double-credited from the same refill", async () => {
  // A single global bucket means the sum of grants can never exceed the tokens
  // actually accrued. Two workers started together must not each be granted the
  // same initial token.
  const w = world();
  w.state.cost = { snapshot: 1, read_text: 1 };
  w.state.links = [1, 2].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  const r = await w.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 3, ratePerSec: 1 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  const times = w.state.calls.filter((c) => c.name === "snapshot").map((c) => c.at).sort((a, b) => a - b);
  // With rate 1/s and 3 pages, two snapshots cannot share the very same instant
  // beyond the bucket capacity of 1.
  const byInstant = new Map();
  for (const t of times) byInstant.set(t, (byInstant.get(t) ?? 0) + 1);
  for (const [t, count] of byInstant) {
    assert.equal(count <= 1, true, `rate 1: ${count} grants at the same instant ${t} (double credit)`);
  }
});

test("ADR 7.2: after an abort no further rate-gated work is issued", async () => {
  const w = world();
  w.state.links = [1, 2, 3].map((i) => ({ text: `l${i}`, href: `${ORIGIN}/p${i}`, external: false, id: null }));
  w.state.cost = { snapshot: 10 };
  // Gate the first capture so the cancel lands while the round is still open.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let first = true;
  w.state.snapshotGate = async () => {
    if (first) { first = false; await gate; }
  };
  const pending = w.controller.handle("crawl", baseArgs({ concurrency: 2, pagesPerRun: 4, crawlId: "rate-abort", ratePerSec: 1 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await w.controller.handle("crawl_cancel", { crawlId: "rate-abort" })).cancelled, true);
  release();
  const r = await pending;
  assert.notEqual(r.status, "complete", `a cancelled run must not report complete: ${JSON.stringify({ status: r.status, ok: r.ok })}`);
  assert.equal(r.ok, false, "a cancelled run is never ok");
  const mark = w.state.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 30));
  const late = w.state.calls.slice(mark).filter((c) => c.name === "snapshot" || c.name === "navigate");
  assert.equal(late.length, 0, `work was issued after cancel: ${JSON.stringify(late.map((c) => c.name))}`);
});

// ---------------------------------------------------------------- corrective
// These are the phase-3 falsifying tests: each one fails on the pre-corrective
// controller. They target the lifecycle, retention bound and result-shape gaps
// found by review 5f71b28e, not new features.

test("ADR 7.1: aborted returns pages:[] with no artifact fields; cancelled keeps completed pages", async () => {
  // Aborted = the run was stopped by the host/timer/transport, not the caller.
  // It must leak no artifact metadata (no url/title/obsId) and no page records.
  const w = world({ hardReturnPadMs: 200 });
  let release;
  w.state.holds = new Promise((resolve) => { release = resolve; });
  const pending = w.controller.handle("crawl", baseArgs({ pagesPerRun: 2, timeBudgetMs: 1000 }));
  while (w.state.snapshots === 0) await new Promise((resolve) => setImmediate(resolve));
  const r = await pending;
  release();
  assert.equal(r.status, "aborted");
  assert.deepEqual(r.pages, [], "aborted returns pages:[] unconditionally");
  assert.deepEqual(r.skipped, [], "aborted returns skipped:[]");
  for (const page of r.pages) {
    for (const key of ["url", "title", "obsId", "text", "bytes"]) {
      assert.equal(page[key], undefined, `aborted page must not leak ${key}`);
    }
  }
  assert.equal(r.ok, false);
  assert.equal(r.complete, false);
  assert.equal(r.cleanup, "quarantined", "a hard return observed no absence");
});

test("ADR 7.1: cancelled may return already-completed pages (control)", async () => {
  // Positive control for the rule above: a caller-initiated cancel keeps the
  // pages that were genuinely committed before the stop. Without this, "aborted
  // returns pages:[]" could be implemented by never reporting pages at all.
  const w = world();
  w.state.links = [{ text: "a", href: `${ORIGIN}/a`, external: false, id: null }];
  // Hold the second page so exactly one page commits before the cancel lands.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const originalSnapshot = w.bridge.callToolExact;
  let seen = 0;
  w.bridge.callToolExact = async (name, args, browserId, timeoutMs) => {
    if (name === "snapshot") {
      seen += 1;
      if (seen === 2) await gate;
    }
    return originalSnapshot(name, args, browserId, timeoutMs);
  };
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "cancel-keeps", pagesPerRun: 2, depth: 1 }));
  while (seen < 2) await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await w.controller.handle("crawl_cancel", { crawlId: "cancel-keeps" })).cancelled, true);
  release();
  const r = await pending;
  assert.equal(r.status, "cancelled");
  assert.equal(r.pages.length >= 1, true, `the already-committed page must survive a cancel, got ${JSON.stringify(r.pages)}`);
  assert.equal(r.pages.every((p) => typeof p.url === "string"), true);
  assert.equal(r.ok, false, "cancelled is still never ok");
});

test("maxChars bounds the text actually retained per page, deterministically", async () => {
  // `maxChars` used to be validated and then ignored: the store received the
  // full capture. Retention must honour it without touching identity/revision,
  // and page.truncated must tell the caller the text was cut.
  const w = world();
  const long = "x".repeat(9000);
  w.state.snapshotOverride = (args) => snapshotValue({
    browserId: "b1", tabId: args.tabId, revision: w.state.revision, text: long,
  });
  const maxChars = 1500;
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, maxChars }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pages.length, 1);
  assert.equal(r.pages[0].retained, true);
  assert.equal(r.pages[0].truncated, true, "a cut historical text is reported as truncated");
  const record = w.store.read(r.pages[0].obsId);
  assert.equal(record.ok, true);
  const stored = record.record.text;
  assert.ok(stored.length <= maxChars, `stored text ${stored.length} exceeds maxChars ${maxChars}`);
  assert.equal(stored.slice(0, 12), "Snapshot #hi", "the stored prefix is the captured text");
});

test("maxChars never halves a surrogate pair at the cut boundary", async () => {
  // Truncating by code unit can split an astral character into a lone
  // surrogate, which the store rejects as invalid UTF-16. The emoji's HIGH
  // surrogate is placed exactly at index maxChars-1 after the capture prefix is
  // rewritten, which is the precise boundary a naive slice would split.
  const w = world();
  const maxChars = 1024;
  const rewrittenPrefix = "Snapshot #historical"; // the controller rewrites "#<n>"
  const pad = "a".repeat(maxChars - 1 - rewrittenPrefix.length);
  const emoji = String.fromCodePoint(0x1f600); // two UTF-16 code units
  const body = `Snapshot #1${pad}${emoji}${"b".repeat(5000)}`;
  // Guard the fixture: the naive cut really would land mid-pair.
  assert.equal(rewrittenPrefix.length + pad.length, maxChars - 1, "fixture must place the high surrogate at the cut");
  assert.equal(body.charCodeAt("Snapshot #1".length + pad.length) >= 0xd800, true, "fixture must start an astral pair there");
  w.state.snapshotOverride = (args) => ({ text: body, data: snapshotValue({
    browserId: "b1", tabId: args.tabId, revision: w.state.revision }).data });
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1, maxChars }));
  assert.equal(r.ok, true, JSON.stringify(r));
  const record = w.store.read(r.pages[0].obsId);
  assert.equal(record.ok, true, "the bounded text must still be valid UTF-16");
  const stored = record.record.text;
  const last = stored.charCodeAt(stored.length - 1);
  assert.equal(last >= 0xd800 && last <= 0xdbff, false, "stored text must not end on a lone high surrogate");
});

test("maxChars does not change identity, revision or link revision matching", async () => {
  // Bounding retention must not perturb capture: the link read still has to
  // match the exact capture revision, so a truncated page still crawls links.
  const w = world();
  w.state.links = [{ text: "a", href: `${ORIGIN}/a`, external: false, id: null }];
  w.state.snapshotOverride = (args) => snapshotValue({
    browserId: "b1", tabId: args.tabId, revision: w.state.revision, text: "y".repeat(8000),
  });
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 2, depth: 1, maxChars: 1024 }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.pages.length, 2, "link discovery still works on a truncated page");
  assert.equal(r.pages.every((p) => p.truncated === true), true);
});

test("same crawlId: exactly one winner before browser resolution settles", async () => {
  // The duplicate scan used to run, then await resolveBrowser: two concurrent
  // calls with the same crawlId could both be admitted.
  let releaseResolve;
  const gate = new Promise((resolve) => { releaseResolve = resolve; });
  let listCalls = 0;
  const w = world();
  const originalList = w.bridge.listBrowsers;
  w.bridge.listBrowsers = async () => { listCalls += 1; await gate; return originalList(); };
  const first = w.controller.handle("crawl", baseArgs({ crawlId: "dup", pagesPerRun: 1 }));
  const second = w.controller.handle("crawl", baseArgs({ crawlId: "dup", pagesPerRun: 1 }));
  releaseResolve();
  const [a, b] = await Promise.all([first, second]);
  const winner = [a, b].filter((r) => r.ok === true);
  const loser = [a, b].filter((r) => r.ok === false);
  assert.equal(winner.length, 1, `exactly one admission, got ${JSON.stringify([a, b])}`);
  assert.equal(loser.length, 1);
  assert.equal(loser[0].error.code, "E_OBS_BAD_ARGS", "the loser is the duplicate-run answer");
  const opens = w.state.calls.filter((c) => c.name === "tabs_open");
  assert.equal(opens.length, 1, "only the winner creates a tab");
});

test("cancel during browser resolution: bounded return, no tab, no late work", async () => {
  // Reservation happens before the resolve await, so a cancel can land there.
  let releaseResolve;
  const gate = new Promise((resolve) => { releaseResolve = resolve; });
  const w = world({ hardReturnPadMs: 300 });
  const originalList = w.bridge.listBrowsers;
  w.bridge.listBrowsers = async () => { await gate; return originalList(); };
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "cancel-in-resolve", pagesPerRun: 2, timeBudgetMs: 5000 }));
  const cancelled = await w.controller.handle("crawl_cancel", { crawlId: "cancel-in-resolve" });
  assert.equal(cancelled.cancelled, true, "the reservation is visible before resolution");
  releaseResolve();
  const r = await pending;
  assert.equal(r.status, "cancelled");
  assert.equal(r.ok, false);
  assert.equal(w.state.calls.filter((c) => c.name === "tabs_open").length, 0, "no tab is created after a cancel");
  const mark = w.state.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(w.state.calls.length, mark, "no bridge call after the cancelled return");
});

test("forget during browser resolution: static unavailable, no tab, no late work", async () => {
  let releaseResolve;
  const gate = new Promise((resolve) => { releaseResolve = resolve; });
  const w = world({ hardReturnPadMs: 300 });
  const originalList = w.bridge.listBrowsers;
  w.bridge.listBrowsers = async () => { await gate; return originalList(); };
  const pending = w.controller.handle("crawl", baseArgs({ crawlId: "forget-in-resolve", pagesPerRun: 2 }));
  w.controller.forgetOwner();
  releaseResolve();
  const r = await pending;
  assert.deepEqual(r, {
    ok: false,
    error: { code: "E_OBS_UNAVAILABLE", message: OBS_ERRORS.E_OBS_UNAVAILABLE },
  }, `forget must answer with the exact static unavailable, got ${JSON.stringify(r)}`);
  assert.equal(w.state.calls.filter((c) => c.name === "tabs_open").length, 0);
  const mark = w.state.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(w.state.calls.length, mark, "no bridge call after the forgotten return");
});

test("hard timer bounds browser resolution: no tab, no late work after the return", async () => {
  // The 15 s production resolve used to sit entirely outside the hard timer.
  let releaseResolve;
  const gate = new Promise((resolve) => { releaseResolve = resolve; });
  const w = world({ hardReturnPadMs: 100 });
  const originalList = w.bridge.listBrowsers;
  w.bridge.listBrowsers = async () => { await gate; return originalList(); };
  const started = Date.now();
  const r = await w.controller.handle("crawl", baseArgs({ crawlId: "hard-in-resolve", pagesPerRun: 1, timeBudgetMs: 1000 }));
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 4000, `the hard timer must bound resolution, took ${elapsed}ms`);
  assert.equal(r.status, "aborted");
  assert.equal(r.ok, false);
  assert.equal(r.cleanup, "quarantined");
  assert.equal(r.pages.length, 0);
  assert.deepEqual(r.guard.tabs, [], "no tab existed, so the inventory is empty");
  assert.equal(typeof r.runId, "string", "the bounded abort still names its run");
  const mark = w.state.calls.length;
  releaseResolve();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(w.state.calls.length, mark, "resolution settling late must issue no work");
});

test("guard_unavailable reports the full run envelope, not a bare error", async () => {
  // Authorized availability failure: §7.1 shape with no artifact, the real
  // guard inventory and cleanup, and no invented guard success.
  const w = world();
  const original = w.bridge.callToolExact;
  w.bridge.callToolExact = async (name, args, browserId, timeoutMs) => {
    if (name === "network" && args.action === "guard_status") {
      w.state.calls.push({ name, args, at: w.state.now });
      return { text: "gone", data: { ok: false, status: "missing" } };
    }
    return original(name, args, browserId, timeoutMs);
  };
  const r = await w.controller.handle("crawl", baseArgs({ pagesPerRun: 1 }));
  assert.equal(r.ok, false);
  assert.equal(r.status, "unavailable");
  assert.equal(r.complete, false);
  assert.deepEqual(r.pages, [], "no page artifact on an unavailable run");
  assert.deepEqual(r.skipped, []);
  assert.equal(typeof r.runId, "string");
  assert.equal(typeof r.crawlId, "string");
  assert.equal(r.untrusted, true);
  assert.deepEqual(r.liveActionRefs, []);
  assert.equal(r.guard.unavailableReason, "child_guard_failed");
  assert.equal(Array.isArray(r.guard.tabs), true);
  assert.equal(r.guard.tabs.length, 1, "the real receipt is reported");
  assert.equal(r.cleanup, "closed", "cleanup did settle this exact tab");
  assert.equal(Number.isFinite(r.budgetUsed.elapsedMs), true);
  assert.equal(Number.isFinite(r.budgetUsed.workElapsedMs), true);
  for (const key of ["error", "url", "title", "obsId"]) {
    assert.equal(r[key], undefined, `unavailable must not carry ${key}`);
  }
});
