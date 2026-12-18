// Wave B unit tests: deep canvas probe expression, multi-frame ranking,
// empirical pen vs mouse pointer-mode detection (+ Ctrl+Z undo), normalized
// [0..1] coordinate mapping, and out-of-bounds tremor clamping.

import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCanvasProbeExpr,
  getCanvasHint,
  inspectCanvases,
  probeCanvasPointerMode,
  setCanvasHint,
} from "../../lib/human/canvas-probe.mjs";
import { buildBatchStrokePlan, buildStrokePlan } from "../../lib/human/stroke.mjs";
import { FakeCdp } from "../harness.mjs";
import { E, ToolError } from "../../lib/errors.js";

test("buildCanvasProbeExpr produces clean self-contained probe code respecting options", () => {
  const expr = buildCanvasProbeExpr({ selector: "#kleki-canvas", minSize: 64, includeShadow: true });
  assert.match(expr, /#kleki-canvas/);
  assert.match(expr, /minPx=64/);
  assert.match(expr, /walkShadow=true/);
  assert.doesNotThrow(() => new Function(`return (${expr})`));
});

test("inspectCanvases ranks actionable canvas across main and child frames and caches primary", async () => {
  const cdp = new FakeCdp();
  cdp.frames.set(7, [{ alias: "f1", sessionId: "sess-f1" }]);
  cdp.send = async (tabId, method, params, opts) => {
    if (method === "Runtime.evaluate") {
      if (opts?.sessionId === "sess-f1") {
        return {
          result: {
            value: {
              viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
              totalFound: 1,
              candidates: [
                {
                  index: 0,
                  id: "subframe-art",
                  selectorHint: "#subframe-art",
                  rect: { x: 120, y: 80, width: 900, height: 700 },
                  visibleRect: { x: 120, y: 80, width: 900, height: 700, area: 630000, inViewport: true },
                  drawBounds: { x: 124, y: 84, width: 892, height: 692, minX: 124, minY: 84, maxX: 1016, maxY: 776 },
                  intrinsic: { width: 1800, height: 1400, dprX: 2, dprY: 2 },
                  hitFree: 5,
                  actionable: true,
                  blocker: null,
                  score: 630000,
                },
              ],
            },
          },
        };
      }
      return {
        result: {
          value: {
            viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
            totalFound: 1,
            candidates: [
              {
                index: 0,
                id: "mini-swatch",
                selectorHint: "#mini-swatch",
                rect: { x: 20, y: 20, width: 80, height: 80 },
                visibleRect: { x: 20, y: 20, width: 80, height: 80, area: 6400, inViewport: true },
                drawBounds: { x: 22, y: 22, width: 76, height: 76, minX: 22, minY: 22, maxX: 98, maxY: 98 },
                intrinsic: { width: 80, height: 80, dprX: 1, dprY: 1 },
                hitFree: 5,
                actionable: true,
                blocker: null,
                score: 6400,
              },
            ],
          },
        },
      };
    }
    return {};
  };

  const report = await inspectCanvases(cdp, 7, { allFrames: true, sleep: async () => {} });
  assert.equal(report.framesScanned, 2);
  assert.equal(report.totalFound, 2);
  assert.equal(report.primary.id, "subframe-art");
  assert.equal(report.primary.frame, "f1");

  const cached = getCanvasHint(7, "f1");
  assert.ok(cached);
  assert.deepEqual(cached.drawBounds, report.primary.drawBounds);
});

test("probeCanvasPointerMode prefers pen when pen produces pixel diff and restores with Ctrl+Z", async () => {
  let canvasInk = "BLANK";
  const keys = [];
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      if (String(params.expression).includes("__ocCanvasInkProbe")) {
        return { result: { value: { canvasPointerDown: 1, canvasMouseDown: 1, pointerTypes: { pen: 1 } } } };
      }
      return { result: { value: { installed: true } } };
    }
    if (method === "Input.dispatchMouseEvent" && params.type === "mousePressed") {
      if (params.pointerType === "pen") canvasInk = "PEN_DOT";
    }
    if (method === "Input.dispatchKeyEvent") {
      keys.push({ ...params });
      if (params.type === "rawKeyDown" && params.key === "z" && params.modifiers === 2) {
        canvasInk = "BLANK";
      }
    }
    if (method === "Page.captureScreenshot") {
      return { data: canvasInk === "BLANK" ? "AAAA" : "BBBB" };
    }
    return {};
  });

  const probe = await probeCanvasPointerMode(
    cdp,
    1,
    { drawBounds: { x: 100, y: 100, width: 400, height: 400, minX: 100, minY: 100, maxX: 500, maxY: 500 } },
    { undoAfter: true, sleep: async () => {} },
  );

  assert.equal(probe.recommendedPointerMode, "pen");
  assert.equal(probe.confidence, "pixel_verified");
  assert.equal(probe.modes.pen.inkChanged, true);
  assert.equal(probe.modes.pen.undone, true);
  assert.equal(canvasInk, "BLANK", "Ctrl+Z undo restored canvas");
  assert.ok(keys.some((k) => k.key === "z" && k.modifiers === 2));
});

test("probeCanvasPointerMode falls back to mouse when web app ignores pen ink", async () => {
  let canvasInk = "BLANK";
  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      if (String(params.expression).includes("pointerTypes")) {
        return { result: { value: { canvasPointerDown: 1, canvasMouseDown: 1, pointerTypes: { mouse: 1 } } } };
      }
      return { result: { value: { installed: true } } };
    }
    if (method === "Input.dispatchMouseEvent" && params.type === "mousePressed") {
      // Old canvas ignores pointerType=pen, paints only on mouse
      if (params.pointerType === "mouse") canvasInk = "MOUSE_DOT";
    }
    if (method === "Input.dispatchKeyEvent" && params.type === "rawKeyDown" && params.key === "z") {
      canvasInk = "BLANK";
    }
    if (method === "Page.captureScreenshot") {
      return { data: canvasInk === "BLANK" ? "SAME_BEFORE" : "DIFF_AFTER" };
    }
    return {};
  });

  const probe = await probeCanvasPointerMode(
    cdp,
    2,
    { drawBounds: { x: 50, y: 50, width: 300, height: 300, minX: 50, minY: 50, maxX: 350, maxY: 350 } },
    { undoAfter: true, sleep: async () => {} },
  );

  assert.equal(probe.modes.pen.inkChanged, false);
  assert.equal(probe.modes.mouse.inkChanged, true);
  assert.equal(probe.recommendedPointerMode, "mouse");
  assert.equal(probe.confidence, "pixel_verified");
  assert.equal(canvasInk, "BLANK");
});

for (const failure of ["undo", "after_capture", "after_observation"]) {
  test(`review 8: canvas probe propagates ${failure} uncertainty without another stroke`, async () => {
    let screenshots = 0, inputs = 0;
    const error = new ToolError(E.CDP_TIMEOUT, "Lost response", { details: { effectState: "not_sent" } });
    const cdp = { async send(_tab, method, args) {
      if (method === "Page.captureScreenshot") {
        screenshots++;
        if (failure === "after_capture" && screenshots === 2) throw error;
        return { data: screenshots === 1 ? "BEFORE" : "INK" };
      }
      if (method === "Input.dispatchKeyEvent") throw error;
      if (method === "Input.dispatchMouseEvent") inputs++;
      if (method === "Runtime.evaluate" && failure === "after_observation" && screenshots > 1) throw error;
      return { result: { value: {} } };
    } };
    await assert.rejects(probeCanvasPointerMode(cdp, 7, { drawBounds: { minX: 0, minY: 0, maxX: 100, maxY: 100, x: 0, y: 0, width: 100, height: 100 } }, { sleep: async () => {} }), e => {
      assert.equal(e.code, E.CDP_TIMEOUT);
      assert.equal(e.details.effectState, "unknown");
      assert.equal(e.details.stage, "partial_action");
      return true;
    });
    assert.equal(inputs, 4, "the mouse fallback never runs after a partial pen probe");
  });
}

test("buildStrokePlan maps normalized [0..1] coords and clamps tremor/overshoot within canvasRect", () => {
  const canvasRect = { x: 200, y: 100, width: 400, height: 200 };
  const plan = buildStrokePlan(
    {
      points: [
        [0.0, 0.0],
        [0.5, 0.5],
        [1.0, 1.0],
        [1.15, 1.15], // intentionally slightly outside [0..1]
      ],
      normalized: true,
      canvasRect,
      clampToBounds: true,
      style: "sketch",
      overshootTailPx: 10,
      seed: 12,
    },
  );

  assert.equal(plan.points[0].x, 200);
  assert.equal(plan.points[0].y, 100);
  for (const pt of plan.points) {
    assert.ok(pt.x >= 200 && pt.x <= 600, `x=${pt.x} must stay clamped in [200..600]`);
    assert.ok(pt.y >= 100 && pt.y <= 300, `y=${pt.y} must stay clamped in [100..300]`);
  }
});

test("buildBatchStrokePlan clamps intra-canvas hoverTransit and rejects normalized without canvasRect", () => {
  const canvasRect = { x: 100, y: 100, width: 200, height: 200 };
  const batch = buildBatchStrokePlan(
    {
      normalized: true,
      canvasRect,
      clampToBounds: true,
      strokes: [
        { points: [[0.02, 0.02], [0.98, 0.02]] },
        { points: [[0.98, 0.98], [0.02, 0.98]] },
      ],
      pace: "balanced",
      seed: 33,
    },
    { from: { x: 50, y: 50 } },
  );

  for (const q of batch.strokes[1].transit) {
    assert.ok(q.x >= 100 && q.x <= 300, `intra-canvas transit x=${q.x} clamped`);
    assert.ok(q.y >= 100 && q.y <= 300, `intra-canvas transit y=${q.y} clamped`);
  }

  assert.throws(
    () => buildBatchStrokePlan({ normalized: true, points: [[0.1, 0.1], [0.9, 0.9]] }),
    /normalized:true can 'canvasRect'/,
  );

  setCanvasHint(99, null, { drawBounds: { x: 10, y: 10, width: 100, height: 100, minX: 10, minY: 10, maxX: 110, maxY: 110 }, recommendedPointerMode: "mouse" });
  assert.equal(getCanvasHint(99).recommendedPointerMode, "mouse");
});
