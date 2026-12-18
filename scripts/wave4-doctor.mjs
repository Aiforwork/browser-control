#!/usr/bin/env node
// scripts/wave4-doctor.mjs — contract drift check for the wave-4 program.
//
// Offline only. Answers: are the five lanes real, are the agent cards real,
// does a plan stay inside its lane, are the hooks wired, is the roster in sync.
//
// Usage:
//   node scripts/wave4-doctor.mjs --offline
//   node scripts/wave4-doctor.mjs --lane wave4-tooling --plan plan.txt
//   node scripts/wave4-doctor.mjs --json
//   node scripts/wave4-doctor.mjs --self-test
//
// Exit: 0 = ok, 1 = contract drift, 2 = usage/IO.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isUnsafePath, matchGlob, normalizePath } from "./program-guard.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const REQUIRED_LANES = ["wave4-research", "wave4-tooling", "wave4-device", "wave4-mcp", "wave4-verify"];
const matchesAny = (patterns, path) => (patterns ?? []).some((p) => matchGlob(p, path));
const PATH_RE = /^(?:\.githooks\/|\.opencode\/|lib\/|mcp\/|test\/|scripts\/|docs\/|agents\/|program\/|skills\/|manifest\.json$|package\.json$|README\.md$)/;

export function checkPolicy(policy) {
  const problems = [];
  const add = (code, message, hint) => problems.push({ code, message, hint });
  for (const id of REQUIRED_LANES) {
    const lane = (policy.lanes ?? []).find((l) => l.id === id);
    if (!lane) {
      add("E_LANE_MISSING", `lane ${id} is missing`, "add it to program/lanes.json with allowed, forbidden and test_owner");
      continue;
    }
    const captcha = (lane.allowed ?? []).filter((p) => matchGlob(p, "lib/captcha/solver.js") || matchGlob(p, "lib/captcha/index.mjs"));
    if (captcha.length) {
      add("E_LANE_CAPTCHA", `lane ${id} allows lib/captcha via ${captcha.join(", ")}`, "remove the pattern; captcha code is off-limits to every wave4 lane");
    }
  }
  if (!(policy.global_deny ?? []).some((p) => normalizePath(p) === "lib/captcha/**")) {
    add("E_GLOBAL_DENY", "global_deny no longer contains lib/captcha/**", "restore it; never remove an existing deny");
  }
  if (policy.branch_hints?.["integration/wave-4"] !== "wave4-tooling") {
    add("E_BRANCH_HINT", 'branch_hints["integration/wave-4"] must be wave4-tooling', "the integration branch still needs an explicit lane (--lane or AGENT_LANE)");
  }
  return { ok: problems.length === 0, problems };
}

// Accepts a fenced `Files:` block or a bullet list after `Files:`. Stops at the
// next `Key:` line so `Steps:` and `Evidence:` prose cannot smuggle in paths.
export function parsePlanFiles(planText) {
  const text = String(planText ?? "").replace(/\r?\n/g, "\n");
  const head = /^[ \t]*Files:[ \t]*(.*)$/im.exec(text);
  if (!head) return [];
  const lines = [head[1]];
  for (const line of text.slice(head.index + head[0].length).split("\n")) {
    if (/^[ \t]*[A-Z][A-Za-z ]*:[ \t]*/.test(line)) break;
    if (!line.trim()) {
      if (lines.some((l) => l.trim())) break;
      continue;
    }
    lines.push(line);
  }
  const files = [];
  for (const line of lines) {
    if (/^[ \t]*```/.test(line)) continue;
    for (const raw of line.split(/[,\s]+/)) {
      // Strip bullet/numbering markers only, so dot-directories (.githooks/) survive.
      const token = raw
        .replace(/[`"'[\];]/g, "")
        .replace(/[.)]+$/, "")
        .replace(/^[-*]+/, "")
        .replace(/^\d+[.)]/, "")
        .trim();
      if (PATH_RE.test(token)) files.push(token);
    }
  }
  return [...new Set(files)];
}

export function checkPlanText(policy, laneId, planText) {
  const problems = [];
  const add = (code, path, message, hint) => problems.push({ code, path, message, hint });
  const lane = (policy.lanes ?? []).find((l) => l.id === laneId);
  if (!lane) {
    add("E_LANE_UNKNOWN", "-", `unknown lane "${laneId}"`, `use one of: ${(policy.lanes ?? []).map((l) => l.id).join(", ")}`);
    return { ok: false, lane: laneId, files: [], problems };
  }
  const files = parsePlanFiles(planText).map(normalizePath);
  if (!files.length) add("E_PLAN_EMPTY", "-", "Files: block lists no paths", "name exact repo-relative paths from the lane allowlist");
  for (const path of files) {
    if (isUnsafePath(path)) {
      add("E_PLAN_PATH", path, "absolute path or parent traversal", "list repo-relative paths only");
    } else if (matchesAny(policy.global_deny, path)) {
      add("E_PLAN_GLOBAL_DENY", path, "global denylist", "revert it; only the integrator may own that file");
    } else if (matchesAny(lane.forbidden, path)) {
      add("E_PLAN_FORBIDDEN", path, `forbidden by lane ${laneId}`, "hand this file to its owner or drop it from the plan");
    } else if (!matchesAny(lane.allowed, path)) {
      add("E_PLAN_OUTSIDE", path, `outside lane ${laneId}`, "add the path to the lane allowlist with the integrator, or drop it from the plan");
    }
  }
  return { ok: problems.length === 0, lane: laneId, files, problems };
}

export function checkRegistry({ root = ROOT, policy } = {}) {
  const problems = [];
  const add = (code, message, hint) => problems.push({ code, message, hint });
  let reg;
  try {
    reg = JSON.parse(readFileSync(join(root, "agents/wave4/registry.json"), "utf8"));
  } catch (e) {
    add("E_WAVE4_REGISTRY", `agents/wave4/registry.json cannot be read: ${e.message}`, "restore the registry before running agents");
    return { ok: false, problems };
  }
  const model = reg.model ?? {};
  if (model.provider !== "qoder" || model.model !== "dfmodel" || model.thinking !== "max") {
    add("E_MODEL", `wave4 registry model is ${model.provider}/${model.model} thinking=${model.thinking}`, "set provider qoder, model dfmodel, thinking max");
  }
  const seen = new Set();
  for (const agent of reg.agents ?? []) {
    if (!agent?.id) continue;
    seen.add(agent.id);
    if (policy && !(policy.lanes ?? []).some((l) => l.id === agent.lane)) {
      add("E_AGENT_LANE", `agent ${agent.id} points at missing lane ${agent.lane}`, "add the lane to program/lanes.json or fix the registry");
    }
    if (!agent.prompt || !existsSync(join(root, agent.prompt))) {
      add("E_PROMPT_MISSING", `agent ${agent.id} prompt file is missing (${agent.prompt ?? "no path"})`, "create agents/wave4/prompts/<agent>.md");
    }
    const card = join(root, ".opencode", "agents", `${agent.id}.md`);
    if (!existsSync(card)) {
      add("E_CARD_MISSING", `agent card .opencode/agents/${agent.id}.md is missing`, "run node scripts/gen-agents.mjs");
      continue;
    }
    const text = readFileSync(card, "utf8");
    if (!/^mode:\s*subagent\s*$/m.test(text)) add("E_CARD_MODE", `agent card ${agent.id} is not mode: subagent`, "regenerate the card; wave4 agents are subagents");
    if (!/^model:\s*qoder\/dfmodel\s*$/m.test(text)) add("E_CARD_MODEL", `agent card ${agent.id} has no model: qoder/dfmodel`, "regenerate the card from agents/wave4/registry.json");
  }
  for (const id of REQUIRED_LANES) {
    if (!seen.has(id)) add("E_AGENT_MISSING", `agents/wave4/registry.json has no ${id} entry`, "add the five wave4 agents to the registry");
  }
  return { ok: problems.length === 0, problems };
}

export function checkHooks({ root = ROOT } = {}) {
  const problems = [];
  const add = (code, message, hint) => problems.push({ code, message, hint });
  const read = (name) => {
    const path = join(root, ".githooks", name);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  if (!read("pre-commit").includes("wave4-doctor.mjs")) {
    add("E_HOOK_COMMIT", ".githooks/pre-commit does not run wave4-doctor", "add the wave4 branch check before the existing guard");
  }
  const prePush = read("pre-push");
  if (!prePush.includes("wave4-doctor.mjs")) add("E_HOOK_PUSH", ".githooks/pre-push does not run wave4-doctor", "add the wave4 branch check");
  if (!prePush.includes("wave4-eval.mjs")) add("E_HOOK_EVAL", ".githooks/pre-push does not run wave4-eval", "add the offline eval before pushing");
  return { ok: problems.length === 0, problems };
}

export function checkRoster({ root = ROOT } = {}) {
  const problems = [];
  const add = (code, message, hint) => problems.push({ code, message, hint });
  let reg;
  let cards;
  try {
    reg = JSON.parse(readFileSync(join(root, "agents/registry.json"), "utf8"));
    cards = readdirSync(join(root, ".opencode", "agents")).filter((f) => f.endsWith(".md"));
  } catch (e) {
    add("E_ROSTER_IO", `roster cannot be read: ${e.message}`, "run node scripts/gen-agents.mjs");
    return { ok: false, problems };
  }
  if (reg.agents.length !== cards.length) {
    add("E_ROSTER_COUNT", `agents/registry.json has ${reg.agents.length} agents but .opencode/agents has ${cards.length} cards`, "regenerate the cards and the registry together");
  }
  const ids = new Set(reg.agents.map((a) => a.id));
  for (const id of REQUIRED_LANES) {
    if (!ids.has(id)) add("E_ROSTER_WAVE4", `agents/registry.json has no ${id}`, "run node scripts/gen-agents.mjs; the registry reads agents/wave4/registry.json");
  }
  return { ok: problems.length === 0, problems, count: reg.agents.length, cards: cards.length };
}

function selfTest() {
  const lane = (id, allowed) => ({ id, allowed, forbidden: ["lib/captcha/**"], test_owner: false });
  const policy = {
    lanes: REQUIRED_LANES.map((id) => lane(id, id === "wave4-device" ? ["lib/tools/device.js"] : ["docs/human/**"])),
    global_deny: ["lib/captcha/**"],
    branch_hints: { "integration/wave-4": "wave4-tooling" },
  };
  const checks = [];
  checks.push(["accepts a complete policy", checkPolicy(policy).ok === true]);
  checks.push(["rejects a wave4 lane that allows lib/captcha", checkPolicy({ ...policy, lanes: policy.lanes.map((l) => (l.id === "wave4-tooling" ? { ...l, allowed: ["lib/captcha/**"] } : l)) }).problems.some((p) => p.code === "E_LANE_CAPTCHA")]);
  checks.push(["rejects a plan outside the allowlist", checkPlanText(policy, "wave4-device", "Files:\n- lib/tools.js\nSteps: 1\n").problems.some((p) => p.code === "E_PLAN_OUTSIDE")]);
  const okPlan = checkPlanText(policy, "wave4-device", "Files:\n```text\nlib/tools/device.js\n```\nSteps: 1\n");
  checks.push(["accepts an in-allowlist fenced plan", okPlan.ok === true && okPlan.files[0] === "lib/tools/device.js"]);
  checks.push(["rejects a plan with no Files paths", checkPlanText(policy, "wave4-device", "Files: <exact paths>\n").problems.some((p) => p.code === "E_PLAN_EMPTY")]);
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name] of failed) console.error(`FAIL wave4-doctor self-test: ${name}`);
    return 1;
  }
  console.log(`OK wave4-doctor self-test: ${checks.length} checks (lanes, captcha ban, plan allowlist, fenced Files, empty plan)`);
  return 0;
}

function parseArgv(argv) {
  const out = { lane: null, plan: null, offline: false, json: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--lane") out.lane = argv[++i];
    else if (a === "--plan") out.plan = argv[++i];
    else if (a === "--offline") out.offline = true;
    else if (a === "--json") out.json = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function printProblems(problems) {
  for (const p of problems) {
    const where = p.path && p.path !== "-" ? `${p.path}: ` : "";
    console.error(`FAIL doctor [${p.code}] ${where}${p.message} | fix: ${p.hint}`);
  }
}

function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/wave4-doctor.mjs [--offline] [--json] [--lane <id> --plan <file>] [--self-test]");
    return 0;
  }
  if (args.selfTest) return selfTest();
  if (Boolean(args.lane) !== Boolean(args.plan)) throw new Error("--lane and --plan go together");
  const policy = JSON.parse(readFileSync(join(ROOT, "program/lanes.json"), "utf8"));
  if (args.lane) {
    const plan = readFileSync(args.plan, "utf8");
    const result = checkPlanText(policy, args.lane, plan);
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) console.log(`OK doctor plan: ${result.files.length} file(s) inside ${args.lane}`);
    else printProblems(result.problems);
    return result.ok ? 0 : 1;
  }
  const checks = {
    policy: checkPolicy(policy),
    registry: checkRegistry({ root: ROOT, policy }),
    hooks: checkHooks({ root: ROOT }),
    roster: checkRoster({ root: ROOT }),
  };
  const problems = Object.values(checks).flatMap((c) => c.problems);
  const ok = problems.length === 0;
  if (args.json) {
    console.log(JSON.stringify({ ok, code: ok ? "OK" : "E_CONTRACT", problems, checks }, null, 2));
  } else if (ok) {
    console.log(`OK doctor offline: ${REQUIRED_LANES.length} lanes, 5 agent cards, hooks wired, roster ${checks.roster.count}/${checks.roster.cards}`);
  } else {
    printProblems(problems);
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR wave4-doctor: ${e.message}`);
    process.exitCode = 2;
  }
}
