import test from "node:test";
import assert from "node:assert/strict";
import {
  bleedLabelsUnderInk,
  computeDistanceToBackground,
  fitCubicBeziers,
  inpaintMaskFromNeighbors,
  recenterTentRidge,
  sampleCubicBezierChain,
  traceAndStitchSkeleton,
} from "../src/draw/vector-fit.mjs";
import { splitRgbaIntoLayers } from "../src/draw/fast-canvas-bridge.mjs";

test("fitCubicBeziers fits curved arcs accurately while splitting sharp corners", () => {
  const arc = [];
  for (let i = 0; i <= 24; i++) {
    const t = (Math.PI / 2) * (i / 24);
    arc.push([10 + 40 * Math.cos(t), 10 + 40 * Math.sin(t)]);
  }
  const fittedArc = fitCubicBeziers(arc, { maxErrorPx: 0.6, cornerAngleDeg: 118 });
  assert.ok(fittedArc && fittedArc.bezier.length >= 1 && fittedArc.bezier.length <= 6);
  const sampled = sampleCubicBezierChain(fittedArc.from, fittedArc.bezier, { samplesPerSeg: 12 });
  for (const pt of sampled) {
    const r = Math.hypot(pt[0] - 10, pt[1] - 10);
    assert.ok(Math.abs(r - 40) < 1.2, `radius deviation too large: ${r}`);
  }

  // Crisp 90-degree corner must stay pinned cleanly on segment boundary
  const lShape = [[0, 0], [10, 0], [20, 0], [20, 10], [20, 20]];
  const fittedCorner = fitCubicBeziers(lShape, { maxErrorPx: 0.8, cornerAngleDeg: 122 });
  assert.ok(fittedCorner.bezier.length >= 2);
  const hasCornerVertex = fittedCorner.bezier.some((s) => Math.hypot(s.x - 20, s.y - 0) < 0.01);
  assert.equal(hasCornerVertex, true, "90deg vertex must split curve segments");
});

test("recenterTentRidge nudges ridge toward true centerline and preserves endpoints", () => {
  const w = 15;
  const h = 15;
  const ink = new Uint8Array(w * h);
  for (let y = 2; y < 13; y++) {
    for (let x = 5; x <= 9; x++) ink[y * w + x] = 1; // symmetric 5px stripe centered on x=7
  }
  const dist = computeDistanceToBackground(ink, w, h);
  // Biased input polyline shifted slightly off-center (x=6.4)
  const biased = [[7, 2], [6.4, 5], [6.4, 7], [6.4, 9], [7, 12]];
  const rec = recenterTentRidge(biased, dist, w, h);
  assert.deepEqual(rec[0], [7, 2]);
  assert.deepEqual(rec[4], [7, 12]);
  assert.ok(rec[2][0] > 6.55, `expected tent ridge nudge toward center x=7, got ${rec[2][0]}`);
});

test("traceAndStitchSkeleton connects collinear segments cleanly without prevDy bug", () => {
  const w = 32;
  const h = 16;
  const skel = new Uint8Array(w * h);
  // Two slightly diagonal collinear segments separated by a 2px gap
  for (let x = 2; x <= 11; x++) skel[Math.round(3 + x * 0.25) * w + x] = 1;
  for (let x = 14; x <= 26; x++) skel[Math.round(3 + x * 0.25) * w + x] = 1;
  const chains = traceAndStitchSkeleton(skel, w, h, {
    minPx: 3,
    stitchMaxDist: 4.5,
    stitchMinCos: 0.72,
  });
  assert.equal(chains.length, 1, `collinear chains must stitch into 1 continuous stroke (got ${chains.length})`);
  assert.ok(chains[0].length >= 20);
});

test("bleedLabelsUnderInk & inpaintMaskFromNeighbors eliminate white moats without spilling outside fgMask", () => {
  const w = 9;
  const h = 9;
  const labels = new Int16Array(w * h).fill(-1);
  const inkMask = new Uint8Array(w * h);
  const fgMask = new Uint8Array(w * h);
  for (let y = 1; y <= 7; y++) {
    for (let x = 1; x <= 7; x++) {
      fgMask[y * w + x] = 1;
      if (x === 4) inkMask[y * w + x] = 1;
      else labels[y * w + x] = x < 4 ? 1 : 2;
    }
  }
  const trapped = bleedLabelsUnderInk(labels, inkMask, fgMask, w, h, 2);
  // Column x=4 (under ink inside fgMask) must receive adjacent label (1 or 2), never stay -1
  assert.ok(trapped[4 * w + 4] === 1 || trapped[4 * w + 4] === 2);
  // Outer background column x=0 must remain -1
  assert.equal(trapped[4 * w + 0], -1);

  // Also test splitRgbaIntoLayers inpaints baseColorRgba seamlessly under dark ink
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4;
      const isInk = x === 4 && y >= 1 && y <= 7;
      rgba[j] = isInk ? 18 : 200;
      rgba[j + 1] = isInk ? 16 : 230;
      rgba[j + 2] = isInk ? 15 : 220;
      rgba[j + 3] = 255;
    }
  }
  const { baseColorRgba, lineartRgba } = splitRgbaIntoLayers(rgba, w, h);
  const centerJ = (4 * w + 4) * 4;
  assert.ok(baseColorRgba[centerJ] >= 180, `base layer under ink must be inpainted with fill color, got ${baseColorRgba[centerJ]}`);
  assert.equal(lineartRgba[centerJ + 3], 255);

  const mask = new Uint8Array(w * h);
  mask[4 * w + 4] = 1;
  const inpainted = inpaintMaskFromNeighbors(rgba, mask, w, h, 2);
  assert.ok(inpainted[centerJ] >= 100);
});
