// test/live/phase-i.mjs — Phase I (v2.23.0) Live Chrome E2E Verification (T110 / B-18 / B-19)
//
// CRITICAL: Runs 100% in background (active: false, reuse: true) with ZERO window/tab focus stealing!
// Chay: node test/live/phase-i.mjs

import { readFileSync, existsSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus, parseExtensionVersion } from "./version.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MCP_DIR = resolveMcpRuntime();
const { startBridge } = await import(pathToFileURL(join(MCP_DIR, "src", "bridge.js")).href);
await startBridge();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

const PORT = Number(process.env.OPENCODE_CHROME_PORT ?? 18760);
const URL_WS = `ws://127.0.0.1:${PORT}`;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const PAGE_1_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Phase I — Background Page 1</title></head>
<body>
  <h1 id="p1-heading">Background Execution Test Page 1</h1>
  <input id="bg-input" type="text" placeholder="Type in background" />
  <button id="bg-btn" type="button" onclick="window.__bgClicked = (window.__bgClicked || 0) + 1; document.getElementById('bg-out').textContent = 'clicked:' + window.__bgClicked;">Background Action</button>
  <div id="bg-out">idle</div>
  <script>
    window.__lastKey = null;
    window.addEventListener("keydown", (e) => { window.__lastKey = e.key; });
  </script>
</body>
</html>`;

const PAGE_2_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Phase I — Background Page 2</title></head>
<body>
  <h1>Background Execution Test Page 2</h1>
  <p>Reused tab navigation check.</p>
</body>
</html>`;

const HEALING_PAGE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Phase I — Self-Healing Selector Page</title></head>
<body>
  <h1 id="heal-heading">Checkout Confirmation</h1>
  <input id="inp-customer-email-v2" name="customer_email" type="email" placeholder="Customer Email" />
  <button id="btn-submit-order-v2" data-testid="checkout-submit" type="button" onclick="window.__orderConfirmed = true; this.textContent = 'Order Confirmed!';">Confirm Order</button>
</body>
</html>`;

const CHALLENGE_PARAMS_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Phase I — Challenge Params Fixture</title></head>
<body>
  <h1>Turnstile Parameter Inspection</h1>
  <div class="cf-turnstile"
       data-sitekey="0x4AAAAAA_demo_key"
       data-action="login"
       data-cdata="session_123"
       data-callback="onTurnstileVerify">
    <iframe src="https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/if/ov2/av0/rcv0/0/abcde/0x4AAAAAA_demo_key/light/fbE/normal/auto/"
            width="300" height="65" title="Widget containing a Cloudflare security challenge"></iframe>
    <input type="hidden" name="cf-turnstile-response" value="" />
  </div>
  <script>
    window.onTurnstileVerify = function(tok) { window.__turnstileTok = tok; };
  </script>
</body>
</html>`;

const DELTA_CLEAN_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Phase I — Delta Diagnostics Page</title></head>
<body>
  <h1>Clean Baseline Page</h1>
  <button id="trigger-reg" type="button" onclick="
    console.error('Regression after click: Unhandled state error');
    fetch('/api/500-err').catch(() => {});
  ">Trigger Regression</button>
</body>
</html>`;

function buildChromeShim() {
  return `(() => {
    window.__dashboardState = window.__dashboardState || {
      connected: true,
      lastError: {
        at: new Date().toISOString(),
        source: "rpc",
        tool: "click",
        code: "E_REF_NOT_FOUND",
        message: "Khong tim thay phan tu khop selector: #btn-submit-order-v1",
        why: "Không tìm thấy phần tử khớp selector/ref trên DOM hiện tại.",
        hint: "Kiem tra CSS selector hoac dung heal:true.",
        details: { selector: "#btn-submit-order-v1", suggestions: ["#btn-submit-order-v2"] }
      },
      errorHistory: [
        {
          at: new Date().toISOString(),
          source: "rpc",
          tool: "click",
          code: "E_REF_NOT_FOUND",
          message: "Khong tim thay phan tu khop selector: #btn-submit-order-v1"
        }
      ]
    };
    const storageState = { opencodeUiTheme: "dark" };
    let configState = {
      bridgeUrl: "ws://127.0.0.1:18760",
      token: "",
      preventFocusSteal: true,
      reuseExistingTab: true,
      autoDismissDialogs: false,
      allowRawCdp: true,
      autoAllowDownloads: true,
      traceEnabled: true,
    };
    let traceEntries = [
      { seq: 1, ts: "2026-10-26T09:00:01.000Z", clientId: "c-live", tool: "navigate", tabId: 101, args: { url: "https://example.com/login" }, ok: true, ms: 45 },
      { seq: 2, ts: "2026-10-26T09:00:02.000Z", clientId: "c-live", tool: "click", tabId: 101, args: { selector: "#btn-submit-order-v2" }, ok: true, ms: 30 }
    ];
    window.chrome = {
      storage: {
        local: {
          async get(key) {
            if (typeof key === "string") return { [key]: storageState[key] };
            return { ...storageState };
          },
          async set(obj) { Object.assign(storageState, obj); }
        }
      },
      runtime: {
        getURL(path) { return new URL(path, location.origin + "/").href; },
        async sendMessage(msg) {
          const type = msg?.type;
          const st = window.__dashboardState;
          if (type === "oc:get-status") {
            return {
              ok: true,
              status: {
                connected: st.connected,
                status: st.connected ? "connected" : "reconnecting",
                version: "2.23.0",
                protocol: 2,
                url: configState.bridgeUrl,
                tabs: 4,
                attached: [101],
                dialogs: [],
                snapshots: { entries: 2, generation: 5, hints: 8 },
                clients: 1,
                identity: { instanceId: "oc10f7a8bbd2b8", label: "Chrome" },
                config: { ...configState },
                policy: { allowedOrigins: [], denied: [], requireConfirm: ["cdp_raw"] },
                trace: { enabled: true, count: traceEntries.length, dropped: 0, clientCount: 1, oldest: traceEntries[0].ts, newest: traceEntries[1].ts },
                visualStorage: { bytes: 0, maxTotalBytes: 8388608 },
                lastError: st.lastError,
                errorHistory: st.errorHistory || [],
              }
            };
          }
          if (type === "oc:trace-dump") {
            return {
              ok: true,
              status: { enabled: true, count: traceEntries.length, dropped: 0, clientCount: 1 },
              trace: { count: traceEntries.length, entries: traceEntries }
            };
          }
          if (type === "oc:trace-export") {
            if (msg.format === "playwright") {
              return {
                ok: true,
                format: "playwright",
                code: "import { test, expect } from '@playwright/test';\\ntest('popup-scenario', async ({ page }) => {\\n  await page.goto(\\"https://example.com/login\\");\\n  await page.locator(\\"#btn-submit-order-v2\\").click();\\n});"
              };
            }
            return {
              ok: true,
              format: "workflow",
              scenario: {
                name: msg.name || "popup-scenario",
                version: 1,
                steps: [
                  { tool: "navigate", args: { url: "https://example.com/login" } },
                  { tool: "click", args: { selector: "#btn-submit-order-v2" } }
                ]
              }
            };
          }
          if (type === "oc:tool") {
            return { ok: true, result: { generation: 6 } };
          }
          if (type === "oc:reconnect") {
            return { ok: true };
          }
          if (type === "oc:set-config") {
            Object.assign(configState, msg.config || {});
            return { ok: true, config: { ...configState } };
          }
          if (type === "oc:leases") return { ok: true, leases: [] };
          if (type === "oc:baselines") return { ok: true, baselines: [], storage: { bytes: 0, maxTotalBytes: 8388608 } };
          return { ok: true };
        }
      }
    };
  })();`;
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/page-1") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(PAGE_1_HTML);
    return;
  }
  if (url.pathname === "/page-2") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(PAGE_2_HTML);
    return;
  }
  if (url.pathname === "/healing-page") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(HEALING_PAGE_HTML);
    return;
  }
  if (url.pathname === "/challenge-params-page") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(CHALLENGE_PARAMS_HTML);
    return;
  }
  if (url.pathname === "/delta-clean-page") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(DELTA_CLEAN_HTML);
    return;
  }
  if (url.pathname === "/api/500-err") {
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Simulated 500 regression after action" }));
    return;
  }
  if (url.pathname === "/__chrome_shim.js") {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    res.end(buildChromeShim());
    return;
  }
  const relPath = url.pathname === "/" ? "/popup.html" : url.pathname;
  const safePath = resolve(ROOT, "." + relPath);
  if (!safePath.startsWith(ROOT) || !existsSync(safePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = extname(safePath);
  let body = readFileSync(safePath);
  if (relPath === "/popup.html") {
    const html = body
      .toString("utf8")
      .replace('<script src="popup.js" type="module"></script>', '<script src="/__chrome_shim.js"></script><script src="popup.js" type="module"></script>');
    body = Buffer.from(html, "utf8");
  }
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  res.end(body);
});

await new Promise((resolveServer) => server.listen(0, "127.0.0.1", resolveServer));
const srvPort = server.address().port;
const BASE_URL = `http://127.0.0.1:${srvPort}`;

const ws = new WebSocket(URL_WS);
const pending = new Map();
let seq = 0;

ws.on("message", (raw) => {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    return;
  }
  if (msg.id && pending.has(msg.id)) {
    const { resolve: res, reject: rej, t } = pending.get(msg.id);
    clearTimeout(t);
    pending.delete(msg.id);
    if (msg.error) {
      const err = new Error(msg.error.message || JSON.stringify(msg.error));
      if (msg.error.data && typeof msg.error.data === "object") {
        Object.assign(err, msg.error.data);
      }
      rej(err);
    } else {
      res(msg.result);
    }
  }
});

await new Promise((res, rej) => {
  ws.once("open", res);
  ws.once("error", rej);
});
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "phase-i-live", pid: process.pid } }));
await new Promise((r) => setTimeout(r, 200));

function call(method, params, timeoutMs = 40000) {
  return new Promise((res, rej) => {
    const id = ++seq;
    const t = setTimeout(() => {
      pending.delete(id);
      rej(new Error(`timeout ${method} (${ JSON.stringify(params).slice(0, 80) })`));
    }, timeoutMs);
    pending.set(id, { resolve: res, reject: rej, t });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
}
const tool = (name, args = {}, timeoutMs = 40000) => call("tool.call", { name, arguments: args }, timeoutMs);

const rows = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    rows.push({ name, ok: true, ms, detail });
    console.log(`PASS ${name} (${ms}ms)`, detail ? JSON.stringify(detail) : "");
  } catch (e) {
    const ms = Date.now() - t0;
    rows.push({ name, ok: false, ms, error: e.message });
    console.error(`FAIL ${name} (${ms}ms):`, e.message);
  }
}

async function discoverBrowser() {
  const browsers = await call("browsers").catch(() => []);
  const candidates = [];
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 15000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  return candidates[0] ?? null;
}

let found = null;
const deadline = Date.now() + 25000;
while (!found && Date.now() < deadline) {
  found = await discoverBrowser();
  if (!found) await new Promise((r) => setTimeout(r, 1500));
}
if (!found) {
  console.error("Khong thay browser ket noi bridge.");
  server.close();
  process.exit(1);
}

let browser = found.id;
let initialTabIds = new Set();
let workTabId = null;

try {
  // 1. Reload Extension to v2.23.0 via reload_self (background service worker reload, zero tab/focus change)
  await step("extension_v223_reload_and_ready", async () => {
    await tool("reload_self", { browser }, 5000).catch(() => null);
    await new Promise((r) => setTimeout(r, 4500));
    let reloaded = null;
    const reloadDeadline = Date.now() + 25000;
    while (Date.now() < reloadDeadline) {
      const cand = await discoverBrowser();
      if (cand) {
        const v = parseExtensionVersion(cand.text);
        if (v && v.minor >= 23) {
          reloaded = cand;
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (reloaded) {
      found = reloaded;
      browser = reloaded.id;
    }
    const ver = parseExtensionVersion(found.text);
    const statusLine = String(found.text).split("\n")[0];
    console.log("browser", browser, "|", statusLine);
    if (!ver || ver.minor < 23) {
      throw new Error(`Expected extension v2.23.0+, got: ${statusLine}`);
    }
    return { browser, version: `${ver.major}.${ver.minor}.${ver.patch}`, statusLine };
  });

  // 2. Zero Focus Stealing (B-18) & Smart Single-Tab Reuse (B-19)
  await step("zero_focus_steal_and_smart_tab_reuse_b18_b19", async () => {
    const beforeList = (await tool("tabs_list", { browser }))?.data?.tabs ?? [];
    initialTabIds = new Set(beforeList.map((t) => Number(t.id)));
    const initialActiveTab = beforeList.find((t) => t.active) ?? null;

    // Call tabs_open 3 times in a row with default reuse:true and active:false
    const open1 = (
      await tool("tabs_open", {
        browser,
        url: `${BASE_URL}/page-1`,
        waitUntil: "load",
        timeoutMs: 15000,
      })
    )?.data ?? {};
    workTabId = open1.tabId;

    // Test background press_key, type { slowly: true }, click { autoScreenshot: true }, screenshot { selector: "h1" } on Page 1
    await tool("emulate", { tabId: workTabId, browser, action: "viewport", width: 1280, height: 800 }).catch(() => {});
    const pkRes = (await tool("press_key", { tabId: workTabId, browser, key: "Escape" }))?.data ?? {};
    const typeRes = (
      await tool("type", {
        tabId: workTabId,
        browser,
        selector: "#bg-input",
        text: "ZeroFocus123",
        slowly: true,
        delayMs: 5,
      })
    )?.data ?? {};
    const clickRes = (
      await tool("click", {
        tabId: workTabId,
        browser,
        selector: "#bg-btn",
        autoScreenshot: true,
      })
    )?.data ?? {};
    const shotRes = (
      await tool("screenshot", {
        tabId: workTabId,
        browser,
        selector: "#p1-heading",
        redactSensitive: false,
      })
    )?.data ?? {};

    const page1Check = (
      await tool("evaluate", {
        tabId: workTabId,
        browser,
        expression: `({
          inputVal: document.getElementById("bg-input")?.value || "",
          outText: document.getElementById("bg-out")?.textContent || "",
          lastKey: window.__lastKey
        })`,
      })
    )?.data?.value ?? {};

    if (
      pkRes.activated !== false ||
      typeRes.activated !== false ||
      !clickRes.screenshot?.base64 ||
      !(shotRes.bytes > 100) ||
      page1Check.inputVal !== "ZeroFocus123" ||
      page1Check.outText !== "clicked:1"
    ) {
      throw new Error(
        `Background action check failed: pk=${JSON.stringify(pkRes)} type=${JSON.stringify(typeRes)} page1=${JSON.stringify(page1Check)}`,
      );
    }

    // 2nd tabs_open -> must reuse workTabId
    const open2 = (
      await tool("tabs_open", {
        browser,
        url: `${BASE_URL}/page-2`,
        waitUntil: "load",
        timeoutMs: 15000,
      })
    )?.data ?? {};

    // 3rd tabs_open -> must reuse workTabId
    const open3 = (
      await tool("tabs_open", {
        browser,
        url: `${BASE_URL}/healing-page`,
        waitUntil: "load",
        timeoutMs: 15000,
      })
    )?.data ?? {};

    if (open2.reused !== true || open2.tabId !== workTabId || open3.reused !== true || open3.tabId !== workTabId) {
      throw new Error(
        `Expected 2nd & 3rd tabs_open to reuse tabId=${workTabId}, got open2=${JSON.stringify(open2)} open3=${JSON.stringify(open3)}`,
      );
    }

    const afterList = (await tool("tabs_list", { browser }))?.data?.tabs ?? [];
    const currentActiveTab = afterList.find((t) => t.active) ?? null;
    const workTabEntry = afterList.find((t) => Number(t.id) === Number(workTabId)) ?? null;

    if (initialActiveTab && currentActiveTab && currentActiveTab.id !== initialActiveTab.id) {
      throw new Error(
        `Focus stolen! Initial active tab was #${initialActiveTab.id} (${initialActiveTab.title}), now #${currentActiveTab.id} (${currentActiveTab.title})`,
      );
    }
    if (workTabEntry?.active === true && (!initialActiveTab || initialActiveTab.id !== workTabId)) {
      throw new Error(`Background work tab #${workTabId} became active!`);
    }
    const extraTabsCreated = afterList.filter((t) => !initialTabIds.has(Number(t.id)));
    if (extraTabsCreated.length > 1) {
      throw new Error(`Expected at most 1 background tab created, got ${extraTabsCreated.length}`);
    }

    return {
      workTabId,
      open2Reused: open2.reused,
      open3Reused: open3.reused,
      extraTabsCount: extraTabsCreated.length,
      activeTabUnchanged: initialActiveTab ? currentActiveTab?.id === initialActiveTab.id : true,
      activeTabTitle: currentActiveTab?.title ?? null,
      pressKeyActivated: pkRes.activated,
      slowTypeActivated: typeRes.activated,
      autoScreenshotBytes: clickRes.screenshot?.bytes ?? 0,
      clipScreenshotBytes: shotRes.bytes ?? 0,
    };
  });

  // 3. Semantic Self-Healing Selector Engine Live (T107 — heal: true)
  await step("self_healing_selector_live_t107", async () => {
    const typeHealRes = (
      await tool("type", {
        tabId: workTabId,
        browser,
        selector: "#inp-customer-email-v1-broken",
        text: "qa-phase-i@example.com",
        heal: true,
      })
    )?.data ?? {};

    const clickHealRes = (
      await tool("click", {
        tabId: workTabId,
        browser,
        selector: "#btn-submit-order-v1",
        heal: true,
      })
    )?.data ?? {};

    const pageState = (
      await tool("evaluate", {
        tabId: workTabId,
        browser,
        expression: `({
          email: document.getElementById("inp-customer-email-v2")?.value || "",
          confirmed: Boolean(window.__orderConfirmed),
          btnText: document.getElementById("btn-submit-order-v2")?.textContent || ""
        })`,
      })
    )?.data?.value ?? {};

    if (
      !clickHealRes.healed ||
      clickHealRes.healed.from !== "#btn-submit-order-v1" ||
      clickHealRes.healed.to !== "#btn-submit-order-v2" ||
      !(clickHealRes.healed.confidence >= 0.5) ||
      !pageState.confirmed ||
      pageState.email !== "qa-phase-i@example.com"
    ) {
      throw new Error(
        `Self-healing selector check failed: clickHeal=${JSON.stringify(clickHealRes.healed)} typeHeal=${JSON.stringify(typeHealRes.healed)} pageState=${JSON.stringify(pageState)}`,
      );
    }

    return {
      typeHealed: typeHealRes.healed,
      clickHealed: clickHealRes.healed,
      orderConfirmed: pageState.confirmed,
      emailApplied: pageState.email,
    };
  });

  // 4. Deep Challenge Parameter Extractor (inspect_params) & Post-Action Delta Diagnostics (T108)
  await step("challenge_inspect_params_and_audit_delta_t108", async () => {
    await tool("navigate", {
      tabId: workTabId,
      browser,
      url: `${BASE_URL}/challenge-params-page`,
      waitUntil: "load",
      timeoutMs: 15000,
    });

    const paramsRes = (
      await tool("click", {
        tabId: workTabId,
        browser,
        solveChallenge: true,
        challengeType: "inspect_params",
      })
    )?.data ?? {};

    if (
      paramsRes.action !== "inspect_params" ||
      paramsRes.sitekey !== "0x4AAAAAA_demo_key" ||
      paramsRes.dataAction !== "login" ||
      paramsRes.cdata !== "session_123" ||
      !paramsRes.callbackPaths?.includes("onTurnstileVerify") ||
      !paramsRes.hasResponseField
    ) {
      throw new Error(`Unexpected inspect_params output: ${JSON.stringify(paramsRes)}`);
    }

    // Now test audit { mode: "diagnostics" } baseline followed by audit { mode: "delta" }
    await tool("navigate", {
      tabId: workTabId,
      browser,
      url: `${BASE_URL}/delta-clean-page`,
      waitUntil: "load",
      timeoutMs: 15000,
    });
    // Clear prior console/network buffers before taking clean baseline
    await tool("console_messages", { tabId: workTabId, browser, clear: true }).catch(() => {});
    await tool("network", { tabId: workTabId, browser, action: "clear" }).catch(() => {});

    const baseDiag = (await tool("audit", { tabId: workTabId, browser, mode: "diagnostics" }))?.data ?? {};
    if (baseDiag.healthScore !== 100) {
      throw new Error(`Expected clean baseline healthScore=100, got: ${JSON.stringify(baseDiag)}`);
    }

    // Trigger console.error + HTTP 500 fetch
    await tool("click", { tabId: workTabId, browser, selector: "#trigger-reg" });
    await new Promise((r) => setTimeout(r, 350));

    const deltaDiag = (await tool("audit", { tabId: workTabId, browser, mode: "delta" }))?.data ?? {};
    const dl = deltaDiag.delta ?? {};
    if (
      deltaDiag.mode !== "delta" ||
      dl.hadBaseline !== true ||
      dl.baselineScore !== 100 ||
      !(dl.scoreDelta < 0) ||
      dl.regressed !== true ||
      !(dl.newConsoleErrors?.length >= 1) ||
      !(dl.newFailedRequests?.length >= 1)
    ) {
      throw new Error(`Unexpected delta diagnostics output: ${JSON.stringify(deltaDiag)}`);
    }

    return {
      inspectParams: {
        provider: paramsRes.provider,
        sitekey: paramsRes.sitekey,
        dataAction: paramsRes.dataAction,
        cdata: paramsRes.cdata,
        callbackPaths: paramsRes.callbackPaths,
      },
      deltaDiagnostics: {
        baselineScore: dl.baselineScore,
        afterScore: deltaDiag.healthScore,
        scoreDelta: dl.scoreDelta,
        regressed: dl.regressed,
        newConsoleErrors: dl.newConsoleErrors.length,
        newFailedRequests: dl.newFailedRequests.length,
      },
    };
  });

  // 5. Trace Export Workflow JSON & Playwright Test Codegen (T109)
  await step("trace_export_workflow_and_playwright_t109", async () => {
    const wfRes = (
      await tool("trace", {
        browser,
        action: "export_workflow",
        name: "phase-i-live-workflow",
        maxSteps: 15,
      })
    )?.data ?? {};

    const pwRes = (
      await tool("trace", {
        browser,
        action: "export_playwright",
        name: "phase-i-live-e2e",
        maxSteps: 15,
      })
    )?.data ?? {};

    if (
      wfRes.format !== "workflow" ||
      wfRes.name !== "phase-i-live-workflow" ||
      !(wfRes.stepCount >= 3) ||
      !Array.isArray(wfRes.steps)
    ) {
      throw new Error(`Unexpected export_workflow output: ${JSON.stringify(wfRes)}`);
    }

    if (
      pwRes.format !== "playwright" ||
      !(pwRes.stepCount >= 3) ||
      !String(pwRes.code || "").includes("import { test, expect } from '@playwright/test'") ||
      !String(pwRes.code || "").includes("page.goto(")
    ) {
      throw new Error(`Unexpected export_playwright output: ${JSON.stringify(pwRes)}`);
    }

    return {
      workflowName: wfRes.name,
      workflowSteps: wfRes.stepCount,
      playwrightSteps: pwRes.stepCount,
      playwrightPreview: String(pwRes.code).split("\n").slice(0, 5).join(" | "),
    };
  });

  // 6. Control Center V4.0 UI: Background Toggle, Red Error Quick-Fix CTA & Trace Export Buttons
  await step("control_center_v40_quick_fix_and_trace_export_ui", async () => {
    const dashOpen = (
      await tool("tabs_open", {
        browser,
        url: `${BASE_URL}/popup.html?view=dashboard`,
        reuse: true,
        active: false,
        waitUntil: "load",
        timeoutMs: 15000,
      })
    )?.data ?? {};

    if (dashOpen.reused !== true || dashOpen.tabId !== workTabId) {
      throw new Error(`Expected dashboard tabs_open to reuse workTabId=${workTabId}, got ${JSON.stringify(dashOpen)}`);
    }
    await new Promise((r) => setTimeout(r, 350));

    const v40State = (
      await tool("evaluate", {
        tabId: workTabId,
        browser,
        expression: `(() => ({
          preventFocusChecked: document.getElementById("cfg-prevent-focus")?.checked ?? false,
          reuseTabChecked: document.getElementById("cfg-reuse-tab")?.checked ?? false,
          fixBtnHidden: document.getElementById("last-error-fix")?.hidden ?? true,
          fixBtnText: document.getElementById("last-error-fix")?.textContent?.trim() || "",
          fixBtnAction: document.getElementById("last-error-fix")?.dataset?.action || "",
        }))()`,
      })
    )?.data?.value ?? {};

    if (
      !v40State.preventFocusChecked ||
      !v40State.reuseTabChecked ||
      v40State.fixBtnHidden ||
      v40State.fixBtnText !== "Quét lại DOM" ||
      v40State.fixBtnAction !== "snapshot"
    ) {
      throw new Error(`Unexpected Control Center V4.0 initial state: ${JSON.stringify(v40State)}`);
    }

    // Test clicking #last-error-fix CTA ("Quét lại DOM")
    await tool("click", { tabId: workTabId, browser, selector: "#last-error-fix" });
    await new Promise((r) => setTimeout(r, 200));
    const statusMsgAfterFix = (
      await tool("evaluate", {
        tabId: workTabId,
        browser,
        expression: `document.getElementById("status-msg")?.textContent?.trim() || ""`,
      })
    )?.data?.value;

    // Test Trace Export Workflow (#trace-export-wf) and Playwright (#trace-export-pw)
    await tool("click", { tabId: workTabId, browser, selector: "#tab-trace" });
    await tool("click", { tabId: workTabId, browser, selector: "#trace-export-wf" });
    await new Promise((r) => setTimeout(r, 150));
    const wfUiOut = (
      await tool("evaluate", {
        tabId: workTabId,
        browser,
        expression: `document.getElementById("trace-dryrun-out")?.textContent?.trim() || ""`,
      })
    )?.data?.value ?? "";

    await tool("click", { tabId: workTabId, browser, selector: "#trace-export-pw" });
    await new Promise((r) => setTimeout(r, 150));
    const pwUiOut = (
      await tool("evaluate", {
        tabId: workTabId,
        browser,
        expression: `document.getElementById("trace-dryrun-out")?.textContent?.trim() || ""`,
      })
    )?.data?.value ?? "";

    if (!wfUiOut.includes('"popup-scenario"') || !pwUiOut.includes("@playwright/test")) {
      throw new Error(`Trace export UI failed: wf=${wfUiOut.slice(0, 120)} pw=${pwUiOut.slice(0, 120)}`);
    }

    return {
      reusedSingleTab: dashOpen.reused,
      preventFocusChecked: v40State.preventFocusChecked,
      reuseTabChecked: v40State.reuseTabChecked,
      quickFixLabel: v40State.fixBtnText,
      statusMsgAfterFix,
      traceWorkflowExported: wfUiOut.includes('"popup-scenario"'),
      tracePlaywrightExported: pwUiOut.includes("@playwright/test"),
    };
  });
} finally {
  await tool("release", { browser }).catch(() => {});
  if (workTabId && !initialTabIds.has(Number(workTabId))) {
    await tool("tabs_close", { tabId: workTabId, browser }).catch(() => {});
  }
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
