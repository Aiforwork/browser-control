import test from "node:test";
import assert from "node:assert/strict";
import { handleAiStudioEmulate } from "../../lib/ai/emulate.mjs";
import { E } from "../../lib/errors.js";

test("direct Office emulation fails closed without the registered policy runner", async () => {
  let cdpCalls = 0;
  const cdp = { async send() { cdpCalls++; return {}; } };
  await assert.rejects(() => handleAiStudioEmulate(cdp, 7, "word_edit", { operation: "write" }),
    (error) => error.code === E.POLICY_DENIED && error.details?.effectState === "not_sent");
  await assert.rejects(() => handleAiStudioEmulate(cdp, 7, "ppt_create", { operation: "create_deck" }),
    (error) => error.code === E.POLICY_DENIED && error.details?.effectState === "not_sent");
  assert.equal(cdpCalls, 0);
});

test("AGI emulation rejects unreviewed mutation features before browser dispatch", async () => {
  let cdpCalls = 0;
  const cdp = { async send() { cdpCalls++; return {}; } };
  const policyRunner = async (_tool, _args, execute) => execute();
  await assert.rejects(() => handleAiStudioEmulate(cdp, 7, "agi_feature_exec", { featureId: 19 }, { policyRunner }),
    (error) => error.code === E.UNSUPPORTED && error.details?.effectState === "not_sent");
  assert.equal(cdpCalls, 0);
});

test("AI emulation passes read-policy and mutation-policy callbacks into page-backed chat", async () => {
  const calls = [];
  const policyRunner = async (tool, args, execute) => {
    calls.push({ tool, args });
    return execute();
  };
  const response = await handleAiStudioEmulate({ send: async () => ({ result: { value: { mounted: true } } }) }, 7, "ai_chat", {
    prompt: "hello",
    customFetch: async () => ({ ok: true, async json() { return { candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: "hello", intent: "chat" }) }] } }] }; } })
  }, { policyRunner });
  assert.equal(response.data.ok, true);
  assert.ok(calls.some((call) => call.tool === "read_text"), "page context must pass the current-document read policy");
});
