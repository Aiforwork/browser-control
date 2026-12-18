// test/unit/br17-cache-freshness.test.mjs
// Measurement tests for BR17: cache browser-call savings & freshness cost.
// Proves by exact count that cache hits execute >=1 capture (0 CDP call savings).

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { SnapshotStore } from "../../lib/refs.js";
import { registerTools } from "../../lib/tools.js";
import { createObservationController } from "../../mcp/src/observation-controller.mjs";

function setupHarness({ clock = () => 1000 } = {}) {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Test page", url: "https://example.test/", active: true, windowId: 1 }],
  });
  const manager = new CdpManager({ callTimeoutMs: 500 });
  manager.init();

  const cdpCalls = [];
  const raw = manager.rawSend.bind(manager);
  let axTreeNodes = [
    { role: "RootWebArea", name: "Document" },
    { role: "main", parent: 0 },
    { role: "button", name: "Submit", parent: 1, backendNodeId: 21 },
  ];

  manager.rawSend = async (tab, method, params = {}, timeout, session = null) => {
    cdpCalls.push({ tab, method, params, session });
    if (method === "Page.getFrameTree") {
      return { frameTree: { frame: { id: "MAIN", loaderId: "L1", url: "https://example.test/" } } };
    }
    if (method === "Accessibility.getFullAXTree") {
      return axTree(axTreeNodes);
    }
    return raw(tab, method, params, timeout, session);
  };

  const store = new SnapshotStore();
  const rpc = { send: () => {} };
  registerTools(rpc, manager, { store });

  let captureCount = 0;
  const bridge = {
    connected: true,
    listBrowsers: async () => [{ id: "browser1", label: "Chrome" }],
    async callToolExact(name, args, browser, timeout) {
      if (name === "snapshot") {
        captureCount++;
        const { TOOLS } = await import("../../lib/tools-core.js");
        const toolFn = TOOLS.get("snapshot");
        const res = await toolFn(args);
        return { ...res, data: { ...res.data, browserId: browser } };
      }
      throw new Error(`unexpected tool: ${name}`);
    },
  };

  const controller = createObservationController({
    bridge,
    authorize: () => true,
    clock,
  });

  return {
    mock,
    manager,
    store,
    cdpCalls,
    bridge,
    controller,
    getCaptures: () => captureCount,
    setNodes: (nodes) => { axTreeNodes = nodes; },
    cleanup: () => {
      controller.close();
      manager.disposeTab(1);
    },
  };
}

test("BR17 measurement: miss path issues 2 captures and 2 CDP getFullAXTree calls (un-cached seed)", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  await h.manager.bootstrapIdentity(1);
  h.cdpCalls.length = 0;

  const res = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res.ok, true);
  assert.equal(res.cache.hit, false);
  assert.equal(h.getCaptures(), 2, "Miss path must execute exactly 2 captures (verify + confirm)");
  assert.equal(h.cdpCalls.length, 2, "Miss path must execute exactly 2 CDP calls");
  assert.deepEqual(h.cdpCalls.map(c => c.method), [
    "Accessibility.getFullAXTree",
    "Accessibility.getFullAXTree",
  ]);
  h.cleanup();
});

test("BR17 measurement: hit path still issues 1 capture and 1 CDP getFullAXTree call (zero CDP savings)", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  await h.manager.bootstrapIdentity(1);

  // 1st observe (seed cache)
  const res1 = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res1.ok, true);
  assert.equal(res1.cache.hit, false);
  assert.equal(h.getCaptures(), 2);

  // 2nd observe (hit)
  h.cdpCalls.length = 0;
  const capturesBefore = h.getCaptures();
  now = 2000;
  const res2 = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res2.ok, true);
  assert.equal(res2.cache.hit, true, "Second observe must be a cache hit");

  const hitCaptures = h.getCaptures() - capturesBefore;
  assert.equal(hitCaptures, 1, "Hit path executes 1 capture before knowing it is a hit");
  assert.equal(h.cdpCalls.length, 1, "Hit path executes 1 CDP call before knowing it is a hit (zero savings)");
  assert.equal(h.cdpCalls[0].method, "Accessibility.getFullAXTree");
  h.cleanup();
});

test("BR17 measurement: expired hit purges entry and re-seeds with 2 captures and 2 CDP calls", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  await h.manager.bootstrapIdentity(1);

  await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(h.getCaptures(), 2);

  // Advance clock past TTL (60000ms default -> 1000 + 60001)
  now = 1000 + 60001;
  h.cdpCalls.length = 0;
  const capturesBefore = h.getCaptures();

  const res = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res.ok, true);
  assert.equal(res.cache.hit, false, "Expired entry must result in a cache miss");

  const expiredCaptures = h.getCaptures() - capturesBefore;
  assert.equal(expiredCaptures, 2, "Expired hit must re-capture twice (re-seed)");
  assert.equal(h.cdpCalls.length, 2, "Expired hit must issue 2 CDP getFullAXTree calls");
  h.cleanup();
});

test("BR17 measurement: unknown freshness (unstable identity) aborts without hit and issues 1 capture", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  h.cdpCalls.length = 0;

  // Simulate docIdentity returning unknown/unstable
  h.manager.docIdentity = () => ({ known: false, mode: "unstable" });

  const res = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res.ok, false, "Unknown freshness must fail closed");
  assert.equal(res.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(h.getCaptures(), 1, "Only initial capture was attempted before rejection");
  h.cleanup();
});

test("BR17 measurement: stale after await during miss path fails closed with 2 captures and no cache storage", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  await h.manager.bootstrapIdentity(1);

  let callsInFlight = 0;
  const origCallToolExact = h.bridge.callToolExact;
  h.bridge.callToolExact = async (name, args, browser, timeout) => {
    callsInFlight++;
    if (callsInFlight === 2) {
      // Change DOM during confirmation capture
      h.setNodes([
        { role: "RootWebArea", name: "Document" },
        { role: "main", parent: 0 },
        { role: "button", name: "Mutated", parent: 1, backendNodeId: 99 },
      ]);
    }
    return origCallToolExact.call(h.bridge, name, args, browser, timeout);
  };

  const res = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, "E_OBS_UNAVAILABLE");
  assert.equal(h.getCaptures(), 2);

  // Subsequent call should still be a miss, proving nothing was stored
  callsInFlight = 0;
  const resAfter = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(resAfter.ok, true);
  assert.equal(resAfter.cache.hit, false, "Must not hit stale cache entry");
  h.cleanup();
});

test("BR17 measurement: storage read cost is 0 chrome.storage reads across both hit and miss paths", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  await h.manager.bootstrapIdentity(1);

  // Miss
  await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  const storageReadsMiss = h.mock.calls.filter(c => c.name.startsWith("storage.") && c.name.endsWith(".get"));
  assert.equal(storageReadsMiss.length, 0, "Miss path performs 0 chrome.storage reads");

  // Hit
  now = 2000;
  await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  const storageReadsHit = h.mock.calls.filter(c => c.name.startsWith("storage.") && c.name.endsWith(".get"));
  assert.equal(storageReadsHit.length, 0, "Hit path performs 0 chrome.storage reads");
  h.cleanup();
});

test("BR17 measurement: observability gap - MCP client cannot observe browser DOM mutations without full AXTree capture", async () => {
  let now = 1000;
  const h = setupHarness({ clock: () => now });
  await h.manager.ensureAttached(1);
  await h.manager.bootstrapIdentity(1);

  // Observe 1
  await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(h.getCaptures(), 2);

  // Mutate DOM in browser
  h.setNodes([
    { role: "RootWebArea", name: "Document" },
    { role: "main", parent: 0 },
    { role: "button", name: "Mutated Button", parent: 1, backendNodeId: 99 },
  ]);

  // Observe 2: MCP must issue capture (1 CDP call) to discover that the DOM mutated
  h.cdpCalls.length = 0;
  const capturesBefore = h.getCaptures();
  now = 2000;
  const res2 = await h.controller.handle("observe", { tabId: 1, maxChars: 1024 });
  assert.equal(res2.ok, true);
  assert.equal(res2.cache.hit, false, "Mutated DOM must result in cache miss");
  const capturesUsed = h.getCaptures() - capturesBefore;
  assert.equal(capturesUsed, 2, "Observing DOM change requires re-capture (2 captures)");
  assert.equal(h.cdpCalls.length, 2, "CDP calls issued to discover and re-seed mutation");
  h.cleanup();
});
