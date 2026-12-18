// test/live/reload-now.mjs — reload extension qua bridge, cho reconnect, in version
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(
  pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href
);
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
await new Promise((r) => ws.on("open", r));
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "reload-now" } }));
const call = (method, params = {}, ms = 5000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error("timeout"));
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
const tool = (name, args = {}, ms = 5000) => call("tool.call", { name, arguments: args, clientId: "reload-now" }, ms);

const list = await call("browsers", {}, 5000);
const target = process.argv[2] ?? list[0]?.id;
if (!target) {
  console.error("no browser");
  process.exit(1);
}
console.log("reloading", target);
await tool("reload_self", { browser: target }, 5000).catch((e) => console.log("reload reply:", e.message));
await new Promise((r) => setTimeout(r, 8000));
for (let i = 0; i < 6; i++) {
  try {
    const s = await tool("status", { browser: target }, 10000);
    console.log(String(s.text).split("\n")[0]);
    ws.terminate();
    process.exit(0);
  } catch {
    await new Promise((r) => setTimeout(r, 3000));
  }
}
console.error("status failed after reload");
ws.terminate();
process.exit(2);
