import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKS, NON_FIXABLE, score } from "../../scripts/human-signals.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/human-signals.mjs", import.meta.url));

const good = {
  events: { pointerrawupdate: 7, coalesced: 4, beforeinput: 3, compositionstart: 1, compositionend: 1, visibilitychange: 1, focus: 2, blur: 1, pressureMin: 0.1, pressureMax: 0.7, pressureSamples: 3, tiltMax: 4, tiltSamples: 2, pointerTypes: { touch: 3 } },
  globals: { webdriver: false, cdpDomains: [] },
};
const bad = { events: { pointerrawupdate: 0, coalesced: 0 }, globals: { webdriver: true, cdpDomains: ["Runtime"] } };

test("a complete capture scores 10/10", () => {
  const r = score(good);
  assert.equal(r.ok, true, r.line);
  assert.equal(r.passed, CHECKS.length);
  assert.equal(r.total, 10);
  assert.equal(r.na.length, 0);
  assert.match(r.line, /^OK signals: 10\/10 present, 0 N\/A/);
});

test("transport-only gaps are N/A, real gaps are named", () => {
  const r = score(bad);
  assert.equal(r.ok, false);
  assert.equal(r.code, "E_SIGNAL_GAP");
  for (const na of ["pointerrawupdate", "coalesced"]) assert.ok(r.na.includes(na), na);
  for (const gap of ["beforeinput", "webdriver", "cdp-surface"]) assert.ok(r.gaps.includes(gap), gap);
  assert.match(r.line, /^FAIL signals \[E_SIGNAL_GAP\] \d+\/10 present \| gap: /);
});

test("pressure without samples never passes", () => {
  const r = score({ events: { pressureMin: 1, pressureMax: 0 }, globals: {} });
  const pressure = r.results.find((x) => x.id === "pressure");
  assert.equal(pressure.pass, false);
  assert.equal(r.gaps.includes("pressure"), false);
  assert.equal(r.na.includes("pressure"), true);
});

test("non-fixable TLS/JA3/IP rows are explicit", () => {
  for (const name of ["TLS/JA3/JA4", "ASN / IP reputation", "HTTP header order"]) assert.ok(NON_FIXABLE.includes(name), name);
});

test("CLI self-test, passing fixture and failing fixture", () => {
  const self = spawnSync(process.execPath, [SCRIPT, "--self-test"], { encoding: "utf8" });
  assert.equal(self.status, 0, self.stderr);
  assert.match(self.stdout, /^OK signals self-test: \d+ checks/);

  const dir = mkdtempSync(join(tmpdir(), "signals-test-"));
  try {
    const goodFile = join(dir, "good.json");
    const badFile = join(dir, "bad.json");
    writeFileSync(goodFile, JSON.stringify(good));
    writeFileSync(badFile, JSON.stringify(bad));
    const ok = spawnSync(process.execPath, [SCRIPT, "--input", goodFile, "--json"], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const parsed = JSON.parse(ok.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.nonFixable.length, NON_FIXABLE.length);
    const fail = spawnSync(process.execPath, [SCRIPT, "--input", badFile], { encoding: "utf8" });
    assert.equal(fail.status, 1);
    assert.match(fail.stderr, /^FAIL signals \[E_SIGNAL_GAP\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
