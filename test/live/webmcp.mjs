// test/live/webmcp.mjs — Live verification for T62 (WebMCP discovery & guarded call on real Chrome)
//
// Chay: node test/live/webmcp.mjs
// Yeu cau: Chrome dang chay extension (>= v2.15) + bridge ws://127.0.0.1:18760.

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const APP_PORT = 5194;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;

const HTML_CLEAN = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>T62 Clean Tab</title></head>
<body><main><h1>Clean Tab Without WebMCP</h1><p id="status">no-webmcp</p></main></body></html>`;

const HTML_WEBMCP = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>T62 WebMCP Fixture</title></head>
<body><main>
  <h1>WebMCP Origin Trial Fixture</h1>
  <p id="state">items:3</p>
</main>
<script>
(() => {
  window.__calls = [];
  const tools = [
    {
      name: "search_catalog",
      title: "Search Catalog",
      description: "Read-only catalog search tool",
      inputSchema: {
        type: "object",
        properties: {
          q: { type: "string", minLength: 1, maxLength: 60 },
          limit: { type: "integer", minimum: 1, maximum: 20 }
        },
        required: ["q"],
        additionalProperties: false
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
        consequentialHint: false
      },
      window: window,
      execute: async (args) => {
        window.__calls.push({ name: "search_catalog", args });
        return { query: args.q, matches: ["boot-alpha", "boot-beta"], count: 2 };
      }
    },
    {
      name: "delete_item",
      title: "Delete Item",
      description: "Destructive write tool requiring confirm:true",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", pattern: "^item-[0-9]+$" }
        },
        required: ["id"],
        additionalProperties: false
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        consequentialHint: true
      },
      execute: async (args) => {
        window.__calls.push({ name: "delete_item", args });
        document.getElementById("state").textContent = "deleted:" + args.id;
        return { deleted: args.id, ok: true };
      }
    },
    {
      name: "bad schema tool!",
      description: "Malformed tool name to test rejected[] reporting",
      inputSchema: { type: "object" },
      execute: async () => ({})
    }
  ];

  const modelContext = {
    getTools: async () => tools,
    executeTool: async (tool, args, opts) => {
      if (!tool || typeof tool.execute !== "function") {
        throw new Error("Invalid tool reference");
      }
      return await tool.execute(args, opts);
    }
  };

  Object.defineProperty(document, "modelContext", {
    value: modelContext,
    configurable: true,
    enumerable: true
  });
  Object.defineProperty(navigator, "modelContext", {
    value: modelContext,
    configurable: true,
    enumerable: true
  });
})();
</script></body></html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
  if (req.url && req.url.startsWith("/webmcp")) {
    res.end(HTML_WEBMCP);
  } else {
    res.end(HTML_CLEAN);
  }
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
        err.details = m.error.data?.details ?? null;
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "webmcp-live" } }));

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
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "webmcp-live" }, ms);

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
try {
  await step("open clean tab without WebMCP", async () => {
    const r = await tool("tabs_open", { url: `${APP_URL}clean`, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    return { tabId, url: r.data.url };
  });

  await step("webmcp_list on clean tab returns E_UNSUPPORTED cleanly", async () => {
    try {
      await tool("webmcp_list", { tabId, browser });
      throw new Error("expected E_UNSUPPORTED on clean tab");
    } catch (e) {
      const code = e.code || (/E_[A-Z_]+/.exec(e.message)?.[0] ?? null);
      if (code !== "E_UNSUPPORTED") throw new Error(`expected E_UNSUPPORTED, got ${code}: ${e.message}`);
      return { code, hint: Boolean(e.hint) };
    }
  });

  await step("navigate to WebMCP fixture page", async () => {
    const r = await tool("navigate", { tabId, browser, url: `${APP_URL}webmcp`, waitUntil: "load", timeoutMs: 20000 });
    return { url: r.data.url };
  });

  await step("webmcp_list discovers valid tools, strips window/execute, and reports rejected", async () => {
    const r = await tool("webmcp_list", { tabId, browser });
    const tools = r.data?.tools ?? [];
    const names = tools.map((t) => t.name);
    if (r.data?.count !== 2 || !names.includes("search_catalog") || !names.includes("delete_item")) {
      throw new Error(`unexpected tools: ${JSON.stringify(r.data)}`);
    }
    for (const t of tools) {
      if ("window" in t || "execute" in t) {
        throw new Error(`unsafe property leaked on wire: ${JSON.stringify(Object.keys(t))}`);
      }
    }
    if (r.data?.rejectedCount !== 1) {
      throw new Error(`expected 1 rejected malformed tool, got ${r.data?.rejectedCount}`);
    }
    return { count: r.data.count, names, rejectedCount: r.data.rejectedCount };
  });

  await step("webmcp_call read-only tool succeeds without confirm", async () => {
    const r = await tool("webmcp_call", {
      tabId,
      browser,
      name: "search_catalog",
      arguments: { q: "boots", limit: 5 },
    });
    const parsed = JSON.parse(r.data.resultText);
    if (!r.data.ok || !r.data.readOnly || parsed.count !== 2 || parsed.query !== "boots") {
      throw new Error(`unexpected result: ${JSON.stringify(r.data)}`);
    }
    return { tool: r.data.tool, readOnly: r.data.readOnly, result: parsed };
  });

  await step("webmcp_call rejects schema-invalid arguments before execution", async () => {
    try {
      await tool("webmcp_call", {
        tabId,
        browser,
        name: "search_catalog",
        arguments: { q: "boots", unknownKey: 123 },
      });
      throw new Error("expected E_BAD_ARGS on unknown property");
    } catch (e) {
      const code = e.code || (/E_[A-Z_]+/.exec(e.message)?.[0] ?? null);
      if (code !== "E_BAD_ARGS") throw new Error(`expected E_BAD_ARGS, got ${code}: ${e.message}`);
      return { code };
    }
  });

  await step("webmcp_call write/destructive tool without confirm fails with E_CONFIRM_REQUIRED", async () => {
    try {
      await tool("webmcp_call", {
        tabId,
        browser,
        name: "delete_item",
        arguments: { id: "item-42" },
      });
      throw new Error("expected E_CONFIRM_REQUIRED");
    } catch (e) {
      const code = e.code || (/E_[A-Z_]+/.exec(e.message)?.[0] ?? null);
      if (code !== "E_CONFIRM_REQUIRED") throw new Error(`expected E_CONFIRM_REQUIRED, got ${code}: ${e.message}`);
      const domState = await tool("evaluate", {
        tabId,
        browser,
        expression: "document.getElementById('state').textContent",
      });
      if (domState.data.value !== "items:3") {
        throw new Error(`tool executed despite missing confirm: state=${domState.data.value}`);
      }
      return { code, domState: domState.data.value };
    }
  });

  await step("webmcp_call write/destructive tool with confirm:true succeeds", async () => {
    const r = await tool("webmcp_call", {
      tabId,
      browser,
      name: "delete_item",
      arguments: { id: "item-42" },
      confirm: true,
    });
    const parsed = JSON.parse(r.data.resultText);
    if (!r.data.ok || r.data.readOnly !== false || !r.data.destructive || parsed.deleted !== "item-42") {
      throw new Error(`unexpected write result: ${JSON.stringify(r.data)}`);
    }
    const domState = await tool("evaluate", {
      tabId,
      browser,
      expression: "document.getElementById('state').textContent",
    });
    if (domState.data.value !== "deleted:item-42") {
      throw new Error(`DOM state not updated: ${domState.data.value}`);
    }
    return { tool: r.data.tool, destructive: r.data.destructive, domState: domState.data.value };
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
