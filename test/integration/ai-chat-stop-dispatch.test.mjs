import test from "node:test";
import assert from "node:assert/strict";
import { registerDispatcher } from "../../lib/dispatch.js";
import { EffectFence } from "../../lib/effect-fence.js";
import { handleAiStudioEmulate } from "../../lib/ai/emulate.mjs";
import { chatRuntime } from "../../lib/ai/chat-state.mjs";
import { setAiConfig } from "../../lib/ai-provider.mjs";
import { capabilityFor } from "../../lib/capabilities.js";

test("dispatcher Stop reaches a chat waiting for its provider without allowing later page work", async () => {
  const previous = { ...chatRuntime };
  let releaseProvider;
  let providerStarted;
  const started = new Promise(resolve => { providerStarted = resolve; });
  const provider = new Promise(resolve => { releaseProvider = resolve; });
  const calls = [];
  const cdp = { async ensureAttached() {}, async send(_id, method) {
    calls.push(method);
    return { result: { value: { title: "Fixture", url: "https://allowed.test", text: "fixture", headings: [], paragraphs: [], links: [], tables: [], fields: [], elements: [] } } };
  } };
  const data = {};
  const fence = new EffectFence({ area: { async get(key) { return { [key]: data[key] }; }, async set(value) { Object.assign(data, value); } } });
  let call;
  const tools = new Map([["emulate", args => handleAiStudioEmulate(cdp, args.tabId, args.action, args, {
    policyRunner: args[Symbol.for("oc.policyRunner")]
  })]]);
  registerDispatcher({ method(_name, fn) { call = fn; } }, {
    tools, effectFence: fence, getTabUrl: async () => "https://allowed.test",
    getPolicy: async () => ({ allowedOrigins: [], denied: [], requireConfirm: [] })
  });
  let turn, stop;
  try {
    await setAiConfig({ provider: "gemini", model: "gemini-2.5-flash", apiKey: "fixture" });
    turn = call({ name: "emulate", clientId: "owner", arguments: {
      tabId: 7, action: "ai_chat", prompt: "hello", customFetch: async () => {
        providerStarted();
        await provider;
        return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: "done", browserActions: [{ type: "click", selector: "#submit" }] }) }] } }] }) };
      }
    } });
    await started;
    const callsBeforeStop = calls.length;
    let stopDone = false;
    stop = call({ name: "emulate", clientId: "owner", arguments: { tabId: 7, action: "ai_chat", subAction: "stop" } }).then(result => {
      stopDone = true;
      return result;
    });
    await new Promise(setImmediate);
    assert.equal(stopDone, true, "Stop must not wait for the blocked provider");
    assert.equal(chatRuntime.activeStopped, true);
    assert.equal((await stop).data.stopped, true);
    releaseProvider();
    const result = await turn;
    assert.equal(result.data.stopped, true);
    assert.equal(calls.length, callsBeforeStop, "a late provider reply cannot dispatch page work");
    await fence.assertAllowed(7);
  } finally {
    releaseProvider();
    await Promise.allSettled([turn, stop].filter(Boolean));
    await setAiConfig({ apiKey: "" });
    Object.assign(chatRuntime, previous);
  }
});

test("only the exact chat Stop control is exempt from page mutation classification", () => {
  assert.equal(capabilityFor("emulate", { action: "ai_chat", subAction: "stop" }).readOnly, true);
  for (const args of [{ action: "ai_chat" }, { action: "ai_chat", subAction: "clear" }, { action: "word_edit", subAction: "stop" }, { action: "prompt_chain", subAction: "stop" }]) {
    assert.equal(capabilityFor("emulate", args).readOnly, false);
  }
});
