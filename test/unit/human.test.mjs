import test from "node:test";
import assert from "node:assert/strict";
import {
  minJerk,
  fittsDurationMs,
  pickTargetPoint,
  buildBezierPath,
  buildTypingSchedule,
  buildTouchGesturePoints,
  moveHumanPointer,
  dispatchTouchGesture,
  planSliderSteps,
  planHoldSteps,
} from "../../lib/human.js";
import { createChromeMock, FakeCdp, axTree } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";

const TREE = axTree([
  { role: "RootWebArea" },
  { role: "main", parent: 0 },
  { role: "button", name: "Submit", parent: 1 },
  { role: "textbox", name: "Message", parent: 1 },
]);

test("T74.1: minJerk and fittsDurationMs obey biomechanical invariants", () => {
  assert.equal(minJerk(0), 0);
  assert.equal(minJerk(0.5), 0.5);
  assert.equal(minJerk(1), 1);
  assert.ok(minJerk(0.25) < 0.25, "starts slower than linear");
  assert.ok(minJerk(0.75) > 0.75, "decelerates smoothly toward 1");

  const shortMs = fittsDurationMs(40, 40);
  const longMs = fittsDurationMs(600, 16);
  assert.ok(shortMs >= 90 && shortMs <= 680);
  assert.ok(longMs > shortMs, "longer distance and smaller target takes longer");
  assert.ok(longMs <= 680);
});

test("T74.2: pickTargetPoint samples inside the safe inner 60% of box", () => {
  const box = { x: 100, y: 200, w: 120, h: 60 };
  for (let i = 0; i < 30; i++) {
    const pt = pickTargetPoint(box);
    assert.ok(pt.x >= 124 && pt.x <= 196, `x=${pt.x} inside inner 60%`);
    assert.ok(pt.y >= 212 && pt.y <= 248, `y=${pt.y} inside inner 60%`);
  }
  const tiny = pickTargetPoint({ x: 50, y: 60, w: 2, h: 2 });
  assert.deepEqual(tiny, { x: 51, y: 61 });
});

test("T74.3: buildBezierPath reaches target and adds overshoot on long transits", () => {
  const shortPath = buildBezierPath({ x: 100, y: 100 }, { x: 180, y: 140 }, { overshoot: true });
  assert.ok(shortPath.length >= 6);
  assert.deepEqual({ x: shortPath.at(-1).x, y: shortPath.at(-1).y }, { x: 180, y: 140 });

  const longPath = buildBezierPath({ x: 10, y: 10 }, { x: 500, y: 400 }, { steps: 12, overshoot: true });
  assert.equal(longPath.length, 15, "12 main steps + 3 overshoot correction steps");
  assert.deepEqual({ x: longPath.at(-1).x, y: longPath.at(-1).y }, { x: 500, y: 400 });
});

test("T74.4: buildTypingSchedule accelerates common digrams and pauses on boundaries", () => {
  const fixedRng = () => 0.5;
  const sched = buildTypingSchedule("the. A", { wpm: 68, rng: fixedRng });
  assert.equal(sched.length, 6);
  const thFlight = sched[1].flightMs; // 't' -> 'h' (fast digram)
  const spaceAfterDot = sched[4].flightMs; // '.' -> ' ' (boundary pause)
  const shiftA = sched[5].flightMs; // ' ' -> 'A' (boundary/uppercase)
  assert.ok(thFlight < spaceAfterDot, `digram flight (${thFlight}ms) < boundary pause (${spaceAfterDot}ms)`);
  assert.ok(thFlight < shiftA);
});

test("T74.5: buildTouchGesturePoints supports tap, double_tap, long_press, swipe, and pinch", () => {
  const tap = buildTouchGesturePoints("tap", { x: 100, y: 120 });
  assert.equal(tap[0].type, "touchStart");
  assert.equal(tap.at(-1).type, "touchEnd");

  const swipe = buildTouchGesturePoints("swipe", { x: 200, y: 500, toX: 200, toY: 150, steps: 8 });
  assert.equal(swipe.length, 10);
  assert.equal(swipe[0].touchPoints[0].y, 500);
  assert.equal(swipe[8].touchPoints[0].y, 150);

  const pinch = buildTouchGesturePoints("pinch", { x: 300, y: 300, scale: 2.0, steps: 6 });
  assert.equal(pinch[0].touchPoints.length, 2, "pinch uses 2 simultaneous touch points");
  const startSpan = pinch[0].touchPoints[1].x - pinch[0].touchPoints[0].x;
  const endSpan = pinch[6].touchPoints[1].x - pinch[6].touchPoints[0].x;
  assert.ok(endSpan > startSpan, "scale > 1 spreads fingers apart");
});

test("T74.6: click, hover, scroll, and type integrate human=true and mobile touch gestures", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "App", url: "https://app.example.com/", active: true, windowId: 10 }],
  });
  const mouseEvents = [];
  const touchEvents = [];
  const keyEvents = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Accessibility.getFullAXTree") return TREE;
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "Input.dispatchMouseEvent") {
      mouseEvents.push(params);
      return {};
    }
    if (method === "Input.dispatchTouchEvent") {
      touchEvents.push(params);
      return {};
    }
    if (method === "Input.dispatchKeyEvent") {
      keyEvents.push(params);
      return {};
    }
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("const type = tag === 'input'")) {
        return {
          result: {
            value: { tag: "input", type: "text", contentEditable: false, disabled: false, readOnly: false, editable: true, value: "" },
          },
        };
      }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 200, y: 150, w: 120, h: 44, cx: 260, cy: 172 } } };
      }
      if (decl.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      return { result: { value: { tag: "BUTTON", text: "Submit", disabled: false } } };
    }
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("visibilityState")) return { result: { value: "visible" } };
      if (expr.includes("innerWidth")) return { result: { value: "1280,800" } };
      return { result: { value: true } };
    }
    return {};
  });
  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  const call = (name, args) => TOOLS.get(name)(args);

  await call("snapshot", { tabId: 1 });

  const clickRes = await call("click", { tabId: 1, ref: "e1002", human: true });
  assert.ok(clickRes.data.human.points >= 6, "dispatched smooth Bezier path");
  assert.ok(clickRes.data.heldMs >= 40, "applied natural press-to-release hold");
  assert.ok(mouseEvents.filter((e) => e.type === "mouseMoved").length >= 6);

  // A human right-click must not hold the button: Chrome opens the native
  // context menu between press and release, which blocks the next CDP command.
  const rightRes = await call("click", { tabId: 1, ref: "e1002", human: true, button: "right" });
  assert.equal(rightRes.data.heldMs, 0, "right click must not hold by default");
  const zeroHold = await call("click", { tabId: 1, ref: "e1002", human: true, holdMs: 0 });
  assert.equal(zeroHold.data.heldMs, 0, "explicit holdMs:0 must be honored");

  // clickCount:2 must be two press/release pairs (1 then 2); a single pair with
  // clickCount=2 does not produce a dblclick event.
  await call("click", { tabId: 1, ref: "e1002", human: true, clickCount: 2 });
  const presses = mouseEvents.filter((e) => e.type === "mousePressed").slice(-2);
  assert.deepEqual(presses.map((e) => e.clickCount), [1, 2], "double click sends two pairs");

  const swipeRes = await call("click", { tabId: 1, x: 200, y: 400, gesture: "swipe", toX: 200, toY: 120, steps: 6 });
  assert.equal(swipeRes.data.via, "touch");
  assert.equal(swipeRes.data.gesture, "swipe");
  assert.ok(touchEvents.some((e) => e.type === "touchMove"));

  assert.equal(buildTypingSchedule("hi", { profile: "realistic", typoRate: 0 }).length, 2, "explicit typoRate:0 must disable typos");
  const typeRes = await call("type", { tabId: 1, ref: "e1003", text: "hi", human: true, wpm: 120, typoRate: 0 });
  assert.equal(typeRes.data.via, "human_keys");
  assert.equal(typeRes.data.human.keys, 2);
  assert.equal(keyEvents.length, 4);

  const scrollRes = await call("scroll", { tabId: 1, delta_y: 400, human: true });
  assert.equal(scrollRes.data.how, "humanWheel");
});

test("T82: planSliderSteps and planHoldSteps produce realistic overshoot, micro-wobble, and tremor schedules", () => {
  const slider = planSliderSteps(100, 200, 240, { rng: () => 0.5 });
  assert.ok(slider.steps.length >= 18 && slider.steps.length <= 30);
  assert.ok(slider.durationMs >= 450 && slider.durationMs <= 1200);
  assert.equal(slider.endX, 340);
  assert.equal(slider.endY, 200);
  assert.deepEqual(
    { x: slider.steps.at(-1).x, y: slider.steps.at(-1).y },
    { x: 340, y: 200 },
  );
  assert.ok(
    slider.steps.some((s) => s.x > 340),
    "includes subtle end-of-track overshoot before settling at endX",
  );
  assert.ok(
    slider.steps.some((s) => s.y !== 200),
    "includes vertical micro-wobble",
  );

  const hold = planHoldSteps(150, 250, 1200, { rng: () => 0.25 });
  assert.equal(hold.holdMs, 1200);
  assert.ok(hold.steps.length >= 8);
  const sumDt = hold.steps.reduce((acc, s) => acc + s.dtMs, 0);
  assert.equal(sumDt, 1200);
  for (const st of hold.steps) {
    assert.ok(Math.abs(st.x - 150) <= 1);
    assert.ok(Math.abs(st.y - 250) <= 1);
  }
});

test("T95: biometric touch physics modulates force, radiusX/Y, rotationAngle, and tiltX/Y", () => {
  const swipe = buildTouchGesturePoints("swipe", {
    x: 100,
    y: 400,
    toX: 100,
    toY: 120,
    steps: 6,
    pressure: 0.8,
    radiusX: 14,
    radiusY: 18,
    twist: 25,
    tiltX: 10,
    tiltY: -5,
  });
  const startPt = swipe[0].touchPoints[0];
  const midPt = swipe[3].touchPoints[0];
  assert.equal(startPt.rotationAngle, 25);
  assert.equal(startPt.tiltX, 10);
  assert.equal(startPt.tiltY, -5);
  assert.ok(midPt.force > startPt.force, "touchMove force peaks higher than touchStart ramp");
  assert.ok(midPt.radiusX >= startPt.radiusX, "contact area expands at peak pressure");
});

