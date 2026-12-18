// Wave B integration test: registers the real TOOLS registry and runs
// `canvas_inspect` -> cached normalized/clamped `stroke_path(pointerMode="auto")`
// on a mouse-only random website canvas.

import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";
import { setLastCursor } from "../../lib/human.js";

test("canvas_inspect discovers mouse-only canvas, caches pointerMode, and stroke_path maps+clamps [0..1] coords", async () => {
  createChromeMock({
    tabs: [{ id: 1, title: "Random Paint App", url: "https://paint.random.test/", active: true, windowId: 10 }],
  });

  let inkState = "CLEAN";
  const dispatched = [];
  const canvasBox = { x: 240, y: 90, width: 600, height: 400, minX: 240, minY: 90, maxX: 840, maxY: 490 };

  const cdp = new FakeCdp((tabId, method, params) => {
    if (method === "Runtime.evaluate") {
      const expr = String(params.expression ?? "");
      if (expr.includes("window.__ocAgentStopped")) return { result: { value: false } };
      if (expr.includes("__ocCanvasInkProbe") && expr.includes("pointerTypes:")) {
        return { result: { value: { canvasPointerDown: 1, canvasMouseDown: 1, pointerTypes: { mouse: 1 } } } };
      }
      if (expr.includes("__ocCanvasInkProbe")) {
        return { result: { value: { installed: true } } };
      }
      if (expr.includes("candidates.sort")) {
        return {
          result: {
            value: {
              viewport: { width: 1280, height: 800, devicePixelRatio: 1 },
              totalFound: 1,
              candidates: [
                {
                  index: 0,
                  id: "paint-board",
                  selectorHint: "#paint-board",
                  rect: { x: 236, y: 86, width: 608, height: 408 },
                  visibleRect: { x: 236, y: 86, width: 608, height: 408, area: 248064, inViewport: true },
                  drawBounds: canvasBox,
                  intrinsic: { width: 608, height: 408, dprX: 1, dprY: 1 },
                  hitFree: 5,
                  actionable: true,
                  blocker: null,
                  score: 248064,
                },
              ],
            },
          },
        };
      }
      return { result: { value: null } };
    }
    if (method === "Page.captureScreenshot") {
      return { data: inkState === "CLEAN" ? "BLANK_PNG" : "INKED_PNG" };
    }
    if (method === "Input.dispatchKeyEvent" && params.type === "rawKeyDown" && params.key === "z" && params.modifiers === 2) {
      inkState = "CLEAN";
      return {};
    }
    if (method === "Input.dispatchMouseEvent") {
      dispatched.push({ ...params });
      if (params.type === "mousePressed" && params.pointerType === "mouse") {
        inkState = "PAINTED";
      }
      return {};
    }
    return {};
  });

  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });
  setLastCursor(1, { x: 240, y: 90 });

  // 1. Inspect + probeInk empirically detects mouse-only web canvas & Ctrl+Z cleans probe dot.
  const inspectRes = await TOOLS.get("canvas_inspect")({ tabId: 1, probeInk: true, undoProbe: true });
  assert.equal(inspectRes.data.primary.id, "paint-board");
  assert.equal(inspectRes.data.recommendedPointerMode, "mouse");
  assert.equal(inspectRes.data.inkProbe.modes.pen.inkChanged, false);
  assert.equal(inspectRes.data.inkProbe.modes.mouse.inkChanged, true);
  assert.equal(inkState, "CLEAN", "probe dot was cleaned up with Ctrl+Z");

  // 2. Call stroke_path with normalized coords + pointerMode="auto" (reuses cached "mouse" + drawBounds!)
  dispatched.length = 0;
  const strokeRes = await TOOLS.get("stroke_path")({
    tabId: 1,
    pace: "ai_turbo",
    style: "sketch",
    pointerMode: "auto",
    normalized: true,
    clampToBounds: true,
    seed: 55,
    points: [
      [0.0, 0.0],
      [0.5, 0.5],
      [1.05, 1.05], // clamped cleanly inside drawBounds
    ],
  });

  assert.equal(strokeRes.data.pointerMode, "mouse");
  assert.equal(strokeRes.data.normalized, true);
  assert.deepEqual(strokeRes.data.canvasRect, canvasBox);
  assert.ok(dispatched.every((e) => e.pointerType === "mouse"), "resolved auto -> mouse cleanly");
  for (const e of dispatched) {
    assert.ok(e.x >= canvasBox.minX && e.x <= canvasBox.maxX, `x=${e.x} stayed inside canvas`);
    assert.ok(e.y >= canvasBox.minY && e.y <= canvasBox.maxY, `y=${e.y} stayed inside canvas`);
  }
});

test("stroke_path normalized without any discoverable canvas fails with typed E_NOT_INTERACTIVE", async () => {
  createChromeMock({
    tabs: [{ id: 2, title: "Plain Text Page", url: "https://example.com/", active: true, windowId: 11 }],
  });
  const cdp = new FakeCdp((tabId, method) => {
    if (method === "Runtime.evaluate") {
      return { result: { value: { viewport: { width: 1280, height: 800, devicePixelRatio: 1 }, totalFound: 0, candidates: [] } } };
    }
    return {};
  });
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({}) });

  await assert.rejects(
    () => TOOLS.get("stroke_path")({ tabId: 2, normalized: true, points: [[0.1, 0.1], [0.9, 0.9]] }),
    (err) => err.code === "E_NOT_INTERACTIVE",
  );
});
