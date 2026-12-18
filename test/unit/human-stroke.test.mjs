// Wave A unit tests: human drawing stroke kinematics, curve interpolation,
// sharp-corner splitting, pressure taper, coherent hand tremor, pace profiles,
// aerial hover transit, and guaranteed mouseReleased cleanup on abort/stop.

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBatchStrokePlan,
  buildStrokePlan,
  createSeededRng,
  MAX_STROKES_PER_BATCH,
  playStrokeBatch,
  sampleCatmullRomChain,
  sampleCubicBezier,
  STROKE_PACE_PROFILES,
} from "../../lib/human/stroke.mjs";
import { FakeCdp } from "../harness.mjs";

test("sampleCubicBezier traces curved arc from start to end with smooth midpoint", () => {
  const pts = sampleCubicBezier(
    { x: 0, y: 100, pressure: 0.2 },
    { x: 30, y: 0 },
    { x: 70, y: 0 },
    { x: 100, y: 100, pressure: 0.8 },
    10,
    { includeStart: true },
  );
  assert.equal(pts.length, 11);
  assert.deepEqual({ x: Math.round(pts[0].x), y: Math.round(pts[0].y) }, { x: 0, y: 100 });
  assert.deepEqual({ x: Math.round(pts[10].x), y: Math.round(pts[10].y) }, { x: 100, y: 100 });
  // Arch peaks well above y=100 baseline.
  assert.ok(pts[5].y < 40, `Expected arch peak < 40, got ${pts[5].y}`);
  assert.ok(pts[5].pressure > pts[0].pressure && pts[5].pressure < pts[10].pressure);
});

test("sampleCatmullRomChain preserves sharp V-corner spikes while smoothing curves", () => {
  // Smooth curve leading into a sharp anime hair-spike tip, then smooth exit curve.
  const hairSpike = [
    { x: 100, y: 100 },
    { x: 120, y: 132 },
    { x: 142, y: 158 },
    { x: 150, y: 70 }, // crisp hair-spike peak
    { x: 162, y: 152 },
    { x: 190, y: 185 },
  ];
  const out = sampleCatmullRomChain(hairSpike, { cornerAngleDeg: 118, samplesPerSeg: 6 });
  const hasExactPeak = out.some((p) => Math.abs(p.x - 150) < 0.01 && Math.abs(p.y - 70) < 0.01);
  assert.equal(hasExactPeak, true, "sharp spike vertex must stay pinned");
  assert.ok(out.length > hairSpike.length * 2, `smooth legs must be spline-interpolated (got ${out.length} pts)`);
});

test("buildStrokePlan applies entry/exit pressure taper and anchors endpoints", () => {
  const plan = buildStrokePlan(
    {
      points: [
        [50, 100],
        [150, 80],
        [250, 120],
        [350, 100],
      ],
      style: "calligraphy",
      pace: "ai_turbo",
      pressure: 0.9,
      minPressure: 0.12,
      taperIn: 0.2,
      taperOut: 0.25,
      roughness: 0.8,
      seed: 42,
    },
  );
  assert.equal(plan.pointerType, "pen");
  assert.equal(plan.points[0].x, 50);
  assert.equal(plan.points[0].y, 100);
  const last = plan.points.at(-1);
  assert.equal(last.x, 350);
  assert.equal(last.y, 100);

  const mid = plan.points[Math.floor(plan.points.length / 2)];
  assert.ok(plan.points[0].pressure <= 0.25, `start tapered pressure (${plan.points[0].pressure})`);
  assert.ok(mid.pressure >= 0.75, `mid stroke pressure (${mid.pressure})`);
  assert.ok(last.pressure <= 0.25, `end tapered pressure (${last.pressure})`);
});

test("createSeededRng and coherent tremor are reproducible and bounded by style roughness", () => {
  const a = buildStrokePlan({ points: [[10, 10], [210, 10]], style: "sketch", seed: 777, overshootTailPx: 0 });
  const b = buildStrokePlan({ points: [[10, 10], [210, 10]], style: "sketch", seed: 777, overshootTailPx: 0 });
  const raw = buildStrokePlan({ points: [[10, 10], [210, 10]], style: "raw", seed: 777 });

  assert.deepEqual(a.points, b.points);
  const maxRawDev = Math.max(...raw.points.map((p) => Math.abs(p.y - 10)));
  const maxSketchDev = Math.max(...a.points.map((p) => Math.abs(p.y - 10)));
  assert.equal(maxRawDev, 0, "raw style has zero tremor");
  assert.ok(maxSketchDev > 0 && maxSketchDev <= 3, `sketch tremor bounded: ${maxSketchDev}`);
});

test("ai_turbo skips heavy per-point waits compared to balanced and livestream", () => {
  const spec = {
    points: [
      [100, 100],
      [200, 160],
      [300, 100],
    ],
    style: "lineart",
    seed: 123,
  };
  const turbo = buildStrokePlan(spec, { pace: "ai_turbo" });
  const balanced = buildStrokePlan(spec, { pace: "balanced" });
  const live = buildStrokePlan(spec, { pace: "livestream" });

  assert.ok(Math.max(...turbo.points.map((p) => p.dtMs)) <= 2);
  assert.ok(balanced.intendedMs > turbo.intendedMs * 2);
  assert.ok(live.intendedMs > balanced.intendedMs);
});

test("buildBatchStrokePlan compiles multiple strokes with aerial hover transit and rejects oversize batches", () => {
  const batch = buildBatchStrokePlan(
    {
      strokes: [
        { points: [[100, 100], [160, 140]], style: "lineart" },
        { bezier: [{ cp1x: 240, cp1y: 120, cp2x: 270, cp2y: 220, x: 320, y: 180 }], from: [220, 180], style: "sketch" },
      ],
      pace: "ai_turbo",
      hoverTransit: true,
      seed: 9,
    },
    { from: { x: 20, y: 20 } },
  );

  assert.equal(batch.strokesTotal, 2);
  assert.ok(batch.strokes[0].transit.length >= 2);
  assert.ok(batch.strokes[1].transit.length >= 2);
  assert.ok(batch.transitPoints >= 4);
  assert.ok(batch.bounds.minX <= 100 && batch.bounds.maxX >= 320);

  assert.equal(MAX_STROKES_PER_BATCH, 240);
  const maxBatch = buildBatchStrokePlan({
    strokes: new Array(MAX_STROKES_PER_BATCH).fill({ points: [[0, 0], [10, 10]], style: "raw" }),
    pace: "ai_turbo",
    hoverTransit: false,
  });
  assert.equal(maxBatch.strokesTotal, 240);

  assert.throws(
    () => buildBatchStrokePlan({ strokes: new Array(MAX_STROKES_PER_BATCH + 1).fill({ points: [[0, 0], [10, 10]] }) }),
    /Toi da 240/,
  );
});

test("playStrokeBatch dispatches trusted pen and mouse sequences cleanly", async () => {
  const sent = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Input.dispatchMouseEvent") sent.push({ ...params });
    if (method === "Runtime.evaluate") return { result: { value: false } };
    return {};
  });

  const penBatch = buildBatchStrokePlan(
    { points: [[50, 50], [90, 80], [130, 50]], style: "lineart", pointerMode: "pen", tiltX: 15, tiltY: -10 },
    { pace: "ai_turbo", hoverTransit: false, seed: 1 },
  );
  const resPen = await playStrokeBatch(cdp, 1, penBatch, { sleep: async () => {} });
  assert.equal(resPen.strokesCompleted, 1);
  assert.equal(resPen.cleanupRelease, false);
  const penDown = sent.find((e) => e.type === "mousePressed");
  const penMove = sent.find((e) => e.type === "mouseMoved" && e.buttons === 1);
  const penUp = sent.find((e) => e.type === "mouseReleased");
  assert.equal(penDown.pointerType, "pen");
  assert.equal(penMove.pointerType, "pen");
  assert.equal(penMove.tiltX, 15);
  assert.equal(penMove.tiltY, -10);
  assert.ok(typeof penMove.force === "number" && penMove.force > 0);
  assert.equal(penUp.buttons, 0);

  sent.length = 0;
  const mouseBatch = buildBatchStrokePlan(
    { points: [[50, 50], [120, 90]], style: "fill_sweep", pointerMode: "mouse" },
    { pace: "ai_turbo", hoverTransit: false, seed: 2 },
  );
  const resMouse = await playStrokeBatch(cdp, 1, mouseBatch, { sleep: async () => {} });
  assert.equal(resMouse.strokesCompleted, 1);
  const mDown = sent.find((e) => e.type === "mousePressed");
  assert.equal(mDown.pointerType, "mouse");
  assert.equal("force" in mDown, false);
});

test("playStrokeBatch guarantees mouseReleased cleanup on mid-stroke error and stops on __ocAgentStopped", async () => {
  const events = [];
  let moveCalls = 0;
  const errCdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") return { result: { value: false } };
    if (method === "Input.dispatchMouseEvent") {
      if (params.type === "mouseMoved" && params.buttons === 1) {
        moveCalls += 1;
        if (moveCalls === 3) throw new Error("CDP bridge drop");
      }
      events.push(params);
      return {};
    }
    return {};
  });

  const batch = buildBatchStrokePlan(
    { points: [[10, 10], [80, 10], [150, 10]], pace: "ai_turbo", hoverTransit: false },
    { seed: 3 },
  );
  await assert.rejects(
    () => playStrokeBatch(errCdp, 1, batch, { sleep: async () => {} }),
    (err) => {
      assert.match(err.message, /CDP bridge drop/);
      assert.equal(err.details.cleanupRelease, true);
      assert.equal(err.details.strokesCompleted, 0);
      return true;
    },
  );
  assert.equal(events.at(-1).type, "mouseReleased");
  assert.equal(events.at(-1).buttons, 0);

  // __ocAgentStopped halts before second stroke
  const stopEvents = [];
  let evalCount = 0;
  const stopCdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      evalCount += 1;
      return { result: { value: evalCount >= 2 } };
    }
    if (method === "Input.dispatchMouseEvent") stopEvents.push(params);
    return {};
  });
  const twoStrokes = buildBatchStrokePlan(
    {
      strokes: [
        { points: [[10, 10], [40, 20]] },
        { points: [[80, 80], [120, 90]] },
      ],
      pace: "ai_turbo",
      hoverTransit: false,
    },
    { seed: 4 },
  );
  const stopRes = await playStrokeBatch(stopCdp, 1, twoStrokes, { sleep: async () => {} });
  assert.equal(stopRes.stopped, true);
  assert.equal(stopRes.strokesCompleted, 1);
  assert.equal(stopRes.strokesTotal, 2);
  assert.equal(stopEvents.filter((e) => e.type === "mousePressed").length, 1);
  assert.equal(stopEvents.filter((e) => e.type === "mouseReleased").length, 1);
});

test("createSeededRng produces deterministic normalized floats in [0, 1)", () => {
  const r1 = createSeededRng(2026);
  const r2 = createSeededRng(2026);
  for (let i = 0; i < 8; i++) {
    const v1 = r1();
    const v2 = r2();
    assert.equal(v1, v2);
    assert.ok(v1 >= 0 && v1 < 1);
  }
});

test("ai_turbo pace profile enables pipelining and fast inter-stroke defaults without altering balanced/livestream", () => {
  assert.equal(STROKE_PACE_PROFILES.ai_turbo.transitSteps, 1);
  assert.equal(STROKE_PACE_PROFILES.ai_turbo.interStrokeMinMs, 0);
  assert.equal(STROKE_PACE_PROFILES.ai_turbo.interStrokeMaxMs, 2);
  assert.equal(STROKE_PACE_PROFILES.ai_turbo.pipelineWindow, 6);
  assert.equal(STROKE_PACE_PROFILES.ai_turbo.stoppedCheckEvery, 10);

  assert.equal(STROKE_PACE_PROFILES.balanced.pipelineWindow, 1);
  assert.equal(STROKE_PACE_PROFILES.balanced.stoppedCheckEvery, 1);
  assert.equal(STROKE_PACE_PROFILES.livestream.pipelineWindow, 1);
  assert.equal(STROKE_PACE_PROFILES.livestream.stoppedCheckEvery, 1);
});

test("ai_turbo pipelining dispatches all points in exact [0..N] FIFO order with bounded in-flight concurrency", async () => {
  const sent = [];
  let inFlight = 0;
  let maxMoveInFlight = 0;
  const cdp = new FakeCdp(async (_tabId, method, params) => {
    if (method === "Runtime.evaluate") return { result: { value: false } };
    if (method === "Input.dispatchMouseEvent") {
      sent.push({ ...params });
      inFlight += 1;
      if (params.type === "mouseMoved" && params.buttons === 1) {
        maxMoveInFlight = Math.max(maxMoveInFlight, inFlight);
      } else {
        assert.equal(inFlight, 1, `${params.type} (buttons=${params.buttons}) must remain synchronously awaited`);
      }
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
      return {};
    }
    return {};
  });

  const plan = buildBatchStrokePlan(
    {
      points: [[0, 20], [120, 20], [240, 20]],
      style: "raw",
      pace: "ai_turbo",
      hoverTransit: false,
    },
    { seed: 11 },
  );
  // Ensure enough points (> pipelineWindow) to exercise multiple pipeline windows.
  assert.ok(plan.strokes[0].points.length > STROKE_PACE_PROFILES.ai_turbo.pipelineWindow);

  const res = await playStrokeBatch(cdp, 1, plan);
  assert.equal(res.strokesCompleted, 1);
  assert.equal(res.pointsDispatched, plan.strokes[0].points.length);
  assert.ok(maxMoveInFlight > 1 && maxMoveInFlight <= STROKE_PACE_PROFILES.ai_turbo.pipelineWindow, `expected 2..6 in-flight moves, got ${maxMoveInFlight}`);

  assert.equal(sent[0].type, "mouseMoved");
  assert.equal(sent[0].buttons, 0);
  assert.equal(sent[1].type, "mousePressed");
  assert.equal(sent.at(-1).type, "mouseReleased");
  assert.equal(sent.at(-1).buttons, 0);

  const dragMoves = sent.slice(2, -1);
  assert.equal(dragMoves.length, plan.strokes[0].points.length - 1);
  for (let i = 0; i < dragMoves.length; i++) {
    assert.equal(dragMoves[i].type, "mouseMoved");
    assert.equal(dragMoves[i].buttons, 1);
    assert.equal(dragMoves[i].x, plan.strokes[0].points[i + 1].x);
    assert.equal(dragMoves[i].y, plan.strokes[0].points[i + 1].y);
  }
});

test("ai_turbo checks __ocAgentStopped at reduced frequency (<= ceil(strokes/10)) and halts on interval boundary", async () => {
  let evalCount = 0;
  const cdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") {
      evalCount += 1;
      return { result: { value: false } };
    }
    return {};
  });

  const strokes25 = Array.from({ length: 25 }, (_, i) => ({
    points: [[10 + i * 5, 10], [30 + i * 5, 30]],
    style: "raw",
  }));
  const batch25 = buildBatchStrokePlan({ strokes: strokes25, pace: "ai_turbo", hoverTransit: false }, { seed: 5 });
  const resAll = await playStrokeBatch(cdp, 1, batch25);
  assert.equal(resAll.strokesCompleted, 25);
  assert.equal(resAll.stopped, false);
  assert.ok(evalCount <= Math.ceil(25 / 10), `expected <= 3 stopped checks for 25 strokes, got ${evalCount}`);
  assert.equal(evalCount, 3);

  // Stops mid-batch at interval boundary (stroke index 10 -> 2nd check)
  let midEvalCount = 0;
  const stopMidCdp = new FakeCdp((_tabId, method) => {
    if (method === "Runtime.evaluate") {
      midEvalCount += 1;
      return { result: { value: midEvalCount >= 2 } };
    }
    return {};
  });
  const resStop = await playStrokeBatch(stopMidCdp, 1, batch25);
  assert.equal(resStop.stopped, true);
  assert.equal(resStop.strokesCompleted, 10);
  assert.equal(midEvalCount, 2);
});

test("ai_turbo pipelined playStrokeBatch guarantees mouseReleased cleanup if an in-flight mouseMoved fails", async () => {
  const events = [];
  let dragMoveCount = 0;
  const failCdp = new FakeCdp(async (_tabId, method, params) => {
    if (method === "Runtime.evaluate") return { result: { value: false } };
    if (method === "Input.dispatchMouseEvent") {
      if (params.type === "mouseMoved" && params.buttons === 1) {
        const seq = ++dragMoveCount;
        await new Promise((resolve) => setImmediate(resolve));
        if (seq === 4) throw new Error("pipelined CDP drop");
      }
      events.push(params);
      return {};
    }
    return {};
  });

  const plan = buildBatchStrokePlan(
    { points: [[0, 10], [100, 10]], style: "raw", pace: "ai_turbo", hoverTransit: false },
    { seed: 19 },
  );
  await assert.rejects(
    () => playStrokeBatch(failCdp, 1, plan),
    (err) => {
      assert.match(err.message, /pipelined CDP drop/);
      assert.equal(err.details.cleanupRelease, true);
      assert.equal(err.details.strokesCompleted, 0);
      return true;
    },
  );
  assert.equal(events.at(-1).type, "mouseReleased");
  assert.equal(events.at(-1).buttons, 0);
});
