// bench/scenario-runner.mjs — chay scenario JSON tren fixture local
// Usage:
//   node bench/scenario-runner.mjs [file] [--browser id]
//   node bench/scenario-runner.mjs --scenario bench/scenarios/spa.json
//   node bench/scenario-runner.mjs --all
//
// Fixture co 4 route: / (login), /spa, /frame (+ /inner), /download (+ /file).
// Scenario URL co the dung {{base}} de tro ve server nay.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join, basename } from "node:path";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolveMcpRuntime } from "../scripts/mcp-dir.mjs";
import {
  planScenarioTabs,
  resolveStepTab,
  tabCleanupList,
  tabStepLabel,
  validateScenarioTabs,
} from "../lib/workflow.js";

const MCP_DIR = resolveMcpRuntime();
const { default: WebSocket } = await import(pathToFileURL(join(MCP_DIR, "node_modules", "ws", "index.js")).href);

const argv = process.argv.slice(2);
const flagValue = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const browserArg = flagValue("--browser");
const runAll = argv.includes("--all");
const positional = argv.find((a) => !a.startsWith("--") && a !== browserArg);
const scenarioArg = flagValue("--scenario") ?? positional ?? "bench/scenarios/login.json";
const PORT = Number(process.env.SCENARIO_PORT ?? 5194);
const BASE = `http://127.0.0.1:${PORT}`;
const INNER_PORT = PORT + 1;
const INNER_BASE = `http://localhost:${INNER_PORT}`;

const loginHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scenario login</title></head>
<body><h1>Scenario</h1>
<label>Email <input id="email"></label>
<label>Password <input id="password" type="password"></label>
<button id="login">Login</button><p id="status">idle</p>
<script>
document.getElementById('login').addEventListener('click', () => {
  const email = document.getElementById('email').value;
  const password = document.getElementById('password').value;
  document.getElementById('status').textContent = email && password ? 'welcome' : 'missing';
});
</script></body></html>`;

const spaHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scenario SPA</title></head>
<body><h1>SPA</h1><button id="load">Load data</button><p id="status">idle</p>
<script>
document.getElementById('load').addEventListener('click', async () => {
  const r = await fetch('/api/data');
  const j = await r.json();
  await new Promise((resolve) => setTimeout(resolve, 80));
  document.getElementById('status').textContent = 'loaded:' + j.value;
});
</script></body></html>`;

const frameHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scenario iframe</title></head>
<body><h1>Frame host</h1><iframe id="inner" title="Inner frame" src="${INNER_BASE}/inner" width="320" height="140"></iframe></body></html>`;

const innerHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inner</title></head>
<body><p id="frame-text">inside-frame</p><button id="frame-btn">Frame action</button><p id="frame-status">idle</p>
<script>
document.getElementById('frame-btn').addEventListener('click', () => {
  document.getElementById('frame-status').textContent = 'clicked-frame';
});
</script></body></html>`;

const downloadHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Scenario download</title></head>
<body><h1>Download</h1><a id="dl" href="/file" download="scenario-download.txt">Download fixture</a>
<p id="status">ready</p></body></html>`;

const innerServer = createServer((req, res) => {
  const url = new URL(req.url ?? "/", INNER_BASE);
  if (url.pathname !== "/inner") {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(innerHtml);
});
await new Promise((r) => innerServer.listen(INNER_PORT, r));

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", BASE);
  if (url.pathname === "/api/data") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ value: 42 }));
    return;
  }
  if (url.pathname === "/file") {
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="scenario-download.txt"',
    });
    res.end("scenario-download-body");
    return;
  }
  const pages = {
    "/": loginHtml,
    "/login": loginHtml,
    "/spa": spaHtml,
    "/frame": frameHtml,
    "/inner": innerHtml,
    "/download": downloadHtml,
  };
  const html = pages[url.pathname];
  if (!html) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const { startBridge } = await import(pathToFileURL(join(MCP_DIR, "src", "bridge.js")).href);
await startBridge();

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
await new Promise((r, j) => {
  ws.on("open", r);
  ws.on("error", j);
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
const tool = (name, args = {}) => call("tool.call", { name, arguments: args, clientId: "scenario-runner" });

async function browser() {
  if (browserArg) return browserArg;
  const deadline = Date.now() + 35000;
  while (Date.now() < deadline) {
    const list = await call("browsers").catch(() => []);
    for (const b of list) {
      const s = await tool("status", { browser: b.id }).catch(() => null);
      if (s && /v2\.\d+\.\d+/.test(String(s.text))) return b.id;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

function subst(value, now = Date.now()) {
  if (typeof value === "string") {
    return value
      .replaceAll("{{base}}", BASE)
      .replaceAll("{{now}}", String(now))
      .replaceAll("{{nowMinus5000}}", String(now - 5000))
      .replaceAll("{{nowMinus30000}}", String(now - 30000));
  }
  if (Array.isArray(value)) return value.map((v) => subst(v, now));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, subst(v, now)]));
  }
  return value;
}

function getPath(obj, path) {
  if (!path) return obj;
  let cur = obj;
  for (const part of String(path).split(".")) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

function checkExpectation(result, exp) {
  const actual = exp.path ? getPath(result?.data, exp.path) : undefined;
  const label = exp.path ?? "data";
  if ("equals" in exp) {
    if (JSON.stringify(actual) !== JSON.stringify(exp.equals)) {
      throw new Error(`${label}: expected ${JSON.stringify(exp.equals)}, got ${JSON.stringify(actual)}`);
    }
  }
  if ("includes" in exp) {
    const hay = typeof actual === "string" ? actual : JSON.stringify(actual);
    if (!hay.includes(String(exp.includes))) {
      throw new Error(`${label}: expected to include ${JSON.stringify(exp.includes)}, got ${JSON.stringify(actual)}`);
    }
  }
  if ("matches" in exp && !new RegExp(String(exp.matches)).test(String(actual ?? ""))) {
    throw new Error(`${label}: ${JSON.stringify(actual)} does not match /${exp.matches}/`);
  }
  if ("gte" in exp && !(Number(actual) >= Number(exp.gte))) {
    throw new Error(`${label}: expected >= ${exp.gte}, got ${JSON.stringify(actual)}`);
  }
  if ("truthy" in exp && Boolean(actual) !== Boolean(exp.truthy)) {
    throw new Error(`${label}: expected truthy=${exp.truthy}, got ${JSON.stringify(actual)}`);
  }
  if ("oneOf" in exp && !exp.oneOf.includes(actual)) {
    throw new Error(`${label}: expected one of ${JSON.stringify(exp.oneOf)}, got ${JSON.stringify(actual)}`);
  }
  return actual;
}

function checkStep(result, step) {
  if (step.assert && !getPath(result.data, step.assert)) {
    throw new Error(`assert field ${step.assert} false`);
  }
  if (step.expectTextContains && !String(result.text ?? "").includes(String(step.expectTextContains))) {
    throw new Error(`text does not contain ${JSON.stringify(step.expectTextContains)}`);
  }
  const expectations = Array.isArray(step.expect) ? step.expect : step.expect ? [step.expect] : [];
  for (const exp of expectations) checkExpectation(result, exp);
}

async function openTab(url, b, { newTab = false } = {}) {
  const open = await tool("tabs_open", {
    url,
    active: false,
    ...(newTab ? { newTab: true } : {}),
    browser: b,
    waitUntil: "load",
    timeoutMs: 15000,
  });
  const tabId = open?.data?.tabId;
  if (!Number.isInteger(tabId) || tabId <= 0) throw new Error("tabs_open did not return an integer tabId");
  return tabId;
}

async function runScenario(file, b) {
  const scenario = JSON.parse(readFileSync(file, "utf8"));
  // Chi validate phan multi-tab: scenario legacy (khong co `tabs`) giu nguyen
  // hanh vi cu, ke ca khi thieu name/url.
  const problems = validateScenarioTabs(scenario);
  if (problems.length) throw new Error(`invalid scenario ${file}: ${problems.join("; ")}`);

  const plan = planScenarioTabs(scenario);
  const tabs = new Map(); // logical name -> tabId
  const created = []; // chi tab runner nay tao; nguon duy nhat cho cleanup
  const rows = [];
  const now = Date.now();
  let primaryTabId = null;
  console.log(`\n--- ${scenario.name ?? basename(file)} (${file}) ---`);
  try {
    if (plan.legacy) {
      const target = subst(scenario.url ?? `${BASE}/`, now);
      const tabId = await openTab(target, b);
      primaryTabId = tabId;
      created.push({ name: null, tabId });
      console.log(`OPEN legacy tab -> ${tabId} ${target}`);
    } else {
      for (const tab of plan.tabs) {
        const target = subst(tab.url, now);
        let tabId;
        try {
          tabId = await openTab(target, b, { newTab: created.length > 0 });
        } catch (e) {
          throw new Error(`tab "${tab.name}" open failed: ${e.message}`);
        }
        if (created.some((t) => t.tabId === tabId)) {
          throw new Error(`tab "${tab.name}" open returned duplicate tabId ${tabId}`);
        }
        tabs.set(tab.name, tabId);
        if (primaryTabId === null) primaryTabId = tabId;
        created.push({ name: tab.name, tabId });
        console.log(`OPEN tab "${tab.name}" -> ${tabId} ${target}`);
      }
    }

    for (const [i, step] of (scenario.steps ?? []).entries()) {
      const resolved = resolveStepTab(step, scenario);
      if (resolved.error) {
        const requested = typeof step?.tab === "string" && step.tab.trim() ? step.tab.trim() : null;
        const label = tabStepLabel(step, i, requested);
        rows.push({ tab: requested, tool: step?.tool ?? null, ok: false, ms: 0, error: resolved.error });
        console.log(`FAIL ${label}: ${resolved.error}`);
        if (step?.optional) continue;
        break;
      }
      const name = resolved.name;
      const tabId = name === null ? primaryTabId : tabs.get(name);
      // Legacy giu log cu (`PASS click`); multi-tab ghi ro tab logic + step.
      const label = name === null ? String(step.tool) : tabStepLabel(step, i, name);
      const t = Date.now();
      try {
        const args = subst(step.args ?? {}, now);
        const r = await tool(step.tool, { tabId, browser: b, ...args });
        checkStep(r, step);
        rows.push({ tab: name, tool: step.tool, ok: true, ms: Date.now() - t });
        console.log(`PASS ${label} (${Date.now() - t}ms)`);
      } catch (e) {
        rows.push({ tab: name, tool: step.tool, ok: false, ms: Date.now() - t, error: e.message });
        console.log(`FAIL ${label}: ${e.message}`);
        if (step.optional) continue;
        break;
      }
    }
  } finally {
    // Chi dong tab do chinh runner tao, ke ca khi step loi. `release` giu nguyen
    // hanh vi cu (giai phong lease cua client nay tren browser).
    const cleanup = tabCleanupList(created);
    if (cleanup.length) {
      await tool("release", { browser: b }).catch(() => {});
      for (const tabId of cleanup) {
        const entry = created.find((t) => t.tabId === tabId);
        const label = entry?.name ? `tab "${entry.name}"` : "legacy tab";
        try {
          await tool("tabs_close", { tabId, browser: b });
          console.log(`CLOSE ${label} -> ${tabId}`);
        } catch (e) {
          console.log(`WARN close ${label} -> ${tabId}: ${e.message}`);
        }
      }
    }
  }
  const passed = rows.filter((r) => r.ok).length;
  const result = {
    at: new Date().toISOString(),
    name: scenario.name ?? basename(file),
    file,
    browser: b,
    tabs: plan.legacy ? null : plan.tabs.map((t) => t.name),
    steps: rows.length,
    passed,
    ok: passed === rows.length && rows.length > 0,
    rows,
  };
  writeFileSync("bench/last-scenario.json", `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${result.ok ? "PASS" : "FAIL"} ${result.name}: ${passed}/${rows.length} step`);
  return result;
}

const b = await browser();
if (!b) {
  console.error("Khong thay browser extension v2.x");
  ws.terminate();
  server.close();
  process.exit(1);
}

const files = runAll
  ? readdirSync("bench/scenarios")
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => join("bench/scenarios", f))
  : [scenarioArg];

const results = [];
for (const file of files) {
  try {
    results.push(await runScenario(file, b));
  } catch (e) {
    console.error(`FAIL ${file}: ${e.message}`);
    results.push({ name: basename(file), file, ok: false, error: e.message, steps: 0, passed: 0 });
  }
}
if (runAll) {
  writeFileSync("bench/last-scenarios.json", `${JSON.stringify(results, null, 2)}\n`);
}

ws.terminate();
server.closeAllConnections?.();
innerServer.closeAllConnections?.();
await new Promise((r) => server.close(r));
await new Promise((r) => innerServer.close(r));
process.exit(results.every((r) => r.ok) ? 0 : 1);
