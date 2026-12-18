import test from "node:test";
import assert from "node:assert/strict";
import { ACTIONABILITY_POLICIES, resolveActionability } from "../../lib/actionability.js";

test("default policy", () => {
  assert.deepEqual(resolveActionability({}), { policy: "default", ...ACTIONABILITY_POLICIES.default });
  assert.deepEqual(resolveActionability({ actionabilityPolicy: "bogus" }).policy, "default");
});

test("fast/strict presets", () => {
  assert.deepEqual(resolveActionability({ actionabilityPolicy: "fast" }), {
    policy: "fast",
    ...ACTIONABILITY_POLICIES.fast,
  });
  assert.deepEqual(resolveActionability({ actionabilityPolicy: "strict" }), {
    policy: "strict",
    ...ACTIONABILITY_POLICIES.strict,
  });
});

test("explicit timeout/stable override preset", () => {
  const r = resolveActionability({ actionabilityPolicy: "fast", actionableTimeoutMs: 1500, actionableStableMs: 80 });
  assert.deepEqual(r, { policy: "fast", timeoutMs: 1500, stableMs: 80 });
});
