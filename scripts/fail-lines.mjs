#!/usr/bin/env node
// scripts/fail-lines.mjs — read a huge log, print only the failing lines.
//
// A 900-line eval log is noise to an agent; the signal is 1-3 lines. This tool
// preserves line numbers, keeps optional context, and never rewrites the source.
//
// Usage:
//   node scripts/fail-lines.mjs --log run.log
//   node scripts/fail-lines.mjs --log run.log --context 2 --max 5 --json
//   node scripts/fail-lines.mjs --log run.log --fail-on-hit
//   Get-Content run.log | node scripts/fail-lines.mjs --stdin
//   node scripts/fail-lines.mjs --self-test
//
// Exit: 0 = scanned (even with hits), 1 = --fail-on-hit and hits found, 2 = usage/IO.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const FAIL_PATTERNS = [
  /\b(?:error|ERR|fatal|exception|unhandled)\b/i,
  /\b(?:fail|failed|failure|failing)\b/i,
  /\b(?:timeout|timed out|ETIMEDOUT)\b/i,
  /\bE_[A-Z][A-Z0-9_]{2,}\b/,
  /^\s*(?:✗|✖|×|not ok)\b/i,
  /^\s*(?:FAIL|FAILED)\b/,
  /\bAssertionError\b/,
  /\b(?:panic|segfault|crash)\b/i,
];

const ANSI = /\u001b\[[0-9;]*m/g;

// Node's spec reporter prints passing test names that may contain words like
// error/failed/E_*. Without this exclusion a green run looks like 100 failures.
export function isPassLine(line) {
  const text = String(line ?? "").replace(ANSI, "").trim();
  if (!text) return false;
  if (/^(?:✔|✓|√)\s/.test(text)) return true;
  if (/^ok\s+\d+\s+-/.test(text)) return true;
  if (/^#\s*pass\b/i.test(text)) return true;
  if (/^ℹ\s+(?:pass\s+\d+|tests|suites|skipped|todo|cancelled|duration_ms|fail\s+0)\b/.test(text)) return true;
  return false;
}

export function isFailureLine(line) {
  const text = String(line ?? "");
  if (!text.trim()) return false;
  if (isPassLine(text)) return false;
  if (/\b0 failed\b|\b0 failures\b|no failures?/i.test(text)) return false;
  return FAIL_PATTERNS.some((re) => re.test(text));
}

const FAIL_MARKER = /^\s*(?:✖|✗|×|not ok|FAIL|FAILED)/i;

export function scanLines(lines, { context = 0, max = Infinity } = {}) {
  const total = lines.length;
  const pass = lines.map((l) => isPassLine(l));
  const hits = [];
  for (let i = 0; i < total; i++) {
    if (!isFailureLine(lines[i])) continue;
    // A passing test may console.error; Node prints that line between two ✔
    // lines. The failing spec still surfaces as ✖/ℹ fail, so drop the noise.
    if (!FAIL_MARKER.test(String(lines[i])) && pass[i - 1] && pass[i + 1]) continue;
    hits.push(i);
  }
  const cap = Number.isFinite(max) && max > 0 ? Math.floor(max) : Infinity;
  const kept = hits.slice(0, cap);
  const truncated = kept.length < hits.length;
  const omitted = hits.length - kept.length;
  const keep = new Set();
  for (const hit of kept) {
    for (let i = Math.max(0, hit - context); i <= Math.min(total - 1, hit + context); i++) keep.add(i);
  }
  const out = [...keep].sort((a, b) => a - b).map((i) => ({
    line: i + 1,
    kind: kept.includes(i) ? "match" : "context",
    text: lines[i],
  }));
  return {
    total,
    matchCount: hits.length,
    shown: out.length,
    lines: out,
    hitLines: kept.map((i) => i + 1),
    truncated,
    omitted,
  };
}

export function formatResult(result, { json = false } = {}) {
  if (json) {
    return JSON.stringify({
      scanned: result.total,
      matchCount: result.matchCount,
      shown: result.shown,
      hits: result.hitLines,
      truncated: Boolean(result.truncated),
      omitted: result.omitted ?? 0,
      lines: result.lines,
    }, null, 2);
  }
  const cut = result.truncated ? ` (truncated: ${result.omitted} more failure line(s) omitted, raise --max)` : "";
  const head = `scanned ${result.total} lines, ${result.matchCount} failure line(s), showing ${result.shown}${cut}`;
  if (!result.matchCount) return `${head}\n(no failure lines)`;
  const body = result.lines.map((l) => `${l.line}: ${l.kind === "match" ? ">>" : "  "} ${l.text}`);
  return [head, ...body].join("\n");
}

function parseArgv(argv) {
  const out = { log: null, stdin: false, context: 0, max: 50, json: false, failOnHit: false, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--log") out.log = argv[++i];
    else if (a === "--stdin") out.stdin = true;
    else if (a === "--context") out.context = Math.max(0, Number(argv[++i]) || 0);
    else if (a === "--max") out.max = Math.max(0, Number(argv[++i]) || 0);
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
    i + 1 === 120 || i + 1 === 640 ? `step ${i + 1} FAILED: E_TIMEOUT after 3000ms` : `ok step ${i + 1}`
  );
  const r = scanLines(lines);
  const rendered = formatResult(r).split("\n");
  const capped = scanLines(lines, { max: 1 });
  const cappedText = formatResult(capped);
  const spaced = scanLines(lines, { context: 1 });
  const checks = [
    ["scans all 900 lines", r.total === 900],
    ["finds exactly 2 failures", r.matchCount === 2],
    ["prints only failure lines without context", r.shown === 2],
    ["reports hit line numbers", String(r.hitLines) === "120,640"],
    ["900-line log collapses to <=5 printed lines", rendered.length <= 5],
    ["failure line survives the collapse", rendered.some((l) => l.includes("E_TIMEOUT after 3000ms"))],
    ["no passing line leaks", !rendered.some((l) => l.includes("ok step"))],
    ["--max caps output and marks truncation", capped.truncated === true && capped.omitted === 1 && /truncated: 1 more/.test(cappedText)],
    ["--context adds marked neighbours", spaced.shown === 6 && spaced.lines.filter((l) => l.kind === "context").length === 4],
    ["ignores zero-failure summary", !isFailureLine("tests 637 pass, 0 failed")],
    ["ignores console noise between pass lines", scanLines(["  ✔ one", "[rpc] notification handler error: bad", "  ✔ two"]).matchCount === 0],
    ["keeps a ✖ line between pass lines", scanLines(["  ✔ one", "  ✖ real failure: E_TIMEOUT", "  ✔ two"]).matchCount === 1],
  ];
  const fail = checks.filter(([, ok]) => !ok);
  if (fail.length) {
    for (const [name] of fail) console.error(`FAIL fail-lines self-test: ${name}`);
    process.exitCode = 1;
    return;
  }
  console.log(`OK fail-lines self-test: ${checks.length} checks (900-line fixture <=5 lines, failure-only, --max truncation, context, summary false-positive)`);
}

function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/fail-lines.mjs --log <file> [--context N] [--max N] [--json] [--fail-on-hit] | --stdin | --self-test");
    return 0;
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  const raw = args.stdin ? readFileSync(0, "utf8") : args.log ? readFileSync(args.log, "utf8") : null;
  if (raw === null) {
    console.error("ERROR fail-lines: pass --log <file> or --stdin");
    return 2;
  }
  const result = scanLines(raw.split(/\r?\n/), { context: args.context, max: args.max });
  console.log(formatResult(result, { json: args.json }));
  if (args.failOnHit && result.matchCount) return 1;
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR fail-lines: ${e.message}`);
    process.exitCode = 2;
  }
}
