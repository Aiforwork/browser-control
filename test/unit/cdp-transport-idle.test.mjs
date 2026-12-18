import test from "node:test";
import assert from "node:assert/strict";
import { CdpManager } from "../../lib/cdp.js";

test("waitForTransportIdle stays false until the native CDP promise actually settles", async () => {
  const previous = globalThis.chrome;
  let resolveCommand;
  globalThis.chrome = {
    debugger: {
      sendCommand: () => new Promise((resolve) => { resolveCommand = resolve; }),
    },
  };
  try {
    const cdp = new CdpManager({ callTimeoutMs: 20 });
    const pending = cdp.rawSend(7, "Runtime.evaluate", {}, 20).then(() => null, (error) => error);
    assert.equal(await cdp.waitForTransportIdle(7, { timeoutMs: 10, pollMs: 1 }), false);
    const result = await pending;
    assert.equal(result.code, "E_CDP_TIMEOUT");
    assert.equal(await cdp.waitForTransportIdle(7, { timeoutMs: 10, pollMs: 1 }), false, "tool timeout does not cancel Chrome's pending command");
    resolveCommand({ result: { value: true } });
    assert.equal(await cdp.waitForTransportIdle(7, { timeoutMs: 100, pollMs: 1 }), true);
  } finally {
    globalThis.chrome = previous;
  }
});
