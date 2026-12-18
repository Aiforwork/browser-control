// test/unit/captcha-2captcha.test.mjs â€” T153: 2Captcha API solver (pure + orchestrated).
//
// Khong mang that: fetchText/inject/verify/sleep/now deu la fake. Cac test nay
// khoa contract: method mapping, parse in.php/res.php (JSON + legacy OK|),
// masking (khong bao gio lo full token/key), va flow in -> poll -> inject -> verify.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  maskCaptchaSecret,
  planTwoCaptchaRequest,
  parseTwoCaptchaResponse,
  resolveTwoCaptchaConfig,
  buildTwoCaptchaInjectExpression,
  solveWithTwoCaptcha,
  buildChallengeGridProbeExpression,
  mapChallengeTiles,
  domClickChallengeTarget,
  CHALLENGE_CHECKBOX_SELECTORS,
  probeChallengeGrid,
  makeChallengeId,
  rememberChallenge,
  takeChallenge,
  geometricGridFromRect,
  geeTestSliderProbeExpression,
  TWO_CAPTCHA_IN_URL,
  TWO_CAPTCHA_RES_URL,
  CAPTCHA_CONFIG_STORAGE_KEY,
} from "../../lib/os-matrix.mjs";
import { geeTestSliderProbeExpression as geeTestProbeFromCaptcha, xCaptchaProbeExpression, maskCaptchaSecret as maskFromCaptcha, geometricGridFromRect as geometricGridFromCaptcha, collectBotDetectionExpression as collectBotFromCaptcha } from "../../lib/captcha/index.mjs";
import { flattenFrames, pickFrame, resolveFrameContext, evalInFrameContext, frameTreeSummary } from "../../lib/captcha/probe/frame.mjs";
import { xCaptchaFrameProbeExpression, xCaptchaFrameClickExpression, xCaptchaTokenExpression, xCaptchaFrameMatch, maskXCaptchaToken, executeSolveChallenge, openXCaptchaPanel, ensureTabAwake } from "../../lib/captcha/index.mjs";

// ---------------------------------------------------------------- mask
test("T153 mask: long secrets keep only 4+4 chars, short secrets fully masked", () => {
  assert.equal(maskCaptchaSecret(""), "");
  assert.equal(maskCaptchaSecret("abc123"), "****");
  assert.equal(maskCaptchaSecret("03AGdBq27lvCYmKkaqDdxWLf"), "03AG****xWLf");
  assert.equal(maskFromCaptcha("03AGdBq27lvCYmKkaqDdxWLf"), maskCaptchaSecret("03AGdBq27lvCYmKkaqDdxWLf"), "captcha facade must re-export 2captcha helpers");
});

// ---------------------------------------------------------------- plan
test("T153 plan: provider -> 2captcha method mapping and required params", () => {
  const rec = planTwoCaptchaRequest({ provider: "recaptcha", sitekey: "6LfD3PIb", url: "https://2captcha.com/vi/demo/recaptcha-v2-callback" });
  assert.equal(rec.ok, true);
  assert.equal(rec.method, "userrecaptcha");
  assert.equal(rec.params.googlekey, "6LfD3PIb");
  assert.equal(rec.params.pageurl, "https://2captcha.com/vi/demo/recaptcha-v2-callback");

  const ts = planTwoCaptchaRequest({ provider: "cloudflare", sitekey: "0x4AAA", url: "https://x.test/" });
  assert.equal(ts.method, "turnstile");
  assert.equal(ts.params.sitekey, "0x4AAA");

  const fc = planTwoCaptchaRequest({ provider: "funcaptcha", sitekey: "PK-1", url: "https://x.test/" });
  assert.equal(fc.method, "funcaptcha");
  assert.equal(fc.params.publickey, "PK-1");
});

test("T153 plan: unsupported provider / missing sitekey / missing pageurl fail cheaply", () => {
  assert.equal(planTwoCaptchaRequest({ provider: "datadome", sitekey: "s", url: "u" }).ok, false);
  assert.equal(planTwoCaptchaRequest({ provider: "datadome", sitekey: "s", url: "u" }).reason, "unsupported_provider");
  assert.equal(planTwoCaptchaRequest({ provider: "recaptcha", url: "u" }).reason, "missing_sitekey");
  assert.equal(planTwoCaptchaRequest({ provider: "recaptcha", sitekey: "s" }).reason, "missing_pageurl");
});

test("T153 plan: forced method + v3/invisible/action/data extras", () => {
  const p = planTwoCaptchaRequest(
    { provider: "recaptcha", sitekey: "6L", url: "https://x.test/" },
    { captchaMethod: "userrecaptcha", captchaVersion: "v3", captchaAction: "submit", captchaMinScore: 0.9, captchaInvisible: true, captchaData: "ds-1" },
  );
  assert.equal(p.ok, true);
  assert.equal(p.params.version, "v3");
  assert.equal(p.params.action, "submit");
  assert.equal(p.params.min_score, 0.9);
  assert.equal(p.params.invisible, 1);
  assert.equal(p.params["data-s"], "ds-1");

  const t = planTwoCaptchaRequest({ provider: "cloudflare", sitekey: "0x", url: "u" }, { captchaData: "td-1" });
  assert.equal(t.params.data, "td-1");
  assert.equal(t.params["data-s"], undefined);
});

// ---------------------------------------------------------------- parse
test("T153 parse: in.php JSON success/pending/error and legacy OK| format", () => {
  const okIn = parseTwoCaptchaResponse('{"errorId":0,"status":"success","requestId":"2122988149"}', { phase: "in" });
  assert.equal(okIn.ok, true);
  assert.equal(okIn.requestId, "2122988149");

  const notReady = parseTwoCaptchaResponse('{"errorId":1,"errorText":"CAPCHA_NOT_READY"}', { phase: "res" });
  assert.equal(notReady.ok, false);
  assert.equal(notReady.pending, true);

  const badKey = parseTwoCaptchaResponse('{"errorId":1,"errorText":"ERROR_KEY_DOES_NOT_MATCH"}', { phase: "in" });
  assert.equal(badKey.ok, false);
  assert.equal(badKey.pending, false);
  assert.equal(badKey.error, "ERROR_KEY_DOES_NOT_MATCH");

  const legacyIn = parseTwoCaptchaResponse("OK|12345", { phase: "in" });
  assert.equal(legacyIn.requestId, "12345");

  const empty = parseTwoCaptchaResponse("", { phase: "in" });
  assert.equal(empty.ok, false);
  assert.equal(empty.error, "empty_response");

  const badJson = parseTwoCaptchaResponse("{oops", { phase: "in" });
  assert.equal(badJson.ok, false);
  assert.equal(badJson.error, "bad_json");
});

test("T153 parse: res.php solution token for recaptcha/turnstile/hcaptcha", () => {
  const rec = parseTwoCaptchaResponse('{"errorId":0,"status":"success","solution":{"gRecaptchaResponse":"03AGdB-full-token"}}', { phase: "res" });
  assert.equal(rec.ok, true);
  assert.equal(rec.token, "03AGdB-full-token");

  const ts = parseTwoCaptchaResponse('{"errorId":0,"solution":{"token":"0.ts-token"}}', { phase: "res" });
  assert.equal(ts.token, "0.ts-token");

  const hc = parseTwoCaptchaResponse('{"errorId":0,"solution":{"hcaptcha":"hc-token"}}', { phase: "res" });
  assert.equal(hc.token, "hc-token");

  const legacy = parseTwoCaptchaResponse("OK|legacy-token", { phase: "res" });
  assert.equal(legacy.token, "legacy-token");

  const noSol = parseTwoCaptchaResponse('{"errorId":0,"status":"success"}', { phase: "res" });
  assert.equal(noSol.ok, false);
  assert.equal(noSol.pending, true);
});

// ---------------------------------------------------------------- config
test("T153 config: args key wins (source=args), storage fallback, empty when unconfigured", async () => {
  const fromArgs = await resolveTwoCaptchaConfig({ captchaApiKey: "ARG-KEY" });
  assert.equal(fromArgs.apiKey, "ARG-KEY");
  assert.equal(fromArgs.source, "args");
  assert.equal(fromArgs.provider, "2captcha");

  const fakeStorage = { get: async (k) => ({ [k]: { provider: "2captcha", apiKey: "STORED-KEY" } }) };
  const fromStorage = await resolveTwoCaptchaConfig({}, { storage: fakeStorage });
  assert.equal(fromStorage.apiKey, "STORED-KEY");
  assert.equal(fromStorage.source, "storage");

  const none = await resolveTwoCaptchaConfig({}, { storage: { get: async () => ({}) } });
  assert.equal(none.apiKey, "");
  assert.equal(none.source, null);

  assert.equal(CAPTCHA_CONFIG_STORAGE_KEY, "oc:captcha_config:v1");
});

// ---------------------------------------------------------------- inject expr
test("T153 inject expression embeds token/callback safely and targets known response fields", () => {
  const expr = buildTwoCaptchaInjectExpression('tok"en', "verifyDemoRecaptcha", true);
  assert.ok(expr.includes('"tok\\"en"'), "token must be JSON-escaped");
  assert.ok(expr.includes("verifyDemoRecaptcha"));
  assert.ok(expr.includes("g-recaptcha-response"));
  assert.ok(expr.includes("cf-turnstile-response"));
  assert.ok(expr.includes("h-captcha-response"));
  assert.ok(expr.includes("___grecaptcha_cfg") === false, "path resolver is generic, no hardcoded cfg");
  assert.ok(/wantSub=true/.test(expr));
});

// ---------------------------------------------------------------- full flow
const FULL_TOKEN = "03AGdBq27lvCYmKkaqDdxWLf-SUPER-SECRET-TOKEN-VALUE";

test("T153 flow: in.php -> poll (pending) -> solution -> inject -> verify, token never leaks", async () => {
  const urls = [];
  let resCalls = 0;
  const fetchText = async (u) => {
    urls.push(u);
    if (u.startsWith(TWO_CAPTCHA_IN_URL)) return '{"errorId":0,"status":"success","requestId":"777"}';
    resCalls++;
    if (resCalls === 1) return '{"errorId":1,"errorText":"CAPCHA_NOT_READY"}';
    return JSON.stringify({ errorId: 0, status: "success", solution: { gRecaptchaResponse: FULL_TOKEN } });
  };
  let injected = null;
  const inject = async (token) => { injected = token; return { injectedCount: 1, callbackInvoked: true, submitted: false }; };
  const verify = async () => true;
  let t = 0;
  const now = () => (t += 4000) - 4000;
  const slept = [];

  const plan = planTwoCaptchaRequest({ provider: "recaptcha", sitekey: "6LfD3PIb", url: "https://2captcha.com/vi/demo/recaptcha-v2-callback" });
  const out = await solveWithTwoCaptcha({
    apiKey: "APIKEY-123456789",
    plan,
    fetchText,
    inject,
    verify,
    sleep: async (ms) => { slept.push(ms); },
    timeoutMs: 60000,
    pollMs: 5000,
    now,
  });

  assert.equal(out.solved, true);
  assert.equal(out.method, "userrecaptcha");
  assert.equal(out.taskId, "777");
  assert.equal(out.tokenMask, `03AG****${FULL_TOKEN.slice(-4)}`);
  assert.equal(injected, FULL_TOKEN, "inject receives the full token (page-side only)");
  assert.equal(urls.length, 3);
  assert.ok(urls[0].includes("method=userrecaptcha") && urls[0].includes("googlekey=6LfD3PIb") && urls[0].includes("key=APIKEY-123456789"));
  assert.ok(urls[1].startsWith(TWO_CAPTCHA_RES_URL) && urls[1].includes("action=get") && urls[1].includes("id=777"));
  assert.deepEqual(slept, [5000, 5000]);

  // Ket qua tra ve agent khong duoc chua full token hay full key.
  const asJson = JSON.stringify(out);
  assert.ok(!asJson.includes(FULL_TOKEN), "full token must not appear in the agent-facing result");
  assert.ok(!asJson.includes("APIKEY-123456789"), "api key must not appear in the agent-facing result");
});

test("T153 flow: in.php error surfaces without polling", async () => {
  const fetchText = async () => '{"errorId":1,"errorText":"ERROR_KEY_DOES_NOT_MATCH"}';
  const out = await solveWithTwoCaptcha({
    apiKey: "BAD",
    plan: planTwoCaptchaRequest({ provider: "recaptcha", sitekey: "s", url: "u" }),
    fetchText,
    inject: async () => ({}),
    sleep: async () => {},
    now: () => 0,
  });
  assert.equal(out.solved, false);
  assert.equal(out.error, "ERROR_KEY_DOES_NOT_MATCH");
});

test("T153 flow: timeout while CAPCHA_NOT_READY", async () => {
  let t = 0;
  const now = () => (t += 30000) - 30000;
  const out = await solveWithTwoCaptcha({
    apiKey: "K",
    plan: planTwoCaptchaRequest({ provider: "cloudflare", sitekey: "0x", url: "u" }),
    fetchText: async (u) => (u.startsWith(TWO_CAPTCHA_IN_URL) ? "OK|999" : "CAPCHA_NOT_READY"),
    inject: async () => ({}),
    sleep: async () => {},
    timeoutMs: 60000,
    pollMs: 5000,
    now,
  });
  assert.equal(out.solved, false);
  assert.equal(out.error, "timeout");
  assert.equal(out.taskId, "999");
});

test("T153 flow: missing key or bad plan fails cheap (no fetch)", async () => {
  let called = 0;
  const fetchText = async () => { called++; return ""; };
  const noKey = await solveWithTwoCaptcha({ apiKey: "", plan: { ok: true, method: "userrecaptcha", params: {} }, fetchText, inject: async () => ({}) });
  assert.equal(noKey.error, "need_api_key");
  const badPlan = await solveWithTwoCaptcha({ apiKey: "K", plan: { ok: false, reason: "missing_sitekey" }, fetchText, inject: async () => ({}) });
  assert.equal(badPlan.error, "missing_sitekey");
  assert.equal(called, 0);
});

// ---------------------------------------------------------------- T154 vision-loop
test("T154 grid probe expression targets real reCAPTCHA bframe selectors", () => {
  const expr = buildChallengeGridProbeExpression();
  for (const sel of ["rc-imageselect-desc-no-canonical", "rc-imageselect-table", "rc-image-tile-target", "rc-imageselect-cell", "recaptcha-verify-button", "rc-imageselect-error-dynamic-more"]) {
    assert.ok(expr.includes(sel), `probe must reference ${sel}`);
  }
});

test("T154 mapChallengeTiles offsets bframe-local cells to absolute viewport coords", () => {
  const cells = [
    { i: 0, x: 60, y: 100, w: 95, h: 95 },
    { i: 1, x: 158, y: 100, w: 95, h: 95 },
  ];
  const tiles = mapChallengeTiles(cells, { x: 483, y: 120 });
  assert.equal(tiles.length, 2);
  assert.deepEqual(tiles[0], { index: 0, x: 543, y: 220, w: 95, h: 95 });
  assert.deepEqual(tiles[1], { index: 1, x: 641, y: 220, w: 95, h: 95 });
});

test("T154 mapChallengeTiles tolerates junk cells and missing offset", () => {
  const tiles = mapChallengeTiles([{ i: "3", x: "10", y: "20", w: 0, h: 0 }, null], {});
  assert.equal(tiles[0].index, 3);
  assert.equal(tiles[0].w, 16, "zero-size cells fall back to a clickable minimum");
  assert.equal(tiles[1].index, 1, "missing index falls back to position");
  assert.deepEqual(mapChallengeTiles(null), []);
});

// ---------------------------------------------------------------- T155 resilience
test("T155 domClickChallengeTarget clicks via main frame first", async () => {
  const calls = [];
  const cdp = {
    send: async (_tab, method, params, opts) => {
      calls.push({ method, sessionId: opts?.sessionId ?? null });
      if (method === "Runtime.evaluate") return { result: { value: { clicked: true, selector: "#cf-turnstile-checkbox", checked: true } } };
      return {};
    },
    listFrames: () => [],
  };
  const out = await domClickChallengeTarget(cdp, 7, {}, null);
  assert.equal(out.clicked, true);
  assert.equal(out.frame, null);
  assert.equal(out.selector, "#cf-turnstile-checkbox");
  assert.equal(calls.length, 1, "main frame hit must not probe OOPIFs");
});

test("T155 domClickChallengeTarget falls through to challenge OOPIF frames only", async () => {
  const cdp = {
    send: async (_tab, method, _params, opts) => {
      if (method !== "Runtime.evaluate") return {};
      if (!opts?.sessionId) return { result: { value: { clicked: false } } };
      return { result: { value: { clicked: true, selector: ".recaptcha-checkbox", checked: true } } };
    },
    listFrames: () => [
      { alias: "f1", sessionId: "s-ads", url: "https://ads.example.com/x" },
      { alias: "f2", sessionId: "s-recaptcha", url: "https://www.google.com/recaptcha/api2/anchor?k=6LfD" },
    ],
  };
  const out = await domClickChallengeTarget(cdp, 7, {}, null);
  assert.equal(out.clicked, true);
  assert.equal(out.frame, "f2", "only recaptcha/turnstile/hcaptcha frames are probed, never ad frames");
});

test("T155 checkbox selector list covers cloudflare, recaptcha and hcaptcha widgets", () => {
  const joined = CHALLENGE_CHECKBOX_SELECTORS.join(" ");
  for (const sel of ["#cf-turnstile-checkbox", ".recaptcha-checkbox", "#recaptcha-anchor", ".h-captcha input[type=checkbox]"]) {
    assert.ok(joined.includes(sel), `missing selector ${sel}`);
  }
});

test("T155 probeChallengeGrid reads OOPIF grid via isolated world when Target domain is blocked", async () => {
  const cdp = {
    listFrames: () => [],
    settleFrames: async () => {},
    rawSend: async () => { throw new Error("Not allowed"); },
    send: async (_tab, method, params) => {
      if (method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "F-main", url: "https://2captcha.com/vi/demo/recaptcha-v2-callback" }, childFrames: [ { frame: { id: "F-bframe", url: "https://www.google.com/recaptcha/api2/bframe?k=x" } } ] } };
      }
      if (method === "Page.createIsolatedWorld") return { executionContextId: 77 };
      if (method === "Runtime.evaluate") {
        if (params?.contextId === 77) {
          return { result: { value: { prompt: "Select all squares with buses", cols: 3, rows: 3, cells: [ { i: 0, x: 50, y: 50, w: 100, h: 100 }, { i: 4, x: 150, y: 150, w: 100, h: 100 } ], verifyButton: { x: 150, y: 320, w: 80, h: 40 }, errorText: null } } };
        }
        if (String(params?.expression || "").includes("getBoundingClientRect")) return { result: { value: { x: 400, y: 100 } } };
        return { result: { value: {} } };
      }
      return {};
    },
  };
  const g = await probeChallengeGrid(cdp, 9);
  assert.ok(g, "grid must be discovered through the isolated world");
  assert.equal(g.frameAlias, "isolated-world");
  assert.equal(g.promptText, "Select all squares with buses");
  assert.equal(g.tiles.length, 2);
  assert.deepEqual(g.tiles[0], { index: 0, x: 450, y: 150, w: 100, h: 100 });
  assert.equal(g.verifyButton.x, 550);
  assert.ok(Array.isArray(g.challengeRect) && g.challengeRect.length === 4);
});

// ---------------------------------------------------------------- T156 challenge shot/answer
test("T156 makeChallengeId is deterministic per grid and changes for stale grids", () => {
  const grid = { promptText: "select buses", tiles: [ { index: 0, x: 10, y: 20 }, { index: 1, x: 30, y: 40 } ] };
  const a = makeChallengeId(7, grid, 1000);
  const b = makeChallengeId(7, grid, 1000);
  const c = makeChallengeId(7, { ...grid, promptText: "select cars" }, 1000);
  const d = makeChallengeId(7, grid, 1001);
  const e = makeChallengeId(8, grid, 1000);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.notEqual(a, e);
  assert.match(a, /^c[0-9a-z]+$/);
});

test("T156 remember/takeChallenge rejects stale ids and foreign tabs", () => {
  const grid = { promptText: "select buses", tiles: [ { index: 0, x: 10, y: 20, w: 90, h: 90 } ], challengeRect: [0, 0, 100, 100], verifyButton: { x: 50, y: 90 } };
  const id = rememberChallenge(5, grid);
  assert.ok(id);
  assert.deepEqual(takeChallenge(5, id).grid, grid);
  assert.equal(takeChallenge(6, id), null, "another tab must not consume the challenge");
  assert.equal(takeChallenge(5, "cdeadbeef"), null);
  assert.equal(takeChallenge(5, ""), null);
});


test("T156 geometricGridFromRect supports 3x3 and 4x4 real reCAPTCHA layouts", () => {
  const g3 = geometricGridFromRect([100, 20, 508, 608], 3, 3);
  const g4 = geometricGridFromRect([100, 20, 508, 608], 4, 4);
  assert.equal(g3.tiles.length, 9);
  assert.equal(g4.tiles.length, 16);
  assert.equal(g4.tiles[15].index, 15);
  assert.ok(g4.tiles[15].x > g4.tiles[14].x);
  assert.equal(g4.verifyButton.x, 508 - 70);
  assert.equal(g4.verifyButton.y, 608 - 32);
  assert.equal(g4.gridSource, "geometric");
  assert.deepEqual(geometricGridFromCaptcha([100, 20, 508, 608], 3, 3), g3, "captcha facade must re-export the grid helper");
});

test("T158 GeeTest slider probe computes gap/piece offset from canvas pixels", () => {
  const expr = geeTestSliderProbeExpression();
  assert.equal(expr, geeTestProbeFromCaptcha(), "captcha facade must re-export the probe");
  for (const token of ["canvas", "getImageData", "offsetLeft", "offsetCenter", "piece", "gap"]) assert.ok(expr.includes(token), `missing ${token}`);
  // Full-background diff is the ground-truth gap; gray component stays as fallback.
  for (const token of ["fullbg-diff", "gray-component", "method"]) assert.ok(expr.includes(token), `missing ${token}`);
  // v4 CSS background-image path (gt4/nopecha) with Sobel+NCC.
  for (const token of ["v4-bg-image", "geetest_bg", "geetest_slice_bg", "createImageBitmap", "Sobel"]) assert.ok(expr.includes(token) || token === "Sobel" && expr.includes("Math.hypot"), `missing ${token}`);
});

test("T162 xCaptcha text/click pages get a vision handoff instead of No checkbox", () => {
  const src = readFileSync(new URL("../../lib/captcha/challenge.mjs", import.meta.url), "utf8");
  assert.ok(src.includes("xcaptcha"), "xcaptcha provider detection missing");
  assert.ok(collectBotFromCaptcha().includes("xcaptcha"), "captcha facade must re-export the bot probe");
  assert.ok(src.includes('? "checkbox" : "vision"'), "vision fallback missing");
  assert.ok(src.includes('R("vision"'), "vision branch missing");
  assert.ok(src.includes("challengeRect: rect"), "vision rect missing");
  assert.ok(src.includes("viewport:{w:innerWidth,h:innerHeight}"), "viewport missing");
  assert.ok(src.includes('e === "xcaptcha"') && src.includes("button.primary"), "xcaptcha DOM confirm missing");
  assert.ok(src.includes('e === "recaptcha_v3"') && src.includes("grecaptcha.execute"), "recaptcha v3 execute missing");
  const xp = xCaptchaProbeExpression();
  for (const token of ["#_2cFrame2", ".cell", "button.primary", "sprite"]) assert.ok(xp.includes(token), `xcaptcha probe missing ${token}`);
});

// ---------------------------------------------------------------- T163 frame context
const FRAME_TREE = {
  frame: { id: "F-main", url: "https://xcaptcha.com/app/demo", name: "" },
  childFrames: [
    { frame: { id: "F-static", url: "https://static.xcaptcha.com/index.html?lang=en", name: "_2cFrame1" } },
    { frame: { id: "F-api", url: "https://api.xcaptcha.com/captcha/abc/?client_id=x", name: "_2cFrame2" } },
  ],
};

test("T163 frame tree: flatten + pick by url regex and by predicate", () => {
  const frames = flattenFrames(FRAME_TREE);
  assert.equal(frames.length, 3);
  assert.equal(pickFrame(FRAME_TREE, /api\.xcaptcha\.com/).frameId, "F-api");
  assert.equal(pickFrame(FRAME_TREE, (f) => f.name === "_2cFrame2").frameId, "F-api");
  assert.equal(pickFrame(FRAME_TREE, /google\.com/), null);
  assert.equal(pickFrame(FRAME_TREE, null), null);
  assert.deepEqual(flattenFrames(null), []);
});

test("T163 resolveFrameContext returns an isolated-world context, null on blocked CDP", async () => {
  const send = async (_t, method) => {
    if (method === "Page.getFrameTree") return { frameTree: FRAME_TREE };
    if (method === "Page.createIsolatedWorld") return { executionContextId: 42 };
    return {};
  };
  const ctx = await resolveFrameContext({ send }, 5, /api\.xcaptcha\.com/);
  assert.deepEqual({ frameId: ctx.frameId, contextId: ctx.contextId, name: ctx.name }, { frameId: "F-api", contextId: 42, name: "_2cFrame2" });
  assert.equal(await resolveFrameContext({ send }, 5, /google\.com/), null, "absent frame returns null");

  const blocked = { send: async () => { throw new Error("Not allowed"); } };
  assert.equal(await resolveFrameContext(blocked, 5, /api\.xcaptcha\.com/), null, "blocked Page domain must not throw");
  assert.deepEqual(await frameTreeSummary(blocked, 5), []);
});

test("T163 evalInFrameContext targets contextId and refuses a missing context", async () => {
  const seen = [];
  const cdp = { send: async (_t, method, params) => { seen.push({ method, contextId: params?.contextId ?? null }); return { result: { value: { ok: true } } }; } };
  assert.deepEqual(await evalInFrameContext(cdp, 5, { contextId: 77 }, "1+1"), { ok: true });
  assert.deepEqual(seen, [{ method: "Runtime.evaluate", contextId: 77 }]);
  assert.equal(await evalInFrameContext(cdp, 5, null, "1+1"), null);
});

// ---------------------------------------------------------------- T164 xcaptcha expressions
test("T164 xcaptcha expressions: frame-local probe/click/token, never contentDocument", () => {
  const probe = xCaptchaFrameProbeExpression();
  for (const t of [".cell", "button.primary", "gridTemplateColumns", "boxes", "confirm"]) assert.ok(probe.includes(t), `probe missing ${t}`);
  assert.ok(!probe.includes("contentDocument"), "frame-local probe must not touch contentDocument");

  const click = xCaptchaFrameClickExpression([1, 6]);
  assert.ok(click.includes("[1,6]"), "cell indices must be JSON-embedded exactly");
  assert.ok(click.includes("button.primary") && click.includes("disabled"), "confirm must be gated on disabled");
  assert.ok(!click.includes("contentDocument"));
  assert.ok(xCaptchaFrameClickExpression([2, 5], { confirm: false }).includes("false&&!disabled"), "confirm:false must not click");

  const tok = xCaptchaTokenExpression();
  for (const t of ["wcaptcha_response", "__wcaptcha", "solved", "mask"]) assert.ok(tok.includes(t), `token expr missing ${t}`);

  // Escaping regressions (\\s in a template literal) would make these unparsable.
  for (const e of [probe, click, tok, xCaptchaProbeExpression()]) assert.doesNotThrow(() => new Function(`return ${e}`));
});

test("T164 maskXCaptchaToken never returns a full token", () => {
  assert.equal(maskXCaptchaToken(""), "");
  assert.equal(maskXCaptchaToken(null), "");
  assert.equal(maskXCaptchaToken("none"), "");
  assert.equal(maskXCaptchaToken("abc123"), "****");
  assert.equal(maskXCaptchaToken("abcd1234efgh"), "abcd****efgh");
  assert.ok(!maskXCaptchaToken("abcd1234efgh").includes("1234"));
});

test("T164 xCaptchaFrameMatch accepts both deployments and rejects decoys", () => {
  assert.equal(xCaptchaFrameMatch({ name: "_2cFrame2", url: "https://xcaptcha.com/app/demo" }), true, "name wins before the src swap");
  assert.equal(xCaptchaFrameMatch({ name: "", url: "https://api.xcaptcha.com/captcha/abc/?client_id=x" }), true);
  assert.equal(xCaptchaFrameMatch({ name: "", url: "https://2captcha.com/captcha/api.xcaptcha.com/captcha/abc/" }), true);
  assert.equal(xCaptchaFrameMatch({ name: "_2cFrame1", url: "https://static.xcaptcha.com/index.html?lang=en" }), false);
  assert.equal(xCaptchaFrameMatch(null), false);
});

test("T164 xcaptcha index mapping: cell boxes keep 0..7 order and iframe offset", () => {
  const boxes = [{ i: 0, x: 10, y: 150, w: 139, h: 50 }, { i: 1, x: 151, y: 150, w: 139, h: 50 }, { i: 6, x: 10, y: 306, w: 139, h: 50 }];
  const tiles = mapChallengeTiles(boxes, { x: 483, y: 120 });
  assert.deepEqual(tiles.map((t) => t.index), [0, 1, 6], "index comes from the frame box i, not array position");
  assert.deepEqual(tiles[2], { index: 6, x: 493, y: 426, w: 139, h: 50 });
});

// ---------------------------------------------------------------- T165 xcaptcha solve
const XCAP_TREE = {
  frame: { id: "F-main", url: "https://xcaptcha.com/app/demo" },
  childFrames: [
    { frame: { id: "F-static", url: "https://static.xcaptcha.com/index.html?lang=en", name: "_2cFrame1" } },
    { frame: { id: "F-api", url: "https://api.xcaptcha.com/captcha/abc/?client_id=x", name: "_2cFrame2" } },
  ],
};
const XCAP_PROBE_OK = { ok: true, cells: 8, cols: 2, rows: 4, selected: 2, instruction: "Assemble from 2 elements the same code as shown above", boxes: [{ i: 0, x: 10, y: 150, w: 139, h: 50 }], confirm: { exists: true, disabled: false, text: "Confirm" }, error: "" };
const XCAP_CLICK_OK = { ok: true, cells: 8, clicked: [1, 6], skipped: [], selected: 2, cellClasses: ["cell", "cell"], confirm: { disabled: false, clicked: true, text: "Confirm" } };
const XCAP_TOKEN_OK = { present: true, length: 64, solved: true, valueIsNone: false, mask: "abcd****efgh", field: "wcaptcha_response" };
const XCAP_TOKEN_EMPTY = { present: false, length: 0, solved: false, valueIsNone: true, mask: "", field: "wcaptcha_response" };

function makeXcapCdp({ tree = XCAP_TREE, sameOrigin = null, frameProbe = XCAP_PROBE_OK, click = XCAP_CLICK_OK, offset = { x: 483, y: 120, w: 300, h: 455 }, token = (n) => (n === 0 ? XCAP_TOKEN_EMPTY : XCAP_TOKEN_OK) } = {}) {
  const calls = [];
  let tokenReads = 0;
  const cdp = {
    calls,
    settleFrames: async () => {},
    listFrames: () => [],
    send: async (_tab, method, params = {}) => {
      const expr = String(params?.expression || "");
      calls.push({ method, contextId: params?.contextId ?? null, expr });
      if (method === "Page.getFrameTree") return { frameTree: tree };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 42 };
      if (method !== "Runtime.evaluate") return {};
      if (params?.contextId === 42) {
        if (expr.includes("gridTemplateColumns")) return { result: { value: frameProbe } };
        if (expr.includes("await new Promise")) return { result: { value: click } };
        return { result: { value: {} } };
      }
      if (expr.includes("iframe[name=")) return { result: { value: offset } };
      if (expr.includes("__wcaptcha")) return { result: { value: typeof token === "function" ? token(tokenReads++) : token } };
      if (expr.includes("await new Promise")) return { result: { value: click } };
      if (expr.includes("_2cFrame2")) return { result: { value: sameOrigin } };
      return { result: { value: {} } };
    },
  };
  return cdp;
}

const solveXcap = async (cdp, tiles = [1, 6]) => executeSolveChallenge(cdp, 11, { solveChallenge: true, challengeType: "xcaptcha", challengeTiles: tiles }, { sessionId: null, sleep: async () => {} });

test("T165 OOPIF xcaptcha: contentDocument null -> isolated world, strict token, masked evidence", async () => {
  const cdp = makeXcapCdp({ sameOrigin: null });
  const r = await solveXcap(cdp);
  assert.equal(r.data.solved, true);
  assert.equal(r.data.archetype, "xcaptcha");
  assert.equal(r.data.via, "isolated-world");
  assert.equal(r.data.sameOrigin, false);
  assert.equal(r.data.frameId, "F-api");
  assert.equal(r.data.frameOrigin, "https://api.xcaptcha.com");
  assert.deepEqual(r.data.tiles, [1, 6]);
  assert.deepEqual(r.data.clicked, [1, 6]);
  assert.equal(r.data.cells, 8);
  assert.equal(r.data.cols, 2);
  assert.equal(r.data.rows, 4);
  assert.equal(r.data.tokenMask, "abcd****efgh");
  assert.equal(r.data.tokenLength, 64);
  assert.equal(r.data.wcaptchaSolved, true);
  assert.equal(cdp.calls.filter((c) => c.method === "Page.createIsolatedWorld").length, 1);
  const clickCalls = cdp.calls.filter((c) => c.contextId === 42 && c.expr.includes("await new Promise"));
  assert.equal(clickCalls.length, 1, "exactly one frame click round-trip");
  assert.ok(clickCalls[0].expr.includes("[1,6]"), "tile indices must be used verbatim in the frame");
});

test("T165 xcaptcha never reports success without the wcaptcha token", async () => {
  const cdp = makeXcapCdp({ token: XCAP_TOKEN_EMPTY });
  const r = await solveXcap(cdp);
  assert.equal(r.data.solved, false);
  assert.equal(r.data.tokenPresent, false);
  assert.ok(!r.data.tokenMask, "no token mask without a token");
  assert.ok(Array.isArray(r.data.clicked), "cells were still attempted");
  assert.ok(!JSON.stringify(r.data).includes('"solved":true'), "no fake pass");
});

test("T165 xcaptcha stops when the widget keeps Confirm disabled", async () => {
  const cdp = makeXcapCdp({ click: { ok: true, cells: 8, clicked: [1, 6], skipped: [], selected: 1, cellClasses: ["cell"], confirm: { disabled: true, clicked: false } } });
  const r = await solveXcap(cdp);
  assert.equal(r.data.solved, false);
  assert.equal(r.data.errorCode, "xcaptcha_confirm_disabled");
  assert.equal(r.data.selected, 1);
  assert.ok(!r.data.tokenMask, "no token evidence when confirm stays disabled");
  const tokenCalls = cdp.calls.filter((c) => c.expr.includes("__wcaptcha"));
  assert.equal(tokenCalls.length, 1, "only the pre-flight token read; no polling after a blocked confirm");
});

test("T165 same-origin login path is unchanged and skips the frame tree", async () => {
  const cdp = makeXcapCdp({ sameOrigin: { ok: true, cells: 8, confirm: { disabled: false, text: "Confirm" } }, click: { ok: true, cells: 8, clicked: [0, 3], skipped: [], selected: 2, confirm: { disabled: false, clicked: true } } });
  const r = await solveXcap(cdp, [0, 3]);
  assert.equal(r.data.solved, true);
  assert.equal(r.data.via, "same-origin");
  assert.equal(r.data.sameOrigin, true);
  assert.equal(r.data.frameId, null);
  assert.deepEqual(r.data.clicked, [0, 3]);
  assert.equal(cdp.calls.filter((c) => c.method === "Page.getFrameTree").length, 0, "contentDocument path must not resolve frames");
});

test("T165 xcaptcha fails closed when the frame is missing, with ids-only topology", async () => {
  const cdp = makeXcapCdp({ tree: { frame: { id: "F-main", url: "https://xcaptcha.com/app/demo" } } });
  const r = await solveXcap(cdp);
  assert.equal(r.data.solved, false);
  assert.equal(r.data.errorCode, "xcaptcha_frame_not_found");
  assert.deepEqual(r.data.frames.map((f) => f.frameId), ["F-main"]);
  assert.ok(!JSON.stringify(r.data).includes("token"), "no token field on a failed resolve");
});



// ---------------------------------------------------------------- T166 xcaptcha shot/answer
test("T166 challenge_shot finds the xcaptcha OOPIF grid and offsets cells by the iframe rect", async () => {
  const boxes = [
    { i: 0, x: 10, y: 150, w: 139, h: 50 }, { i: 1, x: 151, y: 150, w: 139, h: 50 },
    { i: 2, x: 10, y: 202, w: 139, h: 50 }, { i: 3, x: 151, y: 202, w: 139, h: 50 },
    { i: 4, x: 10, y: 254, w: 139, h: 50 }, { i: 5, x: 151, y: 254, w: 139, h: 50 },
    { i: 6, x: 10, y: 306, w: 139, h: 50 }, { i: 7, x: 151, y: 306, w: 139, h: 50 },
  ];
  const cdp = makeXcapCdp({ frameProbe: { ...XCAP_PROBE_OK, boxes, confirm: { exists: true, disabled: true, text: "Confirm", box: { x: 100, y: 380, w: 100, h: 30 } } } });
  const g = await probeChallengeGrid(cdp, 11);
  assert.ok(g, "grid must be discovered through the isolated world");
  assert.equal(g.gridSource, "xcaptcha-frame");
  assert.equal(g.frameAlias, "xcaptcha-frame");
  assert.equal(g.cols, 2);
  assert.equal(g.rows, 4);
  assert.equal(g.tiles.length, 8);
  assert.deepEqual(g.tiles.map((t) => t.index).slice(0, 2), [0, 1]);
  assert.deepEqual(g.tiles[6], { index: 6, x: 493, y: 426, w: 139, h: 50 });
  assert.equal(g.tiles[7].x, 634, "second column keeps the 141px horizontal step");
  assert.deepEqual(g.verifyButton, { x: 583, y: 500, w: 100, h: 30 });
  assert.deepEqual(g.challengeRect, [483, 120, 783, 575]);
  assert.equal(g.frameOrigin, "https://api.xcaptcha.com");
  assert.equal(g.sameOrigin, false);
});

test("T166 challenge_answer clicks xcaptcha cells in-frame, never by viewport coordinate", async () => {
  const grid = { gridSource: "xcaptcha-frame", promptText: "Assemble from 2 elements", cols: 2, rows: 4, tiles: [{ index: 2 }, { index: 5 }], verifyButton: null, challengeRect: [483, 120, 783, 575] };
  const challengeId = rememberChallenge(11, grid);
  const cdp = makeXcapCdp({ click: { ok: true, cells: 8, clicked: [2, 5], skipped: [], selected: 2, confirm: { disabled: false, clicked: true } } });
  const r = await executeSolveChallenge(cdp, 11, { solveChallenge: true, challengeType: "challenge_answer", challengeId, challengeTiles: [2, 5] }, { sessionId: null, sleep: async () => {} });
  assert.equal(r.data.solved, true);
  assert.deepEqual(r.data.clickedTiles, [2, 5]);
  assert.equal(r.data.confirmClicked, true);
  assert.equal(r.data.frameId, "F-api");
  assert.equal(r.data.frameOrigin, "https://api.xcaptcha.com");
  assert.equal(r.data.tokenMask, "abcd****efgh");
  const frameClicks = cdp.calls.filter((c) => c.contextId === 42 && c.expr.includes("await new Promise"));
  assert.equal(frameClicks.length, 1);
  assert.ok(frameClicks[0].expr.includes("[2,5]"));
  assert.equal(cdp.calls.filter((c) => c.method === "Input.dispatchMouseEvent").length, 0, "OOPIF widget must not be clicked by coordinate");
});

// ---------------------------------------------------------------- T167 xcaptcha panel opener
const XCAP_BOXES_8 = [{ i: 0, x: 10, y: 150, w: 139, h: 50 }, { i: 1, x: 151, y: 150, w: 139, h: 50 }, { i: 2, x: 10, y: 202, w: 139, h: 50 }, { i: 3, x: 151, y: 202, w: 139, h: 50 }, { i: 4, x: 10, y: 254, w: 139, h: 50 }, { i: 5, x: 151, y: 254, w: 139, h: 50 }, { i: 6, x: 10, y: 306, w: 139, h: 50 }, { i: 7, x: 151, y: 306, w: 139, h: 50 }];
const XCAP_PROBE_8 = { ...XCAP_PROBE_OK, cells: 8, boxes: XCAP_BOXES_8 };

function makePanelCdp({ openOnClick = true, initiallyOpen = false, cellsAfter = 8 } = {}) {
  const calls = [];
  let opened = initiallyOpen;
  let tokenReads = 0;
  const tree = {
    frame: { id: "F-main", url: "https://xcaptcha.com/app/demo" },
    childFrames: [
      { frame: { id: "F-anchor", url: "https://static.xcaptcha.com/index.html?lang=en", name: "_2cFrame1" } },
      { frame: { id: "F-api", url: "https://api.xcaptcha.com/captcha/abc/?client_id=x", name: "_2cFrame2" } },
    ],
  };
  const cdp = {
    calls, settleFrames: async () => {}, listFrames: () => [],
    send: async (_tab, method, params = {}) => {
      const expr = String(params?.expression || "");
      calls.push({ method, contextId: params?.contextId ?? null, frameId: params?.frameId ?? null, expr });
      if (method === "Page.getFrameTree") return { frameTree: tree };
      if (method === "Page.createIsolatedWorld") return { executionContextId: params.frameId === "F-anchor" ? 21 : 42 };
      if (method !== "Runtime.evaluate") return {};
      if (params?.contextId === 21) { if (openOnClick) opened = true; return { result: { value: { ok: true, id: "checkbox" } } }; }
      if (params?.contextId === 42) {
        const cells = opened ? cellsAfter : 0;
        if (expr.includes("gridTemplateColumns")) return { result: { value: cells === 8 ? XCAP_PROBE_8 : { ok: false, cells: 0, boxes: [], confirm: { exists: false, disabled: null } } } };
        if (expr.includes("await new Promise")) { const m = /pick=\[([^\]]*)\]/.exec(expr); return { result: { value: { ...XCAP_CLICK_OK, clicked: m && m[1] ? m[1].split(",").map(Number) : [] } } }; }
        return { result: { value: {} } };
      }
      if (expr.includes("iframe[name=")) return { result: { value: { x: 483, y: 120, w: 300, h: 455 } } };
      if (expr.includes("__wcaptcha")) return { result: { value: tokenReads++ === 0 ? XCAP_TOKEN_EMPTY : XCAP_TOKEN_OK } };
      return { result: { value: {} } };
    },
  };
  return cdp;
}
const anchorCalls = (cdp) => cdp.calls.filter((c) => c.contextId === 21);

test("T167 openXCaptchaPanel clicks #checkbox in _2cFrame1 and reports frame2 cells", async () => {
  const cdp = makePanelCdp();
  const r = await openXCaptchaPanel(cdp, 11, { sleep: async () => {} });
  assert.equal(anchorCalls(cdp).length, 1, "anchor frame must be evaluated exactly once");
  assert.ok(anchorCalls(cdp)[0].expr.includes("#checkbox"), "must click the anchor checkbox, not a coordinate");
  assert.equal(r.opened, true);
  assert.equal(r.clicked, true);
  assert.equal(r.cells, 8);
  assert.equal(r.frameId, "F-api");
  assert.equal(r.frameOrigin, "https://api.xcaptcha.com");
  assert.equal(r.anchorOrigin, "https://static.xcaptcha.com");
  assert.deepEqual(r.challengeRect, [483, 120, 783, 575]);
});

test("T167 xcaptcha solve auto-opens a closed panel once, then continues", async () => {
  const cdp = makePanelCdp();
  const r = await executeSolveChallenge(cdp, 11, { solveChallenge: true, challengeType: "xcaptcha", challengeTiles: [1, 6] }, { sessionId: null, sleep: async () => {} });
  assert.equal(anchorCalls(cdp).length, 1, "opener runs once");
  assert.equal(r.data.solved, true);
  assert.equal(r.data.cells, 8);
  assert.equal(r.data.via, "isolated-world");
  assert.deepEqual(r.data.clicked, [1, 6]);
  assert.equal(r.data.tokenMask, "abcd****efgh");
});

test("T167 no opener when frame2 already has cells", async () => {
  const cdp = makePanelCdp({ initiallyOpen: true });
  const r = await executeSolveChallenge(cdp, 11, { solveChallenge: true, challengeType: "xcaptcha", challengeTiles: [0, 7] }, { sessionId: null, sleep: async () => {} });
  assert.equal(anchorCalls(cdp).length, 0, "already-open panel must not be re-opened");
  assert.equal(r.data.solved, true);
  assert.deepEqual(r.data.clicked, [0, 7]);
});

test("T167 panel still closed after the click hands off to a visual selection, never a blind confirm", async () => {
  const cdp = makePanelCdp({ openOnClick: false });
  const r = await executeSolveChallenge(cdp, 11, { solveChallenge: true, challengeType: "xcaptcha", challengeTiles: [2, 5] }, { sessionId: null, sleep: async () => {} });
  assert.equal(anchorCalls(cdp).length, 1);
  assert.equal(r.data.solved, false);
  assert.equal(r.data.errorCode, "xcaptcha_panel_closed");
  assert.equal(r.data.requiresVisualSelection, true);
  assert.equal(r.data.cells, 0);
  assert.equal(r.data.challengeRect, null);
  assert.equal(r.data.anchor.clicked, true);
  assert.equal(cdp.calls.filter((c) => c.contextId === 42 && c.expr.includes("await new Promise")).length, 0, "no confirm click without cells");
});



test("focus policy: ensureTabAwake wakes the tab but never focuses the OS window", async () => {
  const calls = [];
  const prev = globalThis.chrome;
  globalThis.chrome = {
    tabs: {
      get: async (id) => ({ id, active: false, windowId: 42 }),
      update: async (id, props) => { calls.push(["tabs.update", id, props]); },
    },
    windows: { update: async (id, props) => { calls.push(["windows.update", id, props]); } },
  };
  const sent = [];
  const cdp = { send: async (id, method) => { sent.push(method); return {}; } };
  try {
    await ensureTabAwake(cdp, 7, { sleep: async () => {} });
  } finally {
    globalThis.chrome = prev;
  }
  assert.equal(calls.filter((c) => c[0] === "windows.update").length, 0, "must not steal OS focus on a wake-up");
  assert.equal(calls.filter((c) => c[0] === "tabs.update").length, 1, "tab still wakes the renderer");
  assert.ok(sent.includes("Emulation.setFocusEmulationEnabled"));
  assert.ok(sent.includes("Page.setWebLifecycleState"));
});
