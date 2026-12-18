import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { POLICY_DEFAULTS, setPolicy, getPolicy } from "../../lib/policy.js";
import { toWireError } from "../../lib/errors.js";
import { EffectFence } from "../../lib/effect-fence.js";
import { createFileUrlAccessGuard } from "../../lib/file-scheme-access.mjs";

const HTTP = "https://allowed.test/current";
const FILE = "file:///D:/private/history.html";
const routes = [
  ["navigate", { url: "back" }],
  ["navigate", { url: "forward" }],
  ["navigate_back", {}],
  ["navigate_forward", {}],
  ["cdp_raw", { method: "Page.navigateToHistoryEntry", params: { entryId: 7 } }],
];

function world({ url = HTTP, destination = FILE, historyAfterPreflight, policyLookup, useFence = false, productionFileAccess = false } = {}) {
  const mock = createChromeMock({ tabs: [
    { id: 1, url, title: "Target", active: true, windowId: 10 },
    { id: 2, url: FILE, title: "Local", active: false, windowId: 10 },
  ] });
  chrome.extension = { isAllowedFileSchemeAccess: async () => true };
  const calls = [];
  let historyReads = 0;
  const cdp = {
    sessions: new Map(),
    pageEpoch: () => 0,
    ensureAttached: async () => {},
    getConsole: () => [],
    listFrames: () => [],
    assertNoDialog() {},
    async send(tabId, method, params = {}) {
      calls.push({ tabId, method, params });
      if (method === "Page.getNavigationHistory") {
        historyReads++;
        const target = historyAfterPreflight && historyReads > 1 ? historyAfterPreflight : destination;
        return { currentIndex: 1, entries: [
          { id: 7, url: target }, { id: 8, url: HTTP }, { id: 9, url: target },
        ] };
      }
      if (method === "Page.navigateToHistoryEntry") {
        const target = destination;
        const tab = mock.state.tabs.find(entry => entry.id === tabId);
        tab.url = target;
        return {};
      }
      if (method === "Accessibility.getFullAXTree") return axTree([{ role: "RootWebArea" }, { role: "button", name: "Allowed", parent: 0 }]);
      if (method === "Runtime.evaluate") {
        const expression = String(params.expression ?? "");
        if (expression.includes("document.readyState")) return { result: { value: { readyState: "complete", url: mock.state.tabs.find(entry => entry.id === tabId)?.url, title: "Target" } } };
        if (expression.includes("innerWidth")) return { result: { value: "1200,800" } };
        return { result: { value: "allowed text" } };
      }
      return {};
    },
  };
  const rpc = new RpcServer();
  const effectFence = useFence ? new EffectFence() : null;
  registerTools(rpc, cdp, { effectFence, getConfig: () => ({ allowRawCdp: true }) });
  if (productionFileAccess) Object.defineProperty(TOOLS, Symbol.for("oc.fileUrlAccess"), {
    value: createFileUrlAccessGuard(chrome.extension), configurable: true
  });
  registerDispatcher(rpc, { effectFence, getPolicy: policyLookup ?? getPolicy });
  rpc.onError = toWireError;
  let response;
  rpc.send = message => { response = message; };
  let sequence = 0;
  const call = async (name, args = {}) => {
    response = undefined;
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tool.call", params: {
      name, arguments: args, clientId: "file-policy-client",
    } }));
    return response;
  };
  const policy = async (patch = {}) => setPolicy({ ...POLICY_DEFAULTS, ...patch });
  return { mock, calls, cdp, call, policy, effectFence };
}

test("invalid tabs_open validation leaves no unrecoverable global fence", async () => {
  const w = world({ useFence: true });
  await w.policy();
  const result = await w.call("tabs_open", { url: "" });
  assert.equal(result.error?.data?.code, "E_BAD_ARGS");
  assert.equal(result.error.data.details.effectState, "not_sent");
  await w.effectFence.assertAllowed(1);
  assert.equal(w.effectFence.records.size, 0);
});

for (const [name, args] of routes) {
  const route = `${name} ${args.url ?? args.method ?? ""}`.trim();
  test(`registered ${route}: an HTTP source does not authorize file history`, async () => {
    for (const allowedOrigins of [[], ["https://allowed.test"], ["*"]]) {
      const w = world();
      await w.policy({ allowedOrigins });
      const response = await w.call(name, { tabId: 1, waitUntil: "none", ...args });
      assert.equal(response.error?.data?.code, "E_POLICY_DENIED");
      assert.equal(response.error?.data?.details?.origin, "file://");
      assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
    }
  });

  test(`registered ${route}: allowed HTTP history reaches the exact entry`, async () => {
    const w = world({ destination: "https://allowed.test/history" });
    await w.policy({ allowedOrigins: ["https://allowed.test"] });
    const response = await w.call(name, { tabId: 1, waitUntil: "none", ...args });
    assert.equal(response.error, undefined);
    const writes = w.calls.filter(call => call.method === "Page.navigateToHistoryEntry");
    assert.equal(writes.length, 1);
    const forward = name === "navigate_forward" || args.url === "forward";
    assert.equal(writes[0].params.entryId, forward ? 9 : 7);
    assert.equal(writes[0].tabId, 1);
  });

  test(`registered ${route}: unresolved history fails closed with the default policy`, async () => {
    const w = world({ destination: null });
    await w.policy();
    const response = await w.call(name, { tabId: 1, waitUntil: "none", ...args });
    assert.equal(response.error?.data?.code, "E_POLICY_DENIED");
    assert.equal(response.error?.data?.details?.reason, "history_target_unknown");
    assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
  });
}

for (const [name, args] of routes.filter(([name]) => name !== "cdp_raw")) {
  test(`registered ${name} ${args.url ?? ""}: changed history is checked at the actual handler`, async () => {
    const w = world({ destination: "https://allowed.test/history", historyAfterPreflight: FILE });
    await w.policy({ allowedOrigins: ["https://allowed.test"] });
    const response = await w.call(name, { tabId: 1, waitUntil: "none", ...args });
    assert.equal(response.error?.data?.code, "E_POLICY_DENIED");
    assert.equal(response.error?.data?.details?.origin, "file://");
    assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
  });
}

test("registered history preserves confirm and the non-enumerable dispatcher runner", async () => {
  const w = world({ destination: "https://allowed.test/history" });
  await w.policy({ allowedOrigins: ["https://allowed.test"], requireConfirm: ["navigate"] });
  const original = TOOLS.get("navigate");
  let runnerCalls = 0;
  TOOLS.set("navigate", async args => {
    const runner = args[Symbol.for("oc.policyRunner")];
    assert.equal(Object.keys(args).includes("oc.policyRunner"), false);
    Object.defineProperty(args, Symbol.for("oc.policyRunner"), { configurable: true, value: (name, resolved, executor) => {
      runnerCalls++;
      assert.equal(resolved.confirm, true);
      assert.equal(resolved.url, "https://allowed.test/history");
      return runner(name, resolved, executor);
    } });
    return original(args);
  });
  const denied = await w.call("navigate", { tabId: 1, url: "back", waitUntil: "none" });
  assert.equal(denied.error?.data?.code, "E_CONFIRM_REQUIRED");
  const allowed = await w.call("navigate", { tabId: 1, url: "back", waitUntil: "none", confirm: true });
  assert.equal(allowed.error, undefined);
  assert.equal(runnerCalls, 1);
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 1);
});

test("registered file history requires Chrome file access as well as policy", async () => {
  const w = world();
  await w.policy({ allowedOrigins: ["file://"] });
  chrome.extension.isAllowedFileSchemeAccess = async () => false;
  const denied = await w.call("navigate_back", { tabId: 1, waitUntil: "none" });
  assert.equal(denied.error?.data?.details?.reason, "file_access_disabled");
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
  chrome.extension.isAllowedFileSchemeAccess = async () => true;
  const allowed = await w.call("navigate_back", { tabId: 1, waitUntil: "none" });
  assert.equal(allowed.error, undefined);
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 1);
});

test("registered reads of an already-open file check policy before Chrome file access", async () => {
  const w = world({ url: FILE });
  let permissionChecks = 0;
  chrome.extension.isAllowedFileSchemeAccess = async () => {
    permissionChecks++;
    return false;
  };

  await w.policy({ allowedOrigins: ["https://allowed.test"] });
  const policyDenied = await w.call("snapshot", { tabId: 1 });
  assert.equal(policyDenied.error?.data?.code, "E_POLICY_DENIED");
  assert.equal(permissionChecks, 0, "origin policy must run before the Chrome setting check");
  assert.equal(w.calls.length, 0);

  await w.policy({ allowedOrigins: ["file://"] });

  const denied = await w.call("snapshot", { tabId: 1 });
  assert.equal(denied.error?.data?.details?.reason, "file_access_disabled");
  assert.equal(permissionChecks, 1);
  assert.equal(w.calls.length, 0, "the dispatcher must reject before any page/CDP read");
});

for (const [name, args] of [["snapshot", { frames: false }], ["read_text", {}], ["evaluate", { expression: "1" }], ["navigate_reload", { waitUntil: "none" }]]) {
  test(`registered implicit ${name}: active files and client-selected files both require file policy`, async () => {
    for (const remembered of [false, true]) {
      const w = world({ url: remembered ? HTTP : FILE });
      if (remembered) {
        await w.policy({ allowedOrigins: ["file://"] });
        const opened = await w.call("tabs_open", { url: FILE, tabId: 2, reuse: true, active: false, waitUntil: "none" });
        assert.equal(opened.result?.data?.tabId, 2);
      }
      await w.policy({ allowedOrigins: ["https://allowed.test"] });
      const count = w.calls.length;
      const denied = await w.call(name, args);
      assert.equal(denied.error?.data?.code, "E_POLICY_DENIED");
      assert.equal(denied.error?.data?.details?.origin, "file://");
      assert.equal(w.calls.length, count, "policy must stop page reads and reload before CDP");
    }
  });

  test(`registered implicit ${name}: an explicitly permitted local file remains usable`, async () => {
    const w = world({ url: FILE });
    await w.policy({ allowedOrigins: ["file://"] });
    const response = await w.call(name, args);
    assert.equal(response.error, undefined);
    assert.equal(response.result?.data?.tabId, 1);
    assert.ok(w.calls.length > 0);
  });
}

test("implicit policy pins the resolved tab when the active tab changes during policy lookup", async () => {
  let w;
  w = world({ policyLookup: async () => {
    w.mock.state.tabs[0].active = false;
    w.mock.state.tabs[1].active = true;
    return { ...POLICY_DEFAULTS, allowedOrigins: ["https://allowed.test"] };
  } });
  const input = { expression: "1" };
  const response = await w.call("evaluate", input);
  assert.equal(response.error, undefined);
  assert.equal(response.result?.data?.tabId, 1);
  assert.ok(w.calls.some(call => call.method === "Runtime.evaluate" && call.tabId === 1));
  assert.ok(w.calls.every(call => call.tabId === 1));
  assert.deepEqual(input, { expression: "1" }, "caller input is unchanged");
  assert.ok(w.calls.every(call => Object.getOwnPropertySymbols(call.params).length === 0));
});

test("registered explicit file reload enforces policy and Chrome permission before Page.reload", async () => {
  const w = world({ url: FILE });
  await w.policy();
  const denied = await w.call("navigate_reload", { tabId: 1, waitUntil: "none" });
  assert.equal(denied.error?.data?.code, "E_POLICY_DENIED");
  assert.equal(w.calls.filter(call => call.method === "Page.reload").length, 0);
  await w.policy({ allowedOrigins: ["file://"] });
  chrome.extension.isAllowedFileSchemeAccess = async () => false;
  const noPermission = await w.call("navigate_reload", { tabId: 1, waitUntil: "none" });
  assert.equal(noPermission.error?.data?.details?.reason, "file_access_disabled");
  assert.equal(w.calls.filter(call => call.method === "Page.reload").length, 0);
  chrome.extension.isAllowedFileSchemeAccess = async () => true;
  const allowed = await w.call("navigate_reload", { tabId: 1, waitUntil: "none" });
  assert.equal(allowed.error, undefined);
  assert.equal(w.calls.filter(call => call.method === "Page.reload").length, 1);
});

test("production file permission guard blocks false and unknown before reads or raw history", async () => {
  for (const permission of [false, null, "unknown"]) {
    for (const [name, args] of [["read_text", {}], ["evaluate", { expression: "1" }], ["cdp_raw", { method: "Page.navigateToHistoryEntry", params: { entryId: 7 } }]]) {
      const w = world({ url: FILE, productionFileAccess: true });
      await w.policy({ allowedOrigins: ["file://"] });
      chrome.extension.isAllowedFileSchemeAccess = async () => permission;
      const response = await w.call(name, { tabId: 1, ...args });
      assert.equal(response.error?.data?.code, "E_UNSUPPORTED", `${name}:${permission}`);
      assert.equal(response.error.data.details.reason, permission === false ? "file_access_disabled" : "file_access_state_unknown");
      assert.equal(response.error.data.details.effectState, "not_sent");
      assert.equal(w.calls.filter(call => call.method !== "Page.getNavigationHistory").length, 0, "no page read/mutation dispatched");
    }
  }
  const w = world({ url: FILE, productionFileAccess: true });
  await w.policy({ allowedOrigins: ["file://"] });
  const permitted = await w.call("evaluate", { tabId: 1, expression: "1" });
  assert.equal(permitted.error, undefined, "explicit true remains supported");
  assert.ok(w.calls.some(call => call.method === "Runtime.evaluate"));
});

test("registered history with no previous entry preserves its no-op result", async () => {
  const w = world();
  await w.policy({ allowedOrigins: ["https://elsewhere.test"] });
  w.cdp.send = async (_tabId, method) => method === "Page.getNavigationHistory" ? { currentIndex: 0, entries: [{ id: 1, url: HTTP }] } : {};
  const response = await w.call("navigate", { tabId: 1, url: "back", waitUntil: "none" });
  assert.equal(response.error, undefined);
  assert.equal(response.result?.data?.moved, false);
  assert.equal(response.result?.text, "No history");
});
