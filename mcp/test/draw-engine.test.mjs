// Wave C + D MCP tests: image pixel decode (PNG/JPEG), 3 artistic decomposition
// modes (cel_lineart, pencil_hatch, painterly_glaze, auto), Procedural Scene
// Compiler (fill_region / hatch_region / ellipse / bezier), DrawPlan Store
// chunking & TTL/LRU eviction, and DrawController chunk execution onto canvas.

import test from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import { decodeImagePixels, downsampleRgba } from "../src/draw/image-decode.mjs";
import { imageToDrawPlan } from "../src/draw/image-to-plan.mjs";
import { buildFillSweepFromPolygon, compileSceneToDrawPlan } from "../src/draw/scene-compiler.mjs";
import { createDrawPlanStore } from "../src/draw/plan-store.mjs";
import { createDrawController } from "../src/draw/draw-controller.mjs";
import { withDrawTarget } from "./draw-target-fixture.mjs";

function makeAnimeCelPng(w = 120, h = 120) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = 255;
      let g = 255;
      let b = 255;
      const distHead = Math.hypot(x - 60, y - 55);
      if (distHead >= 26 && distHead <= 30) {
        r = 25; g = 20; b = 18; // dark ink outline
      } else if (distHead < 26) {
        r = 248; g = 225; b = 205; // peach skin
      } else if (y > 85 && x > 30 && x < 90) {
        r = 140; g = 220; b = 215; // mint shirt
      }
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function makePencilPortraitPng(w = 120, h = 120) {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let v = 242;
      if ((x > 25 && x < 95 && y > 18 && y < 48 && ((x + y) % 4 === 0))) v = 70; // sketchy hair strands
      if (Math.hypot(x - 44, y - 62) <= 10 && Math.hypot(x - 44, y - 62) >= 8) v = 45; // glasses circle
      if (Math.hypot(x - 76, y - 62) <= 10 && Math.hypot(x - 76, y - 62) >= 8) v = 45;
      png.data[i] = v;
      png.data[i + 1] = v;
      png.data[i + 2] = v;
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function makeGradientPainterlyJpeg(w = 100, h = 100) {
  const frame = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = x - 50;
      const dy = y - 50;
      const d = Math.hypot(dx, dy);
      if (d < 36) {
        frame[i] = Math.round(110 + (x / w) * 130);
        frame[i + 1] = Math.round(60 + (y / h) * 120);
        frame[i + 2] = Math.round(210 - (x / w) * 90);
      } else {
        frame[i] = 255;
        frame[i + 1] = 255;
        frame[i + 2] = 255;
      }
      frame[i + 3] = 255;
    }
  }
  return jpeg.encode({ data: frame, width: w, height: h }, 90).data;
}

test("decodeImagePixels decodes PNG & JPEG base64 and enforces extension & empty guards", async () => {
  const pngRes = await decodeImagePixels({ imageBase64: `data:image/png;base64,${makeAnimeCelPng().toString("base64")}` }, { maxDim: 80 });
  assert.equal(pngRes.width, 80);
  assert.equal(pngRes.height, 80);
  assert.equal(pngRes.rgba.length, 80 * 80 * 4);
  assert.equal(pngRes.decoder, "pngjs");

  const jpgRes = await decodeImagePixels({ imageBase64: makeGradientPainterlyJpeg().toString("base64") }, { maxDim: 120 });
  assert.equal(jpgRes.width, 100);
  assert.equal(jpgRes.decoder, "jpeg-js");

  const ds = downsampleRgba(new Uint8Array(64 * 64 * 4).fill(128), 64, 64, 32);
  assert.equal(ds.width, 32);
  assert.equal(ds.rgba[0], 128);

  await assert.rejects(() => decodeImagePixels({ imagePath: "D:/not-an-image.txt" }), /Chi ho tro file/);
  await assert.rejects(() => decodeImagePixels({ imageBase64: "" }), /Can 'imagePath'/);
});

test("imageToDrawPlan handles cel_lineart, pencil_hatch, painterly_glaze, and auto classification", async () => {
  const cel = imageToDrawPlan(await decodeImagePixels(makeAnimeCelPng()), { mode: "auto", maxColors: 5 });
  assert.equal(cel.mode, "cel_lineart");
  assert.ok(cel.groups.some((g) => g.phase === "lineart"));
  const baseFill = cel.groups.find((g) => g.phase === "base_fill");
  assert.ok(baseFill && baseFill.strokes.length > 0 && Array.isArray(baseFill.fillPoint));

  const pencil = imageToDrawPlan(await decodeImagePixels(makePencilPortraitPng()), { mode: "auto" });
  assert.equal(pencil.mode, "pencil_hatch");
  assert.ok(pencil.groups.some((g) => g.toolHint === "pencil"));

  const painterly = imageToDrawPlan(await decodeImagePixels(makeGradientPainterlyJpeg()), { mode: "painterly_glaze", maxColors: 6 });
  assert.equal(painterly.mode, "painterly_glaze");
  assert.ok(painterly.groups.some((g) => g.phase === "base_fill"));
  assert.ok(painterly.groups.some((g) => g.toolHint === "blend"));
});

test("compileSceneToDrawPlan & buildFillSweepFromPolygon generate clean normalized multi-layer plans", () => {
  const sweeps = buildFillSweepFromPolygon([[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]], { spacing: 0.08 });
  assert.ok(sweeps.length >= 1);
  assert.equal(sweeps[0].style, "fill_sweep");

  const scene = compileSceneToDrawPlan({
    aspectRatio: 1.5,
    layers: [
      {
        name: "head color",
        phase: "base_fill",
        color: "#f9efe4",
        brushSizePx: 14,
        items: [{ kind: "fill_region", polygon: [[0.3, 0.2], [0.7, 0.2], [0.7, 0.7], [0.3, 0.7]] }],
      },
      {
        name: "face sketch & hatching",
        phase: "lineart",
        color: "#1e1612",
        brushSizePx: 3,
        items: [
          { kind: "circle", cx: 0.5, cy: 0.45, rx: 0.18, ry: 0.2 },
          { kind: "hatch_region", polygon: [[0.42, 0.52], [0.58, 0.52], [0.5, 0.65]] },
          { kind: "bezier", from: [0.35, 0.3], bezier: [{ cp1x: 0.4, cp1y: 0.18, cp2x: 0.6, cp2y: 0.18, x: 0.65, y: 0.3 }] },
        ],
      },
    ],
  });
  assert.equal(scene.groups.length, 2);
  assert.deepEqual(scene.palette, ["#f9efe4", "#1e1612"]);
});

test("createDrawController stores chunks and dispatches real canvas_inspect -> stroke_path steps", async () => {
  const calls = [];
  const fakeBridge = {
    async callTool(name, args) {
      calls.push({ name, args });
      if (name === "canvas_inspect") {
        return {
          data: {
            primary: { drawBounds: { x: 100, y: 50, width: 800, height: 500, minX: 100, minY: 50, maxX: 900, maxY: 550 } },
            recommendedPointerMode: "pen",
          },
        };
      }
      if (name === "stroke_path") {
        return {
          data: {
            stopped: false,
            strokesCompleted: args.strokes.length,
            pointsDispatched: args.strokes.length * 6,
            measuredMs: 12,
          },
        };
      }
      return {};
    },
  };

  let clock = 1000;
  const store = createDrawPlanStore({ maxPlans: 4, ttlMs: 60000, now: () => clock });
  const ctrl = createDrawController({ bridge: withDrawTarget(fakeBridge), store });

  const planOut = await ctrl.handlePageAction("draw_plan_scene", {
    chunkSize: 2,
    layers: [
      {
        name: "color",
        phase: "base_fill",
        color: "#c3ece8",
        items: [
          { kind: "stroke", points: [[0.2, 0.2], [0.5, 0.2]] },
          { kind: "stroke", points: [[0.2, 0.3], [0.5, 0.3]] },
          { kind: "stroke", points: [[0.2, 0.4], [0.5, 0.4]] },
        ],
      },
    ],
  });
  const parsed = JSON.parse(planOut.content[0].text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.totalStrokes, 3);
  assert.equal(parsed.totalChunks, 2);

  const s1 = JSON.parse((await ctrl.executeStep({ drawPlanId: parsed.drawPlanId, pace: "ai_turbo", tabId: 3 })).content[0].text);
  assert.equal(s1.chunkIndex, 0);
  assert.equal(s1.groupCompleted, false);
  assert.equal(s1.allDone, false);

  const s2 = JSON.parse((await ctrl.executeStep({ drawPlanId: parsed.drawPlanId, pace: "ai_turbo", tabId: 3 })).content[0].text);
  assert.equal(s2.chunkIndex, 1);
  assert.equal(s2.groupCompleted, true);
  assert.equal(s2.allDone, true);

  const strokeCalls = calls.filter((c) => c.name === "stroke_path");
  assert.equal(strokeCalls.length, 2);
  assert.equal(strokeCalls[0].args.normalized, true);
  assert.equal(strokeCalls[0].args.clampToBounds, true);
  assert.equal(strokeCalls[0].args.pointerMode, "pen");
  assert.equal(strokeCalls[0].args.pace, "ai_turbo");

  // Drop & TTL expiry check
  clock += 120000;
  const expired = await ctrl.handlePageAction("draw_plan_read", { drawPlanId: parsed.drawPlanId });
  assert.equal(expired.isError, true);
});
