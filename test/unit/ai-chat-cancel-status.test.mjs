import test from "node:test";
import assert from "node:assert/strict";
import { setAiConfig } from "../../lib/ai-provider.mjs";
import { runAiChatTurn } from "../../lib/ai/chat-turn.mjs";
import { stopAiChat } from "../../lib/ai/chat-history.mjs";

const response = (text) => ({ ok: true, async json() {
  return { candidates: [{ content: { parts: [{ text }] } }] };
} });

test("Stop during a provider request prevents the returned plan from dispatching mutations", async () => {
  await setAiConfig({ provider: "gemini", model: "test-model", apiKey: "dummy" });
  let releaseProvider;
  let providerStarted;
  const started = new Promise((resolve) => { providerStarted = resolve; });
  const gate = new Promise((resolve) => { releaseProvider = resolve; });
  let cdpCalls = 0;
  let callsAtProvider = -1;
  const turn = runAiChatTurn({
    prompt: "click the search button",
    tabId: 17,
    authorizeRead: async () => true,
    authorizeMutation: async () => true,
    sendCdp: async () => { cdpCalls++; return { result: { value: { mounted: true } } }; },
    customFetch: async () => {
      callsAtProvider = cdpCalls;
      providerStarted();
      await gate;
      return response(JSON.stringify({ reply: "I will click the search button.", intent: "browser_act", browserActions: [{ type: "click", targetText: "Search" }] }));
    }
  });
  await started;
  const stopped = stopAiChat();
  assert.equal(stopped.stopped, true);
  releaseProvider();
  const result = await turn;
  assert.equal(result.ok, false);
  assert.equal(result.stopped, true);
  assert.equal(cdpCalls, callsAtProvider, "no CDP command may follow Stop and provider completion");
});

test("CAPTCHA detection is shown as unverified and requires the user", async () => {
  await setAiConfig({ apiKey: "", oauthConnected: false });
  const result = await runAiChatTurn({
    prompt: "inspect captcha",
    skillHint: "captcha_verify",
    tabId: 18,
    authorizeRead: async () => true,
    authorizeMutation: async () => true,
    sendCdp: async (_tabId, _method, params) => {
      if (String(params?.expression || "").includes("cf-turnstile")) {
        return { result: { value: { detected: true, detectedType: "cloudflare_turnstile", label: "Cloudflare Turnstile", box: { x: 20, y: 30, w: 24, h: 24 } } } };
      }
      return { result: { value: { mounted: true } } };
    }
  });
  const captchaTrace = result.toolTrace.find((entry) => entry.tool === "captcha_verify");
  assert.equal(captchaTrace.status, "requires_user_action");
  assert.equal(captchaTrace.verified, false);
  assert.match(result.reply, /chưa xác minh/i);
  assert.doesNotMatch(result.reply, /Đã xác thực CAPTCHA/i);
});

test("page-backed chat fails before inspection or provider access without read authorization", async () => {
  let pageCalls = 0;
  await assert.rejects(() => runAiChatTurn({
    prompt: "Summarize this page",
    tabId: 7,
    sendCdp: async () => { pageCalls++; return {}; },
    customFetch: async () => { pageCalls++; return response("{}"); }
  }), (error) => error.code === "E_POLICY_DENIED" && error.details?.effectState === "not_sent");
  assert.equal(pageCalls, 0);
});
