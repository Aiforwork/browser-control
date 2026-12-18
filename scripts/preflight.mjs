#!/usr/bin/env node
// scripts/preflight.mjs — plan + multi-source research gate before product edits.
//
// The agent plugin and the Qoder hook call this before a captcha harness edit.
// Prompt text asks for a plan and three independent sources; this file is what
// actually refuses the write.
//
// Usage:
//   node scripts/preflight.mjs --lane captcha-platform
//   node scripts/preflight.mjs --file test/live/captcha-demo-e2e.mjs
//   node scripts/preflight.mjs --json
//   node scripts/preflight.mjs --self-test
//
// Exit: 0 = preflight satisfied (or the file is not a product file),
//       1 = missing plan/sources, 2 = internal error.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PLAN_FILE = "agents/captcha/PLAN-LATEST.md";
export const RESEARCH_FILE = "agents/captcha/RESEARCH-LOG.md";
const PLAN_HEADINGS = ["Plan", "Files", "Test", "Evidence"];

export function isProductPath(path) {
  const p = String(path ?? "").replace(/\\/g, "/");
  if (p === PLAN_FILE || p === RESEARCH_FILE) return false;
  return /^(?:test\/live|lib|scripts\/captcha-|agents\/captcha\/)/.test(p);
}

export function checkPlan(text) {
  const problems = [];
  const sections = new Map();
  let current = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      current = h[1].trim();
      sections.set(current, []);
    } else if (current) {
      sections.get(current).push(line);
    }
  }
  for (const name of PLAN_HEADINGS) {
    if (!sections.has(name)) problems.push(`plan missing "## ${name}"`);
    else if (!sections.get(name).join("").trim()) problems.push(`plan section "${name}" is empty`);
  }
  if (sections.has("Files") && !/[/\\][\w.-]+|[\w-]+\.(?:mjs|js|md|json)/.test(sections.get("Files").join("\n"))) {
    problems.push("plan Files section names no path");
  }
  return { ok: problems.length === 0, problems };
}

export function checkResearch(text) {
  const urls = [...String(text ?? "").matchAll(/https?:\/\/[^\s)>\]"']+/g)].map((m) => m[0].replace(/[.,;]+$/, ""));
  const unique = [...new Set(urls)];
  const has = (re) => unique.some((u) => re.test(u));
  const problems = [];
  if (unique.length < 3) problems.push(`research has ${unique.length} source(s); need 3`);
  if (!has(/https?:\/\/(?:www\.)?github\.com\//i)) problems.push("research needs a GitHub project source");
  if (!has(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i)) problems.push("research needs an X/Twitter source");
  if (!has(/developer\.mozilla\.org|developer\.chrome\.com|chromedevtools\.github\.io|stackoverflow\.com|web\.dev/i)) {
    problems.push("research needs a programming reference (MDN, Chrome DevTools, Stack Overflow)");
  }
  return { ok: problems.length === 0, problems, sources: unique };
}

export function runPreflight({ root = ROOT, file = null } = {}) {
  const problems = [];
  if (file && !isProductPath(file)) return { ok: true, skipped: true, problems, file };
  const planPath = join(root, PLAN_FILE);
  const researchPath = join(root, RESEARCH_FILE);
  if (!existsSync(planPath)) problems.push(`missing ${PLAN_FILE}`);
  else problems.push(...checkPlan(readFileSync(planPath, "utf8")).problems.map((p) => `${PLAN_FILE}: ${p}`));
  if (!existsSync(researchPath)) problems.push(`missing ${RESEARCH_FILE}`);
  else problems.push(...checkResearch(readFileSync(researchPath, "utf8")).problems.map((p) => `${RESEARCH_FILE}: ${p}`));
  return { ok: problems.length === 0, skipped: false, problems, file: file ? relative(root, join(root, file)) : null };
}

function selfTest() {
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL preflight self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const ok = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const goodPlan = `## Plan\nfix panel pacing\n## Files\ntest/live/captcha-demo-e2e.mjs\n## Test\nnode --test\n## Evidence\nbench/x.json\n`;
  check("complete plan passes", () => ok(checkPlan(goodPlan).ok, checkPlan(goodPlan).problems.join("; ")));
  check("missing heading fails", () => ok(!checkPlan("## Plan\nx\n").ok, "empty plan passed"));
  check("empty section fails", () => ok(!checkPlan(goodPlan.replace("fix panel pacing", "")).ok, "empty section passed"));
  const goodResearch = [
    "https://github.com/some/project",
    "https://x.com/someone/status/123",
    "https://developer.mozilla.org/en-US/docs/Web/API/",
  ].join("\n");
  check("three-source research passes", () => ok(checkResearch(goodResearch).ok, checkResearch(goodResearch).problems.join("; ")));
  check("github-only research fails", () => ok(!checkResearch("https://github.com/a/b\nhttps://github.com/c/d\nhttps://github.com/e/f").ok, "github-only passed"));
  check("product path detected", () => ok(isProductPath("test/live/captcha-demo-e2e.mjs") && !isProductPath("docs/captcha/EVAL.md"), "path classification wrong"));
  check("non-product file skips", () => ok(runPreflight({ file: "docs/captcha/EVAL.md" }).skipped === true, "skip lost"));
  if (process.exitCode) return;
  console.log(`OK preflight self-test: ${checks.length} checks (plan headings, 3 sources incl. GitHub/X/docs, path scope)`);
}

function main() {
  const argv = process.argv.slice(2);
  const args = { json: false, file: null, lane: null, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file") args.file = argv[++i];
    else if (a === "--lane") args.lane = argv[++i];
    else if (a === "--json") args.json = true;
    else if (a === "--self-test") args.selfTest = true;
    else if (a === "--help" || a === "-h") {
      console.log("node scripts/preflight.mjs [--file <path>] [--lane <id>] [--json] [--self-test]");
      return 0;
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const report = runPreflight({ file: args.file });
  if (args.json) console.log(JSON.stringify({ ...report, lane: args.lane }, null, 2));
  else if (report.ok) console.log(`OK preflight${report.skipped ? " (not a product file)" : ""}`);
  else for (const p of report.problems) console.error(`FAIL preflight: ${p}`);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR preflight: ${e.message}`);
    process.exitCode = 2;
  }
}
