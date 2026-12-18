import test from "node:test";
import assert from "node:assert/strict";
import { RpcServer } from "../../lib/rpc.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { toWireError } from "../../lib/errors.js";
import { trace } from "../../lib/trace.js";

test("dispatcher records denied local-file arguments without leaking them through trace exports", async () => {
  trace.clear({ all: true });
  trace.setEnabled(true);
  let handlerCalls = 0;
  const tools = new Map(["session_export", "network", "navigate", "assert"].map((name) => [name, async () => {
    handlerCalls++;
    return { data: { ok: true } };
  }]));
  const rpc = new RpcServer();
  registerDispatcher(rpc, {
    tools,
    getPolicy: async () => ({ allowedOrigins: ["https://allowed.test"], denied: ["assert"], requireConfirm: [] }),
    getTabUrl: async () => "https://allowed.test/",
  });
  rpc.onError = toWireError;
  const privateUrl = "file:///D:/trace-private/customer/report.html";
  const cases = [
    ["session_export", { origins: ["https://allowed.test", privateUrl] }],
    ["network", { action: "guard_start", origins: [privateUrl, "https://allowed.test"] }],
    ["navigate", { url: privateUrl, urls: [privateUrl], expectedUrl: privateUrl }],
    ["assert", { kind: "url", urlPattern: privateUrl, urlRegex: "^file:///D:/trace-private/.*$" }],
  ];
  try {
    for (const [index, [name, args]] of cases.entries()) {
      const response = new Promise((resolve) => { rpc.send = resolve; });
      await rpc.handle(JSON.stringify({
        jsonrpc: "2.0", id: index + 1, method: "tool.call",
        params: { name, arguments: args, clientId: "trace-redaction-client" },
      }));
      assert.equal((await response).error?.data?.code, "E_POLICY_DENIED", name);
    }
    assert.equal(handlerCalls, 0);
    const dump = trace.dump({ clientId: "trace-redaction-client" });
    assert.equal(dump.count, cases.length, "every denial is recorded");
    assert.deepEqual(dump.entries.map((entry) => entry.tool), cases.map(([name]) => name));
    for (const entry of dump.entries) {
      assert.equal(entry.ok, false);
      assert.equal(entry.code, "E_POLICY_DENIED");
      assert.equal(entry.result, null);
    }
    assert.deepEqual(dump.entries[0].args.origins, ["https://allowed.test", "file:///[redacted]"]);
    assert.deepEqual(dump.entries[1].args.origins, ["file:///[redacted]", "https://allowed.test"]);
    assert.equal(dump.entries[2].args.expectedUrl, "file:///[redacted]");
    assert.equal(dump.entries[3].args.urlPattern, "file:///[redacted]");
    assert.equal(dump.entries[3].args.urlRegex, "[url omitted]");
    for (const output of [dump, trace.plan({ clientId: "trace-redaction-client" }), trace.otel({ clientId: "trace-redaction-client" })]) {
      assert.doesNotMatch(JSON.stringify(output), /trace-private|customer|report\.html/);
    }
  } finally {
    trace.clear({ all: true });
  }
});
