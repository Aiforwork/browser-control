// Wave A integration test: registers the real extension TOOLS registry
// and executes `stroke_path` against a simulated HTML5 <canvas> surface via FakeCdp.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { getLastCursor, setLastCursor } from "../../lib/human.js";

function setupCanvasHarness({ stoppedOnStroke = Infinity } = {}) {
  createChromeMock({
    tabs: [{ id: 1, title: "Kleki Mock", url: "https://kleki.mock/", active: true, windowId: 10 }],
  });
  const inkStrokes = [];
  const rawEvents = [];
  let current = null;
  let strokeEvalCount = 0;

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      if (String(params.expression ?? "").includes("__ocAgentStopped")) {
        strokeEvalCount += 1;
        return { result: { value: strokeEvalCount > stoppedOnStroke } };
      }
      return { result: { value: null } };
    }
    if (method === "Input.dispatchMouseEvent") {
      rawEvents.push({ ...params });
      if (params.type === "mousePressed") {
        current = {
          pointerType: params.pointerType,
          button: params.button,
          points: [{ x: params.x, y: params.y, force: params.force ?? null }],
        };
      } else if (params.type === "mouseMoved" && params.buttons > 0 && current) {
        current.points.push({ x: params.x, y: params.y, force: params.force ?? null });
      } else if (params.type === "mouseReleased" && current) {
        current.points.push({ x: params.x, y: params.y, force: params.force ?? null });
        inkStrokes.push(current);
        current = null;
      }
      return {};
    }
    return {};
  });

  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  setLastCursor(1, { x: 100, y: 100 });
  return { cdp, inkStrokes, rawEvents, call: (args) => TOOLS.get("stroke_path")(args) };
}

test("stroke_path draws multi-stroke character contour + bezier shading on canvas in ai_turbo", async () => {
  const { inkStrokes, rawEvents, call } = setupCanvasHarness();

  const res = await call({
    tabId: 1,
    pace: "ai_turbo",
    style: "lineart",
    pointerMode: "pen",
    hoverTransit: true,
    seed: 101,
    strokes: [
      {
        // Jaw contour with corner
        points: [
          [200, 180],
          [205, 250],
          [260, 290],
          [315, 250],
          [320, 180],
        ],
        taperIn: 0.15,
        taperOut: 0.15,
      },
      {
        // Curved hair strand via cubic bezier
        from: [260, 120],
        bezier: [{ cp1x: 210, cp1y: 130, cp2x: 185, cp2y: 200, x: 195, y: 260 }],
        style: "sketch",
      },
      {
        // Fill sweep zigzag inside cheek
        style: "fill_sweep",
        points: [
          [220, 220],
          [245, 220],
          [222, 228],
          [246, 228],
        ],
      },
    ],
  });

  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.pace, "ai_turbo");
  assert.equal(res.data.strokesTotal, 3);
  assert.equal(res.data.strokesCompleted, 3);
  assert.equal(res.data.stopped, false);
  assert.equal(inkStrokes.length, 3);
  assert.ok(res.data.transitDispatched > 0, "aerial hover transit ran between strokes");

  // Every stroke rendered multiple intermediate points with pen pressure
  for (const s of inkStrokes) {
    assert.equal(s.pointerType, "pen");
    assert.ok(s.points.length >= 4, `expected curved stroke points, got ${s.points.length}`);
  }
  // Tapered mid pressure exceeds endpoints on jaw contour
  const jawForces = inkStrokes[0].points.map((p) => p.force);
  assert.ok(jawForces[Math.floor(jawForces.length / 2)] > jawForces[0]);

  // Between stroke 0 release and stroke 1 press, there were hover mouseMoved events with buttons:0
  const release0 = rawEvents.findIndex((e) => e.type === "mouseReleased");
  const press1 = rawEvents.findIndex((e, idx) => idx > release0 && e.type === "mousePressed");
  const betweenMoves = rawEvents.slice(release0 + 1, press1).filter((e) => e.type === "mouseMoved");
  assert.ok(betweenMoves.length >= 2);
  assert.ok(betweenMoves.every((e) => e.buttons === 0));

  // Cursor state updated cleanly
  assert.deepEqual(getLastCursor(1), res.data.lastPoint);
});

test("stroke_path supports pointerMode=mouse fallback without pen pressure/tilt fields", async () => {
  const { inkStrokes, rawEvents, call } = setupCanvasHarness();

  const res = await call({
    tabId: 1,
    pace: "ai_turbo",
    pointerMode: "mouse",
    hoverTransit: false,
    points: [
      [10, 10],
      [60, 40],
      [120, 20],
    ],
  });

  assert.equal(res.data.strokesCompleted, 1);
  assert.equal(inkStrokes.length, 1);
  assert.equal(inkStrokes[0].pointerType, "mouse");
  assert.ok(rawEvents.every((e) => e.pointerType === "mouse" && !("force" in e)));
});

test("stroke_path rejects invalid args with typed E_BAD_ARGS", async () => {
  const { call } = setupCanvasHarness();

  await assert.rejects(() => call({ tabId: 1 }), (e) => e.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, pace: "invalid_pace", points: [[0, 0], [10, 10]] }), (e) => e.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, style: "unknown_style", points: [[0, 0], [10, 10]] }), (e) => e.code === "E_BAD_ARGS");
  await assert.rejects(() => call({ tabId: 1, pointerMode: "laser", points: [[0, 0], [10, 10]] }), (e) => e.code === "E_BAD_ARGS");
});

test("stroke_path stops cleanly mid-batch when window.__ocAgentStopped becomes true", async () => {
  const { inkStrokes, call } = setupCanvasHarness({ stoppedOnStroke: 1 });
  const res = await call({
    tabId: 1,
    pace: "ai_turbo",
    strokes: [
      { points: [[10, 10], [80, 10]] },
      { points: [[10, 50], [80, 50]] },
      { points: [[10, 90], [80, 90]] },
    ],
  });
  assert.equal(res.data.stopped, true);
  assert.equal(res.data.strokesCompleted, 1);
  assert.equal(inkStrokes.length, 1);
});
