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
import { getLastCursor, setLastCursor } from "../../lib/human.js";

const TAB = 1;
const SRC_NODE = 5001;
const DST_NODE = 5002;
const PANEL_NODE = 5003;
const URL_ = "https://br18e.test/";

const SRC_BOX = { x: 20, y: 20, w: 80, h: 40, cx: 60, cy: 40 };
const DST_BOX = { x: 500, y: 300, w: 120, h: 60, cx: 560, cy: 330 };
const PANEL_INIT = { x: 100, y: 100, w: 200, h: 150 };

const TREE = axTree([
  { role: "RootWebArea", name: "Doc" },
  { role: "main", parent: 0 },
  { role: "button", name: "Source", parent: 1, backendNodeId: SRC_NODE },
  { role: "button", name: "Target", parent: 1, backendNodeId: DST_NODE },
  { role: "button", name: "Panel", parent: 1, backendNodeId: PANEL_NODE },
]);

const FREE = [{ free: true }, { free: true }, { free: true }, { free: true }, { free: true }];

function world({ acceptDrop = true } = {}) {
  const resizeBox = { ...PANEL_INIT };
  let resizeStart = null;
  let maxDx = 0;
  let maxDy = 0;

  const state = {
    arm: null,
    fired: false,
    firedCount: 0,
    afterIndex: null,
    moveCount: 0,
    heldMoveCount: 0,
    actionabilityCount: 0,
    hideCount: 0,
  };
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
    state.afterIndex = sent.length;
    fn(cdp);
  };

  cdp.rawSend = async (tabId, method, params = {}, timeoutMs, sessionId = null) => {
    sent.push({ tabId, method, params, sessionId });
    const decl = String(params?.functionDeclaration ?? "");
    const expr = String(params?.expression ?? "");
    const objId = String(params?.objectId ?? "");
    const point = state.arm?.point ?? null;

    if (method === "Input.dispatchMouseEvent") {
      if (params.type === "mousePressed") {
        resizeStart = { x: Number(params.x), y: Number(params.y) };
        maxDx = 0;
        maxDy = 0;
      } else if (params.type === "mouseMoved") {
        state.moveCount += 1;
        if (params.buttons === 1) {
          state.heldMoveCount += 1;
          if (resizeStart) {
            maxDx = Math.max(maxDx, Number(params.x) - resizeStart.x);
            maxDy = Math.max(maxDy, Number(params.y) - resizeStart.y);
            resizeBox.w = PANEL_INIT.w + maxDx;
            resizeBox.h = PANEL_INIT.h + maxDy;
          }
        }
        if (point === "move3" && state.moveCount === 3) fire();
        if (point === "heldMove3" && state.heldMoveCount === 3) fire();
        if (point === "approach" && params.buttons === 0) fire();
      } else if (params.type === "mouseReleased") {
        resizeStart = null;
        if (state.arm?.point === "afterReleaseSleep") state.arm.releasedSeen = true;
      }
      return {};
    }

    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "Page.getFrameTree") {
      const loader = cdp.frameDocs.get(TAB)?.get("ROOT")?.loaderId ?? "L-1";
      return { frameTree: { frame: { id: "ROOT", loaderId: loader, url: URL_ } } };
    }
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: SRC_NODE } };
    if (method === "Runtime.releaseObject") return {};

    if (method === "Runtime.evaluate") {
      if (expr.includes("document.readyState")) {
        return { result: { value: { readyState: "complete", url: URL_, title: "Doc" } } };
      }
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      if (expr.includes("document.hidden")) {
        state.hideCount += 1;
        if (point === "finalSleep" && state.arm?.atMove && state.moveCount >= state.arm.atMove) fire();
        if (point === "afterReleaseSleep" && state.arm?.releasedSeen) fire();
        return { result: { value: true } };
      }
      if (expr.includes("document.querySelector")) return { result: { objectId: "obj:sel", subtype: "node" } };
      return { result: { value: null } };
    }

    if (method === "Runtime.callFunctionOn") {
      if (decl.includes("elementsFromPoint")) {
        state.actionabilityCount += 1;
        const box = objId === `obj:${DST_NODE}` ? DST_BOX : objId === `obj:${PANEL_NODE}` ? { ...resizeBox, cx: resizeBox.x + resizeBox.w / 2, cy: resizeBox.y + resizeBox.h / 2 } : SRC_BOX;
        if (point === "src_actionability" && objId === `obj:${SRC_NODE}`) fire();
        if (point === "to_actionability" && objId === `obj:${DST_NODE}`) fire();
        return {
          result: {
            value: {
              found: true,
              scrolled: false,
              w: box.w,
              h: box.h,
              x: box.x,
              y: box.y,
              style: { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
              hitTest: FREE,
              blocker: null,
            },
          },
        };
      }
      if (decl.includes("getBoundingClientRect")) {
        const box = objId === `obj:${DST_NODE}`
          ? DST_BOX
          : objId === `obj:${PANEL_NODE}`
            ? { ...resizeBox, cx: resizeBox.x + resizeBox.w / 2, cy: resizeBox.y + resizeBox.h / 2 }
            : SRC_BOX;
        return { result: { value: { ...box } } };
      }
      if (decl.includes("DragEvent")) {
        return {
          result: {
            value: acceptDrop
              ? {
                  ok: true,
                  accepted: true,
                  draggable: true,
                  targetDraggable: true,
                  events: { dragstart: true, dragenter: true, dragover: true, drop: true, dragend: true },
                  dataTypes: ["text/plain"],
                }
              : { ok: true, accepted: false, draggable: false, events: { dragover: false, drop: false }, dataTypes: [] },
          },
        };
      }
      return { result: { value: { ok: true } } };
    }
    return rawSend(tabId, method, params, timeoutMs, sessionId);
  };

  const rpc = new RpcServer();
  const store = new SnapshotStore();
  registerTools(rpc, cdp, { store, leases: new TabLeases(), getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "br18e-fixture" }),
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

async function prepared(opts = {}) {
  const w = world(opts);
  await w.cdp.ensureAttached(TAB);
  w.mock.emitDebuggerEvent(TAB, "Page.frameNavigated", {
    frame: { id: "ROOT", loaderId: "L-1", url: URL_ },
  });
  const snap = await w.call("snapshot", { tabId: TAB, frames: false });
  assert.equal(snap.error, undefined, JSON.stringify(snap.error));
  const srcRef = /button "Source" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const dstRef = /button "Target" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  const panelRef = /button "Panel" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
  assert.ok(srcRef && dstRef && panelRef, `fixture refs missing:\n${snap.result.text}`);
  assert.equal(w.cdp.docIdentity(TAB)?.known, true, "identity must be proven before any case");
  setLastCursor(TAB, { x: 10, y: 10 });
  return { ...w, srcRef, dstRef, panelRef };
}

const mouseOf = (list) => list.filter((c) => c.method === "Input.dispatchMouseEvent");
const pressedOf = (list) => mouseOf(list).filter((c) => c.params?.type === "mousePressed");
const movedOf = (list) => mouseOf(list).filter((c) => c.params?.type === "mouseMoved");
const heldMovedOf = (list) => movedOf(list).filter((c) => c.params?.buttons === 1);
const releasedOf = (list) => mouseOf(list).filter((c) => c.params?.type === "mouseReleased");
const inputOf = (list) => list.filter((c) => /^Input\./.test(String(c.method ?? "")));
const dragEventsOf = (list) =>
  list.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes("DragEvent"));

const inDstBox = (pt) => pt.x >= DST_BOX.x && pt.x <= DST_BOX.x + DST_BOX.w && pt.y >= DST_BOX.y && pt.y <= DST_BOX.y + DST_BOX.h;

const assertStale = (res) => {
  assert.ok(res.error, `expected error, got success: ${JSON.stringify(res.result ?? null)}`);
  assert.equal(res.error.data?.code, "E_STALE_REF", `expected E_STALE_REF, got ${JSON.stringify(res.error)}`);
  assert.equal(res.result, undefined, "stale call must not return a result payload");
};

const arm = (w, point, fn, extra = {}) => {
  w.state.arm = { point, fn, ...extra };
};

const loaderMutation = () => (cdp) => {
  cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
};

test("POSITIVE (drag): unchanged ref->ref presses once, moves N times, releases once at target, and omits cleanupRelease", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.srcRef }, to: { ref: w.dstRef }, steps: 10, durationMs: 20 });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.ok(res.result?.data, "positive drag must return result.data");
  assert.equal(
    res.result.data.cleanupRelease === undefined || res.result.data.cleanupRelease === false,
    true,
    `success path must not set cleanupRelease=true, got ${JSON.stringify(res.result.data.cleanupRelease)}`,
  );
  const after = w.sent.slice(mark);
  const pressed = pressedOf(after);
  const moved = movedOf(after);
  const released = releasedOf(after);
  assert.equal(pressed.length, 1);
  assert.ok(moved.length >= 10, `expected >=10 mouseMoved dispatches, got ${moved.length}`);
  assert.ok(moved.every((c) => c.params.buttons === 1), "all drag moves keep buttons=1");
  assert.equal(released.length, 1);
  assert.equal(released[0].params.buttons, 0);
  assert.equal(released[0].params.x, res.result.data.to.x);
  assert.equal(released[0].params.y, res.result.data.to.y);
  assert.equal(inDstBox({ x: released[0].params.x, y: released[0].params.y }), true, "release lands on target box");
  assert.equal(pressed.length - released.length, 0);
  assert.deepEqual(getLastCursor(TAB), { x: res.result.data.to.x, y: res.result.data.to.y });
  assert.equal(dragEventsOf(after).length, 0);
});

test("STALE (drag pre-press): loader change during target actionability refuses before mousePressed", async () => {
  const w = await prepared();
  arm(w, "to_actionability", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.srcRef }, to: { ref: w.dstRef }, steps: 10, durationMs: 20 });
  assert.equal(w.state.fired, true, "FIXTURE: to_actionability seam was never reached");
  assertStale(res);
  assert.notEqual(res.error.data?.details?.cleanupRelease, true, "no cleanupRelease when no press occurred");
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(inputOf(after).length, 0, "no Input.* may dispatch after pre-press stale check");
  const total = w.sent.slice(mark);
  assert.equal(pressedOf(total).length, 0);
  assert.equal(releasedOf(total).length, 0);
  assert.equal(pressedOf(total).length - releasedOf(total).length, 0);
});

test("STALE (drag mid-path): loader change after 3rd mouseMoved cleans up once at last validated point", async () => {
  const w = await prepared();
  arm(w, "move3", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.srcRef }, to: { ref: w.dstRef }, steps: 10, durationMs: 20 });
  assert.equal(w.state.fired, true, "FIXTURE: move3 seam was never reached");
  assertStale(res);

  const before = w.sent.slice(mark, w.state.afterIndex);
  const after = w.sent.slice(w.state.afterIndex);
  const all = w.sent.slice(mark);

  const movesBefore = movedOf(before);
  assert.equal(movesBefore.length, 3, `expected 3 mouseMoved before seam, saw ${movesBefore.length}`);
  const lastValidated = { x: Math.round(movesBefore[2].params.x), y: Math.round(movesBefore[2].params.y) };
  assert.equal(inDstBox(lastValidated), false, `FIXTURE: 3rd move ${JSON.stringify(lastValidated)} must be mid-path, outside target box`);

  assert.equal(movedOf(after).length, 0, "no new mouseMoved may follow identity change");
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1, "exactly one mouseReleased in total");
  assert.equal(releasedOf(after).length, 1, "the single release must be the post-seam cleanup release");

  const rel = releasedOf(after)[0].params;
  assert.deepEqual({ x: rel.x, y: rel.y }, lastValidated, "cleanup release must use the last validated point");
  assert.equal(inDstBox({ x: rel.x, y: rel.y }), false, "no mouseReleased at target coordinates");
  assert.equal(rel.buttons, 0);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);

  assert.equal(res.error.data?.details?.cleanupRelease, true);
  assert.deepEqual(res.error.data?.details?.cleanupPoint, lastValidated);
  assert.deepEqual(getLastCursor(TAB), lastValidated);
});

test("STALE (drag coord->ref mid-path): target ref is fenced on every move even when source is raw coordinates", async () => {
  const w = await prepared();
  arm(w, "move3", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { x: 60, y: 40 }, to: { ref: w.dstRef }, steps: 10, durationMs: 20 });
  assert.equal(w.state.fired, true, "FIXTURE: move3 seam was never reached");
  assertStale(res);

  const before = w.sent.slice(mark, w.state.afterIndex);
  const after = w.sent.slice(w.state.afterIndex);
  const all = w.sent.slice(mark);
  const movesBefore = movedOf(before);
  assert.equal(movesBefore.length, 3);
  const lastValidated = { x: Math.round(movesBefore[2].params.x), y: Math.round(movesBefore[2].params.y) };
  assert.equal(inDstBox(lastValidated), false, "FIXTURE: 3rd move must be outside target box");

  assert.equal(movedOf(after).length, 0);
  assert.equal(releasedOf(all).length, 1);
  assert.deepEqual({ x: releasedOf(all)[0].params.x, y: releasedOf(all)[0].params.y }, lastValidated);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
  assert.equal(res.error.data?.details?.cleanupRelease, true);
  assert.deepEqual(res.error.data?.details?.cleanupPoint, lastValidated);
});

test("STALE (drag pre-release): loader change during final pageSleep refuses normal drop and reports cleanupRelease", async () => {
  const w = await prepared();
  arm(w, "finalSleep", loaderMutation(), { atMove: 13 });
  const mark = w.sent.length;
  const res = await w.call("drag", {
    tabId: TAB,
    from: { ref: w.srcRef },
    to: { ref: w.dstRef },
    windMouse: false,
    steps: 10,
    jitter: 0,
    durationMs: 20,
  });
  assert.equal(w.state.fired, true, "FIXTURE: finalSleep seam was never reached");
  assertStale(res);
  const all = w.sent.slice(mark);
  assert.equal(movedOf(all).length, 13, "FIXTURE: all 13 mouseMoved steps must precede finalSleep seam");
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
  assert.equal(res.error.data?.details?.cleanupRelease, true);
  assert.ok(res.error.data?.details?.cleanupPoint, "cleanupPoint must be populated");
});

test("CLAUSE 13 (non-ToolError mid-path): plain Error mid-path wraps into ToolError so details.cleanupRelease survives wire", async () => {
  const w = await prepared();
  const origSend = w.cdp.send.bind(w.cdp);
  let movesSeen = 0;
  let plainThrown = false;
  let lastValidated = null;
  w.cdp.send = async (tabId, method, params = {}, opts = {}) => {
    if (method === "Input.dispatchMouseEvent" && params?.type === "mouseMoved") {
      movesSeen += 1;
      if (movesSeen === 4 && !plainThrown) {
        plainThrown = true;
        lastValidated = { x: Math.round(params.x), y: Math.round(params.y) };
        throw new Error("plain non-ToolError transport failure");
      }
    }
    return origSend(tabId, method, params, opts);
  };
  const mark = w.sent.length;
  const res = await w.call("drag", { tabId: TAB, from: { ref: w.srcRef }, to: { ref: w.dstRef }, steps: 10, durationMs: 20 });
  assert.equal(plainThrown, true, "FIXTURE: plain Error throw must have triggered");
  assert.ok(res.error, "plain mid-path throw must error");
  assert.equal(res.result, undefined);
  assert.equal(res.error.data?.code, "E_INTERNAL");
  assert.equal(res.error.data?.details?.cleanupRelease, true);

  const all = w.sent.slice(mark);
  const moves = movedOf(all);
  assert.equal(moves.length, 3, "4th move threw before rawSend, so only 3 moves recorded");
  assert.equal(inDstBox(lastValidated), false, "FIXTURE: 4th validated point must be outside target box");
  assert.deepEqual(res.error.data?.details?.cleanupPoint, lastValidated);
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1);
  assert.deepEqual({ x: releasedOf(all)[0].params.x, y: releasedOf(all)[0].params.y }, lastValidated);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
  assert.deepEqual(getLastCursor(TAB), lastValidated);
});

test("POSITIVE (drag_handle): unchanged panel ref resizes and omits cleanupRelease", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("drag_handle", {
    tabId: TAB,
    ref: w.panelRef,
    deltaX: 120,
    deltaY: 80,
    approachMs: 10,
    durationMs: 20,
  });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.ok(res.result.data.applied.deltaX >= 20);
  assert.ok(res.result.data.applied.deltaY >= 20);
  assert.equal(
    res.result.data.cleanupRelease === undefined || res.result.data.cleanupRelease === false,
    true,
    "positive drag_handle must not carry cleanupRelease",
  );
  const all = w.sent.slice(mark);
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
});

test("STALE (drag_handle pre-press): loader change during approach move refuses before mousePressed", async () => {
  const w = await prepared();
  arm(w, "approach", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag_handle", {
    tabId: TAB,
    ref: w.panelRef,
    deltaX: 120,
    deltaY: 80,
    approachMs: 10,
    durationMs: 20,
  });
  assert.equal(w.state.fired, true, "FIXTURE: approach seam was never reached");
  assertStale(res);
  assert.notEqual(res.error.data?.details?.cleanupRelease, true);
  const all = w.sent.slice(mark);
  assert.equal(pressedOf(all).length, 0, "drag_handle must not press after approach navigation");
  assert.equal(releasedOf(all).length, 0);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
});

test("STALE (drag_handle mid-path): loader change after 3rd held mouseMoved cleans up at last validated point", async () => {
  const w = await prepared();
  arm(w, "heldMove3", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag_handle", {
    tabId: TAB,
    ref: w.panelRef,
    deltaX: 120,
    deltaY: 80,
    steps: 10,
    approachMs: 10,
    durationMs: 20,
  });
  assert.equal(w.state.fired, true, "FIXTURE: heldMove3 seam was never reached");
  assertStale(res);

  const before = w.sent.slice(mark, w.state.afterIndex);
  const after = w.sent.slice(w.state.afterIndex);
  const all = w.sent.slice(mark);

  const heldBefore = heldMovedOf(before);
  assert.equal(heldBefore.length, 3);
  const lastValidated = { x: Math.round(heldBefore[2].params.x), y: Math.round(heldBefore[2].params.y) };
  const targetPoint = { x: Math.round(PANEL_INIT.x + Math.max(2, PANEL_INIT.w - 4) + 120), y: Math.round(PANEL_INIT.y + Math.max(2, PANEL_INIT.h - 4) + 80) };
  assert.notDeepEqual(lastValidated, targetPoint, "FIXTURE: 3rd held move must differ from final resize point");

  assert.equal(heldMovedOf(after).length, 0);
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1);
  assert.deepEqual({ x: releasedOf(after)[0].params.x, y: releasedOf(after)[0].params.y }, lastValidated);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
  assert.equal(res.error.data?.details?.cleanupRelease, true);
  assert.deepEqual(res.error.data?.details?.cleanupPoint, lastValidated);
  assert.deepEqual(getLastCursor(TAB), lastValidated);
});

test("STALE (drag_handle pre-approach): loader change during handle actionability blocks approach mouseMoved", async () => {
  const w = await prepared();
  arm(w, "src_actionability", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag_handle", {
    tabId: TAB,
    ref: w.panelRef,
    handle: { ref: w.srcRef },
    deltaX: 120,
    deltaY: 80,
    approachMs: 10,
    durationMs: 20,
  });
  assert.equal(w.state.fired, true, "FIXTURE: src_actionability seam was never reached");
  assertStale(res);
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(inputOf(after).length, 0, "approach mouseMoved must not dispatch after stale handle");
  assert.equal(inputOf(w.sent.slice(mark)).length, 0);
});

test("STALE (drag_handle post-release): loader change during settle sleep blocks post-release box read without double release", async () => {
  const w = await prepared();
  arm(w, "afterReleaseSleep", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag_handle", {
    tabId: TAB,
    ref: w.panelRef,
    deltaX: 120,
    deltaY: 80,
    steps: 6,
    approachMs: 10,
    durationMs: 20,
  });
  assert.equal(w.state.fired, true, "FIXTURE: afterReleaseSleep seam was never reached");
  assertStale(res);
  assert.notEqual(res.error.data?.details?.cleanupRelease, true, "normal release already happened");
  const all = w.sent.slice(mark);
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1);
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(
    after.filter((c) => c.method === "Runtime.callFunctionOn" && String(c.params?.functionDeclaration ?? "").includes("getBoundingClientRect")).length,
    0,
    "post-release getViewportBox must not run on stale document",
  );
});

test("POSITIVE (drag_and_drop html5:true): unchanged ref->dragTo dispatches DragEvent without cleanupRelease", async () => {
  const w = await prepared();
  const mark = w.sent.length;
  const res = await w.call("drag_and_drop", { tabId: TAB, ref: w.srcRef, dragTo: w.dstRef, text: "card" });
  assert.equal(res.error, undefined, JSON.stringify(res.error));
  assert.equal(res.result.data.via, "dom");
  assert.equal(res.result.data.applied.accepted, true);
  assert.equal(
    res.result.data.cleanupRelease === undefined || res.result.data.cleanupRelease === false,
    true,
  );
  const after = w.sent.slice(mark);
  assert.equal(dragEventsOf(after).length, 1);
  assert.equal(mouseOf(after).length, 0);
});

test("STALE (drag_and_drop html5:true): loader change during target actionability blocks dom.dragDropBetween", async () => {
  const w = await prepared();
  arm(w, "to_actionability", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag_and_drop", { tabId: TAB, ref: w.srcRef, dragTo: w.dstRef, text: "card" });
  assert.equal(w.state.fired, true, "FIXTURE: to_actionability seam was never reached");
  assertStale(res);
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(dragEventsOf(w.sent.slice(mark)).length, 0, "DragEvent must not dispatch after stale check");
  assert.equal(after.filter((c) => c.method === "DOM.resolveNode").length, 0, "dragDropBetween resolveNode must not run");
});

test("STALE (drag_and_drop html5:true coord fallback): refreshed baseline does not authorize delegation to drag", async () => {
  const w = await prepared();
  const old = w.store.get("c1", TAB);
  const capturedRef = w.srcRef;
  arm(w, "src_actionability", (cdp) => {
    cdp.frameDocs.get(TAB).get("ROOT").loaderId = "L-2";
    const revision = cdp.navRevision(TAB);
    const epoch = cdp.pageEpoch(TAB);
    const mainIdent = cdp.docIdentity(TAB);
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
  });
  const mark = w.sent.length;
  const res = await w.call("drag_and_drop", { tabId: TAB, from: { ref: capturedRef }, to: { x: 560, y: 330 }, html5: true });
  assert.equal(w.state.fired, true, "FIXTURE: src_actionability seam was never reached");
  assertStale(res);
  const after = w.sent.slice(w.state.afterIndex);
  assert.equal(dragEventsOf(w.sent.slice(mark)).length, 0);
  assert.equal(inputOf(after).length, 0, "drag delegation must not dispatch Input.*");
});

test("STALE (drag_and_drop html5:false): pointer alias cleans up mid-path and reports cleanupRelease", async () => {
  const w = await prepared();
  arm(w, "move3", loaderMutation());
  const mark = w.sent.length;
  const res = await w.call("drag_and_drop", {
    tabId: TAB,
    ref: w.srcRef,
    dragTo: w.dstRef,
    html5: false,
    steps: 10,
    durationMs: 20,
  });
  assert.equal(w.state.fired, true, "FIXTURE: move3 seam was never reached");
  assertStale(res);

  const before = w.sent.slice(mark, w.state.afterIndex);
  const all = w.sent.slice(mark);
  const movesBefore = movedOf(before);
  assert.equal(movesBefore.length, 3);
  const lastValidated = { x: Math.round(movesBefore[2].params.x), y: Math.round(movesBefore[2].params.y) };
  assert.equal(inDstBox(lastValidated), false);
  assert.equal(dragEventsOf(all).length, 0);
  assert.equal(pressedOf(all).length, 1);
  assert.equal(releasedOf(all).length, 1);
  assert.deepEqual({ x: releasedOf(all)[0].params.x, y: releasedOf(all)[0].params.y }, lastValidated);
  assert.equal(pressedOf(all).length - releasedOf(all).length, 0);
  assert.equal(res.error.data?.details?.cleanupRelease, true);
  assert.deepEqual(res.error.data?.details?.cleanupPoint, lastValidated);
});
