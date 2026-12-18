// End-to-end for the reported bug: evaluate() on a real page whose fetch is
// blocked by CORS must surface E_NETWORK_BLOCKED through RpcServer -> dispatch,
// with the failing URL, and must not come back as E_INTERNAL.
import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { toWireError } from "../../lib/errors.js";
import { pageUrlFor } from "../../lib/page-error.js";

const CORS_FAILURE = {
  exceptionId: 1,
  text: "Uncaught (in promise)",
  lineNumber: 3,
  columnNumber: 22,
  exception: {
    type: "object",
    subtype: "error",
    className: "TypeError",
    description:
      "TypeError: Failed to fetch\n    at e (https://static.topcv.vn/v4/js/modules/tracking/tracking-ga4.4cdcd5ba31debc63Z.js:1:2504)\n    at <anonymous>:4:23",
  },
};

const TOPCV = "https://www.topcv.vn/viec-lam/ky-su-phan-mem-software-engineer/2362436.html";

function makeWorld({ tabId = 7, url = TOPCV, evaluateResult = { exceptionDetails: CORS_FAILURE } } = {}) {
  const mock = createChromeMock({
    tabs: [{ id: tabId, title: "Tuyen Ky Su Phan Mem", url, active: true, windowId: 10 }],
  });
  const cdp = new FakeCdp((_tab, method) => (method === "Runtime.evaluate" ? evaluateResult : {}));
  cdp.pushConsole(
    tabId,
    "error",
    "Access to fetch at 'https://job-application-tracker-ai-pro24.vercel.app/api/applications' from origin 'https://www.topcv.vn' has been blocked by CORS policy: Response to preflight request doesn't pass access control check: No 'Access-Control-Allow-Origin' header is present on the requested resource.",
  );
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: "testbrowser" }) });
  rpc.onError = (e) => toWireError(e);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id !== undefined) {
      const w = waiters.get(msg.id);
      if (w) {
        waiters.delete(msg.id);
        w(msg);
      }
    }
  };
  async function call(name, args = {}) {
    const id = seq++;
    const p = new Promise((r) => waiters.set(id, r));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId: "c1" } }));
    return p;
  }
  return { mock, cdp, rpc, store, call };
}

test("evaluate: a CORS-blocked fetch returns E_NETWORK_BLOCKED, not E_INTERNAL", async () => {
  const { call } = makeWorld();
  const res = await call("evaluate", {
    tabId: 7,
    expression: "fetch('https://job-application-tracker-ai-pro24.vercel.app/api/applications').then(r=>r.json())",
  });
  assert.ok(res.error, "the call must fail, it cannot pretend success");
  const { code, why, hint, details } = res.error.data;
  assert.equal(code, "E_NETWORK_BLOCKED");
  assert.notEqual(code, "E_INTERNAL");
  assert.match(res.error.message, /^E_NETWORK_BLOCKED: /);
  assert.match(res.error.message, /Failed to fetch/);
  assert.match(why, /CORS/);
  assert.match(hint, /network_list/);
  assert.doesNotMatch(hint, /audit diagnostics/i);
  assert.equal(details.name, "TypeError");
  assert.match(details.source, /tracking-ga4/);
  assert.equal(details.tabId, 7);
  assert.match(details.pageUrl, /^https:\/\/www\.topcv\.vn\//);
  assert.equal(details.relatedConsole.length, 1);
  assert.match(details.relatedConsole[0], /blocked by CORS policy/);
});

test("evaluate: a page ReferenceError is E_PAGE_ERROR, still not E_INTERNAL", async () => {
  const { call } = makeWorld({
    tabId: 9,
    url: "https://b.test/",
    evaluateResult: {
      exceptionDetails: {
        exception: { className: "ReferenceError", description: "ReferenceError: appData is not defined\n    at <anonymous>:1:1" },
      },
    },
  });
  const res = await call("evaluate", { tabId: 9, expression: "appData.items" });
  assert.equal(res.error.data.code, "E_PAGE_ERROR");
  assert.equal(res.error.data.details.name, "ReferenceError");
  assert.match(res.error.data.hint, /wait_for|snapshot/);
});

test("evaluate: a SyntaxError from a malformed expression is E_BAD_ARGS", async () => {
  const { call } = makeWorld({
    tabId: 3,
    url: "https://c.test/",
    evaluateResult: {
      exceptionDetails: { exception: { className: "SyntaxError", description: "SyntaxError: Unexpected token '}'" } },
    },
  });
  const res = await call("evaluate", { tabId: 3, expression: "document.title}}" });
  assert.equal(res.error.data.code, "E_BAD_ARGS");
  assert.match(res.error.data.hint, /expression/);
});

test("evaluate: a blocked chrome:// tab is E_BLOCKED_PAGE with a tab-picker hint", async () => {
  const { call } = makeWorld({
    tabId: 4,
    url: "chrome://extensions/",
    evaluateResult: {
      exceptionDetails: { exception: { className: "Error", description: "Cannot access a chrome:// URL" } },
    },
  });
  const res = await call("evaluate", { tabId: 4, expression: "1+1" });
  assert.equal(res.error.data.code, "E_BLOCKED_PAGE");
  assert.match(res.error.data.hint, /http\(s\)/);
});

test("read_text: the same classifier applies to page exceptions", async () => {
  const { call } = makeWorld();
  const res = await call("read_text", { tabId: 7, mode: "tables" });
  assert.ok(res.error, "read_text must report the page exception");
  assert.equal(res.error.data.code, "E_NETWORK_BLOCKED");
  assert.match(res.error.data.details.expression, /read_text/);
});

test("page errors still classify when tabs.get is unavailable", async () => {
  // Regression: `chrome.tabs.get(...).then(...)` threw a TypeError when the
  // optional chain short-circuited, replacing the real page error with an
  // E_INTERNAL about `.then`. The page URL is a nicety, never a reason to lose
  // the diagnosis, so pageUrlFor() must always resolve.
  const original = globalThis.chrome?.tabs?.get;
  try {
    globalThis.chrome.tabs.get = undefined;
    assert.equal(await pageUrlFor(11), null, "missing chrome.tabs.get resolves null");
  } finally {
    globalThis.chrome.tabs.get = original;
  }
  globalThis.chrome.tabs.get = async () => {
    throw new Error("No tab with id: 11");
  };
  try {
    assert.equal(await pageUrlFor(11), null, "a closed tab resolves null");
  } finally {
    globalThis.chrome.tabs.get = original;
  }
  // The classified error is unchanged either way.
  const { call } = makeWorld({ tabId: 11, url: "https://x.test/" });
  const res = await call("evaluate", { tabId: 11, expression: "fetch('https://x.test/')" });
  assert.equal(res.error.data.code, "E_NETWORK_BLOCKED");
  assert.match(res.error.data.details.source, /tracking-ga4/, "the stack still identifies the page");
});
