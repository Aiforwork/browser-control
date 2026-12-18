import test from "node:test";
import assert from "node:assert/strict";
import { CdpManager } from "../../lib/cdp.js";
import { E } from "../../lib/errors.js";

test("child target dispatch requires an attached target owned by the requested tab", async () => {
  const cdp = new CdpManager();
  const calls = [];
  cdp.ensureAttached = async () => {};
  cdp.send = async (...args) => { calls.push(args); return { accepted: true }; };
  cdp.registerFrame(7, "session-child-1", { targetId: "target-child-1", type: "iframe" });

  const result = await cdp.sendToTarget(7, "target-child-1", "Runtime.evaluate", { expression: "1" });
  assert.deepEqual(result, { accepted: true });
  assert.deepEqual(calls, [[7, "Runtime.evaluate", { expression: "1" }, { sessionId: "session-child-1" }]]);

  await assert.rejects(cdp.sendToTarget(8, "target-child-1", "Runtime.evaluate", {}), error =>
    error.code === E.UNSUPPORTED && error.details.effectState === "not_sent" && error.details.reason === "target_not_owned");
  await assert.rejects(cdp.sendToTarget(7, "unattached-target", "Runtime.evaluate", {}), error =>
    error.code === E.UNSUPPORTED && error.details.effectState === "not_sent");
  assert.equal(calls.length, 1, "unowned child targets never reach the transport");
});
