import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";

function setup(handler = () => ({}), { autoDismissDialogs = false } = {}) {
  const mock = createChromeMock({ cdp: handler });
  const cdp = new CdpManager({ autoDismissDialogs, callTimeoutMs: 80 });
  cdp.init();
  return { mock, cdp };
}

test("attaches once and reuses the session", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  await cdp.ensureAttached(1);
  assert.equal(mock.callsOf("debugger.attach").length, 1);
});

test("concurrent ensureAttached on the same tab is single-flight", async () => {
  const { mock, cdp } = setup();
  await Promise.all(Array.from({ length: 6 }, () => cdp.ensureAttached(1)));
  assert.equal(mock.callsOf("debugger.attach").length, 1, "only one attach for 6 callers");
});

test("recovers from a stale self-attachment by detaching and retrying", async () => {
  const mock = createChromeMock();
  // Gia lap: Chrome van giu debugger cu sau khi service worker restart.
  mock.state.attached.add(1);
  const cdp = new CdpManager({ callTimeoutMs: 80 });
  cdp.init();
  await cdp.ensureAttached(1);
  assert.equal(mock.callsOf("debugger.attach").length, 2);
  assert.equal(mock.callsOf("debugger.detach").length, 1);
});

test("enables only Page, DOM and flat sessions after attach (lazy domains)", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  const calls = mock.callsOf("debugger.sendCommand");
  const methods = calls.map((c) => c.args[1]);
  // HUMAN-V2: Runtime/Log/Network are enabled on demand by the console/network
  // tools, not on every attach. See test/unit/cdp-surface.test.mjs.
  assert.deepEqual(methods.filter((m) => m.endsWith(".enable")), ["Page.enable", "DOM.enable"]);
  assert.equal(methods.includes("Emulation.setFocusEmulationEnabled"), false);
  assert.equal(methods.includes("Page.setWebLifecycleState"), false);
  const auto = calls.find((c) => c.args[1] === "Target.setAutoAttach");
  assert.ok(auto, "must enable OOPIF auto-attach");
  assert.equal(auto.args[2].flatten, true);
  assert.equal(auto.args[2].autoAttach, true);
});

test("registers a child iframe target and routes commands with its sessionId", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "SESS-1",
    targetInfo: { type: "iframe", url: "https://frame.test/", targetId: "T1" },
    waitingForDebugger: false,
  });
  const frames = cdp.listFrames(1);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].alias, "f1");
  assert.equal(frames[0].sessionId, "SESS-1");
  assert.equal(cdp.frameSession(1, "f1").url, "https://frame.test/");

  await cdp.send(1, "Runtime.evaluate", { expression: "1" }, { sessionId: "SESS-1" });
  const call = mock.callsOf("debugger.sendCommand").find((c) => c.args[1] === "Runtime.evaluate" && c.args[0].sessionId);
  assert.ok(call, "child command must carry sessionId");
  assert.equal(call.args[0].sessionId, "SESS-1");
});

test("Input.* is not internally re-sent after a detach", async () => {
  let inputCalls = 0;
  const { cdp } = setup((_tab, method) => {
    if (method === "Input.dispatchMouseEvent") {
      inputCalls++;
      throw new Error("Debugger is not attached to the tab.");
    }
    return {};
  });
  await cdp.ensureAttached(1);
  await assert.rejects(
    () => cdp.send(1, "Input.dispatchMouseEvent", { type: "mousePressed" }),
    (e) => e.code === "E_DEBUGGER_BUSY",
  );
  assert.equal(inputCalls, 1, "Input.* must be left to withRetry, not transport retry");
});

test("detached child target removes the frame alias", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "SESS-2",
    targetInfo: { type: "iframe", url: "https://frame.test/", targetId: "T2" },
  });
  mock.emitDebuggerEvent(1, "Target.detachedFromTarget", { sessionId: "SESS-2" });
  assert.equal(cdp.listFrames(1).length, 0);
});

test("dialog opening is recorded and blocks actions with E_DIALOG_OPEN", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.javascriptDialogOpening", { type: "confirm", message: "Sure?" });
  assert.equal(cdp.getDialog(1).type, "confirm");
  assert.throws(
    () => cdp.assertNoDialog(1),
    (e) => e.code === "E_DIALOG_OPEN" && /handle_dialog/.test(e.hint),
  );
  await cdp.handleDialog(1, { accept: false });
  assert.equal(cdp.getDialog(1), null);
  assert.doesNotThrow(() => cdp.assertNoDialog(1));
});

test("autoDismissDialogs accepts immediately", async () => {
  const { mock, cdp } = setup(() => ({}), { autoDismissDialogs: true });
  await cdp.ensureAttached(1);
  mock.calls.length = 0;
  mock.emitDebuggerEvent(1, "Page.javascriptDialogOpening", { type: "alert", message: "hi" });
  await new Promise((r) => setTimeout(r, 10));
  const handled = mock.callsOf("debugger.sendCommand").find((c) => c.args[1] === "Page.handleJavaScriptDialog");
  assert.ok(handled, "did not auto-handle");
  assert.equal(handled.args[2].accept, true);
});

test("dialog closed event clears state", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.javascriptDialogOpening", { type: "alert", message: "hi" });
  mock.emitDebuggerEvent(1, "Page.javascriptDialogClosed", {});
  assert.equal(cdp.getDialog(1), null);
});

test("main-frame navigation bumps epoch, iframe navigation does not", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  assert.equal(cdp.pageEpoch(1), 0);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "child", parentId: "root" } });
  assert.equal(cdp.pageEpoch(1), 0);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "root" } });
  assert.equal(cdp.pageEpoch(1), 1);
});

test("main-frame navigation clears dialogs and network buffer", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  cdp.pushRequest(1, { requestId: "r1", method: "GET", url: "https://a.test/x" });
  mock.emitDebuggerEvent(1, "Page.javascriptDialogOpening", { type: "alert", message: "x" });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "root" } });
  assert.equal(cdp.getRequests(1).length, 0);
  assert.equal(cdp.getDialog(1), null);
});

test("CDP command timeout surfaces E_CDP_TIMEOUT", async () => {
  const { cdp } = setup((_t, method) => (method === "Runtime.evaluate" ? new Promise(() => {}) : {}));
  await cdp.ensureAttached(1);
  await assert.rejects(
    () => cdp.send(1, "Runtime.evaluate", {}),
    (e) => e.code === "E_CDP_TIMEOUT",
  );
});

test("a dialog opening mid-command turns the timeout into E_DIALOG_OPEN", async () => {
  const { mock, cdp } = setup((_t, method) => (method === "Runtime.evaluate" ? new Promise(() => {}) : {}));
  await cdp.ensureAttached(1);
  // Dialog mo sau khi lenh da gui -> renderer treo, sendCommand khong tra loi.
  mock.emitDebuggerEvent(1, "Page.javascriptDialogOpening", { type: "alert", message: "mid-command" });
  await assert.rejects(
    () => cdp.send(1, "Runtime.evaluate", {}),
    (e) => e.code === "E_DIALOG_OPEN" && /handle_dialog/.test(e.hint),
  );
});

test("tab removed disposes all per-tab state", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  cdp.pushConsole(1, "log", "hello");
  cdp.pushRequest(1, { requestId: "r", method: "GET", url: "https://a.test/" });
  mock.emitTabRemoved(1);
  assert.equal(cdp.getConsole(1).length, 0);
  assert.equal(cdp.getRequests(1).length, 0);
  assert.equal(cdp.sessions.has(1), false);
});

test("network responses are correlated by requestId, not URL", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Network.requestWillBeSent", {
    requestId: "a",
    request: { method: "GET", url: "https://api.test/data" },
  });
  mock.emitDebuggerEvent(1, "Network.requestWillBeSent", {
    requestId: "b",
    request: { method: "POST", url: "https://api.test/data" },
  });
  mock.emitDebuggerEvent(1, "Network.responseReceived", { requestId: "b", response: { status: 500, url: "https://api.test/data" } });
  const reqs = cdp.getRequests(1);
  assert.equal(reqs.find((r) => r.requestId === "a").status, undefined);
  assert.equal(reqs.find((r) => r.requestId === "b").status, 500);
});

test("console entries keep source url and line", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Log.entryAdded", {
    entry: { level: "error", text: "boom", url: "https://a.test/app.js", lineNumber: 42 },
  });
  const [msg] = cdp.getConsole(1);
  assert.equal(msg.level, "error");
  assert.equal(msg.url, "https://a.test/app.js");
  assert.equal(msg.line, 42);
});

test("tracks download begin/progress/completed", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.downloadWillBegin", {
    guid: "g1",
    url: "https://a.test/file.pdf",
    suggestedFilename: "file.pdf",
  });
  mock.emitDebuggerEvent(1, "Page.downloadProgress", {
    guid: "g1",
    state: "inProgress",
    receivedBytes: 10,
    totalBytes: 100,
  });
  let [d] = cdp.getDownloads(1);
  assert.equal(d.state, "inProgress");
  assert.equal(d.receivedBytes, 10);

  mock.emitDebuggerEvent(1, "Page.downloadProgress", {
    guid: "g1",
    state: "completed",
    receivedBytes: 100,
    totalBytes: 100,
  });
  [d] = cdp.getDownloads(1);
  assert.equal(d.state, "completed");
  assert.equal(d.filename, "file.pdf");
});

test("matching Fetch.requestPaused is fulfilled from a mock rule", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  cdp.addMockRule(1, {
    pattern: "*api/mock*",
    status: 201,
    headers: { "content-type": "text/plain" },
    body: "MOCKED",
  });
  await cdp.enableMock(1);
  mock.emitDebuggerEvent(1, "Fetch.requestPaused", {
    requestId: "r1",
    request: { url: "https://a.test/api/mock", method: "GET" },
  });
  await new Promise((r) => setTimeout(r, 30));

  const call = mock.callsOf("debugger.sendCommand").find((c) => c.args[1] === "Fetch.fulfillRequest");
  assert.ok(call, "must fulfill the mocked request");
  assert.equal(call.args[2].responseCode, 201);
  assert.equal(Buffer.from(call.args[2].body, "base64").toString(), "MOCKED");
  assert.equal(cdp.mockStatsOf(1).fulfilled, 1);
});

test("non-matching Fetch.requestPaused continues the request", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  await cdp.enableMock(1);
  mock.emitDebuggerEvent(1, "Fetch.requestPaused", {
    requestId: "r2",
    request: { url: "https://a.test/api/real", method: "GET" },
  });
  await new Promise((r) => setTimeout(r, 30));
  const cont = mock.callsOf("debugger.sendCommand").find((c) => c.args[1] === "Fetch.continueRequest");
  assert.ok(cont, "must continue unmatched request");
  assert.equal(cdp.mockStatsOf(1).continued, 1);
});

test("network idle counter tracks in-flight requests", async () => {
  const { mock, cdp } = setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Network.requestWillBeSent", {
    requestId: "n1",
    request: { method: "GET", url: "https://a.test/x" },
    type: "Fetch",
  });
  assert.equal(cdp.inflightCount(1), 1);
  mock.emitDebuggerEvent(1, "Network.loadingFinished", { requestId: "n1" });
  assert.equal(cdp.inflightCount(1), 0);
});

// NX01b identity marker

// ---------------------------------------------------------- NX01b identity
// Page.Frame.loaderId is the only loader source. Frame.id, targetId, the fN
// alias and the CDP sessionId are all distinct identifiers.

function identitySetup(frameTree = null) {
  const mock = createChromeMock({
    cdp: (_tabId, method) => {
      if (method === "Page.getFrameTree") {
        return (
          frameTree ?? {
            frameTree: { frame: { id: "ROOT", loaderId: "L-main-1", url: "https://id.test/" } },
          }
        );
      }
      return {};
    },
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  return { mock, cdp };
}

test("Frame.id from a session-scoped frameNavigated commits loader identity", async () => {
  const { mock, cdp } = identitySetup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(
    1,
    "Page.frameNavigated",
    { frame: { id: "F-child", parentId: "ROOT", loaderId: "L-child-1", url: "https://child.test/" } },
    "S1",
  );

  const ident = cdp.docIdentity(1, "F-child");
  assert.equal(ident.known, true);
  assert.equal(ident.frameId, "F-child");
  assert.equal(ident.loaderId, "L-child-1");
});

test("OOPIF identity comes from its own Frame.id, never targetId or sessionId", async () => {
  const { mock, cdp } = identitySetup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S9",
    targetInfo: { targetId: "T9", type: "iframe", url: "https://oopif.test/" },
  });
  mock.emitDebuggerEvent(
    1,
    "Page.frameNavigated",
    { frame: { id: "F9", parentId: "ROOT", loaderId: "L9", url: "https://oopif.test/" } },
    "S9",
  );

  // The child session's Page.enable subscription is issued at attach time and is
  // honestly `pending` until its promise settles. The BR10 amendment therefore
  // requires an unknown identity while pending: a loader recorded by the frame
  // event must not be readable as proven before this session actually observes it.
  // This assertion is the real gate and must run before any settling.
  assert.equal(
    cdp.docIdentity(1, "F9").known,
    false,
    "a pending child subscription must not expose a proven child identity",
  );

  // Settle the fire-and-forget subscription on a real observable, without timers,
  // and then assert the proven path. A broken pending gate makes the loop below
  // exhaust its bound and fail the assertion instead of passing silently.
  for (let hop = 0; hop < 200 && !cdp.docIdentity(1, "F9").known; hop += 1) {
    await Promise.resolve();
  }

  const ident = cdp.docIdentity(1, "F9");
  assert.equal(ident.known, true);
  assert.equal(ident.frameId, "F9");
  assert.notEqual(ident.frameId, "T9");
  assert.notEqual(ident.frameId, "S9");
  assert.equal(cdp.docIdentity(1, "T9").known, false, "targetId is not a frame key");
});

test("missing loaderId stays unknown and is never synthesized", async () => {
  const { mock, cdp } = identitySetup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "ROOT", url: "https://id.test/" } });
  assert.equal(cdp.docIdentity(1).known, false);
  assert.equal(cdp.docIdentity(1).loaderId, null);
});

test("a raced late getFrameTree reply never overwrites newer committed loader", async () => {
  const { mock, cdp } = identitySetup();
  await cdp.ensureAttached(1);
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree") {
      await gate;
      return { frameTree: { frame: { id: "ROOT", loaderId: "L-old", url: "https://id.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  const pending = cdp.bootstrapIdentity(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-new", url: "https://id.test/new" },
  });
  release();
  assert.equal(await pending, false, "raced reply is discarded");
  assert.equal(cdp.docIdentity(1).loaderId, "L-new");
});

test("detach makes identity unknown and a bounded getFrameTree restores it", async () => {
  const { mock, cdp } = identitySetup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-main-1", url: "https://id.test/" },
  });
  assert.equal(cdp.docIdentity(1).known, true);
  mock.emitDetach(1, "canceled_by_user");
  await cdp.ensureAttached(1);
  assert.equal(cdp.docIdentity(1).known, false);
  assert.equal(await cdp.bootstrapIdentity(1), true);
  assert.equal(cdp.docIdentity(1).loaderId, "L-main-1");
});

// NX01B_R2_SLOT

// --------------------------------------------- NX01b R2 contract regressions
// Real CdpManager; only chrome.* is mocked.

function r2Setup(frameTreeFor = () => ({ frameTree: { frame: { id: "MAIN", loaderId: "L-main-1", url: "https://r2.test/" } } })) {
  const calls = [];
  const mock = createChromeMock({
    cdp: (_tabId, method, params) => {
      if (method === "Page.getFrameTree") {
        calls.push(params?.__session ?? (params && Object.keys(params).length ? "arg" : "root"));
        return frameTreeFor();
      }
      return {};
    },
  });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();
  return { mock, cdp, calls };
}

test("session-scoped bootstrap merges its own subtree and never hijacks the main frame", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "MAIN", loaderId: "L-main-1", url: "https://r2.test/" },
  });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "SIB", parentId: "MAIN", loaderId: "L-sib", url: "https://sib.test/" },
  });
  // A session-scoped tree for an OOPIF whose root is CHILD.
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return { frameTree: { frame: { id: "CHILD", parentId: "MAIN", loaderId: "L-child", url: "https://child.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);

  assert.equal(cdp.mainFrameId(1), "MAIN", "a session tree must never reassign the main frame");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main-1", "main must be preserved");
  assert.equal(cdp.docIdentity(1, "SIB").loaderId, "L-sib", "siblings must be preserved");
  assert.equal(cdp.docIdentity(1, "CHILD").loaderId, "L-child", "own subtree is committed");
});

test("a session bootstrap with an ambiguous root changes nothing", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "MAIN", loaderId: "L-main-1", url: "https://r2.test/" },
  });
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S2") return { frameTree: {} };
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S2"), false);
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main-1");
  assert.equal(cdp.mainFrameId(1), "MAIN");
});

test("child navigation clears only that subtree, preserving main and siblings", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "MAIN", loaderId: "L-main-1", url: "https://r2.test/" },
  });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "A", parentId: "MAIN", loaderId: "L-a1", url: "https://a.test/" },
  });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "B", parentId: "MAIN", loaderId: "L-b1", url: "https://b.test/" },
  });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "A1", parentId: "A", loaderId: "L-a1x", url: "https://a.test/1" },
  });

  // A navigates again: only A and its descendant A1 are affected by identity clearing.
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "A", parentId: "MAIN", loaderId: "L-a2", url: "https://a.test/2" },
  });

  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main-1", "main survives a child navigation");
  assert.equal(cdp.docIdentity(1, "B").loaderId, "L-b1", "an unrelated sibling survives");
  assert.equal(cdp.docIdentity(1, "A").loaderId, "L-a2");
});

test("main-frame navigation clears session bindings so a stale alias cannot resurrect", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: "https://child.test/" },
  });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "OLD", parentId: "MAIN", loaderId: "L-old", url: "https://old.test/" },
  }, "S1");
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "MAIN", loaderId: "L-main-1", url: "https://r2.test/" },
  });
  // Re-attach the same session: it must not resurrect the old frame id.
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: "https://new.test/" },
  });
  const alias = cdp.listFrames(1).find((f) => f.sessionId === "S1")?.alias;
  assert.ok(alias);
  assert.equal(cdp.frameIdFor(1, alias), null, "stale session->frame binding must not resurrect");
  assert.equal(cdp.docIdentity(1, "OLD").known, false);
});

test("one in-flight bootstrap per tab: incompatible sessions get unknown without a concurrent read", async () => {
  let frameTreeCalls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const mock = createChromeMock({
    cdp: async (_tabId, method, _params, _session) => {
      if (method !== "Page.getFrameTree") return {};
      frameTreeCalls += 1;
      if (frameTreeCalls === 1) {
        await gate;
        // The root transport's tree roots at MAIN.
        return { frameTree: { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } } };
      }
      // A session-scoped tree legitimately roots at its own child frame, never MAIN.
      return { frameTree: { frame: { id: "CHILD", parentId: "MAIN", loaderId: "L-child", url: "https://r2.test/c" } } };
    },
  });
  const cdp = new CdpManager({ callTimeoutMs: 2000 });
  cdp.init();
  await cdp.ensureAttached(1);

  const root = cdp.bootstrapIdentity(1);
  const s1 = await cdp.bootstrapIdentity(1, "S1");
  const s2 = await cdp.bootstrapIdentity(1, "S2");
  assert.equal(s1, false, "a different session must not join or start a read");
  assert.equal(s2, false);
  assert.equal(frameTreeCalls, 1, "no concurrent getFrameTree while the tab slot is busy");
  release();
  assert.equal(await root, true);

  // After the slot frees, an explicit new request can recover for a real session.
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S2",
    targetInfo: { targetId: "T2", type: "iframe", url: "https://s2.test/" },
  });
  assert.equal(await cdp.bootstrapIdentity(1, "S2"), true);
  assert.equal(frameTreeCalls, 2);
});

test("a hung frame tree read is bounded and resolves unknown without throwing", async () => {
  const mock = createChromeMock({
    cdp: (_tabId, method) => {
      if (method === "Page.getFrameTree") return new Promise(() => {});
      return {};
    },
  });
  const cdp = new CdpManager({ callTimeoutMs: 50 });
  cdp.init();
  await cdp.ensureAttached(1);
  const started = Date.now();
  const ok = await cdp.bootstrapIdentity(1);
  const elapsed = Date.now() - started;
  assert.equal(ok, false, "a timed-out read must not commit proof");
  assert.equal(cdp.docIdentity(1).known, false);
  assert.ok(elapsed < 5000, `bounded by the configured timeout, took ${elapsed}ms`);
});

// R2FIX2_SLOT

// ----------------------------- ER-NX01B-R2-02 owned-subtree pruning regressions

test("R2-02a: a removed owned descendant is pruned under the same session root", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "SIB", parentId: "MAIN", loaderId: "L-sib", url: "https://sib.test/" },
  });
  const rawSend = cdp.rawSend.bind(cdp);
  let tree = {
    frameTree: {
      frame: { id: "OLD", parentId: "MAIN", loaderId: "L-old", url: "https://old.test/" },
      childFrames: [
        { frame: { id: "OWN-CHILD", parentId: "OLD", loaderId: "L-own", url: "https://own.test/" } },
      ],
    },
  };
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") return tree;
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);
  assert.equal(cdp.docIdentity(1, "OWN-CHILD").known, true);

  // Same root, descendant dropped from the refreshed subtree.
  tree = { frameTree: { frame: { id: "OLD", parentId: "MAIN", loaderId: "L-old", url: "https://old.test/" } } };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);

  assert.equal(cdp.docIdentity(1, "OWN-CHILD").known, false, "a removed owned descendant must be pruned");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main", "main is preserved");
  assert.equal(cdp.docIdentity(1, "SIB").loaderId, "L-sib", "sibling is preserved");
});

test("R2-02b: a changed session root prunes the whole old owned subtree", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  const rawSend = cdp.rawSend.bind(cdp);
  let tree = {
    frameTree: {
      frame: { id: "OLD", parentId: "MAIN", loaderId: "L-old", url: "https://old.test/" },
      childFrames: [{ frame: { id: "OLD-CHILD", parentId: "OLD", loaderId: "L-oc", url: "https://oc.test/" } }],
    },
  };
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") return tree;
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);

  tree = { frameTree: { frame: { id: "NEW", parentId: "MAIN", loaderId: "L-new", url: "https://new.test/" } } };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);

  assert.equal(cdp.docIdentity(1, "OLD").known, false);
  assert.equal(cdp.docIdentity(1, "OLD-CHILD").known, false, "old subtree must not survive a root swap");
  assert.equal(cdp.docIdentity(1, "NEW").loaderId, "L-new");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main");
});

test("R2-02c: pruning one session never removes a nested other-transport subtree", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return { frameTree: { frame: { id: "F1", parentId: "MAIN", loaderId: "L-f1", url: "https://f1.test/" } } };
    }
    if (method === "Page.getFrameTree" && sessionId === "S2") {
      return { frameTree: { frame: { id: "F2", parentId: "F1", loaderId: "L-f2", url: "https://f2.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);
  assert.equal(await cdp.bootstrapIdentity(1, "S2"), true);
  assert.equal(cdp.docIdentity(1, "F2").loaderId, "L-f2");

  // S1 refreshes with its own root only; F2 belongs to S2 and must survive.
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);
  assert.equal(cdp.docIdentity(1, "F2").loaderId, "L-f2", "another transport's subtree must be preserved");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main");
});

// P1P2P3_SLOT

// ------------------------------- NX01b attribution / lifecycle corrections

test("P1a: a session tree whose root is the already-proven MAIN is rejected without mutation", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "SIB", parentId: "MAIN", loaderId: "L-sib", url: "https://sib.test/" },
  });
  const rawSend = cdp.rawSend.bind(cdp);
  // Hostile/erroneous session reply claims the main frame as its own subtree root.
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return { frameTree: { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  assert.equal(await cdp.bootstrapIdentity(1, "S1"), false, "root substitution must be rejected");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main", "MAIN proof is preserved");
  assert.equal(cdp.docIdentity(1, "SIB").loaderId, "L-sib", "SIB proof is preserved");
  assert.equal(cdp.frameIdFor(1, "f1"), null, "no alias may be bound to the main frame");
});

test("P1b: a legitimate child root is still committed and proven", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  mock.emitDebuggerEvent(1, "Target.attachedToTarget", {
    sessionId: "S1",
    targetInfo: { targetId: "T1", type: "iframe", url: "https://child.test/" },
  });
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return { frameTree: { frame: { id: "CHILD", parentId: "MAIN", loaderId: "L-child", url: "https://child.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);
  assert.equal(cdp.docIdentity(1, "CHILD").loaderId, "L-child");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main");
});

test("P1c: a session event claiming the main frame id is ignored", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  // A session-scoped event must not overwrite the root proof.
  mock.emitDebuggerEvent(1, "Page.frameNavigated", {
    frame: { id: "MAIN", loaderId: "L-HIJACK", url: "https://evil.test/" },
  }, "S1");
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main", "root proof must not be overwritten by a session event");
});

test("P1d: an attempted cross-session ownership claim is rejected", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return { frameTree: { frame: { id: "F1", parentId: "MAIN", loaderId: "L-f1", url: "https://f1.test/" } } };
    }
    if (method === "Page.getFrameTree" && sessionId === "S2") {
      // S2 wrongly claims a frame already owned by S1.
      return { frameTree: { frame: { id: "F1", parentId: "MAIN", loaderId: "L-f1-hijack", url: "https://hijack.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);
  assert.equal(cdp.docIdentity(1, "F1").loaderId, "L-f1");
  assert.equal(await cdp.bootstrapIdentity(1, "S2"), false, "cross-session ownership claim must be rejected");
  assert.equal(cdp.docIdentity(1, "F1").loaderId, "L-f1", "the original owner's proof is preserved");
});

test("P2: the real onDetach event clears identity so nothing stays known", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  assert.equal(cdp.docIdentity(1).known, true);
  mock.emitDetach(1, "canceled_by_user");
  assert.equal(cdp.docIdentity(1).known, false, "the real onDetach event must clear identity");
  assert.equal(cdp.mainFrameId(1), null);

  // Re-attach + bootstrap is a positive recovery control.
  await cdp.ensureAttached(1);
  assert.equal(await cdp.bootstrapIdentity(1), true);
  assert.equal(cdp.docIdentity(1).known, true);
});

test("P3: frameDetached prunes the frame from session-owned tracking", async () => {
  const { cdp, mock } = r2Setup();
  await cdp.ensureAttached(1);
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-main", url: "https://r2.test/" } });
  const rawSend = cdp.rawSend.bind(cdp);
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return {
        frameTree: {
          frame: { id: "F1", parentId: "MAIN", loaderId: "L-f1", url: "https://f1.test/" },
          childFrames: [{ frame: { id: "F1-CHILD", parentId: "F1", loaderId: "L-f1c", url: "https://f1c.test/" } }],
        },
      };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);

  mock.emitDebuggerEvent(1, "Page.frameDetached", { frameId: "F1" });
  assert.equal(cdp.docIdentity(1, "F1").known, false);
  assert.equal(cdp.docIdentity(1, "MAIN").loaderId, "L-main", "unrelated proof is preserved");

  // A later refresh that no longer reports F1 must not resurrect it. (If the
  // frame tree still reports F1, re-committing it is correct, not a bug.)
  cdp.rawSend = async (tabId, method, params, timeoutMs, sessionId = null) => {
    if (method === "Page.getFrameTree" && sessionId === "S1") {
      return { frameTree: { frame: { id: "F1-NEW", parentId: "MAIN", loaderId: "L-f1n", url: "https://f1n.test/" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };
  assert.equal(await cdp.bootstrapIdentity(1, "S1"), true);
  assert.equal(cdp.docIdentity(1, "F1").known, false, "detached frame must not be resurrected");
  assert.equal(cdp.docIdentity(1, "F1-NEW").loaderId, "L-f1n", "the replacement frame commits normally");
});

// P4_SLOT

// ------------------------------------------------ P4 timeout / proof semantics
// A bounded timeout must never COMMIT a new proof. Whether an already-valid,
// independently proven identity is retained is a documented nuance, not a bug.

test("P4a: a bounded timeout commits nothing when there is no prior proof", async () => {
  const mock = createChromeMock({
    cdp: (_tabId, method) => (method === "Page.getFrameTree" ? new Promise(() => {}) : {}),
  });
  const cdp = new CdpManager({ callTimeoutMs: 40 });
  cdp.init();
  await cdp.ensureAttached(1);
  assert.equal(await cdp.bootstrapIdentity(1), false);
  assert.equal(cdp.docIdentity(1).known, false, "no-prior-proof timeout stays unknown");
});

test("P4b: a bounded timeout does not invalidate an already-valid identity", async () => {
  const mock = createChromeMock({
    cdp: (_tabId, method) => {
      if (method === "Page.getFrameTree") return new Promise(() => {});
      return {};
    },
  });
  const cdp = new CdpManager({ callTimeoutMs: 40 });
  cdp.init();
  await cdp.ensureAttached(1);
  // Independently prove the identity from a real navigation event first.
  mock.emitDebuggerEvent(1, "Page.frameNavigated", { frame: { id: "MAIN", loaderId: "L-proven", url: "https://r2.test/" } });
  assert.equal(cdp.docIdentity(1).known, true);

  assert.equal(await cdp.bootstrapIdentity(1), false, "the read timed out and committed nothing");
  assert.equal(cdp.docIdentity(1).known, true, "the prior independently proven identity is retained");
  assert.equal(cdp.docIdentity(1).loaderId, "L-proven");
});
