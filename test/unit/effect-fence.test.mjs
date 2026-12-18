import test from "node:test";
import assert from "node:assert/strict";
import { EffectFence, EFFECT_FENCE_STORAGE_KEY } from "../../lib/effect-fence.js";
import { E, ToolError } from "../../lib/errors.js";

function area(seed = {}) {
  const data = { ...seed };
  return {
    data,
    failRead: false,
    failWrite: false,
    async get(key) {
      if (this.failRead) throw new Error("session read failed");
      return { [key]: data[key] };
    },
    async set(values) {
      if (this.failWrite) throw new Error("session write failed");
      Object.assign(data, values);
    },
  };
}

const actionTimeout = () => new ToolError(E.CDP_TIMEOUT, "CDP timed out after dispatch.");

test("a timed-out mutator is fenced durably until a fresh observation is explicitly acknowledged", async () => {
  const storage = area();
  const fence = new EffectFence({ area: storage, now: () => 10_000 });

  await assert.rejects(
    () => fence.runMutation(7, async () => { throw actionTimeout(); }, {
      clientId: "agent-a", tool: "type", generation: 4,
    }),
    (err) => err.code === E.CDP_TIMEOUT,
  );

  const persisted = storage.data[EFFECT_FENCE_STORAGE_KEY];
  assert.equal(persisted?.version, 1);
  assert.equal(persisted?.records?.["7"]?.tool, "type");
  assert.equal(persisted?.records?.["7"]?.generation, 4);
  assert.equal(JSON.stringify(persisted).includes("text"), false, "the fence stores no user payload");

  const restarted = new EffectFence({ area: storage, now: () => 11_000 });
  await assert.rejects(() => restarted.assertAllowed(7), (err) => {
    assert.equal(err.code, E.ACTION_UNCERTAIN);
    assert.equal(err.details?.effectState, "unknown");
    assert.equal(err.details?.tool, "type");
    return true;
  });
});

test("reconciliation requires transport settlement and two recorded snapshot captures", async () => {
  const fence = new EffectFence({ area: area(), now: () => 20_000 });
  await fence.markUnknown({ tabId: 3, clientId: "agent-a", tool: "submit", generation: 8 });

  await assert.rejects(
    () => fence.reconcile(3, { confirmObserved: true, transportIdle: true, clientId: "agent-a", observedGeneration: 8, currentGeneration: 8 }),
    (err) => err.code === E.ACTION_UNCERTAIN,
    "the snapshot used to make the timed-out action cannot reconcile itself",
  );
  await assert.rejects(
    () => fence.prepareReconcile(3, { confirmObserved: false, observedGeneration: 9, currentGeneration: 9 }),
    (err) => err.code === E.CONFIRM_REQUIRED,
  );

  const pending = await fence.prepareReconcile(3, {
    confirmObserved: true,
    transportIdle: true,
    clientId: "agent-a",
    currentGeneration: 9,
  });
  assert.equal(pending.tool, "submit");
  await assert.rejects(
    () => fence.reconcile(3, { confirmObserved: true, transportIdle: true, clientId: "agent-a", observedGeneration: 9, currentGeneration: 9 }),
    (err) => err.code === E.ACTION_UNCERTAIN,
    "the reset needs a new snapshot after the acknowledged one",
  );

  fence.finishObservation(fence.beginObservation("agent-a", 3), 10);
  fence.finishObservation(fence.beginObservation("agent-a", 3), 11);
  const cleared = await fence.reconcile(3, { confirmObserved: true, transportIdle: true, clientId: "agent-a", observedGeneration: 10, currentGeneration: 11 });
  assert.equal(cleared.cleared, true);
  await fence.assertAllowed(3);
});

test("mutations on one tab are serialized and a timeout fences the queued next write", async () => {
  const fence = new EffectFence({ area: area() });
  let entered = 0;
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });
  const first = fence.runMutation(5, async () => {
    entered++;
    await gate;
    throw actionTimeout();
  }, { clientId: "agent-a", tool: "click", generation: 2 });
  const second = fence.runMutation(5, async () => {
    entered++;
    return "must not run";
  }, { clientId: "agent-a", tool: "submit", generation: 2 });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(entered, 1, "the second writer waits behind the first");
  releaseFirst();
  await assert.rejects(first, (err) => err.code === E.CDP_TIMEOUT);
  await assert.rejects(second, (err) => err.code === E.ACTION_UNCERTAIN);
  assert.equal(entered, 1, "the queued write is refused after the first times out");
});

test("unreadable or unwritable session storage fails closed", async () => {
  const readFailure = area();
  readFailure.failRead = true;
  const unreadable = new EffectFence({ area: readFailure });
  await assert.rejects(() => unreadable.assertAllowed(2), (err) => err.code === E.ACTION_UNCERTAIN);

  const writeFailure = area();
  writeFailure.failWrite = true;
  const unwritable = new EffectFence({ area: writeFailure });
  const record = await unwritable.markUnknown({ tabId: 2, clientId: "agent-a", tool: "type" });
  assert.equal(record.persisted, false);
  await assert.rejects(() => unwritable.assertAllowed(2), (err) => err.code === E.ACTION_UNCERTAIN);
});

test("an action left in flight by a previous worker needs an explicit recovery acknowledgement", async () => {
  const storage = area();
  const oldWorker = new EffectFence({ area: storage, workerId: "worker-old" });
  await oldWorker.markUnknown({ tabId: 19, clientId: "agent-a", tool: "submit", generation: 4, status: "in_flight" });
  const restarted = new EffectFence({ area: storage, workerId: "worker-new" });
  await assert.rejects(
    () => restarted.reconcile(19, {
      confirmObserved: true, transportIdle: true, clientId: "agent-a",
      observedGeneration: 6, currentGeneration: 7,
    }),
    (error) => error.code === "E_ACTION_UNCERTAIN" && error.details.reason === "worker_restart_unverified",
  );
  await restarted.prepareReconcile(19, {
    confirmObserved: true, transportIdle: true, clientId: "agent-a", resetAfterRestart: true,
    currentGeneration: 1,
  });
  restarted.finishObservation(restarted.beginObservation("agent-a", 19), 2);
  restarted.finishObservation(restarted.beginObservation("agent-a", 19), 3);
  const cleared = await restarted.reconcile(19, {
    confirmObserved: true, transportIdle: true, clientId: "agent-a", resetAfterRestart: true,
    observedGeneration: 2, currentGeneration: 3,
  });
  assert.equal(cleared.cleared, true);
});

test("a mutation without an explicit tab uses a global durable fence", async () => {
  const storage = area();
  const fence = new EffectFence({ area: storage, workerId: "worker-one" });
  await assert.rejects(
    () => fence.runMutation(null, async () => { throw actionTimeout(); }, { clientId: "agent-a", tool: "emulate" }),
    (error) => error.code === E.CDP_TIMEOUT,
  );
  assert.equal(storage.data[EFFECT_FENCE_STORAGE_KEY]?.records?.["*"]?.tool, "emulate");
  await assert.rejects(() => fence.assertAllowed(9), (error) => error.code === "E_ACTION_UNCERTAIN");
});
