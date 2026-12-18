#!/usr/bin/env node
// scripts/diag.mjs — run a command or read a log, print only the failing lines.
//
// Wraps fail-lines.mjs: same failure regex table, plus command execution and a
// one-line summary that names the first file:line. The raw output is always
// teed to a file so a human can still open the full log.
//
// Usage:
//   node scripts/diag.mjs -- node --test "test/**/*.test.mjs"
//   node scripts/diag.mjs --log gate.log --context 1 --max 20
//   node scripts/diag.mjs --log gate.log --json --fail-on-hit
//   node scripts/diag.mjs --self-test
//
// Exit: 0 = scanned, 1 = --fail-on-hit and hits found, 2 = usage/IO.

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { isFailureLine, scanLines } from "./fail-lines.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCATION_RE = /([A-Za-z]:[\\/][^\s:]*|[\w.@-]+(?:[\\/][\w.@-]+)*\.(?:mjs|cjs|js|ts|json|log|txt|md)):(\d+)(?::\d+)?/;

export function firstLocation(lines, hitLines) {
  const firstHit = hitLines?.[0];
  if (!firstHit) return { location: "none", message: "(no failure lines)" };
  const index = firstHit - 1;
  const message = cleanMessage(lines[index]);
  // Node prints `test at file:line` after the failing test name, so look below
  // too; nearest wins, and ties prefer the following line deterministically.
  for (let d = 0; d <= 5; d++) {
    for (const i of d === 0 ? [index] : [index + d, index - d]) {
      if (i < 0 || i >= lines.length) continue;
      const m = LOCATION_RE.exec(String(lines[i] ?? ""));
      if (m) return { location: `${m[1]}:${m[2]}`, message };
    }
  }
  return { location: `line ${firstHit}`, message };
}

function cleanMessage(line) {
  return String(line ?? "").replace(/^\s*(?:>>|✖|✗|×|not ok|FAIL(?:ED)?)\s*/i, "").trim().slice(0, 160);
}

export function renderDiag({ result, first, rawPath }) {
  const body = result.lines.map((l) => `${l.line}: ${l.kind === "match" ? ">>" : "  "} ${l.text}`);
  const summary = `DIAG ${result.matchCount} fail | first: ${first.location} ${first.message} | ${result.total} lines -> ${result.shown} kept | raw: ${rawPath}`;
  return [...body, summary].join("\n");
}

function runCommand(argv) {
  if (!argv.length) throw new Error("no command after --");
  const r = spawnSync(argv[0], argv.slice(1), { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`cannot run ${argv[0]}: ${r.error.message}`);
  const raw = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const rawPath = join(tmpdir(), `diag-${process.pid}-${Date.now()}.log`);
  writeFileSync(rawPath, raw);
  return { raw, rawPath, exitCode: r.status ?? 2 };
}

function parseArgv(argv) {
  const out = { command: null, log: null, context: 0, max: 50, json: false, failOnHit: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { out.command = argv.slice(i + 1); break; }
    else if (a === "--log") out.log = argv[++i];
    else if (a === "--context") out.context = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--max") out.max = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--json") out.json = true;
    else if (a === "--fail-on-hit") out.failOnHit = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function selfTest() {
  const lines = Array.from({ length: 900 }, (_, i) =>
    i + 1 === 120 ? "test/unit/diag-fixture.test.mjs:42: Error: E_TIMEOUT after 3s" : `ok step ${i + 1}`
  );
  const result = scanLines(lines, { context: 1, max: 1 });
  const first = firstLocation(lines, result.hitLines);
  const rendered = renderDiag({ result, first, rawPath: "<memory>" });
  const checks = [
    ["scans all 900 lines", result.total === 900],
    ["finds exactly 1 failure", result.matchCount === 1],
    ["kept <= 2*max+1", result.shown <= 3],
    ["first names file:line", first.location === "test/unit/diag-fixture.test.mjs:42"],
    ["summary keeps the contract shape", /^DIAG 1 fail \| first: test\/unit\/diag-fixture\.test\.mjs:42 .* \| 900 lines -> 3 kept \| raw: <memory>$/m.test(rendered)],
    ["passing lines do not leak as matches", !result.lines.some((l) => l.kind === "match" && l.text.startsWith("ok"))],
    ["zero-failure summary ignored", !isFailureLine("tests 912 pass, 0 failed")],
    ["spec pass line with error words ignored", !isFailureLine("  ✔ failure path returns E_BAD_ARGS (1ms)")],
    ["node summary fail 0 ignored", !isFailureLine("ℹ fail 0")],
    ["node summary fail 1 still matched", isFailureLine("ℹ fail 1")],
  ];
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) {
    for (const [name] of failed) console.error(`FAIL diag self-test: ${name}`);
    return 1;
  }
  console.log(`OK diag self-test: ${checks.length} checks (900-line fixture, file:line, kept cap, summary shape, false-positive guard)`);
  return 0;
}

function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/diag.mjs -- <cmd...> | --log <file> [--context N] [--max N] [--json] [--fail-on-hit] | --self-test");
    return 0;
  }
  if (args.selfTest) return selfTest();
  if (args.command && args.log) throw new Error("pass either --log or --, not both");
  let raw;
  let rawPath;
  let commandExit = null;
  if (args.command) {
    const run = runCommand(args.command);
    raw = run.raw;
    rawPath = run.rawPath;
    commandExit = run.exitCode;
  } else if (args.log) {
    rawPath = args.log;
    raw = readFileSync(args.log, "utf8");
  } else {
    throw new Error("pass --log <file> or -- <command...>");
  }
  const lines = raw.split(/\r?\n/);
  const result = scanLines(lines, { context: args.context, max: args.max });
  const first = firstLocation(lines, result.hitLines);
  if (args.json) {
    console.log(JSON.stringify({
      command: args.command,
      commandExit,
      raw: rawPath,
      scanned: result.total,
      matchCount: result.matchCount,
      kept: result.shown,
      hits: result.hitLines,
      first,
      truncated: Boolean(result.truncated),
      omitted: result.omitted ?? 0,
      lines: result.lines,
    }, null, 2));
  } else {
    console.log(renderDiag({ result, first, rawPath }));
  }
  return args.failOnHit && result.matchCount > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR diag: ${e.message}`);
    process.exitCode = 2;
  }
}
