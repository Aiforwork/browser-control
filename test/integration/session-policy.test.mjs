// test/integration/session-policy.test.mjs — T49 + T46 policy interaction
//
// Chay qua dung duong RpcServer -> registerDispatcher -> policy -> session
// tools, de chung minh allowedOrigins/denied/requireConfirm ap dung TRUOC khi
// bat ky cookie nao duoc doc/ghi.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { toWireError } from "../../lib/errors.js";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { setPolicy } from "../../lib/policy.js";
import { trace } from "../../lib/trace.js";

const TAB_ORIGIN = "https://app.allowed.test";
const TAB_URL = `${TAB_ORIGIN}/dashboard`;

function makeWorld({ url = TAB_URL } = {}) {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "App", url, active: true, windowId: 10 }],
  });
  const cdp = new FakeCdp((tabId, method) => {
    if (method === "Network.getAllCookies") {
      return {
        cookies: [
          { name: "sid", value: "SECRET", domain: ".allowed.test", path: "/", httpOnly: true, secure: true, sameSite: "Lax" },
        ],
      };
    }
    if (method === "Network.setCookie") return { success: true };
    if (method === "Runtime.evaluate") {
      return { result: { value: { origin: TAB_ORIGIN, items: { auth: "LS" }, keys: 1, bytes: 6, truncatedKeys: false, truncatedBytes: false, ok: true, written: 1 } } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });

  const rpc = new RpcServer();
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: "session-policy" }) });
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

  async function call(name, args = {}, clientId = "session-client") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return response;
  }

  const resetPolicy = (patch = {}) => setPolicy({ allowedOrigins: [], denied: [], requireConfirm: [], ...patch });

  return { mock, cdp, call, resetPolicy };
}

const codeOf = (response) => response?.error?.data?.code;
const IMPORT_DATA = {
  version: 1,
  origins: [TAB_ORIGIN],
  cookies: [{ name: "sid", value: "IMPORTED", domain: ".allowed.test", path: "/" }],
  localStorage: { [TAB_ORIGIN]: { auth: "IMPORTED-LS" } },
};

test("session_export is confirm-gated by default (sensitive read)", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy();

  const pending = await call("session_export", { tabId: 1, origins: [TAB_ORIGIN] });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.equal(pending.error.data.details.action, "session_export");
  assert.equal(cdp.calls.length, 0, "no cookie read before confirm");

  const done = await call("session_export", { tabId: 1, origins: [TAB_ORIGIN], confirm: true });
  assert.equal(done.error, undefined);
  assert.equal(cdp.callsOf("Network.getAllCookies").length, 1);
});

test("allowedOrigins rejects session_export for an origin outside the list", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: [TAB_ORIGIN] });

  const denied = await call("session_export", { tabId: 1, origins: ["https://evil.test"] });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.reason, "origin_not_allowed");
  assert.equal(denied.error.data.details.origin, "https://evil.test");
  assert.equal(cdp.calls.length, 0, "no cookie read before policy passes");

  const ok = await call("session_export", { tabId: 1, origins: [TAB_ORIGIN], confirm: true });
  assert.equal(ok.error, undefined);
  assert.equal(cdp.callsOf("Network.getAllCookies").length, 1);
});

test("unparseable session origin is denied when the allowlist is active", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: [TAB_ORIGIN] });
  const denied = await call("session_export", { tabId: 1, origins: ["http://[::1"] });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.origin, null);
  assert.equal(cdp.calls.length, 0);
});

test("allowedOrigins also gates origins inside session_import data", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: [TAB_ORIGIN] });
  const denied = await call("session_import", {
    tabId: 1,
    confirm: true,
    data: { ...IMPORT_DATA, origins: ["https://evil.test"] },
  });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.reason, "origin_not_allowed");
  assert.equal(cdp.calls.length, 0, "no cookie write before policy passes");
});

test("denied session_import is rejected even with confirm:true", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy({ denied: ["session_import"] });
  const denied = await call("session_import", { tabId: 1, confirm: true, data: IMPORT_DATA });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.action, "session_import");
  assert.equal(cdp.calls.length, 0);
});

test("requireConfirm on session_import needs confirm:true and then writes", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy({ requireConfirm: ["session_import"] });

  const pending = await call("session_import", { tabId: 1, data: IMPORT_DATA });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.equal(pending.error.data.details.reason, "confirm_required");
  assert.equal(pending.error.data.details.action, "session_import");
  assert.equal(cdp.calls.length, 0);

  const done = await call("session_import", { tabId: 1, confirm: true, data: IMPORT_DATA });
  assert.equal(done.error, undefined);
  assert.equal(cdp.callsOf("Network.setCookie").length, 1);
});

test("dispatcher trace stores counts, never cookie/localStorage values", async () => {
  const { call, resetPolicy } = makeWorld();
  await resetPolicy();
  const exp = await call("session_export", { tabId: 1, origins: [TAB_ORIGIN], includeLocalStorage: true, confirm: true });
  assert.equal(exp.error, undefined);
  const imp = await call("session_import", { tabId: 1, confirm: true, data: IMPORT_DATA });
  assert.equal(imp.error, undefined);

  const dump = JSON.stringify(trace.dump({ clientId: "session-client", all: true }));
  for (const secret of ["SECRET", "IMPORTED-LS", "IMPORTED"]) {
    assert.equal(dump.includes(secret), false, secret);
  }
  assert.match(dump, /"cookieCount":1/);
});

test("B-1: session_export without origins uses the tab origin and is denied outside the allowlist", async () => {
  const evil = makeWorld({ url: "https://evil.test/inbox" });
  await evil.resetPolicy({ allowedOrigins: [TAB_ORIGIN] });
  const denied = await evil.call("session_export", { tabId: 1, includeLocalStorage: true });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.reason, "origin_not_allowed");
  assert.equal(denied.error.data.details.origin, "https://evil.test");
  assert.equal(evil.cdp.calls.length, 0, "no Network.getAllCookies/Runtime.evaluate before policy passes");

  const ok = makeWorld();
  await ok.resetPolicy({ allowedOrigins: [TAB_ORIGIN] });
  const allowed = await ok.call("session_export", { tabId: 1, confirm: true });
  assert.equal(allowed.error, undefined);
  assert.equal(allowed.result.data.origins[0], TAB_ORIGIN);
  assert.equal(ok.cdp.callsOf("Network.getAllCookies").length, 1);
});

test("B-3: cookies set/delete cannot escape allowedOrigins", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy({ allowedOrigins: [TAB_ORIGIN] });

  const setDenied = await call("cookies", {
    tabId: 1,
    action: "set",
    domain: "evil.test",
    name: "sid",
    value: "x",
    confirm: true,
  });
  assert.equal(codeOf(setDenied), "E_POLICY_DENIED");
  assert.equal(setDenied.error.data.details.reason, "origin_not_allowed");
  assert.equal(setDenied.error.data.details.origin, "https://evil.test");
  assert.equal(cdp.callsOf("Network.setCookie").length, 0, "no cookie write outside the allowlist");

  const delDenied = await call("cookies", {
    tabId: 1,
    action: "delete",
    domain: "evil.test",
    name: "sid",
    confirm: true,
  });
  assert.equal(codeOf(delDenied), "E_POLICY_DENIED");
  assert.equal(cdp.callsOf("Network.deleteCookies").length, 0);

  const getDenied = await call("cookies", { tabId: 1, action: "get", url: "https://evil.test/" });
  assert.equal(codeOf(getDenied), "E_POLICY_DENIED");
  assert.equal(cdp.callsOf("Network.getCookies").length, 0);
});

test("B-3: cookies get is denied for a tab outside an active allowlist", async () => {
  const evil = makeWorld({ url: "https://evil.test/inbox" });
  await evil.resetPolicy({ allowedOrigins: [TAB_ORIGIN] });
  const denied = await evil.call("cookies", { tabId: 1, action: "get" });
  assert.equal(codeOf(denied), "E_POLICY_DENIED");
  assert.equal(denied.error.data.details.origin, "https://evil.test");
  assert.equal(evil.cdp.calls.length, 0);
});

test("B-3: a cookie write still requires confirm:true with no policy configured", async () => {
  const { cdp, call, resetPolicy } = makeWorld();
  await resetPolicy();

  const pending = await call("cookies", { tabId: 1, action: "set", domain: "app.allowed.test", name: "sid", value: "x" });
  assert.equal(codeOf(pending), "E_CONFIRM_REQUIRED");
  assert.equal(pending.error.data.details.action, "cookies:set");
  assert.equal(cdp.callsOf("Network.setCookie").length, 0);

  const done = await call("cookies", {
    tabId: 1,
    action: "set",
    domain: "app.allowed.test",
    name: "sid",
    value: "x",
    confirm: true,
  });
  assert.equal(done.error, undefined);
  assert.equal(cdp.callsOf("Network.setCookie").length, 1);

  const delPending = await call("cookies", { tabId: 1, action: "delete", domain: "app.allowed.test", name: "sid" });
  assert.equal(codeOf(delPending), "E_CONFIRM_REQUIRED");
  assert.equal(delPending.error.data.details.action, "cookies:delete");
});

test("B-8: cdp_raw cannot bypass denied cookies/evaluate/session actions", async () => {
  const { cdp, call, resetPolicy } = makeWorld();

  await resetPolicy({ denied: ["cookies"] });
  const cookieDenied = await call("cdp_raw", {
    tabId: 1,
    method: "Network.setCookie",
    params: { url: "https://app.allowed.test/", name: "sid", value: "x" },
    confirm: true,
  });
  assert.equal(codeOf(cookieDenied), "E_POLICY_DENIED");
  assert.equal(cookieDenied.error.data.details.action, "cookies:set");
  assert.equal(cdp.calls.length, 0);

  await resetPolicy({ denied: ["evaluate"] });
  const evalDenied = await call("cdp_raw", { tabId: 1, method: "Runtime.evaluate", params: { expression: "1+1" } });
  assert.equal(codeOf(evalDenied), "E_POLICY_DENIED");
  assert.equal(evalDenied.error.data.details.action, "evaluate");
  assert.equal(cdp.calls.length, 0);

  await resetPolicy({ denied: ["session_export"] });
  const exportDenied = await call("cdp_raw", { tabId: 1, method: "Network.getAllCookies", params: {} });
  assert.equal(codeOf(exportDenied), "E_POLICY_DENIED");
  assert.equal(cdp.calls.length, 0);
});
