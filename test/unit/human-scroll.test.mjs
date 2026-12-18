// Human scroll lane (T04). Mock CDP only: no browser, no dependency.
//
// The tests prove what the tool actually dispatched, not just what it reported:
// pointer-before-wheel, momentum decay, measured pause, backtrack sign,
// until-visibility stop, horizontal pan, page scroll, scroll_into_view align,
// and the no-silent-fallback rule.
import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { setLastCursor } from "../../lib/human/pointer.mjs";
import {
  backtrackDelta,
  buildWheelPlan,
  normalizeAlign,
  planPageScroll,
} from "../../lib/human/scroll.mjs";

function setup({ wheelError = false, visibleAfterWheel = Infinity } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Scroll", url: "https://scroll.test/", active: true, windowId: 10 }],
  });
  const state = { x: 0, y: 0, wheels: 0, scrolled: false };
  const mouse = [];
  const evals = [];
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchMouseEvent") {
      mouse.push(params);
      if (params.type === "mouseWheel") {
        state.wheels += 1;
        if (wheelError) throw new Error("Input domain unavailable");
        state.x += Number(params.deltaX) || 0;
        state.y += Number(params.deltaY) || 0;
      }
      return {};
    }
    if (method === "Runtime.evaluate") {
      const expression = String(params.expression ?? "");
      evals.push(expression);
      if (expression.includes("/*oc-until*/")) {
        return { result: { value: { visible: state.wheels >= visibleAfterWheel, reason: "test" } } };
      }
      if (expression.includes("window.scrollBy")) {
        const match = /window\.scrollBy\((-?\d+),(-?\d+)\)/.exec(expression);
        if (match) {
          state.x += Number(match[1]);
          state.y += Number(match[2]);
        }
        return { result: { value: { x: state.x, y: state.y } } };
      }
      if (expression.includes("scrollX")) {
        return { result: { value: JSON.stringify({ x: state.x, y: state.y, w: 1280, h: 800 }) } };
      }
      if (expression.includes("visibilityState")) return { result: { value: "visible" } };
      if (expression.includes("innerWidth")) return { result: { value: "1280,800" } };
      if (expression.includes("document.querySelector")) return { result: { objectId: "obj:sel" } };
      return { result: { value: null } };
    }
    if (method === "DOM.describeNode") return { node: { backendNodeId: 77 } };
    if (method === "DOM.resolveNode") return { object: { objectId: "obj:77" } };
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "Runtime.callFunctionOn") {
      const declaration = String(params.functionDeclaration ?? "");
      if (declaration.includes("scrollIntoView")) {
        state.scrolled = true;
        return { result: { value: true } };
      }
      if (declaration.includes("getBoundingClientRect")) {
        const box = state.scrolled
          ? { x: 10, y: 300, w: 100, h: 40, cx: 60, cy: 320 }
          : { x: 10, y: 900, w: 100, h: 40, cx: 60, cy: 920 };
        return { result: { value: box } };
      }
      return { result: { value: {} } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  setLastCursor(1, { x: 400, y: 400 });
  return {
    cdp,
    mouse,
    evals,
    state,
    call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }),
  };
}

test("S1: human wheel moves the pointer before the first mouseWheel", async () => {
  const { mouse, call } = setup();
  setLastCursor(1, { x: 870, y: 620 });
  const result = await call("scroll", { deltaY: 600, x: 900, y: 650, human: true });
  const firstWheel = mouse.findIndex((event) => event.type === "mouseWheel");
  assert.ok(firstWheel >= 4, `expected >=4 mouseMoved, got ${firstWheel}`);
  assert.ok(mouse.slice(0, firstWheel).every((event) => event.type === "mouseMoved"));
  assert.equal(result.data.via, "cdp");
  assert.equal(result.data.how, "humanWheel");
  assert.equal(result.data.deltaY, 600);
  assert.ok(result.data.steps >= 3);
  assert.ok(result.data.durationMs >= 0);
  assert.deepEqual(result.data.scrollBefore, { x: 0, y: 0 });
});

test("S2: inertia deltas decrease and still sum to the request", async () => {
  const { call } = setup();
  const result = await call("scroll", { deltaY: 900, x: 400, y: 400, human: true });
  const deltas = result.data.deltasY;
  assert.ok(deltas.length >= 3);
  for (let i = 1; i < deltas.length; i++) {
    assert.ok(Math.abs(deltas[i]) <= Math.abs(deltas[i - 1]), `step ${i} must not grow`);
  }
  assert.equal(deltas.reduce((sum, delta) => sum + delta, 0), 900);
  assert.equal(result.data.dispatchedDeltaY, 900);
  assert.equal(result.data.scrollAfter.y, 900);
});

test("S3: scroll-then-pause reports measured wall time", async () => {
  const { call } = setup();
  const result = await call("scroll", { deltaY: 120, x: 400, y: 400, human: true, pauseMs: 40 });
  assert.equal(result.data.pauseMs, 40);
  assert.ok(result.data.pauseMeasuredMs >= 35, `pause measured ${result.data.pauseMeasuredMs}ms`);
  assert.ok(result.data.totalMs >= 40);
});

test("S4: backtrack reverses sign and stays a small correction", async () => {
  const { call } = setup();
  const result = await call("scroll", { deltaY: 600, x: 400, y: 400, human: true, backtrack: true });
  assert.equal(result.data.backtrack.deltaY, -60);
  assert.ok(result.data.backtrack.deltasY.length >= 1);
  assert.ok(result.data.backtrack.deltasY.every((delta) => delta < 0));
  assert.ok(Math.abs(result.data.backtrack.deltaY) <= Math.abs(result.data.deltaY));
  assert.equal(result.data.dispatchedDeltaY, 540);
});

test("S5: until stops once the selector is visible", async () => {
  const { state, call } = setup({ visibleAfterWheel: 1 });
  const result = await call("scroll", {
    deltaY: 300,
    x: 400,
    y: 400,
    human: true,
    until: { selector: "#results" },
    untilTimeoutMs: 2000,
    untilIntervalMs: 20,
  });
  assert.equal(result.data.until.found, true);
  assert.equal(result.data.until.kind, "selector");
  assert.equal(result.data.until.attempts, 1);
  assert.equal(result.data.steps, 3);
  assert.equal(state.wheels, 3, "must stop wheeling after the probe turns visible");
});

test("S6: horizontal scroll and pan use deltaX only", async () => {
  const { mouse, call } = setup();
  const result = await call("scroll", { deltaX: 400, x: 400, y: 400, human: true });
  assert.equal(result.data.deltaY, 0);
  assert.ok(result.data.deltasX.length >= 3);
  assert.ok(result.data.deltasX.every((delta) => delta > 0));
  assert.ok(Math.abs(result.data.deltasX.at(-1)) <= Math.abs(result.data.deltasX[0]));
  const wheels = mouse.filter((event) => event.type === "mouseWheel");
  assert.ok(wheels.every((event) => event.deltaX > 0 && event.deltaY === 0));

  const pan = await call("scroll", { delta_y: 300, horizontal: true, x: 400, y: 400, human: true });
  assert.equal(pan.data.deltaY, 0);
  assert.equal(pan.data.deltaX, 300);
  assert.ok(pan.data.deltasX.every((delta) => delta > 0));
});

test("S7: wheel failure is structured, and DOM fallback is explicit", async () => {
  const failing = setup({ wheelError: true });
  await assert.rejects(
    failing.call("scroll", { deltaY: 300, x: 400, y: 400 }),
    (error) => error.code === "E_UNSUPPORTED" && /Input dispatch/.test(error.message),
  );
  assert.ok(failing.evals.every((expression) => !expression.includes("window.scrollBy")), "no silent fallback");

  const opted = setup({ wheelError: true });
  const result = await opted.call("scroll", { deltaY: 300, x: 400, y: 400, domFallback: true });
  assert.equal(result.data.via, "dom");
  assert.equal(result.data.how, "window.scrollBy");
  assert.match(result.data.fallbackReason, /Input\.dispatchMouseEvent/);
  assert.equal(result.data.steps, 0);
  assert.equal(result.data.scrollAfter.y, 300);
  assert.ok(opted.evals.some((expression) => expression.includes("window.scrollBy")));
});

test("S8: page_scroll up N times is a negative deltaY burst", async () => {
  const { call } = setup();
  const result = await call("page_scroll", { direction: "up", count: 2, human: false });
  assert.equal(result.data.direction, "up");
  assert.equal(result.data.count, 2);
  assert.equal(result.data.deltaY, -1440);
  assert.equal(result.data.deltasY.reduce((sum, delta) => sum + delta, 0), -1440);
  assert.ok(result.data.deltasY.every((delta) => delta < 0));
  assert.ok(result.data.steps >= 3);
});

test("S9: scroll_into_view honours align and reports via dom", async () => {
  const { cdp, call } = setup();
  const result = await call("scroll_into_view", { selector: "#target", align: "end" });
  assert.equal(result.data.via, "dom");
  assert.equal(result.data.align, "end");
  assert.equal(result.data.visibleBefore, false);
  assert.equal(result.data.visible, true);
  assert.equal(result.data.steps, 1);
  assert.equal(result.data.scrollAfter.y, 0);
  const scrollCall = cdp.calls.find(
    (entry) => entry.method === "Runtime.callFunctionOn" && String(entry.params.functionDeclaration).includes("scrollIntoView"),
  );
  assert.ok(scrollCall, "expected a scrollIntoView call");
  assert.match(String(scrollCall.params.functionDeclaration), /block:"end"/);
});

test("S9b: swipe keeps the touch branch and reports scrollAfter", async () => {
  const { call } = setup();
  const result = await call("scroll", { gesture: "swipe", x: 100, y: 400, toX: 100, toY: 100, steps: 4 });
  assert.equal(result.data.via, "touch");
  assert.equal(result.data.how, "touch");
  assert.equal(result.data.gesture, "swipe");
  assert.ok(result.data.steps > 0);
  assert.deepEqual(result.data.scrollAfter, { x: 0, y: 0 });
});

test("S10: pure plan helpers keep the invariants", () => {
  const plan = buildWheelPlan({ deltaY: -900, mode: "inertia" });
  assert.equal(plan.steps.reduce((sum, step) => sum + step.deltaY, 0), -900);
  for (let i = 1; i < plan.steps.length; i++) {
    assert.ok(Math.abs(plan.steps[i].deltaY) <= Math.abs(plan.steps[i - 1].deltaY));
  }
  assert.equal(backtrackDelta(-600), 60);
  assert.equal(backtrackDelta(600), -60);
  assert.equal(backtrackDelta(100), -10);
  assert.equal(backtrackDelta(0), 0);
  const page = planPageScroll({ direction: "up", count: 2, viewportHeight: 800 });
  assert.equal(page.deltaY, -1440);
  assert.equal(normalizeAlign("bottom"), "end");
  assert.equal(normalizeAlign("top"), "start");
  assert.equal(normalizeAlign("weird"), "center");
});

// ---------------------------------------------------------------- touch routing
// `scroll` used to accept only swipe/pinch and silently sent rotate/fling down
// the wheel path. These tests prove the gesture branch and the explicit reject.
function setupTouch() {
  createChromeMock({ tabs: [{ id: 1, title: "Touch scroll", url: "https://touch.test/", active: true, windowId: 10 }] });
  const touches = [];
  const wheels = [];
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchTouchEvent") { touches.push(params); return {}; }
    if (method === "Input.dispatchMouseEvent") { wheels.push(params); return {}; }
    if (method === "Emulation.setTouchEmulationEnabled") return {};
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("scrollX")) return { result: { value: JSON.stringify({ x: 0, y: 0, w: 1280, h: 800 }) } };
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  setLastCursor(1, { x: 400, y: 400 });
  return { touches, wheels, call: (name, args) => TOOLS.get(name)({ tabId: 1, ...args }) };
}

test("S11: scroll gesture fling/flick uses the touch branch, never wheel", async () => {
  const { touches, wheels, call } = setupTouch();
  const fling = await call("scroll", { gesture: "fling", x: 300, y: 500, toX: 300, toY: 200 });
  assert.equal(fling.data.via, "touch");
  assert.equal(fling.data.gesture, "fling");
  assert.ok(touches.length >= 4, `expected touch frames, got ${touches.length}`);
  assert.equal(wheels.filter((e) => e.type === "mouseWheel").length, 0, "fling must not emit wheel events");
  const flick = await call("scroll", { gesture: "flick", x: 300, y: 500, toX: 300, toY: 200 });
  assert.equal(flick.data.gesture, "fling", "flick must be the documented fling alias");
});

test("S12: scroll gesture rotate dispatches two-finger rotation via touch", async () => {
  const { touches, call } = setupTouch();
  const res = await call("scroll", { gesture: "rotate", x: 400, y: 300, angle: 45 });
  assert.equal(res.data.via, "touch");
  assert.equal(res.data.gesture, "rotate");
  assert.ok(touches.some((t) => Array.isArray(t.touchPoints) && t.touchPoints.length === 2), "rotate needs two touch points");
});

test("S13: an unknown scroll gesture is E_BAD_ARGS, not a silent wheel scroll", async () => {
  const { wheels, call } = setupTouch();
  const err = await call("scroll", { gesture: "wiggle" }).then(() => null, (e) => e);
  assert.ok(err, "unknown gesture must throw");
  assert.equal(err.code, "E_BAD_ARGS");
  assert.deepEqual(err.details.supported, ["swipe", "pinch", "rotate", "fling"]);
  assert.equal(wheels.length, 0);
});
