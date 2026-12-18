// test/live/network-events.mjs — T54 live: WS frame, SSE event, HAR replay isolation
//
// Fixture hoan toan local:
//   - HTTP 127.0.0.1:5191  (page, /sse, /api/replay, /api/second)
//   - WS   127.0.0.1:5192  (echo frame)
//
// Replay duoc coi la DAT chi khi server hit counter khong tang: request ngoai
// HAR phai bi Fetch chan, khong duoc ra origin that.
//
// Chay: node test/live/network-events.mjs
// Chi dung tab scratch; dong tab + server khi xong.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const MCP_DIR = resolveMcpRuntime();
const wsPath = join(MCP_DIR, "node_modules", "ws", "index.js");
if (!existsSync(wsPath)) {
  console.error(`Cannot find ws at ${wsPath}. Set OPENCODE_CHROME_MCP_DIR.`);
  process.exit(2);
}
const wsMod = await import(pathToFileURL(wsPath).href);
const WebSocket = wsMod.default ?? wsMod.WebSocket;
const WebSocketServer = wsMod.WebSocketServer ?? WebSocket.WebSocketServer;

const BROWSER = process.env.OPENCODE_CHROME_BROWSER ?? "";
const HTTP_PORT = Number(process.env.T54_HTTP_PORT ?? 5191);
const WS_SECRET = "ws-live-secret-do-not-leak";
const SSE_SECRET = "sse-live-secret-do-not-leak";

const rows = [];
const add = (name, status, detail = "", ms = null) => rows.push({ name, status, detail, ms });
const info = (name, detail) => rows.push({ name, status: "INFO", detail, ms: null });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ fixtures
let replayHits = 0;
let secondHits = 0;
const sseClients = new Set();

const server = createServer((req, res) => {
  if (req.url.startsWith("/sse")) {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    sseClients.add(res);
    res.write(`event: tick\ndata: {"token":"${SSE_SECRET}","n":1}\n\n`);
    req.on("close", () => {
      sseClients.delete(res);
      res.end();
    });
    return;
  }
  if (req.url.startsWith("/api/replay")) {
    replayHits++;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("REAL-ORIGIN-BODY");
    return;
  }
  if (req.url.startsWith("/api/second")) {
    secondHits++;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("SECOND-ORIGIN-BODY");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>t54-network</title>
    <p id="status">ready</p>
    <pre id="out"></pre>`);
});

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
server.on("upgrade", (req, socket, head) => {
  if (req.url.startsWith("/ws")) {
    wss.handleUpgrade(req, socket, head, (client) => wss.emit("connection", client, req));
    return;
  }
  socket.destroy();
});
let wsConnections = 0;
let wsMessages = 0;
let wsReplies = 0;
wss.on("connection", (socket) => {
  wsConnections++;
  socket.on("message", (raw) => {
    wsMessages++;
    let payload = null;
    try {
      payload = JSON.parse(raw.toString());
    } catch {
      payload = { raw: raw.toString() };
    }
    socket.send(JSON.stringify({ echo: true, gotToken: Boolean(payload?.token), replyToken: "ws-server-secret" }));
    wsReplies++;
  });
});

await new Promise((r) => server.listen(HTTP_PORT, "127.0.0.1", r));
const PAGE_URL = `http://127.0.0.1:${HTTP_PORT}/`;

// -------------------------------------------------------------------- bridge
const ws = new WebSocket("ws://127.0.0.1:18760");
let seq = 1;
const pending = new Map();
ws.on("message", (raw) => {
  let m;
  try {
    m = JSON.parse(raw.toString());
  } catch {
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
await new Promise((resolve, reject) => {
  ws.on("open", resolve);
  ws.on("error", reject);
});
ws.send(
  JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp", name: "t54-network" } }),
);

function request(method, params = {}, timeoutMs = 60000) {
  const id = seq++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout ${timeoutMs}ms (${method})`));
    }, timeoutMs);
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
}
const tool = (name, args = {}, ms = 60000) => request("tool.call", { name, arguments: args, clientId: "t54-live" }, ms);

async function step(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    add(name, "PASS", typeof detail === "string" ? detail : JSON.stringify(detail), Date.now() - t);
    console.log(`PASS ${name} (${Date.now() - t}ms)`);
  } catch (e) {
    add(name, "FAIL", e?.message || String(e), Date.now() - t);
    console.log(`FAIL ${name}: ${e?.message || e}`);
  }
}

const HAR = {
  log: {
    version: "1.2",
    entries: [
      {
        request: { method: "GET", url: `http://127.0.0.1:${HTTP_PORT}/api/replay` },
        response: {
          status: 200,
          headers: [{ name: "content-type", value: "text/plain" }],
          content: { mimeType: "text/plain", text: "FROM-HAR" },
        },
      },
    ],
  },
};

let tabId = null;
let browserId = null;
try {
  let browsers = await request("browsers").catch(() => []);
  let target = null;
  for (let attempt = 0; attempt < 5 && !target; attempt++) {
    const candidates = [];
    for (const b of browsers) {
      if (BROWSER && b.id !== BROWSER) continue;
      const s = await tool("status", { browser: b.id }, 4000).catch(() => null);
      if (s && isSupportedExtensionStatus(String(s.text))) {
        candidates.push({ b, text: String(s.text) });
      }
    }
    candidates.sort((a, b) => compareExtensionStatus(a.text, b.text));
    target = candidates[0]?.b ?? null;
    if (!target) {
      await sleep(500);
      browsers = await request("browsers").catch(() => []);
    }
  }
  if (!target) throw new Error("khong tim thay browser co extension (mo Chrome + reload extension)");
  browserId = target.id;
  info("target", `${target.label} ${target.id}`);

  await step("open local fixture tab", async () => {
    const r = await tool("tabs_open", { url: PAGE_URL, active: false, browser: browserId, waitUntil: "load" });
    tabId = r?.data?.tabId;
    if (!tabId) throw new Error(JSON.stringify(r).slice(0, 200));
    return { tabId, url: r.data.url };
  });
  if (!tabId) throw new Error("khong mo duoc tab");

  await step("capture WebSocket frames", async () => {
    await tool("tabs_activate", { tabId, browser: browserId }).catch(() => {});
    const open = await tool("evaluate", {
      tabId,
      browser: browserId,
      expression: `(() => {
        const sock = new WebSocket("ws://127.0.0.1:${HTTP_PORT}/ws");
        window.__ocT54 = sock;
        window.__ocT54Msgs = [];
        window.__ocT54Err = null;
        sock.onopen = () => sock.send(JSON.stringify({ token: "${WS_SECRET}", hello: true }));
        sock.onmessage = (e) => { window.__ocT54Msgs.push("on:" + String(e.data)); };
        sock.addEventListener("message", (e) => { window.__ocT54Msgs.push("add:" + String(e.data)); });
        sock.onerror = (e) => { window.__ocT54Err = "error:" + (e?.type || "unknown"); };
        return "started";
      })()`,
    });
    if (open.data?.value !== "started") throw new Error(`ws start=${open.data?.value}`);
    await sleep(1800);
    const check = await tool("evaluate", {
      tabId,
      browser: browserId,
      expression:
        "JSON.stringify({state: window.__ocT54 && window.__ocT54.readyState, msgs: window.__ocT54Msgs || [], err: window.__ocT54Err})",
    });
    const diag = JSON.parse(String(check.data?.value ?? "{}"));
    if (diag.state !== 1 || !diag.msgs?.length) {
      throw new Error(
        `ws state=${diag.state} msgs=${diag.msgs?.length ?? 0} err=${diag.err} connections=${wsConnections} messages=${wsMessages} replies=${wsReplies}`,
      );
    }
    await sleep(300);
    const ev = await tool("network", { tabId, browser: browserId, action: "events", source: "ws", limit: 20 });
    if (/does not exist|E_BAD_ARGS/i.test(ev?.text ?? "")) {
      throw new Error(`action=events chua co trong extension dang load: ${String(ev.text).slice(0, 160)}`);
    }
    const total = ev.data?.counts?.frames?.total ?? 0;
    if (total < 2) throw new Error(`frames=${total}: ${String(ev.text).slice(0, 240)}`);
    if (new RegExp(`${WS_SECRET}|ws-server-secret`).test(JSON.stringify(ev))) {
      throw new Error("secret lo trong output network events");
    }
    if (new RegExp(`${WS_SECRET}|ws-server-secret`).test(String(ev.text))) {
      throw new Error("secret lo trong text network events");
    }
    return { websocketConnections: wsConnections, frames: total };
  });

  await step("capture SSE events", async () => {
    const open = await tool("evaluate", {
      tabId,
      browser: browserId,
      expression: `(() => { window.__ocSse = new EventSource("/sse"); return "open"; })()`,
    });
    if (open.data?.value !== "open") throw new Error(`sse=${open.data?.value}`);
    await sleep(600);
    const ev = await tool("network", { tabId, browser: browserId, action: "events", source: "sse", limit: 20 });
    const total = ev.data?.counts?.sse?.total ?? 0;
    if (total < 1) throw new Error(`sse=${total}: ${String(ev.text).slice(0, 240)}`);
    if (new RegExp(SSE_SECRET).test(JSON.stringify(ev))) throw new Error("SSE secret lo trong output");
    if (!/tick/.test(String(ev.text))) throw new Error(`khong thay event name: ${String(ev.text).slice(0, 200)}`);
    await tool("evaluate", { tabId, browser: browserId, expression: "window.__ocSse && window.__ocSse.close()" }).catch(
      () => {},
    );
    return { events: total, redacted: ev.data?.counts?.sse?.redacted ?? 0 };
  });

  await step("events_clear empties buffers", async () => {
    await tool("network", { tabId, browser: browserId, action: "events_clear" });
    const ev = await tool("network", { tabId, browser: browserId, action: "events", limit: 5 });
    if ((ev.data?.count ?? 1) !== 0) throw new Error(`count=${ev.data?.count}`);
    return { count: 0 };
  });

  await step("HAR replay serves recorded response with zero origin hits", async () => {
    const before = replayHits;
    const start = await tool("network", { tabId, browser: browserId, action: "replay", har: HAR });
    if (start.error) throw new Error(String(start.error.message ?? start.error).slice(0, 200));
    if (start.data?.rules !== 1 || start.data?.strict !== true) {
      throw new Error(`replay data=${JSON.stringify(start.data).slice(0, 200)}`);
    }
    const body = await tool("evaluate", {
      tabId,
      browser: browserId,
      expression: "fetch('/api/replay').then(r => r.text())",
      awaitPromise: true,
    });
    if (body.data?.value !== "FROM-HAR") throw new Error(`body=${body.data?.value}`);
    if (replayHits !== before) throw new Error(`REPLAY HIT ORIGIN: ${replayHits - before} request`);
    const status = await tool("network", { tabId, browser: browserId, action: "replay_status" });
    return { body: body.data.value, originHits: replayHits - before, stats: status.data?.stats };
  });

  await step("replay blocks a request that is not in the HAR", async () => {
    const before = secondHits;
    const r = await tool("evaluate", {
      tabId,
      browser: browserId,
      expression: "fetch('/api/second').then(r => 'ok:' + r.status).catch(() => 'blocked')",
      awaitPromise: true,
    });
    await sleep(150);
    if (r.data?.value !== "blocked") throw new Error(`unmatched request was not blocked: ${r.data?.value}`);
    if (secondHits !== before) throw new Error(`UNMATCHED REPLAY HIT ORIGIN: ${secondHits - before}`);
    return { result: r.data.value, originHits: secondHits - before };
  });

  await step("replay_stop restores the real network", async () => {
    await tool("network", { tabId, browser: browserId, action: "replay_stop" });
    const before = replayHits;
    const body = await tool("evaluate", {
      tabId,
      browser: browserId,
      expression: "fetch('/api/replay').then(r => r.text())",
      awaitPromise: true,
    });
    if (body.data?.value !== "REAL-ORIGIN-BODY") throw new Error(`body=${body.data?.value}`);
    if (replayHits <= before) throw new Error("origin was not reached after replay_stop");
    return { body: body.data.value, originHits: replayHits - before };
  });
} catch (e) {
  add("fatal", "FAIL", e?.message || String(e));
} finally {
  if (tabId) await tool("tabs_close", { tabId, browser: browserId }).catch(() => {});
  for (const res of sseClients) res.end();
  await new Promise((r) => server.close(r));
  await new Promise((r) => wss.close(r));
  ws.terminate();
  report();
}

function report() {
  const w = Math.max(...rows.map((r) => r.name.length));
  console.log(`\nT54 network events/replay — ${new Date().toISOString()}\n`);
  for (const r of rows) {
    console.log(
      `${r.status}  ${r.name.padEnd(w)}  ${r.ms !== null ? `${String(r.ms).padStart(5)}ms  ` : "        "}${r.detail ?? ""}`,
    );
  }
  const fails = rows.filter((r) => r.status === "FAIL").length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
