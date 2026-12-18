import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { E, toWireError } from "../../lib/errors.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import {
  APPROVAL_KEY,
  POLICY_DEFAULTS,
  checkPolicy,
  clearApprovals,
  getPolicy,
  normalizePolicy,
  setPolicy,
} from "../../lib/policy.js";

test("default policy keeps existing behaviour and asks on every unconfirmed call", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const policy = { ...POLICY_DEFAULTS };

  const first = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-1" });
  assert.equal(first.ok, false);
  assert.equal(first.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const confirmed = checkPolicy(policy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-1" });
  assert.equal(confirmed.ok, true);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const third = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-1" });
  assert.equal(third.ok, false);
  assert.equal(third.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);
});

test("action in both lists is refused first, allowed with confirm:true, and remembered on third call", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const policy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["downloads:start"],
    requireConfirmRemembered: ["downloads:start"],
  };

  const first = checkPolicy(policy, { tool: "downloads", args: { action: "start" }, clientId: "ide-a" });
  assert.equal(first.ok, false);
  assert.equal(first.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const second = checkPolicy(policy, { tool: "downloads", args: { action: "start", confirm: true }, clientId: "ide-a" });
  assert.equal(second.ok, true);
  assert.equal(mock.callsOf("storage.session.set").length, 1);

  const third = checkPolicy(policy, { tool: "downloads", args: { action: "start" }, clientId: "ide-a" });
  assert.equal(third.ok, true);
  assert.equal(mock.callsOf("storage.session.set").length, 1);
  assert.ok(mock.state.session[APPROVAL_KEY]["ide-a"]["downloads:start"] > 0);
});

test("action in requireConfirm only keeps asking on the third call and writes nothing", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const policy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["downloads:start", "upload_file"],
    requireConfirmRemembered: ["downloads:start"],
  };

  const first = checkPolicy(policy, { tool: "upload_file", args: { files: ["C:/a.txt"] }, clientId: "ide-a" });
  assert.equal(first.ok, false);
  assert.equal(first.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const second = checkPolicy(policy, { tool: "upload_file", args: { files: ["C:/a.txt"], confirm: true }, clientId: "ide-a" });
  assert.equal(second.ok, true);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const third = checkPolicy(policy, { tool: "upload_file", args: { files: ["C:/a.txt"] }, clientId: "ide-a" });
  assert.equal(third.ok, false);
  assert.equal(third.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);
});

test("refused calls never write to the approval store", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const policy = {
    allowedOrigins: ["https://allowed.test"],
    denied: ["session_export"],
    requireConfirm: ["cookies:set", "navigate"],
    requireConfirmRemembered: ["cookies:set", "session_export", "navigate"],
  };

  const missingConfirm = checkPolicy(policy, { tool: "cookies", args: { action: "set", url: "https://allowed.test/" }, clientId: "ide-a" });
  assert.equal(missingConfirm.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const deniedAction = checkPolicy(policy, { tool: "session_export", args: { confirm: true }, tabUrl: "https://allowed.test/", clientId: "ide-a" });
  assert.equal(deniedAction.code, E.POLICY_DENIED);
  assert.equal(deniedAction.reason, "action_denied");
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const deniedOrigin = checkPolicy(policy, { tool: "navigate", args: { url: "https://evil.test/", confirm: true }, clientId: "ide-a" });
  assert.equal(deniedOrigin.code, E.POLICY_DENIED);
  assert.equal(deniedOrigin.reason, "origin_not_allowed");
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const stillBlockedConfirm = checkPolicy(
    { ...policy, denied: [] },
    { tool: "session_export", args: {}, tabUrl: "https://allowed.test/", clientId: "ide-a" },
  );
  assert.equal(stillBlockedConfirm.code, E.CONFIRM_REQUIRED);

  const stillBlockedNav = checkPolicy(policy, { tool: "navigate", args: { url: "https://allowed.test/" }, clientId: "ide-a" });
  assert.equal(stillBlockedNav.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.callsOf("storage.session.set").length, 0);
});

test("remembering cookies:set does not allow cookies:delete even under coarse tool patterns", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const explicitPolicy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["cookies:set", "cookies:delete"],
    requireConfirmRemembered: ["cookies:set"],
  };

  assert.equal(checkPolicy(explicitPolicy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" }).ok, true);
  assert.equal(checkPolicy(explicitPolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" }).ok, true);

  const deleteRefused = checkPolicy(explicitPolicy, { tool: "cookies", args: { action: "delete" }, clientId: "ide-a" });
  assert.equal(deleteRefused.ok, false);
  assert.equal(deleteRefused.code, E.CONFIRM_REQUIRED);
  assert.equal(deleteRefused.details.action, "cookies:delete");

  await clearApprovals();
  const coarsePolicy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["cookies"],
    requireConfirmRemembered: ["cookies"],
  };
  assert.equal(checkPolicy(coarsePolicy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" }).ok, true);
  assert.equal(checkPolicy(coarsePolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" }).ok, true);
  const coarseDelete = checkPolicy(coarsePolicy, { tool: "cookies", args: { action: "delete" }, clientId: "ide-a" });
  assert.equal(coarseDelete.ok, false);
  assert.equal(coarseDelete.code, E.CONFIRM_REQUIRED);
});

test("denied still wins over a remembered approval and removing opt-in stops bypass", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const rememberPolicy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["cookies:set"],
    requireConfirmRemembered: ["cookies:set"],
  };

  assert.equal(checkPolicy(rememberPolicy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" }).ok, true);
  assert.equal(checkPolicy(rememberPolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" }).ok, true);

  const deniedPolicy = { ...rememberPolicy, denied: ["cookies:set"] };
  const deniedWithoutConfirm = checkPolicy(deniedPolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" });
  assert.equal(deniedWithoutConfirm.ok, false);
  assert.equal(deniedWithoutConfirm.code, E.POLICY_DENIED);
  assert.equal(deniedWithoutConfirm.reason, "action_denied");

  const deniedWithConfirm = checkPolicy(deniedPolicy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" });
  assert.equal(deniedWithConfirm.code, E.POLICY_DENIED);

  const unoptedPolicy = { allowedOrigins: [], denied: [], requireConfirm: ["cookies:set"], requireConfirmRemembered: [] };
  const asksAgain = checkPolicy(unoptedPolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" });
  assert.equal(asksAgain.code, E.CONFIRM_REQUIRED);
});

test("clearApprovals(clientId) removes only that client's entries and clearApprovals() clears all", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const policy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["cookies:set"],
    requireConfirmRemembered: ["cookies:set"],
  };

  assert.equal(checkPolicy(policy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" }).ok, true);
  assert.equal(checkPolicy(policy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-b" }).ok, true);

  await clearApprovals("ide-a");

  const clearedClient = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" });
  assert.equal(clearedClient.ok, false);
  assert.equal(clearedClient.code, E.CONFIRM_REQUIRED);

  const remainingClient = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-b" });
  assert.equal(remainingClient.ok, true);
  assert.equal(mock.state.session[APPROVAL_KEY]["ide-a"], undefined);
  assert.ok(mock.state.session[APPROVAL_KEY]["ide-b"]["cookies:set"] > 0);

  await clearApprovals();
  const afterClearAll = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-b" });
  assert.equal(afterClearAll.ok, false);
  assert.equal(afterClearAll.code, E.CONFIRM_REQUIRED);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);
});

test("a different clientId never inherits another client's approval", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  const policy = {
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["cookies:set"],
    requireConfirmRemembered: ["cookies:set"],
  };

  assert.equal(checkPolicy(policy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" }).ok, true);
  assert.equal(checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" }).ok, true);

  const otherClient = checkPolicy(policy, { tool: "cookies", args: { action: "set" }, clientId: "ide-b" });
  assert.equal(otherClient.ok, false);
  assert.equal(otherClient.code, E.CONFIRM_REQUIRED);

  const defaultClient = checkPolicy(policy, { tool: "cookies", args: { action: "set" } });
  assert.equal(defaultClient.ok, false);
  assert.equal(defaultClient.code, E.CONFIRM_REQUIRED);
});

test("session persistence hydrates via getPolicy and falls back to in-memory Map without chrome.storage.session", async () => {
  const firstMock = createChromeMock();
  await setPolicy({ requireConfirm: ["cookies:set"], requireConfirmRemembered: ["cookies:set"] });
  assert.equal(checkPolicy(await getPolicy(), { tool: "cookies", args: { action: "set", confirm: true }, clientId: "ide-a" }).ok, true);
  const persistedSession = structuredClone(firstMock.state.session);
  const persistedLocal = structuredClone(firstMock.state.storage);

  createChromeMock({ storage: persistedLocal, sessionStorage: persistedSession });
  const reloadedPolicy = await getPolicy();
  assert.equal(checkPolicy(reloadedPolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-a" }).ok, true);
  assert.equal(checkPolicy(reloadedPolicy, { tool: "cookies", args: { action: "set" }, clientId: "ide-b" }).code, E.CONFIRM_REQUIRED);

  const savedChrome = globalThis.chrome;
  try {
    globalThis.chrome = undefined;
    const fallbackPolicy = {
      allowedOrigins: [],
      denied: [],
      requireConfirm: ["cookies:set", "cookies:delete"],
      requireConfirmRemembered: ["cookies:set"],
    };
    assert.equal(checkPolicy(fallbackPolicy, { tool: "cookies", args: { action: "set" }, clientId: "mem-a" }).code, E.CONFIRM_REQUIRED);
    assert.equal(checkPolicy(fallbackPolicy, { tool: "cookies", args: { action: "set", confirm: true }, clientId: "mem-a" }).ok, true);
    assert.equal(checkPolicy(fallbackPolicy, { tool: "cookies", args: { action: "set" }, clientId: "mem-a" }).ok, true);
    assert.equal(checkPolicy(fallbackPolicy, { tool: "cookies", args: { action: "set" }, clientId: "mem-b" }).code, E.CONFIRM_REQUIRED);
    assert.equal(checkPolicy(fallbackPolicy, { tool: "cookies", args: { action: "delete" }, clientId: "mem-a" }).code, E.CONFIRM_REQUIRED);

    await clearApprovals("mem-a");
    assert.equal(checkPolicy(fallbackPolicy, { tool: "cookies", args: { action: "set" }, clientId: "mem-a" }).code, E.CONFIRM_REQUIRED);
  } finally {
    globalThis.chrome = savedChrome;
  }
});

test("normalizePolicy and setPolicy validate requireConfirmRemembered and preserve it across patches", async () => {
  createChromeMock();
  assert.throws(() => normalizePolicy({ requireConfirmRemembered: ["cookies;drop"] }), /action glob/);

  const saved = await setPolicy({
    requireConfirm: ["cookies:set", "cookies:delete"],
    requireConfirmRemembered: ["cookies:set"],
  });
  assert.deepEqual(saved.requireConfirmRemembered, ["cookies:set"]);

  const patched = await setPolicy({ denied: ["upload_file"] });
  assert.deepEqual(patched.requireConfirmRemembered, ["cookies:set"]);
  assert.deepEqual((await getPolicy()).requireConfirmRemembered, ["cookies:set"]);

  const cleared = await setPolicy({ requireConfirmRemembered: [] });
  assert.deepEqual(cleared.requireConfirmRemembered, []);
});

test("dispatcher enforces per-client approval memory across tool.call requests", async () => {
  const mock = createChromeMock();
  await clearApprovals();
  await setPolicy({
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["downloads:start"],
    requireConfirmRemembered: ["downloads:start"],
  });

  const executed = [];
  const tools = new Map([
    ["downloads", async (args) => {
      executed.push({ ...args });
      return { text: "ok", data: { tabId: 1 } };
    }],
  ]);
  const rpc = new RpcServer();
  registerDispatcher(rpc, { tools, getIdentity: () => ({ instanceId: "b6-test" }) });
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

  async function call(name, args, clientId) {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return response;
  }

  const first = await call("downloads", { action: "start", url: "https://files.test/a.zip" }, "ide-1");
  assert.equal(first.error.data.code, E.CONFIRM_REQUIRED);
  assert.equal(executed.length, 0);
  assert.equal(mock.callsOf("storage.session.set").length, 0);

  const second = await call("downloads", { action: "start", url: "https://files.test/a.zip", confirm: true }, "ide-1");
  assert.equal(second.error, undefined);
  assert.equal(executed.length, 1);
  assert.equal(mock.callsOf("storage.session.set").length, 1);

  const third = await call("downloads", { action: "start", url: "https://files.test/b.zip" }, "ide-1");
  assert.equal(third.error, undefined);
  assert.equal(executed.length, 2);
  assert.equal(mock.callsOf("storage.session.set").length, 1);

  const other = await call("downloads", { action: "start", url: "https://files.test/c.zip" }, "ide-2");
  assert.equal(other.error.data.code, E.CONFIRM_REQUIRED);
  assert.equal(executed.length, 2);

  await clearApprovals("ide-1");
  const afterClear = await call("downloads", { action: "start", url: "https://files.test/d.zip" }, "ide-1");
  assert.equal(afterClear.error.data.code, E.CONFIRM_REQUIRED);
  assert.equal(executed.length, 2);
});
