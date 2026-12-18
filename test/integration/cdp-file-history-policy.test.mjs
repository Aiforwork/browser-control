import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { POLICY_DEFAULTS, getPolicy, setPolicy } from "../../lib/policy.js";
import { toWireError } from "../../lib/errors.js";

const FILE = "file:///D:/private/history.html";
const HTTP = "https://allowed.test/current";

function world({ permission = true, destination = FILE } = {}) {
  createChromeMock({ tabs: [
    { id: 1, url: HTTP, title: "Source", active: true, windowId: 1 },
  ] });
  const permissionCalls = [];
  chrome.extension = {};
  if (permission !== "unknown") {
    chrome.extension.isAllowedFileSchemeAccess = async () => {
      permissionCalls.push(true);
      if (permission === "error") throw new Error("permission API unavailable");
      return permission;
    };
  }
  const calls = [];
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
        return { currentIndex: 0, entries: [{ id: 7, url: destination }] };
      }
      if (method === "Page.navigateToHistoryEntry") return { navigated: true };
      return {};
    },
  };
  const rpc = new RpcServer();
  registerTools(rpc, cdp, { getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, { getPolicy });
  rpc.onError = toWireError;
  let response;
  rpc.send = message => { response = message; };
  let sequence = 0;
  const call = async (args = {}) => {
    response = undefined;
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tool.call", params: {
      name: "cdp_raw",
      arguments: { tabId: 1, method: "Page.navigateToHistoryEntry", params: { entryId: 7 }, confirm: true, ...args },
      clientId: "cdp-file-history-test",
    } }));
    return response;
  };
  const policy = async patch => setPolicy({ ...POLICY_DEFAULTS, ...patch });
  return { calls, permissionCalls, call, policy };
}

test("raw CDP history to a file URL fails closed when Chrome file access is disabled", async () => {
  const w = world({ permission: false });
  await w.policy({ allowedOrigins: ["file://"] });
  const response = await w.call();
  assert.equal(response.error?.data?.code, "E_UNSUPPORTED");
  assert.equal(response.error?.data?.details?.reason, "file_access_disabled");
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
  assert.equal(w.permissionCalls.length, 1);
});

for (const permission of ["unknown", "error"]) {
  test(`raw CDP history to a file URL fails closed when Chrome permission state is ${permission}`, async () => {
    const w = world({ permission });
    await w.policy({ allowedOrigins: ["file://"] });
    const response = await w.call();
    assert.equal(response.error?.data?.code, "E_UNSUPPORTED");
    assert.equal(response.error?.data?.details?.reason, "file_access_state_unknown");
    assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
  });
}

test("raw CDP history to a file URL proceeds only with policy authorization and Chrome permission", async () => {
  const w = world({ permission: true });
  await w.policy({ allowedOrigins: ["file://"] });
  const response = await w.call();
  assert.equal(response.error, undefined);
  assert.equal(w.permissionCalls.length, 1);
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 1);
});

test("raw CDP history policy denial happens before checking Chrome file permission", async () => {
  const w = world({ permission: true });
  await w.policy({ allowedOrigins: ["https://allowed.test"] });
  const response = await w.call();
  assert.equal(response.error?.data?.code, "E_POLICY_DENIED");
  assert.equal(response.error?.data?.details?.origin, "file://");
  assert.equal(w.permissionCalls.length, 0);
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 0);
});

test("raw CDP history to an HTTP destination does not require file URL permission", async () => {
  const w = world({ permission: "unknown", destination: "https://allowed.test/history" });
  await w.policy({ allowedOrigins: ["https://allowed.test"] });
  const response = await w.call();
  assert.equal(response.error, undefined);
  assert.equal(w.permissionCalls.length, 0);
  assert.equal(w.calls.filter(call => call.method === "Page.navigateToHistoryEntry").length, 1);
});
