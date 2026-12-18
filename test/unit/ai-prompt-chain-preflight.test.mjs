import test from "node:test";
import assert from "node:assert/strict";
import { runPromptChainLoop } from "../../lib/ai/chat-history.mjs";
import { chatRuntime } from "../../lib/ai/chat-state.mjs";
import { E } from "../../lib/errors.js";

test("ten-step chain authorizes every planned Office write before contacting the provider", async () => {
  chatRuntime.turnSequence += 1;
  chatRuntime.activeStopped = false;
  const turnId = chatRuntime.turnSequence;
  const authorized = [];
  let providerCalls = 0;
  await assert.rejects(() => runPromptChainLoop({
    steps: 10,
    turnId,
    confirm: true,
    authorizeMutation: async ({ tool }) => {
      authorized.push(tool);
      if (tool === "chat_ppt_create") throw Object.assign(new Error("confirmation denied"), { code: E.CONFIRM_REQUIRED });
    },
    customFetch: async () => { providerCalls++; return { ok: true, async json() { return {}; } }; }
  }), (error) => error.code === E.CONFIRM_REQUIRED);
  assert.deepEqual(authorized, ["chat_word_edit", "chat_ppt_create"]);
  assert.equal(providerCalls, 0);
});

test("a chain that reaches its first Office write requires an authorizer", async () => {
  chatRuntime.turnSequence += 1;
  chatRuntime.activeStopped = false;
  const turnId = chatRuntime.turnSequence;
  await assert.rejects(() => runPromptChainLoop({ steps: 6, turnId }),
    (error) => error.code === E.POLICY_DENIED && error.details?.effectState === "not_sent");
});
