#!/usr/bin/env node
// mcp/doctor.mjs - diagnose the MCP environment on a new machine (no agent).
//
// Usage: node doctor.mjs            (human-readable)
//        node doctor.mjs --json     (machine-readable)
// Exit: 0 = no blocking problem, 1 = blocking problem, 2 = source not found.
//
// No machine-specific absolute path is baked in: the source is resolved from
// OPENCODE_CHROME_MCP_DIR, this package, or <cwd>/mcp.

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { request as httpRequest } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const JSON_OUT = process.argv.includes("--json");
const PORT = Number(process.env.OPENCODE_CHROME_PORT || 18760);
const HOST = process.env.OPENCODE_CHROME_HOST || "127.0.0.1";
const DEPS = ["@modelcontextprotocol/sdk", "ws", "zod"];

const rows = [];
const add = (name, ok, detail, hint) => rows.push({ name, ok, detail, hint });

// 1. Node
{
  const v = process.versions.node;
  const major = Number(v.split(".")[0]);
  add("node", major >= 18, `v${v}`, major >= 18 ? null : "Can Node >= 18 (ESM + fetch)");
}

// 2. MCP source (this package, an override, or <cwd>/mcp)
const candidates = [process.env.OPENCODE_CHROME_MCP_DIR, HERE, join(process.cwd(), "mcp")].filter(Boolean);
let source = null;
for (const dir of candidates) {
  if (existsSync(join(resolve(dir), "src", "index.js"))) {
    source = resolve(dir);
    break;
  }
}
add("mcp-source", Boolean(source), source ?? "(khong thay)", source ? null : "Dat OPENCODE_CHROME_MCP_DIR");

// 3. Dependencies
const depDirs = [...new Set([HERE, source].filter(Boolean))];
const depDir = depDirs.find((d) => DEPS.every((m) => existsSync(join(d, "node_modules", m)))) ?? null;
add(
  "dependencies",
  Boolean(depDir),
  depDir ? `node_modules ok (${depDir})` : `thieu trong: ${depDirs.join(", ")}`,
  depDir ? null : `npm --prefix "${source ?? HERE}" install`,
);

// 4. Version extension <-> MCP
{
  let extV = null;
  for (const m of [resolve(HERE, "..", "manifest.json"), resolve(process.cwd(), "manifest.json")]) {
    if (!existsSync(m)) continue;
    try {
      extV = JSON.parse(readFileSync(m, "utf8")).version;
      break;
    } catch {}
  }
  let mcpV = null;
  try {
    mcpV = JSON.parse(readFileSync(resolve(HERE, "package.json"), "utf8")).version;
  } catch {}
  const ok = Boolean(extV && mcpV && extV === mcpV);
  add("version-match", ok, `extension=${extV ?? "?"} mcp=${mcpV ?? "?"}`, ok ? null : "dong bo version manifest.json va mcp/package.json");
}

// 5. Token pairing
{
  const envTok = String(process.env.OPENCODE_CHROME_TOKEN || "").trim();
  let fileTok = "";
  try {
    const p = join(process.env.USERPROFILE || process.env.HOME || ".", ".opencode-chrome-token");
    if (existsSync(p)) fileTok = readFileSync(p, "utf8").trim();
  } catch {}
  const on = Boolean(envTok || fileTok);
  add("pairing-token", true, on ? `bat (${envTok ? "env" : "file"})` : "tat (khong can token)", on ? "Popup extension phai nhap DUNG token nay, sai -> E_AUTH" : null);
}

// 6. Module resolve: the SDK is ESM-only, so require.resolve misses "exports".
// Spawn node with cwd = depDir so resolution matches the real run.
{
  let ok = false;
  let detail = "khong resolve duoc";
  try {
    const { execFileSync } = await import("node:child_process");
    execFileSync(
      process.execPath,
      ["--input-type=module", "-e", 'await import("@modelcontextprotocol/sdk/server/mcp.js"); await import("ws"); await import("zod");'],
      { cwd: depDir ?? HERE, stdio: "pipe", timeout: 15000 },
    );
    ok = true;
    detail = "ws + sdk + zod import ok";
  } catch (e) {
    detail = String(e.stderr?.toString?.() || e.message || e).trim().split(/\r?\n/)[0].slice(0, 120);
  }
  add("module-resolve", ok, detail, ok ? null : `npm --prefix "${depDir ?? HERE}" install`);
}

// 7. Bridge port + extension paired (read /health, do not open a second WS)
const portOk = await new Promise((res) => {
  const net = require("node:net");
  const s = net.connect({ host: HOST, port: PORT });
  const done = (ok, detail) => {
    s.destroy();
    res({ ok, detail });
  };
  s.setTimeout(1200);
  s.once("connect", () => done(true, `${HOST}:${PORT} dang mo`));
  s.once("timeout", () => done(false, `${HOST}:${PORT} timeout`));
  s.once("error", (e) => done(false, `${HOST}:${PORT} ${e.code || e.message}`));
});
add("bridge-port", portOk.ok, portOk.detail, portOk.ok ? null : "Mo Chrome + load extension, hoac kiem tra OPENCODE_CHROME_PORT");

if (portOk.ok) {
  const health = await new Promise((res) => {
    const timer = setTimeout(() => res({ ok: false, detail: "timeout /health" }), 2500);
    const req = httpRequest({ host: HOST, port: PORT, path: "/health", method: "GET", timeout: 2000 }, (r) => {
      let body = "";
      r.setEncoding("utf8");
      r.on("data", (c) => (body += c));
      r.on("end", () => {
        clearTimeout(timer);
        try {
          const j = JSON.parse(body);
          const n = Number(j.extensions || 0);
          res({ ok: n > 0, detail: `extensions=${n} clients=${j.clients ?? 0} uptime=${j.uptime ?? 0}s` });
        } catch {
          res({ ok: false, detail: `health khong phai JSON: ${body.slice(0, 80)}` });
        }
      });
    });
    req.on("timeout", () => {
      clearTimeout(timer);
      req.destroy();
      res({ ok: false, detail: "timeout /health" });
    });
    req.on("error", (e) => {
      clearTimeout(timer);
      res({ ok: false, detail: e.code || e.message });
    });
    req.end();
  });
  add("extension-paired", health.ok, health.detail, health.ok ? null : "Mo popup extension, bam Ket noi");
}

const blockers = rows.filter((r) => !r.ok && !["bridge-port", "extension-paired"].includes(r.name));

if (JSON_OUT) {
  console.log(JSON.stringify({ source, depDir, rows }, null, 2));
} else {
  console.log(`\nOpenCode Chrome MCP doctor\nsource: ${source ?? "?"}\n`);
  for (const r of rows) {
    console.log(`  ${r.ok ? "OK  " : "FAIL"} ${r.name.padEnd(18)} ${r.detail}`);
    if (!r.ok && r.hint) console.log(`       -> ${r.hint}`);
  }
  const bad = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - bad}/${rows.length} ok`);
}

process.exit(blockers.length ? 1 : 0);
