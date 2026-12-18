import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeWebSocket, sleep } from "../harness.mjs";

function assertNoSecrets(node, path = "root") {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => assertNoSecrets(item, `${path}[${idx}]`));
    return;
  }
  for (const forbidden of ["gen", "leaseGen", "ownerGen", "token"]) {
    assert.equal(Object.hasOwn(node, forbidden), false, `${path} must not contain ${forbidden}`);
    assert.equal(forbidden in node, false, `${path} must not inherit ${forbidden}`);
  }
  for (const [k, v] of Object.entries(node)) {
    assertNoSecrets(v, `${path}.${k}`);
  }
}

const mock = createChromeMock({
  windows: [
    { id: 10, focused: true },
    { id: 20, focused: false },
    { id: 30, focused: false },
  ],
  tabs: [
    { id: 1, title: "Left", url: "https://1.test/", active: false, windowId: 10, index: 0 },
    { id: 2, title: "Mid", url: "https://2.test/", active: false, windowId: 10, index: 1 },
    { id: 3, title: "Right", url: "https://3.test/", active: false, windowId: 10, index: 2 },
    { id: 4, title: "W20", url: "https://4.test/", active: false, windowId: 20, index: 0 },
    { id: 5, title: "Att", url: "https://5.test/", active: false, windowId: 10, index: 3 },
    { id: 6, title: "Vanish", url: "https://6.test/", active: false, windowId: 30, index: 0 },
    { id: 7, title: "AnchorW30", url: "https://7.test/", active: false, windowId: 30, index: 1 },
  ],
  storage: {},
});
globalThis.WebSocket = FakeWebSocket;

await import("../../background.js");
await sleep(30);

let rpcId = 1;
async function callTool(socket, clientId, name, args) {
  const id = rpcId++;
  socket.receive({
    jsonrpc: "2.0",
    id,
    method: "tool.call",
    params: { name, arguments: args, clientId },
  });
  for (let i = 0; i < 40; i++) {
    const reply = socket.sent.find((m) => m.id === id);
    if (reply) return reply;
    await sleep(10);
  }
  throw new Error(`Timed out waiting for tool.call ${name} (id=${id})`);
}

async function openBridge() {
  const socket = FakeWebSocket.lastInstance;
  assert.ok(socket, "background did not open bridge socket");
  if (socket.readyState !== FakeWebSocket.OPEN) socket.open();
  await sleep(20);
  return socket;
}

test("oc:leases borrow_mint validates inputs and oc:leases list strips gen, closing secrets, and borrow.token", async () => {
  const socket = await openBridge();
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });

  const badTab = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: "nope", requesterClientId: "b" });
  assert.equal(badTab.ok, false);

  const badReq = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 2, requesterClientId: "   " });
  assert.equal(badReq.ok, false);

  const unleased = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 99, requesterClientId: "b" });
  assert.equal(unleased.ok, false);

  const minted = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 2, requesterClientId: "borrower-2" });
  assert.equal(minted.ok, true);
  assert.equal(minted.tabId, 2);
  assertNoSecrets(minted);

  const borrowed = await callTool(socket, "borrower-2", "tabs_lease", {
    action: "borrow",
    tabId: 2,
    grantId: minted.grant.grantId,
    windowId: 20,
    index: -1,
  });
  assert.equal(borrowed.result.data.movePerformed, true);

  const listed = await mock.sendRuntimeMessage({ type: "oc:leases", action: "list" });
  assert.equal(listed.ok, true);
  const row2 = listed.leases.find((l) => l.tabId === 2);
  assert.ok(row2?.borrow, "oc:leases list must include active borrow summary");
  assertNoSecrets(listed);

  const ret = await callTool(socket, "borrower-2", "tabs_lease", {
    action: "borrow_return",
    tabId: 2,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(ret.result.data.returned, true);
  assert.equal(ret.result.data.movePerformed, true);
});

test("async post-resolve Chrome move events are suppressed while immediate user move, standalone onAttached, and mid-return drag forfeit", async () => {
  const socket = await openBridge();
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });
  const minted = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 2, requesterClientId: "borrower-2" });

  // Simulate async Chrome IPC event delivery AFTER chrome.tabs.move resolves
  const realMove = mock.chrome.tabs.move;
  mock.chrome.tabs.move = async (id, props) => {
    const out = await realMove(id, props);
    setTimeout(() => {
      mock.emitTabDetached(id, { oldWindowId: 10, oldPosition: 1 });
      mock.emitTabAttached(id, { newWindowId: out.windowId, newPosition: out.index });
      mock.emitTabMoved(id, { windowId: out.windowId, fromIndex: 1, toIndex: out.index });
    }, 5);
    return out;
  };

  let borrowed;
  try {
    borrowed = await callTool(socket, "borrower-2", "tabs_lease", {
      action: "borrow",
      tabId: 2,
      grantId: minted.grant.grantId,
      windowId: 20,
      index: -1,
    });
  } finally {
    mock.chrome.tabs.move = realMove;
  }

  await sleep(30);
  const stateAfterAsyncIpc = await callTool(socket, "borrower-2", "tabs_lease", { action: "borrow_state", tabId: 2 });
  assert.equal(stateAfterAsyncIpc.result.data.active, true, "async self-move IPC events must not self-forfeit");
  assert.equal(stateAfterAsyncIpc.result.data.borrow.forfeited, null);

  // Genuine user move immediately forfeits
  mock.emitTabMoved(2, { windowId: 20, fromIndex: 1, toIndex: 0 });
  await sleep(20);
  const ret = await callTool(socket, "borrower-2", "tabs_lease", {
    action: "borrow_return",
    tabId: 2,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(ret.result.data.returned, false);
  assert.equal(ret.result.data.movedByUser, true);
  assert.equal(ret.result.data.movePerformed, false);

  // Standalone onAttached alone forfeits
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 5, ttlMs: 120_000 });
  const m5 = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 5, requesterClientId: "borrower-3" });
  const b5 = await callTool(socket, "borrower-3", "tabs_lease", {
    action: "borrow",
    tabId: 5,
    grantId: m5.grant.grantId,
    windowId: 20,
  });
  mock.emitTabAttached(5, { newWindowId: 10, newPosition: 0 });
  await sleep(20);
  const r5 = await callTool(socket, "borrower-3", "tabs_lease", {
    action: "borrow_return",
    tabId: 5,
    token: b5.result.data.borrow.token,
  });
  assert.equal(r5.result.data.returned, false);
  assert.equal(r5.result.data.movedByUser, true);
  assert.equal(r5.result.data.reason, "user_moved");

  // Mid-return user drag occurring during returnBorrow's chrome.tabs.query must abort restore move
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 6, ttlMs: 120_000 });
  const m6 = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 6, requesterClientId: "borrower-4" });
  const b6 = await callTool(socket, "borrower-4", "tabs_lease", {
    action: "borrow",
    tabId: 6,
    grantId: m6.grant.grantId,
    windowId: 20,
    index: -1,
  });

  const realQuery = mock.chrome.tabs.query;
  const movesBeforeMidRace = mock.calls.filter((c) => c.name === "tabs.move").length;
  mock.chrome.tabs.query = async (q) => {
    const res = await realQuery(q);
    mock.emitTabMoved(6, { windowId: 20, fromIndex: 2, toIndex: 0 });
    return res;
  };
  let r6;
  try {
    r6 = await callTool(socket, "borrower-4", "tabs_lease", {
      action: "borrow_return",
      tabId: 6,
      token: b6.result.data.borrow.token,
    });
  } finally {
    mock.chrome.tabs.query = realQuery;
  }
  assert.equal(r6.result.data.returned, false);
  assert.equal(r6.result.data.movedByUser, true);
  assert.equal(r6.result.data.movePerformed, false);
  assert.equal(mock.calls.filter((c) => c.name === "tabs.move").length, movesBeforeMidRace);
});

test("chrome.windows.onRemoved keeps moved borrowed tab alive and returnBorrow performs vanished-window fallback", async () => {
  const socket = await openBridge();
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 7, ttlMs: 120_000, mark: "handoff" });
  const m7 = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 7, requesterClientId: "borrower-5" });
  const b7 = await callTool(socket, "borrower-5", "tabs_lease", {
    action: "borrow",
    tabId: 7,
    grantId: m7.grant.grantId,
    windowId: 20,
    index: -1,
  });
  assert.equal(b7.result.data.movePerformed, true);

  mock.state.windows = mock.state.windows.filter((w) => w.id !== 30);
  mock.emitWindowRemoved(30);
  await sleep(20);

  const ret = await callTool(socket, "borrower-5", "tabs_lease", {
    action: "borrow_return",
    tabId: 7,
    token: b7.result.data.borrow.token,
  });
  assertNoSecrets(ret.result);
  assert.equal(ret.result.data.returned, false);
  assert.equal(ret.result.data.fallback, true);
  assert.equal(ret.result.data.windowGone, true);
  assert.equal(ret.result.data.createdReplacement, false);
  assert.equal(ret.result.data.reason, "window_gone");
  assert.equal((await mock.chrome.tabs.get(7)).windowId, 20);
});

test("oc:leases rejects boolean/non-positive tabIds, mid-windows.get drag beats window_gone, and tabs.onRemoved forwards removeInfo including cold-start deferral", async () => {
  const socket = await openBridge();

  // Bad tabId inputs on borrow_mint and release (boolean true, 0, -1, float)
  for (const badId of [true, 0, -1, 1.5, "", null]) {
    const rMint = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: badId, requesterClientId: "b" });
    assert.equal(rMint.ok, false, `borrow_mint must reject tabId=${String(badId)}`);
    const rRel = await mock.sendRuntimeMessage({ type: "oc:leases", action: "release", tabId: badId });
    assert.equal(rRel.ok, false, `release must reject tabId=${String(badId)}`);
  }

  // Mid-windows.get user drag during returnBorrow must report user_moved instead of window_gone even if orig window vanished
  mock.state.windows.push({ id: 40, focused: false });
  mock.state.tabs.push({ id: 8, title: "Win40Tab", url: "https://8.test/", active: false, windowId: 40, index: 0 });
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 8, ttlMs: 120_000 });
  const m8 = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 8, requesterClientId: "borrower-6" });
  const b8 = await callTool(socket, "borrower-6", "tabs_lease", {
    action: "borrow",
    tabId: 8,
    grantId: m8.grant.grantId,
    windowId: 20,
    index: -1,
  });
  const realWinGet = mock.chrome.windows.get;
  mock.chrome.windows.get = async (wid) => {
    if (Number(wid) === 40) {
      mock.emitTabMoved(8, { windowId: 20, fromIndex: 1, toIndex: 0 });
      throw new Error(`No window with id: ${wid}.`);
    }
    return realWinGet(wid);
  };
  let r8;
  try {
    r8 = await callTool(socket, "borrower-6", "tabs_lease", {
      action: "borrow_return",
      tabId: 8,
      token: b8.result.data.borrow.token,
    });
  } finally {
    mock.chrome.windows.get = realWinGet;
  }
  assert.equal(r8.result.data.movedByUser, true);
  assert.equal(r8.result.data.reason, "user_moved");

  // Direct TabLeases removeInfo forwarding + cold-start deferred onTabRemoved({ isWindowClosing: true, windowId })
  const { TabLeases } = await import("../../lib/leases.js");
  const warm = new TabLeases({ now: () => 50_000 });
  await warm.ensureLoaded();
  warm.lease(11, "owner-w", 60_000);
  const directOut = warm.onTabRemoved(11, { isWindowClosing: true, windowId: 77 });
  assert.equal(directOut.status, "closed");
  assert.deepEqual(directOut.removeInfo, { isWindowClosing: true, windowId: 77 });

  const coldSession = {
    "oc:leases:v1": {
      v: 2,
      leases: {
        12: { tabId: 12, clientId: "owner-c", createdAt: 1000, renewedAt: 1000, expiresAt: 120_000, ttlMs: 119_000, gen: "g12", closing: null },
      },
    },
  };
  const cold = new TabLeases({
    now: () => 50_000,
    area: {
      get: async () => coldSession,
      set: async () => {},
    },
  });
  const deferred = cold.onTabRemoved(12, { isWindowClosing: true, windowId: 88 });
  assert.equal(deferred.status, "not_ready");
  await cold.ensureLoaded();
  assert.equal(cold.record(12), null, "deferred onTabRemoved must drain and drop lease after hydration");

  // Real background.js chrome.tabs.onRemoved listener forwards { isWindowClosing, windowId }
  mock.state.tabs.push({ id: 9, title: "BgRemoved", url: "https://9.test/", active: false, windowId: 10, index: 4 });
  await callTool(socket, "owner-1", "tabs_lease", { action: "lease", tabId: 9, ttlMs: 120_000 });
  const m9 = await mock.sendRuntimeMessage({ type: "oc:leases", action: "borrow_mint", tabId: 9, requesterClientId: "borrower-9" });
  const b9 = await callTool(socket, "borrower-9", "tabs_lease", {
    action: "borrow",
    tabId: 9,
    grantId: m9.grant.grantId,
    windowId: 20,
  });
  assert.equal(b9.result.data.movePerformed, true);
  mock.emitTabRemoved(9, { isWindowClosing: true, windowId: 20 });
  await sleep(20);
  const afterBgRemove = await mock.sendRuntimeMessage({ type: "oc:leases", action: "list" });
  assert.equal(afterBgRemove.leases.some((l) => l.tabId === 9), false, "background onRemoved must drop lease");
  const state9 = await callTool(socket, "borrower-9", "tabs_lease", { action: "borrow_state", tabId: 9 });
  assert.equal(state9.result.data.borrowed, false);
});
