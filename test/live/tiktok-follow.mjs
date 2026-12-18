// test/live/tiktok-follow.mjs — live wire check for `tiktok_follow` (DRY-RUN ONLY).
//
// Khong follow/unfollow tai khoan that nao: script chi chay dryRun:true tren
// mot tab TikTok scratch do chinh no mo, roi dong tab do. Muc tieu la chung
// minh tool di duoc bridge -> extension -> module trong trinh duyet that va
// tu choi tab khong phai TikTok.
//
// Chay: node test/live/tiktok-follow.mjs

import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id !== undefined && !m.method) {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  }
});
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", (e) => reject(new Error(`bridge error: ${e.message}`)));
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));

const call = (method, params = {}, ms = 60000) =>
  new Promise((resolve, reject) => {
    const id = seq++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${ms}ms`));
    }, ms);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, clientId: "tiktok-live" } }));
  });

const browsers = await call("browsers");
const browser = browsers[0]?.id;
if (!browser) {
  console.error("FAIL: khong co browser nao ket noi bridge");
  process.exit(1);
}

const rows = [];
const step = async (name, fn) => {
  const started = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - started, detail });
    console.log(`PASS ${name} (${Date.now() - started}ms) ${JSON.stringify(detail).slice(0, 220)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - started, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const tool = (name, args = {}, ms = 60000) =>
  call("tool.call", { name, arguments: { ...args, browser } }, ms);

let scratch = null;

await step("tab.open scratch TikTok", async () => {
  const res = await tool("tabs_open", { url: "https://www.tiktok.com/@tiktok", active: false }, 45000);
  scratch = Number(res?.data?.tabId ?? /tabId[= ](\d+)/.exec(String(res?.text ?? ""))?.[1]);
  if (!Number.isFinite(scratch)) throw new Error(`khong doc duoc tabId: ${res?.text}`);
  return { tabId: scratch };
});

await step("tiktok_follow dry-run on real TikTok tab", async () => {
  if (!scratch) throw new Error("khong co tab scratch");
  const res = await tool(
    "tiktok_follow",
    { tabId: scratch, follow: ["@tiktok", "@mrbeast"], unfollow: ["@billieeilish"], dryRun: true },
    60000,
  );
  const d = res?.data ?? {};
  if (d.dryRun !== true) throw new Error(`dryRun khong duoc giu: ${JSON.stringify(d).slice(0, 200)}`);
  if (d.total !== 3) throw new Error(`total sai: ${d.total}`);
  if (!Array.isArray(d.results) || d.results.some((r) => r.result !== "planned")) {
    throw new Error(`ket qua khong phai planned: ${JSON.stringify(d.results)}`);
  }
  return { total: d.total, done: d.done, followingCount: d.followingCountBefore };
});

await step("tiktok_follow rejects a non-TikTok tab", async () => {
  const other = await tool("tabs_open", { url: "https://example.com/", active: false }, 45000);
  const otherId = Number(other?.data?.tabId ?? /tabId[= ](\d+)/.exec(String(other?.text ?? ""))?.[1]);
  try {
    await tool("tiktok_follow", { tabId: otherId, follow: ["@tiktok"], dryRun: true }, 30000);
    throw new Error("khong nem loi tren tab khong phai TikTok");
  } catch (e) {
    if (!/E_BAD_ARGS|TikTok/.test(e.message)) throw e;
    return { rejected: true };
  } finally {
    if (Number.isFinite(otherId)) await tool("tabs_close", { tabId: otherId }, 15000).catch(() => {});
  }
});

if (scratch) await tool("tabs_close", { tabId: scratch }, 15000).catch(() => {});

const failed = rows.filter((r) => !r.ok);
console.log(`\nRESULT ${rows.length - failed.length}/${rows.length} pass`);
try {
  ws.close();
} catch {
  /* ignore */
}
process.exit(failed.length ? 1 : 0);
