import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { isPassLine } from "../../scripts/fail-lines.mjs";
import { firstLocation } from "../../scripts/diag.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DIAG = join(ROOT, "scripts", "diag.mjs");

function fixture(lines) {
  const dir = mkdtempSync(join(tmpdir(), "diag-test-"));
  const file = join(dir, "run.log");
  writeFileSync(file, lines.join("\n"));
  return { dir, file };
}

test("D1: a 900-line log with one error keeps <= 2*max+1 lines and names file:line", () => {
  const lines = Array.from({ length: 900 }, (_, i) =>
    i + 1 === 500 ? "test/unit/diag-fixture.test.mjs:42: Error: E_TIMEOUT after 3000ms" : `ok step ${i + 1}`
  );
  const { dir, file } = fixture(lines);
  try {
    const r = spawnSync(process.execPath, [DIAG, "--log", file, "--context", "1", "--max", "1", "--json"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.matchCount, 1);
    assert.ok(out.lines.length <= 2 * 1 + 1, `kept ${out.lines.length} lines`);
    assert.equal(out.first.location, "test/unit/diag-fixture.test.mjs:42");
    assert.match(out.first.message, /E_TIMEOUT/);
    assert.equal(out.raw, file);
    assert.equal(out.scanned, 900);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D2: --fail-on-hit exits 1 on a hit and 0 on a clean log; summary names file:line", () => {
  const dirty = fixture(Array.from({ length: 900 }, (_, i) =>
    i + 1 === 700 ? "test/unit/diag-fixture.test.mjs:77: FAILED assertion" : `ok ${i + 1}`));
  try {
    const hit = spawnSync(process.execPath, [DIAG, "--log", dirty.file, "--fail-on-hit", "--max", "2"], { encoding: "utf8" });
    assert.equal(hit.status, 1);
    const summary = hit.stdout.trim().split("\n").at(-1);
    assert.match(summary, /^DIAG 1 fail \| first: test\/unit\/diag-fixture\.test\.mjs:77 /);
    assert.match(summary, /900 lines -> 1 kept \| raw: /);
  } finally {
    rmSync(dirty.dir, { recursive: true, force: true });
  }
  const clean = fixture(Array.from({ length: 50 }, (_, i) => `ok ${i + 1}`));
  try {
    const r = spawnSync(process.execPath, [DIAG, "--log", clean.file, "--fail-on-hit"], { encoding: "utf8" });
    assert.equal(r.status, 0);
    assert.match(r.stdout.trim().split("\n").at(-1), /^DIAG 0 fail \| first: none/);
  } finally {
    rmSync(clean.dir, { recursive: true, force: true });
  }
});

test("D3: usage and IO errors exit 2", () => {
  const missing = spawnSync(process.execPath, [DIAG], { encoding: "utf8" });
  assert.equal(missing.status, 2);
  const noFile = spawnSync(process.execPath, [DIAG, "--log", join(tmpdir(), "diag-no-such-file.log")], { encoding: "utf8" });
  assert.equal(noFile.status, 2);
});

test("D4: self-test proves the reducer contract", () => {
  const r = spawnSync(process.execPath, [DIAG, "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK diag self-test/);
});

test("D5: a Node spec log with error words in passing names yields one hit, led by the real failure", () => {
  const passNames = [
    "a failed tool call returns E_BAD_ARGS",
    "retries after error",
    "E_ASSERTION_FAILED path",
    "failure path returns E_BAD_ARGS (1ms)",
  ];
  const lines = [];
  for (let i = 0; i < 103; i += 1) lines.push(`  ✔ ${passNames[i % passNames.length]} #${i} (1ms)`);
  lines.push("  ✖ real failure: E_TIMEOUT (3ms)");
  lines.push("ℹ pass 927");
  lines.push("ℹ fail 0");
  while (lines.length < 900) lines.push(`  ✔ neutral assertion ${lines.length} (1ms)`);
  const { dir, file } = fixture(lines);
  try {
    const r = spawnSync(process.execPath, [DIAG, "--log", file, "--json", "--max", "1"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.matchCount, 1);
    assert.ok(out.kept <= 2 * 1 + 1, `kept ${out.kept}`);
    assert.match(out.first.message, /E_TIMEOUT/);
    assert.ok(!out.lines.some((l) => l.kind === "match" && l.text.includes("✔")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(isPassLine("✔ failure path returns E_BAD_ARGS (1ms)"), true);
  assert.equal(isPassLine("ℹ fail 0"), true);
  assert.equal(isPassLine("ℹ fail 1"), false);
});

test("D6: firstLocation reads the nearest file:line above or below the hit", () => {
  const below = ["ok", "✖ boom", "suite", "detail", "test at test/unit/a.test.mjs:9:2"];
  assert.equal(firstLocation(below, [2]).location, "test/unit/a.test.mjs:9");
  const above = ["ok", "test/unit/above.test.mjs:4:1", "✖ boom", "detail", "test/unit/below.test.mjs:12:3"];
  assert.equal(firstLocation(above, [3]).location, "test/unit/above.test.mjs:4");
});
