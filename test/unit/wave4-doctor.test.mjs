import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { checkPlanText, checkPolicy, parsePlanFiles, REQUIRED_LANES } from "../../scripts/wave4-doctor.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DOCTOR = join(ROOT, "scripts", "wave4-doctor.mjs");
const policy = JSON.parse(readFileSync(join(ROOT, "program", "lanes.json"), "utf8"));

function planFile(text) {
  const dir = mkdtempSync(join(tmpdir(), "wave4-doctor-"));
  const file = join(dir, "plan.txt");
  writeFileSync(file, text);
  return { dir, file };
}

test("W1: a plan outside the lane allowlist is rejected; a forbidden file is named as forbidden", () => {
  const outside = checkPlanText(policy, "wave4-device", "Files:\n- docs/MCP-TOOLS.md\nSteps:\n1. edit\n");
  assert.equal(outside.ok, false);
  assert.ok(outside.problems.some((p) => p.code === "E_PLAN_OUTSIDE" && p.path === "docs/MCP-TOOLS.md"));

  const forbidden = checkPlanText(policy, "wave4-device", "Files:\n- lib/tools.js\nSteps:\n1. edit\n");
  assert.ok(forbidden.problems.some((p) => p.code === "E_PLAN_FORBIDDEN" && p.path === "lib/tools.js"));

  const allowed = checkPlanText(policy, "wave4-device", "Files:\n```text\nlib/tools/device.js\n```\nSteps:\n1. edit\n");
  assert.equal(allowed.ok, true, JSON.stringify(allowed.problems));
  assert.deepEqual(allowed.files, ["lib/tools/device.js"]);
});

test("W2: the CLI exits 1 for an out-of-allowlist plan file and 0 for an in-allowlist one", () => {
  const bad = planFile("Files:\n- docs/MCP-TOOLS.md\n");
  try {
    const r = spawnSync(process.execPath, [DOCTOR, "--lane", "wave4-device", "--plan", bad.file], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /E_PLAN_OUTSIDE/);
  } finally {
    rmSync(bad.dir, { recursive: true, force: true });
  }
  const good = planFile("Files:\n- lib/tools/device.js\n");
  try {
    const r = spawnSync(process.execPath, [DOCTOR, "--lane", "wave4-device", "--plan", good.file], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /OK doctor plan: 1 file/);
  } finally {
    rmSync(good.dir, { recursive: true, force: true });
  }
});

test("W2b: the human-readable CLI error names the offending path, not just the code", () => {
  const bad = planFile("Files:\n- lib/tools/device.js\n");
  try {
    const r = spawnSync(process.execPath, [DOCTOR, "--lane", "wave4-tooling", "--plan", bad.file], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /E_PLAN_FORBIDDEN/);
    assert.match(r.stderr, /lib\/tools\/device\.js:/);
  } finally {
    rmSync(bad.dir, { recursive: true, force: true });
  }
});

test("W3: a wave4 lane allowing lib/captcha, a missing lane, or a drifted branch hint is rejected", () => {
  const captcha = checkPolicy({
    ...policy,
    lanes: policy.lanes.map((l) => (l.id === "wave4-tooling" ? { ...l, allowed: ["lib/captcha/**"] } : l)),
  });
  assert.ok(captcha.problems.some((p) => p.code === "E_LANE_CAPTCHA"));

  const missing = checkPolicy({ ...policy, lanes: policy.lanes.filter((l) => l.id !== "wave4-verify") });
  assert.ok(missing.problems.some((p) => p.code === "E_LANE_MISSING" && /wave4-verify/.test(p.message)));

  const hint = checkPolicy({ ...policy, branch_hints: { ...policy.branch_hints, "integration/wave-4": "integrator" } });
  assert.ok(hint.problems.some((p) => p.code === "E_BRANCH_HINT"));

  assert.equal(checkPolicy(policy).ok, true, JSON.stringify(checkPolicy(policy).problems));
  assert.deepEqual(REQUIRED_LANES, ["wave4-research", "wave4-tooling", "wave4-device", "wave4-mcp", "wave4-verify"]);
});

test("W4: parsePlanFiles reads inline and bullet lists but stops at the next heading", () => {
  assert.deepEqual(parsePlanFiles("Files: scripts/diag.mjs, test/unit/diag.test.mjs\nSteps: 1\n"), [
    "scripts/diag.mjs",
    "test/unit/diag.test.mjs",
  ]);
  assert.deepEqual(parsePlanFiles("Files:\n- scripts/diag.mjs\n- docs/MCP-TOOLS.md\n- .githooks/pre-commit\nEvidence:\n- scripts/gate.mjs\n"), [
    "scripts/diag.mjs",
    "docs/MCP-TOOLS.md",
    ".githooks/pre-commit",
  ]);
  assert.deepEqual(parsePlanFiles("Steps: 1\n"), []);
});

test("W5: self-test proves the doctor's rejection rules", () => {
  const r = spawnSync(process.execPath, [DOCTOR, "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /OK wave4-doctor self-test/);
});
