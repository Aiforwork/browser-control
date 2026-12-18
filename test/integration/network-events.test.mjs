// test/integration/network-events.test.mjs — T54 through RpcServer -> dispatch -> TOOLS
//
// Chung minh action=events/replay di dung duong that, output khong chua secret,
// va trace chi giu count (khong giu payload/HAR).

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
    tabs: [{ id: 1, title: "Net", url: "https://app.test/", active: true, windowId: 10 }],
  });
  const cdp = new FakeCdp(() => ({}));
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });

  const rpc = new RpcServer();
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: "net-events" }) });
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

  async function call(name, args = {}, clientId = "net-client") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return response;
  }

  return { mock, cdp, call };
}

const HAR = {
  log: {
    version: "1.2",
    entries: [
      {
        request: { method: "GET", url: "https://app.test/api/x" },
        response: {
          status: 200,
          headers: [{ name: "content-type", value: "application/json" }],
          content: { text: '{"ok":true}' },
        },
      },
    ],
  },
};

test("network action=events returns WS/SSE without secrets", async () => {
  trace.clear({ all: true });
  setPolicy({ allowedOrigins: [], denied: [], requireConfirm: [] });
  const { cdp, call } = makeWorld();
  cdp.pushWsFrame(1, {
    dir: "received",
    requestId: "ws-1",
    opcode: 1,
    payload: '{"authorization":"Bearer integration-secret","n":1}',
  });
  cdp.pushSse(1, {
    requestId: "sse-1",
    eventName: "tick",
    data: '{"token":"sse-integration-secret","n":2}',
  });

  const res = await call("network", { tabId: 1, action: "events", limit: 10 });
  assert.equal(res.error, undefined);
  assert.equal(res.result.data.count, 2);
  assert.equal(res.result.data.counts.frames.total, 1);
  assert.equal(res.result.data.counts.sse.total, 1);
  assert.match(res.result.text, /WS\/SSE tab 1/);
  assert.ok(!/integration-secret/.test(JSON.stringify(res.result)), "tool output has no secret");

  const traceText = JSON.stringify(trace.dump({ clientId: "net-client", limit: 20 }));
  assert.ok(!/integration-secret/.test(traceText), "trace has no event payload");
  assert.ok(/"count":2/.test(traceText), "trace keeps the count");
});

test("network action=events_clear empties the per-tab buffer", async () => {
  const { cdp, call } = makeWorld();
  cdp.pushWsFrame(1, { dir: "sent", requestId: "ws", payload: "hello" });
  const cleared = await call("network", { tabId: 1, action: "events_clear" });
  assert.equal(cleared.result.data.cleared, true);
  const after = await call("network", { tabId: 1, action: "events" });
  assert.equal(after.result.data.count, 0);
  assert.match(after.result.text, /chua co frame/);
});

test("network action=replay installs strict HAR rules and can stop", async () => {
  trace.clear({ all: true });
  const { call } = makeWorld();
  const replay = await call("network", { tabId: 1, action: "replay", har: HAR });
  assert.equal(replay.error, undefined);
  assert.equal(replay.result.data.active, true);
  assert.equal(replay.result.data.strict, true);
  assert.equal(replay.result.data.rules, 1);
  assert.match(replay.result.text, /strict/);

  const status = await call("network", { tabId: 1, action: "replay_status" });
  assert.equal(status.result.data.active, true);
  assert.equal(status.result.data.rules, 1);

  const stop = await call("network", { tabId: 1, action: "replay_stop" });
  assert.equal(stop.result.data.stopped, true);
  const after = await call("network", { tabId: 1, action: "replay_status" });
  assert.equal(after.result.data.active, false);

  const recorded = trace.dump({ clientId: "net-client", limit: 20 });
  const entry = recorded.entries.find((e) => e.tool === "network");
  assert.equal(entry.args.har, "[dropped]");
  assert.ok(!/app\.test\/api\/x/.test(JSON.stringify(recorded)), "HAR URL is not in trace");
});

test("network action=replay rejects an empty HAR with E_BAD_ARGS", async () => {
  const { call } = makeWorld();
  const res = await call("network", { tabId: 1, action: "replay", har: { log: { entries: [] } } });
  assert.equal(res.error?.data?.code, "E_BAD_ARGS");
});

test("mock_list shows HAR metadata without the recorded payload", async () => {
  const { call } = makeWorld();
  const har = {
    log: {
      entries: [
        {
          request: { method: "GET", url: "https://app.test/api/secret?token=url-secret" },
          response: {
            status: 200,
            headers: [{ name: "set-cookie", value: "sid=cookie-secret" }],
            content: { text: "body-secret" },
          },
        },
      ],
    },
  };
  await call("network", { tabId: 1, action: "replay", har });
  const list = await call("network", { tabId: 1, action: "mock_list" });
  assert.equal(list.result.data.rules.length, 1);
  assert.equal(list.result.data.rules[0].source, "har");
  assert.equal(list.result.data.rules[0].body, undefined);
  assert.equal(list.result.data.rules[0].headers, undefined);
  assert.ok(!/url-secret|cookie-secret|body-secret/.test(JSON.stringify(list.result)), list.result.text);
});
