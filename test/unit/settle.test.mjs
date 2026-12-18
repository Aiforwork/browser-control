import test from "node:test";
import assert from "node:assert/strict";
import { waitForSettled } from "../../lib/settle.js";

test("settle returns when DOM signature and inflight are stable", async () => {
  let calls = 0;
  const cdp = {
    send: async () => {
      calls++;
      return { result: { value: "complete|https://a.test/|10|100" } };
    },
    inflightCount: () => 0,
  };
  const r = await waitForSettled(cdp, 1, { timeoutMs: 1000, quietMs: 100, pollMs: 25 });
  assert.equal(r.stable, true);
  assert.ok(r.waitedMs >= 100);
  assert.ok(calls >= 3);
});

test("settle times out while requests are in flight", async () => {
  const cdp = {
    send: async () => ({ result: { value: "complete|https://a.test/|10|100" } }),
    inflightCount: () => 1,
  };
  await assert.rejects(
    () => waitForSettled(cdp, 1, { timeoutMs: 150, quietMs: 50, pollMs: 20 }),
    (e) => e.code === "E_TIMEOUT" && e.details.afterEffect === true,
  );
});
