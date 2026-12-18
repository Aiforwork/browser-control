import test from "node:test";
import assert from "node:assert/strict";
import { registerAssertTool, matchUrlPattern } from "../../lib/tools-assert.js";

function setup({ requests = [], console = [], url = "https://app.test/checkout/success" } = {}) {
  const TOOLS = new Map();
  const cdp = {
    getRequests: () => requests,
    getConsole: () => console,
    async send() {
      return { result: { value: url } };
    },
  };
  registerAssertTool(TOOLS, {
    cdp,
    requireTab: async () => 1,
    resolveAnyTarget: async () => ({}),
    sessionForFrame: () => null,
    dom: {},
  });
  return (args) => TOOLS.get("assert")({ tabId: 1, timeoutMs: 300, pollMs: 30, ...args });
}

test("network assert matches glob, method, and status", async () => {
  const call = setup({
    requests: [
      { requestId: "1", url: "https://app.test/api/health", method: "GET", status: 200, ts: Date.now() },
      { requestId: "2", url: "https://app.test/api/checkout", method: "POST", status: 201, ts: Date.now() },
    ],
  });
  const res = await call({ kind: "network", urlPattern: "**/api/checkout", method: "post", status: 201 });
  assert.equal(res.data.pass, true);
  assert.equal(res.data.actual.status, 201);
  assert.equal(res.data.actual.method, "POST");
});

test("network assert failure returns candidates and E_ASSERTION_FAILED", async () => {
  const call = setup({
    requests: [{ requestId: "1", url: "https://app.test/api/other", method: "GET", status: 404, ts: Date.now() }],
  });
  await assert.rejects(
    () => call({ kind: "network", urlPattern: "**/api/checkout", status: 200 }),
    (e) => e.code === "E_ASSERTION_FAILED" && e.details.candidates.length === 1,
  );
});

test("console assert filters by level and text", async () => {
  const call = setup({
    console: [
      { level: "log", text: "hello", ts: Date.now() },
      { level: "error", text: "checkout exploded", ts: Date.now() },
    ],
  });
  const res = await call({ kind: "console", level: "error", text: "exploded" });
  assert.equal(res.data.actual.level, "error");
  assert.match(res.data.actual.text, /exploded/);
});

test("url assert matches pattern and returns actual URL", async () => {
  const call = setup({ url: "https://app.test/checkout/success?order=42" });
  const res = await call({ kind: "url", urlPattern: "**/checkout/*" });
  assert.equal(res.data.pass, true);
  assert.match(res.data.actual, /order=42/);
});

test("url glob helper treats a plain string as substring", () => {
  assert.equal(matchUrlPattern("https://a.test/x", "/x"), true);
  assert.equal(matchUrlPattern("https://a.test/x", "**/y"), false);
});
