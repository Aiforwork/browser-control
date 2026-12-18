import test from "node:test";
import assert from "node:assert/strict";
import { withRetry, RETRYABLE_CODES } from "../../lib/retry.js";
import { E, ToolError } from "../../lib/errors.js";

test("withRetry succeeds after a retryable error before effect", async () => {
  let n = 0;
  const res = await withRetry(
    async () => {
      n++;
      if (n === 1) throw new ToolError(E.STALE_REF, "stale");
      return { text: "ok", data: {} };
    },
    { retries: 2, shouldRetry: (e) => RETRYABLE_CODES.has(e.code) },
  );
  assert.equal(res.text, "ok");
  assert.equal(res.data.retryAttempts, 2);
  assert.equal(res.data.retried, true);
  assert.deepEqual(res.data.retryCodes, [E.STALE_REF]);
});

test("withRetry stops at max retries and reports attempts", async () => {
  let n = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          n++;
          throw new ToolError(E.CDP_TIMEOUT, "timeout");
        },
        { retries: 2, shouldRetry: () => true },
      ),
    (e) => {
      assert.equal(e.code, E.CDP_TIMEOUT);
      assert.equal(e.attempts, 3);
      assert.equal(e.retryExhausted, true);
      return true;
    },
  );
  assert.equal(n, 3);
});

test("withRetry does not retry when shouldRetry is false", async () => {
  let n = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          n++;
          throw new ToolError(E.DIALOG_OPEN, "dialog");
        },
        { retries: 2, shouldRetry: () => false },
      ),
    (e) => e.code === E.DIALOG_OPEN,
  );
  assert.equal(n, 1);
});

test("withRetry calls beforeRetry and tolerates refresh failure", async () => {
  let refreshed = 0;
  const res = await withRetry(
    async (attempt) => {
      if (attempt === 0) throw new ToolError(E.TIMEOUT, "timeout");
      return { text: "ok", data: {} };
    },
    {
      retries: 1,
      shouldRetry: () => true,
      beforeRetry: async () => {
        refreshed++;
        throw new Error("snapshot failed");
      },
    },
  );
  assert.equal(res.text, "ok");
  assert.equal(refreshed, 1);
});
