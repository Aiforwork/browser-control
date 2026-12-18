// test/unit/webmcp.test.mjs — WebMCP adapter: discovery, schema validation, confirmation
//
// The page API is Chrome's imperative WebMCP surface:
//   document.modelContext.getTools() / executeTool(tool, args, {signal})
// `navigator.modelContext` is accepted as a fallback. No real Chrome is needed:
// FakeCdp returns the value of the Runtime.evaluate expression, and the adapter
// re-validates every field so a page cannot smuggle `window`/functions upward.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { E } from "../../lib/errors.js";
import {
  WEBMCP_LIMITS,
  callWebmcpTool,
  listWebmcpTools,
  normalizeToolsPayload,
  validateArgs,
  validateSchema,
} from "../../lib/webmcp.js";

const SCHEMA = {
  type: "object",
  properties: {
    q: { type: "string", minLength: 1, maxLength: 50 },
    limit: { type: "integer", minimum: 1, maximum: 20 },
  },
  required: ["q"],
  additionalProperties: false,
};

const SEARCH = {
  name: "search",
  title: "Search",
  description: "Search the catalog",
  inputSchema: SCHEMA,
  annotations: { readOnlyHint: true },
  origin: "https://shop.test",
};

const DELETE = {
  name: "delete_all",
  description: "Delete every saved item",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: true },
  origin: "https://shop.test",
};

const EMAIL = {
  name: "send_email",
  description: "Send an email",
  inputSchema: {
    type: "object",
    properties: { to: { type: "string" } },
    required: ["to"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, consequentialHint: true },
  origin: "https://shop.test",
};

/**
 * FakeCdp that answers the three adapter expressions (list / inspect / execute).
 * `payload` is what the page-side code would have produced.
 */
function makeCdp({ tools = [SEARCH, DELETE, EMAIL], execute = () => ({ ok: true }) } = {}) {
  const state = { executed: [], listed: 0, inspected: 0 };
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method !== "Runtime.evaluate") return {};
    const expression = String(params.expression ?? "");
    if (expression.includes("oc-webmcp:execute")) {
      const name = /const name = "((?:[^"\\]|\\.)*)"/.exec(expression)?.[1];
      const toolName = name ? JSON.parse(`"${name}"`) : null;
      state.executed.push({ tool: toolName, args: JSON.parse(/const args = ([\s\S]*?);\n/.exec(expression)?.[1] ?? "{}") });
      try {
        const value = execute(toolName);
        return { result: { value: { supported: true, ok: true, text: value, kind: "json" } } };
      } catch (e) {
        return { result: { value: { supported: true, ok: false, error: { name: e.name, message: e.message } } } };
      }
    }
    if (expression.includes("oc-webmcp:inspect")) {
      state.inspected++;
      const name = /const name = "((?:[^"\\]|\\.)*)"/.exec(expression)?.[1];
      const toolName = name ? JSON.parse(`"${name}"`) : null;
      const found = tools.filter((t) => t.name === toolName);
      return {
        result: {
          value: {
            supported: true,
            origin: "https://shop.test",
            found: found.length,
            names: tools.map((t) => t.name),
            tool: found[0] ?? null,
          },
        },
      };
    }
    state.listed++;
    return { result: { value: { supported: true, origin: "https://shop.test", tools } } };
  });
  return { cdp, state };
}

test("list webmcp tools returns only name/schema/annotations and strips window + functions", async () => {
  const leaky = {
    ...SEARCH,
    window: { localStorage: { token: "WINDOW-SECRET" } },
    execute: () => "EXEC-SECRET",
  };
  const { cdp } = makeCdp({ tools: [leaky, DELETE] });
  const out = await listWebmcpTools(cdp, 1);
  assert.equal(out.supported, true);
  assert.equal(out.tools.length, 2);
  const search = out.tools.find((t) => t.name === "search");
  assert.deepEqual(Object.keys(search).sort(), [
    "annotations",
    "description",
    "inputSchema",
    "name",
    "origin",
    "title",
  ]);
  assert.equal(search.title, "Search");
  assert.equal(search.annotations.readOnlyHint, true);
  assert.deepEqual(search.inputSchema, SCHEMA);
  const serialized = JSON.stringify(out);
  assert.equal(serialized.includes("WINDOW-SECRET"), false);
  assert.equal(serialized.includes("EXEC-SECRET"), false);
  assert.equal(serialized.includes("window"), false);
  assert.equal(serialized.includes("function"), false);
});

test("absent modelContext is E_UNSUPPORTED with an actionable hint", async () => {
  const cdp = new FakeCdp((tabId, method) =>
    method === "Runtime.evaluate" ? { result: { value: { supported: false } } } : {},
  );
  await assert.rejects(
    () => listWebmcpTools(cdp, 1),
    (e) => e.code === E.UNSUPPORTED && /modelContext/.test(e.message) && /CDP|snapshot/.test(e.hint),
  );
});

test("list keeps valid tools, reports malformed ones instead of silently hiding them", async () => {
  const badName = { ...SEARCH, name: "bad name with spaces" };
  const badSchema = { ...SEARCH, name: "bad_schema", inputSchema: "{not json" };
  const bigSchema = { ...SEARCH, name: "big_schema", inputSchema: { type: "string", pattern: "x".repeat(500) } };
  const { cdp } = makeCdp({ tools: [SEARCH, badName, badSchema, bigSchema] });
  const out = await listWebmcpTools(cdp, 1);
  assert.deepEqual(out.tools.map((t) => t.name), ["search"]);
  assert.equal(out.rejected.length, 3);
  const reasons = Object.fromEntries(out.rejected.map((r) => [r.name, r.reason]));
  assert.match(reasons["bad name with spaces"], /name/);
  assert.match(reasons.bad_schema, /schema/);
  assert.match(reasons.big_schema, /pattern|schema/);
});

test("a malformed getTools payload is an explicit error, not an empty list", async () => {
  const cdp = new FakeCdp((tabId, method) =>
    method === "Runtime.evaluate" ? { result: { value: { supported: true, tools: "nope" } } } : {},
  );
  await assert.rejects(() => listWebmcpTools(cdp, 1), (e) => e.code === E.UNSUPPORTED && /array/i.test(e.message));
});

test("schema validation accepts the supported subset and fails closed on unsupported keywords", () => {
  assert.equal(validateSchema(SCHEMA).ok, true);
  const anyOf = { type: "object", properties: { a: { anyOf: [{ type: "string" }] } } };
  const bad = validateSchema(anyOf);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /anyOf/);

  const withAdditional = { type: "object", properties: {}, additionalProperties: true };
  assert.equal(validateSchema(withAdditional).ok, false);
  assert.match(validateSchema(withAdditional).reason, /additionalProperties/);

  const redos = { type: "object", properties: { a: { type: "string", pattern: "^(a+)+$" } } };
  assert.equal(validateSchema(redos).ok, false);
  assert.match(validateSchema(redos).reason, /pattern/);

  const deep = { type: "array", items: { type: "array", items: { type: "array", items: { type: "array" } } } };
  assert.equal(validateSchema(deep, WEBMCP_LIMITS.maxSchemaDepth + 1).ok, false);
});

test("argument validation enforces type/required/enum/bounds/pattern and rejects unknown keys", () => {
  assert.deepEqual(validateArgs(SCHEMA, { q: "boots" }), { ok: true });
  assert.equal(validateArgs(SCHEMA, {}).ok, false);
  assert.equal(validateArgs(SCHEMA, { q: 5 }).ok, false);
  assert.equal(validateArgs(SCHEMA, { q: "boots", limit: 99 }).ok, false);
  assert.equal(validateArgs(SCHEMA, { q: "boots", extra: 1 }).ok, false);

  const enumSchema = {
    type: "object",
    properties: { mode: { type: "string", enum: ["fast", "safe"] } },
    required: ["mode"],
  };
  assert.equal(validateArgs(enumSchema, { mode: "fast" }).ok, true);
  assert.equal(validateArgs(enumSchema, { mode: "other" }).ok, false);

  const patterns = {
    type: "object",
    properties: { code: { type: "string", pattern: "^[A-Z]{3}$" } },
    required: ["code"],
  };
  assert.equal(validateArgs(patterns, { code: "ABC" }).ok, true);
  assert.equal(validateArgs(patterns, { code: "abc" }).ok, false);
});

test("write tool requires boolean confirm:true and does not execute when it is missing", async () => {
  const { cdp, state } = makeCdp();
  await assert.rejects(
    () => callWebmcpTool(cdp, 1, { name: "delete_all", arguments: {} }),
    (e) =>
      e.code === E.CONFIRM_REQUIRED &&
      e.details?.tool === "delete_all" &&
      e.details?.confirmArg === "confirm:true" &&
      e.details?.annotations?.readOnlyHint === false,
  );
  assert.equal(state.executed.length, 0, "executeTool must not run before confirmation");
});

test("consequential tool also requires confirm even when readOnlyHint is true", async () => {
  const { cdp, state } = makeCdp();
  await assert.rejects(
    () => callWebmcpTool(cdp, 1, { name: "send_email", arguments: { to: "a@b.test" } }),
    (e) => e.code === E.CONFIRM_REQUIRED && e.details?.annotations?.consequentialHint === true,
  );
  assert.equal(state.executed.length, 0);
  const ok = await callWebmcpTool(cdp, 1, { name: "send_email", arguments: { to: "a@b.test" }, confirm: true });
  assert.equal(ok.data.ok, true);
  assert.equal(state.executed.length, 1);
});

test("read-only tool runs without confirm and returns the page result", async () => {
  const { cdp, state } = makeCdp({ execute: () => ({ hits: 2, items: ["a", "b"] }) });
  const out = await callWebmcpTool(cdp, 1, { name: "search", arguments: { q: "boots" } });
  assert.equal(out.data.ok, true);
  assert.equal(out.data.readOnly, true);
  assert.equal(out.data.tool, "search");
  assert.match(out.text, /boots|hits|a/);
  assert.equal(state.executed.length, 1);
  assert.deepEqual(state.executed[0].args, { q: "boots" });
});

test("invalid arguments are refused before executeTool is called", async () => {
  const { cdp, state } = makeCdp();
  await assert.rejects(
    () => callWebmcpTool(cdp, 1, { name: "search", arguments: { q: 42 } }),
    (e) => e.code === E.BAD_ARGS && /q/.test(e.message) && e.details?.reason === "type",
  );
  assert.equal(state.executed.length, 0);
});

test("unknown tool and unsupported schema fail closed with explicit errors", async () => {
  const { cdp, state } = makeCdp();
  await assert.rejects(
    () => callWebmcpTool(cdp, 1, { name: "nope", arguments: {} }),
    (e) => e.code === E.BAD_ARGS && /nope/.test(e.message) && /search/.test(e.hint ?? ""),
  );
  assert.equal(state.executed.length, 0);

  const anyOf = {
    ...SEARCH,
    name: "weird",
    inputSchema: { type: "object", properties: { a: { anyOf: [{ type: "string" }] } } },
  };
  const weird = makeCdp({ tools: [anyOf] });
  await assert.rejects(
    () => callWebmcpTool(weird.cdp, 1, { name: "weird", arguments: { a: "x" } }),
    (e) => e.code === E.UNSUPPORTED && /anyOf/.test(e.message),
  );
  assert.equal(weird.state.executed.length, 0);
  assert.equal(state.executed.length, 0);
});

test("page-side tool errors are surfaced with a bounded message, never as success", async () => {
  const { cdp } = makeCdp({
    execute: () => {
      throw new Error("checkout failed: CARD-SECRET-4242");
    },
  });
  await assert.rejects(
    () => callWebmcpTool(cdp, 1, { name: "search", arguments: { q: "x" } }),
    (e) => e.code === E.INTERNAL && /checkout failed/.test(e.message) && e.details?.tool === "search",
  );
});

test("result is bounded by bytes and marked truncated", async () => {
  const huge = "R".repeat(WEBMCP_LIMITS.maxResultBytes + 4096);
  const { cdp } = makeCdp({ execute: () => huge });
  const out = await callWebmcpTool(cdp, 1, { name: "search", arguments: { q: "x" } });
  assert.equal(out.data.truncated, true);
  assert.ok(out.data.bytes <= WEBMCP_LIMITS.maxResultBytes);
  assert.ok(out.data.resultText.length <= WEBMCP_LIMITS.maxResultBytes);

  // Multi-byte text is cut on a codepoint boundary, never mid-surrogate.
  const multi = "😀".repeat(WEBMCP_LIMITS.maxResultBytes);
  const multiCdp = makeCdp({ execute: () => multi });
  const multiOut = await callWebmcpTool(multiCdp.cdp, 1, { name: "search", arguments: { q: "x" } });
  assert.ok(multiOut.data.bytes <= WEBMCP_LIMITS.maxResultBytes);
  assert.equal(/[\uD800-\uDBFF]$/.test(multiOut.data.resultText), false);
});

test("normalizeToolsPayload also defends against a page that returns window/functions", () => {
  const out = normalizeToolsPayload({
    supported: true,
    origin: "https://shop.test",
    tools: [{ ...SEARCH, inputSchema: JSON.stringify(SCHEMA), window: { secret: "s" }, execute() {} }],
  });
  assert.equal(JSON.stringify(out).includes("secret"), false);
  assert.equal(typeof out.tools[0].execute, "undefined");
  assert.deepEqual(out.tools[0].inputSchema, SCHEMA);
});

test("adapter only talks to the page through modelContext getTools/executeTool", async () => {
  const { cdp } = makeCdp();
  await listWebmcpTools(cdp, 1);
  const evaluate = cdp.callsOf("Runtime.evaluate");
  assert.equal(evaluate.length, 1);
  const expression = evaluate[0].params.expression;
  assert.match(expression, /document\.modelContext/);
  assert.match(expression, /navigator\.modelContext/);
  assert.match(expression, /getTools\(\)/);
  assert.equal(evaluate[0].params.returnByValue, true);
  assert.equal(evaluate[0].params.awaitPromise, true);
});

test("page list expression runs against a real modelContext and never serializes window", async () => {
  const secret = { token: "WINDOW-SECRET" };
  const pageTool = {
    name: "search",
    title: "Search",
    description: "Find products",
    inputSchema: SCHEMA,
    annotations: { readOnlyHint: true },
    window: secret,
    execute() {
      return "EXEC";
    },
  };
  const cdp = new FakeCdp((tabId, method) =>
    method === "Runtime.evaluate" ? { result: { value: { supported: false } } } : {},
  );
  await listWebmcpTools(cdp, 1).catch(() => {});
  const expression = cdp.callsOf("Runtime.evaluate")[0].params.expression;

  const sandbox = {
    document: { modelContext: { getTools: async () => [pageTool] } },
    navigator: {},
    location: { origin: "https://shop.test" },
    AbortController,
    setTimeout,
    clearTimeout,
  };
  const payload = await vm.runInNewContext(expression, sandbox);
  assert.equal(payload.supported, true);
  assert.equal(payload.tools[0].executable, true);
  assert.equal("window" in payload.tools[0], false);
  assert.equal(JSON.stringify(payload).includes("WINDOW-SECRET"), false);
  assert.equal(JSON.stringify(payload).includes("function"), false);

  const normalized = normalizeToolsPayload(payload);
  assert.equal(normalized.tools.length, 1);
  assert.deepEqual(normalized.tools[0].inputSchema, SCHEMA);
});

test("page execute expression finds the exact tool, passes args/signal, and returns JSON", async () => {
  const calls = [];
  const pageTools = [
    { ...SEARCH, inputSchema: SCHEMA, execute: async () => "ignored" },
    {
      name: "delete_all",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: false },
      execute: async (args, opts) => {
        calls.push({ name: "delete_all", args, hasSignal: Boolean(opts?.signal) });
        return { deleted: 2 };
      },
    },
  ];
  const cdp = new FakeCdp((tabId, method) =>
    method === "Runtime.evaluate" ? { result: { value: { supported: false } } } : {},
  );
  await listWebmcpTools(cdp, 1).catch(() => {});
  cdp.calls = [];
  // Drive the adapter until the execute expression is emitted: inspect says the
  // tool exists, then a missing name fails before execution would happen.
  const sandbox = {
    document: {
      modelContext: {
        getTools: async () => pageTools,
        executeTool: async (tool, args, opts) => tool.execute(args, opts),
      },
    },
    navigator: {},
    location: { origin: "https://shop.test" },
    AbortController,
    setTimeout,
    clearTimeout,
  };

  // The adapter's own expressions are captured from the real call path.
  const leakyCdp = makeCdp({ tools: pageTools });
  await callWebmcpTool(leakyCdp.cdp, 1, { name: "delete_all", arguments: {}, confirm: true }).catch(() => {});
  const executeExpression = leakyCdp.cdp.calls.find((c) => c.params?.expression?.includes("oc-webmcp:execute"))?.params
    ?.expression;
  assert.ok(executeExpression, "execute expression must be emitted after validation");

  const payload = await vm.runInNewContext(executeExpression, sandbox);
  assert.equal(payload.supported, true);
  assert.equal(payload.ok, true);
  assert.equal(payload.kind, "json");
  assert.deepEqual(JSON.parse(payload.text), { deleted: 2 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "delete_all");
  assert.equal(calls[0].hasSignal, true);
});

test("no content script or host permission is involved (chrome mock has no scripting use)", async () => {
  const mock = createChromeMock();
  const { cdp } = makeCdp();
  await listWebmcpTools(cdp, 1);
  assert.equal(mock.callsOf("scripting.executeScript").length, 0);
});

