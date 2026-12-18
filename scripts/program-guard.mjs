#!/usr/bin/env node
// scripts/program-guard.mjs — backend enforcement for the human-captcha program.
//
// Prompt text is advisory. This file answers two questions and exits non-zero
// when the answer is no:
//   1. may lane <id> commit these staged/changed files?
//   2. may lane <id> run this command?
//
// Usage:
//   node scripts/program-guard.mjs --lane human-pointer --staged
//   node scripts/program-guard.mjs --worktree --json
//   node scripts/program-guard.mjs --lane human-eval --check-command "node --test test/unit/human-pointer.test.mjs"
//   node scripts/program-guard.mjs --self-test
//
// Exit: 0 = allowed, 1 = violation (or bad usage), 2 = internal error.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const POLICY_FILE = "program/lanes.json";
// Bumped when the enforcement rules change. A guard copy without a version is
// stale: re-install/merge it before trusting a green result.
export const GUARD_VERSION = 4;

// Narrow on purpose: a false positive costs one review comment, a false
// negative leaks a paid solver key into git history.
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
  if (!re.endsWith(".*")) re += "\\.?";
  return new RegExp(`^${re}$`).test(target);
}

const matchesAny = (patterns, path) => (patterns ?? []).some((p) => matchGlob(p, path));

export function findSecret(line) {
  for (const [code, re, also] of SECRET_PATTERNS) {
    if (re.test(line) && (!also || also.test(line))) return code;
  }
  return null;
}

export function loadPolicy(root = ROOT, file = POLICY_FILE) {
  return JSON.parse(readFileSync(join(root, file), "utf8"));
}

export function findLane(policy, id) {
  return (policy.lanes ?? []).find((l) => l.id === id) ?? null;
}

// A staged path must be repo-relative. Absolute paths, drive letters and ".."
// segments would let a lane write into the original checkout or another
// worktree, so they are rejected before any allowlist check.
export function isUnsafePath(p) {
  const raw = String(p ?? "").trim();
  if (!raw) return true;
  if (/^[A-Za-z]:[\\/]/.test(raw)) return true;
  if (/^[\\/]{1,2}/.test(raw)) return true;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(raw)) return true;
  return false;
}

// Ownership may be one lane id (string) or an array (the original owner plus
// the lane that now maintains the file). A lane is allowed when it is in the
// set; an unrelated lane is still blocked. Both shapes are exercised in the
// self-test because a stale guard copy in another worktree once read only the
// string shape and rejected the maintaining lane.
export function testOwners(policy, path) {
  const entry = policy.test_ownership?.[normalizePath(path)];
  if (entry === undefined || entry === null) return [];
  const list = Array.isArray(entry) ? entry : [entry];
  const owners = list.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim());
  return [...new Set(owners)];
}

export function laneOwnsTest(policy, lane, path) {
  return testOwners(policy, path).includes(lane);
}

export function inferLane(policy, branch) {
  const name = String(branch ?? "");
  const hint = policy.branch_hints?.[name];
  if (hint && findLane(policy, hint)) return hint;
  const ids = (policy.lanes ?? []).map((l) => l.id).sort((a, b) => b.length - a.length);
  return ids.find((id) => name === id || name.endsWith(`/${id}`) || name.includes(`${id}-`)) ?? null;
}

// files: [{ path, addedLines: string[] }]. fromEnv marks an explicit operator
// lane (the only accepted integrator bypass).
export function evaluateChange({ policy, lane, files, fromEnv = false }) {
  const violations = [];
  const add = (code, path, message, hint) => violations.push({ code, path, message, hint });
  const spec = findLane(policy, lane);
  if (!spec) {
    add("E_LANE_UNKNOWN", "-", `unknown lane "${lane}"`, `use one of: ${(policy.lanes ?? []).map((l) => l.id).join(", ")}`);
    return { ok: false, lane, violations, fileCount: 0, lineCount: 0 };
  }
  if (lane === "integrator" && !fromEnv) {
    add("E_INTEGRATOR_ENV", "-", "integrator lane needs an explicit operator decision", "re-run with AGENT_LANE=integrator (a branch name is not consent)");
  }
  const lineCount = files.reduce((n, f) => n + (f.addedLines?.length ?? 0), 0);
  const limits = spec.limits ?? policy.limits_by_lane?.[lane] ?? policy.limits ?? {};
  const maxFiles = limits.maxFilesPerCommit ?? 3;
  const maxLines = limits.maxLinesPerCommit ?? 300;
  if (files.length > maxFiles) add("E_MAX_FILES", "-", `${files.length} files staged (limit ${maxFiles})`, "split into smaller commits, one concern per commit");
  if (lineCount > maxLines) add("E_MAX_LINES", "-", `${lineCount} added lines (limit ${maxLines})`, "split the change before committing");

  for (const file of files) {
    const path = normalizePath(file.path);
    if (isUnsafePath(file.path)) {
      add("E_PATH_OUTSIDE_REPO", path, "path is absolute or leaves the repository", "stage repo-relative paths only; other worktrees are off-limits");
      continue;
    }
    if (lane !== "integrator" && matchesAny(policy.global_deny, path)) {
      add("E_PATH_FORBIDDEN", path, "global denylist", "revert this file; only the integrator may own it");
      continue;
    }
    if (path.startsWith("test/")) {
      const owners = testOwners(policy, path);
      if (!owners.length && lane !== "integrator") {
        add("E_TEST_NO_OWNER", path, "test file has no owner", "register exactly one owner in program/lanes.json (integrator)");
        continue;
      }
      if (lane !== "integrator" && !laneOwnsTest(policy, lane, path)) {
        add("E_TEST_OWNED", path, `owned by ${owners.join(", ")}`, `ask ${owners.join(" or ")} to change this test; other lanes may only run it`);
        continue;
      }
    }
    if (matchesAny(spec.forbidden, path)) {
      add("E_PATH_FORBIDDEN", path, `not owned by lane ${lane}`, "hand this file to its lane or revert it");
      continue;
    }
    if (!matchesAny(spec.allowed, path)) {
      add("E_PATH_NOT_ALLOWED", path, `outside lane ${lane}`, "add the path to program/lanes.json with the integrator, or revert it");
      continue;
    }
    for (const line of file.addedLines ?? []) {
      if (findSecret(line)) {
        add("E_SECRET_IN_DIFF", path, "secret-like value in added line", "remove the value, read it from env, rotate it if it was real");
        break;
      }
    }
  }
  return { ok: violations.length === 0, lane, violations, fileCount: files.length, lineCount };
}

// Command policy: global deny always wins; lane deny next; when a lane has an
// allowlist, anything outside it is denied by default.
export function checkCommand({ policy, lane, command }) {
  const cmd = String(command ?? "").trim();
  const violations = [];
  const add = (code, message, hint) => violations.push({ code, path: "-", message, hint });
  if (!cmd) {
    add("E_CMD_EMPTY", "empty command", "pass --check-command \"<cmd>\"");
    return { ok: false, lane, command: cmd, violations };
  }
  const spec = findLane(policy, lane);
  if (!spec) {
    add("E_LANE_UNKNOWN", `unknown lane "${lane}"`, "use a lane from program/lanes.json");
    return { ok: false, lane, command: cmd, violations };
  }
  const deny = [...(policy.commands?.global_deny ?? []), ...(policy.commands?.lane_deny?.[lane] ?? [])];
  for (const re of deny) {
    if (new RegExp(re, "i").test(cmd)) {
      add("E_CMD_DENIED", `matches denylist ${re}`, "use the lane allowlist or ask the integrator");
      return { ok: false, lane, command: cmd, violations };
    }
  }
  const allow = policy.commands?.lane_allow?.[lane];
  if (Array.isArray(allow) && allow.length && !allow.some((re) => new RegExp(re, "i").test(cmd))) {
    const fallback = (policy.commands?.default_allow ?? []).some((re) => new RegExp(re, "i").test(cmd));
    if (!fallback) add("E_CMD_NOT_ALLOWED", "not in the lane command allowlist", `allowed: ${allow.join(" | ")}`);
  }
  return { ok: violations.length === 0, lane, command: cmd, violations };
}

function git(args, root) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${(r.stderr || "").trim() || `exit ${r.status}`}`);
  return r.stdout ?? "";
}

/**
 * True only inside a real git work tree. A zip/`git archive` checkout has no
 * .git, and there `git diff` silently becomes `git diff --no-index`, which exits
 * 2 and changes the meaning of every guard result. `rev-parse` is the check that
 * git itself uses, so a nested repo with a different root is handled too.
 */
export function isGitWorkTree(root = ROOT) {
  const r = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: root, encoding: "utf8" });
  return r.status === 0 && String(r.stdout ?? "").trim() === "true";
}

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
  if (!isGitWorkTree(root)) return [];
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
      files.push({ path, addedLines: existsSync(abs) ? readFileSync(abs, "utf8").split(/\r?\n/) : [] });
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
    let err;
    try {
      err = fn();
    } catch (e) {
      err = e;
    }
    if (err) {
      console.error(`FAIL guard self-test: ${name}: ${err.message ?? err}`);
      process.exitCode = 1;
      return;
    }
    ok.push(name);
  };
  const run = (lane, files, fromEnv = true) => evaluateChange({ policy, lane, files, fromEnv });
  const file = (path, lines = ["+// ok"]) => ({ path, addedLines: lines });
  const runWith = (pol, lane, files, fromEnv = false) => evaluateChange({ policy: pol, lane, files, fromEnv });
  const withOwnership = (entry, path = "test/unit/human-pointer.test.mjs") => ({ ...policy, test_ownership: { [path]: entry } });
  const expect = (result, code) => {
    if (code === null) {
      if (!result.ok) throw new Error(`expected allow, got ${result.violations.map((v) => v.code).join(",")}`);
      return;
    }
    if (result.ok) throw new Error(`expected ${code}, got allow`);
    if (!result.violations.some((v) => v.code === code)) throw new Error(`expected ${code}, got ${result.violations.map((v) => v.code).join(",")}`);
  };
  check("global denylist rejects lib/tools.js", () => expect(run("human-pointer", [file("lib/tools.js")]), "E_PATH_FORBIDDEN"));
  check("lane allow accepts pointer module", () => expect(run("human-pointer", [file("lib/human/pointer.mjs")]), null));
  check("foreign lane rejected", () => expect(run("human-scroll", [file("lib/human/pointer.mjs")]), "E_PATH_NOT_ALLOWED"));
  check("foreign test owner rejected", () => expect(run("human-scroll", [file("test/unit/human-pointer.test.mjs")]), "E_TEST_OWNED"));
  check("unregistered test rejected", () => expect(run("human-scroll", [file("test/unit/new.test.mjs")]), "E_TEST_NO_OWNER"));
  check("string test owner allows that lane only", () => {
    const pol = withOwnership("human-pointer");
    expect(runWith(pol, "human-pointer", [file("test/unit/human-pointer.test.mjs")]), null);
    expect(runWith(pol, "human-runtime", [file("test/unit/human-pointer.test.mjs")]), "E_TEST_OWNED");
  });
  check("array test owner allows every listed lane", () => {
    const pol = withOwnership(["human-pointer", "human-runtime"]);
    for (const lane of ["human-pointer", "human-runtime"]) expect(runWith(pol, lane, [file("test/unit/human-pointer.test.mjs")]), null);
    expect(runWith(pol, "human-guard", [file("test/unit/human-pointer.test.mjs")]), "E_TEST_OWNED");
  });
  check("shared test owner allows the maintaining lane", () => expect(run("human-runtime", [file("test/unit/human-pointer.test.mjs")]), null));
  check("shared test owner still blocks an unrelated lane", () => expect(run("human-guard", [file("test/unit/human-pointer.test.mjs")]), "E_TEST_OWNED"));
  const fakeKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
  check("secret-like value rejected", () => expect(run("human-eval", [file("scripts/human-eval.mjs", [`+const key = "${fakeKey}";`])]), "E_SECRET_IN_DIFF"));
  check("clean docs accepted", () => expect(run("human-research", [file("docs/human/RESEARCH.md", ["+# research"])]), null));
  check("file limit enforced", () => expect(run("human-research", ["a", "b", "c", "d"].map((n) => file(`docs/human/${n}.md`))), "E_MAX_FILES"));
  check("line limit enforced", () => expect(run("human-research", [file("docs/human/RESEARCH.md", Array.from({ length: 301 }, (_, i) => `+${i}`))]), "E_MAX_LINES"));
  check("integrator needs explicit env", () => expect(run("integrator", [file("mcp/src/index.js")], false), "E_INTEGRATOR_ENV"));
  check("integrator may stage a global-deny file", () => expect(run("integrator", [file("docs/public-api.json")], true), null));
  check("integrator may stage an unowned test", () => expect(run("integrator", [file("test/integration/unowned.test.mjs")], true), null));
  check("branch infers lane", () => {
    const inferred = inferLane(policy, "feat/human-slices");
    if (inferred !== "human-slices") throw new Error(`inferred ${inferred}`);
  });
  check("branch hint maps human-v2 to human-guard", () => {
    const inferred = inferLane(policy, "feat/human-v2");
    if (inferred !== "human-guard") throw new Error(`inferred ${inferred}`);
  });
  check("captcha path denied for a worker lane", () => expect(run("human-guard", [file("lib/captcha/solver.js")]), "E_PATH_FORBIDDEN"));
  check("lib/ai path denied for a worker lane", () => expect(run("human-runtime", [file("lib/ai/model.js")]), "E_PATH_FORBIDDEN"));
  check("package/manifest denied outside integrator", () => expect(run("human-runtime", [file("package.json")]), "E_PATH_FORBIDDEN"));
  check("guard lane accepts its own scripts", () => expect(run("human-guard", [file("scripts/fail-lines.mjs")]), null));
  check("guard lane rejects runtime code", () => expect(run("human-guard", [file("lib/human/pointer.mjs")]), "E_PATH_FORBIDDEN"));
  check("absolute path rejected", () => expect(run("human-guard", [file("D:/wt/occ/captcha/lib/x.js")]), "E_PATH_OUTSIDE_REPO"));
  check("traversal path rejected", () => expect(run("human-guard", [file("../opencode-chrome-extension/lib/tools.js")]), "E_PATH_OUTSIDE_REPO"));
  check("live lane limit is per lane", () => expect(run("human-live", Array.from({ length: 6 }, (_, i) => file(`docs/human/reports/s${i}.md`))), "E_MAX_FILES"));
  check("denies broad npm test", () => {
    const r = checkCommand({ policy, lane: "human-pointer", command: "npm test" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies push main", () => {
    const r = checkCommand({ policy, lane: "human-pointer", command: "git push origin main" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies --no-verify", () => {
    const r = checkCommand({ policy, lane: "human-guard", command: "git commit -m x --no-verify" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies foreign worktree command", () => {
    const r = checkCommand({ policy, lane: "human-guard", command: "cd D:/wt/occ/captcha && node scripts/human-eval.mjs" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies original checkout command", () => {
    const r = checkCommand({ policy, lane: "human-guard", command: "cd <repo-root> && git status" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies live eval from the guard lane", () => {
    const r = checkCommand({ policy, lane: "human-guard", command: "node scripts/human-eval.mjs --target all" });
    if (r.ok) throw new Error("expected deny");
  });
  check("allows targeted test", () => {
    const r = checkCommand({ policy, lane: "human-pointer", command: "node --test test/unit/human-pointer.test.mjs" });
    if (!r.ok) throw new Error(r.violations.map((v) => v.code).join(","));
  });
  check("allows guard digest command", () => {
    const r = checkCommand({ policy, lane: "human-guard", command: "node scripts/fail-lines.mjs --log bench/human-eval.log --context 1" });
    if (!r.ok) throw new Error(r.violations.map((v) => v.code).join(","));
  });
  check("allows npm install for a lane with its own allowlist", () => {
    const r = checkCommand({ policy, lane: "wave4-device", command: "npm --prefix mcp install" });
    if (!r.ok) throw new Error(r.violations.map((v) => v.code).join(","));
  });
  check("allows npm ci", () => {
    const r = checkCommand({ policy, lane: "human-pointer", command: "npm ci" });
    if (!r.ok) throw new Error(r.violations.map((v) => v.code).join(","));
  });
  check("denies global npm install", () => {
    const r = checkCommand({ policy, lane: "wave4-device", command: "npm install -g evil" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies npm publish", () => {
    const r = checkCommand({ policy, lane: "wave4-device", command: "npm publish" });
    if (r.ok) throw new Error("expected deny");
  });
  check("denies npx", () => {
    const r = checkCommand({ policy, lane: "wave4-device", command: "npx cowsay" });
    if (r.ok) throw new Error("expected deny");
  });
  check("unified diff parser", () => {
    const parsed = parseUnifiedDiff("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -0,0 +1,2 @@\n+one\n+two\n");
    if (parsed.get("x")?.length !== 2) throw new Error(`parsed ${JSON.stringify([...parsed])}`);
  });
  if (process.exitCode) return;
  console.log(`OK guard self-test: ${ok.length} checks (paths, lanes, tests, secrets, limits, commands; guard v${GUARD_VERSION})`);
}

// ----------------------------------------------------------------------- CLI
function parseArgv(argv) {
  const out = { mode: null, lane: process.env.AGENT_LANE || null, json: false, base: null, selfTest: false, command: null, policy: POLICY_FILE };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged") out.mode = "staged";
    else if (a === "--worktree") out.mode = "worktree";
    else if (a === "--base") out.base = argv[++i];
    else if (a === "--lane") out.lane = argv[++i];
    else if (a === "--policy") out.policy = argv[++i];
    else if (a === "--check-command") out.command = argv[++i];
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
    console.log(`node scripts/program-guard.mjs [--lane <id>] [--staged|--worktree|--base <ref>] [--check-command <cmd>] [--json] [--self-test] [--policy <file>]  (guard v${GUARD_VERSION})`);
    return 0;
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const policy = loadPolicy(ROOT, args.policy);
  const envLane = process.env.AGENT_LANE || null;
  const branch = isGitWorkTree(ROOT)
    ? git(["rev-parse", "--abbrev-ref", "HEAD"], ROOT).trim()
    : "";
  const lane = args.lane ?? envLane ?? inferLane(policy, branch);
  if (!lane) {
    console.error("FAIL guard [E_LANE_UNKNOWN] -: cannot infer lane from branch | fix: pass --lane <id> or set AGENT_LANE");
    return 1;
  }
  if (args.lane && envLane && args.lane !== envLane) {
    console.error(`FAIL guard [E_LANE_MISMATCH] -: AGENT_LANE=${envLane} but --lane ${args.lane} | fix: one lane per process, do not relabel`);
    return 1;
  }
  const fromEnv = envLane === "integrator";
  if (args.command !== null) {
    const result = checkCommand({ policy, lane, command: args.command });
    if (args.json) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) console.log(`OK command ${lane}: ${args.command}`);
    else console.error(formatViolation(result.violations[0]));
    return result.ok ? 0 : 1;
  }
  const mode = args.mode ?? "staged";
  const files = gatherChanges({ root: ROOT, mode, base: args.base });
  const result = evaluateChange({ policy, lane, files, fromEnv });
  if (args.json) {
    console.log(JSON.stringify({ ok: result.ok, lane, mode, base: args.base, fileCount: result.fileCount, lineCount: result.lineCount, violations: result.violations }, null, 2));
  } else if (result.ok) {
    console.log(`OK guard ${lane}: ${result.fileCount} file(s), ${result.lineCount} added line(s) [guard v${GUARD_VERSION}]`);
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
