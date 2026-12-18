import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";

function setup(opts = {}) {
  const mock = createChromeMock();
  const cdp = new CdpManager({ callTimeoutMs: 80, ...opts });
  cdp.init();
  cdp.perfTraceLease = { tabId: 1, sessionId: null, attachEpoch: 0, state: "active" };
  return { mock, cdp };
}

const ev = (name) => ({ name, ts: 1, args: {} });

test("Tracing.dataCollected buffers events and takeTrace drains them", () => {
  const { mock, cdp } = setup();
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("a"), ev("b")] });
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("c")] });

  assert.deepEqual(cdp.traceStats(1).events, 3);
  const taken = cdp.takeTrace(1);
  assert.equal(taken.events.length, 3);
  assert.deepEqual(taken.events.map((e) => e.name), ["a", "b", "c"]);
  assert.equal(taken.truncated, false);
  assert.deepEqual(cdp.traceStats(1).events, 0, "buffer is empty after take");
  assert.deepEqual(cdp.takeTrace(1).events, [], "a second take returns nothing");
});

test("Tracing.tracingComplete records completion and the stream handle", () => {
  const { mock, cdp } = setup();
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("a")] });
  mock.emitDebuggerEvent(1, "Tracing.tracingComplete", { stream: "S-9" });

  const stats = cdp.traceStats(1);
  assert.equal(stats.done, true);
  assert.equal(stats.stream, "S-9");
  assert.equal(cdp.takeTrace(1).done, true);
});

test("an event budget overrun truncates instead of throwing", () => {
  const { mock, cdp } = setup({ traceMaxEvents: 4 });
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("a"), ev("b"), ev("c")] });
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("d"), ev("e"), ev("f")] });

  const stats = cdp.traceStats(1);
  assert.equal(stats.events, 4);
  assert.equal(stats.truncated, true);
  assert.equal(stats.dropped, 2);
  const taken = cdp.takeTrace(1);
  assert.equal(taken.events.length, 4);
  assert.equal(taken.truncated, true);
});

test("a byte budget overrun truncates instead of growing without bound", () => {
  const { mock, cdp } = setup({ traceMaxBytes: 1024, traceMaxEvents: 1000 });
  const big = { name: "x".repeat(400) };
  for (let i = 0; i < 10; i++) mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [big] });

  const stats = cdp.traceStats(1);
  assert.equal(stats.truncated, true);
  assert.ok(stats.bytes <= 1024, `bytes ${stats.bytes} must stay within the cap`);
  assert.ok(stats.events < 10);
});

test("closing the tab drops its trace buffer", () => {
  const { mock, cdp } = setup();
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("a")] });
  cdp.pushTrace(2, [ev("b")]);
  assert.equal(cdp.traceStats(1).events, 1);

  mock.emitTabRemoved(1);

  assert.deepEqual(cdp.traceStats(1).events, 0, "closed tab buffer is gone");
  assert.equal(cdp.takeTrace(1).events.length, 0);
  assert.equal(cdp.traceStats(2).events, 1, "other tabs are untouched");
});

test("takeTrace drains the buffer while an active collector accepts later events", () => {
  const { mock, cdp } = setup();
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("old")] });
  cdp.takeTrace(1);
  assert.equal(cdp.traceStats(1).events, 0);
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("new")] });
  assert.deepEqual(cdp.takeTrace(1).events.map((e) => e.name), ["new"]);
});

test("trace event routing ignores non-owner tabs", () => {
  const { mock, cdp } = setup();
  mock.emitDebuggerEvent(1, "Tracing.dataCollected", { value: [ev("t1")] });
  mock.emitDebuggerEvent(2, "Tracing.dataCollected", { value: [ev("t2a"), ev("t2b")] });

  assert.equal(cdp.takeTrace(1).events.length, 1);
  assert.equal(cdp.traceStats(2).events, 0);
  assert.equal(cdp.traceStats(1).events, 0);
});
