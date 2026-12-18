// test/live/downloads-v22.mjs — xac minh contentSettings + chrome.downloads
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(
  pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href
);
const PORT = 5190;
const server = createServer((req, res) => {
  if (req.url.startsWith("/file")) {
    res.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="oc-v22.txt"' });
    res.end("downloaded-v22");
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end("<!doctype html><title>dl</title><p>download test</p>");
});
await new Promise((r) => server.listen(PORT, r));

const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  }
});
await new Promise((r) => ws.on("open", r));
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));
const tool = (name, args = {}, ms = 60000) => new Promise((resolve, reject) => {
  const id = seq++;
  const t = setTimeout(() => { pending.delete(id); reject(new Error(`timeout ${ms}ms`)); }, ms);
  pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
  ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId: "dl-v22" } }));
});

const browsers = await new Promise((resolve, reject) => {
  const id = seq++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "browsers" }));
});
let browser = null;
for (const b of browsers) {
  const s = await tool("status", { browser: b.id }).catch(() => null);
  if (s && /v2\.(?:[2-9]|1[0-3])\.0/.test(String(s.text))) { browser = b.id; break; }
}
if (!browser) { console.error("no v2.2/v2.3 browser"); process.exit(1); }

let tabId = null;
try {
  const open = await tool("tabs_open", { url: `http://127.0.0.1:${PORT}/`, active: false, browser, waitUntil: "domcontentloaded" });
  tabId = open.data.tabId;
  const allow = await tool("downloads", { tabId, browser, action: "auto_allow", enabled: true });
  console.log("auto_allow:", JSON.stringify(allow.data));
  const name = `oc-v22-${Date.now()}.txt`;
  const dl = await tool("downloads", {
    tabId,
    browser,
    action: "start",
    url: `http://127.0.0.1:${PORT}/file`,
    filename: name,
    timeoutMs: 25000,
  });
  const file = dl.data.download.filename;
  console.log("download:", JSON.stringify({ state: dl.data.download.state, file, bytes: dl.data.download.bytesReceived }));
  if (dl.data.download.state !== "complete") throw new Error("not complete");
  if (!existsSync(file)) throw new Error("file missing: " + file);
  const body = readFileSync(file, "utf8");
  if (body !== "downloaded-v22") throw new Error("body=" + body);
  rmSync(file, { force: true });
  console.log("PASS download via contentSettings, body ok");
} catch (e) {
  console.log("FAIL", e.message);
  process.exitCode = 1;
} finally {
  if (tabId) { await tool("release", { browser }).catch(() => {}); await tool("tabs_close", { tabId, browser }).catch(() => {}); }
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  process.exit(process.exitCode ?? 0);
}
