#!/usr/bin/env node
// scripts/human-eval.mjs — strict wrapper for the human-like interaction eval.
//
// Runs test/live/human-interaction.mjs and exits 0 only when all eight human
// groups (A-H) pass on the real browser. A skip is a failure, a pass without an
// observed page signal is a failure, and a missing group is a failure. The
// evidence is written to bench/human-eval.json atomically.
//
// Usage:
//   node scripts/human-eval.mjs --target all
//   node scripts/human-eval.mjs --target human
//   node scripts/human-eval.mjs --results path/to/run.json --out bench/human-eval.json
//   node scripts/human-eval.mjs --self-test
//
// Exit: 0 = 8/8 groups pass, 1 = eval failure/usage, 2 = internal error.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIVE = join(ROOT, "test", "live", "human-interaction.mjs");
export const GROUPS = ["A", "B", "C", "D", "E", "F", "G", "H"];
export const REQUIRED_FIELDS = ["target", "group", "step", "status", "startedAt", "durationMs", "attempt", "evidence", "error"];
// Fixed step ids from docs/human/EVAL.md. A group is not done because one
// step passed; every required step must be recorded at least once.
export const REQUIRED_STEPS = {
  A: ["A1-hover-tooltip", "A2-click-variants", "A3-middle-click-tab", "A4-drag-and-drop", "A5-select-and-out", "A6-blur-validation"],
  B: ["B1-wheel-5-steps", "B2-dwell-backtrack", "B3-scroll-into-view", "B4-page-down-up", "B5-horizontal-overscroll"],
  C: ["C1-type-typos", "C2-copy-paste", "C3-undo-redo", "C4-tab-enter", "C5-autocomplete-key-up"],
  D: ["D1-focus-fill", "D2-blur-validate", "D3-toggle-radio", "D4-date-slider", "D5-file-upload", "D6-submit-reset"],
  E: ["E1-navigate-back-forward", "E2-reload", "E3-tab-lifecycle", "E4-download", "E5-print-pdf"],
  F: ["F1-touch-tap-double", "F2-long-press", "F3-swipe-fling", "F4-pinch", "F5-rotate"],
  G: ["G1-play-pause", "G2-seek-volume", "G3-fullscreen", "G4-zoom-screenshot", "G5-copy-dwell"],
  H: ["H1-bezier-path", "H2-overshoot-correct", "H3-variable-typing", "H4-think-pause", "H5-focus-switching", "H6-resize-activate"],
};
const REQUIRED = Object.values(REQUIRED_STEPS).flat();
// Actions that move or inspect the live page on the user's behalf. Each pass
// must name the transport it used; a step that only reports "no exception"
// cannot name one and is rejected.
export const HUMAN_ACTIONS = new Set([
  "hover", "mouse_move", "click", "drag", "drag_and_drop", "select_text", "mouse_out",
  "scroll", "page_scroll", "scroll_into_view", "type", "press_key", "hotkey",
  "key_down", "key_up", "copy", "paste", "undo", "redo", "focus", "blur", "validate",
  "toggle", "radio", "date", "slider", "upload_file", "media", "navigate",
  "navigate_back", "navigate_forward", "navigate_reload", "tabs_open", "tabs_activate",
  "tabs_close", "downloads", "pdf", "screenshot", "resize_window", "activate_window",
]);
export const HUMAN_VIAS = new Set(["cdp", "dom", "touch"]);
const DROP_KEY = /^(?:token|tokenValue|cookie|cookies|authorization|password|passwd|secret|apiKey|credential|email)$/i;

// Last line of defence: the runner already avoids secrets, but a replayed or
// hand-written result must never land a credential in bench/human-eval.json.
export function sanitize(value, key = "") {
  if (Array.isArray(value)) return value.map((v) => sanitize(v));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (DROP_KEY.test(k)) continue;
      out[k] = sanitize(v, k);
    }
    return out;
  }
  if (typeof value === "string") {
    return value
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer <redacted>")
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g, "<jwt>")
      .replace(/\bAKIA[0-9A-Z]{16}\b/g, "<aws-key>")
      .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "<key>");
  }
  return value;
}

export function writeAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// ------------------------------------------------------------------ validate
export function validateRun(run, target = "human") {
  const errors = [];
  const bad = (code, message, step = null) => errors.push({ code, message, step });
  if (!run || typeof run !== "object") return { ok: false, errors: [{ code: "E_RESULT", message: "result is not an object", step: null }], groups: {}, steps: 0 };
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const groups = Object.fromEntries(GROUPS.map((g) => [g, "missing"]));
  const seen = new Set();
  if (!steps.length) bad("E_NO_STEPS", "runner produced no steps");
  for (const s of steps) {
    if (typeof s?.step === "string") seen.add(s.step);
    for (const field of REQUIRED_FIELDS) {
      if (!(field in (s ?? {}))) bad("E_SCHEMA_STEP", `${s?.step ?? "?"}: missing ${field}`, s?.step ?? null);
    }
    const status = String(s?.status ?? "");
    if (status === "skip") bad("E_SKIP", `${s.step}: skip is a failure`, s.step);
    else if (/handoff|blocked|partial/i.test(status)) bad("E_HANDOFF", `${s.step}: ${status} is a failure, never a pass`, s.step);
    else if (!["pass", "fail"].includes(status)) bad("E_STATUS_UNKNOWN", `${s.step}: unknown status "${status}"`, s.step);
    else if (status === "fail") bad(s?.error?.code ?? "E_STEP_FAILED", `${s?.step ?? "?"}: ${s?.error?.message ?? "step failed"}`, s?.step ?? null);
    else {
      const ev = s.evidence;
      if (!ev || typeof ev !== "object" || !Object.keys(ev).length) bad("E_NO_EVIDENCE", `${s.step}: pass without evidence`, s.step);
      else if (typeof ev.signal !== "string" || ev.signal.length < 2) bad("E_NO_SIGNAL", `${s.step}: evidence.signal missing`, s.step);
      else if (ev.observed === undefined || ev.observed === null) bad("E_NO_SIGNAL", `${s.step}: evidence.observed missing`, s.step);
      else if (GROUPS.includes(s.group) && HUMAN_ACTIONS.has(s.action) && !HUMAN_VIAS.has(String(ev.via))) {
        bad("E_NO_VIA", `${s.step}: evidence.via must be cdp|dom|touch`, s.step);
      } else if (GROUPS.includes(s.group) && ev.via === "dom" && !(typeof ev.fallbackReason === "string" && ev.fallbackReason.trim().length >= 8)) {
        bad("E_NO_FALLBACK_REASON", `${s.step}: via=dom needs evidence.fallbackReason`, s.step);
      }
    }
    if (typeof s?.durationMs !== "number" || !Number.isFinite(s.durationMs) || s.durationMs < 0) {
      bad("E_SCHEMA_STEP", `${s?.step ?? "?"}: durationMs is not a measured number`, s?.step ?? null);
    }
    if (Number.isNaN(Date.parse(String(s?.startedAt)))) bad("E_SCHEMA_STEP", `${s?.step ?? "?"}: startedAt is not ISO time`, s?.step ?? null);
    if (s?.group && GROUPS.includes(s.group)) {
      if (groups[s.group] !== "fail") groups[s.group] = s.status === "pass" ? "pass" : "fail";
    }
  }
  for (const g of GROUPS) if (groups[g] === "missing") bad("E_GROUP_MISSING", `group ${g} has no step`);
  for (const step of REQUIRED) if (!seen.has(step)) bad("E_STEP_MISSING", `required step ${step} was not recorded`, step);
  if (!(Number(run.mcp?.toolCount) > 0)) bad("E_SCHEMA_UNPROVEN", "capabilities tool count missing; schema was not asserted");
  if (Array.isArray(run.targets) && !run.targets.includes(target)) bad("E_TARGET_MISSING", `results do not include target ${target}`);
  return { ok: errors.length === 0, errors, groups, steps: steps.length, target };
}

export function formatFailure(error, { target = "human", log = null } = {}) {
  const where = error.step ? `${target}/${error.step}` : `${target}/run`;
  const message = String(error.message ?? "").replace(/\s+/g, " ").slice(0, 220);
  const next = "fix the failing step, then re-run node scripts/human-eval.mjs --target all";
  return `FAIL human-eval [${error.code}] ${where}: ${message} | next: ${next}${log ? ` (log: ${log})` : ""}`;
}

function resultRecord(run, result, source) {
  const steps = Array.isArray(run?.steps) ? run.steps : [];
  return sanitize({
    schemaVersion: 1,
    runId: run?.runId ?? new Date().toISOString().replace(/[:.]/g, "-"),
    startedAt: run?.startedAt ?? null,
    finishedAt: new Date().toISOString(),
    ok: result.ok,
    target: result.target,
    requiredGroups: GROUPS,
    groups: result.groups,
    totals: {
      groups: Object.values(result.groups).filter((v) => v === "pass").length,
      steps: steps.length,
      pass: steps.filter((s) => s.status === "pass").length,
      fail: steps.filter((s) => s.status === "fail").length,
      skip: steps.filter((s) => s.status === "skip").length,
    },
    mcp: run?.mcp ?? null,
    browser: run?.browser ?? null,
    errors: result.errors,
    source,
    steps,
  });
}

// ----------------------------------------------------------------------- CLI
export function parseArgs(argv) {
  const out = { target: "all", results: null, out: "bench/human-eval.json", log: "bench/human-eval.log", json: false, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--target") out.target = argv[++i];
    else if (a === "--results") out.results = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--log") out.log = argv[++i];
    else if (a === "--json") out.json = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!["human", "all"].includes(out.target)) throw new Error("--target must be human|all (captcha is a separate program)");
  return out;
}

function runLive(args) {
  const resultFile = join(tmpdir(), `human-eval-result-${process.pid}-${Date.now()}.json`);
  const liveArgs = [LIVE, "--target", args.target === "all" ? "human" : args.target, "--json", resultFile];
  const proc = spawnSync(process.execPath, liveArgs, { cwd: ROOT, encoding: "utf8", timeout: 20 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  const log = `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
  mkdirSync(dirname(resolve(args.log)), { recursive: true });
  writeFileSync(resolve(args.log), log);
  try {
    if (proc.error) return { run: null, error: proc.error, log };
    if (!existsSync(resultFile)) return { run: null, error: new Error(`runner exited ${proc.status} without a result file`), log };
    return { run: JSON.parse(readFileSync(resultFile, "utf8")), error: null, log };
  } finally {
    rmSync(resultFile, { force: true });
  }
}

function syntheticFailure(error) {
  return {
    schemaVersion: 1,
    runId: new Date().toISOString().replace(/[:.]/g, "-"),
    startedAt: new Date().toISOString(),
    targets: ["human"],
    mcp: { toolCount: 0, checkedActions: [] },
    steps: [{
      target: "human", group: "setup", step: "runner", action: "runner", status: "fail",
      startedAt: new Date().toISOString(), durationMs: 0, attempt: 1, evidence: null,
      error: { code: "E_RUNNER", message: String(error.message).slice(0, 300) },
    }],
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/human-eval.mjs [--target human|all] [--results <json>] [--out bench/human-eval.json] [--log <file>] [--self-test]");
    return 0;
  }
  if (args.selfTest) return selfTest();
  let run;
  if (args.results) {
    run = JSON.parse(readFileSync(resolve(args.results), "utf8"));
  } else {
    const live = runLive(args);
    run = live.run ?? syntheticFailure(live.error);
  }
  const result = validateRun(run, "human");
  const record = resultRecord(run, result, {
    runner: "test/live/human-interaction.mjs",
    command: "node test/live/human-interaction.mjs --target human",
    log: args.log,
  });
  writeAtomic(resolve(args.out), record);
  if (args.json) console.log(JSON.stringify({ ok: result.ok, groups: result.groups, totals: record.totals, errors: result.errors }, null, 2));
  if (result.ok) {
    console.log(`OK human-eval: 8/8 groups, ${result.steps} steps (${args.out})`);
    return 0;
  }
  console.error(formatFailure(result.errors[0], { target: "human", log: args.log }));
  return 1;
}

// ------------------------------------------------------------------ self-test
function goodRun() {
  const steps = [{ target: "human", group: "setup", step: "open-fixture", action: "tabs_open", status: "pass", startedAt: new Date().toISOString(), durationMs: 12, attempt: 1, evidence: { signal: "fixture-loaded", observed: "human-eval", via: "dom" }, error: null }];
  for (const g of GROUPS) {
    for (const name of REQUIRED_STEPS[g]) {
      steps.push({ target: "human", group: g, step: name, action: "click", status: "pass", startedAt: new Date().toISOString(), durationMs: 5, attempt: 1, evidence: { signal: `${name}-observed`, observed: true, via: "cdp" }, error: null });
    }
  }
  return { schemaVersion: 1, runId: "self-test", startedAt: new Date().toISOString(), targets: ["human"], mcp: { toolCount: 47, checkedActions: ["click"] }, browser: { id: "oc-test", version: "v2.39.18" }, steps };
}

function selfTest() {
  const checks = [];
  const check = (name, fn) => {
    try { fn(); checks.push(name); } catch (e) { console.error(`FAIL human-eval self-test: ${name}: ${e.message}`); process.exitCode = 1; }
  };
  const expectCode = (result, code) => {
    if (result.ok) throw new Error(`expected ${code}, got pass`);
    if (!result.errors.some((e) => e.code === code)) throw new Error(`expected ${code}, got ${result.errors.map((e) => e.code).join(",")}`);
  };
  const tmp = join(tmpdir(), `human-eval-selftest-${process.pid}`);
  mkdirSync(tmp, { recursive: true });
  try {
    check("8/8 groups pass", () => { const r = validateRun(goodRun()); if (!r.ok) throw new Error(r.errors.map((e) => e.code).join(",")); });
    check("skip is a failure", () => { const run = goodRun(); run.steps[3].status = "skip"; expectCode(validateRun(run), "E_SKIP"); });
    check("missing evidence rejected", () => { const run = goodRun(); run.steps[2].evidence = null; expectCode(validateRun(run), "E_NO_EVIDENCE"); });
    check("missing observed signal rejected", () => { const run = goodRun(); delete run.steps[2].evidence.observed; expectCode(validateRun(run), "E_NO_SIGNAL"); });
    check("missing group rejected", () => { const run = goodRun(); run.steps = run.steps.filter((s) => s.group !== "H"); expectCode(validateRun(run), "E_GROUP_MISSING"); });
    check("failed step uses its code", () => {
      const run = goodRun();
      run.steps[2] = { ...run.steps[2], status: "fail", evidence: null, error: { code: "E_NO_DWELL", message: "dwell not observed" } };
      const r = validateRun(run);
      expectCode(r, "E_NO_DWELL");
      if (r.groups.A !== "fail") throw new Error(`group A=${r.groups.A}`);
    });
    check("missing via rejected", () => { const run = goodRun(); delete run.steps[2].evidence.via; expectCode(validateRun(run), "E_NO_VIA"); });
    check("unknown via rejected", () => { const run = goodRun(); run.steps[2].evidence.via = "robot"; expectCode(validateRun(run), "E_NO_VIA"); });
    check("handoff is never a pass", () => { const run = goodRun(); run.steps[4].status = "handoff"; expectCode(validateRun(run), "E_HANDOFF"); });
    check("unknown status rejected", () => { const run = goodRun(); run.steps[4].status = "maybe"; expectCode(validateRun(run), "E_STATUS_UNKNOWN"); });
    check("missing required step rejected", () => {
      const run = goodRun();
      run.steps = run.steps.filter((s) => s.step !== "A2-click-variants");
      expectCode(validateRun(run), "E_STEP_MISSING");
    });
    check("schema not assumed", () => { const run = goodRun(); run.mcp = { toolCount: 0 }; expectCode(validateRun(run), "E_SCHEMA_UNPROVEN"); });
    check("secrets are dropped and headers redacted", () => {
      const raw = sanitize({ token: "raw-token-value", apiKey: ["api-key-value", "123456"].join(""), password: "p", nested: { authorization: "Bearer abcdefghijkl" } });
      const text = JSON.stringify(raw);
      if (text.includes("raw-token-value") || text.includes("api-key-value") || text.includes("Bearer abcdef") || text.includes("password")) throw new Error(text);
    });
    check("atomic write leaves no temp file", () => {
      const file = join(tmp, "atomic.json");
      writeAtomic(file, { ok: true });
      if (!JSON.parse(readFileSync(file, "utf8")).ok) throw new Error("bad json");
      if (readdirSync(tmp).some((n) => n.includes(".tmp-"))) throw new Error("temp file left behind");
    });
    const goodFile = join(tmp, "good.json");
    const badFile = join(tmp, "bad.json");
    const outFile = join(tmp, "out.json");
    writeFileSync(goodFile, JSON.stringify(goodRun()));
    const bad = goodRun();
    bad.steps[5].status = "skip";
    writeFileSync(badFile, JSON.stringify(bad));
    const spawnSelf = (file) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--target", "human", "--results", file, "--out", outFile, "--log", join(tmp, "run.log")], { encoding: "utf8" });
    check("passing result exits 0", () => {
      const r = spawnSelf(goodFile);
      if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr}`);
      if (!JSON.parse(readFileSync(outFile, "utf8")).ok) throw new Error("output not ok");
    });
    check("forced failure exits 1 with one line", () => {
      const r = spawnSelf(badFile);
      if (r.status !== 1) throw new Error(`exit ${r.status}`);
      const lines = String(r.stderr || "").trim().split(/\r?\n/).filter(Boolean);
      if (lines.length !== 1 || !lines[0].startsWith("FAIL human-eval [")) throw new Error(JSON.stringify(lines));
    });
    check("out-of-scope target rejected", () => {
      let threw = false;
      try { parseArgs(["--target", "login"]); } catch { threw = true; }
      if (!threw) throw new Error("login target accepted");
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (process.exitCode) return 1;
  console.log(`OK human-eval self-test: ${checks.length} checks (8/8 groups, skip=fail, evidence, schema, masking, atomic write, exit codes)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR human-eval: ${e.message}`);
    process.exitCode = 2;
  }
}
