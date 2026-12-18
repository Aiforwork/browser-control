import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FAIL_PATTERNS, formatResult, isFailureLine, scanLines } from "../../scripts/fail-lines.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/fail-lines.mjs", import.meta.url));
const fixture = () => Array.from({ length: 900 }, (_, i) =>
  i + 1 === 120 || i + 1 === 640 ? `step ${i + 1} FAILED: E_TIMEOUT after 3000ms` : `ok step ${i + 1}`);

test("900-line fixture prints only the two failure lines", () => {
  const r = scanLines(fixture());
  assert.equal(r.total, 900);
  assert.equal(r.matchCount, 2);
  assert.equal(r.shown, 2);
  assert.deepEqual(r.hitLines, [120, 640]);
  assert.ok(r.lines.every((l) => l.kind === "match"));
  const text = formatResult(r);
  const lines = text.split("\n");
  assert.equal(lines.length, 3, "header + two failures");
  assert.doesNotMatch(text, /ok step/);
  assert.match(text, /^scanned 900 lines, 2 failure line\(s\)/);
});

test("context keeps neighbours but marks them as context", () => {
  const r = scanLines(fixture(), { context: 1 });
  assert.equal(r.matchCount, 2);
  assert.equal(r.shown, 6);
  assert.deepEqual(r.lines.map((l) => l.line), [119, 120, 121, 639, 640, 641]);
  assert.equal(r.lines.filter((l) => l.kind === "match").length, 2);
});

test("zero-failure summaries are not failures", () => {
  for (const line of ["tests 637 pass, 0 failed", "0 failures", "no failures detected", "   "]) {
    assert.equal(isFailureLine(line), false, line);
  }
});

test("real failure signals are matched", () => {
  for (const line of ["E_TOKEN_MISSING after verify", "AssertionError: expected 2", "not ok 7 - touch", "FAIL group C", "panic: nil map"]) {
    assert.equal(isFailureLine(line), true, line);
  }
  assert.ok(FAIL_PATTERNS.length >= 8);
});

test("no failures formats a clear empty result", () => {
  const r = scanLines(["ok 1", "ok 2"]);
  assert.equal(r.matchCount, 0);
  assert.match(formatResult(r), /\(no failure lines\)$/);
});

test("CLI JSON and --fail-on-hit exit codes", () => {
  const dir = mkdtempSync(join(tmpdir(), "fail-lines-test-"));
  const log = join(dir, "run.log");
  writeFileSync(log, fixture().join("\n"));
  try {
    const json = spawnSync(process.execPath, [SCRIPT, "--log", log, "--json"], { encoding: "utf8" });
    assert.equal(json.status, 0);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.scanned, 900);
    assert.deepEqual(parsed.hits, [120, 640]);
    assert.equal(parsed.lines.length, 2);

    const strict = spawnSync(process.execPath, [SCRIPT, "--log", log, "--fail-on-hit"], { encoding: "utf8" });
    assert.equal(strict.status, 1);
    assert.match(strict.stdout, /2 failure line\(s\)/);

    const clean = join(dir, "clean.log");
    writeFileSync(clean, "ok 1\nok 2\n");
    assert.equal(spawnSync(process.execPath, [SCRIPT, "--log", clean, "--fail-on-hit"]).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--max caps output and marks truncation", () => {
  const r = scanLines(fixture(), { max: 1 });
  assert.equal(r.matchCount, 2);
  assert.equal(r.shown, 1);
  assert.deepEqual(r.hitLines, [120]);
  assert.equal(r.truncated, true);
  assert.equal(r.omitted, 1);
  assert.match(formatResult(r), /truncated: 1 more failure line\(s\) omitted/);
  const json = JSON.parse(formatResult(r, { json: true }));
  assert.equal(json.truncated, true);
  assert.equal(json.omitted, 1);
  assert.equal(json.lines.length, 1);
});

test("the 900-line CLI digest stays under 5 printed lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "fail-lines-cli-"));
  const log = join(dir, "run.log");
  writeFileSync(log, fixture().join("\n"));
  try {
    const r = spawnSync(process.execPath, [SCRIPT, "--log", log], { encoding: "utf8" });
    assert.equal(r.status, 0);
    const printed = r.stdout.trim().split(/\r?\n/);
    assert.ok(printed.length <= 5, `printed ${printed.length} lines`);
    assert.ok(printed.some((l) => l.includes("E_TIMEOUT")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing log is a usage error (exit 2)", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--log", join(tmpdir(), "does-not-exist-900.log")], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /ERROR fail-lines/);
});
