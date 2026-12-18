// test/live/phase-h.mjs — Live Chrome E2E Verification for Phase H (v2.22.0, T99-T104)
//
// Chay: node test/live/phase-h.mjs
// Yeu cau: Chrome dang chay extension v2.22.0 + bridge ws://127.0.0.1:18760.

import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus, parseExtensionVersion } from "./version.mjs";
import { explainErrorCode } from "../../lib/errors.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const RICH_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Cloud Matrix Enterprise — Docs &amp; Pricing</title>
  <meta name="description" content="Enterprise browser automation and QA telemetry platform." />
  <meta property="og:title" content="Cloud Matrix" />
  <meta property="og:description" content="Structured extraction and QA diagnostics." />
  <link rel="canonical" href="https://matrix.example.com/pricing" />
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"SoftwareApplication","name":"Cloud Matrix","applicationCategory":"DeveloperApplication"}
  </script>
</head>
<body>
  <header>
    <h1>Cloud Matrix Enterprise</h1>
    <p>Next-generation agentic browser automation with deterministic verification.</p>
    <nav>
      <a id="nav-docs" href="/docs/getting-started">Documentation</a>
      <a id="nav-ext" href="https://example.com/security" target="_blank" rel="noopener">Security Whitepaper</a>
    </nav>
  </header>

  <main>
    <section>
      <h2>Service Tiers</h2>
      <table id="pricing-table">
        <caption>Annual Subscription Matrix</caption>
        <thead>
          <tr><th>Plan</th><th>Monthly</th><th>SLA</th></tr>
        </thead>
        <tbody>
          <tr><td>Starter</td><td>$0</td><td>99.5%</td></tr>
          <tr><td>Enterprise</td><td>$99</td><td>99.99%</td></tr>
        </tbody>
      </table>
    </section>

    <section>
      <h2>Request Trial Access</h2>
      <form id="signup-form" name="trialSignup" action="/api/trial" method="post">
        <label for="work-email">Work Email</label>
        <input id="work-email" name="email" type="email" required placeholder="qa@company.com" value="lead.qa@company.com" />

        <label for="team-size">Team Size</label>
        <select id="team-size" name="teamSize" required>
          <option value="1-10">1-10 engineers</option>
          <option value="11-50" selected>11-50 engineers</option>
        </select>

        <button id="submit-order" type="submit">Start Free Trial</button>
      </form>
    </section>
  </main>
</body>
</html>`;

const QA_DIAG_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase H — QA Flight Recorder &amp; Diagnostics Target</title>
</head>
<body>
  <h1>Checkout Payment Portal</h1>
  <img id="broken-hero" src="/__broken_image_404.png" alt="Broken Brand Logo" />
  <form id="checkout-form" action="/pay" method="post">
    <label for="cc-input">Card Number</label>
    <input id="cc-input" name="cc" type="text" aria-invalid="true" value="4000-invalid" />
    <button id="pay-submit" type="submit" disabled>Complete Purchase</button>
  </form>
  <script>
    console.error("Uncaught TypeError: Cannot read properties of null (reading 'checkoutTotal')");
    console.warn("Deprecated gateway SDK v1.2 loaded");
    fetch("/api/v1/non-existent-404-endpoint").catch(() => {});
  </script>
</body>
</html>`;

let latestDashboardState = {
  lastError: null,
  errorHistory: [],
  diagResult: null,
};

const DASHBOARD_SHIM_JS = `(() => {
  window.__setPhaseHMockState = (patch) => {
    window.__phaseHState = Object.assign(window.__phaseHState || {}, patch);
  };
  window.__phaseHState = ${JSON.stringify(latestDashboardState)};

  const storageState = { opencodeUiTheme: "dark" };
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
        const st = window.__phaseHState || {};
        if (type === "oc:get-status") {
          const r = await fetch("/__phase_h_state").then((x) => x.json()).catch(() => st);
          window.__phaseHState = r;
          return {
            ok: true,
            status: {
              connected: r.connected !== false,
              status: r.connected === false ? "disconnected" : "connected",
              version: "2.22.0",
              protocol: 2,
              url: "ws://127.0.0.1:18760",
              tabs: 4,
              attached: [101],
              dialogs: [],
              snapshots: { entries: 2, generation: 5, hints: 6 },
              clients: 1,
              identity: { instanceId: "oc10f7a8bbd2b8", label: "Chrome" },
              config: {
                bridgeUrl: "ws://127.0.0.1:18760",
                token: "",
                autoDismissDialogs: false,
                allowRawCdp: true,
                autoAllowDownloads: true,
                traceEnabled: true,
              },
              policy: { allowedOrigins: [], denied: [], requireConfirm: [] },
              trace: { enabled: true, count: 1, dropped: 0, clientCount: 1, oldest: null, newest: null },
              visualStorage: { bytes: 0, maxTotalBytes: 8388608 },
              lastError: r.lastError ?? null,
              errorHistory: r.errorHistory ?? [],
            },
          };
        }
        if (type === "oc:clear-error") {
          await fetch("/__phase_h_clear_error", { method: "POST" }).catch(() => {});
          window.__phaseHState.lastError = null;
          return {
            ok: true,
            status: {
              lastError: null,
              errorHistory: window.__phaseHState.errorHistory ?? [],
            },
          };
        }
        if (type === "oc:inspect-active") {
          const kind = msg?.kind ?? "diagnostics";
          if (kind === "diagnostics" || kind === "diag") {
            const r = await fetch("/__phase_h_state").then((x) => x.json()).catch(() => st);
            return {
              ok: true,
              tabId: 101,
              url: location.origin + "/qa-diag-page",
              kind: "diagnostics",
              result: r.diagResult || {
                score: 65,
                status: "degraded",
                summary: { consoleErrors: 1, failedRequests: 1, brokenImages: 1 },
                findings: [],
              },
            };
          }
        }
        if (type === "oc:trace-dump") {
          return { ok: true, status: { enabled: true, count: 0, dropped: 0, clientCount: 1 }, trace: { entries: [] } };
        }
        if (type === "oc:baselines") {
          return { ok: true, baselines: [], storage: { bytes: 0, maxTotalBytes: 8388608 } };
        }
        if (type === "oc:leases") {
          return { ok: true, leases: [] };
        }
        if (type === "oc:capabilities") {
          return { ok: false };
        }
        return { ok: true };
      },
    },
  };
})();`;

const server = createServer((req, res) => {
  const urlObj = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = urlObj.pathname;

  if (pathname === "/rich-page") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(RICH_PAGE_HTML);
    return;
  }
  if (pathname === "/qa-diag-page") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(QA_DIAG_PAGE_HTML);
    return;
  }
  if (pathname === "/api/v1/non-existent-404-endpoint") {
    res.writeHead(502, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(JSON.stringify({ error: "Bad Gateway from upstream checkout service" }));
    return;
  }
  if (pathname === "/__broken_image_404.png") {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end("Not Found");
    return;
  }
  if (pathname === "/__phase_h_state") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(JSON.stringify(latestDashboardState));
    return;
  }
  if (pathname === "/__phase_h_clear_error") {
    latestDashboardState.lastError = null;
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (pathname === "/__chrome_shim.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", connection: "close" });
    res.end(DASHBOARD_SHIM_JS);
    return;
  }

  const safeRel = (pathname === "/" ? "/popup.html" : pathname).replace(/^\/+/, "");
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
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close" });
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
const PORT = server.address().port;
const BASE_URL = `http://127.0.0.1:${PORT}`;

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
        err.why = m.error.data?.why ?? null;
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "phase-h-live" } }));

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

const tool = async (name, args = {}, ms = 45000) => {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await call("tool.call", { name, arguments: args, clientId: "phase-h-live" }, ms);
    } catch (e) {
      lastErr = e;
      if (!/timeout|chua ket noi|mat ket noi|khong phan hoi/i.test(String(e?.message || ""))) {
        throw e;
      }
      await new Promise((r) => setTimeout(r, 2000));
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
    console.log(`PASS ${name} (${Date.now() - t}ms) ${JSON.stringify(detail)}`);
  } catch (e) {
    rows.push({ name, ok: false, ms: Date.now() - t, error: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
  }
};

async function discoverBrowser() {
  const candidates = [];
  const browsers = await call("browsers").catch(() => []);
  for (const b of browsers) {
    if (process.env.OPENCODE_CHROME_BROWSER && b.id !== process.env.OPENCODE_CHROME_BROWSER) continue;
    const s = await tool("status", { browser: b.id }, 20000).catch(() => null);
    if (s && isSupportedExtensionStatus(String(s.text))) {
      const tabs = Number(/Tabs:\s*(\d+)/.exec(String(s.text))?.[1] ?? 0);
      candidates.push({ id: b.id, text: String(s.text), tabs });
    }
  }
  candidates.sort((a, b) => compareExtensionStatus(a.text, b.text) || b.tabs - a.tabs);
  return candidates[0] ?? null;
}

let found = null;
const deadline = Date.now() + 45000;
while (!found && Date.now() < deadline) {
  found = await discoverBrowser();
  if (!found) await new Promise((r) => setTimeout(r, 1500));
}
if (!found) {
  console.error("Khong thay browser chay extension. Mo Chrome truoc.");
  server.close();
  process.exit(1);
}

let browser = found.id;
let tabId = null;
let dashTabId = null;

try {
  // 1. Ensure Live Chrome Extension is reloaded to v2.22.0
  await step("extension_v222_reload_and_ready", async () => {
    let ver = parseExtensionVersion(found.text);
    if (!ver || ver.minor < 22) {
      await tool("reload_self", { browser }, 5000).catch(() => null);
      await new Promise((r) => setTimeout(r, 8000));
      let reloaded = null;
      const reloadDeadline = Date.now() + 30000;
      while (Date.now() < reloadDeadline) {
        const cand = await discoverBrowser();
        if (cand) {
          const v = parseExtensionVersion(cand.text);
          if (v && v.minor >= 22) {
            reloaded = cand;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      if (reloaded) {
        found = reloaded;
        browser = reloaded.id;
        ver = parseExtensionVersion(reloaded.text);
      }
    }
    const statusLine = String(found.text).split("\n")[0];
    console.log("browser", browser, "|", statusLine);
    if (!ver || ver.minor < 22) {
      throw new Error(`Expected extension v2.22.0+, got: ${statusLine}`);
    }
    return { browser, version: `${ver.major}.${ver.minor}.${ver.patch}`, statusLine };
  });

  // 2. Trigger Real RPC Error & Verify Red Root-Cause Error Box + E_BRIDGE_DOWN in Control Center V3.9 (T99 & T102)
  await step("red_error_box_deep_root_cause_rpc_and_bridge_down", async () => {
    const opened = await tool("tabs_open", {
      url: `${BASE_URL}/rich-page`,
      active: false,
      browser,
      waitUntil: "load",
      timeoutMs: 20000,
    });
    tabId = opened.data.tabId;
    await tool("emulate", { tabId, browser, action: "viewport", width: 1280, height: 800 }).catch(() => {});

    // Trigger an intentional E_REF_NOT_FOUND error on the live page
    let capturedErr = null;
    try {
      await tool("click", { tabId, browser, selector: "#submit-ordr-typo-phase-h" });
    } catch (err) {
      capturedErr = err;
    }
    const errMsg = String(capturedErr?.message || "");
    const errCode = capturedErr?.code || /^(E_[A-Z0-9_]+):/.exec(errMsg)?.[1] || null;
    if (!capturedErr || errCode !== "E_REF_NOT_FOUND") {
      throw new Error(`Expected E_REF_NOT_FOUND error, got: ${errMsg}`);
    }
    const exp = explainErrorCode(errCode, errMsg);
    const traceDump = (await tool("trace", { browser, action: "dump", limit: 5 }))?.data ?? {};
    const lastTraceErr = (traceDump.entries || []).find((e) => e.code === "E_REF_NOT_FOUND") || null;

    const rpcErrorEntry = {
      at: new Date().toISOString(),
      source: "rpc",
      tool: "click",
      code: errCode,
      message: errMsg.replace(/^E_[A-Z0-9_]+:\s*/, ""),
      why: capturedErr.why || exp.why,
      hint: capturedErr.hint || lastTraceErr?.hint || exp.hint,
      details: capturedErr.details || {
        tool: "click",
        tabId,
        selector: "#submit-ordr-typo-phase-h",
        suggestions: ["#submit-order", "#signup-form", "#pricing-table"],
      },
    };
    latestDashboardState = {
      connected: true,
      lastError: rpcErrorEntry,
      errorHistory: [rpcErrorEntry],
      diagResult: null,
    };

    const dashOpened = await tool("tabs_open", {
      url: `${BASE_URL}/popup.html?view=dashboard`,
      active: false,
      browser,
      waitUntil: "load",
      timeoutMs: 20000,
    });
    dashTabId = dashOpened.data.tabId;
    await tool("emulate", { tabId: dashTabId, browser, action: "viewport", width: 1280, height: 800 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));

    const rpcUiState = (
      await tool("evaluate", {
        tabId: dashTabId,
        browser,
        expression: `(() => {
          const box = document.getElementById("last-error");
          const cs = box ? getComputedStyle(box) : null;
          return {
            hidden: box ? box.hidden : true,
            className: box ? box.className : "",
            borderColor: cs ? cs.borderColor : "",
            bgColor: cs ? cs.backgroundColor : "",
            codeText: document.getElementById("last-error-code")?.textContent?.trim() || "",
            msgText: document.getElementById("last-error-message")?.textContent?.trim() || "",
            whyHidden: document.getElementById("last-error-why")?.hidden ?? true,
            whyText: document.getElementById("last-error-why")?.textContent?.trim() || "",
            hintHidden: document.getElementById("last-error-hint")?.hidden ?? true,
            hintText: document.getElementById("last-error-hint")?.textContent?.trim() || "",
            detailsHidden: document.getElementById("last-error-details-wrap")?.hidden ?? true,
            detailsText: document.getElementById("last-error-details")?.textContent?.trim() || "",
            hasCopyBtn: Boolean(document.getElementById("copy-error")),
          };
        })()`,
      })
    )?.data?.value;

    if (
      !rpcUiState ||
      rpcUiState.hidden ||
      rpcUiState.codeText !== "E_REF_NOT_FOUND · rpc" ||
      rpcUiState.whyHidden ||
      !rpcUiState.whyText.startsWith("Nguyên nhân:") ||
      rpcUiState.hintHidden ||
      rpcUiState.detailsHidden ||
      !rpcUiState.hasCopyBtn
    ) {
      throw new Error(`Unexpected RPC error banner UI state: ${JSON.stringify(rpcUiState)}`);
    }

    // Now verify E_BRIDGE_DOWN root-cause rendering in the red error box
    const bridgeDownEntry = {
      at: new Date().toISOString(),
      source: "socket",
      code: "E_BRIDGE_DOWN",
      message: "Mat ket noi bridge (ws://127.0.0.1:18760).",
      why: "Tiến trình MCP Bridge Server chưa chạy hoặc chưa mở cổng tại ws://127.0.0.1:18760 (net::ERR_CONNECTION_REFUSED). Tiện ích Chrome đóng vai trò WebSocket client nên cần MCP server lắng nghe trước.",
      hint: "1. Mở IDE (OpenCode / Cursor / Claude) đã cấu hình MCP hoặc chạy 'node mcp/src/index.js' để mở cổng 18760. 2. Bấm nút 'Kết nối lại' bên dưới sau khi server đã chạy.",
      details: {
        bridgeUrl: "ws://127.0.0.1:18760",
        everConnected: false,
        attempt: 2,
        delayMs: 1500,
      },
    };
    latestDashboardState = {
      connected: false,
      lastError: bridgeDownEntry,
      errorHistory: [bridgeDownEntry, rpcErrorEntry],
      diagResult: null,
    };

    // Wait for dashboard refresh cycle or trigger refresh via reconnect/status poll
    await new Promise((r) => setTimeout(r, 1700));
    const bridgeUiState = (
      await tool("evaluate", {
        tabId: dashTabId,
        browser,
        expression: `(() => ({
          codeText: document.getElementById("last-error-code")?.textContent?.trim() || "",
          whyText: document.getElementById("last-error-why")?.textContent?.trim() || "",
          hintText: document.getElementById("last-error-hint")?.textContent?.trim() || "",
          detailsText: document.getElementById("last-error-details")?.textContent?.trim() || "",
        }))()`,
      })
    )?.data?.value;

    if (
      !bridgeUiState ||
      bridgeUiState.codeText !== "E_BRIDGE_DOWN · socket" ||
      !bridgeUiState.whyText.includes("ERR_CONNECTION_REFUSED") ||
      !bridgeUiState.hintText.includes("node mcp/src/index.js") ||
      !bridgeUiState.detailsText.includes("Lịch sử lỗi gần đây trong phiên: 2 mục")
    ) {
      throw new Error(`Unexpected E_BRIDGE_DOWN UI state: ${JSON.stringify(bridgeUiState)}`);
    }

    return {
      rpcCode: rpcUiState.codeText,
      redBorder: rpcUiState.borderColor,
      rpcWhy: rpcUiState.whyText,
      hasFuzzySuggestions: rpcUiState.msgText.includes("#submit-order"),
      bridgeDownCode: bridgeUiState.codeText,
      historyTracked: true,
    };
  });

  // 3. Structured Multi-Mode Page Extraction on Rich Local Fixture (T100)
  await step("structured_extraction_six_modes_local", async () => {
    const txtRes = await tool("read_text", { tabId, browser, mode: "text" });
    const mdRes = await tool("read_text", { tabId, browser, mode: "markdown" });
    const tbRes = await tool("read_text", { tabId, browser, mode: "tables" });
    const lkRes = await tool("read_text", { tabId, browser, mode: "links" });
    const fmRes = await tool("read_text", { tabId, browser, mode: "forms" });
    const stRes = await tool("read_text", { tabId, browser, mode: "structured" });

    const md = mdRes?.data?.text ?? "";
    if (!md.includes("# Cloud Matrix Enterprise") || !md.includes("| Plan | Monthly | SLA |")) {
      throw new Error(`markdown extraction missing heading or table: ${md.slice(0, 300)}`);
    }

    const tables = tbRes?.data?.tables ?? [];
    if (tables.length !== 1 || tables[0].rowCount !== 2 || tables[0].headers[0] !== "Plan") {
      throw new Error(`tables extraction failed: ${JSON.stringify(tbRes?.data)}`);
    }

    const links = lkRes?.data?.links ?? [];
    if (links.length < 2 || !links.some((l) => l.external === true) || !links.some((l) => l.external === false)) {
      throw new Error(`links extraction failed: ${JSON.stringify(lkRes?.data)}`);
    }

    const forms = fmRes?.data?.forms ?? [];
    if (forms.length !== 1 || forms[0].id !== "signup-form" || forms[0].fields.length < 2) {
      throw new Error(`forms extraction failed: ${JSON.stringify(fmRes?.data)}`);
    }

    const st = stRes?.data ?? {};
    if (st.meta?.jsonLdCount !== 1 || st.meta?.ogTitle !== "Cloud Matrix" || st.headings?.length < 3) {
      throw new Error(`structured extraction failed: ${JSON.stringify(st)}`);
    }

    return {
      textLen: txtRes?.text?.length ?? 0,
      markdownLen: md.length,
      tablesCount: tables.length,
      linksCount: links.length,
      formsCount: forms.length,
      jsonLdCount: st.meta.jsonLdCount,
      headingsCount: st.headings.length,
    };
  });

  // 4. Structured Page Extraction on Live Public Websites (example.com & 2captcha.com)
  await step("structured_extraction_live_public_sites", async () => {
    await tool("navigate", {
      tabId,
      browser,
      url: "https://example.com/",
      waitUntil: "load",
      timeoutMs: 25000,
    });
    const exStruct = (await tool("read_text", { tabId, browser, mode: "structured" }))?.data ?? {};
    const exMd = (await tool("read_text", { tabId, browser, mode: "markdown" }))?.data?.text ?? "";
    if (exStruct.title !== "Example Domain" || !exMd.includes("documentation examples") || !(exStruct.links?.length >= 1)) {
      throw new Error(`example.com structured extraction failed: ${JSON.stringify(exStruct)}`);
    }

    await tool("navigate", {
      tabId,
      browser,
      url: "https://2captcha.com/demo/cloudflare-turnstile",
      waitUntil: "domcontentloaded",
      timeoutMs: 30000,
    });
    await new Promise((r) => setTimeout(r, 1500));
    const capForms = (await tool("read_text", { tabId, browser, mode: "forms" }))?.data ?? {};
    const capLinks = (await tool("read_text", { tabId, browser, mode: "links", maxItems: 15 }))?.data ?? {};

    return {
      exampleTitle: exStruct.title,
      exampleHeadings: exStruct.headings?.length ?? 0,
      exampleLinks: exStruct.links?.length ?? 0,
      turnstileDemoForms: capForms.count ?? 0,
      turnstileDemoLinks: capLinks.count ?? 0,
    };
  });

  // 5. Unified QA Flight Recorder & Page Diagnostics (T101 — audit { mode: "diagnostics" })
  await step("unified_qa_flight_recorder_diagnostics", async () => {
    await tool("navigate", {
      tabId,
      browser,
      url: `${BASE_URL}/qa-diag-page`,
      waitUntil: "load",
      timeoutMs: 20000,
    });
    await new Promise((r) => setTimeout(r, 500));

    const diagRes = await tool("audit", { tabId, browser, mode: "diagnostics" });
    const d = diagRes?.data ?? {};
    const s = d.summary ?? {};
    if (
      d.mode !== "diagnostics" ||
      !(d.healthScore < 100) ||
      !(s.consoleErrors >= 1) ||
      !(s.failedRequests >= 1) ||
      !(s.brokenImages >= 1) ||
      !(s.ariaInvalidCount >= 1) ||
      !Array.isArray(d.findings) ||
      d.findings.length < 3
    ) {
      throw new Error(`Unexpected diagnostics output: ${JSON.stringify(d)}`);
    }

    latestDashboardState.connected = true;
    latestDashboardState.diagResult = d;

    return {
      healthScore: d.healthScore,
      status: d.status,
      summary: d.summary,
      findingsCodes: d.findings.map((f) => f.code),
    };
  });

  // 6. Control Center V3.9 #inspect-diag ("Chẩn đoán QA") Live UI Check (T102)
  await step("control_center_inspect_diag_live", async () => {
    await tool("click", { tabId: dashTabId, browser, selector: "#tab-tools" });
    await tool("click", { tabId: dashTabId, browser, selector: "#inspect-diag" });
    await new Promise((r) => setTimeout(r, 300));

    const diagUi = (
      await tool("evaluate", {
        tabId: dashTabId,
        browser,
        expression: `(() => ({
          out: document.getElementById("inspect-out")?.textContent?.trim() || "",
          msg: document.getElementById("inspect-msg")?.textContent?.trim() || "",
        }))()`,
      })
    )?.data?.value;

    if (
      !diagUi ||
      !diagUi.out.includes("Điểm sức khỏe QA:") ||
      !diagUi.out.includes("CONSOLE_ERROR") ||
      !diagUi.out.includes("HTTP_4XX_5XX") ||
      !diagUi.out.includes("BROKEN_IMAGE")
    ) {
      throw new Error(`Unexpected #inspect-diag UI output: ${JSON.stringify(diagUi)}`);
    }

    return {
      inspectMsg: diagUi.msg,
      inspectOutPreview: diagUi.out.split("\n").slice(0, 4).join(" | "),
    };
  });
} finally {
  await tool("release", { browser }).catch(() => {});
  if (dashTabId) await tool("tabs_close", { tabId: dashTabId, browser }).catch(() => {});
  if (tabId) await tool("tabs_close", { tabId, browser }).catch(() => {});
  ws.terminate();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
