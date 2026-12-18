import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeWebSocket, sleep } from "../harness.mjs";

const POLICY = {
  allowedOrigins: [],
  denied: [],
  requireConfirm: ["status"],
  requireConfirmRemembered: ["status"],
};

const mock = createChromeMock({
  tabs: [{ id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10 }],
  storage: { opencodeChromePolicy: POLICY },
  sessionStorage: {},
});
globalThis.WebSocket = FakeWebSocket;
await import("../../background.js");
await sleep(30);

const ws = FakeWebSocket.lastInstance;
ws.open();
await sleep(20);

let seq = 1000;
async function callTool(clientId, name, args) {
  const id = ++seq;
  ws.receive({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } });
  await sleep(70);
  return ws.sent.find((m) => m.id === id);
}

test("client.gone revokes that client's remembered approvals", async () => {
  const first = await callTool("c-gone", "status", {});
  assert.ok(first?.error, "precondition: status requires confirm under this fixture policy");
  assert.equal(first.error.data.code, "E_CONFIRM_REQUIRED");

  const approved = await callTool("c-gone", "status", { confirm: true });
  assert.equal(approved?.error, undefined, "the confirmed call must succeed so the approval is kept");

  const remembered = await callTool("c-gone", "status", {});
  assert.equal(remembered?.error, undefined, "the approval must be remembered before client.gone");

  ws.receive({ jsonrpc: "2.0", method: "client.gone", params: { clientId: "c-gone" } });
  await sleep(150);

  const after = await callTool("c-gone", "status", {});
  assert.ok(after?.error, "after client.gone the same client must be asked again");
  assert.equal(after.error.data.code, "E_CONFIRM_REQUIRED");
});

test("client.gone for one client does not revoke another client's approvals", async () => {
  await callTool("keep-me", "status", { confirm: true });
  await sleep(60);
  const before = await callTool("keep-me", "status", {});
  assert.equal(before?.error, undefined, "precondition: keep-me is remembered");

  ws.receive({ jsonrpc: "2.0", method: "client.gone", params: { clientId: "someone-else" } });
  await sleep(150);

  const after = await callTool("keep-me", "status", {});
  assert.equal(after?.error, undefined, "an unrelated disconnect must not clear keep-me");
});
