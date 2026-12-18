#!/usr/bin/env node
// scripts/captcha-eval.mjs — strict wrapper around the live 3-target eval.
//
// The live file records evidence; this wrapper decides pass/fail. It validates
// the JSON shape, requires 3/3 targets, and refuses to print a green result for
// a partial run, a skipped step or a handoff.
//
// Usage:
//   node scripts/captcha-eval.mjs                     # run the live eval, strict
//   node scripts/captcha-eval.mjs --json bench/captcha-eval.json
//   node scripts/captcha-eval.mjs --dry-run           # validate the plan only
//   node scripts/captcha-eval.mjs --target xcaptcha-demo
//
// Exit: 0 only for pass:true (or a valid --dry-run plan).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanLines, formatReport } from "./captcha-diag.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LIVE = "test/live/captcha-demo-e2e.mjs";
const SCHEMA = "captcha-eval/1";
const TARGET_IDS = ["recaptcha-v2", "xcaptcha-demo", "login-google-xcaptcha"];

export function validatePlan(plan, expected = TARGET_IDS) {
  const problems = [];
  if (plan?.schema !== SCHEMA) problems.push(`schema=${plan?.schema ?? "missing"} (expected ${SCHEMA})`);
  if (plan?.mode !== "plan") problems.push(`mode=${plan?.mode ?? "missing"} (expected plan)`);
  const targets = Array.isArray(plan?.targets) ? plan.targets : [];
  if (targets.length !== expected.length) problems.push(`${targets.length} targets (expected ${expected.length})`);
  for (const id of expected) if (!targets.some((t) => t.id === id)) problems.push(`missing target ${id}`);
  for (const t of targets) {
    if (!/^https:\/\//.test(String(t.url ?? ""))) problems.push(`${t.id}: url is not https`);
    if (!Array.isArray(t.steps) || t.steps.length < 3) problems.push(`${t.id}: fewer than 3 steps`);
    if (!String(t.success ?? "").trim()) problems.push(`${t.id}: no success signal declared`);
  }
  if (new Set(targets.map((t) => t.id)).size !== targets.length) problems.push("duplicate target id");
  return { ok: problems.length === 0, problems };
}

export function validateEvidence(evidence) {
  const problems = [];
  if (evidence?.schema !== SCHEMA) problems.push(`schema=${evidence?.schema ?? "missing"}`);
  if (evidence?.mode !== "live") problems.push(`mode=${evidence?.mode ?? "missing"} (a plan is not evidence)`);
  const targets = Array.isArray(evidence?.targets) ? evidence.targets : [];
  if (targets.length !== TARGET_IDS.length) problems.push(`${targets.length} targets recorded (expected ${TARGET_IDS.length})`);
  for (const id of TARGET_IDS) if (!targets.some((t) => t.id === id)) problems.push(`missing target ${id}`);
  for (const t of targets) {
    if (t.status !== "pass") problems.push(`${t.id}: status=${t.status}${t.error ? ` (${t.error})` : ""}`);
    for (const s of t.steps ?? []) {
      if (s.status !== "pass") problems.push(`${t.id}.${s.step}: status=${s.status}${s.error ? ` (${s.error})` : ""}`);
      for (const [key, v] of Object.entries(s.evidence ?? {})) {
        if (!/token/i.test(key) || typeof v !== "string") continue;
        if (key === "tokenMask" && /^(?:.{0,4}\*{4}.{0,4}|\*{4})$/.test(v)) continue;
        problems.push(`${t.id}.${s.step}: evidence.${key} is not masked`);
      }
    }
  }
  const passed = targets.filter((t) => t.status === "pass").length;
  if (evidence?.summary?.pass !== true) problems.push(`summary.pass=${evidence?.summary?.pass}`);
  if (evidence?.summary?.passed !== TARGET_IDS.length) problems.push(`summary.passed=${evidence?.summary?.passed ?? "missing"} (expected 3)`);
  if (passed !== TARGET_IDS.length) problems.push(`${passed}/${targets.length} targets passed`);
  return { ok: problems.length === 0, problems, passed };
}

function runLive(args, jsonPath) {
  mkdirSync(dirname(jsonPath), { recursive: true });
  const cli = [LIVE, "--json", jsonPath, "--strict"];
  if (args.target) cli.push("--target", args.target);
  const result = spawnSync(process.execPath, cli, { cwd: ROOT, encoding: "utf8", timeout: 1200000, maxBuffer: 16 * 1024 * 1024 });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const logPath = join(dirname(jsonPath), "captcha-eval.log");
  try {
    writeFileSync(logPath, output);
  } catch {
    // A missing log directory must not hide the eval result.
  }
  return { result, output, logPath };
}

function main() {
  const argv = process.argv.slice(2);
  const args = { json: "bench/captcha-eval.json", dryRun: false, target: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = argv[++i];
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--target") {
      const t = argv[++i];
      args.target = t === "all" ? null : t;
    }
    else if (a === "--help" || a === "-h") {
      console.log("node scripts/captcha-eval.mjs [--json <path>] [--dry-run] [--target <id>]");
      return 0;
    } else throw new Error(`unknown argument: ${a}`);
  }

  if (args.dryRun) {
    const planPath = join(mkdtempSync(join(tmpdir(), "captcha-eval-")), "plan.json");
    const cli = [LIVE, "--plan", "--json", planPath];
    if (args.target) cli.push("--target", args.target);
    const r = spawnSync(process.execPath, cli, { cwd: ROOT, encoding: "utf8", timeout: 60000 });
    if (r.status !== 0 || !existsSync(planPath)) {
      console.error(`FAIL eval [E_PLAN] ${(r.stderr || r.stdout || "").trim().split("\n")[0] || "plan step failed"}`);
      return 1;
    }
    const report = validatePlan(JSON.parse(readFileSync(planPath, "utf8")), args.target ? [args.target] : TARGET_IDS);
    if (!report.ok) {
      console.error(`FAIL eval [E_PLAN_SHAPE] ${report.problems[0]}`);
      for (const p of report.problems.slice(1)) console.error(`     ${p}`);
      return 1;
    }
    console.log(`OK eval plan: ${args.target ?? "3 targets"} shape valid (offline, no Chrome)`);
    return 0;
  }

  const { result, output, logPath } = runLive(args, args.json);
  if (!existsSync(args.json)) {
    const failures = formatReport(scanLines(output.split(/\r?\n/), { max: 3 }));
    console.error(`FAIL eval [E_NO_EVIDENCE] ${failures || "live run produced no JSON"}`);
    return 1;
  }
  let evidence;
  try {
    evidence = JSON.parse(readFileSync(args.json, "utf8"));
  } catch (e) {
    console.error(`FAIL eval [E_BAD_JSON] ${e.message}`);
    return 1;
  }
  const report = validateEvidence(evidence);
  if (!report.ok) {
    console.error(`FAIL eval [E_NOT_GREEN] ${report.problems[0]}`);
    for (const p of report.problems.slice(1, 4)) console.error(`     ${p}`);
    console.error(`     evidence: ${args.json}; log: ${logPath}; diagnose: node scripts/captcha-diag.mjs --log ${logPath}`);
    return 1;
  }
  if (result.status !== 0) {
    console.error(`FAIL eval [E_CHILD_EXIT] live run exited ${result.status} despite green evidence`);
    return 1;
  }
  console.log(`PASS eval: 3/3 targets, evidence ${args.json}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR eval: ${e.message}`);
    process.exitCode = 2;
  }
}
