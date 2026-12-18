import test from "node:test";
import assert from "node:assert/strict";
import { registerDispatcher } from "../../lib/dispatch.js";
import { E, ToolError, toWireError } from "../../lib/errors.js";
import { trace } from "../../lib/trace.js";
import { TOOLS } from "../../lib/tools.js";
import { EffectFence, EFFECT_FENCE_STORAGE_KEY } from "../../lib/effect-fence.js";
import { capabilityFor } from "../../lib/capabilities.js";

function dispatcher(tools, policy = {}, effectFence = null) {
  let handler;
  registerDispatcher({ method(name, fn) { assert.equal(name, "tool.call"); handler = fn; } }, {
    tools,
    getPolicy: async () => ({ allowedOrigins: [], denied: [], requireConfirm: [], ...policy }),
    effectFence,
  });
  return (name, args = {}) => handler({ name, arguments: args, clientId: "timeout-effects" });
}

test("mutating timeout errors report unknown effects without executing twice", async () => {
  for (const name of ["click", "type", "set_value", "submit", "navigate", "evaluate", "future_action"]) {
    for (const code of [E.TIMEOUT, E.CDP_TIMEOUT]) {
      let calls = 0;
      const error = new ToolError(code, "Operation timed out.", { details: { phase: "dispatch", elapsedMs: 25 } });
      const call = dispatcher(new Map([[name, () => { calls++; throw error; }]]));
      await assert.rejects(
        () => call(name, { tabId: 7, text: "body-canary", ...(name === "submit" ? { confirm: true } : {}) }),
        (e) => {
        assert.equal(e, error);
        assert.equal(e.code, code);
        assert.deepEqual(e.details, { phase: "dispatch", elapsedMs: 25, effectState: "unknown" });
        assert.match(e.message, /may have/i);
        assert.match(e.hint, /inspect.*before.*retry/i);
        const wire = toWireError(e);
        assert.equal(wire.data.details.effectState, "unknown");
        assert.equal(wire.data.details.elapsedMs, 25);
        assert.equal(wire.data.code, code);
        assert.equal(JSON.stringify(wire).includes("body-canary"), false);
        return true;
      });
      assert.equal(calls, 1, name);
    }
  }
});

test("readonly timeout errors report no action effects", async () => {
  for (const name of ["snapshot", "read_text", "tabs_list"]) {
    const original = new ToolError(E.CDP_TIMEOUT, "Read timed out.");
    let calls = 0;
    const call = dispatcher(new Map([[name, () => { calls++; throw original; }]]));
    await assert.rejects(() => call(name, { tabId: 7 }), (e) => {
      assert.deepEqual(e.details, { tabId: 7, effectState: "none" });
      assert.equal(e.message, "Read timed out.");
      assert.equal(toWireError(e).data.details.effectState, "none");
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("grouped timeout classification follows the selected action capability", async () => {
  const cases = [
    ["network", { action: "list" }, "none"],
    ["network", { action: "mock_list" }, "none"],
    ["network", { action: "mock_add" }, "unknown"],
    ["network", { action: "future" }, "unknown"],
    ["downloads", { action: "wait" }, "none"],
    ["device", { action: "capabilities" }, "none"],
    ["device", { action: "window", windowAction: "close", confirm: true }, "unknown"],
  ];
  for (const [name, args, state] of cases) {
    let calls = 0;
    const call = dispatcher(new Map([[name, () => { calls++; throw new ToolError(E.TIMEOUT, "Timeout."); }]]));
    await assert.rejects(() => call(name, args), (e) => {
      assert.equal(e.details.effectState, state);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("non-timeout validation errors preserve their payload", async () => {
  const error = new ToolError(E.STALE_REF, "Stale.", { hint: "Refresh refs.", details: { generation: 4 } });
  const before = error.toJSON();
  const call = dispatcher(new Map([["click", () => { throw error; }]]));
  await assert.rejects(() => call("click", { tabId: 7 }), (e) => {
    assert.deepEqual(e.toJSON(), before);
    return true;
  });
});

test("policy rejection does not add action effects or call the handler", async () => {
  let calls = 0;
  const call = dispatcher(new Map([["click", () => { calls++; }]]), { denied: ["click"] });
  await assert.rejects(() => call("click", { tabId: 7 }), (e) => {
    assert.equal(e.code, E.POLICY_DENIED);
    assert.equal(Object.hasOwn(e.details, "effectState"), false);
    return true;
  });
  assert.equal(calls, 0);
});

test("timeout metadata is present before tracing and trace hints never echo input", async () => {
  const record = trace.record;
  let recorded;
  trace.clear({ all: true });
  trace.record = function(entry) { recorded = entry; return record.call(this, entry); };
  try {
    const call = dispatcher(new Map([["type", () => { throw new ToolError(E.TIMEOUT, "Timeout."); }]]));
    await assert.rejects(() => call("type", { tabId: 1, text: "body-canary-value" }));
    assert.equal(recorded.error.details.effectState, "unknown");
    assert.match(recorded.error.hint, /inspect.*before.*retry/i);
    const dumped = trace.dump({ all: true });
    assert.equal(dumped.entries.length, 1);
    assert.equal(dumped.entries[0].hint, recorded.error.hint);
    assert.equal(JSON.stringify(dumped).includes("body-canary-value"), false);
  } finally {
    trace.record = record;
    trace.clear({ all: true });
  }
});

test("the default registered TOOLS map uses the same timeout and wire path", async () => {
  const original = TOOLS.get("evaluate");
  let handler;
  let calls = 0;
  TOOLS.set("evaluate", () => { calls++; throw new ToolError(E.CDP_TIMEOUT, "Timeout."); });
  try {
    registerDispatcher({ method(name, fn) { handler = fn; } }, {
      getPolicy: async () => ({ allowedOrigins: [], denied: [], requireConfirm: [] }),
    });
    await assert.rejects(() => handler({ name: "evaluate", arguments: { tabId: 1 } }), (e) => {
      assert.equal(toWireError(e).data.details.effectState, "unknown");
      return true;
    });
    assert.equal(calls, 1);
  } finally {
    if (original) TOOLS.set("evaluate", original);
    else TOOLS.delete("evaluate");
  }
});

test("dispatcher fences the next real mutation after a timeout but keeps reads available", async () => {
  const storage = { value: undefined, async get(key) { return { [key]: this.value }; }, async set(values) { this.value = values[EFFECT_FENCE_STORAGE_KEY]; } };
  const fence = new EffectFence({ area: storage });
  let timedCalls = 0;
  let laterMutationCalls = 0;
  let readCalls = 0;
  const call = dispatcher(new Map([
    ["type", () => { timedCalls++; throw new ToolError(E.CDP_TIMEOUT, "late typing response"); }],
    ["click", () => { laterMutationCalls++; return { text: "should not run" }; }],
    ["snapshot", () => { readCalls++; return { text: "read allowed" }; }],
  ]), {}, fence);

  await assert.rejects(() => call("type", { tabId: 41, text: "private text" }), (error) => {
    assert.equal(error.code, E.CDP_TIMEOUT);
    assert.equal(error.details.effectState, "unknown");
    return true;
  });
  await assert.rejects(() => call("click", { tabId: 41 }), (error) => {
    assert.equal(error.code, "E_ACTION_UNCERTAIN");
    assert.equal(error.code, E.ACTION_UNCERTAIN);
    return true;
  });
  const read = await call("snapshot", { tabId: 41 });
  assert.equal(read.text, "read allowed");
  assert.equal(timedCalls, 1);
  assert.equal(laterMutationCalls, 0);
  assert.equal(readCalls, 1);
  assert.equal(storage.value.records["41"].status, "unknown");
});

test("review 8: wait expressions and canvas ink probes are mutations for timeout and fence classification", async () => {
  const cases = [
    ["wait_for", { expression: "document.body.click(), false" }, false],
    ["wait_for", { challengeResolved: true }, false],
    ["wait_for", { mfaResolved: true, bringToFront: true }, false],
    ["wait_for", { selector: "#ready" }, true],
    ["wait_for", { networkIdle: true }, true],
    ["canvas_inspect", { probeInk: true }, false],
    ["canvas_inspect", { probeInk: "yes" }, false],
    ["canvas_inspect", { probeInk: "false" }, true],
    ["canvas_inspect", {}, true],
  ];
  for (const [name, args, readOnly] of cases) {
    const storage = { async get() { return {}; }, async set() {} }, fence = new EffectFence({ area: storage });
    let calls = 0;
    const call = dispatcher(new Map([[name, input => {
      assert.equal(input[Symbol.for("oc.toolReadOnly")], readOnly);
      calls++;
      throw new ToolError(E.CDP_TIMEOUT, "unverified");
    }]]), {}, fence);
    assert.equal(capabilityFor(name, args).readOnly, readOnly);
    await assert.rejects(call(name, { tabId: 7, ...args }), error => error.details.effectState === (readOnly ? "none" : "unknown"));
    if (readOnly) await fence.assertAllowed(7);
    else {
      await assert.rejects(call(name, { tabId: 7, ...args }), error => error.code === E.ACTION_UNCERTAIN);
      assert.equal(calls, 1);
    }
  }
});

test("explicit not_sent proof survives a mutator timeout classification", async () => {
  const call = dispatcher(new Map([["click", () => { throw new ToolError(E.CDP_TIMEOUT, "Preflight timed out", { details: { effectState: "not_sent" } }); }]]));
  await assert.rejects(call("click", { tabId: 7 }), error => error.details.effectState === "not_sent");
});
