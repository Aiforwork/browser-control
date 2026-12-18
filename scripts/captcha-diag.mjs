#!/usr/bin/env node
// scripts/captcha-diag.mjs — turn a huge log into the failing lines only.
//
// A 900-line eval log is noise to an agent: the signal is 1-3 lines. This
// reader prints only matching failure lines (with line numbers) plus optional
// context, and never rewrites or truncates the source log.
//
// Usage:
//   node scripts/captcha-diag.mjs --log test/live-run.log
//   node scripts/captcha-diag.mjs --log run.log --context 2 --json
//   node scripts/captcha-diag.mjs --log run.log --pattern 'E_TIMEOUT|BLOCKED'
//   node scripts/captcha-diag.mjs --self-test
//   node scripts/captcha-diag.mjs < run.log        (stdin)

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_FAILURE = /\b(?:FAIL|FAILED|ERROR|FATAL|BLOCKED)\b|\bE_[A-Z0-9_]{2,}\b|^\s*not ok\b|✗|✘/;

export function buildPattern(source) {
  if (!source) return DEFAULT_FAILURE;
  return new RegExp(source, "i");
}

// lines: string[]; returns { scanned, matched, truncated, lines: [{line, kind, text}] }
export function scanLines(lines, opts = {}) {
  const pattern = opts.pattern instanceof RegExp ? opts.pattern : buildPattern(opts.pattern);
  const context = Math.max(0, Number(opts.context ?? 0));
  const max = Math.max(1, Number(opts.max ?? 40));
  const onlyFail = opts.onlyFail !== false;
  const total = lines.length;
  const hits = [];
  for (let i = 0; i < total; i++) if (pattern.test(lines[i])) hits.push(i);
  if (!onlyFail) {
    const shown = lines.slice(0, max).map((text, i) => ({ line: i + 1, kind: "line", text }));
    return { scanned: total, matched: total, truncated: total > max, lines: shown };
  }
  const keep = new Set();
  for (const hit of hits.slice(0, max)) {
    for (let i = Math.max(0, hit - context); i <= Math.min(total - 1, hit + context); i++) keep.add(i);
  }
  const out = [...keep]
    .sort((a, b) => a - b)
    .map((i) => ({ line: i + 1, kind: hits.includes(i) ? "match" : "context", text: lines[i] }));
  return { scanned: total, matched: hits.length, truncated: hits.length > max, lines: out };
}

export function formatReport(report, opts = {}) {
  if (opts.json) return JSON.stringify(report, null, 2);
  return report.lines
    .map((l) => (l.kind === "match" ? `L${l.line}: ${l.text}` : `  L${l.line}| ${l.text}`))
    .join("\n");
}

// ------------------------------------------------------------------ self-test
function selfTest() {
  const lines = Array.from({ length: 900 }, (_, i) => (i + 1 === 120 || i + 1 === 640 ? `noise line ${i + 1}` : `ok step ${i + 1}`));
  lines[119] = "FAIL target recaptcha-v2 step page-verify: E_TIMEOUT token missing";
  lines[639] = 'FAIL target xcaptcha step probe: E_NOT_INTERACTIVE "occluded"';
  const checks = [];
  const check = (name, fn) => {
    try {
      fn();
      checks.push(name);
    } catch (e) {
      console.error(`FAIL diag self-test: ${name}: ${e.message}`);
      process.exitCode = 1;
    }
  };
  const ok = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };
  check("900-line log keeps only failure lines", () => {
    const r = scanLines(lines, {});
    ok(r.scanned === 900, `scanned=${r.scanned}`);
    ok(r.matched === 2, `matched=${r.matched}`);
    ok(r.lines.length === 2, `shown=${r.lines.length}`);
    ok(r.lines[0].line === 120 && r.lines[1].line === 640, "line numbers lost");
    ok(/E_TIMEOUT/.test(r.lines[0].text), "text lost");
  });
  check("context expands around each hit", () => {
    const r = scanLines(lines, { context: 1 });
    ok(r.lines.length === 6, `shown=${r.lines.length}`);
    ok(r.lines.filter((l) => l.kind === "context").length === 4, "context rows wrong");
  });
  check("max caps hits and marks truncation", () => {
    const r = scanLines(lines, { max: 1 });
    ok(r.matched === 2 && r.lines.length === 1 && r.truncated === true, JSON.stringify({ m: r.matched, n: r.lines.length, t: r.truncated }));
  });
  check("custom pattern narrows the report", () => {
    const r = scanLines(lines, { pattern: "E_NOT_INTERACTIVE" });
    ok(r.matched === 1 && r.lines[0].line === 640, JSON.stringify(r.lines));
  });
  check("--all disables failure-only filtering", () => {
    const r = scanLines(lines, { onlyFail: false, max: 5 });
    ok(r.lines.length === 5 && r.truncated === true, JSON.stringify({ n: r.lines.length }));
  });
  check("clean log reports zero matches", () => {
    const r = scanLines(Array.from({ length: 900 }, (_, i) => `ok ${i}`), {});
    ok(r.matched === 0 && r.lines.length === 0, "clean log produced output");
  });
  check("default format keeps one failure per line number", () => {
    const text = formatReport(scanLines(lines, {}));
    ok(text.split("\n").length === 2, text);
    ok(/^L120: FAIL/m.test(text), text);
  });
  check("json format is machine readable", () => {
    const parsed = JSON.parse(formatReport(scanLines(lines, {}), { json: true }));
    ok(parsed.matched === 2 && Array.isArray(parsed.lines), "bad json shape");
  });
  if (process.exitCode) return;
  console.log(`OK diag self-test: ${checks.length} checks (900-line log -> 2 failure lines, context, max, pattern, json)`);
}

// ----------------------------------------------------------------------- CLI
function parseArgv(argv) {
  const out = { log: null, json: false, onlyFail: true, context: 0, max: 40, pattern: null, selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--log") out.log = argv[++i];
    else if (a === "--only-fail") out.onlyFail = true;
    else if (a === "--all") out.onlyFail = false;
    else if (a === "--pattern") out.pattern = argv[++i];
    else if (a === "--context") out.context = Number(argv[++i]);
    else if (a === "--max") out.max = Number(argv[++i]);
    else if (a === "--json") out.json = true;
    else if (a === "--self-test") out.selfTest = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (!a.startsWith("-") && !out.log) out.log = a;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgv(process.argv.slice(2));
  if (args.help) {
    console.log("node scripts/captcha-diag.mjs [--log <file>] [--only-fail|--all] [--pattern <re>] [--context <n>] [--max <n>] [--json] [--self-test]");
    return 0;
  }
  if (args.selfTest) {
    selfTest();
    return process.exitCode ? 1 : 0;
  }
  if (Number.isNaN(args.context) || Number.isNaN(args.max)) throw new Error("--context and --max need a number");
  const text = args.log ? readFileSync(args.log, "utf8") : readFileSync(0, "utf8");
  const report = scanLines(text.split(/\r?\n/), {
    pattern: args.pattern,
    context: args.context,
    max: args.max,
    onlyFail: args.onlyFail,
  });
  if (args.json) console.log(formatReport(report, { json: true }));
  else if (report.lines.length) console.log(formatReport(report));
  const suffix = report.truncated ? ` (truncated at --max ${args.max})` : "";
  console.error(`# diag: ${report.scanned} lines, ${report.matched} matched, ${report.lines.length} shown${suffix}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(`ERROR diag: ${e.message}`);
    process.exitCode = 2;
  }
}
