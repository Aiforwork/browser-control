import test from "node:test";
import assert from "node:assert/strict";
import { executeBrowserActionsOnTab } from "../../lib/ai/browser-actions.mjs";
import { EffectFence } from "../../lib/effect-fence.js";
import { E, ToolError } from "../../lib/errors.js";

const area = () => {
  const data = {};
  return { async get(key) { return { [key]: data[key] }; }, async set(value) { Object.assign(data, value); } };
};

test("AI fill action uses a separate readback and returns no entered value", async () => {
  let evaluations = 0;
  const result = await executeBrowserActionsOnTab({ tabId: 7, plannedActions: [{ type: "fill", value: "private-search-value" }],
    sendCdp: async (_tabId, method, params) => {
      assert.equal(method, "Runtime.evaluate");
      evaluations++;
      if (evaluations === 1) {
        assert.match(params.expression, /data-oc-ai-fill-check/);
        assert.ok(params.expression.includes("private-search-value"));
        return { result: { value: { ok: true, type: "fill", verificationKey: "marker-1", x: 20, y: 30, w: 40, h: 20 } } };
      }
      assert.match(params.expression, /data-oc-ai-fill-check/);
      assert.ok(params.expression.includes("private-search-value"));
      return { result: { value: { verified: true } } };
    }
  });
  assert.equal(evaluations, 2);
  assert.equal(result.executed[0].postconditionVerified, true);
  assert.doesNotMatch(JSON.stringify(result), /private-search-value|verificationKey/);
});

test("AI fill mismatch retains uncertainty and blocks retry", async () => {
  const fence = new EffectFence({ area: area() });
  let evaluations = 0;
  await assert.rejects(() => fence.runMutation(7, () => executeBrowserActionsOnTab({ tabId: 7,
    plannedActions: [{ type: "fill", value: "private-value" }],
    sendCdp: async () => (++evaluations === 1
      ? { result: { value: { ok: true, type: "fill", verificationKey: "marker-2" } } }
      : { result: { value: { verified: false } } })
  }), { clientId: "chat", tool: "chat_browser_actions" }), (error) =>
    error.code === E.PAGE_ERROR && error.details.effectState === "unknown" && error.details.stage === "partial_action"
  );
  await assert.rejects(() => fence.assertAllowed(7), (error) => error.code === E.ACTION_UNCERTAIN);
});

test("AI browser action plans are authorized before the first page mutation", async () => {
  const events = [];
  await assert.rejects(() => executeBrowserActionsOnTab({ tabId: 7,
    plannedActions: [{ type: "fill", value: "x" }, { type: "press_key", key: "Enter" }],
    authorizeAction: async (action) => {
      events.push(action.type);
      if (action.type === "press_key") throw new ToolError(E.CONFIRM_REQUIRED, "confirm first", { details: { effectState: "not_sent", stage: "authorization" } });
    },
    sendCdp: async () => { throw new Error("page mutation must not run"); }
  }), (error) => error.code === E.CONFIRM_REQUIRED);
  assert.deepEqual(events, ["fill", "press_key"]);
});
