// test/live/tiktok-follow-live.mjs — REAL follow + unfollow round-trip.
//
// Chi chay khi duoc truyen co --yes: thao tac that tren tai khoan TikTok dang
// dang nhap. Test nay co tinh TU HOAN TAC: follow 1 tai khoan roi huy follow
// chinh tai khoan do, de so Following quay ve gia tri ban dau.
//
// Chay: node test/live/tiktok-follow-live.mjs --yes

import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";

if (!process.argv.includes("--yes")) {
  console.error("Refusing to run: this script performs REAL follow/unfollow. Re-run with --yes.");
  process.exit(2);
}

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id === undefined || m.method) return;
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
});
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", (e) => reject(new Error(`bridge error: ${e.message}`)));
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));

const call = (method, params = {}, ms = 90000) =>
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
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, clientId: "tiktok-live-real" } }));
  });

const browsers = await call("browsers");
const browser = browsers[0]?.id;
const tool = (name, args = {}, ms = 90000) => call("tool.call", { name, arguments: { ...args, browser } }, ms);

const rows = [];
const step = async (name, fn) => {
  const started = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - started, detail });
    console.log(`PASS ${name} (${Date.now() - started}ms) ${JSON.stringify(detail).slice(0, 300)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - started, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const TARGET = process.env.TIKTOK_TARGET || "tiktok";
let before = null;

const opened = await tool("tabs_open", { url: "https://www.tiktok.com/@si.pro84", active: false }, 45000);
const tabId = Number(opened?.data?.tabId ?? /tabId[= ](\d+)/.exec(String(opened?.text ?? ""))?.[1]);

await step("read following count before", async () => {
  const res = await tool("evaluate", {
    tabId,
    expression: 'JSON.stringify(document.querySelector(\'[data-e2e="following-count"]\')?.innerText ?? null)',
  }, 30000);
  before = JSON.parse(res?.data?.result?.value ?? "null");
  if (before === null) throw new Error("khong doc duoc following-count");
  return { followingCount: before };
});

await step(`follow @${TARGET}`, async () => {
  const res = await tool("tiktok_follow", { tabId, follow: [`@${TARGET}`] }, 90000);
  const d = res?.data ?? {};
  if (d.done !== 1) throw new Error(`khong follow duoc: ${JSON.stringify(d.results)}`);
  return { done: d.done, after: d.followingCountAfter };
});

await step(`unfollow @${TARGET} (restore)`, async () => {
  const res = await tool("tiktok_follow", { tabId, unfollow: [`@${TARGET}`] }, 90000);
  const d = res?.data ?? {};
  if (d.done !== 1) throw new Error(`khong unfollow duoc: ${JSON.stringify(d.results)}`);
  return { done: d.done, after: d.followingCountAfter };
});

await step("following count is back to the original value", async () => {
  const res = await tool("evaluate", {
    tabId,
    expression: 'JSON.stringify(document.querySelector(\'[data-e2e="following-count"]\')?.innerText ?? null)',
  }, 30000);
  const after = JSON.parse(res?.data?.result?.value ?? "null");
  if (after !== before) throw new Error(`following-count ${before} -> ${after}`);
  return { before, after };
});

if (Number.isFinite(tabId)) await tool("tabs_close", { tabId }, 15000).catch(() => {});

const failed = rows.filter((r) => !r.ok);
console.log(`\nRESULT ${rows.length - failed.length}/${rows.length} pass`);
try {
  ws.close();
} catch {
  /* ignore */
}
process.exit(failed.length ? 1 : 0);
