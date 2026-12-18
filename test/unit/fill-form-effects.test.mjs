import test from "node:test";
import assert from "node:assert/strict";
import { registerFillForm } from "../../lib/tools/forms.js";
import { E, ToolError } from "../../lib/errors.js";
import { EffectFence } from "../../lib/effect-fence.js";
import { registerDispatcher } from "../../lib/dispatch.js";

function world(fail) {
  const tools = new Map(), writes = [];
  registerFillForm({
    TOOLS: tools, o: async () => 7, Y() {}, te: (code, message, opts) => new ToolError(code, message, opts), E,
    H: async args => ({ entry: { ref: args.ref, backendNodeId: Number(args.ref.slice(1)) }, snapshot: null }),
    forms: { async setFieldValue(_cdp, _tab, id, value, opts) {
      writes.push(id);
      if (id === 2) await fail(opts);
      else opts.beforeCall();
      return { path: "native", applied: value, expected: value };
    } }, targetLabel: entry => entry.ref, M: {},
  });
  return { tools, writes };
}
const fields = [{ ref: "e1", value: "first" }, { ref: "e2", value: "second" }, { ref: "e3", value: "third" }];

for (const code of [E.CDP_TIMEOUT, E.TIMEOUT, E.INTERNAL, E.STALE_REF, E.POLICY_DENIED]) {
  test(`review 3: fill_form stops on ${code}, preserving indexed progress and fencing retries`, async () => {
    const { tools, writes } = world(opts => { opts.beforeCall(); throw new ToolError(code, "Unverified field write"); });
    const storage = { async get() { return {}; }, async set() {} }, fence = new EffectFence({ area: storage });
    let call;
    registerDispatcher({ method(_name, fn) { call = fn; } }, { tools, effectFence: fence, getPolicy: async () => ({}) });
    await assert.rejects(call({ name: "fill_form", clientId: "a", arguments: { tabId: 7, fields } }), error => {
      assert.equal(error.code, code);
      assert.equal(error.details.effectState, "unknown");
      assert.equal(error.details.stage, "partial_action");
      assert.deepEqual(error.details.results.map(row => [row.fieldIndex, row.ok, Boolean(row.skipped)]), [[0, true, false], [1, false, false], [2, false, true]]);
      assert.equal(error.details.okCount, 1);
      return true;
    });
    assert.deepEqual(writes, [1, 2]);
    await assert.rejects(fence.assertAllowed(7), error => error.code === E.ACTION_UNCERTAIN);
  });
}

test("fill_form still collects known validation errors that occur before the field effect", async () => {
  const { tools, writes } = world(() => { throw new ToolError(E.BAD_ARGS, "Invalid value before setter"); });
  const result = await tools.get("fill_form")({ fields });
  assert.deepEqual(writes, [1, 2, 3]);
  assert.equal(result.data.okCount, 2);
  assert.equal(result.data.results[1].code, E.BAD_ARGS);
});

test("a per-command not_sent after a prior field write is partial_action for the form", async () => {
  const { tools } = world(() => { throw new ToolError(E.CDP_TIMEOUT, "Command refused", { details: { effectState: "not_sent" } }); });
  await assert.rejects(tools.get("fill_form")({ fields }), error => error.details.effectState === "unknown" && error.details.stage === "partial_action");
});
