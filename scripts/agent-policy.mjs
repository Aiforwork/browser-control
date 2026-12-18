#!/usr/bin/env node
// scripts/agent-policy.mjs — backend lane guard for the captcha demo E2E work.
//
// Prompt text is advisory; this file is the enforcement. It answers one
// question: "may lane <id> commit these staged/changed files?" and prints one
// actionable line when the answer is no.
//
// Usage:
//   node scripts/agent-policy.mjs --lane captcha-platform --staged
//   node scripts/agent-policy.mjs --worktree --json
//   node scripts/agent-policy.mjs --base origin/main --lane captcha-platform
//   node scripts/agent-policy.mjs --self-test
//
// Exit: 0 = allowed, 1 = violation (or bad usage), 2 = internal error.

import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const POLICY_FILE = "agents/captcha/lanes.json";

// Secret-looking added lines. Kept narrow on purpose: a false positive costs one
// review comment, a false negative leaks a paid captcha key into git history.
export const SECRET_PATTERNS = [
  ["SECRET_AWS_KEY", /AKIA[0-9A-Z]{16}/],
  ["SECRET_GITHUB_TOKEN", /gh[pousr]_[A-Za-z0-9]{20,}/],
  ["SECRET_OPENAI_KEY", /sk-[A-Za-z0-9_-]{20,}/],
  ["SECRET_PRIVATE_KEY", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ["SECRET_ASSIGNMENT", /\b(?:api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*["'][^"'${}<>*.\s]{16,}["']/i],
  ["SECRET_HEX32", /["'][0-9a-f]{32}["']/i, /\b(?:key|secret|token|pass|auth)\b/i],
];

export function normalizePath(p) {
  return String(p ?? "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

export function matchGlob(pattern, path) {
  const glob = normalizePath(pattern);
  const target = normalizePath(path);
  if (glob === "**" || glob === "*") return true;
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i += 1;
        if (glob[i + 1] === "/") i += 1;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  if (!re.endsWith(".*")) re += "\\.?"; // "lib/**" also matches "lib"
  return new RegExp(`^${re}$`).test(target);
}

const matchesAny = (patterns, path) => (patterns ?? []).some((p) => matchGlob(p, path));

export function findSecret(line) {
  for (const [code, re, also] of SECRET_PATTERNS) {
    if (re.test(line) && (!also || also.test(line))) return code;
  }
  return null;
}

export function loadPolicy(root = ROOT) {
  const file = join(root, POLICY_FILE);
  return JSON.parse(readFileSync(file, "utf8"));
}

export function findLane(policy, id) {
  return (policy.lanes ?? []).find((l) => l.id === id) ?? null;
}

export function inferLane(policy, branch) {
  const name = String(branch ?? "");
  const ids = (policy.lanes ?? []).map((l) => l.id).sort((a, b) => b.length - a.length);
  return ids.find((id) => name === id || name.endsWith(`/${id}`) || name.includes(`${id}-`)) ?? null;
}

// Resolve the lane a runtime guard should use: an explicit AGENT_LANE wins, then
// the branch name. Returns lane=null when neither resolves so callers can fail
// closed instead of assuming ownership.
export function resolveLane(policy, { lane = null, branch = null } = {}) {
  if (lane) return { lane, source: findLane(policy, lane) ? "explicit" : "unknown" };
  const inferred = branch ? inferLane(policy, branch) : null;
  return inferred ? { lane: inferred, source: "branch" } : { lane: null, source: "none" };
}

// Single-path decision for runtime guards (OpenCode plugin, Qoder hook). Mirrors
// evaluateChange's path checks so a write cannot slip past the commit guard.
// contentLines is the new file text for write/edit calls; it is scanned for
// secret-shaped values before the write happens.
export function decidePath({ policy, lane, path, fromEnv = false, contentLines = null }) {
  const violations = [];
  const add = (code, message, hint) => violations.push({ code, path: normalizePath(path), message, hint });
  const spec = findLane(policy, lane);
  if (!spec) {
    add("E_LANE_UNKNOWN", `unknown lane "${lane}"`, `use one of: ${(policy.lanes ?? []).map((l) => l.id).join(", ")}`);
    return { ok: false, lane, path: normalizePath(path), violations };
  }
  const p = normalizePath(path);
  if (lane === "integrator" && !fromEnv) {
    add("E_INTEGRATOR_ENV", "integrator lane needs an explicit operator decision", "set AGENT_LANE=integrator (branch name alone is not consent)");
  }
  const integratorMayOverride = lane === "integrator" && fromEnv && p !== "lib/tools.js";
  if (matchesAny(policy.global_deny, p) && !integratorMayOverride) {
    add("E_PATH_FORBIDDEN", "global denylist", "revert this file; only the integrator may own it");
    return { ok: false, lane, path: p, violations };
  }
  if (p.startsWith("test/")) {
    const owner = policy.test_ownership?.[p];
    if (!owner) {
      add("E_TEST_NO_OWNER", "test file has no owner", "register exactly one owner in agents/captcha/lanes.json (integrator)");
      return { ok: false, lane, path: p, violations };
    }
    if (lane !== "integrator" && owner !== lane) {
      add("E_TEST_OWNED", `owned by ${owner}`, `ask ${owner} to change this test; other lanes may only run it`);
      return { ok: false, lane, path: p, violations };
    }
  }
  if (matchesAny(spec.forbidden, p)) {
    add("E_PATH_FORBIDDEN", `not owned by lane ${lane}`, "hand this file to its lane or revert it");
    return { ok: false, lane, path: p, violations };
  }
  if (!matchesAny(spec.allowed, p)) {
    add("E_PATH_NOT_ALLOWED", `outside lane ${lane}`, "add the path to agents/captcha/lanes.json with the integrator, or revert it");
    return { ok: false, lane, path: p, violations };
  }
  for (const line of contentLines ?? []) {
    const secret = findSecret(String(line));
    if (secret) {
      add("E_SECRET_IN_DIFF", `${secret} in new content`, "remove the value, read it from env at runtime, and rotate it if it was real");
      break;
    }
  }
  return { ok: violations.length === 0, lane, path: p, violations };
}

// files: [{ path, addedLines: string[] }]. opts.fromEnv marks a lane explicitly
// exported by the operator (the only accepted integrator bypass).
export function evaluateChange({ policy, lane, files, fromEnv = false, fromMerge = false }) {
  const violations = [];
  const add = (code, path, message, hint) => violations.push({ code, path, message, hint });
  const spec = findLane(policy, lane);
  if (!spec) {
    add("E_LANE_UNKNOWN", "-", `unknown lane "${lane}"`, `use one of: ${(policy.lanes ?? []).map((l) => l.id).join(", ")}`);
    return { ok: false, lane, violations, fileCount: 0, lineCount: 0 };
  }
  if (lane === "integrator" && !fromEnv) {
    add("E_INTEGRATOR_ENV", "-", "integrator lane needs an explicit operator decision", "re-run with AGENT_LANE=integrator (branch name alone is not consent)");
  }
  const lineCount = files.reduce((n, f) => n + (f.addedLines?.length ?? 0), 0);
  const maxFiles = policy.limits?.maxFilesPerCommit ?? 3;
  const maxLines = policy.limits?.maxLinesPerCommit ?? 300;
  if (!fromMerge && files.length > maxFiles) {
    add("E_MAX_FILES", "-", `${files.length} files staged (limit ${maxFiles})`, "split into smaller commits, one concern per commit");
  }
  if (!fromMerge && lineCount > maxLines) {
    add("E_MAX_LINES", "-", `${lineCount} added lines (limit ${maxLines})`, "split into smaller commits before committing");
  }
  for (const file of files) {
    const path = normalizePath(file.path);
    const integratorMayOverride = lane === "integrator" && fromEnv && path !== "lib/tools.js";
    if (matchesAny(policy.global_deny, path) && !integratorMayOverride) {
      add("E_PATH_FORBIDDEN", path, "global denylist", "revert this file; only the integrator may own it");
      continue;
    }
    // Test ownership is checked before lane allow/deny so a foreign test file
    // yields the precise owner instead of a generic "not allowed".
    if (path.startsWith("test/")) {
      const owner = policy.test_ownership?.[path];
      if (!owner) {
        add("E_TEST_NO_OWNER", path, "test file has no owner", "register exactly one owner in agents/captcha/lanes.json (integrator)");
        continue;
      }
      if (lane !== "integrator" && owner !== lane) {
        add("E_TEST_OWNED", path, `owned by ${owner}`, `ask ${owner} to change this test; other lanes may only run it`);
        continue;
      }
    }
    if (matchesAny(spec.forbidden, path)) {
      add("E_PATH_FORBIDDEN", path, `not owned by lane ${lane}`, `hand this file to its lane or revert it`);
      continue;
    }
    if (!matchesAny(spec.allowed, path)) {
      add("E_PATH_NOT_ALLOWED", path, `outside lane ${lane}`, `add the path to agents/captcha/lanes.json with the integrator, or revert it`);
      continue;
    }
    for (const line of file.addedLines ?? []) {
      const secret = findSecret(line);
      if (secret) {
        add("E_SECRET_IN_DIFF", path, `${secret} in added line`, "remove the value, read it from env at runtime, and rotate it if it was real");
        break;
      }
    }
  }
  return { ok: violations.length === 0, lane, violations, fileCount: files.length, lineCount };
}

function git(args, root) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${(r.stderr || "").trim() || `exit ${r.status}`}`);
  return r.stdout ?? "";
}

// Parse `git diff -U0` into Map(path -> added lines). Deleted files keep an
// empty entry so the ownership/limits checks still see them.
export function parseUnifiedDiff(text) {
  const out = new Map();
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    if (raw.startsWith("+++ b/")) {
      current = normalizePath(raw.slice(6));
      if (!out.has(current)) out.set(current, []);
      continue;
    }
    if (raw.startsWith("+++ /dev/null")) {
      current = null;
      continue;
    }
    if (raw.startsWith("diff --git ")) current = null;
    if (current && raw.startsWith("+") && !raw.startsWith("+++")) out.get(current).push(raw.slice(1));
  }
  return out;
}

export function gatherChanges({ root = ROOT, mode = "staged", base = null } = {}) {
  let nameArgs;
  let diffArgs;
  if (mode === "base") {
    if (!base) throw new Error("--base needs a git ref");
    nameArgs = ["diff", "--name-only", "--diff-filter=ACMRTD", `${base}...HEAD`];
    diffArgs = ["diff", "-U0", "--diff-filter=ACMRTD", `${base}...HEAD`];
  } else if (mode === "worktree") {
    nameArgs = ["diff", "--name-only", "--diff-filter=ACMRTD", "HEAD"];
    diffArgs = ["diff", "-U0", "--diff-filter=ACMRTD", "HEAD"];
  } else {
    nameArgs = ["diff", "--cached", "--name-only", "--diff-filter=ACMRTD"];
    diffArgs = ["diff", "--cached", "-U0", "--diff-filter=ACMRTD"];
  }
  const names = git(nameArgs, root).split(/\r?\n/).map(normalizePath).filter(Boolean);
  const added = parseUnifiedDiff(git(diffArgs, root));
  const files = names.map((path) => ({ path, addedLines: added.get(path) ?? [] }));
  if (mode === "worktree") {
    for (const path of git(["ls-files", "--others", "--exclude-standard"], root).split(/\r?\n/).map(normalizePath).filter(Boolean)) {
      const abs = join(root, path);
      const lines = existsSync(abs) ? readFileSync(abs, "utf8").split(/\r?\n/) : [];
      files.push({ path, addedLines: lines });
    }
  }
  return files;
}

export function formatViolation(v) {
  return `FAIL guard [${v.code}] ${v.path}: ${v.message} | fix: ${v.hint}`;
}

// ------------------------------------------------------------------ self-test
function selfTest() {
  const policy = loadPolicy(ROOT);
  const ok = [];
  const check = (name, fn) => {
    const err = fn();
    if (err) {
      console.error(`FAIL guard self-test: ${name}: ${err}`);
      process.exitCode = 1;
      return;
    }
    ok.push(name);
  };
  const run = (lane, files, fromEnv = true) => evaluateChange({ policy, lane, files, fromEnv });
  const file = (path, lines = ["+// ok"]) => ({ path, addedLines: lines });
  const expect = (label, result, code) => {
    if (code === null) {
      if (!result.ok) throw new Error(`expected allow, got ${result.violations.map((v) => v.code).join(",")}`);
      return;
    }
    if (result.ok) throw new Error(`expected ${code}, got allow`);
    if (!result.violations.some((v) => v.code === code)) throw new Error(`expected ${code}, got ${result.violations.map((v) => v.code).join(",")}`);
  };
  check("global denylist rejects lib/tools.js", () => expect("forbidden", run("captcha-platform", [file("lib/tools.js")]), "E_PATH_FORBIDDEN"));
  check("lane allow accepts scripts/captcha-diag.mjs", () => expect("allowed", run("captcha-platform", [file("scripts/captcha-diag.mjs")]), null));
  check("foreign test owner rejected", () => expect("owner", run("captcha-platform", [file("test/unit/captcha-2captcha.test.mjs")]), "E_TEST_OWNED"));
  check("unregistered test rejected", () => expect("no owner", run("captcha-platform", [file("test/unit/new-untracked.test.mjs")]), "E_TEST_NO_OWNER"));
  const fakeKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  check("secret-like value rejected", () => expect("secret", run("captcha-platform", [file("scripts/captcha-eval.mjs", [`+const key = "${fakeKey}";`])]), "E_SECRET_IN_DIFF"));
  check("clean diff accepted", () => expect("clean", run("captcha-platform", [file("docs/captcha/EVAL.md", ["+# eval", "+run it"])]), null));
  check("file limit enforced", () => expect("max files", run("captcha-platform", ["a", "b", "c", "d"].map((n) => file(`docs/captcha/${n}.md`))), "E_MAX_FILES"));
  check("line limit enforced", () => expect("max lines", run("captcha-platform", [file("docs/captcha/EVAL.md", Array.from({ length: 301 }, (_, i) => `+${i}`))]), "E_MAX_LINES"));
  check("integrator needs explicit env", () => expect("integrator", run("integrator", [file("lib/os-matrix.mjs")], false), "E_INTEGRATOR_ENV"));
  check("integrator env may edit shared snapshot", () => expect("integrator shared", run("integrator", [file("docs/public-api.json")], true), null));
  check("branch infers lane", () => {
    const inferred = inferLane(policy, "feat/captcha-platform");
    if (inferred !== "captcha-platform") throw new Error(`inferred ${inferred}`);
  });
  check("decidePath denies shared files", () => {
    const r = decidePath({ policy, lane: "captcha-platform", path: "lib/tools.js" });
    if (r.ok || r.violations[0]?.code !== "E_PATH_FORBIDDEN") throw new Error(JSON.stringify(r));
  });
  check("decidePath allows lane files", () => {
    const r = decidePath({ policy, lane: "captcha-platform", path: "test/live/captcha-demo-e2e.mjs" });
    if (!r.ok) throw new Error(r.violations[0]?.code);
  });
  check("decidePath keeps test ownership", () => {
    const r = decidePath({ policy, lane: "captcha-platform", path: "test/unit/captcha-2captcha.test.mjs" });
    if (r.ok || r.violations[0]?.code !== "E_TEST_OWNED") throw new Error(JSON.stringify(r));
  });
  check("decidePath scans new content for secrets", () => {
    const r = decidePath({ policy, lane: "captcha-platform", path: "scripts/captcha-eval.mjs", contentLines: [`const k = "${fakeKey}";`] });
    if (r.ok || r.violations[0]?.code !== "E_SECRET_IN_DIFF") throw new Error(JSON.stringify(r));
  });
  check("resolveLane prefers explicit, then branch", () => {
    if (resolveLane(policy, { lane: "captcha-runtime", branch: "feat/captcha-platform" }).lane !== "captcha-runtime") throw new Error("explicit lost");
    if (resolveLane(policy, { branch: "feat/captcha-platform" }).lane !== "captcha-platform") throw new Error("branch lost");
    if (resolveLane(policy, { branch: "trunk" }).lane !== null) throw new Error("unknown branch resolved");
  });
  check("unified diff parser", () => {
    const parsed = parseUnifiedDiff("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -0,0 +1,2 @@\n+one\n+two\n");
    if (parsed.get("x")?.length !== 2) throw new Error(`parsed ${JSON.stringify([...parsed])}`);
  });
  if (process.exitCode) return;
  console.log(`OK guard self-test: ${ok.length} checks (deny, allow, test owner, secret, limits, integrator env)`);
}

// ----------------------------------------------------------------------- CLI
function parseArgv(argv) {
  const out = { mode: null, lane: process.env.AGENT_LANE || null, json: false, base: null, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged") out.mode = "staged";
    else if (a === "--worktree") out.mode = "worktree";
    else if (a === "--base") out.base = argv[++i];
    else if (a === "--lane") out.lane = argv[++i];
    else if (a === "--json") out.json = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/agent-policy.mjs [--lane <id>] [--staged|--worktree|--base <ref>] [--json] [--self-test]");
    return 0;
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const policy = loadPolicy(ROOT);
  const fromEnv = Boolean(args.lane);
  const lane = args.lane ?? inferLane(policy, git(["rev-parse", "--abbrev-ref", "HEAD"], ROOT).trim());
  if (!lane) {
    console.error("FAIL guard [E_LANE_UNKNOWN] -: cannot infer lane from branch | fix: pass --lane <id> or set AGENT_LANE");
    return 1;
  }
  const mode = args.mode ?? "staged";
  const files = gatherChanges({ root: ROOT, mode, base: args.base });
  const fromMerge = spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: ROOT, encoding: "utf8" }).status === 0;
  const result = evaluateChange({ policy, lane, files, fromEnv: fromEnv || lane !== "integrator", fromMerge });
  if (args.json) {
    console.log(JSON.stringify({ ok: result.ok, lane, mode, base: args.base, fileCount: result.fileCount, lineCount: result.lineCount, violations: result.violations }, null, 2));
  } else if (result.ok) {
    console.log(`OK guard ${lane}: ${result.fileCount} file(s), ${result.lineCount} added line(s)`);
  } else {
    console.error(formatViolation(result.violations[0]));
    if (result.violations.length > 1) console.error(`     +${result.violations.length - 1} more violation(s); re-run with --json`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR guard: ${e.message}`);
    process.exitCode = 2;
  }
}
