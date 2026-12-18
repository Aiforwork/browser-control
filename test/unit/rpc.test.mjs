import test from "node:test";
import assert from "node:assert/strict";
import { RpcServer } from "../../lib/rpc.js";

function pair() {
  const a = new RpcServer();
  const b = new RpcServer();
  const wire = [];
  a.setTransport((m) => {
    wire.push(m);
    queueMicrotask(() => b.handle(JSON.stringify(m)));
  });
  b.setTransport((m) => {
    wire.push(m);
    queueMicrotask(() => a.handle(JSON.stringify(m)));
  });
  return { a, b, wire };
}

test("dispatches a request and returns the handler result", async () => {
  const { a, b } = pair();
  b.method("add", async ({ x, y }) => ({ sum: x + y }));
  const res = await a.request("add", { x: 2, y: 3 });
  assert.deepEqual(res, { sum: 5 });
});

test("unknown method returns JSON-RPC -32601", async () => {
  const { a } = pair();
  a.setTransport(() => {});
  const replies = [];
  a.send = (m) => replies.push(m);
  await a.handle(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "nope" }));
  assert.equal(replies.length, 1);
  assert.equal(replies[0].id, 7);
  assert.equal(replies[0].error.code, -32601);
});

test("handler throw becomes a -32000 error with the original message", async () => {
  const a = new RpcServer();
  const replies = [];
  a.send = (m) => replies.push(m);
  a.method("boom", () => {
    throw new Error("kaput");
  });
  await a.handle(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "boom" }));
  assert.equal(replies[0].error.code, -32000);
  assert.equal(replies[0].error.message, "kaput");
});

test("notifications invoke onNotification and never reply", async () => {
  const a = new RpcServer();
  const replies = [];
  a.send = (m) => replies.push(m);
  const seen = [];
  a.onNotification = async (method, params) => seen.push([method, params]);
  await a.handle(JSON.stringify({ jsonrpc: "2.0", method: "log", params: { message: "hi" } }));
  assert.deepEqual(seen, [["log", { message: "hi" }]]);
  assert.equal(replies.length, 0);
});

test("a notification handler that throws does not crash the dispatcher", async () => {
  const a = new RpcServer();
  a.onNotification = () => {
    throw new Error("bad");
  };
  await assert.doesNotReject(() =>
    a.handle(JSON.stringify({ jsonrpc: "2.0", method: "log", params: {} })),
  );
});

test("malformed JSON is ignored", async () => {
  const a = new RpcServer();
  await assert.doesNotReject(() => a.handle("{not json"));
});

test("request rejects on timeout and drops the pending entry", async () => {
  const a = new RpcServer();
  a.setTransport(() => {});
  await assert.rejects(() => a.request("never", {}, 30), /timeout sau 30ms/i);
  assert.equal(a.pending.size, 0);
});

test("concurrent requests keep ids distinct", async () => {
  const { a, b } = pair();
  b.method("echo", async ({ n }) => {
    await new Promise((r) => setTimeout(r, n % 5));
    return n;
  });
  const got = await Promise.all([1, 2, 3, 4, 5].map((n) => a.request("echo", { n })));
  assert.deepEqual(got, [1, 2, 3, 4, 5]);
  assert.equal(a.pending.size, 0);
});
