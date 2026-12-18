// test/live/lease.mjs — xac minh tab lease qua bridge that (2 client that)
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

async function connect(label) {
  const ws = new WebSocket("ws://127.0.0.1:18760");
  let seq = 1;
  const pending = new Map();
  let welcome = null;
  let resolveWelcome;
  const welcomed = new Promise((r) => (resolveWelcome = r));
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.method === "bridge.welcome") {
      welcome = m.params;
      resolveWelcome();
      return;
    }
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
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: label } }));
  await welcomed;
  const call = (method, params = {}, ms = 60000) =>
    new Promise((resolve, reject) => {
      const id = seq++;
      const t = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout ${ms}ms`));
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
  return {
    ws,
    clientId: welcome?.clientId,
    call,
    tool: (name, args = {}) => call("tool.call", { name, arguments: args }),
  };
}

const a = await connect("lease-live-a");
const b = await connect("lease-live-b");
console.log("clients:", a.clientId, b.clientId);

let browser = null;
const list = await a.call("browsers");
for (const item of list) {
  const s = await a.tool("status", { browser: item.id }).catch(() => null);
  if (s && /v2\.13\.0/.test(String(s.text))) {
    browser = item.id;
    break;
  }
}
if (!browser) {
  console.error("Khong thay browser v2.13.0");
  process.exit(1);
}

let tabId = null;
try {
  const open = await a.tool("tabs_open", {
    browser,
    url: "https://example.com/",
    active: false,
    waitUntil: "domcontentloaded",
  });
  tabId = open.data.tabId;

  const lease = await a.tool("tabs_lease", { browser, tabId, action: "lease", ttlMs: 60000 });
  if (!lease.data.clientId || lease.data.clientId === b.clientId) {
    throw new Error(`lease owner=${lease.data.clientId}, clients=${a.clientId}/${b.clientId}`);
  }

  const ownerSnap = await a.tool("snapshot", { browser, tabId, frames: false });
  if (!ownerSnap.data.generation) throw new Error("owner snapshot failed");

  let blocked = null;
  try {
    await b.tool("snapshot", { browser, tabId, frames: false });
  } catch (e) {
    blocked = e.message;
  }
  if (!/E_TAB_LEASED/.test(String(blocked))) throw new Error(`client B not blocked: ${blocked}`);

  let releaseBlocked = null;
  try {
    await b.tool("tabs_lease", { browser, tabId, action: "unlease" });
  } catch (e) {
    releaseBlocked = e.message;
  }
  if (!/E_TAB_LEASED/.test(String(releaseBlocked))) throw new Error(`client B unlease not blocked: ${releaseBlocked}`);

  await a.tool("tabs_lease", { browser, tabId, action: "unlease" });
  const after = await b.tool("snapshot", { browser, tabId, frames: false });
  if (!after.data.generation) throw new Error("client B snapshot after unlease failed");

  console.log("PASS lease owner/allowed, other client E_TAB_LEASED, unlease opens access");
} catch (e) {
  console.error("FAIL", e.message);
  process.exitCode = 1;
} finally {
  if (tabId) {
    await a.tool("release", { browser }).catch(() => {});
    await a.tool("tabs_close", { browser, tabId }).catch(() => {});
  }
  a.ws.terminate();
  b.ws.terminate();
  process.exit(process.exitCode ?? 0);
}
