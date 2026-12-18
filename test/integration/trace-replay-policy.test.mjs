// test/integration/trace-replay-policy.test.mjs — B-2
//
// Replay la duong thuc thi thu hai (sau tool.call). Test nay chay qua dung
// dispatcher + tools that de chung minh policy duoc kiem tra lai TRUOC moi
// handler, khong chi luc record trace.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { toWireError } from "../../lib/errors.js";
import { registerTools } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { setPolicy } from "../../lib/policy.js";
import { trace } from "../../lib/trace.js";

function makeWorld() {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "A", url: "https://app.test/", active: true, windowId: 10 }],
  });
  const cdp = new FakeCdp(() => ({}));
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });

  const rpc = new RpcServer();
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: "replay-policy" }) });
  rpc.onError = (e) => toWireError(e);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (waiter) {
      waiters.delete(msg.id);
      waiter(msg);
    }
  };

  async function call(name, args = {}, clientId = "replay-client") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return response;
  }

  const resetPolicy = (patch = {}) => setPolicy({ allowedOrigins: [], denied: [], requireConfirm: [], ...patch });

  return { mock, cdp, call, resetPolicy };
}

const codeOf = (response) => response?.error?.data?.code;

test("B-2: replay re-checks denied before every handler and does not run it", async () => {
  trace.clear({ all: true });
  const { mock, call, resetPolicy } = makeWorld();

  const recorded = await call("tabs_list", {});
  assert.equal(recorded.error, undefined);
  const queriesAfterRecord = mock.callsOf("tabs.query").length;

  // Policy doi SAU khi record: replay phai thay policy moi.
  await resetPolicy({ denied: ["tabs_list"] });
  const deniedDirect = await call("tabs_list", {}, "other-client");
  assert.equal(codeOf(deniedDirect), "E_POLICY_DENIED");
  assert.equal(mock.callsOf("tabs.query").length, queriesAfterRecord);

  const replay = await call("trace", { action: "replay", confirm: true });
  assert.equal(replay.error, undefined);
  assert.equal(replay.result.data.passed, 0);
  assert.equal(replay.result.data.blocked, 0, "tabs_list is replayable");
  assert.equal(replay.result.data.policySkipped, 1);
  assert.equal(replay.result.data.skipped, 1);
  const row = replay.result.data.rows.find((r) => r.tool === "tabs_list");
  assert.equal(row.ok, false);
  assert.equal(row.skipped, true);
  assert.equal(row.reason, "policy");
  assert.equal(row.code, "E_POLICY_DENIED");
  assert.equal(mock.callsOf("tabs.query").length, queriesAfterRecord, "handler was not invoked");

  // Bo deny -> replay chay lai duoc, chung minh day khong phai block cung.
  await resetPolicy();
  const allowed = await call("trace", { action: "replay", confirm: true });
  assert.equal(allowed.error, undefined);
  assert.equal(allowed.result.data.passed, 1, "the recorded step runs once policy allows");
  assert.equal(mock.callsOf("tabs.query").length, queriesAfterRecord + 1);
});

test("B-2: replay treats a requireConfirm step as skipped, not executed", async () => {
  trace.clear({ all: true });
  const { mock, call, resetPolicy } = makeWorld();
  await call("tabs_list", {});
  const before = mock.callsOf("tabs.query").length;

  await resetPolicy({ requireConfirm: ["tabs_list"] });
  const replay = await call("trace", { action: "replay", confirm: true });
  assert.equal(replay.error, undefined);
  assert.equal(replay.result.data.passed, 0);
  assert.equal(replay.result.data.policySkipped, 1);
  const row = replay.result.data.rows.find((r) => r.tool === "tabs_list");
  assert.equal(row.reason, "policy");
  assert.equal(row.code, "E_CONFIRM_REQUIRED");
  assert.equal(mock.callsOf("tabs.query").length, before, "confirm-required step must not run");
});
