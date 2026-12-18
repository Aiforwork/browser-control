import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import {
  buildChromeFlags,
  describePlan,
  findChromeBinary,
  parseArgs,
  validateProbeRows,
} from "../../scripts/wave4-chrome.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("C1: wave4-chrome --self-test passes", () => {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "wave4-chrome.mjs"), "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK wave4-chrome self-test/);
});

test("C2: buildChromeFlags includes offscreen focus-safety and unsafe-extension-debugging", () => {
  const flags = buildChromeFlags({ port: 9333, userDataDir: "/tmp/occ-w4", offscreen: true, url: "http://127.0.0.1:8080/" });
  assert.ok(flags.includes("--remote-debugging-port=9333"));
  assert.ok(flags.includes("--enable-unsafe-extension-debugging"));
  assert.ok(flags.includes("--window-position=-32000,-32000"));
  assert.equal(flags.at(-1), "http://127.0.0.1:8080/");
  assert.throws(() => buildChromeFlags({ port: 9333, userDataDir: "" }), /userDataDir/);
  assert.throws(() => buildChromeFlags({ port: 80, userDataDir: "/tmp/occ" }), /invalid debugging port/);
});

test("C3: validateProbeRows enforces observed.signal on PASS and missing[] on BLOCKED", () => {
  assert.equal(validateProbeRows([]).ok, false);
  assert.equal(validateProbeRows([{ id: "pen.tap", status: "PASS", observed: {} }]).ok, false);
  assert.equal(validateProbeRows([{ id: "battery", status: "BLOCKED", missing: [] }]).ok, false);
  assert.equal(validateProbeRows([{ id: "pen.tap", status: "FAIL", detail: "boom" }]).ok, false);

  const ok = validateProbeRows([
    { id: "pen.tap", status: "PASS", observed: { signal: "pointerdown/up" } },
    { id: "sensor.tilt", status: "BLOCKED", missing: ["cdp_orientation_override_unavailable"] },
  ]);
  assert.equal(ok.ok, true);
  assert.equal(ok.passCount, 1);
  assert.equal(ok.blockedCount, 1);
  assert.equal(ok.failCount, 0);
});

test("C4: parseArgs and describePlan work without launching Chrome", () => {
  const parsed = parseArgs(["--probe", "--human-eval", "--port", "9444", "--out", "custom.json", "--json"]);
  assert.equal(parsed.probe, true);
  assert.equal(parsed.humanEval, true);
  assert.equal(parsed.port, 9444);
  assert.equal(parsed.out, "custom.json");
  assert.equal(parsed.json, true);

  const bin = findChromeBinary({ CHROME_BIN: "/fake/chrome" }, (p) => p === "/fake/chrome");
  assert.equal(bin, "/fake/chrome");

  const plan = describePlan({ port: 9444, bridgePort: 18760, env: { CHROME_BIN: process.execPath } });
  assert.equal(plan.ok, true);
  assert.equal(plan.offscreenFocusSafe, true);
  assert.equal(plan.unsafeExtensionDebugging, true);
});

