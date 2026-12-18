import test from "node:test";
import assert from "node:assert/strict";
import { registerDispatcher } from "../../lib/dispatch.js";
import { EffectFence, EFFECT_FENCE_STORAGE_KEY } from "../../lib/effect-fence.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E, ToolError } from "../../lib/errors.js";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools } from "../../lib/tools.js";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function world({ fence: existingFence, storage: existingStorage } = {}) {
  const data = {}, storage = existingStorage ?? { async get(key) { return { [key]: data[key] }; }, async set(values) { Object.assign(data, structuredClone(values)); } };
  const fence = existingFence ?? new EffectFence({ area: storage });
  const leases = new TabLeases({ area: storage });
  const store = new SnapshotStore({ area: storage });
  const state = { idle: true, beforeSnapshot: null, beforeIdle: null, idleCalls: 0, writes: 0 };
  const cdp = { async waitForTransportIdle() { state.idleCalls++; await state.beforeIdle?.(); return state.idle; } };
  const requireTab = async args => Number(args.tabId ?? 7);
  const tools = new Map([
    ["type", async args => { await args[Symbol.for("oc.effectTarget")]?.(await requireTab(args)); state.writes++; throw new ToolError(E.CDP_TIMEOUT, "Lost response"); }],
    ["snapshot", async args => {
      const tab = await requireTab(args);
      await args[Symbol.for("oc.effectTarget")]?.(tab);
      await state.beforeSnapshot?.();
      const record = store.set(args.__clientId, tab, { entries: [], source: "snapshot" });
      return { text: "Captured", data: { tabId: tab, generation: record.generation } };
    }],
    ["tabs_lease", args => leases.runTool(args, { client: args.__clientId, requireTab, cdp, store, num: (v, fallback) => v ?? fallback, effectFence: fence })],
  ]);
  let handler;
  registerDispatcher({ method(_method, fn) { handler = fn; } }, {
    tools, effectFence: fence, getPolicy: async () => ({}), getSnapshotGeneration: (client, tab) => store.get(client, tab)?.generation ?? null,
  });
  const call = (name, args = {}, clientId = "a") => handler({ name, arguments: args, clientId });
  const reconcile = (args = {}, client = "a") => call("tabs_lease", { action: "reconcile_effect", tabId: 7, confirm: true, ...args }, client);
  return { storage, data, fence, store, state, call, reconcile };
}
const needsCaptures = error => error.code === E.ACTION_UNCERTAIN && error.details.reason === "post_settlement_snapshots_required";

test("review 6: pre-settlement snapshots do not unlock a fence, two post-settlement captures do", async () => {
  const w = world();
  await assert.rejects(w.call("type", { tabId: 7 }));
  const one = await w.call("snapshot", { tabId: 7 });
  await w.call("snapshot", { tabId: 7 });
  w.state.idle = false;
  await assert.rejects(w.reconcile({ observedGeneration: one.data.generation }), error => error.details.reason === "transport_not_idle");
  w.state.idle = true;
  await assert.rejects(w.reconcile({ observedGeneration: one.data.generation }), needsCaptures);
  const after = await w.call("snapshot", { tabId: 7 });
  await w.call("snapshot", { tabId: 7 });
  assert.equal((await w.reconcile({ observedGeneration: after.data.generation })).data.cleared, true);
  assert.deepEqual(w.data[EFFECT_FENCE_STORAGE_KEY].records, {});
  await new EffectFence({ area: w.storage }).assertAllowed(7);
});

test("review 6: a capture begun before transport settlement cannot qualify by finishing later", async () => {
  const w = world();
  await assert.rejects(w.call("type", { tabId: 7 }));
  const started = deferred(), finish = deferred();
  w.state.beforeSnapshot = async () => { started.resolve(); await finish.promise; };
  const oldCapture = w.call("snapshot", { tabId: 7 });
  await started.promise;
  await assert.rejects(w.reconcile(), needsCaptures);
  finish.resolve();
  const old = await oldCapture;
  w.state.beforeSnapshot = null;
  const fresh = await w.call("snapshot", { tabId: 7 });
  await assert.rejects(w.reconcile({ observedGeneration: old.data.generation }), needsCaptures);
  await w.call("snapshot", { tabId: 7 });
  assert.equal((await w.reconcile({ observedGeneration: fresh.data.generation })).data.cleared, true);
});

test("review 7: restart requires acknowledgement and two captures in the new worker even when generations reset", async () => {
  const old = world();
  await old.fence.markUnknown({ tabId: 7, clientId: "a", tool: "type", generation: 100, status: "in_flight" });
  const w = world({ storage: old.storage });
  await assert.rejects(w.reconcile(), error => error.details.reason === "worker_restart_unverified");
  await assert.rejects(w.reconcile({ resetAfterRestart: true }), needsCaptures);
  const first = await w.call("snapshot", { tabId: 7 });
  assert.equal(first.data.generation, 1);
  await w.call("snapshot", { tabId: 7 });
  assert.equal((await w.reconcile({ observedGeneration: 1, resetAfterRestart: true })).data.cleared, true);
});

test("reconciliation requires the action owner and actual current capture, not invented generation numbers", async () => {
  const w = world();
  await assert.rejects(w.call("type", { tabId: 7 }));
  await assert.rejects(w.reconcile({}, "b"), error => error.code === E.TAB_LEASED);
  await assert.rejects(w.reconcile({ observedGeneration: 1000 }), needsCaptures);
  await w.call("snapshot", { tabId: 7 });
  await w.call("snapshot", { tabId: 7 });
  await assert.rejects(w.reconcile({ observedGeneration: 1000 }), needsCaptures);
  assert.equal((await w.reconcile({ observedGeneration: 1 })).data.cleared, true);
});

test("review 5: implicit target errors fence and reconcile the actual affected tab", async () => {
  const w = world();
  await assert.rejects(w.call("type"));
  assert.equal(w.data[EFFECT_FENCE_STORAGE_KEY].records[7].tabId, 7);
  assert.equal(w.data[EFFECT_FENCE_STORAGE_KEY].records["*"], undefined);
  await w.fence.assertAllowed(8);
  await assert.rejects(w.reconcile(), needsCaptures);
  await w.call("snapshot");
  await w.call("snapshot");
  assert.equal((await w.reconcile({ observedGeneration: 1 })).data.cleared, true);
});

test("reconciling an unfenced tab reports no pending action without asking for snapshots", async () => {
  const w = world();
  assert.deepEqual((await w.reconcile()).data.cleared, false);
});

test("a lease refusal before page dispatch does not poison the rightful owner's next action", async () => {
  createChromeMock();
  const storage = globalThis.chrome.storage.session;
  const fence = new EffectFence({ area: storage });
  const store = new SnapshotStore({ area: storage });
  const leases = new TabLeases({ area: storage });
  let dispatches = 0;
  const cdp = new FakeCdp(async (_tab, method) => {
    if (method === "Runtime.evaluate") { dispatches++; return { result: { value: 42 } }; }
    return {};
  });
  let handler;
  const rpc = { method(name, fn) { if (name === "tool.call") handler = fn; } };
  registerTools(rpc, cdp, { store, leases, effectFence: fence });
  registerDispatcher(rpc, { effectFence: fence, getPolicy: async () => ({}) });
  const call = (name, args, clientId) => handler({ name, arguments: args, clientId });

  await call("tabs_lease", { tabId: 1, action: "lease", ttlMs: 60000 }, "owner");
  await assert.rejects(
    call("evaluate", { tabId: 1, expression: "42" }, "contender"),
    error => error.code === E.TAB_LEASED && error.details?.effectState === "not_sent",
  );
  assert.equal(fence.pendingFor(1), null);
  const ownerResult = await call("evaluate", { tabId: 1, expression: "42" }, "owner");
  assert.equal(ownerResult.data.value, 42);
  assert.equal(dispatches, 1);
});

test("native requireTab persists the resolved implicit tab before the evaluator can dispatch", async () => {
  const mock = createChromeMock();
  const storage = globalThis.chrome.storage.session;
  const fence = new EffectFence({ area: storage });
  const store = new SnapshotStore({ area: storage });
  let dispatches = 0;
  const cdp = new FakeCdp(async (_tab, method, args) => {
    if (method === "Runtime.evaluate" && args.expression === "document.title='changed'") {
      dispatches++;
      const records = mock.state.session[EFFECT_FENCE_STORAGE_KEY].records;
      assert.equal(records[1]?.tabId, 1, "actual target must be durable before the effect");
      assert.equal(records["*"], undefined);
      throw new ToolError(E.CDP_TIMEOUT, "Lost response after dispatch");
    }
    return {};
  });
  let handler;
  const rpc = { method(name, fn) { if(name === "tool.call")handler=fn; } };
  registerTools(rpc, cdp, { store, leases: new TabLeases({ area: storage }), effectFence: fence });
  registerDispatcher(rpc, { effectFence: fence, getPolicy: async () => ({}) });
  await assert.rejects(handler({ name: "evaluate", arguments: { expression: "document.title='changed'" }, clientId: "a" }), error => error.code === E.CDP_TIMEOUT);
  assert.equal(dispatches, 1);
  await assert.rejects(fence.assertAllowed(1));
  await fence.assertAllowed(2);
});
