#!/usr/bin/env node
// scripts/audit-worktrees.mjs — read-only audit for the extension repo.
//
// Reports: worktrees vs origin/main, dirty state, last commit, lib file sizes,
// total gzip vs the gate budget, and top modules. Never deletes or mutates.
//
// Usage:
//   node scripts/audit-worktrees.mjs
//   node scripts/audit-worktrees.mjs --json
//   node scripts/audit-worktrees.mjs --root D:\Tools\opencode-chrome-extension

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const args = process.argv.slice(2);
const json = args.includes("--json");
const rootIdx = args.indexOf("--root");
const root = rootIdx >= 0 ? args[rootIdx + 1] : process.cwd();

function git(repo, argv) {
  try {
    return execFileSync("git", ["-C", repo, ...argv], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 15000,
    }).trim();
  } catch {
    return null;
  }
}

function parseWorktrees(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      if (cur) out.push(cur);
      cur = { path: line.slice(9).trim(), branch: null, head: null, locked: null };
    } else if (cur && line.startsWith("HEAD ")) cur.head = line.slice(5).trim();
    else if (cur && line.startsWith("branch ")) cur.branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
    else if (cur && line.startsWith("detached")) cur.branch = "(detached)";
    else if (cur && line.startsWith("locked")) cur.locked = line.slice(6).trim() || "locked";
  }
  if (cur) out.push(cur);
  return out;
}

function walkFiles(dir, acc = []) {
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, acc);
    else if (e.isFile() && /\.(mjs|js)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

function kb(n) {
  return Math.round((n / 1024) * 10) / 10;
}

function budget() {
  try {
    const src = readFileSync(join(root, "scripts/gate.mjs"), "utf8");
    const m = src.match(/TOTAL_GZIP_BUDGET_KB\s*=\s*(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

const worktrees = parseWorktrees(git(root, ["worktree", "list", "--porcelain"]));
const base = git(root, ["rev-parse", "--verify", "origin/main"])
  ? "origin/main"
  : git(root, ["rev-parse", "--verify", "main"])
    ? "main"
    : null;

for (const wt of worktrees) {
  const cnt = base ? git(wt.path, ["rev-list", "--left-right", "--count", `${base}...HEAD`]) : null;
  const m = cnt ? cnt.split(/\s+/).map(Number) : [];
  wt.behind = Number.isFinite(m[0]) ? m[0] : null;
  wt.ahead = Number.isFinite(m[1]) ? m[1] : null;
  const st = git(wt.path, ["status", "--porcelain"]);
  wt.dirty = st ? st.split(/\r?\n/).filter(Boolean).length : null;
  wt.lastCommit = git(wt.path, ["log", "-1", "--format=%cI"]);
  wt.suggestion =
    wt.dirty > 0 || wt.ahead > 0 ? "keep" : wt.behind > 50 ? "review/remove" : "keep";
}

const libFiles = walkFiles(join(root, "lib"))
  .map((p) => {
    const b = readFileSync(p);
    return {
      file: relative(root, p).replace(/\\/g, "/"),
      raw: b.length,
      gzip: gzipSync(b, { level: 9 }).length,
      buf: b,
    };
  })
  .sort((a, b) => b.gzip - a.gzip);

// Match scripts/gate.mjs: one gzip stream over all lib files, sorted paths.
const ordered = [...libFiles].sort((a, b) => a.file.localeCompare(b.file));
const totalGzip = gzipSync(Buffer.concat(ordered.map((f) => f.buf)), { level: 9 }).length;
const totalRaw = libFiles.reduce((n, f) => n + f.raw, 0);
const cap = budget();

const report = {
  root,
  base,
  budgetKb: cap,
  totalGzipKb: kb(totalGzip),
  totalRawKb: kb(totalRaw),
  overBudget: cap != null && totalGzip / 1024 >= cap,
  worktrees,
  topModules: libFiles.slice(0, 12).map((f) => ({ file: f.file, raw: f.raw, gzip: f.gzip, rawKb: kb(f.raw), gzipKb: kb(f.gzip) })),
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log(`# Worktree + module audit`);
console.log(`Root: ${root}`);
console.log(`Base: ${base ?? "(none)"}`);
console.log(`Budget: ${cap ?? "?"}KB gzip | Actual: ${report.totalGzipKb}KB | Over: ${report.overBudget ? "YES" : "no"}`);
console.log("");
console.log("## Worktrees");
console.log("| Path | Branch | Ahead | Behind | Dirty | Last commit | Suggest |");
console.log("|---|---|---:|---:|---:|---|---|");
for (const w of worktrees) {
  console.log(
    `| ${w.path} | ${w.branch ?? "?"} | ${w.ahead ?? "?"} | ${w.behind ?? "?"} | ${w.dirty ?? "?"} | ${w.lastCommit ?? "?"} | ${w.suggestion} |`,
  );
}
console.log("");
console.log("## Top lib modules");
console.log("| File | Raw KB | Gzip KB |");
console.log("|---|---:|---:|");
for (const f of report.topModules) {
  console.log(`| ${f.file} | ${f.rawKb} | ${f.gzipKb} |`);
}
console.log("");
if (report.overBudget) console.log("WARNING: lib gzip is at/over the gate budget.");
console.log("Read-only audit; no worktree was removed.");
