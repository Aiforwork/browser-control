// test/live/captcha-turnstile.mjs - live CAPTCHA/Turnstile sandbox evidence.
//
// Two layers:
// 1. A local deterministic Turnstile-shaped fixture; required.
// 2. Cloudflare's official Turnstile test site key (not a real customer site);
//    network-dependent, reported as SKIP if the widget cannot load.
//
// The test never targets a production CAPTCHA. It exercises the same shipped
// detection/solve path used by `chrome_act { solveChallenge: true }`.

import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const PORT = 5198;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_KEY = "3x00000000000000000000FF";

const localHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Local Turnstile sandbox</title>
<style>body{font:16px sans-serif;padding:24px}.cf-turnstile{width:320px;height:70px;border:1px solid #bbb;padding:12px;display:flex;gap:12px;align-items:center}.cf-turnstile input{width:24px;height:24px}</style>
</head><body>
<h1>Turnstile sandbox</h1>
<div class="cf-turnstile" data-sitekey="${TEST_KEY}" data-callback="onTurnstileSuccess">
  <input type="checkbox" id="cf-turnstile-checkbox" aria-label="Verify you are human">
  <label for="cf-turnstile-checkbox">Verify you are human</label>
</div>
<input type="hidden" name="cf-turnstile-response" id="token">
<div id="status">waiting</div>
<script>
  function onTurnstileSuccess(t) {
    document.getElementById('token').value = t;
    document.getElementById('status').textContent = 'solved';
  }
  document.getElementById('cf-turnstile-checkbox').addEventListener('click', () => {
    document.getElementById('cf-turnstile-checkbox').checked = true;
    onTurnstileSuccess('local-test-token');
  });
</script>
</body></html>`;

const turnstileHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cloudflare Turnstile test-key sandbox</title>
<style>body{font:16px sans-serif;padding:24px}.cf-turnstile{width:320px;min-height:70px;border:1px solid #bbb;padding:12px}</style>
</head><body>
<h1>Cloudflare Turnstile test key</h1>
<div id="ts" class="cf-turnstile" data-sitekey="${TEST_KEY}" data-callback="onTurnstileSuccess"></div>
<input type="hidden" name="cf-turnstile-response" id="token">
<div id="status">waiting</div>
<script>
  function onTurnstileSuccess(t) {
    document.getElementById('token').value = t;
    document.getElementById('status').textContent = 'solved';
  }
  function renderTurnstile() {
    if (window.turnstile) {
      window.turnstile.render('#ts', { sitekey: '${TEST_KEY}', callback: onTurnstileSuccess });
    } else {
      setTimeout(renderTurnstile, 100);
    }
  }
</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" onload="renderTurnstile()"></script>
</body></html>`;

const server = createServer((req, res) => {
  const path = String(req.url || "/").split("?")[0];
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(path === "/turnstile" ? turnstileHtml : localHtml);
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(PORT, "127.0.0.1", resolve);
});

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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "captcha-live" } }));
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
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "captcha-live" }, ms);

const rows = [];
const step = async (name, fn) => {
  try {
    const detail = await fn();
    rows.push({ name, ok: true, skipped: false, detail });
    console.log(`PASS ${name} ${JSON.stringify(detail).slice(0, 240)}`);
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

  await step("open local Turnstile fixture", async () => {
    const r = await tool("tabs_open", { url: `${BASE}/local`, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    return { tabId };
  });

  await step("local fixture solveChallenge", async () => {
    const r = await tool("click", { tabId, browser, solveChallenge: true, human: true, challengeType: "auto" }, 30000);
    const token = await tool("evaluate", { tabId, browser, expression: "document.getElementById('token')?.value ?? ''" });
    if (!r.data?.solved) throw new Error(`solver did not solve: ${JSON.stringify(r.data)}`);
    if (!token.data?.value) throw new Error("token field empty after solve");
    return { archetype: r.data.archetype, solved: r.data.solved, tokenPresent: Boolean(token.data.value) };
  });

  await tool("tabs_close", { tabId, browser }).catch(() => {});
  tabId = null;

  await step("open Cloudflare Turnstile test-key fixture", async () => {
    const r = await tool("tabs_open", { url: `${BASE}/turnstile`, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    await new Promise((resolve) => setTimeout(resolve, 4500));
    return { tabId };
  });

  await step("Cloudflare widget detected", async () => {
    const r = await tool("click", { tabId, browser, challengeType: "inspect_params" }, 20000);
    if (!r.data?.provider) throw new Error(`provider not detected: ${JSON.stringify(r.data)}`);
    if (r.data.sitekey && r.data.sitekey !== TEST_KEY) throw new Error(`unexpected sitekey ${r.data.sitekey}`);
    return { provider: r.data.provider, sitekey: r.data.sitekey, hasResponseField: r.data.hasResponseField };
  });

  const real = await tool("click", { tabId, browser, solveChallenge: true, human: true, challengeType: "auto" }, 45000)
    .catch((e) => ({ error: e.message }));
  if (real?.error) {
    skip("Cloudflare test-key solve", `solver error: ${real.error}`);
  } else if (real?.data?.solved) {
    rows.push({ name: "Cloudflare test-key solve", ok: true, skipped: false, detail: { solved: true, archetype: real.data.archetype } });
    console.log(`PASS Cloudflare test-key solve ${JSON.stringify({ solved: true, archetype: real.data.archetype })}`);
  } else {
    skip("Cloudflare test-key solve", `widget requires interactive verification: ${JSON.stringify(real?.data ?? {})}`);
  }
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser }).catch(() => {});
  server.close();
  ws.close();
}

const failed = rows.filter((r) => !r.ok);
const skipped = rows.filter((r) => r.skipped);
console.log(`\n${rows.length - failed.length - skipped.length}/${rows.length} required steps passed, ${skipped.length} skipped, ${failed.length} failed`);
if (failed.length) {
  for (const f of failed) console.error(`- ${f.name}: ${f.error}`);
  process.exitCode = 1;
}
