#!/usr/bin/env node
// mcp/launcher.mjs - start the MCP server from wherever this package lives.
//
// The extension repo is the source of truth for the MCP package; a mirror
// checkout is a copy. This file therefore resolves candidates at runtime and
// never hardcodes a machine-specific absolute path.
//
// Priority:
//   1. OPENCODE_CHROME_MCP_DIR            (explicit override)
//   2. this directory                     (the package that shipped with the zip)
//   3. <cwd>/mcp                          (running from the repo root)
//
// The first candidate that has both src/index.js and node_modules wins. A fresh
// clone/zip has no node_modules, so it is installed once on demand.
//
// Usage: node launcher.mjs [--check]

import { spawn, spawnSync } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const LAUNCHER_PATH = fileURLToPath(import.meta.url);
const HERE = dirname(LAUNCHER_PATH);
const DEPS = ["@modelcontextprotocol/sdk", "ws", "zod"];
const CHECK_ONLY = process.argv.includes("--check");

const CANDIDATES = [
  ...new Set([process.env.OPENCODE_CHROME_MCP_DIR, HERE, join(process.cwd(), "mcp")].filter(Boolean).map((d) => resolve(d))),
];

const hasDeps = (dir) => DEPS.every((m) => existsSync(join(dir, "node_modules", m)));

function scan() {
  const found = [];
  for (const dir of CANDIDATES) {
    const abs = resolve(dir);
    if (found.some((f) => f.dir === abs)) continue;
    const entry = join(abs, "src", "index.js");
    if (existsSync(entry)) found.push({ dir: abs, entry, deps: hasDeps(abs) });
  }
  return found;
}

const pinned = process.env.OPENCODE_CHROME_MCP_DIR
  ? resolve(process.env.OPENCODE_CHROME_MCP_DIR)
  : null;
const found = scan();
const chosen = pinned ? found.find((c) => c.dir === pinned) ?? null : found.find((c) => c.deps) ?? found[0] ?? null;

if (CHECK_ONLY) {
  console.log(JSON.stringify({ here: HERE, pinned, candidates: CANDIDATES, found, chosen: chosen?.dir ?? null }, null, 2));
  process.exit(chosen?.deps ? 0 : 1);
}

if (pinned && !chosen) {
  console.error(`[opencode-chrome-mcp] OPENCODE_CHROME_MCP_DIR=${pinned} nhung khong thay src/index.js o do.`);
  process.exit(2);
}

if (!chosen) {
  console.error("[opencode-chrome-mcp] Khong tim thay src/index.js.\n  Dat OPENCODE_CHROME_MCP_DIR tro toi thu muc chua mcp/src/index.js.");
  process.exit(2);
}

function isTruthyEnv(v) {
  if (v === undefined) return false;
  const s = String(v).trim().toLowerCase();
  return s !== "" && s !== "0" && s !== "false" && s !== "no";
}

function autoinstallEnabled() {
  if (isTruthyEnv(process.env.OPENCODE_CHROME_MCP_INSTALLED)) return false;
  if (isTruthyEnv(process.env.CI)) return false;
  const raw = process.env.OPENCODE_CHROME_MCP_AUTOINSTALL;
  if (raw === undefined || raw === "") return true;
  const s = String(raw).trim().toLowerCase();
  return s !== "0" && s !== "false" && s !== "no";
}

function installLockPath() {
  return join(chosen.dir, ".opencode-mcp-install.lock");
}

function acquireInstallLock() {
  const lock = installLockPath();
  if (existsSync(lock)) {
    try {
      const ageMs = Date.now() - Number(readFileSync(lock, "utf8").trim() || 0);
      if (ageMs >= 0 && ageMs < 180000) return null;
    } catch {}
  }
  try {
    writeFileSync(lock, String(Date.now()), "utf8");
    return lock;
  } catch {
    return null;
  }
}

function releaseInstallLock(lock) {
  if (!lock) return;
  try {
    unlinkSync(lock);
  } catch {}
}

function hasNpm() {
  const probe = spawnSync(process.platform === "win32" ? "npm --version" : "npm", process.platform === "win32" ? [] : ["--version"], {
    stdio: "pipe",
    shell: process.platform === "win32",
    encoding: "utf8",
    timeout: 20000,
  });
  if (probe.error) return { ok: false, reason: probe.error.code || probe.error.message };
  if (probe.status !== 0) return { ok: false, reason: `npm --version exit ${probe.status}` };
  return { ok: true, version: String(probe.stdout || "").trim().split(/\r?\n/)[0] };
}

function reportMissing(reason) {
  const missing = DEPS.filter((m) => !existsSync(join(chosen.dir, "node_modules", m)));
  if (reason) console.error(`[opencode-chrome-mcp] ${reason}`);
  console.error(
    `[opencode-chrome-mcp] Thieu dependency trong ${chosen.dir}: ${missing.join(", ")}.\n` +
      `  Chay: npm --prefix "${chosen.dir}" install`,
  );
  process.exit(3);
}

function installFailureReason(res) {
  if (!res) return null;
  const err = res.error;
  if (err) {
    if (err.code === "ENOENT") return "khong tim thay lenh npm trong PATH. Cai Node/npm roi mo lai IDE.";
    if (err.code === "ETIMEDOUT") return "npm install qua 120s (mang cham hoac registry khong truy cap duoc).";
    return `npm install khong chay duoc: ${err.code || err.message}`;
  }
  if (res.signal) return `npm install bi dung boi ${res.signal}.`;
  if (res.status !== 0) return `npm install that bai (exit ${res.status}).`;
  return null;
}

function execSelf(extraEnv) {
  const child = spawn(process.execPath, [LAUNCHER_PATH, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: extraEnv,
    cwd: chosen.dir,
    windowsHide: true,
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      try {
        child.kill(sig);
      } catch {}
    });
  }
  child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
  child.on("error", (e) => {
    console.error(`[opencode-chrome-mcp] khong chay lai duoc launcher: ${e?.message ?? e}`);
    process.exit(4);
  });
}

if (!chosen.deps) {
  if (!autoinstallEnabled()) reportMissing();

  const lock = acquireInstallLock();
  if (!lock) reportMissing("mot tien trinh khac dang cai dependency (lock con hieu luc), khong cai chong.");

  const npm = hasNpm();
  if (!npm.ok) {
    releaseInstallLock(lock);
    reportMissing(`khong tim thay lenh npm trong PATH (${npm.reason}). Cai Node/npm roi mo lai IDE.`);
  }

  try {
    const npmArgs = "install --ignore-scripts --no-audit --no-fund";
    const useShell = process.platform === "win32";
    const res = spawnSync(
      useShell ? `npm ${npmArgs}` : "npm",
      useShell ? [] : npmArgs.split(" "),
      { cwd: chosen.dir, timeout: 120000, stdio: "pipe", shell: useShell, encoding: "utf8" },
    );
    if (res.error || res.status !== 0) {
      if (res.stderr) {
        const tail = res.stderr.trimEnd().split(/\r?\n/).slice(-3).join("\n");
        if (tail) console.error(tail);
      }
      reportMissing(installFailureReason(res));
    }
  } finally {
    releaseInstallLock(lock);
  }

  if (!hasDeps(chosen.dir)) reportMissing();
  console.error("[opencode-chrome-mcp] da cai dependency, tiep tuc khoi dong");
  execSelf({ ...process.env, OPENCODE_CHROME_MCP_INSTALLED: "1" });
  await new Promise(() => {});
}

if (process.env.OPENCODE_CHROME_MCP_DEBUG === "1") {
  console.error(`[opencode-chrome-mcp] using ${chosen.entry}`);
}

const child = spawn(process.execPath, [chosen.entry, ...process.argv.slice(2)], {
  cwd: chosen.dir,
  stdio: "inherit",
  env: process.env,
  windowsHide: true,
});

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    try {
      child.kill(sig);
    } catch {}
  });
}

child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
child.on("error", (e) => {
  console.error(`[opencode-chrome-mcp] khong chay duoc ${chosen.entry}: ${e?.message ?? e}`);
  process.exit(4);
});
