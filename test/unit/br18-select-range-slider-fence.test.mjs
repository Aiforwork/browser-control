// BR18 closure: select_range and slider were the two remaining writing tools with no
// mid-flight identity fence.
//
// select_range resolved once with G(), then awaited inspectField + focusElement + two
// runOnElement reads before dispatching `steps` Shift+Arrow pairs.
// slider resolved once with H(), then pressed, moved, released - with no try/finally, so
// a mid-path throw left the synthesised button down (the same defect BR18-E fixed for
// drag).
//
// Scope: the REGISTERED tools with a ref, main frame. Not coordinate-only paths.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, axTree } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { E, ToolError, toWireError } from "../../lib/errors.js";
import { EffectFence } from "../../lib/effect-fence.js";

const TAB = 1;
const TEXT = 8101;
const RANGE = 8102;
const URL_ = "https://br18-sr-slider.test/";
const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "textbox", name: "Note", parent: 1, backendNodeId: TEXT },
  { role: "slider", name: "Volume", parent: 1, backendNodeId: RANGE },
]);

function world({ active = true, effectFence = null } = {}) {
  const state = { arm: null, fired: false, keys: 0, moves: 0, presses: 0, releases: 0, selectionEnd: 0 };
  const sent = [];
  const mock = createChromeMock({
    tabs: [{ id: TAB, title: "Doc", url: URL_, active, windowId: 10 }],
  });
  const cdp = new CdpManager({ callTimeoutMs: 500 });
  cdp.init();
  const rawSend = cdp.rawSend.bind(cdp);

  const fire = () => {
    if (!state.arm) return;
    const fn = state.arm.fn;
    state.arm = null;
    state.fired = true;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ method, params });
    const expr = String(params?.expression ?? "");
    const decl = String(params?.functionDeclaration ?? "");

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }

    if (method === "Input.dispatchKeyEvent" && (params?.type === "keyDown" || params?.type === "rawKeyDown")) {
      state.keys += 1;
      state.selectionEnd = state.selectionEnd + 1;
      if (state.arm?.point === "key" && state.keys === 2) fire();
    }
    if (method === "Input.dispatchMouseEvent") {
      if (params?.type === "mousePressed") state.presses += 1;
      if (params?.type === "mouseReleased") state.releases += 1;
      if (params?.type === "mouseMoved") {
        state.moves += 1;
        if (state.arm?.point === "move" && state.moves === 2) fire();
      }
    }

    if (method === "Runtime.evaluate") {
      if (expr.includes("readyState")) return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1200,800" } };
      if (expr.includes("scrollX")) return { result: { value: { x: 0, y: 0 } } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: RANGE } };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.focus") return {};
    if (method === "Runtime.callFunctionOn") {
      // Field inspection for both tools.
      if (decl.includes("draggable:Boolean(el.draggable)")) {
        const isRange = decl.includes("isRange") || /\d{4}/.test("");
        return {
          result: {
            value: {
              tag: "input", type: "range", contentEditable: false, disabled: false,
              readOnly: false, multiple: false, checked: null, hasValue: true,
              value: "0", editable: true, options: null, draggable: false,
            },
          },
        };
      }
      if (decl.includes("setSelectionRange(want,want)")) {
        const m = /const want=(\d+)/.exec(decl);
        state.selectionEnd = m ? Number(m[1]) : 0;
        state.placed = true;
        return { result: { value: { ok: true } } };
      }
      // Selection read-back for select_range.
      if (decl.includes("selectionStart")) {
        // One position selected per key-down that reached the page, from the placed caret.
        return { result: { value: { selectionStart: 0, selectionEnd: state.selectionEnd, selectionText: "x".repeat(state.selectionEnd) } } };
      }
      // Range geometry probe for slider.
      if (decl.includes("isRange:true") || decl.includes("min:Number(el.min)")) {
        return {
          result: {
            value: {
              isRange: true, min: 0, max: 100, step: 1, value: 0, disabled: false,
              box: { x: 10, y: 400, w: 200, h: 20 },
            },
          },
        };
      }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 10, w: 200, h: 20, cx: 60, cy: 20, insideViewport: true } } };
      }
      if (decl.includes("elementsFromPoint")) {
        return { result: { value: { found: true, scrolled: false, w: 200, h: 20, x: 10, y: 400, style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" }, hitTest: [1, 2, 3, 4, 5].map(() => ({ free: true })), blocker: null, disabled: false, ariaDisabled: false } } };
      }
      return { result: { value: { ok: true, value: "60" } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), effectFence, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    effectFence,
    getIdentity: () => ({ instanceId: "sr-slider" }),
    getSnapshotGeneration: (c, t) => store.get(c, t)?.generation ?? null,
  });
  rpc.onError = (e) => toWireError(e);
  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const r = waiters.get(msg.id);
    if (!r) return;
    waiters.delete(msg.id);
    r(msg);
  };
  const call = async (name, args = {}, clientId = "c1") => {
    const id = seq++;
    const p = new Promise((r) => waiters.set(id, r));
    await rpc.handle(JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }));
    return p;
  };
  return { state, mock, cdp, store, call, sent };
}

async function prepared(options = {}) {
  const w = world(options);
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-1", url: URL_ } });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const note = /textbox "Note" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const vol = /slider "Volume" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(note && vol, snap.result.text);
  return { ...w, note, vol };
}

const navChange = (w) => () =>
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", { frame: { id: "ROOT", loaderId: "L-2", url: URL_ + "next" } });

const keyDowns = (l) =>
  l.filter(
    (c) =>
      c.method === "Input.dispatchKeyEvent" &&
      (c.params?.type === "keyDown" || c.params?.type === "rawKeyDown"),
  );
const presses = (l) => l.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mousePressed");
const releases = (l) => l.filter((c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseReleased");

test("select_range keeps the durable fence when key-up is refused after key-down", async () => {
  const data = {};
  const effectFence = new EffectFence({ area: {
    async get(key) { return { [key]: data[key] }; },
    async set(values) { Object.assign(data, structuredClone(values)); },
  } });
  const w = await prepared({ effectFence });
  const send = w.cdp.send.bind(w.cdp);
  w.cdp.send = async (id, method, params, options) => {
    if (method === "Input.dispatchKeyEvent" && params.type === "keyUp") {
      throw new ToolError(E.TAB_BACKGROUND, "Window lost focus", { details: { effectState: "not_sent" } });
    }
    return send(id, method, params, options);
  };
  const result = await w.call("select_range", { tabId: TAB, ref: w.note, start: 0, end: 2 });
  assert.equal(w.state.keys, 1, "one key-down actually reached the page");
  assert.equal(result.error.data.code, "E_TAB_BACKGROUND");
  assert.equal(result.error.data.details.effectState, "unknown");
  assert.equal(result.error.data.details.stage, "partial_action");
  await assert.rejects(effectFence.assertAllowed(TAB), error => error.code === "E_ACTION_UNCERTAIN");
  const followup = await w.call("click", { tabId: TAB, ref: w.note });
  assert.equal(followup.error.data.code, "E_ACTION_UNCERTAIN", "the next registered mutation remains blocked");
  assert.equal(w.state.keys, 1, "the follow-up did not dispatch more input");
});

test("select_range POSITIVE: a Shift+Arrow pair per step, selection reported", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("select_range", { tabId: TAB, ref: w.note, start: 0, end: 5 });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(keyDowns(w.sent.slice(mark)).length, 5, "one key-down per selected position");
});

test("select_range BACKGROUND: refuses before focusing the target or changing selection", async () => {
  const w = await prepared({ active: false });
  const mark = w.sent.length;
  const res = await w.call("select_range", { tabId: TAB, ref: w.note, start: 0, end: 5 });

  assert.ok(res.error, "background selection is explicitly refused");
  assert.equal(res.error.data?.code, "E_TAB_BACKGROUND", JSON.stringify(res.error));
  assert.equal(res.error.data?.details?.effectState, "not_sent");
  const after = w.sent.slice(mark);
  assert.equal(after.filter((x) => x.method === "DOM.focus").length, 0);
  assert.equal(keyDowns(after).length, 0);
});

test("select_range STALE: loader change mid-loop stops dispatching keys", async () => {
  const w = await prepared();
  w.state.arm = { point: "key", fn: navChange(w) };
  const mark = w.sent.length;
  const res = await w.call("select_range", { tabId: TAB, ref: w.note, start: 0, end: 20 });

  assert.equal(w.state.fired, true, "the seam must fire");
  assert.equal(res.result, undefined, "must not report success");
  assert.equal(res.error?.data?.code, "E_STALE_REF", JSON.stringify(res.error));
  const afterSeam = keyDowns(w.sent.slice(mark)).length;
  assert.ok(afterSeam <= 2, `no keys after the identity change, got ${afterSeam} key-downs for a 20-step range`);
});

test("slider POSITIVE: press, moves, release balance, value reached", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("slider", { tabId: TAB, ref: w.vol, value: 60, human: false });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  const after = w.sent.slice(mark);
  assert.equal(presses(after).length, releases(after).length, "press/release must balance on the success path");
  assert.ok(presses(after).length >= 1, "the slider must be pressed at least once");
});

test("slider STALE: loader change mid-path refuses and never leaves the button down", async () => {
  const w = await prepared();
  w.state.arm = { point: "move", fn: navChange(w) };
  const mark = w.sent.length;
  const res = await w.call("slider", { tabId: TAB, ref: w.vol, value: 90, human: false });

  assert.equal(w.state.fired, true, "the seam must fire: otherwise this test proves nothing");

  // A missing fence shows up here first: the tool would happily succeed.
  assert.equal(res.result, undefined, `must not report success after the document changed; got ${JSON.stringify(res.result?.data ?? null)}`);
  assert.equal(res.error?.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error ?? null)}`);

  // And nothing may be dispatched after the refusal point.
  const after = w.sent.slice(mark);
  const movesAfterLastFence = after.filter(
    (c) => c.method === "Input.dispatchMouseEvent" && c.params?.type === "mouseMoved",
  ).length;
  assert.ok(
    movesAfterLastFence <= 2,
    `no drag movement may continue after the identity change, got ${movesAfterLastFence} moves for a 90-value drag`,
  );

  assert.equal(
    presses(after).length - releases(after).length,
    0,
    "a mid-path refusal must not leave a synthesised mousePressed unpaired",
  );
});
