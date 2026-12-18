import test from "node:test";
import assert from "node:assert/strict";
import { EffectFence, EFFECT_FENCE_STORAGE_KEY } from "../../lib/effect-fence.js";
import { E, ToolError } from "../../lib/errors.js";

function area() {
  const data = {};
  return { data, async get(key) { return { [key]: data[key] }; }, async set(values) { Object.assign(data, structuredClone(values)); } };
}
const timeout = () => new ToolError(E.CDP_TIMEOUT, "The browser response was lost.");
const tick = () => new Promise(resolve => setImmediate(resolve));

test("review 4: error codes cannot clear an action with unknown or partial effects", async () => {
  for (const code of [E.BAD_ARGS, E.TAB_CLOSED, E.POLICY_DENIED, E.CONFIRM_REQUIRED]) {
    for (const details of [null, { effectState: "unknown" }, { effectState: "not_sent", stage: "partial_action" }]) {
      const fence = new EffectFence({ area: area() });
      await assert.rejects(fence.runMutation(7, async () => { throw new ToolError(code, "Failed after a write", { details }); }));
      await assert.rejects(fence.assertAllowed(7), error => error.code === E.ACTION_UNCERTAIN);
    }
  }
});

test("review 4 control: explicit pre-effect proof allows the next mutation", async () => {
  const fence = new EffectFence({ area: area() });
  await assert.rejects(fence.runMutation(7, async () => { throw new ToolError(E.BAD_ARGS, "Refused before dispatch", { details: { effectState: "not_sent" } }); }));
  await fence.assertAllowed(7);
});

test("review 5: an unbound global action cannot be cleared by observing an arbitrary tab", async () => {
  const storage = area(), fence = new EffectFence({ area: storage });
  await assert.rejects(fence.runMutation(null, async () => { throw timeout(); }, { clientId: "a" }));
  await assert.rejects(fence.reconcile(9, { confirmObserved: true, transportIdle: true, clientId: "a", observedGeneration: 1, currentGeneration: 2 }), error => error.code === E.ACTION_UNCERTAIN);
  assert.ok(storage.data[EFFECT_FENCE_STORAGE_KEY].records["*"]);
});

test("review 5: implicit mutations persist the actual tab before dispatch and reconcile that record", async () => {
  const storage = area(), fence = new EffectFence({ area: storage });
  await assert.rejects(fence.runMutation(null, async bindTarget => {
    await bindTarget(9, 100);
    assert.equal(storage.data[EFFECT_FENCE_STORAGE_KEY].records[9].tabId, 9);
    assert.equal(storage.data[EFFECT_FENCE_STORAGE_KEY].records["*"], undefined);
    throw timeout();
  }, { clientId: "a" }));
  await fence.assertAllowed(10);
  await assert.rejects(fence.assertAllowed(9));
});

test("review 6/7: only captures begun after settlement count, with fresh worker baselines", async () => {
  const storage = area(), old = new EffectFence({ area: storage, workerId: "old" });
  await old.markUnknown({ tabId: 9, clientId: "a", tool: "type", generation: 100 });
  const fence = new EffectFence({ area: storage, workerId: "new" });
  await fence.ensureLoaded();
  const before = fence.beginObservation("a", 9);
  await assert.rejects(fence.prepareReconcile(9, { confirmObserved: true, transportIdle: true, clientId: "a", currentGeneration: 1 }), error => error.details.reason === "worker_restart_unverified");
  await fence.prepareReconcile(9, { confirmObserved: true, transportIdle: true, clientId: "a", currentGeneration: 1, resetAfterRestart: true });
  fence.finishObservation(before, 2);
  await assert.rejects(fence.reconcile(9, { confirmObserved: true, transportIdle: true, clientId: "a", observedGeneration: 2, currentGeneration: 3, resetAfterRestart: true }), error => error.code === E.ACTION_UNCERTAIN);
  const one = fence.beginObservation("a", 9);
  fence.finishObservation(one, 2);
  const two = fence.beginObservation("a", 9);
  fence.finishObservation(two, 3);
  const result = await fence.reconcile(9, { confirmObserved: true, transportIdle: true, clientId: "a", observedGeneration: 2, currentGeneration: 3, resetAfterRestart: true });
  assert.equal(result.cleared, true);
  await new EffectFence({ area: storage }).assertAllowed(9);
});

for (const [firstTab, secondTab] of [[null, 9], [9, null]]) {
  test(`review 9: implicit/explicit requests serialize (${firstTab} then ${secondTab})`, async () => {
    const fence = new EffectFence({ area: area() });
    let entered = 0, release;
    const waiting = new Promise(resolve => { release = resolve; });
    const first = fence.runMutation(firstTab, async () => { entered++; await waiting; throw timeout(); });
    const second = fence.runMutation(secondTab, async () => { entered++; });
    await tick();
    assert.equal(entered, 1);
    release();
    await assert.rejects(first);
    await assert.rejects(second, error => error.code === E.ACTION_UNCERTAIN);
    assert.equal(entered, 1);
  });
}

test("explicit mutations on different tabs remain independent", async () => {
  const fence = new EffectFence({ area: area() });
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  const first = fence.runMutation(7, async () => { started(); await waiting; return "first"; });
  await ready;
  assert.equal(await fence.runMutation(8, async () => "second"), "second");
  release();
  assert.equal(await first, "first");
});

test("a successful implicit mutation removes its bound record durably", async () => {
  const storage = area(), fence = new EffectFence({ area: storage });
  assert.equal(await fence.runMutation(null, async bindTarget => { await bindTarget(7, 4); return "done"; }), "done");
  assert.deepEqual(storage.data[EFFECT_FENCE_STORAGE_KEY].records, {});
  await new EffectFence({ area: storage }).assertAllowed(7);
});

test("the same action cannot change its bound target before a second effect", async () => {
  const fence = new EffectFence({ area: area() });
  let effects = 0;
  await assert.rejects(fence.runMutation(null, async bindTarget => {
    await bindTarget(7);
    effects++;
    await bindTarget(8);
    effects++;
  }), error => error.details.reason === "multiple_effect_targets");
  assert.equal(effects, 1);
  await assert.rejects(fence.assertAllowed(7));
  await fence.assertAllowed(8);
});

test("an active task cannot open a recovery window even when its current CDP queue looks idle", async () => {
  const fence = new EffectFence({ area: area() });
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  const action = fence.runMutation(7, async () => { started(); await waiting; }, { clientId: "a" });
  await ready;
  await assert.rejects(fence.prepareReconcile(7, { confirmObserved: true, transportIdle: true, clientId: "a", currentGeneration: 1 }), error => error.details.reason === "transport_not_reconciled");
  assert.equal(fence.beginObservation("a", 7), null);
  release();
  await action;
});
