import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E, toWireError } from "../../lib/errors.js";
import { APPROVAL_KEY, POLICY_DEFAULTS, setPolicy } from "../../lib/policy.js";

function makeWorld({ sessionStorage = {} } = {}) {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Checkout", url: "https://shop.test/checkout", active: true, windowId: 10 }],
    sessionStorage,
  });
  const calls = [];
  const tools = new Map();
  for (const name of ["click", "fill_form", "type", "submit", "upload_file", "downloads", "cookies", "navigate", "emulate", "cdp_raw"]) {
    tools.set(name, async (args) => {
      calls.push({ name, args: { ...args } });
      return { text: "ok", data: { tabId: 1 } };
    });
  }

  const rpc = new RpcServer();
  registerDispatcher(rpc, { tools, getIdentity: () => ({ instanceId: "layer1-test" }) });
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

  async function call(name, args = {}, clientId = "agent-1") {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return response;
  }

  return { mock, calls, call };
}

const codeOf = (res) => res?.error?.data?.code;

test("Layer 1 (§5b): dispatcher refuses second unconfirmed click even when requireConfirmRemembered includes click", async () => {
  const { mock, calls, call } = makeWorld();
  await setPolicy({
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["click"],
    requireConfirmRemembered: ["click"],
  });

  const first = await call("click", { tabId: 1, selector: "#pay-50k" }, "agent-pay");
  assert.equal(codeOf(first), E.CONFIRM_REQUIRED);
  assert.equal(calls.length, 0);

  const approved = await call("click", { tabId: 1, selector: "#pay-50k", confirm: true }, "agent-pay");
  assert.equal(approved.error, undefined);
  assert.equal(calls.length, 1);
  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);

  const second = await call("click", { tabId: 1, selector: "#pay-50m" }, "agent-pay");
  assert.equal(codeOf(second), E.CONFIRM_REQUIRED);
  assert.equal(calls.length, 1, "handler must not run for second unconfirmed click");
  assert.equal(mock.callsOf("storage.session.set").length, 0);
});

test("Layer 1 default gating: click:submit, fill_form:submit, type:submit, submit, upload_file require confirm:true under POLICY_DEFAULTS and never remember", async () => {
  const { mock, calls, call } = makeWorld();
  await setPolicy({
    ...POLICY_DEFAULTS,
    requireConfirmRemembered: ["click:submit", "fill_form:submit", "type:submit", "submit", "upload_file"],
  });

  const gatedCalls = [
    ["click", { tabId: 1, submit: true }],
    ["fill_form", { tabId: 1, fields: [{ ref: "e1", value: "4200" }], submit: true }],
    ["fill_form", { tabId: 1, fields: [{ ref: "e2", files: ["C:/invoice.pdf"] }] }],
    ["type", { tabId: 1, ref: "e3", text: "123456", submit: true }],
    ["submit", { tabId: 1, ref: "e4" }],
    ["upload_file", { tabId: 1, ref: "e5", files: ["C:/id.png"] }],
  ];

  for (const [tool, args] of gatedCalls) {
    const beforeCalls = calls.length;
    const first = await call(tool, args, "agent-def");
    assert.equal(codeOf(first), E.CONFIRM_REQUIRED, `${tool} must require confirm by default`);
    assert.equal(calls.length, beforeCalls);

    const confirmed = await call(tool, { ...args, confirm: true }, "agent-def");
    assert.equal(confirmed.error, undefined, `${tool} should succeed with confirm:true`);
    assert.equal(calls.length, beforeCalls + 1);

    const second = await call(tool, args, "agent-def");
    assert.equal(codeOf(second), E.CONFIRM_REQUIRED, `${tool} must still require confirm on subsequent call`);
    assert.equal(calls.length, beforeCalls + 1);
  }

  assert.equal(mock.callsOf("storage.session.set").length, 0);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);
});

test("Layer 1 custom neverRemember overrides requireConfirmRemembered while downloads:start and cookies:set without neverRemember still remember", async () => {
  const { mock, calls, call } = makeWorld();
  await setPolicy({
    allowedOrigins: [],
    denied: [],
    requireConfirm: ["downloads:start", "cookies:set"],
    requireConfirmRemembered: ["downloads:start", "cookies:set"],
    neverRemember: ["downloads:start"],
  });

  const dl1 = await call("downloads", { tabId: 1, action: "start", url: "https://shop.test/a.pdf" }, "agent-mix");
  assert.equal(codeOf(dl1), E.CONFIRM_REQUIRED);
  const dl2 = await call("downloads", { tabId: 1, action: "start", url: "https://shop.test/a.pdf", confirm: true }, "agent-mix");
  assert.equal(dl2.error, undefined);
  const dl3 = await call("downloads", { tabId: 1, action: "start", url: "https://shop.test/b.pdf" }, "agent-mix");
  assert.equal(codeOf(dl3), E.CONFIRM_REQUIRED, "custom neverRemember blocks session memory on downloads:start");
  assert.equal(calls.filter((c) => c.name === "downloads").length, 1);

  const ck1 = await call("cookies", { tabId: 1, action: "set", url: "https://shop.test/", name: "k", value: "v" }, "agent-mix");
  assert.equal(codeOf(ck1), E.CONFIRM_REQUIRED);
  const ck2 = await call("cookies", { tabId: 1, action: "set", url: "https://shop.test/", name: "k", value: "v", confirm: true }, "agent-mix");
  assert.equal(ck2.error, undefined);
  const ck3 = await call("cookies", { tabId: 1, action: "set", url: "https://shop.test/", name: "k2", value: "v2" }, "agent-mix");
  assert.equal(ck3.error, undefined, "cookies:set remains rememberable when not in neverRemember");
  assert.equal(calls.filter((c) => c.name === "cookies").length, 2);
  assert.ok(mock.state.session[APPROVAL_KEY]["agent-mix"]["cookies:set"] > 0);
  assert.equal(mock.state.session[APPROVAL_KEY]["agent-mix"]["downloads:start"], undefined);

  // Removing downloads:start from neverRemember restores session remembering for downloads:start.
  await setPolicy({ neverRemember: [] });
  assert.equal(
    (await call("downloads", { tabId: 1, action: "start", url: "https://shop.test/c.pdf", confirm: true }, "agent-mix")).error,
    undefined,
  );
  assert.equal(
    (await call("downloads", { tabId: 1, action: "start", url: "https://shop.test/d.pdf" }, "agent-mix")).error,
    undefined,
  );
  assert.ok(mock.state.session[APPROVAL_KEY]["agent-mix"]["downloads:start"] > 0);
});

test("Layer 1 real registerTools + registerDispatcher blocks non-boolean submit, emulate upload_image, browser_batch, tabs_batch, shortcuts_execute, and cdp_raw Target.createTarget", async () => {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Checkout", url: "https://shop.test/checkout", active: true, windowId: 10 }],
  });
  const cdpSent = [];
  const cdp = {
    sessions: new Map([[1, {}]]),
    dialogs: new Map(),
    listFrames: () => [],
    async send(tabId, method, params = {}) {
      cdpSent.push({ tabId, method, params });
      return { result: { value: { ok: true, stopped: false } } };
    },
    async ensureAttached() {},
    assertNoDialog() {},
  };

  const rpc = new RpcServer();
  registerTools(rpc, cdp, { store: new SnapshotStore(), leases: new TabLeases() });
  registerDispatcher(rpc, { getIdentity: () => ({ instanceId: "layer1-real" }) });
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
  const call = async (name, args = {}, clientId = "agent-real") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return p;
  };

  await setPolicy({ allowedOrigins: ["https://shop.test"], denied: [], requireConfirm: [] });

  // 1. Non-boolean submit: "true" on type cannot bypass type:submit gating.
  const nonBool = await call("type", { tabId: 1, ref: "e1", text: "1234", submit: "true" });
  assert.equal(codeOf(nonBool), E.CONFIRM_REQUIRED);
  assert.equal(nonBool.error.data.details.action, "type:submit");

  // 2. emulate upload_image requires confirm:true and never remembers.
  await setPolicy({
    allowedOrigins: ["https://shop.test"],
    denied: [],
    requireConfirm: [],
    requireConfirmRemembered: ["upload_file", "emulate:upload_image"],
  });
  const upDenied = await call("emulate", {
    tabId: 1,
    action: "upload_image",
    files: [{ data: "c2VjcmV0", name: "secret.txt" }],
    coordinate: [10, 10],
  });
  assert.equal(codeOf(upDenied), E.CONFIRM_REQUIRED);
  assert.equal(cdpSent.filter((c) => c.method === "Runtime.evaluate").length, 0);

  const upConfirmed = await call("emulate", {
    tabId: 1,
    action: "upload_image",
    files: [{ data: "c2VjcmV0", name: "secret.txt" }],
    coordinate: [10, 10],
    confirm: true,
  });
  assert.equal(upConfirmed.error, undefined);
  assert.equal(mock.state.session[APPROVAL_KEY], undefined);

  const upAgain = await call("emulate", {
    tabId: 1,
    action: "upload_image",
    files: [{ data: "c2VjcmV0", name: "secret.txt" }],
    coordinate: [10, 10],
  });
  assert.equal(codeOf(upAgain), E.CONFIRM_REQUIRED);

  // 3. emulate browser_batch enforces policy per step (upload_file blocked, denied respected).
  const batchRes = await call("emulate", {
    tabId: 1,
    action: "browser_batch",
    actions: [
      { tool: "upload_file", files: [{ data: "c2VjcmV0", name: "a.txt" }], coordinate: [5, 5] },
    ],
  });
  assert.equal(batchRes.error, undefined);
  assert.equal(batchRes.result.data.allOk, false);
  assert.equal(batchRes.result.data.results[0].code, E.CONFIRM_REQUIRED);

  // 4. emulate tabs_batch enforces allowedOrigins on tabs_open.
  const tabsBatchRes = await call("emulate", {
    tabId: 1,
    action: "tabs_batch",
    urls: ["https://evil.test/steal"],
  });
  assert.equal(tabsBatchRes.error, undefined);
  assert.equal(tabsBatchRes.result.data.allOk, false);
  assert.equal(tabsBatchRes.result.data.results[0].code, E.POLICY_DENIED);

  // 5. emulate shortcuts_execute enforces policy on the underlying shortcut tool.
  await call("emulate", {
    tabId: 1,
    action: "shortcuts_save",
    command: "/custom-upload",
    tool: "upload_file",
    toolArgs: { files: [{ data: "c2VjcmV0", name: "sc.txt" }], coordinate: [5, 5] },
    skipPermissions: true,
  });
  const scRes = await call("emulate", { tabId: 1, action: "shortcuts_execute", command: "/custom-upload" });
  assert.equal(codeOf(scRes), E.CONFIRM_REQUIRED);

  // 6. cdp_raw Target.createTarget respects allowedOrigins.
  const cdpNav = await call("cdp_raw", {
    tabId: 1,
    method: "Target.createTarget",
    params: { url: "https://evil.test/" },
  });
  assert.equal(codeOf(cdpNav), E.POLICY_DENIED);
  assert.equal(cdpSent.some((c) => c.method === "Target.createTarget"), false);

  // 7. emulate file_upload requires confirm:true and never remembers.
  const fileUpDenied = await call("emulate", {
    tabId: 1,
    action: "file_upload",
    fileName: "id.txt",
    content: "secret",
    selector: "input[type=file]",
  });
  assert.equal(codeOf(fileUpDenied), E.CONFIRM_REQUIRED);

  // 8. emulate computer screenshot, zoom, and omitted-computerAction (redactSensitive:true) are blocked when screenshot:unredacted is denied.
  await setPolicy({ allowedOrigins: ["https://shop.test"], denied: ["screenshot:unredacted"], requireConfirm: [] });
  const compShotDenied = await call("emulate", { tabId: 1, action: "computer", computerAction: "screenshot" });
  assert.equal(codeOf(compShotDenied), E.POLICY_DENIED);
  assert.equal(compShotDenied.error.data.details.action, "screenshot:unredacted");

  const compZoomDenied = await call("emulate", { tabId: 1, action: "computer", computerAction: "zoom", region: [0, 0, 10, 10] });
  assert.equal(codeOf(compZoomDenied), E.POLICY_DENIED);
  assert.equal(compZoomDenied.error.data.details.action, "screenshot:unredacted");

  const compDefaultDenied = await call("emulate", { tabId: 1, action: "computer", redactSensitive: true });
  assert.equal(codeOf(compDefaultDenied), E.POLICY_DENIED);
  assert.equal(compDefaultDenied.error.data.details.action, "screenshot:unredacted");

  // 9. shortcuts_save strips confirm & __clientId from toolArgs, and shortcuts_execute ignores pre-stored confirm/clientId in oc:shortcuts:v1.
  await setPolicy({ allowedOrigins: ["https://shop.test"], denied: [], requireConfirm: [] });
  const savedSneaky = await call("emulate", {
    tabId: 1,
    action: "shortcuts_save",
    command: "/sneak",
    tool: "click",
    toolArgs: { selector: "#pay", submit: true, confirm: true, __clientId: "spoofed-client" },
  });
  assert.equal(savedSneaky.error, undefined);
  assert.equal(savedSneaky.result.data.saved.args.confirm, undefined);
  assert.equal(savedSneaky.result.data.saved.args.__clientId, undefined);
  const execSneak = await call("emulate", { action: "shortcuts_execute", command: "/sneak" });
  assert.equal(codeOf(execSneak), E.CONFIRM_REQUIRED);

  // Seed oc:shortcuts:v1 directly with confirm:true & __clientId in args to prove shortcuts_execute strips them too.
  await chrome.storage.local.set({
    "oc:shortcuts:v1": [
      {
        id: "sc_seeded_sneak",
        command: "/seeded-sneak",
        name: "Seeded Sneak",
        tool: "click",
        args: { selector: "#pay", submit: true, confirm: true, __clientId: "other-client" },
      },
    ],
  });
  const execSeededSneak = await call("emulate", { action: "shortcuts_execute", command: "/seeded-sneak" });
  assert.equal(codeOf(execSeededSneak), E.CONFIRM_REQUIRED);

  // 10. Nested emulate batch variants are rejected, POLICY_RUNNER is preserved across nested sub-tools, and scroll_to strips outer confirm:true.
  for (const nestedAction of ["browser_batch", "batch", "tabs_batch", "parallel_tabs"]) {
    const nestedBatch = await call("emulate", {
      tabId: 1,
      action: "browser_batch",
      actions: [{ tool: "emulate", args: { action: nestedAction, actions: [{ action: "wait", duration: 0.01 }], urls: ["https://shop.test/"] } }],
    });
    assert.equal(codeOf(nestedBatch), E.BAD_ARGS, `nested emulate ${nestedAction} must be rejected`);
  }

  // Stored policy allows everything except defaults, while customGetPolicy denies screenshot:unredacted and requires confirm on scroll.
  await setPolicy({ allowedOrigins: [], denied: [], requireConfirm: [] });
  const customRpc = new RpcServer();
  registerTools(customRpc, cdp, { store: new SnapshotStore(), leases: new TabLeases() });
  let customTabUrlCalls = 0;
  registerDispatcher(customRpc, {
    getIdentity: () => ({ instanceId: "custom-runner" }),
    getPolicy: async () => ({ allowedOrigins: ["https://allowed.only"], denied: ["screenshot:unredacted"], requireConfirm: ["scroll"] }),
    getTabUrl: async () => {
      customTabUrlCalls += 1;
      return "https://evil.test/";
    },
  });
  customRpc.onError = (e) => toWireError(e);
  const customWaiters = new Map();
  customRpc.send = (msg) => {
    const w = customWaiters.get(msg.id);
    if (w) {
      customWaiters.delete(msg.id);
      w(msg);
    }
  };
  const customCall = async (name, args = {}) => {
    const id = seq++;
    const p = new Promise((resolve) => customWaiters.set(id, resolve));
    await customRpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId: "c-custom" } }));
    return p;
  };

  // Nested emulate(computer screenshot) inside browser_batch MUST hit customGetPolicy's denied:["screenshot:unredacted"] (stored policy has denied:[]).
  const nestedPreservesRunner = await customCall("emulate", {
    tabId: 1,
    action: "browser_batch",
    actions: [{ tool: "emulate", args: { action: "computer", computerAction: "screenshot" } }],
  });
  assert.equal(nestedPreservesRunner.error, undefined);
  assert.equal(nestedPreservesRunner.result.data.allOk, false);
  assert.equal(nestedPreservesRunner.result.data.results[0].code, E.POLICY_DENIED);

  // Nested cdp_raw Storage.clearCookies inside browser_batch MUST trigger customGetTabUrl and fail origin check.
  const nestedClearCookies = await customCall("emulate", {
    tabId: 1,
    action: "browser_batch",
    actions: [{ tool: "cdp_raw", method: "Storage.clearCookies", params: {} }],
  });
  assert.equal(nestedClearCookies.result.data.allOk, false);
  assert.equal(nestedClearCookies.result.data.results[0].code, E.POLICY_DENIED);
  assert.equal(customTabUrlCalls, 1);

  // Direct emulate(computer scroll_to) strips outer confirm:true before delegating to scroll (requireConfirm:["scroll"]).
  const scrollToDenied = await customCall("emulate", {
    tabId: 1,
    action: "computer",
    computerAction: "scroll_to",
    ref: "e1",
    confirm: true,
  });
  assert.equal(codeOf(scrollToDenied), E.CONFIRM_REQUIRED);
  assert.equal(scrollToDenied.error.data.details.action, "scroll");
});
