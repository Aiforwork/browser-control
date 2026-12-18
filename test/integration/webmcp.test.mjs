// test/integration/webmcp.test.mjs
//
// Runs the real path bridge -> RpcServer -> registerDispatcher -> TOOLS ->
// lib/webmcp.js -> FakeCdp, with chrome.storage.local policy enforced
// server-side. Proves: deny/requireConfirm, exact-name actions, confirm gate,
// and trace redaction for page tool arguments/results.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { toWireError } from "../../lib/errors.js";
import { setPolicy } from "../../lib/policy.js";
import { trace } from "../../lib/trace.js";

const SCHEMA = {
  type: "object",
  properties: { q: { type: "string" } },
  required: ["q"],
  additionalProperties: false,
};

const TOOLS_ON_PAGE = [
  {
    name: "search",
    title: "Search",
    description: "Search",
    inputSchema: SCHEMA,
    annotations: { readOnlyHint: true },
    origin: "https://shop.test",
  },
  {
    name: "delete_all",
    title: "Delete all",
    description: "Delete all",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false },
    origin: "https://shop.test",
  },
];

function makeWorld() {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Shop", url: "https://shop.test/", active: true, windowId: 10 }],
  });
  const executed = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method !== "Runtime.evaluate") return {};
    const expression = String(params.expression ?? "");
    if (expression.includes("oc-webmcp:execute")) {
      const raw = /const name = "((?:[^"\\]|\\.)*)"/.exec(expression)?.[1];
      const name = raw ? JSON.parse(`"${raw}"`) : null;
      executed.push({ name, args: JSON.parse(/const args = ([\s\S]*?);\n/.exec(expression)?.[1] ?? "{}") });
      if (name === "delete_all") return { result: { value: { supported: true, ok: true, text: "deleted", kind: "text" } } };
      return {
        result: {
          value: {
            supported: true,
            ok: true,
            kind: "json",
            text: JSON.stringify({ hits: 1, note: "RESULT-SECRET" }),
          },
        },
      };
    }
    if (expression.includes("oc-webmcp:inspect")) {
      const raw = /const name = "((?:[^"\\]|\\.)*)"/.exec(expression)?.[1];
      const name = raw ? JSON.parse(`"${raw}"`) : null;
      const found = TOOLS_ON_PAGE.filter((t) => t.name === name);
      return { result: { value: { supported: true, origin: "https://shop.test", found: found.length, names: TOOLS_ON_PAGE.map((t) => t.name), tool: found[0] ?? null } } };
    }
    return { result: { value: { supported: true, origin: "https://shop.test", tools: TOOLS_ON_PAGE } } };
  });

  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({ allowRawCdp: true }) });

  const rpc = new RpcServer();
  registerDispatcher(rpc, { tools: TOOLS, getIdentity: () => ({ instanceId: "webmcp-test" }) });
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

  async function call(name, args = {}, clientId = "webmcp-client") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return response;
  }

  const resetPolicy = (patch = {}) => setPolicy({ allowedOrigins: [], denied: [], requireConfirm: [], ...patch });

  return { mock, cdp, executed, call, resetPolicy };
}

const world = makeWorld();
const codeOf = (response) => response?.error?.data?.code;

test.beforeEach(async () => {
  trace.clear({ all: true });
  world.executed.length = 0;
  await world.resetPolicy();
});

test("webmcp_list is reachable through the dispatcher and returns page tools", async () => {
  const res = await world.call("webmcp_list", { tabId: 1 });
  assert.equal(res.error, undefined);
  assert.equal(res.result.data.count, 2);
  assert.deepEqual(res.result.data.tools.map((t) => t.name), ["search", "delete_all"]);
  assert.equal(JSON.stringify(res.result.data).includes("window"), false);
});

test("policy denies webmcp_call:<exact-name> before the page executes anything", async () => {
  await world.resetPolicy({ denied: ["webmcp_call:delete_all"] });
  const res = await world.call("webmcp_call", { tabId: 1, name: "delete_all", arguments: {}, confirm: true });
  assert.equal(codeOf(res), "E_POLICY_DENIED");
  assert.equal(res.error.data.details.action, "webmcp_call:delete_all");
  assert.equal(world.executed.length, 0);

  // A different tool on the same base action is still allowed.
  const ok = await world.call("webmcp_call", { tabId: 1, name: "search", arguments: { q: "boots" } });
  assert.equal(ok.error, undefined);
  assert.equal(world.executed.length, 1);
});

test("policy denies the whole webmcp_call base action", async () => {
  await world.resetPolicy({ denied: ["webmcp_call"] });
  const res = await world.call("webmcp_call", { tabId: 1, name: "search", arguments: { q: "x" } });
  assert.equal(codeOf(res), "E_POLICY_DENIED");
  assert.equal(world.executed.length, 0);
});

test("policy requireConfirm on webmcp_call forces confirm:true even for a read-only page tool", async () => {
  await world.resetPolicy({ requireConfirm: ["webmcp_call:search"] });
  const pending = await world.call("webmcp_call", { tabId: 1, name: "search", arguments: { q: "x" } });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.equal(world.executed.length, 0);

  const ok = await world.call("webmcp_call", { tabId: 1, name: "search", arguments: { q: "x" }, confirm: true });
  assert.equal(ok.error, undefined);
  assert.equal(world.executed.length, 1);
});

test("a write page tool without confirm is E_CONFIRM_REQUIRED through the whole stack", async () => {
  const res = await world.call("webmcp_call", { tabId: 1, name: "delete_all", arguments: {} });
  assert.equal(codeOf(res), "E_CONFIRM_REQUIRED");
  assert.equal(res.error.data.details.tool, "delete_all");
  assert.equal(world.executed.length, 0);

  const ok = await world.call("webmcp_call", { tabId: 1, name: "delete_all", arguments: {}, confirm: true });
  assert.equal(ok.error, undefined);
  assert.equal(ok.result.data.ok, true);
  assert.equal(world.executed.length, 1);
});

test("trace keeps only metadata: page args, schema and result never enter the trace", async () => {
  const res = await world.call("webmcp_call", {
    tabId: 1,
    name: "search",
    arguments: { q: "ARG-SECRET-TOKEN" },
    confirm: true,
  });
  assert.equal(res.error, undefined);
  assert.match(res.result.data.resultText, /RESULT-SECRET/, "the actual result still reaches the caller");

  await world.call("webmcp_list", { tabId: 1 });

  const dump = trace.dump({ clientId: "webmcp-client" });
  const json = JSON.stringify(dump);
  assert.equal(json.includes("ARG-SECRET-TOKEN"), false, "arguments must not be traced");
  assert.equal(json.includes("RESULT-SECRET"), false, "result payload must not be traced");
  assert.equal(json.includes("inputSchema"), false, "schema must not be traced");

  const call = dump.entries.find((e) => e.tool === "webmcp_call");
  assert.equal(call.args.name, "search");
  assert.equal(call.args.confirm, true);
  assert.equal(call.args.arguments, undefined);
  assert.equal(call.result?.toolCount, undefined);
  assert.ok(call.result === null || call.result.resultText === undefined);
});

test("capabilities advertises the two new tools with the right risk", async () => {
  const res = await world.call("capabilities", {});
  assert.equal(res.error, undefined);
  const doc = res.result.data;
  assert.equal(doc.toolCount, TOOLS.size);
  const list = doc.tools.find((t) => t.name === "webmcp_list");
  const call = doc.tools.find((t) => t.name === "webmcp_call");
  assert.equal(list.readOnly, true);
  assert.equal(list.requiresConfirm, false);
  assert.equal(call.readOnly, false);
  assert.equal(call.requiresConfirm, true);
});

test("actionsFor exposes the exact page tool name to policy", async () => {
  const { actionsFor } = await import("../../lib/policy.js");
  assert.deepEqual(actionsFor("webmcp_call", { name: "delete_all" }), ["webmcp_call", "webmcp_call:delete_all"]);
  assert.deepEqual(actionsFor("webmcp_list", {}), ["webmcp_list"]);
});
