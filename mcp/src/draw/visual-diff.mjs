// Closed-loop Visual Similarity Evaluator & Refinement Generator (Wave 3/v2).
//
// Runs purely in Node.js inside mcp/:
//   1. `computeContainRect`: preserves original artwork aspect ratio inside arbitrary canvasRects.
//   2. `simulatePlanRgba`: fast anti-aliased capsule rasterizer for offline fidelity testing.
//   3. `compareCanvasToReference`: measures perceptual CIELAB similarity, luminance SSIM,
//      and Sobel edge F1 score between real canvas screenshots (or simulated buffers) & reference.
//   4. `buildRefinementGroups`: emits delta strokes targeting residual color & missing-edge regions.

import { PNG } from "pngjs";
import { buildClosedLoopResidualGlaze, deltaE76, drawCapsuleRgba, rgbToLab } from "./image-to-plan.mjs";
import { sampleCubicBezierChain } from "./vector-fit.mjs";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function hexToRgb(hex, fallback = [24, 24, 24]) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const h = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/**
 * Compute aspect-ratio-preserving sub-rectangle inside `canvasRect`.
 */
export function computeContainRect(canvasRect, aspectRatio = 1, fit = "contain", paddingRatio = 0.03) {
  if (!canvasRect) return null;
  const x = Number(canvasRect.x ?? canvasRect.left ?? canvasRect.minX ?? 0);
  const y = Number(canvasRect.y ?? canvasRect.top ?? canvasRect.minY ?? 0);
  const w = Number(canvasRect.width ?? canvasRect.w ?? (Number(canvasRect.maxX) - x));
  const h = Number(canvasRect.height ?? canvasRect.h ?? (Number(canvasRect.maxY) - y));
  if (!(w > 0 && h > 0)) return null;

  const mode = String(fit || "contain").toLowerCase();
  if (mode === "stretch" || !Number.isFinite(Number(aspectRatio)) || Number(aspectRatio) <= 0) {
    return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
  }

  const padX = w * clamp(Number(paddingRatio) || 0, 0, 0.15);
  const padY = h * clamp(Number(paddingRatio) || 0, 0, 0.15);
  const availW = Math.max(16, w - padX * 2);
  const availH = Math.max(16, h - padY * 2);
  const ar = Number(aspectRatio);

  let outW = availW;
  let outH = availW / ar;
  if ((mode === "contain" && outH > availH) || (mode === "cover" && outH < availH)) {
    outH = availH;
    outW = availH * ar;
  }
  const ox = x + (w - outW) / 2;
  const oy = y + (h - outH) / 2;
  return {
    x: Math.round(ox),
    y: Math.round(oy),
    width: Math.max(16, Math.round(outW)),
    height: Math.max(16, Math.round(outH)),
  };
}

/**
 * Software brush rasterizer simulating real canvas ink coverage from a DrawPlan.
 */
export function simulatePlanRgba(plan, width, height, { bgRgb = [255, 255, 255] } = {}) {
  const w = Math.max(16, Math.round(width));
  const h = Math.max(16, Math.round(height));
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    rgba[j] = bgRgb[0];
    rgba[j + 1] = bgRgb[1];
    rgba[j + 2] = bgRgb[2];
    rgba[j + 3] = 255;
  }

  const refScale = Math.min(w, h) / Math.max(1, Math.min(plan?.analyzedSize?.width ?? w, plan?.analyzedSize?.height ?? h));
  for (const g of plan?.groups ?? []) {
    const rgb = hexToRgb(g.color, [24, 24, 24]);
    const opacity = clamp(Number(g.opacity ?? 1), 0.05, 1);
    if (String(g.toolHint || "").toLowerCase() === "bucket") {
      const pt = g.fillPoint ?? g.strokes?.[0]?.points?.[0];
      if (pt) {
        const sx = clamp(Math.round(pt[0] * w), 0, w - 1);
        const sy = clamp(Math.round(pt[1] * h), 0, h - 1);
        const si = (sy * w + sx) * 4;
        const sr = rgba[si];
        const sg = rgba[si + 1];
        const sb = rgba[si + 2];
        const seen = new Uint8Array(w * h);
        const q = [sy * w + sx];
        seen[sy * w + sx] = 1;
        for (let head = 0; head < q.length; head++) {
          const cur = q[head];
          const j = cur * 4;
          rgba[j] = Math.round(rgba[j] * (1 - opacity) + rgb[0] * opacity);
          rgba[j + 1] = Math.round(rgba[j + 1] * (1 - opacity) + rgb[1] * opacity);
          rgba[j + 2] = Math.round(rgba[j + 2] * (1 - opacity) + rgb[2] * opacity);
          rgba[j + 3] = 255;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          const nbs = [];
          if (cx > 0) nbs.push(cur - 1);
          if (cx + 1 < w) nbs.push(cur + 1);
          if (cy > 0) nbs.push(cur - w);
          if (cy + 1 < h) nbs.push(cur + w);
          for (const ni of nbs) {
            if (seen[ni]) continue;
            const nj = ni * 4;
            const dist = Math.hypot(rgba[nj] - sr, rgba[nj + 1] - sg, rgba[nj + 2] - sb);
            if (dist <= 32) {
              seen[ni] = 1;
              q.push(ni);
            }
          }
        }
      }
      continue;
    }
    const rawBrush = Number(g.brushSizePx) || 3;
    const effBrush = g.brushSpace === "canvas" ? rawBrush : rawBrush * refScale;
    const radius = Math.max(0.55, effBrush * 0.48);
    for (const s of g.strokes ?? []) {
      let pts = Array.isArray(s.points) ? s.points : [];
      if (!pts.length && s?.from && Array.isArray(s?.bezier)) {
        pts = sampleCubicBezierChain(s.from, s.bezier, { samplesPerSeg: 10 });
      }
      if (pts.length === 1) {
        drawCapsuleRgba(rgba, w, h, pts[0][0] * w, pts[0][1] * h, pts[0][0] * w, pts[0][1] * h, radius, rgb, opacity);
        continue;
      }
      for (let i = 0; i + 1 < pts.length; i++) {
        drawCapsuleRgba(
          rgba,
          w,
          h,
          pts[i][0] * w,
          pts[i][1] * h,
          pts[i + 1][0] * w,
          pts[i + 1][1] * h,
          radius,
          rgb,
          opacity,
        );
      }
    }
  }
  return { width: w, height: h, rgba };
}

export function decodePngOrRgba(input) {
  if (!input) throw new Error("Thieu buffer/base64 anh canvas de so sanh.");
  if (input.rgba && input.width && input.height) return input;
  const raw = typeof input === "string"
    ? Buffer.from(input.replace(/^data:image\/[^;]+;base64,/i, ""), "base64")
    : Buffer.isBuffer(input)
      ? input
      : null;
  if (!raw?.length) throw new Error("PNG input khong hop le.");
  const png = PNG.sync.read(raw);
  return { width: png.width, height: png.height, rgba: new Uint8Array(png.data) };
}

function sampleBilinearRgba(src, sx, sy) {
  const x0 = clamp(Math.floor(sx), 0, src.width - 1);
  const y0 = clamp(Math.floor(sy), 0, src.height - 1);
  const x1 = clamp(x0 + 1, 0, src.width - 1);
  const y1 = clamp(y0 + 1, 0, src.height - 1);
  const fx = sx - x0;
  const fy = sy - y0;
  const out = [0, 0, 0];
  const i00 = (y0 * src.width + x0) * 4;
  const i10 = (y0 * src.width + x1) * 4;
  const i01 = (y1 * src.width + x0) * 4;
  const i11 = (y1 * src.width + x1) * 4;
  for (let c = 0; c < 3; c++) {
    const top = src.rgba[i00 + c] * (1 - fx) + src.rgba[i10 + c] * fx;
    const bot = src.rgba[i01 + c] * (1 - fx) + src.rgba[i11 + c] * fx;
    out[c] = top * (1 - fy) + bot * fy;
  }
  return out;
}

function edgeMapFromGray(gray, w, h, thresh = 38) {
  const edges = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -gray[(y - 1) * w + (x - 1)] + gray[(y - 1) * w + (x + 1)]
        - 2 * gray[y * w + (x - 1)] + 2 * gray[y * w + (x + 1)]
        - gray[(y + 1) * w + (x - 1)] + gray[(y + 1) * w + (x + 1)];
      const gy =
        -gray[(y - 1) * w + (x - 1)] - 2 * gray[(y - 1) * w + x] - gray[(y - 1) * w + (x + 1)]
        + gray[(y + 1) * w + (x - 1)] + 2 * gray[(y + 1) * w + x] + gray[(y + 1) * w + (x + 1)];
      if (Math.hypot(gx, gy) >= thresh) edges[i] = 1;
    }
  }
  return edges;
}

/**
 * Align rendered canvas buffer onto `ref` dimensions and compute honest similarity metrics.
 */
export function compareCanvasToReference(ref, actualInput, { bg = { r: 255, g: 255, b: 255 } } = {}) {
  const src = decodePngOrRgba(actualInput);
  const w = ref.width;
  const h = ref.height;
  const n = w * h;
  const alignedRgba = new Uint8Array(n * 4);
  const refGray = new Float32Array(n);
  const actGray = new Float32Array(n);

  let sumDe = 0;
  let sumRgbMae = 0;
  let fgTotal = 0;
  let fgDeltaSum = 0;
  let fgInked = 0;

  for (let y = 0; y < h; y++) {
    const sy = ((y + 0.5) / h) * src.height - 0.5;
    for (let x = 0; x < w; x++) {
      const sx = ((x + 0.5) / w) * src.width - 0.5;
      const [ar, ag, ab] = sampleBilinearRgba(src, sx, sy);
      const i = y * w + x;
      const j = i * 4;
      alignedRgba[j] = Math.round(ar);
      alignedRgba[j + 1] = Math.round(ag);
      alignedRgba[j + 2] = Math.round(ab);
      alignedRgba[j + 3] = 255;

      const rr = ref.rgba[j];
      const rg = ref.rgba[j + 1];
      const rb = ref.rgba[j + 2];
      refGray[i] = 0.299 * rr + 0.587 * rg + 0.114 * rb;
      actGray[i] = 0.299 * ar + 0.587 * ag + 0.114 * ab;

      const de = deltaE76(rgbToLab(rr, rg, rb), rgbToLab(ar, ag, ab));
      sumDe += de;
      sumRgbMae += (Math.abs(rr - ar) + Math.abs(rg - ag) + Math.abs(rb - ab)) / 3;

      const isFg = Math.hypot(rr - bg.r, rg - bg.g, rb - bg.b) > 22;
      if (isFg) {
        fgTotal++;
        fgDeltaSum += de;
        if (Math.hypot(ar - bg.r, ag - bg.g, ab - bg.b) > 16) fgInked++;
      }
    }
  }

  // Block-level luminance SSIM (12x12 tiles)
  const tile = 12;
  let ssimSum = 0;
  let ssimCount = 0;
  const C1 = 6.5025;
  const C2 = 58.5225;
  for (let ty = 0; ty + tile <= h; ty += tile) {
    for (let tx = 0; tx + tile <= w; tx += tile) {
      let mx = 0;
      let my = 0;
      const cnt = tile * tile;
      for (let dy = 0; dy < tile; dy++) {
        for (let dx = 0; dx < tile; dx++) {
          const i = (ty + dy) * w + (tx + dx);
          mx += refGray[i];
          my += actGray[i];
        }
      }
      mx /= cnt;
      my /= cnt;
      let vx = 0;
      let vy = 0;
      let cov = 0;
      for (let dy = 0; dy < tile; dy++) {
        for (let dx = 0; dx < tile; dx++) {
          const i = (ty + dy) * w + (tx + dx);
          const dxv = refGray[i] - mx;
          const dyv = actGray[i] - my;
          vx += dxv * dxv;
          vy += dyv * dyv;
          cov += dxv * dyv;
        }
      }
      vx /= cnt;
      vy /= cnt;
      cov /= cnt;
      const ssim = ((2 * mx * my + C1) * (2 * cov + C2)) / ((mx * mx + my * my + C1) * (vx + vy + C2));
      ssimSum += clamp(ssim, 0, 1);
      ssimCount++;
    }
  }

  // Structural edge F1 within 2px tolerance
  const refEdges = edgeMapFromGray(refGray, w, h, 38);
  const actEdges = edgeMapFromGray(actGray, w, h, 32);
  let tpRef = 0;
  let refCount = 0;
  let tpAct = 0;
  let actCount = 0;
  const hasNear = (mask, cx, cy, rad = 2) => {
    for (let dy = -rad; dy <= rad; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -rad; dx <= rad; dx++) {
        const nx = cx + dx;
        if (nx >= 0 && nx < w && mask[ny * w + nx]) return true;
      }
    }
    return false;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (refEdges[i]) {
        refCount++;
        if (hasNear(actEdges, x, y, 2)) tpRef++;
      }
      if (actEdges[i]) {
        actCount++;
        if (hasNear(refEdges, x, y, 2)) tpAct++;
      }
    }
  }
  const recall = refCount > 0 ? tpRef / refCount : 1;
  const precision = actCount > 0 ? tpAct / actCount : 1;
  const edgeF1 = recall + precision > 0 ? (2 * recall * precision) / (recall + precision) : 0;

  const labMatchPct = Math.round(clamp(100 * (1 - (sumDe / Math.max(1, n)) / 80), 0, 100) * 10) / 10;
  const fgLabMatchPct = fgTotal > 0
    ? Math.round(clamp(100 * (1 - (fgDeltaSum / fgTotal) / 80), 0, 100) * 10) / 10
    : labMatchPct;
  const rgbMatchPct = Math.round(clamp(100 * (1 - (sumRgbMae / Math.max(1, n)) / 255), 0, 100) * 10) / 10;
  const ssimPct = Math.round((ssimCount > 0 ? (ssimSum / ssimCount) * 100 : 100) * 10) / 10;
  const edgeF1Pct = Math.round(edgeF1 * 1000) / 10;
  const fgCoveragePct = fgTotal > 0 ? Math.round((fgInked / fgTotal) * 1000) / 10 : 100;
  const compositeScorePct = Math.round((0.40 * fgLabMatchPct + 0.35 * ssimPct + 0.25 * edgeF1Pct) * 10) / 10;

  return {
    aligned: { width: w, height: h, rgba: alignedRgba },
    refGray,
    actGray,
    refEdges,
    actEdges,
    metrics: {
      labMatchPct,
      fgLabMatchPct,
      rgbMatchPct,
      ssimPct,
      edgeF1Pct,
      fgCoveragePct,
      compositeScorePct,
    },
  };
}

/**
 * Generate residual patch & edge repair groups from comparing actual canvas pixels vs reference.
 */
export function buildRefinementGroups(ref, actualInput, {
  existingGroupCount = 0,
  round = 1,
  mode = "auto",
  maxColors = 18,
  maxPatchStrokes = 260,
  maxEdgeStrokes = 180,
  deltaThreshold = 10,
} = {}) {
  const cmp = compareCanvasToReference(ref, actualInput);
  const w = ref.width;
  const h = ref.height;
  const act = new Uint8Array(cmp.aligned.rgba);

  const isPencil = String(mode).toLowerCase() === "pencil_hatch";
  const isPainterly = String(mode).toLowerCase() === "painterly_glaze";

  const labArr = new Float32Array(w * h * 3);
  const fgMask = new Uint8Array(w * h);
  const lineGuardMask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    const r = ref.rgba[j];
    const g = ref.rgba[j + 1];
    const b = ref.rgba[j + 2];
    const lab = rgbToLab(r, g, b);
    labArr[i * 3] = lab[0];
    labArr[i * 3 + 1] = lab[1];
    labArr[i * 3 + 2] = lab[2];
    if (r <= 243 || g <= 243 || b <= 243) fgMask[i] = 1;
  }
  // Protect ONLY core already-drawn dark ink pixels (never a 5x5 halo moat!)
  if (!isPainterly) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (cmp.refEdges[idx] && cmp.refGray[idx] < 115 && cmp.actGray[idx] < 130) {
          lineGuardMask[idx] = 1;
        }
      }
    }
  }

  // Multi-scale shrinking brush across refinement rounds: progressive SSD-audited closure
  const brushSizePx = round <= 1
    ? (isPencil ? 1.9 : 1.75)
    : round === 2
      ? (isPencil ? 1.15 : 1.15)
      : 0.95;
  const adaptiveDelta = Math.max(2.8, Math.min(deltaThreshold, isPainterly ? 4.8 - round * 0.55 : isPencil ? 4.6 - round * 0.55 : 6.2 - round * 0.65));

  const patchGroups = buildClosedLoopResidualGlaze(ref.rgba, labArr, act, fgMask, w, h, {
    deltaThresh: adaptiveDelta,
    maxColors: clamp(Math.round(isPencil ? 16 : Math.max(22, maxColors)), 8, 36),
    minDeltaE: isPainterly ? 1.15 : 1.45,
    maxStrokesPerColor: Math.max(100, Math.round(maxPatchStrokes * 0.75)),
    brushSizePx,
    opacity: isPencil ? 0.90 : isPainterly && round >= 2 ? 0.80 : 0.94,
    toolHint: isPencil ? "pencil" : "brush",
    existingCount: existingGroupCount,
    stepY: 1,
    allowOutsideFg: true,
    allowWhiteCleanup: !isPencil && round >= 1,
    excludeMask: isPainterly ? null : lineGuardMask,
    minSsdGain: round >= 2 ? 55 : 85,
  }).map((g, idx) => ({
    ...g,
    groupId: `g${existingGroupCount + idx}`,
    phase: "refinement",
    label: `Refine round ${round} ${g.color === "#ffffff" ? "halo cleanup" : `patch ${g.color}`}`,
  }));

  const groups = [...patchGroups];

  // 2) Trace genuinely un-inked dark contours (skip painterly mode so soft hair shading is never blackened)
  if (!isPainterly) {
    const hasActEdgeNear = (cx, cy) => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (cmp.actEdges[(cy + dy) * w + (cx + dx)]) return true;
        }
      }
      return false;
    };
    const missedEdges = [];
    const used = new Uint8Array(w * h);
    for (let y = 2; y < h - 2 && missedEdges.length < maxEdgeStrokes; y++) {
      for (let x = 2; x < w - 2 && missedEdges.length < maxEdgeStrokes; x++) {
        const i = y * w + x;
        if (used[i] || !cmp.refEdges[i]) continue;
        if (cmp.refGray[i] > 95 || cmp.actGray[i] - cmp.refGray[i] < 36 || hasActEdgeNear(x, y)) continue;
        const pts = [[x, y]];
        used[i] = 1;
        let cx = x;
        let cy = y;
        while (pts.length < 48) {
          let next = null;
          for (let dy = -1; dy <= 1 && !next; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = cx + dx;
              const ny = cy + dy;
              const ni = ny * w + nx;
              if (nx > 1 && nx < w - 1 && ny > 1 && ny < h - 1 && !used[ni] && cmp.refEdges[ni] && cmp.refGray[ni] < 110 && cmp.actGray[ni] - cmp.refGray[ni] >= 24) {
                next = [nx, ny, ni];
                break;
              }
            }
          }
          if (!next) break;
          used[next[2]] = 1;
          pts.push([next[0], next[1]]);
          cx = next[0];
          cy = next[1];
        }
        if (pts.length >= 3) {
          missedEdges.push({
            points: pts.map(([px, py]) => [Math.round((px / w) * 10000) / 10000, Math.round((py / h) * 10000) / 10000]),
            style: "lineart",
          });
        }
      }
    }
    if (missedEdges.length) {
      groups.push({
        groupId: `g${existingGroupCount + groups.length}`,
        phase: "refinement",
        label: `Refine round ${round} missed dark outlines`,
        toolHint: isPencil ? "pencil" : "brush",
        color: isPencil ? "#161616" : "#1c120d",
        brushSizePx: isPencil ? 1.0 : 1.15,
        brushSpace: "canvas",
        opacity: 0.96,
        strokes: missedEdges,
      });
    }
  }

  return { metrics: cmp.metrics, groups };
}
