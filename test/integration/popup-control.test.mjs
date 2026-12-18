// test/integration/popup-control.test.mjs — hop dong message cua popup control center.
//
// Chay qua service worker that (background.js) voi chrome.* gia: chung minh
// status/lastError, lease list+release, baseline list+clear va trace clear
// dung nhu popup goi.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeWebSocket, sleep } from "../harness.mjs";
import { trace } from "../../lib/trace.js";
import { TOOLS } from "../../lib/tools.js";

const mock = createChromeMock({
  tabs: [{ id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10 }],
  storage: {},
});
globalThis.WebSocket = FakeWebSocket;

await import("../../background.js");
await sleep(30);

async function status() {
  return mock.sendRuntimeMessage({ type: "oc:get-status" });
}

async function openBridge() {
  const socket = FakeWebSocket.lastInstance;
  assert.ok(socket, "background did not create a socket");
  if (socket.readyState !== FakeWebSocket.OPEN) socket.open();
  await sleep(20);
  return socket;
}

test("status payload carries version, clients, trace and a null lastError", async () => {
  await openBridge();
  const res = await status();
  assert.equal(res.ok, true);
  assert.match(String(res.status.version), /^\d+\.\d+\.\d+$/);
  assert.equal(res.status.connected, true);
  assert.equal(typeof res.status.clients, "number");
  assert.equal(res.status.clients, res.status.trace.clientCount);
  assert.equal(res.status.lastError, null);
});

test("a failed tool call records lastError with tool, code and source", async () => {
  const socket = await openBridge();
  socket.receive({
    jsonrpc: "2.0",
    id: 201,
    method: "tool.call",
    params: { name: "khong_ton_tai", arguments: {}, clientId: "c-pop" },
  });
  await sleep(50);

  const res = await status();
  const err = res.status.lastError;
  assert.ok(err, "lastError should be set after a failed RPC tool call");
  assert.equal(err.source, "rpc");
  assert.equal(err.tool, "khong_ton_tai");
  assert.equal(err.code, "E_BAD_ARGS");
  assert.match(err.message, /Tool khong ton tai/);
  assert.ok(err.message.length <= 240);
});

test("reconnect clears lastError once the bridge is back", async () => {
  const first = FakeWebSocket.lastInstance;
  first.fail();
  await sleep(20);

  const offline = await status();
  assert.equal(offline.status.connected, false);
  assert.equal(offline.status.lastError.source, "socket");
  assert.equal(offline.status.lastError.code, "E_BRIDGE_DOWN");

  await mock.sendRuntimeMessage({ type: "oc:reconnect" });
  await sleep(20);
  const second = FakeWebSocket.lastInstance;
  assert.notEqual(second, first, "reconnect should create a new socket");
  second.open();
  await sleep(20);

  const online = await status();
  assert.equal(online.status.connected, true);
  assert.equal(online.status.lastError, null);
});

test("popup reconnect replaces an open bridge instead of leaving the old socket", async () => {
  const first = await openBridge();
  const response = await mock.sendRuntimeMessage({ type: "oc:reconnect" });
  assert.equal(response.ok, true);
  const second = FakeWebSocket.lastInstance;
  assert.notEqual(second, first);
  assert.equal(first.closedByUs, true);
  first.fail();
  second.open();
  await sleep(20);
  assert.equal((await status()).status.connected, true);
});

test("popup reconnect preserves an in-flight handshake and reports its actual failure stage", async () => {
  await mock.sendRuntimeMessage({ type: "oc:reconnect" });
  const pending = FakeWebSocket.lastInstance;
  assert.equal(pending.readyState, FakeWebSocket.CONNECTING);
  await mock.sendRuntimeMessage({ type: "oc:reconnect" });
  assert.equal(FakeWebSocket.lastInstance, pending);
  assert.equal(pending.closedByUs, false);
  pending.fail(1006);
  const err = (await status()).status.lastError;
  assert.equal(err.code, "E_BRIDGE_DOWN");
  assert.equal(err.details.stage, "handshake");
  assert.equal(err.details.closeCode, 1006);
  assert.doesNotMatch(err.why, /ERR_CONNECTION_REFUSED/);
  await mock.sendRuntimeMessage({ type: "oc:reconnect" });
  await openBridge();
});

test("oc:leases lists a lease and releases it as local control", async () => {
  const socket = await openBridge();
  socket.receive({
    jsonrpc: "2.0",
    id: 202,
    method: "tool.call",
    params: { name: "tabs_lease", arguments: { action: "lease", tabId: 1, ttlMs: 60000 }, clientId: "c-agent" },
  });
  await sleep(50);
  const created = socket.sent.find((m) => m.id === 202);
  assert.ok(created?.result, `lease call failed: ${JSON.stringify(created?.error)}`);

  const list = await mock.sendRuntimeMessage({ type: "oc:leases", action: "list" });
  assert.equal(list.ok, true);
  assert.equal(list.count, 1);
  const lease = list.leases[0];
  assert.equal(lease.tabId, 1);
  assert.equal(lease.clientId, "c-agent");
  assert.ok(lease.remainingMs > 0);

  const released = await mock.sendRuntimeMessage({ type: "oc:leases", action: "release", tabId: 1 });
  assert.equal(released.ok, true);
  assert.equal(released.released, true);
  assert.equal(released.owner, "c-agent");
  assert.equal(released.administrative, true, "popup release must announce it is owner-agnostic");

  const empty = await mock.sendRuntimeMessage({ type: "oc:leases", action: "list" });
  assert.equal(empty.count, 0);
});

test("oc:leases rejects bad input without throwing", async () => {
  const badTab = await mock.sendRuntimeMessage({ type: "oc:leases", action: "release", tabId: "abc" });
  assert.equal(badTab.ok, false);
  assert.match(badTab.error, /tabId/);

  const badAction = await mock.sendRuntimeMessage({ type: "oc:leases", action: "steal" });
  assert.equal(badAction.ok, false);
  assert.match(badAction.error, /khong hop le/);

  const none = await mock.sendRuntimeMessage({ type: "oc:leases", action: "release", tabId: 999 });
  assert.equal(none.ok, true);
  assert.equal(none.released, false);
  assert.equal(none.reason, "none");
});

test("oc:baselines lists and clears through the visual_diff store", async () => {
  const list = await mock.sendRuntimeMessage({ type: "oc:baselines", action: "list" });
  assert.equal(list.ok, true);
  assert.deepEqual(list.baselines, []);
  assert.equal(list.count, 0);

  const cleared = await mock.sendRuntimeMessage({ type: "oc:baselines", action: "clear" });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.removed, 0);
  assert.deepEqual(cleared.baselines, []);

  const bad = await mock.sendRuntimeMessage({ type: "oc:baselines", action: "drop" });
  assert.equal(bad.ok, false);
});

test("B-9: autoAllowDownloads=false revokes the automatic download setting", async () => {
  const sets = () => mock.callsOf("contentSettings.automaticDownloads.set");
  assert.ok(sets().length >= 1, "boot applied the default autoAllowDownloads=true");
  assert.equal(sets().at(-1).args[0].setting, "allow");

  const off = await mock.sendRuntimeMessage({ type: "oc:set-config", config: { autoAllowDownloads: false } });
  assert.equal(off.ok, true);
  assert.equal(off.config.autoAllowDownloads, false);
  assert.equal(off.downloads.ok, true);
  assert.equal(off.downloads.setting, "ask");
  assert.equal(sets().at(-1).args[0].setting, "ask");
  assert.equal(sets().at(-1).args[0].primaryPattern, "<all_urls>");

  const on = await mock.sendRuntimeMessage({ type: "oc:set-config", config: { autoAllowDownloads: true } });
  assert.equal(on.ok, true);
  assert.equal(sets().at(-1).args[0].setting, "allow");
});

test("trace dump/clear answers the Trace panel and resets status", async () => {
  const dump = await mock.sendRuntimeMessage({ type: "oc:trace-dump", limit: 50 });
  assert.equal(dump.ok, true);
  // Unknown tool bi chan truoc dispatch nen chi lease call duoc trace.
  assert.ok(dump.trace.count >= 1, `expected trace entries, got ${dump.trace.count}`);

  const cleared = await mock.sendRuntimeMessage({ type: "oc:trace-clear" });
  assert.equal(cleared.ok, true);
  assert.ok(cleared.removed >= 1);
  assert.equal(cleared.status.count, 0);

  const res = await status();
  assert.equal(res.status.trace.count, 0);
  assert.equal(res.status.clients, 0);
});

test("V3: oc:capabilities, oc:trace-replay-dryrun, oc:trace-otel, oc:leases release-all, oc:inspect-active, oc:release-all", async () => {
  const socket = await openBridge();
  socket.receive({
    jsonrpc: "2.0",
    id: 210,
    method: "tool.call",
    params: { name: "tabs_lease", arguments: { action: "lease", tabId: 1, ttlMs: 60000 }, clientId: "c-v3" },
  });
  await sleep(40);

  const st = await status();
  assert.equal(st.ok, true);
  assert.ok(st.status.visualStorage && typeof st.status.visualStorage.maxTotalBytes === "number");
  assert.equal(st.status.leasesCount, 1);

  const caps = await mock.sendRuntimeMessage({ type: "oc:capabilities" });
  assert.equal(caps.ok, true);
  assert.equal(caps.capabilities.toolCount, TOOLS.size);

  const dry = await mock.sendRuntimeMessage({ type: "oc:trace-replay-dryrun", limit: 10 });
  assert.equal(dry.ok, true);
  assert.ok(dry.plan.count >= 1);

  const otel = await mock.sendRuntimeMessage({ type: "oc:trace-otel", limit: 10 });
  assert.equal(otel.ok, true);
  assert.ok(Array.isArray(otel.otel?.resourceSpans));

  const netInspect = await mock.sendRuntimeMessage({ type: "oc:inspect-active", kind: "network" });
  assert.equal(netInspect.ok, true);
  assert.equal(netInspect.tabId, 1);
  assert.ok(netInspect.result.events);

  const webmcpInspect = await mock.sendRuntimeMessage({ type: "oc:inspect-active", kind: "webmcp" });
  assert.equal(webmcpInspect.ok, true);
  assert.equal(webmcpInspect.tabId, 1);
  assert.equal(typeof webmcpInspect.result.supported, "boolean");

  const relAll = await mock.sendRuntimeMessage({ type: "oc:leases", action: "release-all" });
  assert.equal(relAll.ok, true);
  assert.equal(relAll.releasedCount, 1);
  assert.equal(relAll.administrative, true);

  const emergency = await mock.sendRuntimeMessage({ type: "oc:release-all" });
  assert.equal(emergency.ok, true);
  assert.equal(emergency.detached, true);
});

test("B-13: oc:* messages from content scripts or foreign senders are rejected with E_FORBIDDEN", async () => {
  const fromTab = await mock.sendRuntimeMessage(
    { type: "oc:set-config", config: { bridgeUrl: "ws://127.0.0.1:19999" } },
    { tab: { id: 1, url: "https://evil.test/" } },
  );
  assert.equal(fromTab.ok, false);
  assert.equal(fromTab.code, "E_FORBIDDEN");
  assert.match(fromTab.error, /restricted to extension UI contexts/);

  const fromStatusTab = await mock.sendRuntimeMessage({ type: "oc:get-status" }, { tab: { id: 1 } });
  assert.equal(fromStatusTab.ok, false);
  assert.equal(fromStatusTab.code, "E_FORBIDDEN");

  mock.chrome.runtime.id = "ext-self";
  const fromForeign = await mock.sendRuntimeMessage({ type: "oc:get-status" }, { id: "ext-other" });
  assert.equal(fromForeign.ok, false);
  assert.equal(fromForeign.code, "E_FORBIDDEN");

  const fromSelf = await mock.sendRuntimeMessage({ type: "oc:get-status" }, { id: "ext-self" });
  assert.equal(fromSelf.ok, true);

  // B-16: Full-tab dashboard (chrome-extension:// own tab) is allowed, while foreign extension tab is blocked
  const fromDashboardTab = await mock.sendRuntimeMessage(
    { type: "oc:get-status" },
    {
      id: "ext-self",
      url: "chrome-extension://ext-self/popup.html?view=dashboard",
      tab: { id: 42, url: "chrome-extension://ext-self/popup.html?view=dashboard" },
    },
  );
  assert.equal(fromDashboardTab.ok, true);

  const fromForeignExtTab = await mock.sendRuntimeMessage(
    { type: "oc:get-status" },
    {
      id: "ext-other",
      url: "chrome-extension://ext-other/popup.html?view=dashboard",
      tab: { id: 43, url: "chrome-extension://ext-other/popup.html?view=dashboard" },
    },
  );
  assert.equal(fromForeignExtTab.ok, false);
  assert.equal(fromForeignExtTab.code, "E_FORBIDDEN");
});

test("B-17: oc:clear-error clears lastError in status", async () => {
  const socket = await openBridge();
  socket.receive({
    jsonrpc: "2.0",
    id: 301,
    method: "tool.call",
    params: { name: "nonexistent_tool_for_b17", arguments: {} },
  });
  await sleep(30);
  const before = await status();
  assert.ok(before.status.lastError, "expected lastError to be set before oc:clear-error");

  const cleared = await mock.sendRuntimeMessage({ type: "oc:clear-error" });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.status.lastError, null);
});

test("T68 & B-14: oc:simulate-policy, oc:trace-workflow, and oc:inspect-active E_BLOCKED_PAGE guard", async () => {
  const simAllow = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    draftPolicy: { allowedOrigins: ["https://a.test"], denied: ["upload_file"], requireConfirm: ["webmcp_call:*"] },
    tool: "click",
    url: "https://a.test/dashboard",
    confirm: false,
  });
  assert.equal(simAllow.ok, true);
  assert.equal(simAllow.simulation.allowed, true);

  const simConfirm = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    draftPolicy: { allowedOrigins: ["https://a.test"], denied: ["upload_file"], requireConfirm: ["webmcp_call:*"] },
    tool: "webmcp_call:checkout",
    url: "https://a.test/cart",
    confirm: false,
  });
  assert.equal(simConfirm.ok, true);
  assert.equal(simConfirm.simulation.allowed, false);
  assert.equal(simConfirm.simulation.code, "E_CONFIRM_REQUIRED");
  assert.equal(simConfirm.simulation.requiresConfirm, true);

  const simDenyOrigin = await mock.sendRuntimeMessage({
    type: "oc:simulate-policy",
    draftPolicy: { allowedOrigins: ["https://a.test"], denied: [], requireConfirm: [] },
    tool: "navigate",
    url: "https://evil.test/login",
    confirm: true,
  });
  assert.equal(simDenyOrigin.ok, true);
  assert.equal(simDenyOrigin.simulation.allowed, false);
  assert.equal(simDenyOrigin.simulation.code, "E_POLICY_DENIED");
  assert.equal(simDenyOrigin.simulation.reason, "origin_not_allowed");

  // Record replayable steps in trace, then test oc:trace-workflow
  trace.record({ tool: "navigate", args: { url: "https://a.test/home" }, clientId: "c-wf", tabId: 1, ms: 15 });
  trace.record({ tool: "click", args: { selector: "#go" }, clientId: "c-wf", tabId: 1, ms: 20 });

  const wf = await mock.sendRuntimeMessage({ type: "oc:trace-workflow", name: "test-scenario" });
  assert.equal(wf.ok, true);
  assert.equal(wf.scenario.name, "test-scenario");
  assert.ok(Array.isArray(wf.scenario.steps) && wf.scenario.steps.length >= 1);

  // B-14: restricted tab URL returns E_BLOCKED_PAGE
  const blocked = await mock.sendRuntimeMessage({
    type: "oc:inspect-active",
    kind: "webmcp",
    tabId: 99,
    url: "chrome://extensions",
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "E_BLOCKED_PAGE");
});



