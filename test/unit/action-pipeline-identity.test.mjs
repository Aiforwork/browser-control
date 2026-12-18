// test/unit/action-pipeline-identity.test.mjs — BR09 identity fence inside one click.
//
// Scope: the REGISTERED `click` tool with `ref` and legacy `element_index`, main frame
// only. Not coordinate clicks, drag, type/select, not the whole D04 family.
//
// Current behaviour: pointerTarget (lib/tools.js W) runs assertRefIdentity BEFORE
// awaiting dom.getViewportBox; lib/tools-actions.js then awaits actionability5 and
// dispatches Input without re-validating. A loader/epoch/attach change landing in that
// window can still dispatch against a stale element.
//
// Expected business RED (document-identity tests stay GREEN: they mutate BEFORE the
// click): a mutation after validation and before the press must yield E_STALE_REF.
// Pre-press windows must send zero Input.*; the mouseMoved window keeps its one valid
// movement and withholds only press/release. Success still presses and releases once.
// NOT asserted: details.reason strings, "any exception = stale". Deferred: distinct
// clients and child frames.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError } from "../../lib/errors.js";

const TAB = 1;
const URL_ = "https://br09.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Alpha", parent: 1, backendNodeId: 5001 },
]);

function world() {
  const state = { arm: null, fired: false, firedCount: 0 };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active: true, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);
  const fire = () => {
    if (!state.arm) return;
    const { fn } = state.arm;
    state.arm = null;
    state.fired = true;
    state.firedCount += 1;
    fn(cdp);
  };
  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    // Real dispatch ledger. The harness mock is bypassed here, so assertions must use
    // this array; mock.calls would otherwise be empty and a zero-Input check vacuous.
    sent.push({ tabId, method, params, sessionId });
    // Post-validation seams. The identity guard has already run in pointerTarget
    // (store.resolve -> assertRefIdentity), then the tool awaits these reads.
    const decl = String(params.functionDeclaration ?? "");
    if (state.arm?.point === "box" && method === "Runtime.callFunctionOn" && decl.includes("getBoundingClientRect")) fire();
    if (state.arm?.point === "actionability" && method === "Runtime.callFunctionOn" && decl.includes("elementsFromPoint")) {
      fire();
    }
    // Second checkpoint: the click already sent a valid mouseMoved (recorded above) and
    // is about to press. Mutation here must block the press, not erase the movement.
    if (state.arm?.point === "move" && method === "Input.dispatchMouseEvent" && params?.type === "mouseMoved") fire();
    // Input-domain failure fallback: mutate, then throw so the tool's DOM fallback engages.
    // The throw must land on mouseMoved: the tool sets its internal "h" flag only after
    // that point, so a later failure would be rethrown instead of falling back.
    if (state.arm?.point === "inputfail" && method === "Input.dispatchMouseEvent" && params?.type === "mouseMoved") {
      fire();
      throw new Error("Input.dispatchMouseEvent simulated domain failure");
    }
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      // Mirror the current identity state so a re-bootstrap cannot silently restore L-1
      // and turn a real stale case into a false GREEN.
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }
    if (method === "Runtime.evaluate") {
      const e = String(params.expression ?? "");
      if (e.includes("document.readyState")) {
        return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      }
      if (e.includes("visibilityState")) return { result: { value: state.visibility ?? "visible" } };
      if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
      return { result: { value: null } };
    }
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Runtime.callFunctionOn") {
      const d = String(params.functionDeclaration ?? "");
      if (d.includes("elementsFromPoint")) {
        return {
          result: {
            value: {
              found: true,
              scrolled: false,
              w: 80,
              h: 24,
              x: 10,
              y: 10,
              style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
              hitTest: [{ free: true }, { free: true }, { free: true }, { free: true }, { free: true }],
              blocker: null,
            },
          },
        };
      }
      if (d.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 80, h: 24, cx: 50, cy: 22 } } };
      }
      if (d.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      if (d.includes("el.innerText")) {
        return { result: { value: { tag: "BUTTON", text: "Alpha", disabled: false, value: null } } };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br09-fixture" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const resolve = waiters.get(msg.id);
    if (!resolve) return;
    waiters.delete(msg.id);
    resolve(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return p;
  };
  return { state, mock, cdp, store, call, sent };
}

async function prepared() {
  const w = world();
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(ref, snap.result.text);
  const rec = w.store.get("c1", TAB);
  const index = rec.entries.findIndex((e) => e.backendNodeId === 5001);
  assert.ok(index >= 0, "fixture button must have a legacy index");
  return { ...w, ref, index };
}

const inputDispatches = (sent) => sent.filter((c) => /^Input\./.test(String(c.method ?? "")));

const mouseEvents = (sent) => sent.filter((c) => c.method === "Input.dispatchMouseEvent");

// The real DOM fallback path (lib/dom.js clickElement) runs inside Runtime.callFunctionOn
// and is identifiable by its own function body, not by mock.calls. Both holdMs variants
// share the `el.click()` dispatch, so this marker covers them.
const DOM_CLICK_MARKER = "if(typeof el.click==='function')el.click();else el.dispatchEvent(new MouseEvent('click'";
const domClickCalls = (sent) =>
  sent.filter(
    (c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes(DOM_CLICK_MARKER),
  );
// Anything that could re-target the action: snapshot/find/heal re-resolution.
const findOrHealCalls = (sent) =>
  sent.filter(
    (c) =>
      c.method === "Accessibility.getFullAXTree" ||
      (c.method === "Runtime.callFunctionOn" &&
        /heal|querySelector|getElementsBy|role|name/i.test(String(c.params?.functionDeclaration ?? ""))),
  );

async function expectStaleNoInput(w, args, check) {
  const res = await w.call("click", { tabId: TAB, ...args });
  assert.equal(
    w.state.fired,
    true,
    "FIXTURE: the mutation seam was never reached, so this result says nothing about the product",
  );
  check();
  assert.ok(res.error, "a click whose identity changed mid-flight must not report success");
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.match(String(res.error.message), /E_STALE_REF/);
  assert.equal(inputDispatches(w.sent).length, 0, "no Input.* event may run after the identity change");
}

test("loader change during the awaited box read refuses a ref with zero Input", async () => {
  const w = await prepared();
  const epoch = w.cdp.pageEpoch(TAB);
  w.state.arm = {
    point: "box",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  await expectStaleNoInput(w, { ref: w.ref }, () => {
    assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
    assert.equal(w.cdp.pageEpoch(TAB), epoch, "loader-only case keeps the page epoch unchanged");
  });
});

test("loader change during the awaited box read refuses a legacy element_index with zero Input", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "box",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  await expectStaleNoInput(w, { element_index: w.index }, () => {
    assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
  });
});

test("epoch-only change during the actionability read refuses a ref with zero Input", async () => {
  const w = await prepared();
  const loader = w.cdp.docIdentity(TAB).loaderId;
  const epoch = w.cdp.pageEpoch(TAB);
  w.state.arm = {
    point: "actionability",
    // Public event path: a main-frame navigation event with the SAME loader. It bumps
    // the page epoch while docIdentity still reports the recorded loader.
    fn: (cdp) => {
      w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: loader, url: URL_ } });
    },
  };
  await expectStaleNoInput(w, { ref: w.ref }, () => {
    assert.equal(w.cdp.pageEpoch(TAB), epoch + 1, "page epoch must move");
    assert.equal(w.cdp.docIdentity(TAB).loaderId, loader, "epoch-only case keeps the loader");
  });
});

test("re-attach during the awaited box read refuses a ref with zero Input", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "box",
    fn: (cdp) => {
      cdp.attachSeqs.set(TAB, cdp.attachEpoch(TAB) + 1);
    },
  };
  await expectStaleNoInput(w, { ref: w.ref }, () => {
    assert.equal(w.cdp.docIdentity(TAB).known, false, "new attach epoch invalidates the recorded frame");
  });
});

test("a refreshed store baseline during the read must not validate the captured ref", async () => {
  const w = await prepared();
  const old = w.store.get("c1", TAB);
  w.state.arm = {
    point: "box",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
      // A genuinely CURRENT, VALID baseline for the same client/tab/ref key is written
      // while the click is awaiting its read. Proof fields come from the real manager,
      // so this baseline is not synthesized: revision/epoch are the live ones and the
      // documented frames match what docIdentity reports right now.
      const revision = cdp.navRevision(TAB);
      const epoch = cdp.pageEpoch(TAB);
      const mainIdent = cdp.docIdentity(TAB);
      assert.equal(mainIdent.known, true, "fixture baseline must be valid at write time");
      w.store.set("c1", TAB, {
        url: old.url,
        title: old.title,
        source: old.source,
        epoch,
        entries: old.entries.map((e) => ({
          backendNodeId: e.backendNodeId,
          role: e.role,
          name: e.name,
          value: e.value,
          frame: e.frame ?? null,
        })),
        identity: {
          mode: "proven",
          revision,
          main: {
            frameId: mainIdent.frameId,
            loaderId: mainIdent.loaderId,
            attachEpoch: mainIdent.attachEpoch,
            session: "root",
          },
          frames: {},
        },
        frameDocs: [
          {
            alias: "root",
            frameId: mainIdent.frameId,
            loaderId: mainIdent.loaderId,
            attachEpoch: mainIdent.attachEpoch,
            session: null,
          },
        ],
      });
      // Precondition, proven with the real store API and no CDP/action: the refreshed
      // baseline is a valid current proof immediately before the old operation resumes.
      const fresh = w.store.resolve("c1", TAB, { ref: old.entries[0].ref });
      assert.equal(fresh.snapshot.identity.mode, "proven");
      assert.equal(fresh.snapshot.identity.main.loaderId, mainIdent.loaderId);
      assert.equal(fresh.snapshot.epoch, epoch);
    },
  };
  await expectStaleNoInput(w, { ref: w.ref }, () => {
    assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "current document must differ from the capture");
    assert.equal(w.store.get("c1", TAB).identity.main.loaderId, "L-2", "fresh baseline must be provable");
  });
});

test("identity change during the awaited first mouseMoved allows the move but blocks the press", async () => {
  const w = await prepared();
  w.state.arm = {
    point: "move",
    // Public path: a real main-frame navigation event lands while the click has already
    // validated identity, sent its deterministic mouseMoved, and is about to press.
    fn: () => {
      w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
        frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" },
      });
    },
  };
  const res = await w.call("click", { tabId: TAB, ref: w.ref, human: false });
  assert.equal(
    w.state.fired,
    true,
    "FIXTURE: the mutation seam was never reached, so this result says nothing about the product",
  );
  const moved = mouseEvents(w.sent).filter((c) => c.params?.type === "mouseMoved");
  assert.equal(moved.length, 1, "the single pre-press movement must have been dispatched and recorded");
  assert.ok(res.error, "a press after an identity change must not report success");
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.match(String(res.error.message), /E_STALE_REF/);
  // Only the press must be withheld; the already-sent movement stays as evidence.
  const pressed = mouseEvents(w.sent).filter((c) => c.params?.type === "mousePressed");
  const released = mouseEvents(w.sent).filter((c) => c.params?.type === "mouseReleased");
  assert.equal(pressed.length, 0, "no mousePressed may follow the identity change");
  assert.equal(released.length, 0, "no release without a press");
});

test("an unchanged same-document click still dispatches one press and one release", async () => {
  const w = await prepared();
  let expected = 0;
  for (const args of [{ ref: w.ref }, { element_index: w.index }]) {
    expected += 1;
    const res = await w.call("click", { tabId: TAB, ...args });
    assert.equal(res.error, undefined, JSON.stringify(res.error));
    const types = mouseEvents(w.sent).map((c) => c.params?.type);
    const pressed = types.filter((t) => t === "mousePressed").length;
    const released = types.filter((t) => t === "mouseReleased").length;
    assert.equal(pressed, expected, `one press per click for ${JSON.stringify(args)}: ${types}`);
    assert.equal(released, expected, `one release per click for ${JSON.stringify(args)}: ${types}`);
    assert.equal(w.state.fired, false, "no mutation is armed in the positive case");
  }
});

// ------------------------------------------------ DOM fallback (hidden tab) + retry

test("hidden-tab DOM fallback: identity change during the box read must not DOM-click", async () => {
  const w = await prepared();
  // Hidden page forces the click's DOM fallback rather than Input pointer dispatch.
  w.state.visibility = "hidden";
  const mark = w.sent.length;
  w.state.arm = {
    point: "box",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("click", { tabId: TAB, ref: w.ref, human: false });
  assert.equal(w.state.fired, true, "FIXTURE: the mutation seam was never reached");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
  const after = w.sent.slice(mark);
  assert.ok(res.error, "a hidden-tab click across an identity change must not report success");
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.match(String(res.error.message), /E_STALE_REF/);
  assert.equal(inputDispatches(after).length, 0, "no Input.* may run in the hidden fallback case");
  assert.equal(domClickCalls(after).length, 0, "the DOM fallback must not click a stale element");
});

test("hidden-tab DOM fallback positive: unchanged document really clicks once via dom", async () => {
  const w = await prepared();
  w.state.visibility = "hidden";
  const mark = w.sent.length;
  const res = await w.call("click", { tabId: TAB, ref: w.ref, human: false });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(w.state.fired, false, "no mutation is armed");
  const after = w.sent.slice(mark);
  assert.equal(domClickCalls(after).length, 1, "the DOM fallback must actually call el.click() exactly once");
  assert.equal(inputDispatches(after).length, 0, "hidden fallback must not use Input pointer events");
  assert.equal(res.result?.data?.via, "dom", `expected via=dom, got ${JSON.stringify(res.result?.data?.via)}`);
});

test("Input domain failure fallback must not DOM-click after a mutation", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  w.state.arm = {
    point: "inputfail",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("click", { tabId: TAB, ref: w.ref, human: false });
  assert.equal(w.state.fired, true, "FIXTURE: the Input-failure seam was never reached");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
  const after = w.sent.slice(mark);
  assert.ok(res.error, "the DOM fallback must not turn a failed Input dispatch into success");
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.equal(domClickCalls(after).length, 0, "no DOM-click replacement may run after the identity change");
  assert.equal(
    mouseEvents(after).filter((c) => c.params?.type === "mouseReleased").length,
    0,
    "no release may be emitted after the identity change",
  );
  assert.equal(w.state.firedCount, 1, "only one mutation may be injected");
});

test("ref + confirmRetry + selfHeal must not retry-into-a-replacement-click after a scoped stale", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const before = w.store.get("c1", TAB);
  w.state.arm = {
    point: "box",
    fn: (cdp) => {
      cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    },
  };
  const res = await w.call("click", {
    tabId: TAB,
    ref: w.ref,
    human: false,
    confirmRetry: true,
    selfHeal: true,
  });
  assert.equal(w.state.fired, true, "FIXTURE: the scoped-checkpoint mutation was never reached");
  assert.equal(w.cdp.docIdentity(TAB).loaderId, "L-2", "loader mutation must be visible");
  const after = w.sent.slice(mark);
  assert.ok(res.error, "a stale ref with confirmRetry+selfHeal must not report success");
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected exactly E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.match(String(res.error.message), /E_STALE_REF/);
  // The retry must not have become a second, heal-targeted click.
  assert.equal(inputDispatches(after).length, 0, "no Input.* may run in the retry case");
  assert.equal(domClickCalls(after).length, 0, "selfHeal must not substitute a DOM click for the stale ref");
  assert.equal(w.state.firedCount, 1, "only the single prepared mutation may be injected");
  // Record find/heal activity instead of assuming zero: a missing find is not a pass.
  const trace = findOrHealCalls(after);
  assert.ok(Array.isArray(trace), "find/heal trace must be inspectable");
  // The store must still be the captured baseline, not a silently refreshed one.
  assert.equal(w.store.get("c1", TAB).generation, before.generation, "no replacement snapshot may be minted");
});
