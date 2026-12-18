// test/smoke/background.test.mjs — nap background.js trong moi truong gia
//
// Muc dich: bat loi runtime (import sai, chrome.* khong ton tai, top-level
// crash) TRUOC khi reload extension that. Mot service worker chet luc boot se
// lam mat ket noi bridge va rat kho chan doan.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeWebSocket, sleep } from "../harness.mjs";

const mock = createChromeMock({
  tabs: [{ id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10 }],
  storage: {},
});
globalThis.WebSocket = FakeWebSocket;

// background.js tu chay boot() khi import.
await import("../../background.js");
// Chrome may deliver lifecycle events while storage/config boot is still pending.
// They must not open a socket using DEFAULTS before the saved config is applied.
mock.listeners.installed.forEach((listener) => listener({ reason: "install" }));
assert.equal(FakeWebSocket.instances.length, 0, "lifecycle event must wait for config boot");
await sleep(30);

test("service worker boots and opens exactly one socket", () => {
  assert.equal(FakeWebSocket.instances.length, 1, "boot() phai goi connect() mot lan");
  assert.equal(FakeWebSocket.lastInstance.url, "ws://127.0.0.1:18760");
});

test("hello declares protocol 2 and identity", async () => {
  const ws = FakeWebSocket.lastInstance;
  ws.open();
  await sleep(20);
  const hello = ws.last("hello");
  assert.ok(hello, "hello was sent");
  assert.equal(hello.params.protocol, 2);
  assert.equal(hello.params.client, "opencode-chrome-extension");
  assert.match(hello.params.version, /^2\./);
});

test("dispatches tool.call with clientId and decorates the result", async () => {
  const ws = FakeWebSocket.lastInstance;
  ws.receive({
    jsonrpc: "2.0",
    id: 42,
    method: "tool.call",
    params: { name: "status", arguments: {}, clientId: "c-smoke" },
  });
  await sleep(60);
  const res = ws.sent.find((m) => m.id === 42);
  assert.ok(res, "no response for id 42");
  assert.ok(res.result.text.includes("Extension san sang"), res.result.text);
  assert.match(String(res.result.data.browserId), /^oc[a-f0-9]{12}$/);
  assert.ok(res.result.data.ms >= 0);
});

test("unknown tool returns E_BAD_ARGS with a tool list", async () => {
  const ws = FakeWebSocket.lastInstance;
  ws.receive({
    jsonrpc: "2.0",
    id: 43,
    method: "tool.call",
    params: { name: "khong_ton_tai", arguments: {}, clientId: "c-smoke" },
  });
  await sleep(40);
  const res = ws.sent.find((m) => m.id === 43);
  assert.ok(res?.error, "expected JSON-RPC error");
  assert.match(res.error.message, /E_BAD_ARGS/);
  assert.equal(res.error.data.code, "E_BAD_ARGS");
  assert.match(res.error.data.hint, /tabs_list/);
});

test("popup status API answers", async () => {
  const res = await mock.sendRuntimeMessage({ type: "oc:get-status" });
  assert.equal(res.ok, true);
  assert.equal(res.status.protocol, 2);
  assert.match(res.status.identity.instanceId, /^oc[a-f0-9]{12}$/);
  assert.ok(res.status.config.bridgeUrl.startsWith("ws://127.0.0.1:"));
  assert.equal(typeof res.status.tabs, "number");
});

test("popup can change config and it is applied to the client", async () => {
  const res = await mock.sendRuntimeMessage({
    type: "oc:set-config",
    config: { bridgeUrl: "ws://127.0.0.1:19999", token: "abc" },
  });
  assert.equal(res.ok, true);
  assert.equal(res.config.bridgeUrl, "ws://127.0.0.1:19999");
  assert.equal(FakeWebSocket.lastInstance.url, "ws://127.0.0.1:19999");
});

test("popup rejects a non-local bridge URL", async () => {
  const res = await mock.sendRuntimeMessage({
    type: "oc:set-config",
    config: { bridgeUrl: "ws://evil.example:18760" },
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /127\.0\.0\.1|localhost/);
});
