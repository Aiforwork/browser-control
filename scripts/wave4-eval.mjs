#!/usr/bin/env node
// scripts/wave4-eval.mjs — ordered wave-4 eval with real dependencies.
//
// A step that depends on a failed step is BLOCKED, never PASS. A PASS row needs
// an observed page/OS signal; connectivity alone is not evidence.
//
// Usage:
//   node scripts/wave4-eval.mjs --offline
//   node scripts/wave4-eval.mjs --live --observed live.json --json
//   node scripts/wave4-eval.mjs --offline --out            # default WAVE-4-EVAL.json
//   node scripts/wave4-eval.mjs --self-test
//
// Exit: 0 = no FAIL, 1 = at least one FAIL, 2 = usage/IO.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const MATRIX_FILE = "docs/human/DEVICE-CAPABILITY-MATRIX.json";
export const DEVICE_FILE = "lib/tools/device.js";
export const EXPECTED_TOOLS = 96;
export const EXPECTED_DEVICE_ACTIONS = 8;
export const DEFAULT_OUT = "docs/human/WAVE-4-EVAL.json";
// Known host limits are recorded as evidence gaps, not failures: the offline
// run cannot know every browser build, so this list stays explicit and short.
export const HOST_GAPS = [
  { id: "battery_state", method: "Emulation.setBatteryState", note: "Chrome 156 reports the CDP method missing" },
];

export const STEP_DEFS = [
  { id: "contract", dependsOn: [] },
  { id: "evidence", dependsOn: ["contract"] },
  { id: "os_honesty", dependsOn: ["contract"] },
  { id: "no_synthetic", dependsOn: ["contract"] },
  { id: "tests", dependsOn: [] },
  { id: "live", dependsOn: ["tests", "evidence", "os_honesty", "no_synthetic"] },
];

const evidenceText = (e) =>
  typeof e === "string" ? e.trim() : e && typeof e === "object" ? String(e.signal ?? e.source ?? "").trim() : "";

// Accepts a non-empty string or {signal|source}. A PASS row is stricter: it
// needs observed.signal read back after the action.
export function checkEvidence(items, hostGaps = HOST_GAPS) {
  const problems = [];
  const gaps = [];
  const list = Array.isArray(items) ? items : [];
  for (const row of list) {
    const id = row?.id ?? "(unnamed)";
    const status = String(row?.status ?? "").toLowerCase();
    if (status === "pass") {
      const signal = row?.observed && typeof row.observed === "object" ? String(row.observed.signal ?? "").trim() : "";
      if (!signal) {
        problems.push({ code: "E_EVIDENCE_NO_OBSERVED", id, message: `PASS row ${id} has no observed.signal`, hint: "record the page/OS signal read back after the action; an exit code is not evidence" });
      }
    } else if ((status === "implemented" || status === "emulated" || row?.support === true) && !evidenceText(row?.evidence)) {
      problems.push({ code: "E_EVIDENCE_MISSING", id, message: `${status || "supported"} row ${id} has no evidence`, hint: "add a non-empty evidence string or {signal|source} to the matrix row" });
    }
    const gap = status === "emulated" ? hostGaps.find((g) => g.id === id) : null;
    if (gap) gaps.push({ id, method: gap.method, note: gap.note });
  }
  return { ok: problems.length === 0, checked: list.length, problems, gaps };
}

export function checkOsHonesty(matrix, deviceSource) {
  const problems = [];
  for (const row of matrix?.items ?? []) {
    if (String(row?.scope ?? "").toLowerCase() === "os" && row?.support === true) {
      problems.push({ code: "E_OS_SUPPORTED", id: row.id, message: `OS row ${row.id} reports support:true`, hint: "OS/native surfaces must be BLOCKED with E_UNSUPPORTED and missing[]" });
    }
  }
  // Narrow on purpose: only the system action block and osOnly's E_UNSUPPORTED
  // marker are checked, so unrelated refactors do not trip this.
  if (!/if\s*\(\s*action\s*===\s*["']system["']\s*\)\s*\{[\s\S]{0,800}?osOnly\s*\(/.test(String(deviceSource ?? ""))) {
    problems.push({ code: "E_SYSTEM_NOT_DENIED", id: "device.system", message: "device system action no longer routes to osOnly()", hint: "keep system throwing E_UNSUPPORTED via osOnly" });
  }
  if (!/function\s+osOnly\s*\([\s\S]{0,400}?E\.UNSUPPORTED/.test(String(deviceSource ?? ""))) {
    problems.push({ code: "E_OS_MARKER", id: "device.osOnly", message: "osOnly no longer throws E_UNSUPPORTED", hint: "restore the OS denial marker" });
  }
  return { ok: problems.length === 0, problems };
}

const SYNTHETIC = [
  ["dispatchEvent(", /dispatchEvent\s*\(/],
  ["new MouseEvent", /new\s+MouseEvent\b/],
  ["new TouchEvent", /new\s+TouchEvent\b/],
  ["new PointerEvent", /new\s+PointerEvent\b/],
  [".click()", /\.click\s*\(/],
];

export function checkNoSynthetic(source) {
  const text = String(source ?? "");
  const problems = SYNTHETIC.filter(([, re]) => re.test(text)).map(([name]) => ({
    code: "E_SYNTHETIC_EVENT",
    id: "device.js",
    message: `device.js contains ${name}`,
    hint: "use trusted CDP input; a DOM event is not OS input",
  }));
  return { ok: problems.length === 0, problems };
}

function walk(dir, suffix) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory() ? walk(path, suffix) : path.endsWith(suffix) ? [path] : [];
  });
}

export function checkContract({ root = ROOT, matrix } = {}) {
  const problems = [];
  const sources = walk(join(root, "lib"), ".js").map((f) => readFileSync(f, "utf8")).join("\n");
  const tools = new Set([...sources.matchAll(/(?:TOOLS|registry)\.set\(\s*["']([A-Za-z0-9_]+)["']/g)].map((m) => m[1]));
  if (tools.size !== EXPECTED_TOOLS) {
    problems.push({ code: "E_TOOL_COUNT", message: `${tools.size} tools registered (expected ${EXPECTED_TOOLS})`, hint: "MCP and runtime drifted; fix the tool registry before claiming a pass" });
  }
  const actions = /const ACTIONS = \[([^\]]*)\]/.exec(readFileSync(join(root, DEVICE_FILE), "utf8"))?.[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean) ?? [];
  if (actions.length !== EXPECTED_DEVICE_ACTIONS) {
    problems.push({ code: "E_DEVICE_ACTIONS", message: `${actions.length} device sub-actions (expected ${EXPECTED_DEVICE_ACTIONS})`, hint: "keep the 8 documented device sub-actions" });
  }
  if (matrix?.schema !== "device-capability/1") {
    problems.push({ code: "E_MATRIX_SCHEMA", message: `matrix schema is ${matrix?.schema ?? "missing"}`, hint: "regenerate docs/human/DEVICE-CAPABILITY-MATRIX.json" });
  }
  return { ok: problems.length === 0, tools: tools.size, actions: actions.length, problems, detail: `${tools.size} tools, ${actions.length} actions` };
}

export function dependencyBlocked(step, results) {
  const byId = new Map(results.map((r) => [r.id, r]));
  const failedDeps = (step.dependsOn ?? []).filter((id) => byId.get(id)?.status !== "PASS");
  return { blocked: failedDeps.length > 0, failedDeps };
}

export async function runPipeline({ runners = {}, live = false, steps = STEP_DEFS } = {}) {
  const results = [];
  for (const step of steps) {
    const deps = dependencyBlocked(step, results);
    if (deps.blocked) {
      results.push({ id: step.id, status: "BLOCKED", reason: `dependency not PASS: ${deps.failedDeps.join(", ")}`, missing: deps.failedDeps });
      continue;
    }
    if (step.id === "live" && !live) {
      results.push({ id: step.id, status: "BLOCKED", reason: "live step requires --live", missing: ["--live"] });
      continue;
    }
    const runner = runners[step.id];
    if (!runner) {
      results.push({ id: step.id, status: "BLOCKED", reason: "no runner" });
      continue;
    }
    try {
      const r = (await runner()) ?? {};
      const status = r.status === "BLOCKED" ? "BLOCKED" : r.ok ? "PASS" : "FAIL";
      results.push({ id: step.id, status, detail: r.detail ?? r.reason ?? "", problems: r.problems ?? [], ...(r.gaps ? { gaps: r.gaps } : {}), ...(r.bridge ? { bridge: r.bridge } : {}), ...(r.browsers !== undefined ? { browsers: r.browsers } : {}), ...(r.missing ? { missing: r.missing } : {}) });
    } catch (e) {
      results.push({ id: step.id, status: "FAIL", detail: String(e?.message ?? e), problems: [] });
    }
  }
  return results;
}

function runTests({ root = ROOT } = {}) {
  const r = spawnSync(process.execPath, ["--test", "test/**/*.test.mjs"], { cwd: root, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const pass = Number(/^ℹ\s*pass\s+(\d+)/m.exec(out)?.[1] ?? NaN);
  const fail = Number(/^ℹ\s*fail\s+(\d+)/m.exec(out)?.[1] ?? /^# fail (\d+)/m.exec(out)?.[1] ?? 0);
  const problems = [];
  if (r.status !== 0) problems.push({ code: "E_TESTS_EXIT", message: `node --test exited ${r.status ?? "?"}`, hint: "run node scripts/diag.mjs -- node --test \"test/**/*.test.mjs\"" });
  if (Number.isFinite(fail) && fail > 0) problems.push({ code: "E_TESTS_FAIL", message: `${fail} test(s) failed`, hint: "reduce with scripts/diag.mjs and fix the failing test" });
  if (!Number.isFinite(pass)) problems.push({ code: "E_TESTS_UNPARSED", message: "could not parse the test summary", hint: "check the Node test reporter output" });
  return { ok: problems.length === 0, detail: `${Number.isFinite(pass) ? pass : "?"} pass, ${fail} fail`, problems };
}

function wsCall(url, method, params, timeoutMs) {
  return new Promise((resolveCall, rejectCall) => {
    const ws = new WebSocket(url);
    const id = 1;
    const finish = (fn, value) => {
      clearTimeout(timer);
      try { ws.close(); } catch { /* already closed */ }
      fn(value);
    };
    const timer = setTimeout(() => finish(rejectCall, new Error(`bridge timeout ${timeoutMs}ms`)), timeoutMs);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { client: "wave4-eval" } }));
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
    ws.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.id !== id) return;
      if (message.error) return finish(rejectCall, new Error(message.error.message ?? "bridge error"));
      finish(resolveCall, message.result);
    });
    ws.addEventListener("error", () => finish(rejectCall, new Error("bridge websocket error")));
  });
}

export async function probeBridge({ port = 18760, timeoutMs = 2000 } = {}) {
  const bridge = `ws://127.0.0.1:${port}`;
  let health;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => ({}));
    health = res.ok && body.ok === true ? { ...body, ok: true } : { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    health = { ok: false, error: String(e?.message ?? e) };
  }
  if (!health.ok) return { bridge, browsers: 0, health, error: health.error };
  try {
    const list = await wsCall(bridge, "browsers", {}, timeoutMs);
    return { bridge, browsers: Array.isArray(list) ? list.length : 0, health };
  } catch (e) {
    return { bridge, browsers: 0, health, error: String(e?.message ?? e) };
  }
}

function makeLiveRunner({ port, observedPath, probe = probeBridge } = {}) {
  return async () => {
    const p = await probe({ port });
    if (!p.health?.ok || p.browsers < 1) {
      return { status: "BLOCKED", bridge: p.bridge, browsers: p.browsers, missing: ["bridge " + p.bridge, "extension socket with a browser"], detail: p.error ?? "no browser registered with the bridge" };
    }
    if (!observedPath) {
      return { status: "BLOCKED", bridge: p.bridge, browsers: p.browsers, missing: ["observed signal (--observed <file>)"], detail: "bridge is up, but connectivity is not evidence" };
    }
    let rows;
    try {
      const doc = JSON.parse(readFileSync(observedPath, "utf8"));
      rows = Array.isArray(doc) ? doc : doc.rows ?? doc.items ?? [];
    } catch (e) {
      return { status: "FAIL", bridge: p.bridge, browsers: p.browsers, detail: `cannot read ${observedPath}: ${e.message}`, problems: [] };
    }
    const problems = [];
    for (const row of rows) {
      const status = String(row?.status ?? "").toUpperCase();
      if (status === "FAIL") problems.push({ code: "E_LIVE_FAIL", id: row.id, message: `${row.id} failed: ${row.assertion ?? row.detail ?? "no detail"}`, hint: "fix or record BLOCKED; do not rename it PASS" });
      if (status === "PASS" && !row?.observed?.signal) problems.push({ code: "E_LIVE_NO_OBSERVED", id: row.id, message: `PASS row ${row.id} has no observed.signal`, hint: "record the page/OS signal read back after the action" });
    }
    const passes = rows.filter((row) => String(row?.status ?? "").toUpperCase() === "PASS" && row?.observed?.signal).length;
    const fails = rows.filter((row) => String(row?.status ?? "").toUpperCase() === "FAIL").length;
    if (!passes) problems.push({ code: "E_LIVE_EMPTY", id: "live", message: "no observed PASS row in the observed file", hint: "drive the real tab and record observed.signal rows" });
    return { ok: problems.length === 0, bridge: p.bridge, browsers: p.browsers, detail: `${passes} observed PASS row(s), ${fails} FAIL row(s)`, problems };
  };
}

function table(results, gaps) {
  const lines = ["STEP         STATUS    DETAIL"];
  for (const r of results) lines.push(`${r.id.padEnd(13)}${r.status.padEnd(10)}${r.detail || r.reason || ""}`);
  if (gaps.length) lines.push(`evidence gaps: ${gaps.map((g) => `${g.id} (${g.method})`).join(", ")}`);
  return lines.join("\n");
}

async function selfTest() {
  const checks = [
    ["PASS without observed fails", !checkEvidence([{ id: "x", status: "PASS", support: true, evidence: "page event" }]).ok],
    ["string evidence accepted", checkEvidence([{ id: "battery_state", status: "emulated", support: true, evidence: "navigator.getBattery read-back" }]).ok],
    ["object evidence accepted", checkEvidence([{ id: "z", status: "implemented", support: true, evidence: { source: "page" } }]).ok],
    ["supported row without evidence fails", !checkEvidence([{ id: "m", status: "implemented", support: true }]).ok],
    ["N/A without evidence stays quiet", checkEvidence([{ id: "n", status: "n/a", support: false }]).ok],
    ["host gap is recorded, not fatal", (() => { const r = checkEvidence([{ id: "battery_state", status: "emulated", support: true, evidence: "read-back" }]); return r.ok && r.gaps.length === 1; })()],
    ["synthetic dispatch detected", !checkNoSynthetic("el.dispatchEvent(new Event('x'))").ok],
    ["OS support:true rejected", !checkOsHonesty({ items: [{ id: "os1", scope: "os", support: true }] }, 'function osOnly(){ throw new q(E.UNSUPPORTED) } if (action === "system") { osOnly(); }').ok],
    ["dependency failure blocks", dependencyBlocked({ id: "evidence", dependsOn: ["contract"] }, [{ id: "contract", status: "FAIL" }]).blocked === true],
    ["passing dependency does not block", dependencyBlocked({ id: "evidence", dependsOn: ["contract"] }, [{ id: "contract", status: "PASS" }]).blocked === false],
  ];
  const pipeline = await runPipeline({
    runners: { contract: () => ({ ok: false, detail: "drift" }), evidence: () => ({ ok: true, detail: "should not run" }) },
  });
  checks.push(["dependent step is BLOCKED after failure", pipeline.find((r) => r.id === "evidence")?.status === "BLOCKED"]);
  checks.push(["offline live is BLOCKED, never PASS", pipeline.find((r) => r.id === "live")?.status === "BLOCKED"]);
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name] of failed) console.error(`FAIL wave4-eval self-test: ${name}`);
    return 1;
  }
  console.log(`OK wave4-eval self-test: ${checks.length} checks (evidence shapes, gaps, synthetic, OS honesty, dependency BLOCKED, offline live)`);
  return 0;
}

function parseArgv(argv) {
  const out = { offline: false, live: false, json: false, out: null, observed: null, port: 18760, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--offline") out.offline = true;
    else if (a === "--live") out.live = true;
    else if (a === "--json") out.json = true;
    else if (a === "--observed") out.observed = argv[++i];
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--out") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) { out.out = next; i++; } else out.out = DEFAULT_OUT;
    } else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

async function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/wave4-eval.mjs [--offline] [--live --observed <file>] [--json] [--out [file]] [--port 18760] [--self-test]");
    return 0;
  }
  if (args.selfTest) return selfTest();
  const matrix = JSON.parse(readFileSync(join(ROOT, MATRIX_FILE), "utf8"));
  const deviceSource = readFileSync(join(ROOT, DEVICE_FILE), "utf8");
  const runners = {
    contract: () => checkContract({ root: ROOT, matrix }),
    evidence: () => {
      const r = checkEvidence(matrix.items);
      return { ...r, detail: `${r.checked} rows, ${r.gaps.length} evidence gap(s)` };
    },
    os_honesty: () => checkOsHonesty(matrix, deviceSource),
    no_synthetic: () => checkNoSynthetic(deviceSource),
    tests: () => runTests({ root: ROOT }),
  };
  if (args.live) runners.live = makeLiveRunner({ port: args.port, observedPath: args.observed });
  const results = await runPipeline({ runners, live: args.live });
  const gaps = results.find((r) => r.id === "evidence")?.gaps ?? [];
  const live = results.find((r) => r.id === "live") ?? {};
  const failed = results.filter((r) => r.status === "FAIL").length;
  const blocked = results.filter((r) => r.status === "BLOCKED").length;
  const passed = results.filter((r) => r.status === "PASS").length;
  const mode = args.live ? "live" : "offline";
  const bridge = live.bridge ?? `ws://127.0.0.1:${args.port}`;
  const payload = { ok: failed === 0, mode, bridge, browsers: live.browsers ?? 0, steps: results, gaps, generatedAt: new Date().toISOString() };
  let written = null;
  if (args.out !== null) {
    written = resolve(ROOT, args.out || DEFAULT_OUT);
    writeFileSync(written, `${JSON.stringify(payload, null, 2)}\n`);
  }
  if (args.json) {
    console.log(JSON.stringify({ ...payload, out: written }, null, 2));
  } else {
    console.log(`WAVE-4 EVAL (${mode}) | bridge: ${bridge} | browsers: ${payload.browsers}`);
    console.log(table(results, gaps));
    console.log(`EVAL ${passed}/${results.length} PASS, ${failed} FAIL, ${blocked} BLOCKED | out: ${written ?? "not written"}`);
  }
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch((e) => {
    console.error(`ERROR wave4-eval: ${e.message}`);
    process.exitCode = 2;
  });
}
