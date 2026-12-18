#!/usr/bin/env node
// scripts/setup-human-hooks.mjs — install the lane guard as a git pre-commit hook.
//
// The repo already keeps hooks in .githooks; this script only points git at it
// and verifies that node + the guard are present. Run once per clone/worktree.
//
// Usage: node scripts/setup-human-hooks.mjs [--check]

import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const checkOnly = process.argv.includes("--check");

function git(args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error((r.stderr || "").trim() || `git ${args.join(" ")} failed`);
  return (r.stdout || "").trim();
}

try {
  const node = spawnSync("node", ["-v"], { encoding: "utf8" });
  if (node.status !== 0) throw new Error("node is not on PATH");
  if (!existsSync(join(ROOT, "scripts/program-guard.mjs"))) throw new Error("scripts/program-guard.mjs is missing");
  if (!existsSync(join(ROOT, ".githooks/pre-commit"))) throw new Error(".githooks/pre-commit is missing");

  const current = spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd: ROOT, encoding: "utf8" });
  const hooksPath = (current.stdout || "").trim();
  if (checkOnly) {
    console.log(hooksPath === ".githooks" ? "OK hooks: core.hooksPath=.githooks" : `FAIL hooks: core.hooksPath=${hooksPath || "<unset>"} (run without --check)`);
    process.exitCode = hooksPath === ".githooks" ? 0 : 1;
  } else {
    git(["config", "core.hooksPath", ".githooks"]);
    console.log("OK hooks: core.hooksPath=.githooks");
    console.log("  pre-commit -> node scripts/program-guard.mjs --staged");
    console.log("  set AGENT_LANE only when acting as integrator");
  }
} catch (e) {
  console.error(`ERROR hooks: ${e.message}`);
  process.exitCode = 2;
}
