// network-block-unblock.test.mjs
// Drives the registered "network" tool's block/unblock actions.
//
// What this file covers:
//   - action:"block" calls Network.setBlockedURLs with the merged URL set and
//     persists via cdp.setBlockedUrls so cdp.getBlockedUrls reflects the state.
//   - action:"unblock" removes only the specified patterns and calls
//     Network.setBlockedURLs with the residual set.
//   - Invalid args (missing patterns, empty list) are refused with E_BAD_ARGS.
//   - Idempotent block: blocking an already-blocked pattern is a no-op in the set.
//   - cdp.getBlockedUrls returns the live state after each operation.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

const TAB = 1;
const URL_ = "https://net-block.test/";

function world() {
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Net", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ method, params });
    const expr = String(params?.expression ?? "");

    // Minimal stubs to satisfy ensureAttached + network tool.
    if (method === "Page.enable") return {};
    if (method === "DOM.enable") return {};
    if (method === "Network.enable") return {};
    if (method === "Network.setBlockedURLs") return {};
    if (method === "Runtime.evaluate") {
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Net" } } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "nb" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const r = waiters.get(msg.id);
    if (!r) return;
    waiters.delete(msg.id);
    r(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((r) => waiters.set(id, r));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return p;
  };
  return { mock, cdp, store, call, sent };
}

async function attached() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  return w;
}

// Helper: last Network.setBlockedURLs call in `sent` after index `mark`.
const lastBlock = (sent, mark = 0) =>
  [...sent.slice(mark)].reverse().find((c) => c.method === "Network.setBlockedURLs") ?? null;

test("POSITIVE: block a single URL pattern calls Network.setBlockedURLs with that pattern", async () => {
  const w = await attached();
  const mark = w.sent.length;
  const res = await w.call("network", { tabId: TAB, action: "block", patterns: ["https://ads.example.com/*"] });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.deepEqual(res.result.data.blocked, ["https://ads.example.com/*"]);

  const call = lastBlock(w.sent, mark);
  assert.ok(call, "Network.setBlockedURLs must have been called");
  assert.deepEqual(call.params.urls, ["https://ads.example.com/*"]);

  // cdp.getBlockedUrls must reflect the new state.
  assert.deepEqual(w.cdp.getBlockedUrls(TAB), ["https://ads.example.com/*"]);
});

test("POSITIVE: block multiple patterns merges with existing blocked set", async () => {
  const w = await attached();
  // Pre-seed the blocked set.
  w.cdp.setBlockedUrls(TAB, ["https://tracker.example.com/*"]);

  const mark = w.sent.length;
  const res = await w.call("network", {
    tabId: TAB,
    action: "block",
    patterns: ["https://ads.example.com/*", "https://analytics.example.com/*"],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const blocked = res.result.data.blocked;
  assert.ok(blocked.includes("https://tracker.example.com/*"), "pre-existing pattern must be preserved");
  assert.ok(blocked.includes("https://ads.example.com/*"), "new pattern must be added");
  assert.ok(blocked.includes("https://analytics.example.com/*"), "second new pattern must be added");
  assert.equal(blocked.length, 3);

  const call = lastBlock(w.sent, mark);
  assert.ok(call, "Network.setBlockedURLs must have been called");
  assert.deepEqual([...call.params.urls].sort(), blocked.slice().sort());
  assert.deepEqual([...w.cdp.getBlockedUrls(TAB)].sort(), blocked.slice().sort());
});

test("POSITIVE: block is idempotent — blocking the same pattern twice keeps set size 1", async () => {
  const w = await attached();
  await w.call("network", { tabId: TAB, action: "block", patterns: ["https://ads.example.com/*"] });
  const mark = w.sent.length;
  const res = await w.call("network", { tabId: TAB, action: "block", patterns: ["https://ads.example.com/*"] });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.deepEqual(res.result.data.blocked, ["https://ads.example.com/*"], "duplicate must not inflate the set");

  const call = lastBlock(w.sent, mark);
  assert.ok(call, "Network.setBlockedURLs must be called");
  assert.deepEqual(call.params.urls, ["https://ads.example.com/*"], "CDP must receive deduplicated URL list");
  assert.deepEqual(w.cdp.getBlockedUrls(TAB), ["https://ads.example.com/*"]);
});

test("POSITIVE: unblock removes only the specified patterns and calls Network.setBlockedURLs", async () => {
  const w = await attached();
  w.cdp.setBlockedUrls(TAB, ["https://ads.example.com/*", "https://tracker.example.com/*", "https://evil.example.com/*"]);

  const mark = w.sent.length;
  const res = await w.call("network", {
    tabId: TAB,
    action: "unblock",
    patterns: ["https://tracker.example.com/*"],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const blocked = res.result.data.blocked;
  assert.ok(!blocked.includes("https://tracker.example.com/*"), "unblocked pattern must be gone");
  assert.ok(blocked.includes("https://ads.example.com/*"), "other pattern must remain");
  assert.ok(blocked.includes("https://evil.example.com/*"), "other pattern must remain");
  assert.equal(blocked.length, 2);

  const call = lastBlock(w.sent, mark);
  assert.ok(call, "Network.setBlockedURLs must be called on unblock");
  assert.deepEqual([...call.params.urls].sort(), blocked.slice().sort());

  // cdp.getBlockedUrls must reflect the removal.
  assert.deepEqual([...w.cdp.getBlockedUrls(TAB)].sort(), blocked.slice().sort());
});

test("POSITIVE: unblock a pattern not in the set is a no-op", async () => {
  const w = await attached();
  w.cdp.setBlockedUrls(TAB, ["https://ads.example.com/*"]);

  const mark = w.sent.length;
  const res = await w.call("network", {
    tabId: TAB,
    action: "unblock",
    patterns: ["https://does-not-exist.example.com/*"],
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.deepEqual(res.result.data.blocked, ["https://ads.example.com/*"], "set must be unchanged");

  const call = lastBlock(w.sent, mark);
  assert.ok(call, "Network.setBlockedURLs is still called with unchanged set");
  assert.deepEqual(call.params.urls, ["https://ads.example.com/*"]);
});

test("POSITIVE: cdp.getBlockedUrls returns empty array before any block call", async () => {
  const w = await attached();
  assert.deepEqual(w.cdp.getBlockedUrls(TAB), [], "initial state must be empty");
});

test("ERROR: block with missing patterns arg returns E_BAD_ARGS", async () => {
  const w = await attached();
  const res = await w.call("network", { tabId: TAB, action: "block" });
  assert.ok(res.error, "missing patterns must be refused");
  assert.equal(res.error?.data?.code, "E_BAD_ARGS", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
});

test("ERROR: block with empty patterns array returns E_BAD_ARGS", async () => {
  const w = await attached();
  const res = await w.call("network", { tabId: TAB, action: "block", patterns: [] });
  assert.ok(res.error, "empty patterns must be refused");
  assert.equal(res.error?.data?.code, "E_BAD_ARGS", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
});

test("ERROR: unblock with missing patterns arg returns E_BAD_ARGS", async () => {
  const w = await attached();
  const res = await w.call("network", { tabId: TAB, action: "unblock" });
  assert.ok(res.error, "missing patterns must be refused");
  assert.equal(res.error?.data?.code, "E_BAD_ARGS", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
});

test("ERROR: unblock with empty patterns array returns E_BAD_ARGS", async () => {
  const w = await attached();
  const res = await w.call("network", { tabId: TAB, action: "unblock", patterns: [] });
  assert.ok(res.error, "empty patterns must be refused");
  assert.equal(res.error?.data?.code, "E_BAD_ARGS", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
});

test("ERROR: block with non-array patterns returns E_BAD_ARGS and sends no CDP call", async () => {
  const w = await attached();
  w.cdp.setBlockedUrls(TAB, ["https://keep.example.com/*"]);
  const mark = w.sent.length;
  const res = await w.call("network", { tabId: TAB, action: "block", patterns: "https://ads.example.com/*" });
  assert.ok(res.error, "non-array patterns must be refused");
  assert.equal(res.error?.data?.code, "E_BAD_ARGS", JSON.stringify(res.error));
  assert.equal(res.result, undefined);
  assert.equal(lastBlock(w.sent, mark), null, "Network.setBlockedURLs must not be called on E_BAD_ARGS");
  assert.deepEqual(w.cdp.getBlockedUrls(TAB), ["https://keep.example.com/*"], "existing blocked set must stay intact");
});

test("ERROR: Network.setBlockedURLs failure does not update cdp.getBlockedUrls", async () => {
  const w = await attached();
  w.cdp.setBlockedUrls(TAB, ["https://keep.example.com/*"]);
  const inner = w.cdp.rawSend;
  w.cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId) => {
    if (method === "Network.setBlockedURLs") throw new Error("cdp failed");
    return inner(tabId, method, params, timeoutMs, sessionId);
  };
  const res = await w.call("network", { tabId: TAB, action: "block", patterns: ["https://ads.example.com/*"] });
  assert.ok(res.error, "CDP failure must propagate as an error");
  assert.equal(res.result, undefined);
  assert.deepEqual(w.cdp.getBlockedUrls(TAB), ["https://keep.example.com/*"], "blocked state must not mutate when CDP rejects");
});

test("SEQUENCE: block then unblock all returns empty blocked set", async () => {
  const w = await attached();
  const pats = ["https://a.example.com/*", "https://b.example.com/*"];
  const markBlock = w.sent.length;
  const blockRes = await w.call("network", { tabId: TAB, action: "block", patterns: pats });
  assert.equal(blockRes.error, undefined, JSON.stringify(blockRes.error));
  const blockCall = lastBlock(w.sent, markBlock);
  assert.ok(blockCall, "Network.setBlockedURLs must be called on block");
  assert.deepEqual([...blockCall.params.urls].sort(), pats.slice().sort());
  assert.deepEqual([...w.cdp.getBlockedUrls(TAB)].sort(), pats.slice().sort(), "both must be blocked");

  const markUnblock = w.sent.length;
  const res = await w.call("network", { tabId: TAB, action: "unblock", patterns: pats });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.deepEqual(res.result.data.blocked, [], "all patterns removed: list must be empty");
  assert.equal(res.result.text, "(none)");

  const call = lastBlock(w.sent, markUnblock);
  assert.ok(call, "Network.setBlockedURLs must be called on unblock");
  assert.deepEqual(call.params.urls, [], "CDP must receive empty array after full unblock");
  assert.deepEqual(w.cdp.getBlockedUrls(TAB), [], "getBlockedUrls must return empty after full unblock");
});
