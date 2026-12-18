// bench/agent-eval.mjs — harness 10 scenario cho agent browser control
//
// Chay: node bench/agent-eval.mjs
// Yeu cau: extension dang ket noi bridge (18760), Chrome that.
// Output: bench/last-eval.json + bang pass@1/p50/p95 + round-trip.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";

import { resolveMcpRuntime } from "../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

const PORT = Number(process.env.EVAL_PORT ?? 5193);
const BASE = `http://127.0.0.1:${PORT}`;
const FRAME = `http://localhost:${PORT}/frame`;
const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Agent Eval</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:16px sans-serif;margin:20px}#hero{width:260px;height:100px;background:rgb(30,110,210);color:#fff;padding:12px}</style>
</head><body>
<h1>Agent Eval</h1>
<label>Name <input id="name" aria-label="Name"></label>
<button id="ok" aria-label="OK">OK</button>
<button id="go">Go</button><p id="status">idle</p>
<div id="hero">hero</div>
<iframe id="frame" src="${FRAME}" title="frame" width="320" height="100"></iframe>
<script>
  document.getElementById('go').addEventListener('click', () => {
    setTimeout(() => { document.getElementById('status').textContent = 'done'; }, 250);
  });
</script>
</body></html>`;

const server = createServer((req, res) => {
  if (req.url.startsWith("/frame")) {
    res.writeHead(200, { "content-type": "text/html" });
    res.end('<!doctype html><html><body><button id="frame-ok">Frame OK</button></body></html>');
    return;
  }
  if (req.url.startsWith("/download")) {
    res.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": 'attachment; filename="eval-download.txt"',
    });
    res.end("eval-download-body");
    return;
  }
  if (req.url.startsWith("/api")) {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end('{"ok":true}');
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(HTML);
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
let calls = 0;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (p) {
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  }
});
await new Promise((r, j) => {
  ws.on("open", r);
  ws.on("error", j);
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));
const call = (method, params = {}, ms = 60000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    calls++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${ms}ms (${method})`));
    }, ms);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(t);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(t);
        reject(e);
      },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
const tool = (name, args = {}) => call("tool.call", { name, arguments: args, clientId: "agent-eval" });

async function findBrowser() {
  const list = await call("browsers");
  for (const b of list) {
    const s = await tool("status", { browser: b.id }).catch(() => null);
    if (s && /v2\.\d+\.\d+/.test(String(s.text))) return b.id;
  }
  return null;
}

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`PASS ${name} (${Date.now() - t}ms)`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};
const stat = (xs) => {
  const a = [...xs].sort((x, y) => x - y);
  const q = (p) => a[Math.min(a.length - 1, Math.floor((a.length - 1) * p))];
  return { n: a.length, p50: q(0.5), p95: q(0.95) };
};

const browser = await findBrowser();
if (!browser) {
  console.error("Khong tim thay browser extension v2.x");
  server.close();
  process.exit(1);
}
console.log("browser", browser);
let tabId = null;
let frameOk = false;
try {
  await step("snapshot + click ref", async () => {
    const open = await tool("tabs_open", { url: `${BASE}/`, active: false, browser, waitUntil: "load" });
    tabId = open.data.tabId;
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 120, frames: true });
    const ref = /button "OK" \[ref=(e\d+)\]/.exec(snap.text)?.[1];
    if (!ref) throw new Error("khong co ref OK");
    const r = await tool("click", {
      tabId,
      browser,
      ref,
      waitActionable: true,
      actionabilityPolicy: process.env.EVAL_POLICY ?? "fast",
    });
    if (!r.data.actionable?.stable) throw new Error(`actionable=${JSON.stringify(r.data.actionable)}`);
    return { ref };
  });

  await step("find role/name", async () => {
    const r = await tool("find", { tabId, browser, role: "button", text: "OK", exact: true });
    if (r.data.count !== 1) throw new Error(`count=${r.data.count}`);
    return { ref: r.data.matches[0].ref };
  });

  await step("form set_value", async () => {
    await tool("set_value", { tabId, browser, selector: "#name", value: "evaluated" });
    const r = await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelector('#name').value",
    });
    if (r.data.value !== "evaluated") throw new Error(`value=${r.data.value}`);
    return { value: r.data.value };
  });

  await step("SPA wait_for", async () => {
    await tool("click", { tabId, browser, selector: "#go" });
    const r = await tool("wait_for", {
      tabId,
      browser,
      selector: "#status",
      text: "done",
      timeoutMs: 4000,
    });
    await tool("assert", { tabId, browser, selector: "#status", assertState: "text", text: "done" });
    return { elapsedMs: r.data?.elapsedMs ?? null };
  });

  await step("iframe read_text", async () => {
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 120, frames: true });
    const frame = /f\d+=http:\/\/localhost/.test(snap.text);
    if (!frame) throw new Error("khong thay frame f1");
    const r = await tool("read_text", { tabId, browser, frame: "f1" });
    if (!/Frame OK/.test(r.text)) throw new Error(`frame text=${r.text.slice(0, 80)}`);
    frameOk = true;
    return { frame: "f1" };
  });

  await step("self-heal cache", async () => {
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 120, frames: true });
    const ref = /button "OK" \[ref=(e\d+)\]/.exec(snap.text)?.[1];
    if (!ref) throw new Error("khong co ref OK");
    await tool("navigate_reload", { tabId, browser, ignoreCache: true, waitUntil: "load", timeoutMs: 15000 });
    const r = await tool("click", { tabId, browser, ref, confirmRetry: true, selfHeal: true });
    if (r.data.healed?.source !== "cache") throw new Error(`healed=${JSON.stringify(r.data.healed)}`);
    return { ref, source: r.data.healed.source };
  });

  await step("network HAR", async () => {
    await tool("evaluate", { tabId, browser, expression: "fetch('/api').then(r=>r.json())", awaitPromise: true });
    const r = await tool("network", { tabId, browser, action: "har", maxEntries: 20 });
    if (r.data.har.log.version !== "1.2") throw new Error("HAR version");
    return { entries: r.data.count };
  });

  await step("visual diff", async () => {
    const args = { tabId, browser, name: "eval-hero", selector: "#hero", settleDelayMs: 40 };
    await tool("visual_diff", { ...args, action: "capture" });
    await tool("evaluate", { tabId, browser, expression: "document.querySelector('#hero').style.background='rgb(1,2,3)'" });
    const r = await tool("visual_diff", { ...args, action: "compare", threshold: 0.05 });
    await tool("evaluate", { tabId, browser, expression: "document.querySelector('#hero').style.background=''" });
    await tool("visual_diff", { ...args, action: "clear" });
    if (!(r.data.changed > 0)) throw new Error(`changed=${r.data.changed}`);
    return { changed: r.data.changed, ratio: r.data.ratio };
  });

  await step("download", async () => {
    await tool("downloads", { tabId, browser, action: "auto_allow", enabled: true });
    const name = `eval-${Date.now()}.txt`;
    const r = await tool("downloads", {
      tabId,
      browser,
      action: "start",
      url: `${BASE}/download`,
      filename: name,
      timeoutMs: 20000,
    });
    const file = r.data.download.filename;
    if (r.data.download.state !== "complete") throw new Error(`state=${r.data.download.state}`);
    if (!existsSync(file)) throw new Error(`file missing ${file}`);
    const body = readFileSync(file, "utf8");
    rmSync(file, { force: true });
    if (body !== "eval-download-body") throw new Error(`body=${body}`);
    return { bytes: body.length };
  });

  await step("trace OTel", async () => {
    await tool("trace", { action: "clear" });
    await tool("snapshot", { tabId, browser, maxNodes: 40, frames: false });
    await tool("evaluate", { tabId, browser, expression: "1+1" });
    const r = await tool("trace", { action: "otel", traceLimit: 50 });
    const spans = r.data.otel.resourceSpans?.[0]?.scopeSpans?.[0]?.spans ?? [];
    if (spans.length < 2) throw new Error(`spans=${spans.length}`);
    if (spans[0].traceId.length !== 32) throw new Error("traceId length");
    return { spans: spans.length };
  });
} finally {
  if (tabId) {
    await tool("release", { browser }).catch(() => {});
    await tool("tabs_close", { tabId, browser }).catch(() => {});
  }
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
}

const passed = rows.filter((r) => r.ok).length;
const timings = rows.map((r) => r.ms);
const result = {
  at: new Date().toISOString(),
  browser,
  scenarios: rows.length,
  passed,
  passAt1: passed / rows.length,
  calls,
  latency: stat(timings),
  rows,
  frameOk,
};
mkdirSync("bench", { recursive: true });
writeFileSync("bench/last-eval.json", `${JSON.stringify(result, null, 2)}\n`);
console.log(`\npass@1 ${passed}/${rows.length} = ${(result.passAt1 * 100).toFixed(1)}% | calls=${calls} | p50=${result.latency.p50}ms p95=${result.latency.p95}ms`);
process.exit(passed === rows.length ? 0 : 1);
