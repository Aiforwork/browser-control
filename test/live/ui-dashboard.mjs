// test/live/ui-dashboard.mjs — Live UI/UX Control Center V3 browser dogfooding & A11y audit (T66)
//
// Chay: node test/live/ui-dashboard.mjs
// Yeu cau: Chrome dang chay extension (>= v2.16) + bridge ws://127.0.0.1:18760.

import { readFileSync, existsSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const CHROME_SHIM_JS = `(() => {
  const storageState = {
    opencodeUiTheme: "dark",
  };
  let traceEnabled = true;
  let baselines = [
    { tabId: 101, clientId: "ide-alpha", name: "hero-card", width: 640, height: 360, bytes: 262144, at: "2026-10-25T12:00:00.000Z" },
    { tabId: 102, clientId: "ide-beta", name: "checkout-form", width: 480, height: 520, bytes: 262144, at: "2026-10-25T12:00:30.000Z" },
  ];
  let leases = [
    { tabId: 101, clientId: "ide-alpha", expiresAt: Date.now() + 45000, remainingMs: 45000 },
    { tabId: 102, clientId: "ide-beta", expiresAt: Date.now() + 9000, remainingMs: 9000 },
  ];
  let traceEntries = [
    {
      seq: 1,
      ts: "2026-10-25T12:00:01.100Z",
      clientId: "ide-alpha",
      tool: "snapshot",
      tabId: 101,
      args: { mode: "interactive" },
      ok: true,
      ms: 42,
    },
    {
      seq: 2,
      ts: "2026-10-25T12:00:02.450Z",
      clientId: "ide-alpha",
      tool: "click",
      tabId: 101,
      args: { ref: "e4" },
      ok: true,
      retried: true,
      retryAttempts: 2,
      ms: 380,
    },
    {
      seq: 3,
      ts: "2026-10-25T12:00:04.900Z",
      clientId: "ide-beta",
      tool: "assert",
      tabId: 102,
      args: { selector: "#missing" },
      ok: false,
      code: "E_ASSERTION_FAILED",
      error: "selector #missing not visible",
      ms: 1420,
    },
  ];
  let configState = {
    bridgeUrl: "ws://127.0.0.1:18760",
    token: "",
    autoDismissDialogs: false,
    allowRawCdp: true,
    autoAllowDownloads: true,
    traceEnabled: true,
  };
  let policyState = {
    allowedOrigins: ["https://app.example.com"],
    denied: ["webmcp_call:delete_all"],
    requireConfirm: ["cdp_raw", "webmcp_call:*"],
  };
  let identityState = {
    instanceId: "oc10f7a8bbd2b8",
    label: "Chrome Pro",
  };

  window.chrome = {
    storage: {
      local: {
        async get(key) {
          if (typeof key === "string") return { [key]: storageState[key] };
          return { ...storageState };
        },
        async set(obj) {
          Object.assign(storageState, obj);
        },
      },
    },
    runtime: {
      getURL(path) {
        return new URL(path, location.origin + "/").href;
      },
      async sendMessage(msg) {
        const type = msg?.type;
        if (type === "oc:get-status") {
          const usedBytes = baselines.reduce((sum, b) => sum + (b.bytes || 0), 0);
          return {
            ok: true,
            status: {
              connected: true,
              status: "connected",
              version: "2.23.0",
              protocol: 2,
              url: configState.bridgeUrl,
              tabs: 4,
              attached: [101],
              dialogs: [],
              snapshots: { entries: 3, generation: 12, hints: 18 },
              clients: 2,
              identity: { ...identityState },
              config: { ...configState, traceEnabled },
              policy: { ...policyState },
              trace: {
                enabled: traceEnabled,
                count: traceEntries.length,
                dropped: 0,
                clientCount: 2,
                oldest: traceEntries[0]?.ts ?? null,
                newest: traceEntries[traceEntries.length - 1]?.ts ?? null,
              },
              visualStorage: {
                bytes: usedBytes,
                maxTotalBytes: 8388608,
              },
              lastError: {
                at: "2026-10-25T12:00:04.900Z",
                source: "rpc",
                tool: "assert",
                code: "E_ASSERTION_FAILED",
                message: "selector #missing not visible",
                hint: "Check selector or call snapshot first.",
              },
            },
          };
        }
        if (type === "oc:trace-dump") {
          const status = {
            enabled: traceEnabled,
            count: traceEntries.length,
            dropped: 0,
            clientCount: 2,
            oldest: traceEntries[0]?.ts ?? null,
            newest: traceEntries[traceEntries.length - 1]?.ts ?? null,
          };
          return {
            ok: true,
            status,
            trace: {
              ...status,
              entries: [...traceEntries],
            },
          };
        }
        if (type === "oc:trace-clear") {
          traceEntries = [];
          return { ok: true };
        }
        if (type === "oc:trace-toggle") {
          traceEnabled = Boolean(msg.enabled);
          configState.traceEnabled = traceEnabled;
          return { ok: true, stats: { enabled: traceEnabled } };
        }
        if (type === "oc:trace-replay-dryrun") {
          return {
            ok: true,
            plan: {
              count: 2,
              total: 2,
              replayable: 2,
              blocked: 0,
              destructive: 0,
              needsInput: 0,
              steps: [
                { seq: 1, tool: "snapshot", tabId: 101, replayable: true, destructive: false, notes: ["interactive"] },
                { seq: 2, tool: "click", tabId: 101, replayable: true, destructive: false, notes: ["ref=e4"] },
              ],
            },
          };
        }
        if (type === "oc:capabilities") {
          return { ok: false };
        }
        if (type === "oc:inspect-active") {
          const kind = msg?.kind ?? "webmcp";
          if (kind === "webmcp") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                supported: true,
                origin: "https://app.example.com",
                rejectedCount: 0,
                tools: [
                  { name: "search_docs", annotations: { readOnlyHint: true } },
                  { name: "create_ticket", annotations: { readOnlyHint: false } },
                ],
              },
            };
          }
          if (kind === "network") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                requestsCount: 14,
                blockedUrls: ["*://ads.example.com/*"],
                mockRules: [{ id: "m1" }],
                events: {
                  sockets: { active: 1 },
                  frames: { sent: 4, received: 12, redacted: 1 },
                  sse: { stored: 5, total: 5 },
                  bytes: { sse: 1024 },
                },
                replay: {
                  active: true,
                  stats: { fulfilled: 3, blocked: 1 },
                },
              },
            };
          }
          if (kind === "performance" || kind === "perf") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                score: 98,
                vitals: { ttfbMs: 12, fcpMs: 84, lcpMs: 140, cls: 0 },
                metrics: { domNodes: 312, jsHeapUsedMb: 18.4 },
                violations: [],
              },
            };
          }
          if (kind === "auth" || kind === "auth_bot") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                auth: { state: "authenticated", provider: "google", oauthPopups: [] },
                bot: { blocked: false, provider: null, vendors: [], recommendedAction: "none" },
              },
            };
          }
          if (kind === "storage" || kind === "storage_otp") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                storage: {
                  localStorage: { count: 3, bytes: 128 },
                  sessionStorage: { count: 1, bytes: 42 },
                  indexedDB: [{ name: "app-db", version: 1 }],
                  serviceWorkers: [{ scope: "https://app.example.com/", state: "activated" }],
                  caches: ["v1-static"],
                },
                otp: {
                  bestCode: "849204",
                  codes: ["849204"],
                  magicLinks: ["https://app.example.com/auth/verify?token=abc"],
                },
              },
            };
          }
          if (kind === "stealth" || kind === "fingerprint") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                fingerprint: {
                  trustScore: 100,
                  stealthActive: true,
                  webdriver: false,
                  pluginsCount: 5,
                  languages: ["en-US", "vi-VN"],
                  webglRenderer: "ANGLE (NVIDIA RTX)",
                },
                bot: {
                  blocked: false,
                  archetype: "coordinates",
                  provider: "geetest",
                },
              },
            };
          }
          if (kind === "diagnostics" || kind === "diag") {
            return {
              ok: true,
              tabId: 101,
              url: "https://app.example.com/dashboard",
              result: {
                score: 96,
                status: "healthy",
                summary: { consoleErrors: 0, failedRequests: 0, brokenImages: 0 },
                findings: [],
              },
            };
          }
          return {
            ok: true,
            tabId: 101,
            url: "https://app.example.com/dashboard",
            result: {
              score: 100,
              text: "Accessibility audit: 0 errors, 0 warnings (score 100/100).",
            },
          };
        }
        if (type === "oc:baselines") {
          if (msg.action === "delete") {
            baselines = baselines.filter((b) => b.name !== msg.name);
          } else if (msg.action === "clear") {
            baselines = [];
          }
          const usedBytes = baselines.reduce((sum, b) => sum + (b.bytes || 0), 0);
          return {
            ok: true,
            baselines: [...baselines],
            storage: { bytes: usedBytes, maxTotalBytes: 8388608 },
          };
        }
        if (type === "oc:leases") {
          if (msg.action === "release") {
            leases = leases.filter((l) => Number(l.tabId) !== Number(msg.tabId));
          } else if (msg.action === "releaseAll") {
            leases = [];
          }
          return { ok: true, leases: [...leases] };
        }
        if (type === "oc:save-config") {
          Object.assign(configState, msg.config || {});
          return { ok: true };
        }
        if (type === "oc:save-identity") {
          identityState.label = msg.label || "";
          return { ok: true, identity: { ...identityState } };
        }
        if (type === "oc:save-policy" || type === "oc:set-policy") {
          Object.assign(policyState, msg.policy || {});
          return { ok: true, policy: { ...policyState } };
        }
        if (type === "oc:simulate-policy") {
          const toolName = String(msg.tool || "click").trim();
          const url = String(msg.url || "https://app.example.com").trim();
          const denied = (msg.draftPolicy?.denied || []).includes(toolName);
          return {
            ok: true,
            simulation: denied
              ? { allowed: false, code: "E_POLICY_DENIED", reason: "action_denied", rule: toolName, tool: toolName, url }
              : { allowed: true, code: null, reason: "allowed", rule: null, tool: toolName, url },
          };
        }
        if (type === "oc:trace-workflow") {
          return {
            ok: true,
            workflow: {
              steps: 2,
              needsInput: 0,
              unmapped: [],
              warnings: [],
            },
            scenario: {
              name: msg.name || "popup-scenario",
              steps: [
                { tool: "snapshot", args: { mode: "interactive" } },
                { tool: "click", args: { selector: "#cta" } },
              ],
            },
          };
        }
        return { ok: true };
      },
    },
    tabs: {
      async create({ url }) {
        window.__lastCreatedTabUrl = url;
        return { id: 999, url };
      },
    },
  };
})();`;

const server = createServer((req, res) => {
  const urlObj = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = urlObj.pathname === "/" ? "/popup.html" : urlObj.pathname;

  if (pathname === "/__chrome_shim.js") {
    res.writeHead(200, {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-store",
      connection: "close",
    });
    res.end(CHROME_SHIM_JS);
    return;
  }

  const safeRel = pathname.replace(/^\/+/, "");
  const fullPath = resolve(ROOT, safeRel);
  if (!fullPath.startsWith(ROOT) || !existsSync(fullPath)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", connection: "close" });
    res.end("Not found");
    return;
  }

  if (safeRel === "popup.html") {
    const rawHtml = readFileSync(fullPath, "utf8");
    const patchedHtml = rawHtml.replace(
      '<script src="popup.js" type="module"></script>',
      '<script src="/__chrome_shim.js"></script>\n    <script src="popup.js" type="module"></script>',
    );
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      connection: "close",
    });
    res.end(patchedHtml);
    return;
  }

  const ext = extname(fullPath).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] || "application/octet-stream",
    "cache-control": "no-store",
    connection: "close",
  });
  res.end(readFileSync(fullPath));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const APP_PORT = server.address().port;
const APP_URL = `http://127.0.0.1:${APP_PORT}/popup.html?view=dashboard`;

const MCP_DIR = resolveMcpRuntime();
const { startBridge } = await import(pathToFileURL(join(MCP_DIR, "src", "bridge.js")).href);
await startBridge();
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "ui-dashboard-live" } }));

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
const rawTool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "ui-dashboard-live" }, ms);
const tool = async (name, args = {}, ms = 60000) => {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await rawTool(name, args, ms);
    } catch (err) {
      lastErr = err;
      if (attempt < 3 && /timeout|chua ket noi|mat ket noi|khong phan hoi/i.test(String(err?.message ?? ""))) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
};

const rows = [];
const step = async (name, fn) => {
  const t = Date.now();
  try {
    const detail = await fn();
    rows.push({ name, ok: true, ms: Date.now() - t, detail });
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail).slice(0, 220)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

let browser = null;
const candidates = [];
const discoveryDeadline = Date.now() + 60000;
while (!browser && Date.now() < discoveryDeadline) {
  const browsers = await call("browsers").catch(() => []);
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await rawTool("status", { browser: b.id }, 25000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  browser = candidates[0]?.id ?? null;
  if (!browser) await new Promise((r) => setTimeout(r, 1500));
}
if (!browser) {
  console.error("Khong thay browser chay extension v2.16+. Reload extension truoc.");
  server.close();
  process.exit(1);
}
const status = await tool("status", { browser });
console.log("browser", browser, "|", String(status.text).split("\n")[0]);

let tabId = null;

try {
  await step("open_dashboard_tab", async () => {
    const r = await tool("tabs_open", { url: APP_URL, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    await tool("emulate", { tabId, browser, action: "viewport", width: 1280, height: 800 }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 250));
    return { tabId, url: r.data.url };
  });

  await step("snapshot_discovers_tabs_and_controls", async () => {
    const snap = await tool("snapshot", { tabId, browser, mode: "interactive" });
    const text = String(snap?.text ?? "");
    for (const label of ["Status", "Policy", "Trace", "Tools", "Baselines", "Leases"]) {
      if (!text.includes(label)) {
        throw new Error(`snapshot missing tab label ${label}: ${text.slice(0, 400)}`);
      }
    }
    return { length: text.length, hasAllSixTabs: true };
  });

  await step("interact_tabs_and_filters", async () => {
    await tool("click", { tabId, browser, selector: "#tab-tools" });
    await tool("set_value", { tabId, browser, selector: "#tools-search", value: "webmcp" });
    const toolsCountRes = await tool("evaluate", {
      tabId,
      browser,
      expression: "document.getElementById('tools-count')?.textContent?.trim()",
    });
    const toolsCount = toolsCountRes?.data?.value;
    if (toolsCount !== "2") {
      throw new Error(`expected #tools-count to be '2' after filtering 'webmcp', got: ${toolsCount}`);
    }
    // Reset tools search so all 47 tools render for the A11y audit
    await tool("set_value", { tabId, browser, selector: "#tools-search", value: "" });

    await tool("click", { tabId, browser, selector: "#tab-trace" });
    await tool("set_value", { tabId, browser, selector: "#trace-search", value: "click" });
    const traceRowsRes = await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelectorAll('#trace-rows tr').length",
    });
    const traceRows = traceRowsRes?.data?.value;
    if (traceRows !== 1) {
      throw new Error(`expected 1 trace row when filtering 'click', got: ${traceRows}`);
    }
    // Reset trace filter so all trace rows (including ok, warn, err, retry) are visible for A11y audit!
    await tool("set_value", { tabId, browser, selector: "#trace-search", value: "" });
    const traceRowsAllRes = await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelectorAll('#trace-rows tr').length",
    });
    const traceRowsAll = traceRowsAllRes?.data?.value;
    if (traceRowsAll !== 3) {
      throw new Error(`expected all 3 trace rows after clearing #trace-search, got: ${traceRowsAll}`);
    }

    await tool("click", { tabId, browser, selector: "#trace-dryrun" });
    const dryRunRes = await tool("evaluate", {
      tabId,
      browser,
      expression: "(() => { const el = document.getElementById('trace-replay-out'); return { hidden: el.hidden, text: el.textContent }; })()",
    });
    const dryRun = dryRunRes?.data?.value ?? {};
    if (dryRun.hidden || !String(dryRun.text).includes("Dry-Run Replay (2/2 bước)")) {
      throw new Error(`expected #trace-replay-out to be visible with Dry-Run Replay, got: ${JSON.stringify(dryRun)}`);
    }

    // Also expand a trace detail row so #trace-detail is visible during the audit
    await tool("click", { tabId, browser, selector: "#trace-rows tr td" });
    const detailHidden = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('trace-detail')?.hidden" })
    )?.data?.value;
    if (detailHidden !== false) {
      throw new Error(`expected #trace-detail to be visible after clicking trace row, got hidden=${detailHidden}`);
    }

    await tool("click", { tabId, browser, selector: "#tab-policy" });
    await tool("set_value", { tabId, browser, selector: "#sim-tool", value: "click" });
    await tool("set_value", { tabId, browser, selector: "#sim-url", value: "https://app.example.com/dashboard" });
    await tool("click", { tabId, browser, selector: "#sim-run" });
    const simOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('sim-out')?.textContent" })
    )?.data?.value;
    if (!String(simOut).includes("ALLOW")) {
      throw new Error(`expected #sim-out to contain ALLOW after policy simulation, got: ${simOut}`);
    }

    await tool("click", { tabId, browser, selector: "#tab-baselines" });
    await tool("click", { tabId, browser, selector: "#tab-leases" });
    await tool("click", { tabId, browser, selector: "#tab-status" });

    const dismissBtnPresent = (
      await tool("evaluate", {
        tabId,
        browser,
        expression: "Boolean(document.getElementById('dismiss-error') && !document.getElementById('last-error')?.hidden)",
      })
    )?.data?.value;
    if (!dismissBtnPresent) {
      throw new Error(`expected #dismiss-error button inside visible #last-error banner`);
    }

    return {
      toolsCountAfterWebmcpFilter: toolsCount,
      traceRowsAfterClickFilter: traceRows,
      traceRowsAll,
      dryRunVisible: !dryRun.hidden,
      traceDetailVisible: !detailHidden,
      policySimOut: simOut,
      dismissErrorPresent: dismissBtnPresent,
    };
  });

  await step("active_tab_inspectors", async () => {
    await tool("click", { tabId, browser, selector: "#inspect-webmcp" });
    const webmcpOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(webmcpOut).includes("search_docs") || !String(webmcpOut).includes("create_ticket")) {
      throw new Error(`expected #inspect-out to list WebMCP tools, got: ${webmcpOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-net" });
    const netOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(netOut).includes("WebSocket: active=1") || !String(netOut).includes("Mock & HAR Replay: active=true")) {
      throw new Error(`expected #inspect-out to show WS/SSE & Mock status, got: ${netOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-audit" });
    const auditOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(auditOut).includes("score 100/100")) {
      throw new Error(`expected #inspect-out to show audit score, got: ${auditOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-perf" });
    const perfOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(perfOut).includes("Performance Score: 98/100") || !String(perfOut).includes("TTFB=12ms")) {
      throw new Error(`expected #inspect-out to show Perf & Web Vitals summary, got: ${perfOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-auth" });
    const authOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(authOut).includes("Auth State: authenticated") || !String(authOut).includes("blocked=false")) {
      throw new Error(`expected #inspect-out to show Auth & Bot summary, got: ${authOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-storage" });
    const storageOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(storageOut).includes("Web Storage: local=3 keys") || !String(storageOut).includes("bestCode=849204")) {
      throw new Error(`expected #inspect-out to show Storage & OTP summary, got: ${storageOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-stealth" });
    const stealthOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(stealthOut).includes("Stealth & Trust: score=100/100") || !String(stealthOut).includes("webdriver=false")) {
      throw new Error(`expected #inspect-out to show Stealth & Fingerprint summary, got: ${stealthOut}`);
    }

    await tool("click", { tabId, browser, selector: "#inspect-diag" });
    const diagOut = (
      await tool("evaluate", { tabId, browser, expression: "document.getElementById('inspect-out')?.textContent" })
    )?.data?.value;
    if (!String(diagOut).includes("Điểm sức khỏe QA: 96/100 (healthy)")) {
      throw new Error(`expected #inspect-out to show QA Diagnostics summary, got: ${diagOut}`);
    }

    return { webmcpOk: true, networkOk: true, auditOk: true, perfOk: true, authOk: true, storageOk: true, stealthOk: true, diagOk: true };
  });

  await step("audit_dark_mode_100", async () => {
    await tool("evaluate", {
      tabId,
      browser,
      expression: "(() => { if (document.documentElement.dataset.theme !== 'dark') document.getElementById('theme-toggle').click(); return document.documentElement.dataset.theme; })()",
    });
    const res = await tool("audit", { tabId, browser, maxNodes: 1000, maxIssues: 100 });
    const data = res?.data ?? {};
    if (data.score !== 100 || data.counts?.errors !== 0 || data.counts?.warnings !== 0 || data.coverage?.nodesTruncated) {
      const unique = [...new Set((data.findings || []).map((f) => `[${f.severity}] ${f.rule} ${f.selector}: ${f.message} (${f.evidence})`))];
      throw new Error(`Dark mode audit score=${data.score} counts=${JSON.stringify(data.counts)} coverage=${JSON.stringify(data.coverage)}: ${unique.slice(0, 10).join(" | ")}`);
    }
    return { theme: "dark", score: data.score, counts: data.counts, coverage: data.coverage };
  });

  await step("audit_light_mode_100", async () => {
    await tool("click", { tabId, browser, selector: "#theme-toggle" });
    const themeRes = await tool("evaluate", {
      tabId,
      browser,
      expression: "document.documentElement.dataset.theme",
    });
    const theme = themeRes?.data?.value;
    if (theme !== "light") {
      throw new Error(`expected light theme after #theme-toggle click, got: ${theme}`);
    }
    const res = await tool("audit", { tabId, browser, maxNodes: 1000, maxIssues: 100 });
    const data = res?.data ?? {};
    if (data.score !== 100 || data.counts?.errors !== 0 || data.counts?.warnings !== 0 || data.coverage?.nodesTruncated) {
      const unique = [...new Set((data.findings || []).map((f) => `[${f.severity}] ${f.rule} ${f.selector}: ${f.message} (${f.evidence})`))];
      throw new Error(`Light mode audit score=${data.score} counts=${JSON.stringify(data.counts)} coverage=${JSON.stringify(data.coverage)}: ${unique.slice(0, 10).join(" | ")}`);
    }
    return { theme: "light", score: data.score, counts: data.counts, coverage: data.coverage };
  });
} finally {
  if (tabId) {
    await tool("release", { browser }).catch(() => {});
    await tool("tabs_close", { tabId, browser }).catch(() => {});
  }
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
