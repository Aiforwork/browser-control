import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { E } from "../../lib/errors.js";
import { getPolicy, checkPolicy, clearApprovals } from "../../lib/policy.js";

const POLICY = {
  allowedOrigins: ["https://a.test"],
  denied: [],
  requireConfirm: ["cookies:set"],
  requireConfirmRemembered: ["cookies:set"],
};

async function world() {
  const sessionStorage = {};
  createChromeMock({ storage: { opencodeChromePolicy: POLICY }, sessionStorage });
  await clearApprovals();
  const policy = await getPolicy();
  return { sessionStorage, policy };
}

const setArgs = (extra = {}) => ({ action: "set", url: "https://a.test", ...extra });

test("a dry-run preview never grants an approval that a later real call could use", async () => {
  const { policy } = await world();

  const before = checkPolicy(policy, { tool: "cookies", args: setArgs(), tabUrl: "https://a.test", clientId: "default" });
  assert.equal(before.code, E.CONFIRM_REQUIRED, "control: without any preview the call is refused");

  const preview = checkPolicy(policy, {
    tool: "cookies",
    args: setArgs({ confirm: true }),
    tabUrl: "https://a.test",
    clientId: "default",
    dryRun: true,
  });
  assert.equal(preview.ok, true, "the preview still reports the verdict");

  const after = checkPolicy(policy, { tool: "cookies", args: setArgs(), tabUrl: "https://a.test", clientId: "default" });
  assert.equal(after.code, E.CONFIRM_REQUIRED, "the preview must not have approved anything");
  assert.equal(after.ok, false);
});

test("a dry-run preview still reports denial instead of silently allowing", async () => {
  const { policy } = await world();
  const denied = { ...policy, denied: ["cookies:set"] };
  const preview = checkPolicy(denied, {
    tool: "cookies",
    args: setArgs(),
    tabUrl: "https://a.test",
    dryRun: true,
  });
  assert.equal(preview.ok, false);
  assert.equal(preview.code, E.POLICY_DENIED);
});

test("a real confirmed call still records, so dryRun did not disable the feature", async () => {
  const { policy } = await world();
  const approved = checkPolicy(policy, {
    tool: "cookies",
    args: setArgs({ confirm: true }),
    tabUrl: "https://a.test",
    clientId: "real-1",
  });
  assert.equal(approved.ok, true);

  const remembered = checkPolicy(policy, { tool: "cookies", args: setArgs(), tabUrl: "https://a.test", clientId: "real-1" });
  assert.equal(remembered.ok, true, "a genuine approval must still be remembered");
});
