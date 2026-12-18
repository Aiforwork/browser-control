import test from "node:test";
import assert from "node:assert/strict";
import { evaluateChange, inferLane, loadPolicy } from "../../scripts/program-guard.mjs";

const policy = loadPolicy();
const file = (path) => ({ path, addedLines: ["// candidate lane test"] });
const allowed = (lane, path) => evaluateChange({ policy, lane, files: [file(path)], fromEnv: true }).ok;

test("background-control lane grants only the candidate AI scope", () => {
  assert.equal(inferLane(policy, "feat/background-control-20261201"), "background-control");
  assert.equal(allowed("background-control", "lib/ai/authorization.mjs"), true);
  assert.equal(allowed("background-control", "test/unit/ai-authorization.test.mjs"), true);
  assert.equal(allowed("background-control", "lib/ai/provider.mjs"), false);
  assert.equal(allowed("background-control", "lib/captcha/solver.js"), false);
});

test("existing lanes retain the AI path restriction", () => {
  for (const lane of policy.lanes) {
    if (["background-control", "integrator"].includes(lane.id)) continue;
    assert.equal(allowed(lane.id, "lib/ai/authorization.mjs"), false, lane.id);
  }
  assert.equal(allowed("integrator", "lib/ai/authorization.mjs"), false);
});
