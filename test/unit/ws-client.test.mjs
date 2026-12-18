import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeWebSocket, sleep } from "../harness.mjs";

createChromeMock();
globalThis.WebSocket = FakeWebSocket;

const { BridgeClient } = await import("../../lib/ws-client.js");

function fresh(opts = {}) {
  FakeWebSocket.reset();
  return new BridgeClient({
    url: "ws://127.0.0.1:18760",
    baseBackoffMs: 1,
    maxBackoffMs: 4,
    stableAfterMs: 10,
    heartbeatMs: 60000,
    ...opts,
  });
}

test("connect() is idempotent while a socket is CONNECTING or OPEN", (t) => {
  const c = fresh();
  t.after(() => c.close());
  c.connect();
  c.connect();
  c.connect();
  assert.equal(FakeWebSocket.instances.length, 1);
});

test("sends hello with browser identity and protocol version", async (t) => {
  const c = fresh();
  t.after(() => c.close());
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  await sleep(5);
  const hello = ws.last("hello");
  assert.ok(hello, "hello frame was sent");
  assert.equal(hello.params.client, "opencode-chrome-extension");
  assert.equal(hello.params.protocol, 2);
  assert.match(hello.params.instanceId, /^oc[a-f0-9]{12}$/);
  assert.ok(hello.params.label);
  assert.equal(typeof hello.params.token, "string");
});

test("status transitions connecting -> connected -> disconnected -> reconnecting", async (t) => {
  const c = fresh();
  t.after(() => c.close());
  const seen = [];
  c.onStatus = (s) => seen.push(s);
  c.connect();
  FakeWebSocket.lastInstance.open();
  await sleep(5);
  FakeWebSocket.lastInstance.fail();
  assert.deepEqual(seen, ["connecting", "connected", "disconnected", "reconnecting"]);
});

test("bridge.superseded stops reconnecting for good", async (t) => {
  const c = fresh();
  t.after(() => c.close());
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  ws.receive({ jsonrpc: "2.0", method: "bridge.superseded", params: {} });
  assert.equal(c.closed, true);
  assert.equal(c.connected, false);
  assert.equal(c.reconnectTimer, null);
  await sleep(20);
  assert.equal(FakeWebSocket.instances.length, 1, "no second socket was created");
});

test("bridge.rejected stops reconnecting and records the reason", async (t) => {
  const c = fresh();
  t.after(() => c.close());
  const seen = [];
  c.onStatus = (s) => seen.push(s);
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  ws.receive({ jsonrpc: "2.0", method: "bridge.rejected", params: { code: "E_AUTH", message: "bad token" } });
  assert.equal(c.closed, true);
  assert.equal(c.lastRejection.code, "E_AUTH");
  assert.ok(seen.includes("rejected"));
  await sleep(20);
  assert.equal(FakeWebSocket.instances.length, 1);
});

test("backoff grows and is capped for short-lived sockets", async (t) => {
  const c = fresh({ baseBackoffMs: 1, maxBackoffMs: 4 });
  t.after(() => c.close());
  const delays = [];
  c.onStatus = (s, d) => {
    if (s === "reconnecting") delays.push(d.delayMs);
  };
  c.connect();
  for (let i = 0; i < 4; i++) {
    const ws = FakeWebSocket.lastInstance;
    ws.open();
    ws.fail();
    await sleep(8);
  }
  assert.deepEqual(delays.slice(0, 4), [1, 2, 4, 4]);
});

test("backoff resets after a socket stayed up longer than stableAfterMs", async (t) => {
  const c = fresh({ baseBackoffMs: 1, maxBackoffMs: 4, stableAfterMs: 5 });
  t.after(() => c.close());
  c.connect();
  for (let i = 0; i < 3; i++) {
    const ws = FakeWebSocket.lastInstance;
    ws.open();
    ws.fail();
    await sleep(8);
  }
  assert.equal(c.attempts, 3);

  const ws = FakeWebSocket.lastInstance;
  ws.open();
  await sleep(12); // song lau hon stableAfterMs
  const attemptsBefore = [];
  c.onStatus = (s, d) => {
    if (s === "reconnecting") attemptsBefore.push(d.attempt);
  };
  ws.fail();
  assert.deepEqual(attemptsBefore, [1], "backoff restarted at attempt 1");
});

test("send() returns false instead of throwing when the socket is gone", (t) => {
  const c = fresh();
  t.after(() => c.close());
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  assert.equal(c.send({ jsonrpc: "2.0", method: "x" }), true);
  ws.fail();
  assert.equal(c.send({ jsonrpc: "2.0", method: "x" }), false);
});

test("close() is terminal: no reconnect is scheduled afterwards", async (t) => {
  const c = fresh();
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  c.close();
  await sleep(10);
  assert.equal(FakeWebSocket.instances.length, 1);
  assert.equal(c.closed, true);
});

test("isSuperseded ignores malformed frames", (t) => {
  const c = fresh();
  t.after(() => c.close());
  assert.equal(c.isSuperseded("{bad"), false);
  assert.equal(c.isSuperseded(JSON.stringify({ method: "other" })), false);
  assert.equal(c.isSuperseded(JSON.stringify({ method: "bridge.superseded" })), true);
});

test("updateConfig(url) reconnects to the new bridge URL", async (t) => {
  const c = fresh();
  t.after(() => c.close());
  c.connect();
  FakeWebSocket.lastInstance.open();
  await sleep(5);
  c.updateConfig({ url: "ws://127.0.0.1:19999", token: "abc" });
  assert.equal(FakeWebSocket.instances.length, 2);
  assert.equal(FakeWebSocket.lastInstance.url, "ws://127.0.0.1:19999");
});

test("heartbeat sends ping and closes a stale socket", async (t) => {
  const c = fresh({ heartbeatMs: 5000 });
  t.after(() => c.close());
  const statuses = [];
  c.onStatus = (s) => statuses.push(s);
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  await sleep(5);

  assert.equal(c.checkHeartbeat(5000), "ping");

  c.lastSeenAt = Date.now() - 20000; // > 2 ky khong nhan gi
  assert.equal(c.checkHeartbeat(5000), "stale");
  assert.equal(ws.readyState, FakeWebSocket.CLOSED);
  assert.ok(statuses.includes("stale"));
});

test("a corrected token retries a rejected connection without changing the URL", async (t) => {
  const c = fresh({ token: "wrong" });
  t.after(() => c.close());
  c.connect();
  const rejected = FakeWebSocket.lastInstance;
  rejected.open();
  await sleep(5);
  rejected.receive({ method: "bridge.rejected", params: { code: "E_AUTH" } });
  assert.equal(c.closed, true);
  assert.equal(c.updateConfig({ token: "corrected" }), true);
  assert.equal(c.closed, false);
  assert.equal(FakeWebSocket.instances.length, 2);
  const retry = FakeWebSocket.lastInstance;
  assert.equal(retry.url, rejected.url);
  retry.open();
  await sleep(5);
  assert.equal(retry.last("hello").params.token, "corrected");
});

test("unchanged credentials do not restart a rejected or deliberately closed bridge", (t) => {
  const c = fresh({ token: "same" });
  t.after(() => c.close());
  c.close();
  assert.equal(c.updateConfig({ token: "same" }), false);
  assert.equal(c.closed, true);
  assert.equal(FakeWebSocket.instances.length, 0);
});

test("a connected token update sends hello on the existing socket", async (t) => {
  const c = fresh({ token: "old" });
  t.after(() => c.close());
  c.connect();
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  await sleep(5);
  assert.equal(c.updateConfig({ token: "new" }), false);
  assert.equal(FakeWebSocket.instances.length, 1);
  assert.equal(ws.last("hello").params.token, "new");
});

test("explicit reconnect replaces an open socket and clears old heartbeat/backoff", async (t) => {
  const c = fresh();
  t.after(() => c.close());
  c.connect();
  const old = FakeWebSocket.lastInstance;
  old.open();
  await sleep(5);
  assert.ok(c.heartbeatTimer);
  c.scheduleReconnect();
  assert.ok(c.reconnectTimer);
  c.reconnect();
  assert.equal(old.closedByUs, true);
  assert.equal(c.connected, false);
  assert.equal(c.attempts, 0);
  assert.equal(c.heartbeatTimer, null);
  assert.equal(c.reconnectTimer, null);
  const current = FakeWebSocket.lastInstance;
  assert.notEqual(current, old);
  old.fail();
  assert.equal(c.ws, current, "stale close callbacks cannot clear the replacement");
  await sleep(10);
  assert.equal(FakeWebSocket.instances.length, 2, "old timers cannot open an extra socket");
});

test("an obsolete open continuation cannot revive heartbeat after reconnect and close", async (t) => {
  const c = fresh();
  const originalGet = chrome.storage.local.get;
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  chrome.storage.local.get = async (key) => {
    if (key === "opencodeBrowserLabel") { entered(); return pending; }
    return originalGet.call(chrome.storage.local, key);
  };
  t.after(() => { chrome.storage.local.get = originalGet; release({}); c.close(); });
  c.connect();
  const old = FakeWebSocket.lastInstance;
  old.readyState = FakeWebSocket.OPEN;
  const opening = old.onopen();
  await started;
  c.reconnect();
  c.close();
  release({ opencodeBrowserLabel: "obsolete" });
  await opening;
  assert.equal(c.closed, true);
  assert.equal(c.connected, false);
  assert.equal(c.heartbeatTimer, null);
  assert.equal(c.identityCache, null);
});

test("a replaced socket's delayed identity cannot overwrite or re-hello the new connection", async (t) => {
  const c = fresh();
  const originalGet = chrome.storage.local.get;
  let release, entered, first = true;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  chrome.storage.local.get = async (key) => {
    if (key === "opencodeBrowserLabel") {
      if (first) { first = false; entered(); return pending; }
      return { opencodeBrowserLabel: "current" };
    }
    return originalGet.call(chrome.storage.local, key);
  };
  t.after(() => { chrome.storage.local.get = originalGet; release({}); c.close(); });
  c.connect();
  const old = FakeWebSocket.lastInstance;
  old.readyState = FakeWebSocket.OPEN;
  const opening = old.onopen();
  await started;
  c.reconnect();
  const current = FakeWebSocket.lastInstance;
  current.readyState = FakeWebSocket.OPEN;
  await current.onopen();
  release({ opencodeBrowserLabel: "obsolete" });
  await opening;
  assert.equal(c.identityCache.label, "current");
  assert.equal(current.sent.filter(m => m.method === "hello").length, 1);
  assert.equal(old.sent.length, 0);
});
