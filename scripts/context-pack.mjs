#!/usr/bin/env node
// scripts/context-pack.mjs — the only files a lane may read, byte-capped.
//
// Subagents burn tokens reading files they cannot change. This lists the files
// the lane owns (plus explicitly allowed references), ordered by task relevance,
// and can inline a bounded digest. It refuses paths outside the lane.
//
// Usage:
//   node scripts/context-pack.mjs --lane captcha-platform --task "xcaptcha panel"
//   node scripts/context-pack.mjs --lane captcha-research --include docs/captcha/RESEARCH.md
//   node scripts/context-pack.mjs --lane captcha-platform --task guard --json
//   node scripts/context-pack.mjs --self-test
//
// Exit: 0 = manifest built; 1 = lane/path refused; 2 = internal error.

import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findLane, loadPolicy, matchGlob, normalizePath } from "./agent-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const matchesAny = (patterns, path) => (patterns ?? []).some((p) => matchGlob(p, path));

export function laneCanRead(policy, lane, path) {
  const spec = findLane(policy, lane);
  const p = normalizePath(path);
  if (!spec) return { ok: false, code: "E_LANE_UNKNOWN" };
  if (matchesAny(policy.global_deny, p)) return { ok: false, code: "E_PATH_FORBIDDEN" };
  if (matchesAny(spec.forbidden, p)) return { ok: false, code: "E_PATH_FORBIDDEN" };
  if (!matchesAny(spec.allowed, p)) return { ok: false, code: "E_PATH_NOT_ALLOWED" };
  return { ok: true };
}

export function scorePath(path, task) {
  const words = String(task ?? "").toLowerCase().split(/[^a-z0-9_.-]+/).filter((w) => w.length > 2);
  const hay = path.toLowerCase();
  return words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
}

export function selectFiles(policy, lane, paths, { task = "", maxFiles = 40 } = {}) {
  const allowed = [];
  const refused = [];
  for (const path of paths.map(normalizePath)) {
    const d = laneCanRead(policy, lane, path);
    if (d.ok) allowed.push(path);
    else refused.push({ path, code: d.code });
  }
  allowed.sort((a, b) => scorePath(b, task) - scorePath(a, task) || a.localeCompare(b));
  return { files: allowed.slice(0, maxFiles), omitted: Math.max(0, allowed.length - maxFiles), refused };
}

export function formatManifest(policy, lane, selection, bytesOf = () => 0) {
  const spec = findLane(policy, lane);
  const lines = [`lane ${lane}: ${spec?.purpose ?? "?"}`, `files ${selection.files.length} (omitted ${selection.omitted}, refused ${selection.refused.length})`];
  for (const p of selection.files) lines.push(`  ${String(bytesOf(p)).padStart(8)}  ${p}`);
  for (const r of selection.refused.slice(0, 5)) lines.push(`  REFUSED [${r.code}] ${r.path}`);
  if (selection.refused.length > 5) lines.push(`  +${selection.refused.length - 5} more refused`);
  return lines.join("\n");
}

function gitFiles(root) {
  const run = (args) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${(r.stderr || "").trim()}`);
    return r.stdout.split(/\r?\n/).map(normalizePath).filter(Boolean);
  };
  // Untracked files are visible to a subagent before the first commit, so the
  // pack must include them or it silently hides the file being worked on.
  return [...new Set([...run(["ls-files"]), ...run(["ls-files", "--others", "--exclude-standard"])])];
}

function selfTest() {
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL pack self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const ok = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  const policy = loadPolicy(ROOT);
  check("lane files are selected", () => {
    const r = selectFiles(policy, "captcha-platform", ["test/live/captcha-demo-e2e.mjs", "scripts/captcha-diag.mjs"]);
    ok(r.files.length === 2 && r.refused.length === 0, JSON.stringify(r));
  });
  check("forbidden files are refused", () => {
    const r = selectFiles(policy, "captcha-platform", ["lib/tools.js", "package.json"]);
    ok(r.files.length === 0 && r.refused.length === 2, JSON.stringify(r));
  });
  check("task keywords rank first", () => {
    const r = selectFiles(policy, "captcha-platform", ["agents/captcha/ORCHESTRATION.md", "test/live/captcha-demo-e2e.mjs"], { task: "e2e live" });
    ok(r.files[0] === "test/live/captcha-demo-e2e.mjs", r.files.join(","));
  });
  check("maxFiles caps and reports omissions", () => {
    const paths = ["agents/captcha/a.md", "agents/captcha/b.md", "agents/captcha/c.md"];
    const r = selectFiles(policy, "captcha-platform", paths, { maxFiles: 2 });
    ok(r.files.length === 2 && r.omitted === 1, JSON.stringify(r));
  });
  check("unknown lane fails closed", () => ok(laneCanRead(policy, "ghost", "docs/x").ok === false, "ghost lane allowed"));
  if (process.exitCode) return;
  console.log(`OK pack self-test: ${checks.length} checks (lane select, deny, ranking, cap, unknown lane)`);
}

function main() {
  const argv = process.argv.slice(2);
  const args = { lane: process.env.AGENT_LANE || null, task: "", include: [], maxFiles: 40, maxBytes: 24000, json: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--lane") args.lane = argv[++i];
    else if (a === "--task") args.task = argv[++i];
    else if (a === "--include") args.include = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--max-files") args.maxFiles = Number(argv[++i]);
    else if (a === "--max-bytes") args.maxBytes = Number(argv[++i]);
    else if (a === "--json") args.json = true;
    else if (a === "--self-test") args.selfTest = true;
    else if (a === "--help" || a === "-h") {
      console.log("node scripts/context-pack.mjs --lane <id> [--task <text>] [--include a,b] [--max-files n] [--max-bytes n] [--json] [--self-test]");
      return 0;
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const policy = loadPolicy(ROOT);
  const lane = args.lane;
  if (!lane) {
    console.error("FAIL pack [E_LANE_UNKNOWN] pass --lane or set AGENT_LANE");
    return 1;
  }
  const selection = selectFiles(policy, lane, gitFiles(ROOT), { task: args.task, maxFiles: args.maxFiles });
  if (!findLane(policy, lane)) {
    console.error(`FAIL pack [E_LANE_UNKNOWN] ${lane}`);
    return 1;
  }
  const included = [];
  let used = 0;
  for (const path of args.include) {
    const d = laneCanRead(policy, lane, path);
    if (!d.ok) {
      console.error(`FAIL pack [${d.code}] ${path}: not readable by lane ${lane}`);
      return 1;
    }
    const text = readFileSync(join(ROOT, path), "utf8");
    const room = args.maxBytes - used;
    if (room <= 0) break;
    const slice = text.length > room ? `${text.slice(0, room)}\n[truncated at ${room}/${text.length} chars]` : text;
    used += slice.length;
    included.push({ path, chars: slice.length, text: slice });
  }
  const bytesOf = (p) => {
    try {
      return statSync(join(ROOT, p)).size;
    } catch {
      return 0;
    }
  };
  if (args.json) {
    console.log(JSON.stringify({ lane, task: args.task, ...selection, included }, null, 2));
  } else {
    console.log(formatManifest(policy, lane, selection, bytesOf));
    for (const file of included) console.log(`\n--- ${file.path} (${file.chars} chars) ---\n${file.text}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR pack: ${e.message}`);
    process.exitCode = 2;
  }
}
