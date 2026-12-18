// human-touch lane: touch gestures over real CDP Input.dispatchTouchEvent.
//
// Proves what the tool actually dispatched: rotate angle monotonicity, touch
// drag with >=4 moves, fling step distances that decrease, tap/double/long
// press, pinch scale change, a touchEnd on every path (including failures),
// frame session propagation, and E_UNSUPPORTED instead of a DOM fallback.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import {
  buildTouchGesturePoints,
  dispatchTouchGesture,
} from "../../lib/human/touch.mjs";

const BOX = { x: 200, y: 150, w: 140, h: 40, cx: 270, cy: 170 };

function setup({ failAt = null } = {}) {
  createChromeMock({ tabs: [{ id: 1, title: "Touch", url: "https://touch.test/", active: true, windowId: 10 }] });
  const touches = [];
  const attempts = [];
  const emulation = [];
  const evals = [];
  const cdp = new FakeCdp((tabId, method, params = {}) => {
    if (method === "Input.dispatchTouchEvent") {
      const attempt = { ...params, n: attempts.length };
      attempts.push(attempt);
      if (typeof failAt === "function" && failAt(attempt, attempts)) throw new Error("Touch events are not supported");
      touches.push(params);
      return {};
    }
    if (method === "Emulation.setTouchEmulationEnabled") {
      emulation.push(params);
      return {};
    }
    if (method === "DOM.scrollIntoViewIfNeeded") return {};
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 777 } };
    if (method === "Runtime.releaseObject") return {};
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      evals.push(expr);
      if (expr.startsWith("document.querySelector(")) return { result: { objectId: "obj:sel" } };
      if (expr.includes("window.innerWidth")) return { result: { value: "1280,800" } };
      if (expr === "document.visibilityState") return { result: { value: "visible" } };
      return { result: { value: null } };
    }
    if (method === "Runtime.callFunctionOn") {
      const body = String(params.functionDeclaration ?? "");
      if (body.includes("getBoundingClientRect")) return { result: { value: { ...BOX } } };
      return { result: { value: null } };
    }
    return {};
  });
  // FakeCdp drops the 4th send() argument; capture it here so frame sessions
  // and the touch-emulation call can be asserted.
  const sends = [];
  const send = cdp.send.bind(cdp);
  cdp.send = async (tabId, method, params = {}, opts = {}) => {
    sends.push({ method, params, opts });
    return send(tabId, method, params);
  };
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  return { cdp, touches, attempts, emulation, evals, sends, call: (name, args) => TOOLS.get(name)(args) };
}

const types = (list) => list.map((e) => e.type);
const moves = (frames) => frames.filter((f) => f.type === "touchMove");

test("H6.1: tap dispatches touchStart then touchEnd and reports via/touch metadata", async () => {
  const { call, touches, emulation } = setup();
  const res = await call("touch", { tabId: 1, gesture: "tap", x: 120, y: 240 });
  assert.equal(res.data.via, "touch");
  assert.equal(res.data.gesture, "tap");
  assert.equal(res.data.frames, 2);
  assert.equal(res.data.points, 1);
  assert.equal(res.data.moves, 0);
  assert.deepEqual(types(touches), ["touchStart", "touchEnd"]);
  assert.equal(touches[0].touchPoints[0].x, 120);
  assert.equal(touches[0].touchPoints[0].y, 240);
  assert.ok(res.data.biometric.peakForce > 0 && res.data.biometric.peakForce <= 1);
  assert.ok(res.data.durationMs >= 0 && res.data.durationMs >= res.data.intendedMs - 20);
  assert.equal(res.data.touchEmulation.enabled, true);
  assert.equal(emulation.length, 1);
  assert.equal(emulation[0].enabled, true);
  assert.equal(emulation[0].maxTouchPoints, 5);
});

test("H6.2: double_tap sends two start/end pairs and keeps the touchEmulation record", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "double_tap", x: 60, y: 70 });
  assert.equal(res.data.gesture, "double_tap");
  assert.equal(res.data.tapCount, 2);
  assert.deepEqual(types(touches), ["touchStart", "touchEnd", "touchStart", "touchEnd"]);
  assert.equal(touches.filter((e) => e.type === "touchStart").length, 2);
});

test("H6.3: long_press really holds for holdMs and measures the wall clock", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "long_press", x: 60, y: 70, holdMs: 220 });
  assert.equal(res.data.gesture, "long_press");
  assert.equal(res.data.holdMs, 220);
  assert.deepEqual(types(touches), ["touchStart", "touchMove", "touchEnd"]);
  assert.ok(res.data.durationMs >= 200, `long press measured only ${res.data.durationMs}ms`);
});

test("H6.4: swipe walks a min-jerk path from the start to the requested end", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "swipe", x: 200, y: 500, toX: 200, toY: 150, steps: 6 });
  assert.equal(res.data.gesture, "swipe");
  assert.equal(res.data.moves, 6);
  assert.ok(res.data.moves >= 4);
  assert.deepEqual(res.data.from, { x: 200, y: 500 });
  assert.deepEqual(res.data.to, { x: 200, y: 150 });
  assert.equal(res.data.distance, 350);
  const frames = touches.filter((e) => e.type === "touchMove");
  for (let i = 1; i < frames.length; i++) {
    assert.ok(frames[i].touchPoints[0].y <= frames[i - 1].touchPoints[0].y + 1, "swipe must advance toward the end");
  }
  assert.equal(frames.at(-1).touchPoints[0].y, 150);
  assert.deepEqual(types(touches), ["touchStart", ...Array(6).fill("touchMove"), "touchEnd"]);
});

test("H6.5: pinch spreads two symmetric fingers and reports the scale change", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "pinch", x: 300, y: 300, scale: 2, steps: 6 });
  assert.equal(res.data.gesture, "pinch");
  assert.equal(res.data.scale, 2);
  assert.equal(res.data.maxTouches, 2);
  const frames = touches.filter((e) => e.type === "touchMove");
  assert.ok(frames.length >= 4);
  const spans = frames.map((f) => f.touchPoints[1].x - f.touchPoints[0].x);
  assert.ok(spans.at(-1) > spans[0], `span must grow: ${spans[0]} -> ${spans.at(-1)}`);
  for (let i = 1; i < spans.length; i++) assert.ok(spans[i] >= spans[i - 1] - 1, "pinch span must be monotonic");
  for (const f of frames) {
    const mid = (f.touchPoints[0].x + f.touchPoints[1].x) / 2;
    assert.ok(Math.abs(mid - 300) <= 1, "pinch must stay symmetric about the centroid");
  }
});

test("H6.6: rotate is two fingers around the centre with a monotonic angle delta", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "rotate", x: 300, y: 300, angle: 45, radius: 80, steps: 12 });
  assert.equal(res.data.gesture, "rotate");
  assert.equal(res.data.angle, 45);
  assert.equal(res.data.radius, 80);
  assert.equal(res.data.maxTouches, 2);
  const frames = buildTouchGesturePoints("rotate", { x: 300, y: 300, angle: 45, radius: 80, steps: 12 });
  const moves = frames.filter((f) => f.type === "touchMove");
  assert.equal(moves.length, 12);
  for (let i = 1; i < moves.length; i++) {
    assert.ok(moves[i].angleDeg > moves[i - 1].angleDeg, `rotate angle must increase: ${moves[i - 1].angleDeg} -> ${moves[i].angleDeg}`);
  }
  assert.ok(Math.abs(moves.at(-1).angleDeg - 45) < 1e-6);
  // The dispatched coordinates must also rotate: point 1's angle about the
  // centre rises from ~0 to ~45 degrees (rounding tolerance).
  const points = touches.filter((e) => e.type === "touchMove").map((e) => e.touchPoints[1]);
  const angles = points.map((p) => (Math.atan2(p.y - 300, p.x - 300) * 180) / Math.PI);
  for (let i = 1; i < angles.length; i++) assert.ok(angles[i] >= angles[i - 1] - 2, `point angle must not go backwards: ${angles[i - 1]} -> ${angles[i]}`);
  assert.ok(Math.abs(angles.at(-1) - 45) <= 2, `final point angle ${angles.at(-1)} must be near 45`);
  assert.equal(touches.at(-1).type, "touchEnd");
});

test("H6.7: touch drag dispatches >=4 touchMove frames along the path, then touchEnd", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "drag", x: 100, y: 100, toX: 400, toY: 300, steps: 8 });
  assert.equal(res.data.gesture, "drag");
  assert.equal(res.data.moves, 8);
  assert.ok(res.data.moves >= 4);
  assert.deepEqual(res.data.from, { x: 100, y: 100 });
  assert.deepEqual(res.data.to, { x: 400, y: 300 });
  const frames = touches.filter((e) => e.type === "touchMove");
  assert.equal(frames.length, 8);
  const progress = frames.map((f) => (f.touchPoints[0].x - 100) + (f.touchPoints[0].y - 100));
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i] >= progress[i - 1], "drag progress must be monotonic");
  assert.equal(frames.at(-1).touchPoints[0].x, 400, "drag must end at the requested x");
  assert.equal(frames.at(-1).touchPoints[0].y, 300, "drag must end at the requested y");
  assert.equal(touches.at(-1).type, "touchEnd");
});

test("H6.8: fling uses short frames with strictly decreasing step distances and reports velocity", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "fling", x: 200, y: 600, toX: 200, toY: 340, steps: 10 });
  assert.equal(res.data.gesture, "fling");
  assert.equal(res.data.fling.steps, 10);
  const frames = touches.filter((e) => e.type === "touchMove");
  assert.equal(frames.length, 10);
  const steps = res.data.fling.stepDistances;
  assert.equal(steps.length, 10);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] <= steps[i - 1], `fling distance must decrease: ${steps[i - 1]} -> ${steps[i]}`);
  assert.ok(steps[0] > steps.at(-1), "first fling step must be longer than the last");
  assert.ok(res.data.fling.velocityPxMs > 0, "fling must report a positive velocity");
  assert.ok(res.data.fling.velocityPxS > 0);
  assert.ok(res.data.fling.motionMs <= 160, `fling frames must be short: ${res.data.fling.motionMs}ms`);
  assert.equal(touches.at(-1).type, "touchEnd");
});

test("H6.9: touch fails with E_UNSUPPORTED when the browser rejects the gesture, with no DOM fallback", async () => {
  const { call, attempts, evals } = setup({ failAt: (a) => a.type === "touchStart" });
  await assert.rejects(
    () => call("touch", { tabId: 1, gesture: "tap", x: 10, y: 10 }),
    (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.match(err.message, /touch/i);
      assert.equal(err.details.stage, "dispatch");
      return true;
    },
  );
  assert.deepEqual(types(attempts), ["touchStart"]);
  assert.equal(evals.filter((e) => /dispatchEvent|\.click\(|pointerdown/.test(e)).length, 0, "must not fake the gesture in the DOM");
});

test("H6.10: a failed touchMove still sends a cleanup touchEnd before rejecting", async () => {
  const { call, attempts } = setup({ failAt: (a) => a.type === "touchMove" && a.n === 2 });
  await assert.rejects(
    () => call("touch", { tabId: 1, gesture: "swipe", x: 200, y: 400, toX: 200, toY: 100, steps: 6 }),
    (err) => {
      assert.equal(err.code, "E_UNSUPPORTED");
      assert.equal(err.details.cleaned, true);
      return true;
    },
  );
  assert.deepEqual(types(attempts), ["touchStart", "touchMove", "touchMove", "touchEnd"]);
  assert.equal(attempts.at(-1).touchPoints.length, 0, "cleanup touchEnd must carry no points");
});

test("H6.11: a frame session is propagated to emulation and every touch event", async () => {
  const { cdp, sends } = setup();
  const res = await dispatchTouchGesture(cdp, 1, "tap", { x: 5, y: 6, sessionId: "S-FRAME" });
  assert.equal(res.touchEmulation.enabled, true);
  const touchCalls = sends.filter((s) => s.method === "Input.dispatchTouchEvent");
  assert.equal(touchCalls.length, 2);
  assert.ok(touchCalls.every((s) => s.opts.sessionId === "S-FRAME"));
  assert.equal(sends.find((s) => s.method === "Emulation.setTouchEmulationEnabled").opts.sessionId, "S-FRAME");
});

test("H6.12: a selector resolves to the element box before touchStart", async () => {
  const { call, touches } = setup();
  const res = await call("touch", { tabId: 1, gesture: "tap", selector: "#h1" });
  assert.equal(res.data.via, "touch");
  assert.equal(res.data.ref, null);
  const p = touches[0].touchPoints[0];
  assert.ok(p.x >= BOX.x && p.x <= BOX.x + BOX.w, `x ${p.x} outside the element box`);
  assert.ok(p.y >= BOX.y && p.y <= BOX.y + BOX.h, `y ${p.y} outside the element box`);
});

test("H6.13: unknown gestures are rejected, never silently downgraded to a tap", async () => {
  const { call, cdp, touches } = setup();
  await assert.rejects(() => call("touch", { tabId: 1, gesture: "pinch_zoom", x: 1, y: 2 }), (err) => err.code === "E_BAD_ARGS");
  await assert.rejects(
    () => dispatchTouchGesture(cdp, 1, "not_a_gesture", { x: 1, y: 2 }),
    (err) => err.code === "E_UNSUPPORTED",
  );
  assert.equal(buildTouchGesturePoints("not_a_gesture", {}).length, 0);
  assert.equal(touches.length, 0);
});

test("H6.14: touchEnd is the terminal event for every supported gesture", async () => {
  for (const gesture of ["tap", "double_tap", "long_press", "swipe", "pinch", "rotate", "drag", "fling"]) {
    const { call, touches } = setup();
    const args = { tabId: 1, gesture, x: 200, y: 300 };
    if (gesture === "swipe" || gesture === "fling") Object.assign(args, { toX: 200, toY: 120 });
    if (gesture === "drag") Object.assign(args, { toX: 320, toY: 360 });
    if (gesture === "long_press") args.holdMs = 200;
    const res = await call("touch", args);
    assert.equal(touches.at(-1).type, "touchEnd", `${gesture} must end with touchEnd`);
    assert.ok(res.data.frames >= 2);
    assert.equal(res.data.via, "touch");
  }
});
