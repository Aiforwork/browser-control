import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

function clock(start = 20_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

function assertNoGenKeys(node, path = "root") {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => assertNoGenKeys(item, `${path}[${idx}]`));
    return;
  }
  for (const forbidden of ["gen", "leaseGen", "ownerGen"]) {
    assert.equal(Object.hasOwn(node, forbidden), false, `${path} must not contain ${forbidden}`);
    assert.equal(forbidden in node, false, `${path} must not inherit ${forbidden}`);
  }
  for (const [k, v] of Object.entries(node)) {
    assertNoGenKeys(v, `${path}.${k}`);
  }
}

function assertNoTokens(node, path = "root") {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    node.forEach((item, idx) => assertNoTokens(item, `${path}[${idx}]`));
    return;
  }
  assert.equal(Object.hasOwn(node, "token"), false, `${path} must not leak token`);
  for (const [k, v] of Object.entries(node)) {
    assertNoTokens(v, `${path}.${k}`);
  }
}

function makeWorld({ tabs, windows, startTime = 20_000 } = {}) {
  const mock = createChromeMock({ tabs, windows });
  const cdp = new CdpManager({ callTimeoutMs: 150 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const clockRef = clock(startTime);
  const leases = new TabLeases({ now: clockRef.now });
  const ctx = registerTools(rpc, cdp, {
    store,
    leases,
    getConfig: () => ({ allowRawCdp: true }),
  });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br15-wave3-fixture" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
  });
  rpc.onError = (error) => toWireError(error);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    waiter(msg);
  };

  async function call(clientId, name, args = {}) {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tool.call",
        params: { name, arguments: args, clientId },
      }),
    );
    return response;
  }

  return { mock, store, leases: ctx.leases, clock: clockRef, call };
}

test("cross-window borrow moves tab, redacts secrets on list/status, refuses borrow_mint without ownerGen, and restores between neighbours", async () => {
  const { mock, leases, call } = makeWorld({
    windows: [
      { id: 10, focused: true },
      { id: 20, focused: false },
    ],
    tabs: [
      { id: 1, title: "Left", url: "https://left.test/", active: false, windowId: 10, index: 0 },
      { id: 2, title: "Target", url: "https://target.test/", active: false, windowId: 10, index: 1 },
      { id: 3, title: "Right", url: "https://right.test/", active: false, windowId: 10, index: 2 },
      { id: 4, title: "Win20", url: "https://win20.test/", active: false, windowId: 20, index: 0 },
    ],
  });

  const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });
  const ownerGen = leased.result.data.leaseGen;
  assert.equal(typeof ownerGen, "string");

  // Remote caller omitting ownerGen must fail closed instead of auto-filling cur.gen
  const unauthMint = await call("attacker-c", "tabs_lease", {
    action: "borrow_mint",
    tabId: 2,
    requesterClientId: "attacker-c",
  });
  assert.equal(unauthMint.error.data.code, "E_CONFIRM_REQUIRED");
  assert.equal(unauthMint.error.data.details.reason, "owner_gen_required");

  const minted = await call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 2,
    requesterClientId: "borrower-b",
    ownerGen,
  });
  assertNoGenKeys(minted.result);

  // Forged caller args.original must be ignored when moving on borrow
  const borrowed = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 2,
    grantId: minted.result.data.grant.grantId,
    original: { windowId: 20, index: 0, prevTabId: 4, nextTabId: null },
    windowId: 20,
    index: -1,
  });
  assertNoGenKeys(borrowed.result);
  assert.equal(borrowed.result.data.ok, true);
  assert.equal(borrowed.result.data.movePerformed, true);
  assert.equal(borrowed.result.data.borrow.original.windowId, 10);
  assert.equal(borrowed.result.data.windowId, 20);
  assert.equal(borrowed.result.data.index, 1);

  // Both tabs_lease action=list and status must succeed, include borrow summary, and strip gen and borrow.token
  const listed = await call("attacker-c", "tabs_lease", { action: "list" });
  assert.equal(listed.error, undefined);
  assert.ok(listed.result.data.leases.some((l) => l.tabId === 2 && l.borrow?.clientId === "borrower-b"));
  assertNoGenKeys(listed.result);
  assertNoTokens(listed.result);
  const statusRes = await call("attacker-c", "status", {});
  assert.equal(statusRes.error, undefined);
  assert.ok(statusRes.result.data.leases.some((l) => l.tabId === 2 && l.borrow?.clientId === "borrower-b"));
  assertNoGenKeys(statusRes.result);
  assertNoTokens(statusRes.result);

  const ret = await call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 2,
    token: borrowed.result.data.borrow.token,
  });
  assertNoGenKeys(ret.result);
  assert.equal(ret.result.data.returned, true);
  assert.equal(ret.result.data.movePerformed, true);
  assert.equal(ret.result.data.windowId, 10);
  assert.equal(ret.result.data.index, 1);

  assert.deepEqual((await mock.chrome.tabs.query({ windowId: 10 })).map((t) => t.id), [1, 2, 3]);
  assert.equal(leases.record(2).gen, ownerGen);
  assert.equal(mock.calls.filter((c) => c.name === "windows.update").length, 0);
  assert.equal(mock.calls.filter((c) => c.name === "tabs.update").length, 0);
});

test("neighbour-anchored restore handles left-to-right same-window move, closed left/right siblings, and singleton window auto-close fallback", async () => {
  // Subcase A: left-to-right same-window move ([1,2,3,4] -> move tab 1 to end -> restore to 0)
  {
    const { mock, call } = makeWorld({
      windows: [{ id: 10, focused: true }],
      tabs: [
        { id: 1, title: "First", url: "https://1.test/", windowId: 10, index: 0 },
        { id: 2, title: "Second", url: "https://2.test/", windowId: 10, index: 1 },
        { id: 3, title: "Third", url: "https://3.test/", windowId: 10, index: 2 },
        { id: 4, title: "Fourth", url: "https://4.test/", windowId: 10, index: 3 },
      ],
    });
    const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 1, ttlMs: 120_000 });
    const mint = await call("host-ui", "tabs_lease", {
      action: "borrow_mint",
      tabId: 1,
      requesterClientId: "borrower-b",
      ownerGen: leased.result.data.leaseGen,
    });
    const b = await call("borrower-b", "tabs_lease", {
      action: "borrow",
      tabId: 1,
      grantId: mint.result.data.grant.grantId,
      index: -1,
    });
    assert.deepEqual((await mock.chrome.tabs.query({ windowId: 10 })).map((t) => t.id), [2, 3, 4, 1]);

    const ret = await call("borrower-b", "tabs_lease", {
      action: "borrow_return",
      tabId: 1,
      token: b.result.data.borrow.token,
    });
    assert.equal(ret.result.data.returned, true);
    assert.equal(ret.result.data.movePerformed, true);
    assert.deepEqual((await mock.chrome.tabs.query({ windowId: 10 })).map((t) => t.id), [1, 2, 3, 4]);
  }

  // Subcase B: left sibling (1) closed -> anchor before right sibling (3)
  {
    const { mock, call } = makeWorld({
      windows: [{ id: 10, focused: true }],
      tabs: [
        { id: 1, title: "L", url: "https://1.test/", windowId: 10, index: 0 },
        { id: 2, title: "M", url: "https://2.test/", windowId: 10, index: 1 },
        { id: 3, title: "R1", url: "https://3.test/", windowId: 10, index: 2 },
        { id: 4, title: "R2", url: "https://4.test/", windowId: 10, index: 3 },
      ],
    });
    const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });
    const mint = await call("host-ui", "tabs_lease", {
      action: "borrow_mint",
      tabId: 2,
      requesterClientId: "borrower-b",
      ownerGen: leased.result.data.leaseGen,
    });
    const b = await call("borrower-b", "tabs_lease", {
      action: "borrow",
      tabId: 2,
      grantId: mint.result.data.grant.grantId,
      index: -1,
    });
    mock.state.tabs = mock.state.tabs.filter((t) => t.id !== 1);
    mock.state.tabs.forEach((t, i) => (t.index = i));

    const ret = await call("borrower-b", "tabs_lease", {
      action: "borrow_return",
      tabId: 2,
      token: b.result.data.borrow.token,
    });
    assert.equal(ret.result.data.returned, true);
    assert.deepEqual((await mock.chrome.tabs.query({ windowId: 10 })).map((t) => t.id), [2, 3, 4]);
  }

  // Subcase C: singleton window closes automatically on cross-window borrow -> window_gone fallback keeps tab alive
  {
    const { mock, leases, call } = makeWorld({
      windows: [
        { id: 10, focused: true },
        { id: 20, focused: false },
      ],
      tabs: [
        { id: 5, title: "Solo", url: "https://5.test/", windowId: 10, index: 0 },
        { id: 6, title: "Other", url: "https://6.test/", windowId: 20, index: 0 },
      ],
    });
    const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 5, ttlMs: 120_000 });
    const gen5 = leased.result.data.leaseGen;
    const mint = await call("host-ui", "tabs_lease", {
      action: "borrow_mint",
      tabId: 5,
      requesterClientId: "borrower-b",
      ownerGen: gen5,
    });
    const b = await call("borrower-b", "tabs_lease", {
      action: "borrow",
      tabId: 5,
      grantId: mint.result.data.grant.grantId,
      windowId: 20,
    });
    const ret = await call("borrower-b", "tabs_lease", {
      action: "borrow_return",
      tabId: 5,
      token: b.result.data.borrow.token,
    });
    assert.equal(ret.result.data.returned, false);
    assert.equal(ret.result.data.windowGone, true);
    assert.equal(ret.result.data.fallback, true);
    assert.equal(ret.result.data.createdReplacement, false);
    assert.equal((await mock.chrome.tabs.get(5)).windowId, 20);
    assert.equal(leases.record(5).gen, gen5);
  }
});

test("both neighbours gone yields position_unknown even when tab still occupies same numeric index", async () => {
  const { mock, leases, call } = makeWorld({
    windows: [{ id: 10, focused: true }],
    tabs: [
      { id: 1, title: "Left", url: "https://1.test/", windowId: 10, index: 0 },
      { id: 2, title: "Target", url: "https://2.test/", windowId: 10, index: 1 },
      { id: 3, title: "Right", url: "https://3.test/", windowId: 10, index: 2 },
      { id: 9, title: "Unrelated", url: "https://9.test/", windowId: 10, index: 3 },
    ],
  });

  const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });
  const initialGen = leased.result.data.leaseGen;
  const mint = await call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 2,
    requesterClientId: "borrower-b",
    ownerGen: initialGen,
  });
  // Borrow moves tab 2 to index 3 ([1, 3, 9, 2]), then siblings 1 & 3 close leaving [9(0), 2(1)] -> tab 2 happens to be at original index 1 again!
  const borrowed = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 2,
    grantId: mint.result.data.grant.grantId,
    index: -1,
  });
  mock.state.tabs = mock.state.tabs.filter((t) => t.id !== 1 && t.id !== 3);
  mock.state.tabs.forEach((t, i) => (t.index = i));
  assert.equal((await mock.chrome.tabs.get(2)).index, 1);

  const ret = await call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 2,
    token: borrowed.result.data.borrow.token,
  });
  assertNoGenKeys(ret.result);
  assert.equal(ret.result.data.returned, false);
  assert.equal(ret.result.data.movePerformed, false);
  assert.equal(ret.result.data.reason, "position_unknown");
  assert.equal(leases.record(2).gen, initialGen);
});

test("concurrent borrow calls with same grantId cannot replay across chrome awaits", async () => {
  const { mock, call } = makeWorld({
    windows: [
      { id: 10, focused: true },
      { id: 20, focused: false },
    ],
    tabs: [
      { id: 2, title: "Target", url: "https://2.test/", windowId: 10, index: 0 },
      { id: 4, title: "Win20", url: "https://4.test/", windowId: 20, index: 0 },
    ],
  });
  const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });
  const mint = await call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 2,
    requesterClientId: "borrower-b",
    ownerGen: leased.result.data.leaseGen,
  });

  const [r1, r2] = await Promise.all([
    call("borrower-b", "tabs_lease", { action: "borrow", tabId: 2, grantId: mint.result.data.grant.grantId, windowId: 20 }),
    call("borrower-b", "tabs_lease", { action: "borrow", tabId: 2, grantId: mint.result.data.grant.grantId, windowId: 20 }),
  ]);
  const successes = [r1, r2].filter((r) => !r.error);
  const failures = [r1, r2].filter((r) => r.error);
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  assert.equal(mock.calls.filter((c) => c.name === "tabs.move").length, 1);
});

test("vanished original window triggers safe fallback while transient windows.get error rethrows instead of falling back", async () => {
  const { mock, store, leases, call } = makeWorld({
    windows: [
      { id: 10, focused: true },
      { id: 20, focused: false },
    ],
    tabs: [
      { id: 1, title: "Left", url: "https://1.test/", windowId: 10, index: 0 },
      { id: 2, title: "Target", url: "https://2.test/", windowId: 10, index: 1 },
      { id: 4, title: "Win20", url: "https://4.test/", windowId: 20, index: 0 },
    ],
  });

  const leased = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000, mark: "deliverable" });
  const snap = store.set("owner-a", 2, { url: "https://2.test/", entries: [{ role: "button", name: "Pay" }] });
  const initialGen = leased.result.data.leaseGen;
  const mint = await call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 2,
    requesterClientId: "borrower-b",
    ownerGen: initialGen,
  });
  const borrowed = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 2,
    grantId: mint.result.data.grant.grantId,
    windowId: 20,
    index: -1,
  });

  // Transient transport error on windows.get must NOT falsely trigger window_gone
  const origWinGet = mock.chrome.windows.get;
  mock.chrome.windows.get = async () => {
    throw new Error("Extension receiving end disconnected");
  };
  const transient = await call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 2,
    token: borrowed.result.data.borrow.token,
  });
  assert.ok(transient.error, "transient error must reject instead of falsely returning window_gone");
  assert.ok(leases.borrowState(2), "borrow must remain intact after transient error");
  mock.chrome.windows.get = origWinGet;

  // Canonical window absence removes window 10
  mock.state.windows = mock.state.windows.filter((w) => w.id !== 10);
  mock.state.tabs = mock.state.tabs.filter((t) => t.windowId !== 10);
  const ret = await call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 2,
    token: borrowed.result.data.borrow.token,
  });
  assertNoGenKeys(ret.result);
  assert.equal(ret.result.data.returned, false);
  assert.equal(ret.result.data.fallback, true);
  assert.equal(ret.result.data.windowGone, true);
  assert.equal(ret.result.data.createdReplacement, false);
  assert.equal(ret.result.data.reason, "window_gone");
  assert.equal((await mock.chrome.tabs.get(2)).windowId, 20);
  assert.equal(leases.record(2).gen, initialGen);
  assert.equal(leases.record(2).mark, "deliverable");
  assert.equal(store.get("owner-a", 2)?.generation, snap.generation);
  assert.equal(mock.calls.filter((c) => c.name === "tabs.create").length, 0);
  assert.equal(mock.calls.filter((c) => c.name === "tabs.remove").length, 0);
});

test("out-of-scope guards, invalid negative index, incognito target window, cleanup protection, and expiry forfeit immutability", async () => {
  const { mock, leases, clock: clk, call } = makeWorld({
    windows: [
      { id: 10, focused: true },
      { id: 20, focused: false },
      { id: 30, focused: false, incognito: true },
    ],
    tabs: [
      { id: 11, title: "Pinned", url: "https://11.test/", windowId: 10, index: 0, pinned: true },
      { id: 12, title: "Incog", url: "https://12.test/", windowId: 10, index: 1, incognito: true },
      { id: 13, title: "Grouped", url: "https://13.test/", windowId: 10, index: 2, groupId: 7 },
      { id: 14, title: "Ephemeral", url: "https://14.test/", windowId: 10, index: 3, groupId: -1 },
    ],
  });

  for (const [tabId, reason] of [
    [11, "tab_pinned"],
    [12, "tab_incognito"],
    [13, "tab_grouped"],
  ]) {
    const l = await call("owner-a", "tabs_lease", { action: "lease", tabId, ttlMs: 120_000 });
    const mint = await call("host-ui", "tabs_lease", {
      action: "borrow_mint",
      tabId,
      requesterClientId: "borrower-b",
      ownerGen: l.result.data.leaseGen,
    });
    const res = await call("borrower-b", "tabs_lease", {
      action: "borrow",
      tabId,
      grantId: mint.result.data.grant.grantId,
      windowId: 20,
    });
    assert.equal(res.error.data.code, "E_TAB_LEASED");
    assert.equal(res.error.data.details.reason, reason);
  }

  const l14 = await call("owner-a", "tabs_lease", { action: "lease", tabId: 14, ttlMs: 120_000, mark: "ephemeral" });
  const m14 = await call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 14,
    requesterClientId: "borrower-b",
    ownerGen: l14.result.data.leaseGen,
  });

  const negIdx = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 14,
    grantId: m14.result.data.grant.grantId,
    index: -2,
  });
  assert.equal(negIdx.error.data.code, "E_BAD_ARGS");

  const incogWin = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 14,
    grantId: m14.result.data.grant.grantId,
    windowId: 30,
  });
  assert.equal(incogWin.error.data.code, "E_TAB_LEASED");
  assert.equal(incogWin.error.data.details.reason, "target_window_incognito");

  const borrowed = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 14,
    grantId: m14.result.data.grant.grantId,
    windowId: 20,
  });
  assert.equal(borrowed.result.data.movePerformed, true);

  // Ephemeral cleanup by owner must keep tab while actively borrowed
  const cleaned = await call("owner-a", "tabs_lease", { action: "cleanup" });
  assert.equal(cleaned.result.data.closed.includes(14), false);
  assert.equal(cleaned.result.data.kept.includes(14), true);

  // Advance past borrow expiry, then call markBorrowMoved -> must preserve borrow_expired instead of overwriting with user_moved
  clk.advance(40_000);
  const afterExpiredMove = leases.markBorrowMoved(14, "user_moved");
  assert.equal(afterExpiredMove.forfeited.reason, "borrow_expired");
  const expiredRet = await call("borrower-b", "tabs_lease", {
    action: "borrow_return",
    tabId: 14,
    token: borrowed.result.data.borrow.token,
  });
  assert.equal(expiredRet.error.data.code, "E_TAB_LEASED");
  assert.equal(expiredRet.error.data.details.reason, "borrow_expired");
  assert.equal(mock.calls.filter((c) => c.name === "tabs.move").length, 1);
});

test("borrow rejects active tab, non-normal source/target windows, bad index, move_refused_by_browser, transient query error, and mid-move lease loss", async () => {
  const world = makeWorld({
    windows: [
      { id: 10, focused: true, type: "normal" },
      { id: 20, focused: false, type: "normal" },
      { id: 40, focused: false, type: "popup" },
    ],
    tabs: [
      { id: 1, title: "ActiveTab", url: "https://1.test/", active: true, windowId: 10, index: 0 },
      { id: 2, title: "BgTab", url: "https://2.test/", active: false, windowId: 10, index: 1 },
      { id: 3, title: "InPlace", url: "https://3.test/", active: false, windowId: 10, index: 2 },
      { id: 4, title: "OtherWin", url: "https://4.test/", active: false, windowId: 20, index: 0 },
      { id: 5, title: "PopupTab", url: "https://5.test/", active: false, windowId: 40, index: 0 },
    ],
  });
  const { mock, leases, call } = world;

  // Active/focused tab rejected with tab_active
  const l1 = await call("owner-a", "tabs_lease", { action: "lease", tabId: 1, ttlMs: 120_000 });
  const m1 = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 1, requesterClientId: "b", ownerGen: l1.result.data.leaseGen });
  const rActive = await call("b", "tabs_lease", { action: "borrow", tabId: 1, grantId: m1.result.data.grant.grantId, move: true });
  assert.equal(rActive.error.data.code, "E_TAB_LEASED");
  assert.equal(rActive.error.data.details.reason, "tab_active");
  assert.equal(rActive.error.data.details.focused, true);

  // Non-normal source window rejected
  const l5 = await call("owner-a", "tabs_lease", { action: "lease", tabId: 5, ttlMs: 120_000 });
  const m5 = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 5, requesterClientId: "b", ownerGen: l5.result.data.leaseGen });
  const rPopupSrc = await call("b", "tabs_lease", { action: "borrow", tabId: 5, grantId: m5.result.data.grant.grantId, windowId: 20 });
  assert.equal(rPopupSrc.error.data.code, "E_TAB_LEASED");
  assert.equal(rPopupSrc.error.data.details.reason, "source_window_not_normal");

  // Target popup window, bad index values, and move_refused_by_browser
  const l2 = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000 });
  const m2 = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 2, requesterClientId: "b", ownerGen: l2.result.data.leaseGen });
  const g2 = m2.result.data.grant.grantId;

  const rPopupDst = await call("b", "tabs_lease", { action: "borrow", tabId: 2, grantId: g2, windowId: 40 });
  assert.equal(rPopupDst.error.data.code, "E_TAB_LEASED");
  assert.equal(rPopupDst.error.data.details.reason, "target_window_not_normal");

  for (const badIdx of [null, "", false]) {
    const res = await call("b", "tabs_lease", { action: "borrow", tabId: 2, grantId: g2, index: badIdx });
    assert.equal(res.error.data.code, "E_BAD_ARGS");
  }

  // move: true without windowId or index still performs move (same window end) & records original
  const movedOnly = await call("b", "tabs_lease", { action: "borrow", tabId: 2, grantId: g2, move: true });
  assert.equal(movedOnly.result.data.movePerformed, true);
  assert.equal(movedOnly.result.data.windowId, 10);

  // Returning when tab is manually moved back to its computed targetIndex -> already_in_place fast path (0 extra moves)
  // First swap order cleanly via mock state or test already-in-place with a fresh borrow where move:true left index unchanged!
  const ret1 = await call("b", "tabs_lease", { action: "borrow_return", tabId: 2, token: movedOnly.result.data.borrow.token });
  assert.equal(ret1.result.data.returned, true);

  // Borrow with move:true on last tab of window (tab 3) -> stays at same index -> returnBorrow takes fast path (movePerformed:false)
  const l3 = await call("owner-a", "tabs_lease", { action: "lease", tabId: 3, ttlMs: 120_000 });
  const m3 = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 3, requesterClientId: "b", ownerGen: l3.result.data.leaseGen });
  const b3 = await call("b", "tabs_lease", { action: "borrow", tabId: 3, grantId: m3.result.data.grant.grantId, move: true });
  assert.equal(b3.result.data.movePerformed, true);
  const movesBeforeFastReturn = mock.calls.filter((c) => c.name === "tabs.move").length;
  const r3 = await call("b", "tabs_lease", { action: "borrow_return", tabId: 3, token: b3.result.data.borrow.token });
  assert.equal(r3.result.data.returned, true);
  assert.equal(r3.result.data.movePerformed, false);
  assert.equal(mock.calls.filter((c) => c.name === "tabs.move").length, movesBeforeFastReturn);

  // move_refused_by_browser during borrow()
  const m2Refuse = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 2, requesterClientId: "b", ownerGen: l2.result.data.leaseGen });
  mock.setTabMoveError("Tabs cannot be edited right now (user may be dragging a tab)");
  try {
    const refused = await call("b", "tabs_lease", { action: "borrow", tabId: 2, grantId: m2Refuse.result.data.grant.grantId, windowId: 20 });
    assert.equal(refused.error.data.code, "E_TAB_LEASED");
    assert.equal(refused.error.data.details.reason, "move_refused_by_browser");
  } finally {
    mock.setTabMoveError(null);
  }

  // Transient chrome.tabs.query error in returnBorrow() must rethrow instead of reporting position_unknown
  const m2Q = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 2, requesterClientId: "b", ownerGen: l2.result.data.leaseGen });
  const b2Q = await call("b", "tabs_lease", { action: "borrow", tabId: 2, grantId: m2Q.result.data.grant.grantId, windowId: 20 });
  const realQuery = mock.chrome.tabs.query;
  mock.chrome.tabs.query = async () => {
    throw new Error("IPC transport disconnected");
  };
  let qErr;
  try {
    qErr = await call("b", "tabs_lease", { action: "borrow_return", tabId: 2, token: b2Q.result.data.borrow.token });
  } finally {
    mock.chrome.tabs.query = realQuery;
  }
  assert.ok(qErr.error, "transient tabs.query error must rethrow");
  assert.notEqual(qErr.error.data.details?.reason, "position_unknown");
  const r2Ok = await call("b", "tabs_lease", { action: "borrow_return", tabId: 2, token: b2Q.result.data.borrow.token });
  assert.equal(r2Ok.result.data.returned, true);

  // Lease released/tab removed mid-_runOwnMove must fail closed with lease_changed and leave no orphan borrow
  const m2Mid = await call("host-ui", "tabs_lease", { action: "borrow_mint", tabId: 2, requesterClientId: "b", ownerGen: l2.result.data.leaseGen });
  const realMove = mock.chrome.tabs.move;
  mock.chrome.tabs.move = async (id, props) => {
    const out = await realMove(id, props);
    leases.release(2, "owner-a");
    return out;
  };
  let midErr;
  try {
    midErr = await call("b", "tabs_lease", { action: "borrow", tabId: 2, grantId: m2Mid.result.data.grant.grantId, windowId: 20 });
  } finally {
    mock.chrome.tabs.move = realMove;
  }
  assert.equal(midErr.error.data.code, "E_TAB_LEASED");
  assert.equal(midErr.error.data.details.reason, "lease_changed");
  assert.equal(leases.borrowState(2), null);
});

test("runtime dispatch gating: borrower operates tab, owner keeps readOnly and loses mutating dispatch until return", async () => {
  const { leases, call } = makeWorld({
    windows: [
      { id: 10, focused: true, type: "normal" },
      { id: 20, focused: false, type: "normal" },
    ],
    tabs: [
      { id: 1, title: "Left", url: "https://left.test/", active: true, windowId: 10, index: 0 },
      { id: 2, title: "Target", url: "https://target.test/", active: false, windowId: 10, index: 1 },
      { id: 3, title: "Target", url: "https://target.test/", active: false, windowId: 10, index: 2 },
    ],
  });

  const lease2 = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000, mark: "handoff" });
  const mint2 = await call("host-ui", "tabs_lease", {
    action: "borrow_mint",
    tabId: 2,
    requesterClientId: "borrower-b",
    ownerGen: lease2.result.data.leaseGen,
  });
  const borrowed = await call("borrower-b", "tabs_lease", {
    action: "borrow",
    tabId: 2,
    grantId: mint2.result.data.grant.grantId,
    windowId: 20,
  });
  assert.equal(borrowed.result.data.movePerformed, true);

  // Owner mutating tabs_lease action=lease during active borrow is blocked; direct _leaseNow redacts borrow.token
  const renewed = await call("owner-a", "tabs_lease", { action: "lease", tabId: 2, ttlMs: 120_000, mark: "handoff" });
  assert.equal(renewed.error.data.code, "E_TAB_LEASED");
  assert.equal(renewed.error.data.details.reason, "borrowed");
  const directRenew = leases.lease(2, "owner-a", 120_000, { mark: "handoff" });
  assert.ok(directRenew.borrow?.clientId === "borrower-b", "direct _leaseNow must preserve active borrow");
  assertNoTokens(directRenew);

  // Stranger refused on both read-only and mutating dispatch
  const strangerRead = await call("stranger-c", "console_messages", { tabId: 2 });
  assert.equal(strangerRead.error.data.code, "E_TAB_LEASED");
  const strangerMut = await call("stranger-c", "tabs_activate", { tabId: 2 });
  assert.equal(strangerMut.error.data.code, "E_TAB_LEASED");

  // Owner keeps readOnly tools (console_messages), refused on mutating tools (tabs_activate, tabs_close, click)
  const ownerRead = await call("owner-a", "console_messages", { tabId: 2 });
  assert.equal(ownerRead.error, undefined);
  for (const mutCall of [
    ["tabs_activate", { tabId: 2 }],
    ["tabs_close", { tabId: 2 }],
    ["click", { tabId: 2, ref: "e1" }],
  ]) {
    const blocked = await call("owner-a", mutCall[0], mutCall[1]);
    assert.equal(blocked.error.data.code, "E_TAB_LEASED", `owner ${mutCall[0]} must be blocked during borrow`);
    assert.equal(blocked.error.data.details.reason, "borrowed");
  }

  // Borrower allowed on readOnly and mutating tools (passed past o(args) lease check; click reaches ref/ax, not E_TAB_LEASED)
  const borrowerRead = await call("borrower-b", "console_messages", { tabId: 2 });
  assert.equal(borrowerRead.error, undefined);
  const borrowerAct = await call("borrower-b", "tabs_activate", { tabId: 2 });
  assert.equal(borrowerAct.error, undefined);
  const borrowerClick = await call("borrower-b", "click", { tabId: 2, ref: "e999" });
  assert.notEqual(borrowerClick.error?.data?.code, "E_TAB_LEASED");
  // Borrower cannot close the borrowed tab
  const borrowerClose = await call("borrower-b", "tabs_close", { tabId: 2 });
  assert.equal(borrowerClose.error.data.code, "E_TAB_LEASED");

  // cleanup_duplicates must keep actively borrowed tab 2 even though url matches tab 3
  await call("owner-a", "tabs_lease", { action: "lease", tabId: 3, ttlMs: 120_000 });
  const dedup = await call("owner-a", "tabs_lease", { action: "cleanup_duplicates" });
  assert.equal(dedup.result.data.kept.includes(2), true);
  assert.equal(dedup.result.data.closed.includes(2), false);

  // Return borrow -> owner regains mutating dispatch, borrower loses access
  const ret = await call("borrower-b", "tabs_lease", { action: "borrow_return", tabId: 2, token: borrowed.result.data.borrow.token });
  assert.equal(ret.result.data.returned, true);
  const ownerPost = await call("owner-a", "tabs_activate", { tabId: 2 });
  assert.equal(ownerPost.error, undefined);
  const borrowerPost = await call("borrower-b", "console_messages", { tabId: 2 });
  assert.equal(borrowerPost.error.data.code, "E_TAB_LEASED");
});
