#!/usr/bin/env node
// scripts/evidence-audit.mjs — transparent multi-step audit of captcha-eval/1.
//
// captcha-eval decides pass/fail; this tool explains the run step by step and
// refuses evidence that is green on paper but hollow in practice: a missing
// duration, an unmasked token, a third attempt, an unpinned browser, a step
// that reported handoff, or a base64 blob pasted into evidence.
//
// Usage:
//   node scripts/evidence-audit.mjs --evidence bench/captcha-eval.json
//   node scripts/evidence-audit.mjs --evidence run.json --log bench/captcha-eval.log --all
//   node scripts/evidence-audit.mjs --evidence run.json --targets xcaptcha-demo --json
//   node scripts/evidence-audit.mjs --self-test
//
// Exit: 0 = every requested target passes with no flags; 1 = failure/flag;
//       2 = internal error.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findSecret } from "./agent-policy.mjs";
import { scanLines } from "./captcha-diag.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SCHEMA = "captcha-eval/1";
const DEFAULT_TARGETS = ["recaptcha-v2", "xcaptcha-demo", "login-google-xcaptcha"];
const MASK = /^(?:.{0,4}\*{4}.{0,4}|\*{4})$/;
const FORBIDDEN_EVIDENCE_KEY = /(?:cookie|password|passwd|secret|api[_-]?key|authorization|bearer)/i;
const BLOB_KEY = /(?:base64|screenshot|png|image)/i;

export function auditEvidence(evidence, { targets = DEFAULT_TARGETS, pinned = null, logText = null } = {}) {
  const flags = [];
  const add = (code, where, message) => flags.push({ code, where, message });
  if (evidence?.schema !== SCHEMA) add("E_SCHEMA", "-", `schema=${evidence?.schema ?? "missing"} (expected ${SCHEMA})`);
  if (evidence?.mode !== "live") add("E_NOT_LIVE", "-", `mode=${evidence?.mode ?? "missing"} (a plan is not evidence)`);
  if (pinned && evidence?.browser && evidence.browser !== pinned) {
    add("E_BROWSER_MISMATCH", "-", `evidence browser ${evidence.browser} != pinned ${pinned}`);
  }
  if (pinned && !evidence?.browser) add("E_BROWSER_UNPINNED", "-", "evidence has no browser id");
  const list = Array.isArray(evidence?.targets) ? evidence.targets : [];
  for (const id of targets) if (!list.some((t) => t.target === id || t.id === id)) add("E_TARGET_MISSING", id, "target not recorded");
  const seen = new Set();
  for (const t of list) {
    const id = t.target ?? t.id ?? "-";
    if (seen.has(id)) add("E_TARGET_DUPLICATE", id, "target recorded twice");
    seen.add(id);
    if (!/^https:\/\//.test(String(t.url ?? ""))) add("E_URL", id, "url is not https");
    if (t.status !== "pass") add("E_TARGET_STATUS", id, `status=${t.status}${t.error ? ` (${t.error})` : ""}`);
    const attempt = Number(t.attempt ?? 1);
    if (!Number.isInteger(attempt) || attempt < 1) add("E_ATTEMPT", id, `attempt=${t.attempt}`);
    else if (attempt > 2) add("E_ATTEMPT_LIMIT", id, `${attempt} attempts (limit 2)`);
    else if (attempt === 2) add("W_RETRIED", id, "passed on the second attempt");
    const steps = Array.isArray(t.steps) ? t.steps : [];
    if (!steps.length) add("E_STEPLESS", id, "target has no steps");
    const names = new Set();
    let sum = 0;
    let lastStart = 0;
    for (const s of steps) {
      const where = `${id}.${s.step ?? "?"}`;
      if (names.has(s.step)) add("E_STEP_DUPLICATE", where, "duplicate step name");
      names.add(s.step);
      if (s.status !== "pass") add("E_STEP_STATUS", where, `status=${s.status}${s.error ? ` (${s.error})` : ""}`);
      if (!Number.isFinite(Number(s.durationMs)) || Number(s.durationMs) < 0) add("E_STEP_NO_MS", where, "durationMs missing or negative");
      else sum += Number(s.durationMs);
      const started = Date.parse(String(s.startedAt ?? ""));
      if (!Number.isFinite(started)) add("E_STEP_NO_START", where, "startedAt is not ISO time");
      else if (started < lastStart) add("E_STEP_ORDER", where, "startedAt goes backwards");
      lastStart = Math.max(lastStart, started);
      for (const [key, value] of Object.entries(s.evidence ?? {})) {
        if (typeof value !== "string") continue;
        if (/token/i.test(key) && key !== "tokenMask" && !MASK.test(value)) add("E_TOKEN_UNMASKED", where, `evidence.${key} is not masked`);
        if (key === "tokenMask" && !MASK.test(value)) add("E_TOKEN_MASK", where, `tokenMask=${value.slice(0, 12)}`);
        if (FORBIDDEN_EVIDENCE_KEY.test(key)) add("E_EVIDENCE_SECRET", where, `evidence.${key} looks secret`);
        if (BLOB_KEY.test(key) && value.length > 200) add("E_EVIDENCE_BLOB", where, `evidence.${key} is a ${value.length}-char blob`);
      }
    }
    const total = Number(evidence?.durationMs ?? 0);
    if (total > 0 && sum > total * 1.2) add("E_TIME_OVERFLOW", id, `steps ${sum}ms exceed run ${total}ms`);
  }
  if (logText) {
    const report = scanLines(String(logText).split(/\r?\n/), { max: 5 });
    if (report.matched) add("W_LOG_FAILURES", "log", `${report.matched} failure line(s) in the run log`);
  }
  const green = list.filter((t) => t.status === "pass").length;
  if (evidence?.summary?.pass !== true) add("E_SUMMARY", "-", `summary.pass=${evidence?.summary?.pass}`);
  if (green !== targets.length) add("E_GREEN_COUNT", "-", `${green}/${targets.length} targets passed`);
  const hard = flags.filter((f) => f.code.startsWith("E_"));
  return { ok: hard.length === 0 && flags.length === 0, hard: hard.length, flags, targets: list, green, expected: targets.length };
}

export function formatAudit(report, { all = false } = {}) {
  const lines = [];
  for (const t of report.targets) {
    const id = t.target ?? t.id ?? "-";
    const steps = Array.isArray(t.steps) ? t.steps : [];
    const time = steps.reduce((n, s) => n + (Number(s.durationMs) || 0), 0);
    lines.push(`${String(id).padEnd(24)} ${String(t.status).padEnd(7)} attempt ${t.attempt ?? 1}  ${steps.length} steps  ${time}ms`);
    for (const s of steps) {
      const bad = s.status !== "pass" || report.flags.some((f) => f.where === `${id}.${s.step}`);
      if (!all && !bad) continue;
      lines.push(`  ${bad ? "!" : " "} ${String(s.step).padEnd(22)} ${String(s.status).padEnd(7)} ${s.durationMs ?? "?"}ms${s.error ? `  ${s.error.slice(0, 80)}` : ""}`);
    }
  }
  for (const f of report.flags) lines.push(`FLAG [${f.code}] ${f.where}: ${f.message}`);
  lines.push(report.ok ? `PASS audit: ${report.green}/${report.expected} targets, 0 flags` : `FAIL audit: ${report.green}/${report.expected} targets, ${report.hard} error flag(s), ${report.flags.length} total`);
  return lines.join("\n");
}

function selfTest() {
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL audit self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const ok = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const step = (name, extra = {}) => ({ target: "x", step: name, status: "pass", startedAt: "2026-10-31T00:00:00.000Z", durationMs: 10, evidence: {}, error: null, ...extra });
  const good = {
    schema: SCHEMA,
    mode: "live",
    browser: "oc123",
    durationMs: 100,
    summary: { pass: true, passed: 1 },
    targets: [{ target: "x", url: "https://example.com", status: "pass", attempt: 1, steps: [step("a"), step("b")] }],
  };
  check("green evidence passes", () => {
    const r = auditEvidence(good, { targets: ["x"], pinned: "oc123" });
    ok(r.ok, JSON.stringify(r.flags));
  });
  check("missing duration is caught", () => {
    const bad = structuredClone(good);
    delete bad.targets[0].steps[0].durationMs;
    ok(auditEvidence(bad, { targets: ["x"] }).flags.some((f) => f.code === "E_STEP_NO_MS"), "missing ms passed");
  });
  check("unmasked token is caught", () => {
    const bad = structuredClone(good);
    bad.targets[0].steps[0].evidence = { token: ["secret", "token", "value"].join("-") };
    ok(auditEvidence(bad, { targets: ["x"] }).flags.some((f) => f.code === "E_TOKEN_UNMASKED"), "token passed");
  });
  check("masked token is accepted", () => {
    const fine = structuredClone(good);
    fine.targets[0].steps[0].evidence = { tokenPresent: true, tokenMask: "abcd****" };
    ok(auditEvidence(fine, { targets: ["x"] }).ok, JSON.stringify(auditEvidence(fine, { targets: ["x"] }).flags));
  });
  check("third attempt is caught", () => {
    const bad = structuredClone(good);
    bad.targets[0].attempt = 3;
    ok(auditEvidence(bad, { targets: ["x"] }).flags.some((f) => f.code === "E_ATTEMPT_LIMIT"), "attempt 3 passed");
  });
  check("browser mismatch is caught", () => {
    ok(auditEvidence(good, { targets: ["x"], pinned: "oc999" }).flags.some((f) => f.code === "E_BROWSER_MISMATCH"), "mismatch passed");
  });
  check("handoff step is caught", () => {
    const bad = structuredClone(good);
    bad.targets[0].steps[1].status = "handoff";
    bad.targets[0].status = "handoff";
    ok(auditEvidence(bad, { targets: ["x"] }).flags.some((f) => f.code === "E_STEP_STATUS"), "handoff passed");
  });
  check("log failures are surfaced", () => {
    ok(auditEvidence(good, { targets: ["x"], logText: "ok\nFAIL x step b\n" }).flags.some((f) => f.code === "W_LOG_FAILURES"), "log ignored");
  });
  if (process.exitCode) return;
  console.log(`OK audit self-test: ${checks.length} checks (green, ms, token mask, attempts, browser pin, handoff, log)`);
}

function main() {
  const argv = process.argv.slice(2);
  const args = { evidence: null, log: null, targets: null, pinned: process.env.OPENCODE_CHROME_BROWSER || null, json: false, all: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--evidence") args.evidence = argv[++i];
    else if (a === "--log") args.log = argv[++i];
    else if (a === "--targets") args.targets = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--browser") args.pinned = argv[++i];
    else if (a === "--json") args.json = true;
    else if (a === "--all") args.all = true;
    else if (a === "--self-test") args.selfTest = true;
    else if (a === "--help" || a === "-h") {
      console.log("node scripts/evidence-audit.mjs --evidence <json> [--log <log>] [--targets a,b] [--browser <id>] [--all] [--json] [--self-test]");
      return 0;
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  if (!args.evidence || !existsSync(args.evidence)) {
    console.error("FAIL audit [E_NO_EVIDENCE] pass --evidence <captcha-eval/1 json>");
    return 1;
  }
  const evidence = JSON.parse(readFileSync(args.evidence, "utf8"));
  const logText = args.log && existsSync(args.log) ? readFileSync(args.log, "utf8") : null;
  const report = auditEvidence(evidence, { targets: args.targets ?? DEFAULT_TARGETS, pinned: args.pinned, logText });
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatAudit(report, { all: args.all }));
  return report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR audit: ${e.message}`);
    process.exitCode = 2;
  }
}
