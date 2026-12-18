// test/live/captcha-demo-2captcha.mjs — T153 live acceptance on the public 2captcha demo.
//
// Target: https://2captcha.com/vi/demo/recaptcha-v2-callback
//   (demo sandbox do chính 2captcha cung cấp để test tích hợp — không phải site production)
//
// Required steps (no API key, no network spend):
//   1. open the demo page and wait for the real reCAPTCHA v2 widget
//   2. inspect_params detects provider/sitekey/callback paths + reports whether a
//      2captcha key is configured (flag only, never the key)
//   3. when unconfigured: solve attempt fails cheap with E_BAD_ARGS (no network call)
//
// Paid step (only with env TWOCAPTCHA_API_KEY):
//   4. one chrome_act call solves the real widget end-to-end via the 2captcha API,
//      injects the token through the discovered callback, and verifies tokenPresent.
//      The full token must never appear in the tool result (mask only).
//
// The key is read from the environment only; it is never written to any file.

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const DEMO_URL = "https://2captcha.com/vi/demo/recaptcha-v2-callback";
const DEMO_SITEKEY = "6LfD3PIbAAAAAJs_eEHvoOl75_83eXSqpPSRFJ_u";
const API_KEY = String(process.env.TWOCAPTCHA_API_KEY || "").trim();

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);
const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      m.error ? p.reject(Object.assign(new Error(m.error.message), { code: m.error.code })) : p.resolve(m.result);
    }
  }
});
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", reject);
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "captcha-demo-live" } }));
const call = (method, params = {}, ms = 60000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${ms}ms`));
    }, ms);
    pending.set(id, {
      resolve: (v) => { clearTimeout(t); resolve(v); },
      reject: (e) => { clearTimeout(t); reject(e); },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "captcha-demo-live" }, ms);

const rows = [];
const step = async (name, fn) => {
  try {
    const detail = await fn();
    rows.push({ name, ok: true, skipped: false, detail });
    console.log(`PASS ${name} ${JSON.stringify(detail).slice(0, 300)}`);
  } catch (e) {
    rows.push({ name, ok: false, skipped: false, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};
const skip = (name, reason) => {
  rows.push({ name, ok: true, skipped: true, detail: reason });
  console.log(`SKIP ${name}: ${reason}`);
};

let tabId = null;
let browser = null;
let twoCaptchaConfigured = false;
let noCostSolved = false;
try {
  const browsers = await call("browsers");
  const candidates = [];
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 4000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  browser = candidates[0]?.id ?? null;
  if (!browser) throw new Error("No browser with extension v2.13+; reload the extension first");

  await step("open 2captcha recaptcha-v2-callback demo", async () => {
    const r = await tool("tabs_open", { url: DEMO_URL, active: false, newTab: true, browser, waitUntil: "load", timeoutMs: 30000 });
    tabId = r.data.tabId;
    return { tabId, url: r.data.url };
  });

  await step("real reCAPTCHA v2 widget rendered", async () => {
    const w = await tool(
      "wait_for",
      { tabId, browser, selector: 'iframe[src*="recaptcha"], iframe[src*="google.com"], textarea[name="g-recaptcha-response"]', timeoutMs: 30000 },
      40000,
    ).catch(async () => {
      // wait_for selector có thể không hỗ trợ iframe; fallback: poll bằng evaluate.
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const ev = await tool("evaluate", {
          tabId,
          browser,
          expression:
            "Boolean(document.querySelector('iframe[src*=\"recaptcha\"],iframe[src*=\"google.com\"]')||document.querySelector('textarea[name=\"g-recaptcha-response\"]')||document.querySelector('.g-recaptcha'))",
        });
        if (ev.data?.value === true) return { data: { value: true, via: "evaluate-poll" } };
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new Error("reCAPTCHA widget not found within 30s");
    });
    if (!w?.data) throw new Error("widget wait returned no data");
    return { widget: true };
  });

  await step("inspect_params detects sitekey + callback discovery surface", async () => {
    const r = await tool("click", { tabId, browser, challengeType: "inspect_params" }, 20000);
    twoCaptchaConfigured = Boolean(r.data?.twoCaptchaConfigured);
    const sitekey = String(r.data?.sitekey || "");
    if (!sitekey) throw new Error(`no sitekey detected: ${JSON.stringify(r.data)}`);
    if (sitekey !== DEMO_SITEKEY) throw new Error(`unexpected sitekey ${sitekey.slice(0, 12)}... (demo key expected)`);
    return {
      provider: r.data?.provider ?? null,
      sitekey: `${sitekey.slice(0, 8)}...`,
      pageUrl: String(r.data?.pageUrl || "").slice(0, 60),
      callbackPaths: (r.data?.callbackPaths ?? []).slice(0, 3),
      hasResponseField: Boolean(r.data?.hasResponseField),
      twoCaptchaConfigured,
      twoCaptchaKeySource: r.data?.twoCaptchaKeySource ?? null,
    };
  });

  {
    const name = "no-cost human checkbox solve (real Google reCAPTCHA)";
    try {
      const r = await tool("click", { tabId, browser, solveChallenge: true, human: true, challengeType: "checkbox" }, 90000);
      if (r.data?.solved) {
        noCostSolved = true;
        rows.push({ name, ok: true, skipped: false, detail: { solved: true, via: "human-checkbox", tokenPresent: r.data.tokenPresent, x: r.data.x, y: r.data.y } });
        console.log(`PASS ${name} {"solved":true,"via":"human-checkbox","tokenPresent":${Boolean(r.data.tokenPresent)}}`);
      } else if (r.data?.requiresVisualSelection || r.data?.requiresCoordinates) {
        skip(name, "Google escalated to an image challenge; the paid 2captcha API step is required to finish");
      } else {
        rows.push({ name, ok: false, skipped: false, error: `not solved: ${JSON.stringify(r.data ?? {}).slice(0, 220)}` });
        console.log(`FAIL ${name}: not solved ${JSON.stringify(r.data ?? {}).slice(0, 220)}`);
      }
    } catch (e) {
      rows.push({ name, ok: false, skipped: false, error: e.message });
      console.log(`FAIL ${name}: ${e.message}`);
    }
  }

  if (!noCostSolved && !twoCaptchaConfigured && !API_KEY) {
    await step("unconfigured solve fails cheap (E_BAD_ARGS, no network)", async () => {
      try {
        await tool("click", { tabId, browser, solveChallenge: true, captchaProvider: "2captcha" }, 20000);
        throw new Error("solve unexpectedly succeeded without a key");
      } catch (e) {
        if (/unexpectedly succeeded/.test(e.message)) throw e;
        if (!/E_BAD_ARGS|API key/i.test(e.message)) throw new Error(`unexpected error: ${e.message}`);
        return { refused: "E_BAD_ARGS", spent: 0 };
      }
    });
  } else {
    skip("unconfigured solve fails cheap", "a 2captcha key is already configured; step would spend money");
  }

  if (!noCostSolved && (API_KEY || twoCaptchaConfigured)) {
    await step("LIVE solve via 2captcha API (1 call, token masked)", async () => {
      const solveArgs = {
        tabId,
        browser,
        solveChallenge: true,
        captchaProvider: "2captcha",
        captchaTimeoutMs: 240000,
        captchaPollMs: 5000,
      };
      if (API_KEY) solveArgs.captchaApiKey = API_KEY;
      const r = await tool("click", solveArgs, 300000);
      const asJson = JSON.stringify(r);
      if (API_KEY && asJson.includes(API_KEY)) throw new Error("API key leaked into tool result");
      if (!r.data?.solved) throw new Error(`not solved: ${JSON.stringify(r.data).slice(0, 300)}`);
      if (r.data.archetype !== "api_2captcha") throw new Error(`archetype=${r.data.archetype}`);
      if (r.data.tokenMask && !/\*{4}/.test(String(r.data.tokenMask))) throw new Error("tokenMask not masked");
      return {
        solved: true,
        method: r.data.method,
        taskId: r.data.taskId,
        tokenMask: r.data.tokenMask,
        waitedMs: r.data.waitedMs,
        callbackInvoked: r.data.callbackInvoked,
        injectedCount: r.data.injectedCount,
        callbackName: r.data.callbackName,
        keySource: r.data.keySource,
      };
    });
  } else if (!noCostSolved) {
    skip("LIVE solve via 2captcha API", "set TWOCAPTCHA_API_KEY env or configure chrome.storage.local 'oc:captcha_config:v1' to run the paid solve (spends 2captcha balance)");
  }
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser }).catch(() => {});
  ws.close();
}

const failed = rows.filter((r) => !r.ok);
const skipped = rows.filter((r) => r.skipped);
console.log(`\n${rows.length - failed.length - skipped.length}/${rows.length} steps passed, ${skipped.length} skipped, ${failed.length} failed`);
if (failed.length) {
  for (const f of failed) console.error(`- ${f.name}: ${f.error}`);
  process.exitCode = 1;
} else if (!noCostSolved && !API_KEY && !twoCaptchaConfigured) {
  console.log("NOTE: full acceptance (real solve on the demo page) requires a 2captcha key (env TWOCAPTCHA_API_KEY or chrome.storage.local 'oc:captcha_config:v1'); required no-key steps all passed.");
}
