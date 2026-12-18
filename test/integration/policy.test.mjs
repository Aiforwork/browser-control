// test/integration/policy.test.mjs
//
// Chay qua dung duong RpcServer -> registerDispatcher -> policy -> tools,
// voi chrome.storage.local that (mock). Day la bang chung policy duoc enforce
// server-side, khong chi o popup.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { toWireError } from "../../lib/errors.js";
import { POLICY_KEY, getPolicy, setPolicy } from "../../lib/policy.js";

function makeWorld({ getTabUrl, getHistoryTargetUrl, navigateHandler } = {}) {
  const mock = createChromeMock();
  const calls = [];
  const tools = new Map();
  Object.defineProperty(tools, Symbol.for("oc.fileUrlAccess"), { value: async () => true });
  const add = (name, fn = () => ({ text: "ok", data: { tabId: 1 } })) => {
    tools.set(name, async (args) => {
      calls.push({ name, args: { ...args } });
      return fn(args);
    });
  };
  for (const name of ["navigate", "tabs_open", "upload_file", "downloads", "cdp_raw", "snapshot", "read_text", "evaluate", "click", "screenshot"]) {
    add(name, name === "navigate" ? navigateHandler : undefined);
  }

  const rpc = new RpcServer();
  registerDispatcher(rpc, { tools, getIdentity: () => ({ instanceId: "policy-test" }), getTabUrl, getHistoryTargetUrl });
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

  async function call(name, args = {}, clientId = "policy-client") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return response;
  }

  async function resetPolicy(patch = {}) {
    await setPolicy({ allowedOrigins: [], denied: [], requireConfirm: [], ...patch });
  }

  return { mock, calls, tools, call, resetPolicy };
}

const codeOf = (response) => response?.error?.data?.code;

test("allowedOrigins: matching origin passes, other origin gets E_POLICY_DENIED", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: ["https://allowed.test"] });

  const ok = await call("navigate", { tabId: 1, url: "https://allowed.test/dashboard" });
  assert.equal(ok.error, undefined);
  assert.equal(calls.filter((c) => c.name === "navigate").length, 1);

  const denied = await call("navigate", { tabId: 1, url: "https://evil.test/" });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.match(denied.error.message, /E_POLICY_DENIED/);
  assert.equal(denied.error.data.details.reason, "origin_not_allowed");
  assert.equal(denied.error.data.details.origin, "https://evil.test");
  assert.equal(calls.filter((c) => c.name === "navigate").length, 1, "handler must not run for denied origin");
});

test("denied action is rejected before the handler runs", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ denied: ["upload_file"] });

  const denied = await call("upload_file", { tabId: 1, ref: "e1", files: ["C:/secret.pdf"] });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.action, "upload_file");
  assert.equal(calls.length, 0);

  await resetPolicy({ denied: [] });
  const pending = await call("upload_file", { tabId: 1, ref: "e1", files: ["C:/ok.pdf"] });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.equal(calls.length, 0);

  const ok = await call("upload_file", { tabId: 1, ref: "e1", files: ["C:/ok.pdf"], confirm: true });
  assert.equal(ok.error, undefined);
  assert.equal(calls.length, 1);
});

test("requireConfirm returns E_CONFIRM_REQUIRED and confirm:true passes", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ requireConfirm: ["downloads"] });

  const pending = await call("downloads", { tabId: 1, action: "start", url: "https://files.test/a.zip" });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.match(pending.error.message, /E_CONFIRM_REQUIRED/);
  assert.equal(pending.error.data.details.action, "downloads");
  assert.equal(pending.error.data.details.confirmArg, "confirm:true");
  assert.equal(calls.length, 0);

  const confirmed = await call("downloads", {
    tabId: 1,
    action: "start",
    url: "https://files.test/a.zip",
    confirm: true,
  });
  assert.equal(confirmed.error, undefined);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.confirm, true);
});

test("cdp_raw cannot bypass a denied navigate or a confirm-gated cdp_raw", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ denied: ["navigate"] });

  const deniedNavigate = await call("cdp_raw", {
    tabId: 1,
    method: "Page.navigate",
    params: { url: "https://allowed.test/" },
  });
  assert.equal(codeOf(deniedNavigate), "E_POLICY_DENIED");
  assert.equal(deniedNavigate.error.data.details.action, "navigate");
  assert.equal(calls.length, 0);

  // Deny cdp_raw itself covers arbitrary methods, including ones not mapped.
  await resetPolicy({ denied: ["cdp_raw"] });
  const deniedRaw = await call("cdp_raw", { tabId: 1, method: "Runtime.evaluate", params: {} });
  assert.equal(codeOf(deniedRaw), "E_POLICY_DENIED");
  assert.equal(calls.length, 0);

  // Require-confirm on cdp_raw also gates Page.navigate and needs confirm:true.
  await resetPolicy({ requireConfirm: ["cdp_raw"] });
  const pending = await call("cdp_raw", {
    tabId: 1,
    method: "Page.navigate",
    params: { url: "https://allowed.test/" },
  });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.equal(calls.length, 0);

  const confirmed = await call("cdp_raw", {
    tabId: 1,
    method: "Page.navigate",
    params: { url: "https://allowed.test/" },
    confirm: true,
  });
  assert.equal(confirmed.error, undefined);
  assert.equal(calls.length, 1);
});

test("cdp_raw Page.navigate is also checked against allowedOrigins", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: ["https://allowed.test"] });

  const denied = await call("cdp_raw", {
    tabId: 1,
    method: "Page.navigate",
    params: { url: "https://evil.test/" },
  });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.reason, "origin_not_allowed");
  assert.equal(calls.length, 0);
});

test("malformed navigate target with allowlist is E_POLICY_DENIED, not E_BAD_ARGS", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: ["https://allowed.test"] });

  const denied = await call("navigate", { tabId: 1, url: "http://[::1" });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.reason, "origin_not_allowed");
  assert.equal(denied.error.data.details.origin, null);
  assert.equal(calls.length, 0, "handler must not run for an unknown target origin");
});

test("B-7: denied screenshot:unredacted rejects redactSensitive:false before the handler", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ denied: ["screenshot:unredacted"] });

  const denied = await call("screenshot", { tabId: 1, redactSensitive: false });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.action, "screenshot:unredacted");
  assert.equal(calls.length, 0, "handler must not run");

  const safe = await call("screenshot", { tabId: 1 });
  assert.equal(safe.error, undefined);
  assert.equal(calls.length, 1);

  // requireConfirm cung chan duoc; confirm:true la quyet dinh cua caller.
  await resetPolicy({ requireConfirm: ["screenshot:unredacted"] });
  const pending = await call("screenshot", { tabId: 1, redactSensitive: false });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  const confirmed = await call("screenshot", { tabId: 1, redactSensitive: false, confirm: true });
  assert.equal(confirmed.error, undefined);
});

test("allowlist does not block tools without a target origin", async () => {
  const { call, calls, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: ["https://allowed.test"] });

  const snap = await call("snapshot", { tabId: 1 });
  assert.equal(snap.error, undefined);
  const list = await call("downloads", { tabId: 1, action: "list" });
  assert.equal(list.error, undefined);
  assert.equal(calls.length, 2);
});

test("dispatcher checks an already-open file for reads and history destinations", async () => {
  const { call, calls, resetPolicy } = makeWorld({
    getTabUrl: async () => "file:///D:/private/current.html",
    getHistoryTargetUrl: async () => "file:///D:/private/history.html",
  });
  await resetPolicy({ allowedOrigins: ["https://allowed.test"] });

  for (const [name, args] of [
    ["snapshot", { tabId: 1 }],
    ["read_text", { tabId: 1 }],
    ["evaluate", { tabId: 1, expression: "1" }],
    ["cdp_raw", { tabId: 1, method: "Runtime.evaluate", params: { expression: "1" } }],
    ["cdp_raw", { tabId: 1, method: "Page.captureScreenshot", params: {} }],
    ["cdp_raw", { tabId: 1, method: "Page.navigateToHistoryEntry", params: { entryId: 9 } }],
  ]) {
    const denied = await call(name, args);
    assert.equal(codeOf(denied), "E_POLICY_DENIED", `${name} must enforce the current or history file origin`);
    assert.equal(denied.error.data.details.origin, "file://");
  }
  assert.equal(calls.length, 0, "no handler may run for a file origin outside the allowlist");

  await resetPolicy({ allowedOrigins: ["file://"] });
  const allowed = await call("snapshot", { tabId: 1 });
  assert.equal(allowed.error, undefined);
  assert.equal(calls.length, 1);
});

test("navigate back defers origin validation until the history destination is resolved", async () => {
  let historyDestinationDispatched = false;
  const { call, resetPolicy } = makeWorld({
    getTabUrl: async () => "https://current.test/",
    getHistoryTargetUrl: async () => "file:///D:/private/history.html",
    navigateHandler: async (args) => args[Symbol.for("oc.policyRunner")]("navigate", {
      tabId: args.tabId,
      url: "file:///D:/private/history.html",
    }, async () => {
      historyDestinationDispatched = true;
      return { text: "moved", data: { tabId: args.tabId } };
    }),
  });
  await resetPolicy({ allowedOrigins: ["https://current.test"] });

  const denied = await call("navigate", { tabId: 1, url: "back" });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.origin, "file://");
  assert.equal(historyDestinationDispatched, false, "resolved history target must be checked before dispatch");

  await resetPolicy({ allowedOrigins: ["file://"] });
  const allowed = await call("navigate", { tabId: 1, url: "back" });
  assert.equal(allowed.error, undefined);
  assert.equal(historyDestinationDispatched, true);
});

test("policy survives chrome.storage.local and the dispatcher reads it back", async () => {
  const { mock, call, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: ["https://a.test"], denied: ["navigate"], requireConfirm: ["downloads"] });

  const stored = mock.state.storage[POLICY_KEY];
  assert.deepEqual(stored, {
    allowedOrigins: ["https://a.test"],
    denied: ["navigate"],
    requireConfirm: ["downloads"],
  });
  assert.deepEqual(await getPolicy(), stored);
  assert.ok(mock.callsOf("storage.set").length >= 1);

  // Dispatcher doc storage moi lan call -> khong can reload extension.
  const blocked = await call("navigate", { tabId: 1, url: "https://a.test/" });
  assert.equal(codeOf(blocked), "E_POLICY_DENIED");

  // Sua policy qua storage cung duoc ap dung ngay.
  await chrome.storage.local.set({ [POLICY_KEY]: { allowedOrigins: [], denied: [], requireConfirm: [] } });
  const allowed = await call("navigate", { tabId: 1, url: "https://a.test/" });
  assert.equal(allowed.error, undefined);
});

test("B-5: stored allowlist that collapses to zero valid origins fails closed", async () => {
  const { mock, call, resetPolicy } = makeWorld();
  await chrome.storage.local.set({
    [POLICY_KEY]: {
      allowedOrigins: ["https://app.allowed.test https://other.test"],
      denied: [],
      requireConfirm: [],
    },
  });

  const policy = await getPolicy();
  assert.deepEqual(policy.allowedOrigins, []);
  assert.equal(policy.broken, true);

  const denied = await call("navigate", { tabId: 1, url: "https://evil.test/x" });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.reason, "allowlist_broken");

  // Sua policy phai gui allowedOrigins moi; patch thieu field khong duoc bien
  // thanh allow-all am tham.
  await assert.rejects(
    () => setPolicy({ denied: ["navigate"] }),
    (e) => e.code === "E_BAD_ARGS" && /fail closed/.test(e.message),
  );
  assert.equal((await getPolicy()).broken, true);

  const fixed = await setPolicy({ allowedOrigins: ["https://ok.test"], denied: [], requireConfirm: [] });
  assert.equal(fixed.broken, undefined);
  assert.equal((await call("navigate", { tabId: 1, url: "https://ok.test/x" })).error, undefined);
  assert.equal(codeOf(await call("navigate", { tabId: 1, url: "https://evil.test/x" })), "E_POLICY_DENIED");

  // Mot entry hong con entry hop le thi chi bo entry hong, khong fail closed.
  await chrome.storage.local.set({
    [POLICY_KEY]: { allowedOrigins: ["https://ok.test", "https://bad host"], denied: [], requireConfirm: [] },
  });
  const partial = await getPolicy();
  assert.deepEqual(partial.allowedOrigins, ["https://ok.test"]);
  assert.equal(partial.broken, undefined);
  await resetPolicy();
  assert.ok(mock.state.storage[POLICY_KEY]);
});

test("corrupted stored policy degrades safely instead of blocking every tool", async () => {
  const { mock, call } = makeWorld();
  await chrome.storage.local.set({
    [POLICY_KEY]: {
      allowedOrigins: ["://bad host"],
      denied: ["navigate", "bad;glob"],
      requireConfirm: [null, "cdp_raw"],
    },
  });

  const policy = await getPolicy();
  assert.deepEqual(policy.allowedOrigins, []);
  assert.deepEqual(policy.denied, ["navigate"]);
  assert.deepEqual(policy.requireConfirm, ["cdp_raw"]);

  const snapshot = await call("snapshot", { tabId: 1 });
  assert.equal(snapshot.error, undefined);
  assert.ok(mock.state.storage[POLICY_KEY]);
});
