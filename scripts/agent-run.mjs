#!/usr/bin/env node
// scripts/agent-run.mjs — run a command only if the lane is allowed to.
//
// The guard cannot see a shell history, but it can sit in front of every
// command an agent runs: `npm test`, `git push origin main`, `git reset --hard`
// and friends are refused before they start, with the lane that refused them.
//
// Usage:
//   node scripts/agent-run.mjs --lane captcha-platform -- node scripts/captcha-diag.mjs --log run.log
//   node scripts/agent-run.mjs --lane captcha-runtime --dry-run -- node --test test/unit/captcha-2captcha.test.mjs
//   node scripts/agent-run.mjs --lane captcha-platform --self-test
//
// Exit code of the child is preserved. --dry-run prints the decision only.

import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPolicy } from "./agent-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHELL_META = /[;&|><`\n]/;

export function compileAll(patterns) {
  return (patterns ?? []).map((p) => (p instanceof RegExp ? p : new RegExp(p)));
}

export function decideCommand({ policy, lane, command }) {
  const violations = [];
  const add = (code, message, hint) => violations.push({ code, message, hint });
  const guards = policy.commands ?? {};
  const laneAllow = guards.lane_allow?.[lane] ?? guards.default_allow ?? [];
  if (!(policy.lanes ?? []).some((l) => l.id === lane)) {
    add("E_LANE_UNKNOWN", `unknown lane "${lane}"`, `use one of: ${(policy.lanes ?? []).map((l) => l.id).join(", ")}`);
    return { ok: false, lane, command, violations };
  }
  if (!command.length) {
    add("E_CMD_EMPTY", "no command given", "pass the command after --");
    return { ok: false, lane, command, violations };
  }
  const joined = command.join(" ");
  if (command.some((arg) => SHELL_META.test(arg))) {
    add("E_CMD_COMPOUND", `shell metacharacters in "${joined}"`, "run one command per guard call; compound commands hide what actually runs");
    return { ok: false, lane, command, violations };
  }
  const denied = compileAll(guards.global_deny);
  const laneDenied = compileAll(guards.lane_deny?.[lane]);
  const globalHit = denied.find((re) => re.test(joined));
  const laneHit = laneDenied.find((re) => re.test(joined));
  if (globalHit) add("E_CMD_FORBIDDEN", `blocked for every lane: ${joined}`, "this is an integrator/release action; ask the integrator to run it");
  else if (laneHit) add("E_CMD_FORBIDDEN", `blocked for lane ${lane}: ${joined}`, "use the targeted command from docs/captcha/PLAN.md instead");
  else if (!compileAll(laneAllow).some((re) => re.test(joined))) {
    add("E_CMD_NOT_ALLOWED", `not in the allowlist for lane ${lane}: ${joined}`, "add a narrow allow regex to agents/captcha/lanes.json (integrator) or pick an approved command");
  }
  return { ok: violations.length === 0, lane, command, violations };
}

function selfTest() {
  const policy = loadPolicy();
  const run = (lane, command) => decideCommand({ policy, lane, command: command.split(" ") });
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL run self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const expect = (result, code) => {
    if (code === null) {
      if (!result.ok) throw new Error(`expected allow, got ${result.violations[0]?.code}`);
      return;
    }
    if (result.ok) throw new Error(`expected ${code}, got allow`);
    if (result.violations[0].code !== code) throw new Error(`expected ${code}, got ${result.violations[0].code}`);
  };
  check("npm test is blocked everywhere", () => expect(run("captcha-platform", "npm test"), "E_CMD_FORBIDDEN"));
  check("npm run gate is blocked everywhere", () => expect(run("captcha-platform", "npm run gate"), "E_CMD_FORBIDDEN"));
  check("push to main is blocked", () => expect(run("captcha-platform", "git push origin main"), "E_CMD_FORBIDDEN"));
  check("force push is blocked", () => expect(run("captcha-platform", "git push --force origin feat/x"), "E_CMD_FORBIDDEN"));
  check("reset --hard is blocked", () => expect(run("captcha-platform", "git reset --hard HEAD~1"), "E_CMD_FORBIDDEN"));
  check("clean -fd is blocked", () => expect(run("captcha-platform", "git clean -fd"), "E_CMD_FORBIDDEN"));
  check("npm install is blocked", () => expect(run("captcha-platform", "npm install"), "E_CMD_FORBIDDEN"));
  check("--no-verify is blocked", () => expect(run("captcha-platform", "git commit --no-verify -m x"), "E_CMD_FORBIDDEN"));
  check("node -v is allowed", () => expect(run("captcha-platform", "node -v"), null));
  check("targeted unit test is allowed", () => expect(run("captcha-platform", "node --test test/unit/captcha-governance.test.mjs"), null));
  check("unknown lane fails closed", () => expect(run("captcha-ghost", "node -v"), "E_LANE_UNKNOWN"));
  check("compound shell command is refused", () => expect(run("captcha-platform", "node -v; rm -rf /"), "E_CMD_COMPOUND"));
  if (process.exitCode) return;
  console.log(`OK run self-test: ${checks.length} checks (npm test/gate, push main/force, reset, clean, install, --no-verify blocked)`);
}

function parseArgv(argv) {
  const out = { lane: process.env.AGENT_LANE || null, dryRun: false, json: false, selfTest: false, command: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      out.command = argv.slice(i + 1);
      break;
    } else if (a === "--lane") out.lane = argv[++i];
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--json") out.json = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument before -- : ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/agent-run.mjs --lane <id> [--dry-run] [--json] -- <command...>");
    return 0;
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const policy = loadPolicy();
  const lane = args.lane;
  if (!lane) {
    console.error("FAIL run [E_LANE_UNKNOWN] -: no lane | fix: pass --lane or set AGENT_LANE");
    return 1;
  }
  const decision = decideCommand({ policy, lane, command: args.command });
  if (args.json) console.log(JSON.stringify(decision, null, 2));
  if (!decision.ok) {
    const v = decision.violations[0];
    console.error(`FAIL run [${v.code}] ${lane}: ${v.message} | fix: ${v.hint}`);
    return 1;
  }
  if (args.dryRun) {
    console.log(`OK run [${lane}] would execute: ${args.command.join(" ")}`);
    return 0;
  }
  const [cmd, ...rest] = args.command;
  const result = spawnSync(cmd, rest, { cwd: ROOT, stdio: "inherit", shell: false });
  if (result.error) {
    console.error(`ERROR run: ${result.error.message}`);
    return 127;
  }
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR run: ${e.message}`);
    process.exitCode = 2;
  }
}
