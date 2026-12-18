#!/usr/bin/env node
// scripts/lane-guard-core.mjs — the decision both runtime guards share.
//
// .opencode/plugins/captcha-lane-guard.js and .qoder/hooks/lane-guard.mjs are
// thin adapters over this file, so a rule cannot be enforced in one client and
// forgotten in the other.
//
// Universal rules (every session): destructive git, npm publish/install, npx,
// --no-verify, global_deny file writes, and secret-shaped new content.
// Lane rules (captcha agents): path ownership, test ownership, command
// allowlist, and the plan + 3-source research preflight before harness edits.
//
// Usage: node scripts/lane-guard-core.mjs --self-test

import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decideCommand } from "./agent-run.mjs";
import { decidePath, findLane, findSecret, loadPolicy, matchGlob, normalizePath } from "./agent-policy.mjs";
import { isProductPath, runPreflight } from "./preflight.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const LANE_BY_AGENT = {
  "captcha-harness-engineer": "captcha-platform",
  "captcha-runtime-engineer": "captcha-runtime",
  "captcha-eval-verifier": "captcha-platform",
};

// The verifier inspects evidence; it never produces it. Refusing file tools is
// what makes "read-only" a property of the tool, not of a prompt.
export const READ_ONLY_AGENTS = new Set(["captcha-eval-verifier"]);

// Product code belongs to the subagents. The orchestrator may write governance
// (plans, lanes, registry, error log) but not the extension, the MCP bridge,
// the live harness or the captcha scripts. AGENT_LANE=integrator is the only
// explicit override, the same consent rule scripts/agent-policy.mjs uses.
export const PRODUCT_PATHS = [
  "lib/**",
  "mcp/**",
  "manifest.json",
  "background.js",
  "popup.html",
  "popup.js",
  "test/live/**",
  "scripts/captcha-*.mjs",
  "scripts/gate.mjs",
  "scripts/package.mjs",
  "package.json",
  "package-lock.json",
  "skills/opencode-browser-control/**",
  "dist/**",
  "node_modules/**",
  ".env",
  ".env.*",
  "**/*.pem",
  "**/*.key",
  ".github/**",
  ".githooks/**",
];

const ORCHESTRATOR_DENY = ["README.md", "docs/public-api.json", "docs/PERF-BUDGET.md"];

const FILE_TOOLS = new Set(["edit", "write", "apply_patch", "patch", "multiedit", "multi_edit", "notebookedit", "notebook_edit"]);
const matchesAny = (patterns, path) => (patterns ?? []).some((p) => matchGlob(p, path));

// Tool clients disagree on path shape: OpenCode sends repo-relative paths,
// Qoder may send absolute Windows paths. Policy matching is repo-relative.
export function toRepoPath(root, p) {
  const target = String(p ?? "").replace(/\\/g, "/");
  const base = String(root ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (base && target.toLowerCase().startsWith(`${base.toLowerCase()}/`)) return target.slice(base.length + 1);
  return normalizePath(target);
}

export function resolveAgentLane(agent, lane = null) {
  return lane || LANE_BY_AGENT[String(agent ?? "")] || null;
}

export function extractCommand(args = {}) {
  const value = args.command ?? args.cmd ?? "";
  if (Array.isArray(value)) return value.map(String);
  return String(value).trim() ? [String(value)] : [];
}

export function extractPaths(tool, args = {}) {
  const name = String(tool).toLowerCase();
  if (name === "apply_patch" || name === "patch") {
    const text = String(args.patchText ?? args.patch ?? args.input ?? "");
    const paths = [...text.matchAll(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/gm)].map((m) => normalizePath(m[1].trim()));
    if (paths.length) return [...new Set(paths)];
  }
  if (Array.isArray(args.edits) && args.edits.length) {
    const paths = args.edits.map((e) => e?.filePath ?? e?.file_path ?? e?.path).filter(Boolean).map(normalizePath);
    if (paths.length) return [...new Set(paths)];
  }
  const one = args.filePath ?? args.file_path ?? args.path ?? args.filename ?? null;
  return one ? [normalizePath(one)] : [];
}

export function extractContent(args = {}) {
  const parts = [args.content, args.newString, args.new_string, args.patchText, args.patch];
  for (const e of Array.isArray(args.edits) ? args.edits : []) {
    parts.push(e?.newString ?? e?.new_string ?? e?.content);
  }
  return parts.filter((p) => typeof p === "string").join("\n");
}

export function universalCommandViolation(policy, command) {
  const joined = Array.isArray(command) ? command.join(" ") : String(command ?? "");
  for (const source of policy?.commands?.global_deny ?? []) {
    if (new RegExp(source).test(joined)) {
      return { code: "E_CMD_FORBIDDEN", where: "bash", message: `blocked for every session: ${joined}`, hint: "this is an integrator/release action; the guard refuses it before it runs" };
    }
  }
  return null;
}

export function guardToolCall({ policy, tool, args = {}, agent = null, lane = null, root = ROOT, fromEnv = false }) {
  const name = String(tool ?? "").toLowerCase();
  const effectiveLane = resolveAgentLane(agent, lane);
  const captchaAgent = /^captcha-/.test(String(agent ?? "")) || Boolean(LANE_BY_AGENT[String(agent ?? "")]);
  const deny = (v) => ({ ok: false, ...v });

  if (name === "bash") {
    const command = extractCommand(args);
    if (!command.length) return deny({ code: "E_CMD_EMPTY", where: "bash", message: "empty command", hint: "pass a command" });
    const universal = universalCommandViolation(policy, command);
    if (universal) return deny(universal);
    if (!captchaAgent) return { ok: true, lane: null };
    if (!effectiveLane || !findLane(policy, effectiveLane)) {
      return deny({ code: "E_LANE_UNKNOWN", where: "bash", message: `agent ${agent} has no lane`, hint: "add the agent to LANE_BY_AGENT or register the lane" });
    }
    const decision = decideCommand({ policy, lane: effectiveLane, command });
    if (!decision.ok) {
      const v = decision.violations[0];
      return deny({ code: v.code, where: "bash", message: v.message, hint: v.hint });
    }
    return { ok: true, lane: effectiveLane };
  }

  if (!FILE_TOOLS.has(name)) return { ok: true, lane: effectiveLane };

  if (READ_ONLY_AGENTS.has(String(agent ?? ""))) {
    return deny({ code: "E_AGENT_READ_ONLY", where: name, message: `agent ${agent} is read-only`, hint: "ask captcha-harness-engineer to make the change; this agent only inspects evidence" });
  }

  const paths = extractPaths(name, args).map((p) => toRepoPath(root, p));
  if (!paths.length) return deny({ code: "E_PATH_MISSING", where: name, message: "no file path in tool args", hint: "the guard cannot verify a write without a path" });
  const content = extractContent(args);
  const contentLines = content ? content.split(/\r?\n/) : [];
  for (const line of contentLines) {
    const secret = findSecret(line);
    if (secret) return deny({ code: "E_SECRET_IN_DIFF", where: paths[0], message: `${secret} in new content`, hint: "read the value from env at runtime; rotate it if it was real" });
  }

  if (!captchaAgent) {
    for (const p of paths) {
      if (fromEnv && p !== "lib/tools.js") continue;
      if (matchesAny(PRODUCT_PATHS, p)) {
        return deny({ code: "E_ORCHESTRATOR_NO_CODE", where: p, message: "product code is owned by a captcha subagent", hint: "delegate this edit to captcha-harness-engineer, or set AGENT_LANE=integrator for an explicit release change" });
      }
      if (matchesAny(ORCHESTRATOR_DENY, p)) {
        return deny({ code: "E_PATH_FORBIDDEN", where: p, message: "outside the orchestration scope", hint: "this file is release-owned; ask the integrator" });
      }
    }
    return { ok: true, lane: null };
  }

  if (!effectiveLane || !findLane(policy, effectiveLane)) {
    return deny({ code: "E_LANE_UNKNOWN", where: paths[0], message: `agent ${agent} has no lane`, hint: "add the agent to LANE_BY_AGENT or register the lane" });
  }
  for (const p of paths) {
    if (matchesAny(policy.global_deny, p)) {
      return deny({ code: "E_PATH_FORBIDDEN", where: p, message: "global denylist", hint: "only the integrator may edit this file" });
    }
    const decision = decidePath({ policy, lane: effectiveLane, path: p, contentLines });
    if (!decision.ok) {
      const v = decision.violations[0];
      return deny({ code: v.code, where: v.path, message: v.message, hint: v.hint });
    }
  }
  if (agent === "captcha-harness-engineer") {
    for (const p of paths) {
      if (!isProductPath(p)) continue;
      const pre = runPreflight({ root, file: p });
      if (!pre.ok) {
        return deny({ code: "E_PREFLIGHT", where: p, message: pre.problems[0], hint: "write PLAN-LATEST.md and 3-source RESEARCH-LOG.md first (see agents/captcha/ORCHESTRATION.md)" });
      }
    }
  }
  return { ok: true, lane: effectiveLane };
}

export function formatDeny(v) {
  return `BLOCKED [${v.code}] ${v.where}: ${v.message}\n  fix: ${v.hint}`;
}

function selfTest() {
  const policy = loadPolicy(ROOT);
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL guard-core self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const ok = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const run = (opts) => guardToolCall({ policy, ...opts });
  check("npm test blocked in every session", () => ok(run({ tool: "bash", args: { command: "npm test" } }).code === "E_CMD_FORBIDDEN", "npm test passed"));
  check("push main blocked in every session", () => ok(run({ tool: "bash", args: { command: "git push origin main" } }).code === "E_CMD_FORBIDDEN", "push passed"));
  check("orchestrator may not write product code", () => {
    const r = run({ tool: "write", args: { filePath: "lib/tools.js", content: "x" } });
    ok(r.code === "E_ORCHESTRATOR_NO_CODE" || r.code === "E_PATH_FORBIDDEN", `got ${r.code}`);
  });
  check("orchestrator may not edit the live harness", () => ok(run({ tool: "edit", args: { filePath: "test/live/captcha-demo-e2e.mjs", newString: "x" } }).code === "E_ORCHESTRATOR_NO_CODE", "harness edit passed"));
  check("orchestrator may edit governance", () => ok(run({ tool: "edit", args: { filePath: "agents/captcha/lanes.json", newString: "x" } }).ok, "governance edit refused"));
  check("absolute path is normalized against the repo root", () => {
    const abs = join(ROOT, "test/live/captcha-demo-e2e.mjs");
    ok(run({ tool: "edit", args: { filePath: abs, newString: "x" } }).code === "E_ORCHESTRATOR_NO_CODE", "absolute path slipped");
  });
  check("integrator env may edit product code", () => ok(run({ tool: "edit", fromEnv: true, args: { filePath: "lib/os-matrix.mjs", newString: "x" } }).ok, "integrator edit refused"));
  check("secret content blocked without a lane", () => {
    const key = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    ok(run({ tool: "write", args: { filePath: "docs/notes.md", content: `key = "${key}"` } }).code === "E_SECRET_IN_DIFF", "secret passed");
  });
  check("captcha agent may edit the harness", () => ok(run({ tool: "edit", agent: "captcha-harness-engineer", args: { filePath: "test/live/captcha-demo-e2e.mjs", newString: "await settle();" } }).ok, "harness edit refused"));
  check("captcha agent may not edit lib", () => ok(run({ tool: "edit", agent: "captcha-harness-engineer", args: { filePath: "lib/captcha/solver.js", newString: "x" } }).code === "E_PATH_FORBIDDEN", "lib edit passed"));
  check("captcha agent may not edit lanes.json", () => ok(run({ tool: "edit", agent: "captcha-harness-engineer", args: { filePath: "agents/captcha/lanes.json", newString: "x" } }).code === "E_PATH_FORBIDDEN", "lanes edit passed"));
  check("captcha agent may not edit a foreign test", () => ok(run({ tool: "edit", agent: "captcha-harness-engineer", args: { filePath: "test/unit/captcha-2captcha.test.mjs", newString: "x" } }).code === "E_TEST_OWNED", "foreign test passed"));
  check("verifier is read-only", () => ok(run({ tool: "write", agent: "captcha-eval-verifier", args: { filePath: "agents/captcha/notes.md", content: "x" } }).code === "E_AGENT_READ_ONLY", "verifier write passed"));
  check("captcha agent command allowlist applies", () => ok(run({ tool: "bash", agent: "captcha-harness-engineer", args: { command: "curl https://example.com" } }).code === "E_CMD_NOT_ALLOWED", "curl passed"));
  check("captcha agent may run the diag", () => ok(run({ tool: "bash", agent: "captcha-harness-engineer", args: { command: "node scripts/captcha-diag.mjs --log run.log" } }).ok, "diag refused"));
  check("verifier may run the live eval with args", () => ok(run({ tool: "bash", agent: "captcha-eval-verifier", args: { command: "node test/live/captcha-demo-e2e.mjs --target xcaptcha-demo --strict" } }).ok, "live eval with args refused"));
  if (process.exitCode) return;
  console.log(`OK guard-core self-test: ${checks.length} checks (universal deny, shared paths, secrets, lane paths, tests, commands)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--self-test")) {
    selfTest();
    process.exitCode = process.exitCode || 0;
  } else {
    console.log("node scripts/lane-guard-core.mjs --self-test");
  }
}
