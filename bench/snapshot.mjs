// bench/snapshot.mjs — do snapshot cold/warm/diff tren tab that
//
// Chay: node bench/snapshot.mjs [url]
// Ghi bench/last.json + in bang tom tat.

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolveMcpRuntime } from "../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const wsPath = join(MCP_DIR, "node_modules", "ws", "index.js");
if (!existsSync(wsPath)) {
  console.error(`Cannot find ws at ${wsPath}.`);
  process.exit(2);
}
const { default: WebSocket } = await import(pathToFileURL(wsPath).href);

const URL_ = process.argv[2] ?? "http://127.0.0.1:5173/";
const BROWSER = process.env.OPENCODE_CHROME_BROWSER ?? "oc644bf1376565";

const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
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
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", reject);
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));
const tool = (name, args = {}) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout (${name})`));
    }, 60000);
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
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId: "bench" } }));
  });

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const stat = (arr) => ({ n: arr.length, p50: pct(arr, 50), p95: pct(arr, 95), min: Math.min(...arr), max: Math.max(...arr) });

let tabId;
try {
  const open = await tool("tabs_open", { url: URL_, active: false, browser: BROWSER, waitUntil: "load", timeoutMs: 20000 });
  tabId = open.data.tabId;

  const cold = [];
  const diff = [];
  const find = [];
  let nodes = 0;
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    const r = await tool("snapshot", { tabId, browser: BROWSER, maxNodes: 200, frames: false });
    cold.push(Date.now() - t);
    nodes = r.data.count;
  }
  for (let i = 0; i < 5; i++) {
    const t = Date.now();
    await tool("snapshot", { tabId, browser: BROWSER, maxNodes: 200, frames: false, diff: true });
    diff.push(Date.now() - t);
  }
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    await tool("find", { tabId, browser: BROWSER, role: "button", limit: 5, frames: false });
    find.push(Date.now() - t);
  }

  const result = {
    at: new Date().toISOString(),
    url: URL_,
    browser: BROWSER,
    nodes,
    cold: stat(cold),
    diff: stat(diff),
    find: stat(find),
    baselineV1Ms: 2381,
  };
  mkdirSync("bench", { recursive: true });
  writeFileSync(join("bench", "last.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error("bench failed:", e?.message || e);
  process.exitCode = 1;
} finally {
  if (tabId) {
    await tool("release", { browser: BROWSER }).catch(() => {});
    await tool("tabs_close", { tabId, browser: BROWSER }).catch(() => {});
  }
  ws.terminate();
}
