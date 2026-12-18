// test/live/visual-state.mjs — Live verification for T63 (session-backed visual baselines + maskRects)
//
// Chay: node test/live/visual-state.mjs
// Yeu cau: Chrome dang chay extension (>= v2.15) + bridge ws://127.0.0.1:18760.

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const APP_PORT = 5195;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>T63 Visual State</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px sans-serif; background: #f8fafc; }
  #card {
    position: fixed;
    left: 20px;
    top: 20px;
    width: 320px;
    height: 160px;
    background: rgb(30, 64, 175);
    color: #fff;
    padding: 16px;
  }
  #dynamic-zone {
    position: fixed;
    left: 40px;
    top: 80px;
    width: 140px;
    height: 60px;
    background: rgb(16, 185, 129);
    color: #000;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: bold;
  }
</style></head>
<body>
  <div id="card">
    <div>Static Header</div>
    <div id="dynamic-zone">TICK-0</div>
  </div>
</body></html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
  res.end(HTML);
});
await new Promise((r) => server.listen(APP_PORT, "127.0.0.1", r));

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
      if (m.error) {
        const err = new Error(m.error.message || "RPC error");
        err.code = m.error.data?.code ?? null;
        err.hint = m.error.data?.hint ?? null;
        p.reject(err);
      } else {
        p.resolve(m.result);
      }
    }
  }
});
await new Promise((r) => {
  ws.on("open", r);
  ws.on("error", (e) => {
    console.error("bridge error", e.message);
    process.exit(1);
  });
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "visual-state-live" } }));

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
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "visual-state-live" }, ms);

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail).slice(0, 180)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

const browsers = await call("browsers");
let browser = null;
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
if (!browser) {
  console.error("Khong thay browser chay extension v2.13+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
const status = await tool("status", { browser });
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabId = null;
const MASK_RECT = { x: 36, y: 76, width: 148, height: 68 };

try {
  await step("open visual fixture tab", async () => {
    const r = await tool("tabs_open", { url: APP_URL, active: true, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    return { tabId, url: r.data.url };
  });

  await step("capture baseline with maskRects persisted in chrome.storage.session", async () => {
    await tool("visual_diff", { tabId, browser, action: "clear", all: true });
    const cap = await tool("visual_diff", {
      tabId,
      browser,
      action: "capture",
      name: "card-masked",
      selector: "#card",
      maskRects: [MASK_RECT],
      settleDelayMs: 50,
    });
    if (cap.data.persisted !== true) {
      throw new Error(`expected persisted:true in chrome.storage.session, got ${JSON.stringify(cap.data)}`);
    }
    if (cap.data.mask?.rectCount !== 1) {
      throw new Error(`expected mask.rectCount===1, got ${JSON.stringify(cap.data.mask)}`);
    }
    return {
      persisted: cap.data.persisted,
      width: cap.data.width,
      height: cap.data.height,
      bytes: cap.data.bytes,
      rectCount: cap.data.mask.rectCount,
    };
  });

  await step("visual_diff list returns metadata and session quota telemetry without raw bytes", async () => {
    const list = await tool("visual_diff", { tabId, browser, action: "list" });
    const item = list.data.baselines?.find((b) => b.name === "card-masked");
    if (!item) throw new Error(`missing card-masked in list: ${JSON.stringify(list.data)}`);
    if ("bytes" in item && item.bytes instanceof Uint8Array) throw new Error("raw bytes leaked in list");
    if ("png" in item || "base64" in item) throw new Error("base64 leaked in list");
    const st = list.data.storage;
    if (!st || typeof st.bytes !== "number" || st.maxTotalBytes !== 8 * 1024 * 1024 || st.persistent !== true) {
      throw new Error(`invalid storage telemetry: ${JSON.stringify(st)}`);
    }
    return {
      count: list.data.count,
      bytes: st.bytes,
      maxTotalBytes: st.maxTotalBytes,
      maskRects: item.maskRects,
    };
  });

  await step("compare with maskRects ignores dynamic changes inside masked rectangle", async () => {
    await tool("evaluate", {
      tabId,
      browser,
      expression: `(() => {
        const el = document.getElementById('dynamic-zone');
        el.style.background = 'rgb(239, 68, 68)';
        el.textContent = 'CHANGED-9999';
      })()`,
    });
    const cmp = await tool("visual_diff", {
      tabId,
      browser,
      action: "compare",
      name: "card-masked",
      selector: "#card",
      threshold: 0.05,
      settleDelayMs: 50,
    });
    if (cmp.data.changed !== 0 || cmp.data.identical !== true) {
      throw new Error(`expected changed===0 inside masked rect, got ${JSON.stringify(cmp.data)}`);
    }
    return {
      changed: cmp.data.changed,
      identical: cmp.data.identical,
      rectCount: cmp.data.mask?.rectCount,
    };
  });

  await step("compare rejects mismatched maskRects with E_BAD_ARGS", async () => {
    try {
      await tool("visual_diff", {
        tabId,
        browser,
        action: "compare",
        name: "card-masked",
        selector: "#card",
        maskRects: [{ x: 10, y: 10, width: 20, height: 20 }],
      });
      throw new Error("expected E_BAD_ARGS on maskRects mismatch");
    } catch (e) {
      const code = e.code || (/E_[A-Z_]+/.exec(e.message)?.[0] ?? null);
      if (code !== "E_BAD_ARGS") throw new Error(`expected E_BAD_ARGS, got ${code}: ${e.message}`);
      return { code };
    }
  });

  await step("compare detects unmasked change outside maskRects", async () => {
    await tool("evaluate", {
      tabId,
      browser,
      expression: "document.getElementById('card').style.background = 'rgb(220, 38, 38)'",
    });
    const cmp = await tool("visual_diff", {
      tabId,
      browser,
      action: "compare",
      name: "card-masked",
      selector: "#card",
      threshold: 0.05,
      settleDelayMs: 50,
    });
    if (!(cmp.data.changed > 0) || cmp.data.identical !== false) {
      throw new Error(`expected changed > 0 for unmasked change, got ${JSON.stringify(cmp.data)}`);
    }
    return { changed: cmp.data.changed, ratio: cmp.data.ratio };
  });

  await step("clear removes baseline from session storage", async () => {
    const clr = await tool("visual_diff", { tabId, browser, action: "clear", name: "card-masked" });
    const list = await tool("visual_diff", { tabId, browser, action: "list" });
    if (clr.data.removed !== 1 || list.data.count !== 0) {
      throw new Error(`expected 0 remaining baselines, got ${JSON.stringify({ clr: clr.data, list: list.data })}`);
    }
    return { removed: clr.data.removed, remaining: list.data.count, bytes: list.data.storage?.bytes };
  });
} catch (e) {
  console.error("FATAL", e.message);
} finally {
  if (tabId) {
    await tool("release", { browser }).catch(() => {});
    await tool("tabs_close", { tabId, browser }).catch((e) => console.error("close failed:", e.message));
  }
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
