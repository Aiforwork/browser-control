#!/usr/bin/env node
// scripts/human-doctor.mjs — preflight/reset before a human live run.
//
// Answers one question: is the bridge + extension + scratch tab healthy enough
// to trust a live result? It reads /health, lists browsers, asserts the tool
// count (96 by default), opens a scratch tab, runs a warm-up hover/click and
// reports one line. It never kills the user's browser and never patches a page.
//
// Usage:
//   node scripts/human-doctor.mjs                 # real preflight
//   node scripts/human-doctor.mjs --json
//   node scripts/human-doctor.mjs --offline       # config only, no network
//   node scripts/human-doctor.mjs --reload        # reload_self on a stale worker
//   node scripts/human-doctor.mjs --clean-clients # report/close doctor's own client
//   node scripts/human-doctor.mjs --self-test
//
// Exit: 0 healthy, 1 unhealthy (E_*), 2 usage/internal.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveMcpRuntime } from "./mcp-dir.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const EXPECTED_TOOLS = 96;
export const CORE_TOOLS = ["click", "hover", "mouse_move", "tabs_open", "tabs_close", "tabs_activate", "evaluate", "status", "capabilities"];
export const SCRATCH_URL = "about:blank";
export const SCRATCH_HTML = "(()=>{document.title='doctor';document.body.innerHTML='<button id=probe style=\"margin:40px\">probe</button>';document.getElementById('probe').addEventListener('click',()=>{document.getElementById('probe').textContent='clicked';});return true;})()";

export function parseVersion(text) {
  return /v(\d+\.\d+\.\d+)/.exec(String(text ?? ""))?.[0] ?? null;
}

export function parseToolCount(text) {
  const n = Number(/Tools:\s*(\d+)/.exec(String(text ?? ""))?.[1] ?? NaN);
  return Number.isFinite(n) ? n : null;
}

// facts: { health, browsers, statusText, capabilities, warmup, expectedTools }.
// Pure, so the self-test and the offline path never need a browser.
export function diagnose(facts = {}) {
  const expectedTools = Number(facts.expectedTools ?? EXPECTED_TOOLS);
  const checks = [];
  const add = (ok, code, message, hint) => checks.push({ ok, code, message, hint });
  const fail = (code, message, hint) => ({ ok: false, code, checks: [...checks, { ok: false, code, message, hint }], line: `FAIL doctor [${code}] ${message} | fix: ${hint}` });

  const health = facts.health;
  if (!health || health.ok !== true) {
    add(false, "E_BRIDGE_DOWN", `bridge /health unreachable (${health?.error ?? "no response"})`, "start the MCP bridge, then re-run doctor");
    return { ...fail("E_BRIDGE_DOWN", `bridge /health unreachable (${health?.error ?? "no response"})`, "start the MCP bridge, then re-run doctor"), facts };
  }
  add(true, "BRIDGE", `bridge ${health.mode} uptime=${health.uptime ?? "?"}s`);

  if (Number(health.extensions ?? 0) < 1) {
    add(false, "E_EXTENSION_STALE", "bridge sees no extension socket", "reload the extension in chrome://extensions, then re-run --reload");
    return { ...fail("E_EXTENSION_STALE", "bridge sees no extension socket", "reload the extension, then re-run doctor --reload"), facts };
  }
  add(true, "EXT_SOCKET", `extensions=${health.extensions} clients=${health.clients ?? 0}`);

  const browsers = Array.isArray(facts.browsers) ? facts.browsers : [];
  if (!browsers.length) {
    add(false, "E_EXTENSION_STALE", "no browser registered with the bridge", "reload the extension and confirm it connects to the bridge");
    return { ...fail("E_EXTENSION_STALE", "no browser registered", "reload the extension build"), facts };
  }
  const version = parseVersion(facts.statusText);
  if (!version) {
    add(false, "E_EXTENSION_STALE", `status has no version (${String(facts.statusText ?? "").slice(0, 60)})`, "read status from the real extension, not a cached file");
    return { ...fail("E_EXTENSION_STALE", "status has no extension version", "reload the extension build"), facts };
  }
  add(true, "VERSION", version);

  const caps = facts.capabilities ?? {};
  const toolCount = Number(caps.toolCount ?? 0);
  if (toolCount < expectedTools) {
    add(false, "E_EXTENSION_STALE", `capabilities has ${toolCount} tools (expected ${expectedTools})`, "load the wave-3 build; a stale worker keeps the old tool list");
    return { ...fail("E_EXTENSION_STALE", `tools=${toolCount} < ${expectedTools}`, "load the current build and reload the extension"), facts };
  }
  add(true, "TOOLS", `${toolCount} tools`);
  const names = new Set((caps.tools ?? []).map((t) => (typeof t === "string" ? t : t?.name)).filter(Boolean));
  const missing = CORE_TOOLS.filter((name) => !names.has(name));
  if (missing.length) {
    add(false, "E_SCHEMA_DRIFT", `missing tools: ${missing.join(",")}`, "protocol/capabilities drifted; fix before a live run");
    return { ...fail("E_SCHEMA_DRIFT", `missing tools: ${missing.join(",")}`, "sync protocol/capabilities/MCP"), facts };
  }
  add(true, "CORE_TOOLS", `${CORE_TOOLS.length} core tools present`);

  if (facts.warmup && facts.warmup.clicked !== true) {
    add(false, "E_WARMUP_FAILED", "scratch tab hover/click did not change the page", "close the scratch tab and retry once; then diagnose the pointer path");
    return { ...fail("E_WARMUP_FAILED", "scratch hover/click not observed", "retry once, then diagnose pointer/CDP"), facts };
  }
  add(true, "WARMUP", facts.warmup ? "hover+click observed" : "skipped");
  return {
    ok: true,
    code: "OK",
    checks,
    facts,
    line: `OK doctor: bridge=${health.mode} ext=${version} tools=${toolCount} clients=${health.clients ?? 0} warmup=${facts.warmup ? "pass" : "skipped"}`,
  };
}

export async function fetchHealth(port, timeoutMs = 2000) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => ({}));
    return res.ok && body.ok === true ? { ...body, ok: true } : { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

export async function wsTransport(port = 18760) {
  const wsFile = join(resolveMcpRuntime(ROOT), "node_modules", "ws", "index.js");
  let WebSocket;
  try {
    ({ default: WebSocket } = await import(pathToFileURL(wsFile).href));
  } catch {
    throw Object.assign(new Error(`ws runtime missing at ${wsFile}`), { code: "E_NO_WS" });
  }
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let seq = 1;
  const pending = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id === undefined || m.method) return;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error.message), { code: m.error.code ?? "E_RPC" }));
    else p.resolve(m.result);
  });
  await new Promise((resolve, reject) => { ws.on("open", resolve); ws.on("error", reject); });
  ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "human-doctor" } }));
  const call = (method, params = {}, ms = 15000) => new Promise((resolve, reject) => {
    const id = seq++;
    const timer = setTimeout(() => { pending.delete(id); reject(Object.assign(new Error(`bridge timeout ${ms}ms`), { code: "E_BRIDGE_STALE" })); }, ms);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
  const tool = (name, args = {}, ms = 30000) => call("tool.call", { name, arguments: args, clientId: "human-doctor" }, ms);
  const close = () => { try { ws.close(); } catch { /* ignore */ } };
  return { call, tool, close };
}

async function warmup(transport, browser) {
  const open = await transport.tool("tabs_open", { browser, url: SCRATCH_URL, active: true, waitUntil: "load" }, 30000);
  const tabId = open?.data?.tabId;
  if (!tabId) return { clicked: false, error: "tabs_open returned no tabId" };
  try {
    await transport.tool("tabs_activate", { browser, tabId, focusWindow: true });
    // A minimized/occluded window can keep visibilityState=hidden even though
    // hasFocus() is true; CDP input then stalls. Restore before warm-up.
    await transport.tool("snap_window", { browser, tabId, state: "normal" }).catch(() => {});
    await transport.tool("activate_window", { browser, tabId }).catch(() => {});
    await transport.tool("evaluate", { browser, tabId, expression: SCRATCH_HTML });
    await transport.tool("mouse_move", { browser, tabId, x: 20, y: 20, steps: 3, human: true });
    await transport.tool("hover", { browser, tabId, selector: "#probe", human: true });
    await transport.tool("click", { browser, tabId, selector: "#probe", human: true });
    const r = await transport.tool("evaluate", { browser, tabId, expression: "document.getElementById('probe').textContent" });
    return { clicked: r?.data?.value === "clicked", tabId };
  } finally {
    await transport.tool("tabs_close", { browser, tabId }).catch(() => {});
  }
}

async function collect({ port, browser, reload, cleanClients }) {
  const health = await fetchHealth(port);
  const transport = health.ok ? await wsTransport(port) : null;
  const facts = { health, browsers: [], statusText: "", capabilities: null, warmup: null };
  try {
    if (!transport) return facts;
    const list = await transport.call("browsers").catch(() => []);
    facts.browsers = Array.isArray(list) ? list : [];
    const browserId = browser ?? facts.browsers[0]?.id ?? null;
    if (!browserId) return facts;
    facts.statusText = String((await transport.tool("status", { browser: browserId })).text ?? "");
    let caps = await transport.tool("capabilities", { browser: browserId }).catch(() => null);
    if (reload && Number(caps?.data?.toolCount ?? 0) < EXPECTED_TOOLS) {
      await transport.tool("reload_self", { browser: browserId }).catch(() => {});
      await new Promise((r) => setTimeout(r, 2500));
      caps = await transport.tool("capabilities", { browser: browserId }).catch(() => null);
    }
    facts.capabilities = caps?.data ?? null;
    facts.warmup = await warmup(transport, browserId).catch((e) => ({ clicked: false, error: String(e?.message ?? e) }));
    if (cleanClients) facts.clients = Number((await fetchHealth(port))?.clients ?? 0);
    return facts;
  } finally {
    transport?.close();
  }
}

function offlineCheck() {
  const problems = [];
  try {
    const policy = JSON.parse(readFileSync(join(ROOT, "program/lanes.json"), "utf8"));
    for (const id of ["human-stability", "human-matrix", "human-signals"]) {
      if (!(policy.lanes ?? []).some((l) => l.id === id)) problems.push(`lane ${id} missing`);
    }
  } catch (e) {
    problems.push(`program/lanes.json: ${e.message}`);
  }
  if (!(EXPECTED_TOOLS > 0)) problems.push("EXPECTED_TOOLS must be positive");
  return problems;
}

function parseArgv(argv) {
  const out = { json: false, offline: false, selfTest: false, reload: false, cleanClients: false, browser: null, port: Number(process.env.OPENCODE_CHROME_PORT ?? 18760) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--offline") out.offline = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--reload") out.reload = true;
    else if (a === "--clean-clients") out.cleanClients = true;
    else if (a === "--browser") out.browser = argv[++i];
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function selfTest() {
  const tools = CORE_TOOLS.map((name) => ({ name }));
  const healthy = {
    health: { ok: true, mode: "server", extensions: 1, clients: 1, uptime: 5 },
    browsers: [{ id: "b1" }],
    statusText: "OpenCode v2.79.1 · Tabs: 2",
    capabilities: { toolCount: EXPECTED_TOOLS, tools },
    warmup: { clicked: true },
  };
  const cases = [
    ["healthy", healthy, "OK"],
    ["bridge down", { ...healthy, health: { ok: false, error: "ECONNREFUSED" } }, "E_BRIDGE_DOWN"],
    ["no extension", { ...healthy, health: { ok: true, mode: "server", extensions: 0, clients: 0 } }, "E_EXTENSION_STALE"],
    ["no browser", { ...healthy, browsers: [] }, "E_EXTENSION_STALE"],
    ["low tool count", { ...healthy, capabilities: { toolCount: 70, tools } }, "E_EXTENSION_STALE"],
    ["missing core tool", { ...healthy, capabilities: { toolCount: EXPECTED_TOOLS, tools: tools.filter((t) => t.name !== "click") } }, "E_SCHEMA_DRIFT"],
    ["warmup failed", { ...healthy, warmup: { clicked: false } }, "E_WARMUP_FAILED"],
  ];
  let failed = 0;
  for (const [name, facts, want] of cases) {
    const got = diagnose(facts);
    const code = got.ok ? "OK" : got.code;
    if (code !== want) {
      console.error(`FAIL doctor self-test: ${name}: expected ${want}, got ${code}`);
      failed += 1;
    }
  }
  if (failed) return 1;
  console.log(`OK doctor self-test: ${cases.length} checks (health, extension, version, tools, schema, warmup)`);
  return 0;
}

async function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/human-doctor.mjs [--json] [--offline] [--reload] [--clean-clients] [--browser <id>] [--port 18760] [--self-test]");
    return 0;
  }
  if (args.selfTest) return selfTest();
  if (args.offline) {
    const problems = offlineCheck();
    const ok = problems.length === 0;
    if (args.json) console.log(JSON.stringify({ ok, code: ok ? "OK" : "E_CONFIG", problems, expectedTools: EXPECTED_TOOLS }, null, 2));
    else if (ok) console.log(`OK doctor offline: config ok (expect ${EXPECTED_TOOLS} tools, 3 wave-3 lanes)`);
    else console.error(`FAIL doctor offline [E_CONFIG] ${problems.join("; ")} | fix: repair program/lanes.json and the doctor script`);
    return ok ? 0 : 1;
  }
  const facts = await collect(args);
  const result = diagnose({ ...facts, expectedTools: EXPECTED_TOOLS });
  if (args.json) console.log(JSON.stringify({ ok: result.ok, code: result.code, line: result.line, checks: result.checks, facts }, null, 2));
  else if (result.ok) console.log(result.line);
  else console.error(result.line);
  if (!result.ok && result.code === "E_EXTENSION_STALE" && args.reload) {
    console.error("  hint: reload_self was attempted; load the current build if tools are still missing");
  }
  if (args.cleanClients) {
    console.error(`  clients=${facts.health?.clients ?? "?"}: doctor closed its own socket; the bridge has no client-eviction API, so restart the stale MCP client (not Chrome).`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(`ERROR doctor: ${e.message}`);
    process.exitCode = 2;
  }
}
