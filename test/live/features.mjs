// test/live/features.mjs â€” live test cho v2.3 (pdf/emulate/audit/highlight/har/trace/visual)
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { createServer } from "node:http";
import { resolveMcpRuntime } from "../../scripts/mcp-dir.mjs";
import { isSupportedExtensionStatus, compareExtensionStatus } from "./version.mjs";

const APP_PORT = 5191;
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;
const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Live v2.3</title>
<style>
  body { margin: 0; font: 16px sans-serif; background: #fff; }
  #hero { margin: 40px; width: 280px; height: 120px; background: rgb(40, 120, 220); color: #fff; padding: 16px; }
</style></head>
<body><main><h1>Live v2.3</h1><div id="hero">visual baseline <span id="clock">0</span></div>
<img id="no-alt" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">
<button aria-label="OK">OK</button>
<button id="net">Fetch live</button><button id="log">Log error</button>
<script>
document.getElementById('net').addEventListener('click', () => fetch('/api/live').then(r => r.json()));
document.getElementById('log').addEventListener('click', () => console.error('live-console-error'));
</script></main></body></html>`;
const server = createServer((req, res) => {
  if (req.url.startsWith("/api/live")) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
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
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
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
ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "opencode-chrome-mcp" } }));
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
const tool = (name, args = {}, ms = 60000) => call("tool.call", { name, arguments: args, clientId: "features-live" }, ms);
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
  console.error("Khong thay browser chay extension v2.13+ (protocol hien tai). Reload extension truoc.");
  process.exit(1);
}
console.log("browser", browser);

let tabId = null;
try {
  await step("open page", async () => {
    const r = await tool("tabs_open", { url: APP_URL, active: false, browser, waitUntil: "load", timeoutMs: 20000 });
    tabId = r.data.tabId;
    return { tabId };
  });

  await step("click confirmRetry option", async () => {
    const r = await tool("click", { tabId, browser, selector: "#hero", confirmRetry: true });
    if (r.data.retryAttempts !== 1) throw new Error(`retryAttempts=${r.data.retryAttempts}`);
    return { via: r.data.via, retryAttempts: r.data.retryAttempts, retried: r.data.retried };
  });

  await step("click waitActionable", async () => {
    const r = await tool("click", {
      tabId,
      browser,
      selector: "#hero",
      waitActionable: true,
      actionabilityPolicy: "fast",
      actionableStableMs: 40,
      actionableTimeoutMs: 1000,
    });
    if (!r.data.actionable?.stable) throw new Error(`actionable=${JSON.stringify(r.data.actionable)}`);
    return { waitedMs: r.data.actionable.waitedMs, stable: r.data.actionable.stable };
  });

  await step("click settle", async () => {
    const r = await tool("click", {
      tabId,
      browser,
      selector: "#hero",
      settle: true,
      settleTimeoutMs: 2000,
      settleQuietMs: 120,
      settlePollMs: 40,
    });
    if (!r.data.settled?.stable) throw new Error(`settled=${JSON.stringify(r.data.settled)}`);
    return { waitedMs: r.data.settled.waitedMs, stable: r.data.settled.stable };
  });

  await step("assert UI", async () => {
    await tool("assert", { tabId, browser, selector: "#hero", assertState: "visible" });
    await tool("assert", { tabId, browser, selector: "#hero", assertState: "text", text: "visual baseline" });
    const count = await tool("assert", {
      tabId,
      browser,
      selector: "#hero",
      assertState: "count",
      expectedCount: 1,
    });
    if (count.data.actual !== 1) throw new Error(`count=${count.data.actual}`);
    return { visible: true, text: "visual baseline", count: count.data.actual };
  });

  await step("assert failure", async () => {
    try {
      await tool("assert", {
        tabId,
        browser,
        selector: "#hero",
        assertState: "text",
        text: "not-on-page",
        timeoutMs: 150,
        pollMs: 30,
      });
      throw new Error("expected assertion failure");
    } catch (e) {
      if (e.code !== "E_ASSERTION_FAILED" && !/E_ASSERTION_FAILED/.test(e.message)) throw e;
      return { code: "E_ASSERTION_FAILED" };
    }
  });

  await step("capability manifest", async () => {
    const r = await tool("capabilities", { browser });
    const lease = r.data.tools.find((t) => t.name === "tabs_lease");
    if (r.data.toolCount < 43 || !lease || lease.risk !== "write") {
      throw new Error(`capabilities=${JSON.stringify({ count: r.data.toolCount, lease })}`);
    }
    return { count: r.data.toolCount, risk: lease.risk, protocol: r.data.protocol };
  });

  await step("assert network/console/url", async () => {
    await tool("click", { tabId, browser, selector: "#net" });
    const net = await tool("assert", {
      tabId,
      browser,
      kind: "network",
      urlPattern: "**/api/live",
      status: 200,
      timeoutMs: 3000,
    });
    await tool("click", { tabId, browser, selector: "#log" });
    const con = await tool("assert", {
      tabId,
      browser,
      kind: "console",
      level: "error",
      text: "live-console-error",
      timeoutMs: 2000,
    });
    const url = await tool("assert", {
      tabId,
      browser,
      kind: "url",
      urlRegex: "127\\.0\\.0\\.1:5191",
    });
    return {
      network: net.data.actual.status,
      console: con.data.actual.level,
      url: url.data.actual,
    };
  });

  await step("self-heal stale ref", async () => {
    const r = await tool("click", {
      tabId,
      browser,
      ref: "e999999",
      confirmRetry: true,
      healRole: "button",
      healName: "OK",
    });
    if (!r.data.healed || r.data.healed.matches !== 1) throw new Error(`healed=${JSON.stringify(r.data.healed)}`);
    return { role: r.data.healed.role, name: r.data.healed.name, matches: r.data.healed.matches };
  });

  await step("self-heal from cached ref hint", async () => {
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 120, frames: false });
    const ref = /button "OK" \[ref=(e\d+)\]/.exec(snap.text)?.[1];
    if (!ref) throw new Error("khong tim thay button OK trong snapshot");
    await tool("navigate_reload", { tabId, browser, ignoreCache: true, waitUntil: "load", timeoutMs: 20000 });
    const r = await tool("click", { tabId, browser, ref, confirmRetry: true, selfHeal: true });
    if (r.data.healed?.source !== "cache") throw new Error(`healed=${JSON.stringify(r.data.healed)}`);
    return { ref, name: r.data.healed.name, source: r.data.healed.source };
  });

  await step("retry exhaustion metadata", async () => {
    try {
      await tool("click", { tabId, browser, selector: "#does-not-exist", confirmRetry: true });
      throw new Error("expected click to fail");
    } catch (e) {
      if (!/attempts=3/.test(e.message) || !/exhausted/.test(e.message)) {
        throw new Error(`thieu retry metadata: ${e.message}`);
      }
      return { message: e.message.slice(0, 140) };
    }
  });

  await step("pdf", async () => {
    const r = await tool("pdf", { tabId, browser, paperWidth: 8.27, paperHeight: 11.69 });
    const head = Buffer.from(r.data.base64, "base64").subarray(0, 5).toString();
    if (!head.startsWith("%PDF")) throw new Error(`khong phai PDF: ${head}`);
    return { bytes: r.data.bytes, head };
  });

  await step("emulate viewport + reset", async () => {
    await tool("emulate", { tabId, browser, action: "viewport", width: 390, height: 844, mobile: true });
    const v = await tool("evaluate", { tabId, browser, expression: "innerWidth + 'x' + innerHeight" });
    if (v.data.value !== "390x844") throw new Error(`viewport=${v.data.value}`);
    await tool("emulate", { tabId, browser, action: "viewport_reset" });
    return { viewport: v.data.value };
  });

  await step("emulate network offline + reset", async () => {
    await tool("emulate", { tabId, browser, action: "network", offline: true });
    const r = await tool("evaluate", {
      tabId,
      browser,
      expression: "fetch(location.href).then(()=> 'online').catch(()=> 'offline')",
      awaitPromise: true,
    });
    await tool("emulate", { tabId, browser, action: "network_reset" });
    if (r.data.value !== "offline") throw new Error(`fetch=${r.data.value}`);
    return { fetch: r.data.value };
  });

  await step("audit", async () => {
    const r = await tool("audit", { tabId, browser, maxIssues: 10 });
    if (typeof r.data.score !== "number") throw new Error("thieu score");
    return { score: r.data.score, errors: r.data.counts.errors, warnings: r.data.counts.warnings };
  });

  await step("highlight + clear", async () => {
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 80, frames: false });
    const ref = /\[ref=(e\d+)\]/.exec(snap.text)?.[1];
    if (!ref) throw new Error("khong co ref");
    await tool("highlight", { tabId, browser, ref, color: "red" });
    await tool("highlight", { tabId, browser, clear: true });
    return { ref };
  });

  await step("network har", async () => {
    const r = await tool("network", { tabId, browser, action: "har", maxEntries: 20 });
    if (r.data.har.log.version !== "1.2") throw new Error("HAR version sai");
    return { entries: r.data.count };
  });

  await step("trace dump + plan", async () => {
    await tool("trace", { browser, action: "clear" });
    const snap = await tool("snapshot", { tabId, browser, maxNodes: 30, frames: false });
    const generation = snap.data.generation;
    await tool("evaluate", {
      tabId,
      browser,
      expression: "1+1",
      token: "live-secret",
      cookie: "sid=live",
      text: "live-text-secret",
    });
    const dump = await tool("trace", { browser, action: "dump", traceLimit: 50 });
    const entries = dump.data.trace.entries;
    const generated = entries.find((e) => e.tool === "snapshot");
    if (!generated || generated.generation !== generation) {
      throw new Error(`snapshot generation sai: ${JSON.stringify(generated)}`);
    }
    const raw = JSON.stringify(dump.data.trace);
    if (raw.includes("live-secret") || raw.includes("sid=live") || raw.includes("live-text-secret")) {
      throw new Error("trace lo secret");
    }
    const plan = await tool("trace", { browser, action: "plan", traceLimit: 50 });
    if (!/PLAN ONLY/.test(plan.data.trace.warning)) throw new Error("plan warning sai");
    return { entries: entries.length, generation, destructive: plan.data.trace.destructive };
  });

  await step("trace OTel export", async () => {
    const r = await tool("trace", { browser, action: "otel", traceLimit: 50 });
    const spans = r.data.otel.resourceSpans[0].scopeSpans[0].spans;
    if (!spans.length) throw new Error("khong co span");
    const raw = JSON.stringify(r.data.otel);
    if (raw.includes("live-secret") || raw.includes("live-text-secret")) throw new Error("otel lo secret");
    return { spans: spans.length, traceId: spans[0].traceId.length, name: spans[0].name };
  });

  await step("trace replay dry-run + confirm", async () => {
    await tool("trace", { browser, action: "clear" });
    await tool("click", { tabId, browser, selector: "#hero", waitActionable: true, actionabilityPolicy: "fast" });
    await tool("assert", { tabId, browser, selector: "#hero", assertState: "visible" });
    const dry = await tool("trace", { browser, action: "replay", dryRun: true, traceLimit: 20 });
    if (!dry.data.dryRun || dry.data.executable < 2) {
      throw new Error(`dry-run=${JSON.stringify({ dryRun: dry.data.dryRun, executable: dry.data.executable })}`);
    }
    const run = await tool("trace", {
      browser,
      action: "replay",
      dryRun: false,
      confirm: true,
      confirmDestructive: true,
      traceLimit: 20,
    });
    if (run.data.failed !== 0 || run.data.passed < 2) {
      throw new Error(`replay=${JSON.stringify({ passed: run.data.passed, failed: run.data.failed, rows: run.data.rows })}`);
    }
    return { dry: dry.data.executable, passed: run.data.passed, destructive: run.data.destructive };
  });

  await step("visual capture + compare", async () => {
    const args = { tabId, browser, name: "hero-live", selector: "#hero", settleDelayMs: 40 };
    const cap = await tool("visual_diff", { ...args, action: "capture" });
    if (!cap.data.width || !cap.data.settled) throw new Error(`baseline chua on dinh: ${JSON.stringify(cap.data)}`);
    await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelector('#hero').style.background = 'rgb(1, 2, 3)'",
    });
    const cmp = await tool("visual_diff", {
      ...args,
      action: "compare",
      threshold: 0.05,
      includeDiff: true,
    });
    await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelector('#hero').style.background = ''",
    });
    await tool("visual_diff", { ...args, action: "clear" });
    if (!(cmp.data.changed > 0)) throw new Error(`khong thay khac biet: ${JSON.stringify(cmp.data)}`);
    if (!cmp.data.diffBase64) throw new Error("thieu diffBase64");
    return { changed: cmp.data.changed, ratio: cmp.data.ratio, bbox: cmp.data.bbox, settled: cmp.data.settled };
  });

  await step("visual mask dynamic clock", async () => {
    const args = {
      tabId,
      browser,
      name: "hero-mask",
      selector: "#hero",
      settleDelayMs: 40,
      maskSelectors: ["#clock"],
    };
    const cap = await tool("visual_diff", { ...args, action: "capture" });
    if (cap.data.mask?.count !== 1) throw new Error(`mask=${JSON.stringify(cap.data.mask)}`);
    await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelector('#clock').textContent = 'changed'",
    });
    const cmp = await tool("visual_diff", { ...args, action: "compare", threshold: 0.05 });
    await tool("evaluate", {
      tabId,
      browser,
      expression: "document.querySelector('#clock').textContent = '0'",
    });
    await tool("visual_diff", { ...args, action: "clear" });
    if (cmp.data.changed !== 0) throw new Error(`masked diff=${cmp.data.changed}`);
    return { mask: cap.data.mask.count, changed: cmp.data.changed };
  });

  await step("downloads auto_allow", async () => {
    const r = await tool("downloads", { tabId, browser, action: "auto_allow", enabled: true });
    if (!["allow", "ask"].includes(r.data.setting)) throw new Error(JSON.stringify(r.data));
    return { setting: r.data.setting };
  });
} catch (e) {
  console.error("FATAL", e.message);
} finally {
  if (tabId) {
    try {
      await tool("tabs_close", { tabId, browser });
    } catch (e) {
      console.error("close failed:", e.message);
    }
    await tool("trace", { action: "clear", browser }).catch(() => {});
    await tool("release", { browser }).catch(() => {});
  }
  ws.terminate();
  await new Promise((r) => server.close(r));
  const fails = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - fails}/${rows.length} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}

