// Multi-style Image-to-DrawPlan Engine v2 (CIELAB + TightCrop + Flow-Painterly + Tangent-Pencil).
//
// Runs purely on Node.js TypedArrays inside mcp/ (0 bytes inside Chrome extension)
// and decomposes raster images into normalized [0..1] human stroke groups across:
//   - cel_lineart: CIELAB solid interior fills (including solid dark hair/masses) + dense overlapped sweeps + crisp 2-tier outlines + catchlight highlights
//   - painterly_glaze: coarse-to-fine flow-aligned curved brushstrokes + soft blend glazes + high-salience eye/lip detail + highlights
//   - pencil_hatch: local paper-illumination-normalized XDoG contours + tangent-continuous hair tracing + multi-tone cross-hatching

import {
  bleedLabelsUnderInk,
  computeDistanceToBackground,
  fitCubicBeziers,
  recenterTentRidge,
  sampleCubicBezierChain,
  traceAndStitchSkeleton,
} from "./vector-fit.mjs";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const normPt = (px, py, w, h) => [
  Math.round(((px + 0.5) / w) * 100000) / 100000,
  Math.round(((py + 0.5) / h) * 100000) / 100000,
];

function hexToRgbTriplet(hex, fallback = [24, 24, 24]) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  if (!m) return fallback;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function drawCapsuleRgba(rgba, w, h, x0, y0, x1, y1, radiusPx, [sr, sg, sb], alpha) {
  const r = Math.max(0.65, radiusPx);
  const minX = clamp(Math.floor(Math.min(x0, x1) - r - 1), 0, w - 1);
  const maxX = clamp(Math.ceil(Math.max(x0, x1) + r + 1), 0, w - 1);
  const minY = clamp(Math.floor(Math.min(y0, y1) - r - 1), 0, h - 1);
  const maxY = clamp(Math.ceil(Math.max(y0, y1) + r + 1), 0, h - 1);
  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy;

  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const t = len2 > 1e-6 ? clamp(((px + 0.5 - x0) * vx + (py + 0.5 - y0) * vy) / len2, 0, 1) : 0;
      const dist = Math.hypot(px + 0.5 - (x0 + t * vx), py + 0.5 - (y0 + t * vy));
      if (dist > r + 0.6) continue;
      const aa = dist <= r - 0.5 ? 1 : clamp(r + 0.6 - dist, 0, 1);
      const a = clamp(alpha * aa, 0, 1);
      if (a <= 0.005) continue;
      const idx = (py * w + px) * 4;
      const inv = 1 - a;
      rgba[idx] = Math.round(rgba[idx] * inv + sr * a);
      rgba[idx + 1] = Math.round(rgba[idx + 1] * inv + sg * a);
      rgba[idx + 2] = Math.round(rgba[idx + 2] * inv + sb * a);
      rgba[idx + 3] = 255;
    }
  }
}

function splatStrokeIntoRgba(rgba, w, h, stroke, rgb, alpha, radiusPx) {
  let pts = stroke?.points ?? [];
  if ((!pts || !pts.length) && stroke?.from && Array.isArray(stroke?.bezier)) {
    pts = sampleCubicBezierChain(stroke.from, stroke.bezier, { samplesPerSeg: 10 });
  }
  if (!pts.length) return;
  if (pts.length === 1) {
    drawCapsuleRgba(rgba, w, h, pts[0][0] * w, pts[0][1] * h, pts[0][0] * w, pts[0][1] * h, radiusPx, rgb, alpha);
    return;
  }
  for (let pi = 0; pi + 1 < pts.length; pi++) {
    drawCapsuleRgba(rgba, w, h, pts[pi][0] * w, pts[pi][1] * h, pts[pi + 1][0] * w, pts[pi + 1][1] * h, radiusPx, rgb, alpha);
  }
}

/**
 * Evaluate exact SSD delta (before - after) across a stroke's bounding box before committing.
 * Ensures every residual stroke strictly improves reconstruction (`arXiv:2611.10713` audit rule).
 */
function evaluateStrokeSsdGain(refRgba, simRgba, w, h, stroke, rgb, alpha, radiusPx) {
  const pts = stroke?.points ?? [];
  if (!pts.length) return -1;
  let minX = w - 1;
  let minY = h - 1;
  let maxX = 0;
  let maxY = 0;
  const r = Math.max(0.65, radiusPx);
  for (const [nx, ny] of pts) {
    const px = nx * w;
    const py = ny * h;
    if (px - r - 1 < minX) minX = px - r - 1;
    if (px + r + 1 > maxX) maxX = px + r + 1;
    if (py - r - 1 < minY) minY = py - r - 1;
    if (py + r + 1 > maxY) maxY = py + r + 1;
  }
  const bx0 = clamp(Math.floor(minX), 0, w - 1);
  const bx1 = clamp(Math.ceil(maxX), 0, w - 1);
  const by0 = clamp(Math.floor(minY), 0, h - 1);
  const by1 = clamp(Math.ceil(maxY), 0, h - 1);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  if (bw <= 0 || bh <= 0) return -1;

  const patch = new Uint8Array(bw * bh * 4);
  for (let py = 0; py < bh; py++) {
    const srcOff = ((by0 + py) * w + bx0) * 4;
    patch.set(simRgba.subarray(srcOff, srcOff + bw * 4), py * bw * 4);
  }
  const segCount = Math.max(1, pts.length - 1);
  for (let pi = 0; pi < segCount; pi++) {
    const x0 = pts[pi][0] * w - bx0;
    const y0 = pts[pi][1] * h - by0;
    const x1 = (pts[pi + 1] ?? pts[pi])[0] * w - bx0;
    const y1 = (pts[pi + 1] ?? pts[pi])[1] * h - by0;
    drawCapsuleRgba(patch, bw, bh, x0, y0, x1, y1, radiusPx, rgb, alpha);
  }

  let beforeSsd = 0;
  let afterSsd = 0;
  const strokeNotWhite = rgb[0] < 242 || rgb[1] < 242 || rgb[2] < 242;
  for (let py = 0; py < bh; py++) {
    const gx0 = bx0;
    const gy = by0 + py;
    for (let px = 0; px < bw; px++) {
      const pi = (py * bw + px) * 4;
      const gi = (gy * w + gx0 + px) * 4;
      const rr = refRgba[gi];
      const rg = refRgba[gi + 1];
      const rb = refRgba[gi + 2];
      const br = simRgba[gi] - rr;
      const bg = simRgba[gi + 1] - rg;
      const bb = simRgba[gi + 2] - rb;
      const ar = patch[pi] - rr;
      const ag = patch[pi + 1] - rg;
      const ab = patch[pi + 2] - rb;
      const dBefore = br * br + bg * bg + bb * bb;
      const dAfter = ar * ar + ag * ag + ab * ab;
      // Strongly discourage bleeding colored/dark ink onto pure white reference borders
      const wt = strokeNotWhite && rr > 243 && rg > 243 && rb > 243 && dAfter > dBefore ? 4 : 1;
      beforeSsd += dBefore * wt;
      afterSsd += dAfter * wt;
    }
  }
  return beforeSsd - afterSsd;
}

function splatGroupsToRgba(groups, w, h, bgRgb = [255, 255, 255], analyzedSize = null) {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    out[j] = bgRgb[0];
    out[j + 1] = bgRgb[1];
    out[j + 2] = bgRgb[2];
    out[j + 3] = 255;
  }
  const refScale = analyzedSize
    ? Math.min(w, h) / Math.max(1, Math.min(analyzedSize.width || w, analyzedSize.height || h))
    : 1;
  for (const g of groups) {
    const rgb = hexToRgbTriplet(g.color);
    const alphaBase = clamp(Number(g.opacity ?? 1), 0.05, 1);
    if (String(g.toolHint || "").toLowerCase() === "bucket") {
      const pt = g.fillPoint ?? g.strokes?.[0]?.points?.[0];
      if (pt) {
        const sx = clamp(Math.round(pt[0] * w), 0, w - 1);
        const sy = clamp(Math.round(pt[1] * h), 0, h - 1);
        const si = (sy * w + sx) * 4;
        const sr = out[si];
        const sg = out[si + 1];
        const sb = out[si + 2];
        const seen = new Uint8Array(w * h);
        const q = [sy * w + sx];
        seen[sy * w + sx] = 1;
        for (let head = 0; head < q.length; head++) {
          const cur = q[head];
          const j = cur * 4;
          out[j] = Math.round(out[j] * (1 - alphaBase) + rgb[0] * alphaBase);
          out[j + 1] = Math.round(out[j + 1] * (1 - alphaBase) + rgb[1] * alphaBase);
          out[j + 2] = Math.round(out[j + 2] * (1 - alphaBase) + rgb[2] * alphaBase);
          out[j + 3] = 255;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          if (cx > 0 && !seen[cur - 1] && Math.hypot(out[(cur - 1) * 4] - sr, out[(cur - 1) * 4 + 1] - sg, out[(cur - 1) * 4 + 2] - sb) <= 32) {
            seen[cur - 1] = 1; q.push(cur - 1);
          }
          if (cx + 1 < w && !seen[cur + 1] && Math.hypot(out[(cur + 1) * 4] - sr, out[(cur + 1) * 4 + 1] - sg, out[(cur + 1) * 4 + 2] - sb) <= 32) {
            seen[cur + 1] = 1; q.push(cur + 1);
          }
          if (cy > 0 && !seen[cur - w] && Math.hypot(out[(cur - w) * 4] - sr, out[(cur - w) * 4 + 1] - sg, out[(cur - w) * 4 + 2] - sb) <= 32) {
            seen[cur - w] = 1; q.push(cur - w);
          }
          if (cy + 1 < h && !seen[cur + w] && Math.hypot(out[(cur + w) * 4] - sr, out[(cur + w) * 4 + 1] - sg, out[(cur + w) * 4 + 2] - sb) <= 32) {
            seen[cur + w] = 1; q.push(cur + w);
          }
        }
      }
      continue;
    }
    const rawB = Number(g.brushSizePx) || 3;
    const effB = g.brushSpace === "canvas" ? rawB : rawB * refScale;
    const r = Math.max(0.55, effB * 0.48);
    for (const s of g.strokes ?? []) {
      splatStrokeIntoRgba(out, w, h, s, rgb, alphaBase, r);
    }
  }
  return out;
}

/**
 * Closed-loop residual error-pyramid builder (`fogleman/primitive` + `arXiv:2611.10713` audit):
 * Compares live `simRgba` against target `rgba`, quantizes residual error into tight LAB clusters,
 * stitches multi-row zigzag sweeps for compact Kleki speed, and audits every stroke against SSD gain
 * in-place so accuracy climbs strictly without bleeding over adjacent detail.
 */
export function buildClosedLoopResidualGlaze(rgba, labArr, simRgba, fgMask, w, h, {
  deltaThresh = 7.5,
  maxColors = 22,
  minDeltaE = 2.0,
  maxStrokesPerColor = 160,
  brushSizePx = 1.8,
  opacity = 0.92,
  toolHint = "brush",
  existingCount = 0,
  stepY = 1,
  allowOutsideFg = true,
  allowWhiteCleanup = false,
  excludeMask = null,
  minSsdGain = 140,
} = {}) {
  const errMask = new Uint8Array(w * h);
  const deErr = new Float32Array(w * h);
  const spillMask = new Uint8Array(w * h);
  let errCnt = 0;
  let spillCnt = 0;

  for (let i = 0; i < w * h; i++) {
    if (excludeMask && excludeMask[i]) continue;
    const j = i * 4;
    const rr = rgba[j];
    const rg = rgba[j + 1];
    const rb = rgba[j + 2];
    const refIsWhite = rr > 243 && rg > 243 && rb > 243;
    const simLab = rgbToLab(simRgba[j], simRgba[j + 1], simRgba[j + 2]);
    const refLab = [labArr[i * 3], labArr[i * 3 + 1], labArr[i * 3 + 2]];
    const de = deltaE76(refLab, simLab);

    if (refIsWhite) {
      if (allowWhiteCleanup && de >= 8.5) {
        spillMask[i] = 1;
        spillCnt++;
      }
      continue;
    }
    if (!allowOutsideFg && !fgMask[i]) continue;
    if (de >= deltaThresh) {
      errMask[i] = 1;
      deErr[i] = de;
      errCnt++;
    }
  }

  const out = [];
  const rad = Math.max(0.65, brushSizePx * 0.48);

  if (errCnt >= 18) {
    const q = quantizeLabColors(rgba, labArr, errMask, w, h, maxColors, minDeltaE, deErr);
    const yStride = clamp(Math.round(stepY), 1, 4);
    for (const c of q.centroids) {
      const runs = [];
      for (let y = 1; y < h - 1; y += yStride) {
        let x = 1;
        while (x < w - 1) {
          while (x < w - 1 && (q.labels[y * w + x] !== c.idx || !errMask[y * w + x])) x++;
          if (x >= w - 1) break;
          const sx = x;
          while (x < w - 1 && q.labels[y * w + x] === c.idx && errMask[y * w + x]) {
            const i = y * w + x;
            const j = i * 4;
            const refLab = [labArr[i * 3], labArr[i * 3 + 1], labArr[i * 3 + 2]];
            const simLab = rgbToLab(simRgba[j], simRgba[j + 1], simRgba[j + 2]);
            const deAfter = deltaE76(c.lab, refLab);
            const deBefore = deltaE76(simLab, refLab);
            if (deAfter >= deBefore - 0.8) break;
            x++;
          }
          const span = x - sx;
          if (span >= 1) {
            const x0 = span === 1 ? sx - 0.25 : sx;
            const x1 = span === 1 ? sx + 0.25 : x - 1;
            runs.push({ y, x0, x1 });
          } else {
            x++;
          }
        }
      }
      if (!runs.length) continue;

      const usedRun = new Uint8Array(runs.length);
      const colRgb = hexToRgbTriplet(c.hex);
      const rawCandidates = [];
      for (let ri = 0; ri < runs.length; ri++) {
        if (usedRun[ri]) continue;
        usedRun[ri] = 1;
        let cur = runs[ri];
        let approxErr = (cur.x1 - cur.x0 + 1) * 16;
        const pts = [[cur.x0, cur.y], [cur.x1, cur.y]];
        let goRight = false;
        while (pts.length < 96) {
          let nextIdx = -1;
          for (let rj = ri + 1; rj < runs.length; rj++) {
            if (usedRun[rj]) continue;
            const cand = runs[rj];
            if (cand.y - cur.y > yStride + 1) break;
            if (
              cand.y > cur.y &&
              Math.abs(cand.x0 - cur.x0) <= 2.5 &&
              Math.abs(cand.x1 - cur.x1) <= 2.5 &&
              cand.x0 <= cur.x1 + 1.5 &&
              cand.x1 >= cur.x0 - 1.5
            ) {
              nextIdx = rj;
              break;
            }
          }
          if (nextIdx === -1) break;
          usedRun[nextIdx] = 1;
          cur = runs[nextIdx];
          approxErr += (cur.x1 - cur.x0 + 1) * 16;
          if (goRight) pts.push([cur.x0, cur.y], [cur.x1, cur.y]);
          else pts.push([cur.x1, cur.y], [cur.x0, cur.y]);
          goRight = !goRight;
        }
        // Compute per-candidate weighted error magnitude from pixel delta so worst regions always win budget
        let errScore = approxErr;
        if (pts.length >= 2) {
          let sumDe2 = 0;
          for (let pi = 0; pi < pts.length; pi += 2) {
            const py = clamp(Math.round(pts[pi][1]), 0, h - 1);
            const px0 = clamp(Math.round(Math.min(pts[pi][0], (pts[pi + 1] ?? pts[pi])[0])), 0, w - 1);
            const px1 = clamp(Math.round(Math.max(pts[pi][0], (pts[pi + 1] ?? pts[pi])[0])), 0, w - 1);
            const stepX = Math.max(1, Math.floor((px1 - px0 + 1) / 6));
            for (let px = px0; px <= px1; px += stepX) {
              const j = (py * w + px) * 4;
              const dr = rgba[j] - simRgba[j];
              const dg = rgba[j + 1] - simRgba[j + 1];
              const db = rgba[j + 2] - simRgba[j + 2];
              sumDe2 += (dr * dr + dg * dg + db * db) * stepX;
            }
          }
          errScore = sumDe2;
        }
        rawCandidates.push({
          y: runs[ri].y,
          errScore,
          stroke: {
            points: pts.map(([px, py]) => normPt(px, py, w, h)),
            style: "fill_sweep",
            pressureMode: "flat",
            curves: false,
          },
        });
      }

      // Rank highest-error regions first (`splat-painter` + `primitive` budget redistribution),
      // then audit each candidate's exact SSD gain and adjust stroke color via `primitive` `computeColor`.
      rawCandidates.sort((a, b) => b.errScore - a.errScore);
      const checked = [];
      let rOptSum = 0;
      let gOptSum = 0;
      let bOptSum = 0;
      let optCnt = 0;
      const invAlpha = 1 / Math.max(0.15, opacity);
      for (const cand of rawCandidates) {
        if (checked.length >= maxStrokesPerColor) break;
        const gain = evaluateStrokeSsdGain(rgba, simRgba, w, h, cand.stroke, colRgb, opacity, rad);
        if (gain >= minSsdGain) {
          // Sample `primitive`-style analytical target color BEFORE splatting mutates `simRgba`
          const pts = cand.stroke.points;
          for (let pi = 0; pi < pts.length; pi += 2) {
            const px = clamp(Math.round(((pts[pi][0] + (pts[pi + 1] ?? pts[pi])[0]) * 0.5) * w), 0, w - 1);
            const py = clamp(Math.round(pts[pi][1] * h), 0, h - 1);
            const j = (py * w + px) * 4;
            rOptSum += clamp((rgba[j] - (1 - opacity) * simRgba[j]) * invAlpha, 0, 255);
            gOptSum += clamp((rgba[j + 1] - (1 - opacity) * simRgba[j + 1]) * invAlpha, 0, 255);
            bOptSum += clamp((rgba[j + 2] - (1 - opacity) * simRgba[j + 2]) * invAlpha, 0, 255);
            optCnt++;
          }
          splatStrokeIntoRgba(simRgba, w, h, cand.stroke, colRgb, opacity, rad);
          checked.push(cand);
        }
      }
      checked.sort((a, b) => a.y - b.y);
      const strokes = checked.map((x) => x.stroke);

      if (strokes.length >= 1) {
        const groupHex = optCnt > 0 && opacity < 0.98
          ? rgbToHex(
            0.7 * colRgb[0] + 0.3 * (rOptSum / optCnt),
            0.7 * colRgb[1] + 0.3 * (gOptSum / optCnt),
            0.7 * colRgb[2] + 0.3 * (bOptSum / optCnt),
          )
          : c.hex;
        out.push({
          groupId: `g${existingCount + out.length}`,
          phase: "shading",
          label: `Closed-loop residual glaze ${groupHex}`,
          toolHint,
          color: groupHex,
          brushSizePx,
          opacity,
          strokes,
        });
      }
    }
  }

  if (allowWhiteCleanup && spillCnt >= 8) {
    const cleanRuns = [];
    for (let y = 0; y < h; y++) {
      let x = 0;
      while (x < w) {
        while (x < w && !spillMask[y * w + x]) x++;
        if (x >= w) break;
        const sx = x;
        while (x < w && spillMask[y * w + x]) x++;
        const ex = x - 1;
        cleanRuns.push({ y, x0: ex === sx ? sx - 0.2 : sx, x1: ex === sx ? sx + 0.2 : ex });
      }
    }
    const cleanStrokes = [];
    const usedClean = new Uint8Array(cleanRuns.length);
    const whiteRgb = [255, 255, 255];
    const cleanRad = Math.max(0.65, Math.min(rad, 0.72));
    for (let ri = 0; ri < cleanRuns.length && cleanStrokes.length < 320; ri++) {
      if (usedClean[ri]) continue;
      usedClean[ri] = 1;
      let cur = cleanRuns[ri];
      const pts = [[cur.x0, cur.y], [cur.x1, cur.y]];
      let goRight = false;
      while (pts.length < 48) {
        let nextIdx = -1;
        for (let rj = ri + 1; rj < cleanRuns.length; rj++) {
          if (usedClean[rj]) continue;
          const cand = cleanRuns[rj];
          if (cand.y - cur.y > 2) break;
          if (cand.y > cur.y && Math.abs(cand.x0 - cur.x0) <= 2.2 && Math.abs(cand.x1 - cur.x1) <= 2.2) {
            nextIdx = rj;
            break;
          }
        }
        if (nextIdx === -1) break;
        usedClean[nextIdx] = 1;
        cur = cleanRuns[nextIdx];
        if (goRight) pts.push([cur.x0, cur.y], [cur.x1, cur.y]);
        else pts.push([cur.x1, cur.y], [cur.x0, cur.y]);
        goRight = !goRight;
      }
      const candStroke = {
        points: pts.map(([px, py]) => normPt(px, py, w, h)),
        style: "fill_sweep",
        pressureMode: "flat",
        curves: false,
      };
      const gain = evaluateStrokeSsdGain(rgba, simRgba, w, h, candStroke, whiteRgb, 0.96, cleanRad);
      if (gain >= Math.min(50, minSsdGain * 0.45)) {
        splatStrokeIntoRgba(simRgba, w, h, candStroke, whiteRgb, 0.96, cleanRad);
        cleanStrokes.push(candStroke);
      }
    }
    if (cleanStrokes.length >= 2) {
      out.push({
        groupId: `g${existingCount + out.length}`,
        phase: "highlights",
        label: "White margin halo cleanup",
        toolHint: "brush",
        color: "#ffffff",
        brushSizePx: Math.min(brushSizePx, 1.35),
        opacity: 0.96,
        strokes: cleanStrokes,
      });
    }
  }

  return out;
}

function rgbToHex(r, g, b) {
  const h = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function rgbSaturation(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max > 0 ? (max - min) / max : 0;
}

// Fast sRGB [0..255] -> CIELAB [L, a, b] conversion for perceptual color accuracy.
export function rgbToLab(r, g, b) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lr = lin(r);
  const lg = lin(g);
  const lb = lin(b);
  const x = (lr * 0.4124564 + lg * 0.3575761 + lb * 0.1804375) / 0.95047;
  const y = lr * 0.2126729 + lg * 0.7151522 + lb * 0.0721750;
  const z = (lr * 0.0193339 + lg * 0.1191920 + lb * 0.9503041) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE76(a, b) {
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

export function detectBackground(rgba, w, h) {
  const borderSamples = [];
  const sample = (x, y) => {
    const i = (y * w + x) * 4;
    if (rgba[i + 3] < 40) return;
    borderSamples.push([rgba[i], rgba[i + 1], rgba[i + 2]]);
  };
  const stepX = Math.max(1, Math.floor(w / 40));
  const stepY = Math.max(1, Math.floor(h / 40));
  for (let x = 0; x < w; x += stepX) {
    sample(x, 0);
    sample(x, h - 1);
  }
  for (let y = 0; y < h; y += stepY) {
    sample(0, y);
    sample(w - 1, y);
  }
  if (!borderSamples.length) return { r: 255, g: 255, b: 255, luma: 255, lab: [100, 0, 0], borderUniformity: 1 };

  // Median-like cluster around mode brightness so a dark corner or toolbar edge doesn't skew white paper background.
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  borderSamples.sort((a, b) => (a[0] + a[1] + a[2]) - (b[0] + b[1] + b[2]));
  const mid = borderSamples[Math.floor(borderSamples.length * 0.65)];
  let matchCount = 0;
  for (const s of borderSamples) {
    if (Math.hypot(s[0] - mid[0], s[1] - mid[1], s[2] - mid[2]) < 36) {
      rSum += s[0];
      gSum += s[1];
      bSum += s[2];
      matchCount++;
    }
  }
  const r = matchCount ? rSum / matchCount : mid[0];
  const g = matchCount ? gSum / matchCount : mid[1];
  const b = matchCount ? bSum / matchCount : mid[2];
  return {
    r,
    g,
    b,
    luma: 0.299 * r + 0.587 * g + 0.114 * b,
    lab: rgbToLab(r, g, b),
    borderUniformity: matchCount / borderSamples.length,
  };
}

/**
 * Optionally crop uniform border padding around subject so small subjects inside
 * wide screenshots keep full crisp resolution & natural composition.
 */
export function cropRgbaToSubject(rgba, w, h, bg, { tightCrop = true, marginRatio = 0.04 } = {}) {
  if (!tightCrop || bg.borderUniformity < 0.72) {
    return { width: w, height: h, rgba, cropBox: { x: 0, y: 0, width: w, height: h }, cropped: false };
  }
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let fgPixels = 0;
  const fg = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (rgba[i + 3] < 40) continue;
      const dist = Math.hypot(rgba[i] - bg.r, rgba[i + 1] - bg.g, rgba[i + 2] - bg.b);
      if (dist > 26) fg[y * w + x] = 1;
    }
  }
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!fg[idx]) continue;
      // Ignore isolated 1px JPEG noise specks when computing subject crop box
      let neigh = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && fg[(y + dy) * w + (x + dx)]) neigh++;
        }
      }
      if (neigh < 2) continue;
      fgPixels++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (fgPixels < 32 || maxX <= minX || maxY <= minY) {
    return { width: w, height: h, rgba, cropBox: { x: 0, y: 0, width: w, height: h }, cropped: false };
  }
  const padX = Math.round((maxX - minX + 1) * marginRatio);
  const padY = Math.round((maxY - minY + 1) * marginRatio);
  const cx0 = clamp(minX - padX, 0, w - 1);
  const cy0 = clamp(minY - padY, 0, h - 1);
  const cx1 = clamp(maxX + padX, cx0 + 1, w - 1);
  const cy1 = clamp(maxY + padY, cy0 + 1, h - 1);
  const cw = cx1 - cx0 + 1;
  const ch = cy1 - cy0 + 1;

  // Skip no-op crops (<10% whitespace saved).
  if (cw * ch >= w * h * 0.88) {
    return { width: w, height: h, rgba, cropBox: { x: 0, y: 0, width: w, height: h }, cropped: false };
  }
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcStart = ((cy0 + y) * w + cx0) * 4;
    out.set(rgba.subarray(srcStart, srcStart + cw * 4), y * cw * 4);
  }
  return { width: cw, height: ch, rgba: out, cropBox: { x: cx0, y: cy0, width: cw, height: ch }, cropped: true };
}

function separableBoxBlur(src, w, h, radius) {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let dx = -r; dx <= r; dx++) sum += src[row + clamp(dx, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / win;
      sum += src[row + clamp(x + r + 1, 0, w - 1)] - src[row + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let dy = -r; dy <= r; dy++) sum += tmp[clamp(dy, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / win;
      sum += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return dst;
}

function extractAnalysisMaps(rgba, w, h, bg) {
  const n = w * h;
  const gray = new Float32Array(n);
  const fgMask = new Uint8Array(n);
  const labArr = new Float32Array(n * 3);
  let satSum = 0;
  let fgCount = 0;

  for (let i = 0; i < n; i++) {
    const j = i * 4;
    const r = rgba[j];
    const g = rgba[j + 1];
    const b = rgba[j + 2];
    const a = rgba[j + 3];
    const luma = a < 24 ? bg.luma : 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = luma;
    const lab = a < 24 ? bg.lab : rgbToLab(r, g, b);
    labArr[i * 3] = lab[0];
    labArr[i * 3 + 1] = lab[1];
    labArr[i * 3 + 2] = lab[2];
    const distBg = Math.hypot(r - bg.r, g - bg.g, b - bg.b);
    const deBg = deltaE76(lab, bg.lab);
    // Avoid JPEG off-white compression artifacts bleeding onto pure white background
    if (a >= 40 && (distBg > 24 || deBg > 13.5 || Math.abs(luma - bg.luma) > 20)) {
      fgMask[i] = 1;
      fgCount++;
      satSum += rgbSaturation(r, g, b);
    }
  }

  // Smooth local background field (handles camera lighting gradients on pencil paper).
  const localBg = separableBoxBlur(gray, w, h, clamp(Math.round(Math.min(w, h) * 0.055), 5, 22));
  const localSmall = separableBoxBlur(gray, w, h, 2);
  const localMed = separableBoxBlur(gray, w, h, 4);

  const gradMag = new Float32Array(n);
  const tensorCos = new Float32Array(n);
  const tensorSin = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const gx =
        -gray[(y - 1) * w + (x - 1)] + gray[(y - 1) * w + (x + 1)]
        - 2 * gray[y * w + (x - 1)] + 2 * gray[y * w + (x + 1)]
        - gray[(y + 1) * w + (x - 1)] + gray[(y + 1) * w + (x + 1)];
      const gy =
        -gray[(y - 1) * w + (x - 1)] - 2 * gray[(y - 1) * w + x] - gray[(y - 1) * w + (x + 1)]
        + gray[(y + 1) * w + (x - 1)] + 2 * gray[(y + 1) * w + x] + gray[(y + 1) * w + (x + 1)];
      const mag = Math.hypot(gx, gy);
      gradMag[idx] = mag;
      // Tangent orientation doubled-angle field for smooth directional structure tensor averaging
      const tx = -gy;
      const ty = gx;
      const wgt = mag + 1;
      tensorCos[idx] = (tx * tx - ty * ty) / wgt;
      tensorSin[idx] = (2 * tx * ty) / wgt;
    }
  }

  const smoothCos = separableBoxBlur(tensorCos, w, h, 3);
  const smoothSin = separableBoxBlur(tensorSin, w, h, 3);
  const flowAngle = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    flowAngle[i] = 0.5 * Math.atan2(smoothSin[i], smoothCos[i]);
  }

  return {
    gray,
    fgMask,
    fgCount,
    labArr,
    meanSat: fgCount > 0 ? satSum / fgCount : 0,
    localBg,
    localSmall,
    localMed,
    gradMag,
    flowAngle,
  };
}

function classifyMode(maps, bg) {
  if (maps.meanSat < 0.16 && bg.luma > 140) return "pencil_hatch";
  const n = maps.gray.length;
  let sharpEdgeCount = 0;
  let flatInteriorCount = 0;
  for (let i = 0; i < n; i++) {
    if (!maps.fgMask[i]) continue;
    if (maps.gradMag[i] > 62) sharpEdgeCount++;
    else if (maps.gradMag[i] < 14) flatInteriorCount++;
  }
  const flatRatio = maps.fgCount > 0 ? flatInteriorCount / maps.fgCount : 0;
  if (flatRatio >= 0.38 && maps.meanSat >= 0.16) return "cel_lineart";
  return "painterly_glaze";
}

function rdpSimplify(pts, eps) {
  if (pts.length <= 2) return pts;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  let maxDist = -1;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((pts[i][0] - a[0]) * -dy + (pts[i][1] - a[1]) * dx) / len;
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > eps) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), eps);
    const right = rdpSimplify(pts.slice(maxIdx), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [a, b];
}

function zhangSuenThin(binary, w, h, maxIter = 8) {
  const img = new Uint8Array(binary);
  const mark = new Uint8Array(w * h);
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    for (let step = 0; step < 2; step++) {
      mark.fill(0);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (!img[i]) continue;
          const p2 = img[i - w];
          const p3 = img[i - w + 1];
          const p4 = img[i + 1];
          const p5 = img[i + w + 1];
          const p6 = img[i + w];
          const p7 = img[i + w - 1];
          const p8 = img[i - 1];
          const p9 = img[i - w - 1];
          const neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (neighbors < 2 || neighbors > 6) continue;
          let transitions = 0;
          if (p2 === 0 && p3 === 1) transitions++;
          if (p3 === 0 && p4 === 1) transitions++;
          if (p4 === 0 && p5 === 1) transitions++;
          if (p5 === 0 && p6 === 1) transitions++;
          if (p6 === 0 && p7 === 1) transitions++;
          if (p7 === 0 && p8 === 1) transitions++;
          if (p8 === 0 && p9 === 1) transitions++;
          if (p9 === 0 && p2 === 1) transitions++;
          if (transitions !== 1) continue;
          const c1 = step === 0 ? p2 * p4 * p6 === 0 : p2 * p4 * p8 === 0;
          const c2 = step === 0 ? p4 * p6 * p8 === 0 : p2 * p6 * p8 === 0;
          if (c1 && c2) {
            mark[i] = 1;
            changed = true;
          }
        }
      }
      for (let i = 0; i < img.length; i++) if (mark[i]) img[i] = 0;
    }
    if (!changed) break;
  }
  return img;
}

function bridgeSkeletonGaps(skel, w, h, maxGap = 3) {
  const out = new Uint8Array(skel);
  const deg = (x, y) => {
    let c = 0;
    for (const [dx, dy] of NEIGH8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && out[ny * w + nx]) c++;
    }
    return c;
  };
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (!out[y * w + x] || deg(x, y) !== 1) continue;
      // Estimate outward continuation direction away from the single connected neighbor
      let backX = 0;
      let backY = 0;
      for (const [dx, dy] of NEIGH8) {
        if (out[(y + dy) * w + (x + dx)]) {
          backX = dx;
          backY = dy;
          break;
        }
      }
      const fwdX = -backX;
      const fwdY = -backY;
      const fLen = Math.hypot(fwdX, fwdY) || 1;
      let bestTarget = null;
      let bestScore = -1;
      for (let dy = -maxGap; dy <= maxGap; dy++) {
        for (let dx = -maxGap; dx <= maxGap; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist < 1.8 || dist > maxGap + 0.35) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1 || !out[ny * w + nx]) continue;
          // Never connect back into immediate neighbors (prevent tight blobs/loops)
          if (Math.abs(nx - (x + backX)) <= 1 && Math.abs(ny - (y + backY)) <= 1) continue;
          const dot = (dx * fwdX + dy * fwdY) / (dist * fLen);
          if (dot >= 0.5 && dot - dist * 0.08 > bestScore) {
            bestScore = dot - dist * 0.08;
            bestTarget = [nx, ny];
          }
        }
      }
      if (bestTarget) {
        const steps = Math.max(Math.abs(bestTarget[0] - x), Math.abs(bestTarget[1] - y));
        for (let s = 1; s < steps; s++) {
          const bx = Math.round(x + ((bestTarget[0] - x) * s) / steps);
          const by = Math.round(y + ((bestTarget[1] - y) * s) / steps);
          out[by * w + bx] = 1;
        }
      }
    }
  }
  return out;
}

const NEIGH8 = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

/**
 * Trace skeleton pixels while preserving smooth curves across T/X junctions by choosing
 * the unvisited branch with closest tangent alignment instead of splitting every crossing.
 */
function traceSkeletonToNormalizedPaths(skel, w, h, { minPx = 4, epsPx = 1.35, minContinueDot = 0.35 } = {}) {
  const visited = new Uint8Array(w * h);
  const paths = [];
  const deg = (x, y) => {
    let c = 0;
    for (const [dx, dy] of NEIGH8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && skel[ny * w + nx]) c++;
    }
    return c;
  };

  const traceFrom = (sx, sy) => {
    const chain = [[sx, sy]];
    visited[sy * w + sx] = 1;
    let cx = sx;
    let cy = sy;
    let prevDx = 0;
    let prevDy = 0;
    while (chain.length < 700) {
      let best = null;
      let bestScore = -2;
      for (const [dx, dy] of NEIGH8) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const idx = ny * w + nx;
        if (!skel[idx] || visited[idx]) continue;
        // Prefer 4-connected over diagonal slightly when dot ties, and require tangent smoothness.
        const dLen = Math.hypot(dx, dy);
        const dot = prevDx === 0 && prevDy === 0 ? 1 : (dx * prevDx + dy * prevDy) / (dLen * Math.hypot(prevDx, prevDy));
        const score = dot - (dLen > 1 ? 0.02 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = [nx, ny, dx, dy, dot];
        }
      }
      if (!best) break;
      if (chain.length >= 6 && best[4] < minContinueDot) break;
      visited[best[1] * w + best[0]] = 1;
      chain.push([best[0], best[1]]);
      // Exponential smoothed tangent keeps curved hair arcs tracking cleanly across junctions.
      const hadPrev = prevDx !== 0 || prevDy !== 0;
      const nextDx = hadPrev ? prevDx * 0.65 + best[2] * 0.35 : best[2];
      const nextDy = hadPrev ? prevDy * 0.65 + best[3] * 0.35 : best[3];
      prevDx = nextDx;
      prevDy = nextDy;
      cx = best[0];
      cy = best[1];
    }
    return chain;
  };

  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!skel[i] || visited[i]) continue;
        if (pass === 0 && deg(x, y) !== 1) continue;
        const raw = traceFrom(x, y);
        if (raw.length < minPx) continue;
        const simp = rdpSimplify(raw, epsPx);
        if (simp.length < 2) continue;
        paths.push(simp.map(([px, py]) => normPt(px, py, w, h)));
      }
    }
  }

  return orderPathsNearestNeighbor(paths);
}

function orderPathsNearestNeighbor(paths) {
  if (paths.length <= 2) return paths;
  const remaining = paths.map((p) => p);
  const ordered = [remaining.shift()];
  while (remaining.length > 0) {
    const last = ordered[ordered.length - 1];
    const end = last[last.length - 1];
    let bestIdx = 0;
    let bestDist = Infinity;
    let reverse = false;
    for (let i = 0; i < remaining.length; i++) {
      const p = remaining[i];
      const dStart = Math.hypot(p[0][0] - end[0], p[0][1] - end[1]);
      const dEnd = Math.hypot(p[p.length - 1][0] - end[0], p[p.length - 1][1] - end[1]);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        reverse = false;
      }
      if (dEnd < bestDist) {
        bestDist = dEnd;
        bestIdx = i;
        reverse = true;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    ordered.push(reverse ? [...chosen].reverse() : chosen);
  }
  return ordered;
}

function quantizeLabColors(rgba, labArr, mask, w, h, maxColors = 16, minDeltaE = 8.5, errorMap = null) {
  const samples = [];
  const step = Math.max(1, Math.floor((w * h) / 18000));
  for (let i = 0; i < w * h; i += step) {
    if (!mask[i]) continue;
    const j = i * 4;
    const k = i * 3;
    const r = rgba[j];
    const g = rgba[j + 1];
    const b = rgba[j + 2];
    const wt = errorMap ? 1 + Math.min(3.5, (errorMap[i] || 0) * 0.12) : 1;
    samples.push({
      r,
      g,
      b,
      sat: rgbSaturation(r, g, b),
      wt,
      L: labArr[k],
      a: labArr[k + 1],
      bb: labArr[k + 2],
    });
  }
  if (!samples.length) return { centroids: [], labels: new Int16Array(w * h).fill(-1) };

  const k = clamp(Math.round(maxColors), 2, 60);
  const centroids = [{ ...samples[0] }];
  while (centroids.length < k && centroids.length < samples.length) {
    let bestPt = null;
    let bestScore = -1;
    let bestRawDe2 = -1;
    for (const s of samples) {
      let minD = Infinity;
      for (const c of centroids) {
        const d = (s.L - c.L) ** 2 + (s.a - c.a) ** 2 + (s.bb - c.bb) ** 2;
        if (d < minD) minD = d;
      }
      // Bias seeding toward vivid accents & high-error regions
      const score = minD * (1 + 0.45 * s.sat) * s.wt;
      if (score > bestScore) {
        bestScore = score;
        bestRawDe2 = minD;
        bestPt = s;
      }
    }
    if (!bestPt || bestRawDe2 < minDeltaE * minDeltaE) break;
    centroids.push({ ...bestPt });
  }

  for (let iter = 0; iter < 6; iter++) {
    const sums = centroids.map(() => [0, 0, 0, 0, 0, 0, 0]);
    for (const s of samples) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const d = (s.L - centroids[c].L) ** 2 + (s.a - centroids[c].a) ** 2 + (s.bb - centroids[c].bb) ** 2;
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      sums[bi][0] += s.r;
      sums[bi][1] += s.g;
      sums[bi][2] += s.b;
      sums[bi][3] += s.L;
      sums[bi][4] += s.a;
      sums[bi][5] += s.bb;
      sums[bi][6]++;
    }
    for (let c = 0; c < centroids.length; c++) {
      const cnt = sums[c][6];
      if (cnt > 0) {
        centroids[c] = {
          r: sums[c][0] / cnt,
          g: sums[c][1] / cnt,
          b: sums[c][2] / cnt,
          L: sums[c][3] / cnt,
          a: sums[c][4] / cnt,
          bb: sums[c][5] / cnt,
        };
      }
    }
  }

  const labels = new Int16Array(w * h).fill(-1);
  const counts = new Int32Array(centroids.length);
  for (let i = 0; i < w * h; i++) {
    if (!mask[i]) continue;
    const k3 = i * 3;
    const L = labArr[k3];
    const a = labArr[k3 + 1];
    const bb = labArr[k3 + 2];
    let bi = 0;
    let bd = Infinity;
    for (let c = 0; c < centroids.length; c++) {
      const d = (L - centroids[c].L) ** 2 + (a - centroids[c].a) ** 2 + (bb - centroids[c].bb) ** 2;
      if (d < bd) {
        bd = d;
        bi = c;
      }
    }
    labels[i] = bi;
    counts[bi]++;
  }

  const ranked = centroids
    .map((c, idx) => ({
      idx,
      hex: rgbToHex(c.r, c.g, c.b),
      rgb: [c.r, c.g, c.b],
      sat: rgbSaturation(c.r, c.g, c.b),
      lab: [c.L, c.a, c.bb],
      count: counts[idx],
      luma: 0.299 * c.r + 0.587 * c.g + 0.114 * c.b,
    }))
    .filter((c) => c.count >= 6)
    .sort((a, b) => b.count - a.count);

  return { centroids: ranked, labels };
}

/**
 * Unified clean-edge inset sweep builder:
 *  - Uses ONE adaptive brush width (`2.4..9px`) with 50% vertical overlap so fills never split into polka dots.
 *  - Insets endpoints ONLY where touching `!fgMask` (white background), keeping full overlap across internal neighbor colors.
 */
function buildUnifiedInsetSweepsForColor(labels, fgMask, colorIdx, w, h, {
  maxBrush = 8.5,
  minBrush = 2.4,
  maxSweeps = 420,
  minRunLen = 2,
  bgInset = 0.42,
} = {}) {
  const rowLens = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      while (x < w && labels[y * w + x] !== colorIdx) x++;
      if (x >= w) break;
      const sx = x;
      while (x < w && labels[y * w + x] === colorIdx) x++;
      if (x - sx >= 2) rowLens.push(x - sx);
    }
  }
  if (!rowLens.length) return [];

  rowLens.sort((a, b) => a - b);
  const pctLen = rowLens[Math.floor(rowLens.length * 0.6)] || 6;
  const brushDiam = clamp(Math.round(pctLen * 0.28 * 10) / 10, minBrush, maxBrush);
  const rad = brushDiam * 0.45;
  const maxStepY = Math.max(2, Math.floor(maxBrush * 0.28));
  const stepY = brushDiam < 3.4 ? 1 : clamp(Math.floor(brushDiam * 0.24), 1, maxStepY);
  const vCheck = Math.max(1, Math.floor(rad * 0.72));

  const runs = [];
  let sumX = 0;
  let sumY = 0;
  let area = 0;
  for (let y = 0; y < h; y++) {
    if (y % stepY !== 0) continue;
    let x = 0;
    while (x < w) {
      while (x < w && !(labels[y * w + x] === colorIdx && fgMask[y * w + x])) x++;
      if (x >= w) break;
      const sx = x;
      while (x < w && labels[y * w + x] === colorIdx && fgMask[y * w + x]) {
        sumX += x;
        sumY += y;
        area++;
        x++;
      }
      const ex = x - 1;
      const runLen = ex - sx + 1;
      if (runLen >= minRunLen) {
        // Inset ONLY endpoints bordering background white (`!fgMask`), never internal boundaries or frame edges
        const leftAtBg = sx > 0 && (!fgMask[y * w + (sx - 1)] || (sx > 1 && !fgMask[y * w + (sx - 2)]));
        const rightAtBg = ex < w - 1 && (!fgMask[y * w + (ex + 1)] || (ex < w - 2 && !fgMask[y * w + (ex + 2)]));
        const topAtBg = y - vCheck >= 0 && !fgMask[(y - vCheck) * w + Math.floor((sx + ex) / 2)];
        const botAtBg = y + vCheck < h && !fgMask[(y + vCheck) * w + Math.floor((sx + ex) / 2)];
        if (runLen === 1) {
          if (bgInset <= 0.28 || (!leftAtBg && !rightAtBg && !topAtBg && !botAtBg)) {
            runs.push({ y, x0: sx - 0.25, x1: sx + 0.25 });
          }
        } else if ((topAtBg || botAtBg) && brushDiam > 4.2) {
          // Near top/bottom outer boundary, trim gently so large cap radius doesn't bleed into white bg
          const trim = Math.min((ex - sx) * 0.22, rad * 0.36);
          runs.push({ y, x0: sx + (leftAtBg ? rad * bgInset : trim), x1: ex - (rightAtBg ? rad * bgInset : trim) });
        } else {
          const lx = leftAtBg ? sx + Math.min((ex - sx) * 0.28, rad * bgInset) : sx;
          const rx = rightAtBg ? ex - Math.min((ex - sx) * 0.28, rad * bgInset) : ex;
          if (rx >= lx + 0.5) runs.push({ y, x0: lx, x1: rx });
        }
      }
    }
  }
  if (!runs.length) return [];

  const usedRun = new Uint8Array(runs.length);
  const strokes = [];
  for (let i = 0; i < runs.length && strokes.length < maxSweeps; i++) {
    if (usedRun[i]) continue;
    usedRun[i] = 1;
    let cur = runs[i];
    const pts = [[cur.x0, cur.y], [cur.x1, cur.y]];
    let goRight = false;

    while (pts.length < 220) {
      let nextIdx = -1;
      for (let j = i + 1; j < runs.length; j++) {
        if (usedRun[j]) continue;
        const cand = runs[j];
        if (cand.y - cur.y > stepY + 1) break;
        if (cand.y > cur.y && cand.x0 <= cur.x1 + 3 && cand.x1 >= cur.x0 - 3) {
          nextIdx = j;
          break;
        }
      }
      if (nextIdx === -1) break;
      usedRun[nextIdx] = 1;
      cur = runs[nextIdx];
      if (goRight) pts.push([cur.x0, cur.y], [cur.x1, cur.y]);
      else pts.push([cur.x1, cur.y], [cur.x0, cur.y]);
      goRight = !goRight;
    }

    strokes.push({
      points: pts.map(([px, py]) => normPt(px, py, w, h)),
      style: "fill_sweep",
      pressureMode: "flat",
      curves: false,
    });
  }

  const fillPoint = area > 0
    ? normPt(sumX / area, sumY / area, w, h)
    : null;
  return strokes.length ? [{ brushSizePx: brushDiam, strokes, fillPoint }] : [];
}

/**
 * Flow-aligned painterly brushstroke generator (curved strokes marching along coherent
 * smooth `flowAngle` field instead of rigid horizontal stripes).
 */
function buildFlowPainterlyStrokes(maps, colorLabels, targetIdx, w, h, {
  gridStepPx = 8,
  maxSteps = 8,
  stepLenPx = 3.2,
  style = "glazing",
  opacity = 0.78,
  maxStrokes = 260,
  requireGradMin = 0,
  requireLumaMax = 256,
  requireLumaMin = -1,
} = {}) {
  const candidates = [];
  const step = Math.max(2, Math.round(gridStepPx));
  const used = new Uint8Array(w * h);

  for (let y = 2; y < h - 2; y += step) {
    for (let x = 2; x < w - 2; x += step) {
      const idx = y * w + x;
      if (!maps.fgMask[idx]) continue;
      if (targetIdx !== null && colorLabels[idx] !== targetIdx) continue;
      if (maps.gradMag[idx] < requireGradMin) continue;
      if (maps.gray[idx] > requireLumaMax || maps.gray[idx] < requireLumaMin) continue;
      candidates.push([x, y]);
    }
  }
  if (!candidates.length) return [];

  // Spread sampling deterministically if dense so strokes cover top-to-bottom evenly instead of stopping early.
  const stride = candidates.length > maxStrokes ? candidates.length / maxStrokes : 1;
  const strokes = [];

  for (let k = 0; k < candidates.length && strokes.length < maxStrokes; k += stride) {
    const [sx, sy] = candidates[Math.floor(k)];
    const sIdx = sy * w + sx;
    if (used[sIdx]) continue;

    // Bidirectional trace along smooth flow tangent for long centered organic brush sweep
    const traceHalf = (dirSign) => {
      const half = [];
      let cx = sx;
      let cy = sy;
      let prevAng = maps.flowAngle[sIdx] + (dirSign < 0 ? Math.PI : 0);
      for (let s = 0; s < maxSteps; s++) {
        const nx = cx + Math.cos(prevAng) * stepLenPx;
        const ny = cy + Math.sin(prevAng) * stepLenPx;
        const rx = Math.round(nx);
        const ry = Math.round(ny);
        if (rx < 1 || rx >= w - 1 || ry < 1 || ry >= h - 1) break;
        const nIdx = ry * w + rx;
        if (!maps.fgMask[nIdx]) break;
        if (targetIdx !== null && colorLabels[nIdx] !== targetIdx) {
          // Only allow minimal soft bleed across nearly matching adjacent tones
          const deDiff = deltaE76(
            [maps.labArr[sIdx * 3], maps.labArr[sIdx * 3 + 1], maps.labArr[sIdx * 3 + 2]],
            [maps.labArr[nIdx * 3], maps.labArr[nIdx * 3 + 1], maps.labArr[nIdx * 3 + 2]],
          );
          if (deDiff > 10) break;
        }
        let nextAng = maps.flowAngle[nIdx] + (dirSign < 0 ? Math.PI : 0);
        // Flip 180° seamlessly because tangent orientation is mod π
        if (Math.cos(nextAng - prevAng) < 0) nextAng += Math.PI;
        if (Math.cos(nextAng - prevAng) < 0.35) break;
        used[nIdx] = 1;
        half.push([nx, ny]);
        cx = nx;
        cy = ny;
        prevAng = nextAng;
      }
      return half;
    };

    const back = traceHalf(-1).reverse();
    const fwd = traceHalf(1);
    const full = [...back, [sx, sy], ...fwd];
    if (full.length < 2) {
      const ang = maps.flowAngle[sIdx];
      full.push([
        clamp(sx + Math.cos(ang) * stepLenPx, 1, w - 2),
        clamp(sy + Math.sin(ang) * stepLenPx, 1, h - 2),
      ]);
    }
    const simp = rdpSimplify(full, 0.9);
    strokes.push({
      points: simp.map(([px, py]) => normPt(px, py, w, h)),
      style,
      pressureMode: opacity >= 0.75 ? "flat" : "taper",
      curves: true,
    });
  }

  return orderPathsNearestNeighbor(strokes.map((s) => s.points)).map((p) => ({
    points: p,
    style,
    pressureMode: opacity >= 0.75 ? "flat" : "taper",
    curves: true,
  }));
}

/**
 * Evenly distributed oriented graphite strokes across full height/width without early cutoffs.
 */
function traceFullPencilHatch(maps, w, h, {
  minInk = 14,
  maxInk = 255,
  stepGrid = 4,
  maxSteps = 26,
  minLen = 3,
  minGrad = 8,
  style = "hatching",
  maxStrokes = 380,
  crossAngleOffsetRad = 0,
} = {}) {
  const seeds = [];
  for (let y = 3; y < h - 3; y += stepGrid) {
    for (let x = 3; x < w - 3; x += stepGrid) {
      const idx = y * w + x;
      const ink = Math.max(0, maps.localBg[idx] - maps.gray[idx]);
      if (ink < minInk || ink > maxInk) continue;
      if (maps.gradMag[idx] < minGrad) continue;
      seeds.push([x, y]);
    }
  }
  if (!seeds.length) return [];

  const stride = seeds.length > maxStrokes ? seeds.length / maxStrokes : 1;
  const used = new Uint8Array(w * h);
  const strokes = [];

  for (let k = 0; k < seeds.length && strokes.length < maxStrokes; k += stride) {
    const [x, y] = seeds[Math.floor(k)];
    const idx = y * w + x;
    if (used[idx]) continue;

    const pts = [[x, y]];
    let cx = x;
    let cy = y;
    let prevAngle = maps.flowAngle[idx] + crossAngleOffsetRad;
    for (let s = 0; s < maxSteps; s++) {
      const nx = cx + Math.cos(prevAngle) * 2.1;
      const ny = cy + Math.sin(prevAngle) * 2.1;
      const rx = Math.round(nx);
      const ry = Math.round(ny);
      if (rx < 1 || rx >= w - 1 || ry < 1 || ry >= h - 1) break;
      const nIdx = ry * w + rx;
      const ink = Math.max(0, maps.localBg[nIdx] - maps.gray[nIdx]);
      if (used[nIdx] || ink < minInk * 0.55 || ink > maxInk + 20) break;
      used[nIdx] = 1;
      pts.push([nx, ny]);
      cx = nx;
      cy = ny;
      let nextAng = maps.flowAngle[nIdx] + crossAngleOffsetRad;
      if (Math.cos(nextAng - prevAngle) < 0) nextAng += Math.PI;
      if (Math.cos(nextAng - prevAngle) < 0.28) break;
      prevAngle = nextAng;
    }
    if (pts.length >= minLen) {
      const simp = rdpSimplify(pts, 1.0);
      strokes.push({
        points: simp.map(([px, py]) => normPt(px, py, w, h)),
        style,
        curves: true,
      });
    }
  }
  return orderPathsNearestNeighbor(strokes.map((s) => s.points)).map((p) => ({ points: p, style, curves: true }));
}

function extractInteriorHighlights(maps, w, h) {
  const bin = new Uint8Array(w * h);
  for (let y = 5; y < h - 5; y++) {
    for (let x = 5; x < w - 5; x++) {
      const i = y * w + x;
      if (maps.gray[i] < 236 || maps.gradMag[i] <= 26 || maps.localMed[i] >= 122) continue;
      // Strict 4-direction dark enclosure check: only true enclosed specular catchlights (eye glints/bun shine), never hair-temple gaps
      let darkSurround = 0;
      for (const [dx, dy] of [[-4, 0], [4, 0], [0, -4], [0, 4]]) {
        const ni = (y + dy) * w + (x + dx);
        if (maps.fgMask[ni] && maps.gray[ni] < 140) darkSurround++;
      }
      if (darkSurround === 4) bin[i] = 1;
    }
  }
  return traceSkeletonToNormalizedPaths(zhangSuenThin(bin, w, h, 3), w, h, { minPx: 2, epsPx: 0.9 })
    .filter((p) => p.length <= 12);
}

function downsampleRgbaFast(rgba, srcW, srcH, maxDim = 480) {
  if (Math.max(srcW, srcH) <= maxDim) return { width: srcW, height: srcH, rgba };
  const scale = maxDim / Math.max(srcW, srcH);
  const dstW = Math.max(16, Math.round(srcW * scale));
  const dstH = Math.max(16, Math.round(srcH * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  const rx = srcW / dstW;
  const ry = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * ry);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.ceil((y + 1) * ry)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * rx);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.ceil((x + 1) * rx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let cnt = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let row = (sy * srcW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          r += rgba[row];
          g += rgba[row + 1];
          b += rgba[row + 2];
          a += rgba[row + 3];
          row += 4;
          cnt++;
        }
      }
      const di = (y * dstW + x) * 4;
      const inv = cnt > 0 ? 1 / cnt : 1;
      out[di] = Math.round(r * inv);
      out[di + 1] = Math.round(g * inv);
      out[di + 2] = Math.round(b * inv);
      out[di + 3] = Math.round(a * inv);
    }
  }
  return { width: dstW, height: dstH, rgba: out };
}

/**
 * Compile RGBA raster pixels into multi-layer human drawing plan across 3 styles.
 */
export function imageToDrawPlan(decoded, { mode = "auto", maxColors = 12, tightCrop = true, colorMaxDim = null, bucketFill = true } = {}) {
  const initialBg = detectBackground(decoded.rgba, decoded.width, decoded.height);
  const cropped = cropRgbaToSubject(decoded.rgba, decoded.width, decoded.height, initialBg, { tightCrop });
  const wFull = cropped.width;
  const hFull = cropped.height;
  const rgbaFull = cropped.rgba;
  // For painterly_glaze & pencil_hatch keep single crisp grid <= 520px when oversized so flow fields stay cohesive;
  // for cel_lineart keep FULL original resolution on sourceData + lineart while using `colorMaxDim` (default 720) for sweeps!
  const bgFull = detectBackground(rgbaFull, wFull, hFull);
  const fullMaps = extractAnalysisMaps(rgbaFull, wFull, hFull, bgFull);
  const prelimMode = mode === "auto" || !mode ? classifyMode(fullMaps, bgFull) : String(mode).toLowerCase();
  const effectiveColorMaxDim = Math.max(240, Number(colorMaxDim) || (prelimMode === "cel_lineart" ? 720 : 480));

  let w = wFull;
  let h = hFull;
  let rgba = rgbaFull;
  let bg = bgFull;
  let maps = fullMaps;
  if (prelimMode !== "cel_lineart" && Math.max(wFull, hFull) > Math.max(520, effectiveColorMaxDim)) {
    const ds = downsampleRgbaFast(rgbaFull, wFull, hFull, Math.max(520, effectiveColorMaxDim));
    w = ds.width;
    h = ds.height;
    rgba = ds.rgba;
    bg = detectBackground(rgba, w, h);
    maps = extractAnalysisMaps(rgba, w, h, bg);
  }
  const resolvedMode = prelimMode;
  const groups = [];
  const palette = [];

  if (resolvedMode === "pencil_hatch") {
    // 1) Separate crisp & subtle graphite strands/contours (soft hair locks, glasses rim, lashes)
    const pencilContourRaw = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const ink = Math.max(0, maps.localBg[i] - maps.gray[i]);
      const xdog = Math.max(0, maps.localMed[i] - maps.localSmall[i]);
      if (ink > 24 || (ink > 15 && maps.gradMag[i] > 26) || (xdog > 9.0 && ink > 10)) {
        pencilContourRaw[i] = 1;
      }
    }

    // 1a) Full-sheet continuous base paper wash preserving true paper tint (warm/cool paper vs neutral gray)
    const paperMask = new Uint8Array(w * h);
    const paperSamples = [];
    for (let i = 0; i < w * h; i++) {
      if (maps.gray[i] < 252) {
        paperMask[i] = 1;
        if (maps.gray[i] >= 180) {
          const j = i * 4;
          paperSamples.push([maps.gray[i], rgba[j], rgba[j + 1], rgba[j + 2]]);
        }
      }
    }
    paperSamples.sort((a, b) => a[0] - b[0]);
    let basePaperR = 216;
    let basePaperG = 214;
    let basePaperB = 210;
    if (paperSamples.length >= 8) {
      const lo = Math.floor(paperSamples.length * 0.4);
      const hi = Math.min(paperSamples.length, Math.floor(paperSamples.length * 0.72) + 1);
      let rs = 0;
      let gs = 0;
      let bs = 0;
      for (let k = lo; k < hi; k++) {
        rs += paperSamples[k][1];
        gs += paperSamples[k][2];
        bs += paperSamples[k][3];
      }
      const cnt = hi - lo;
      basePaperR = clamp(Math.round(rs / cnt), 185, 246);
      basePaperG = clamp(Math.round(gs / cnt), 185, 246);
      basePaperB = clamp(Math.round(bs / cnt), 185, 246);
    }
    const basePaperLum = Math.round(0.299 * basePaperR + 0.587 * basePaperG + 0.114 * basePaperB);
    const basePaperHex = rgbToHex(basePaperR, basePaperG, basePaperB);
    const baseBrush = 18;
    const baseStepY = 8;
    const baseStrokes = [];
    for (let y = Math.floor(baseBrush * 0.35); y < h; y += baseStepY) {
      let x = 0;
      while (x < w) {
        while (x < w && !paperMask[y * w + x]) x++;
        if (x >= w) break;
        const sx = x;
        while (x < w && paperMask[y * w + x]) x++;
        const ex = x - 1;
        if (ex - sx >= 2) {
          baseStrokes.push({
            points: [normPt(sx, y, w, h), normPt(ex, y, w, h)],
            style: "fill_sweep",
            pressureMode: "flat",
            curves: false,
          });
        }
      }
    }
    if (baseStrokes.length) {
      palette.push(basePaperHex);
      groups.push({
        groupId: `g${groups.length}`,
        phase: "shading",
        label: `Paper base undertone ${basePaperHex}`,
        toolHint: "pencil",
        color: basePaperHex,
        brushSizePx: baseBrush,
        opacity: 1.0,
        strokes: baseStrokes,
      });
    }

    // 1b) Preserve natural local shading tones (without heavy boxBlur(2) smearing micro hair/paper structure)
    const denoise1 = separableBoxBlur(maps.gray, w, h, 1);
    const shadeMask = new Uint8Array(w * h);
    const shadeLab = new Float32Array(w * h * 3);
    const shadeRgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const g = clamp(Math.round(maps.gradMag[i] > 28 ? maps.gray[i] : denoise1[i]), 0, 255);
      const j = i * 4;
      shadeRgba[j] = rgba[j];
      shadeRgba[j + 1] = rgba[j + 1];
      shadeRgba[j + 2] = rgba[j + 2];
      shadeRgba[j + 3] = 255;
      shadeLab[i * 3] = maps.labArr[i * 3];
      shadeLab[i * 3 + 1] = maps.labArr[i * 3 + 1];
      shadeLab[i * 3 + 2] = maps.labArr[i * 3 + 2];
      if (Math.abs(g - basePaperLum) >= 5 || g < basePaperLum - 5) shadeMask[i] = 1;
    }

    const qShade = quantizeLabColors(shadeRgba, shadeLab, shadeMask, w, h, clamp(Math.max(14, maxColors), 12, 18), 2.5);
    const shadeClusters = [...qShade.centroids]
      .filter((c) => c.count >= 35 && Math.abs(c.luma - basePaperLum) >= 5)
      .sort((a, b) => b.luma - a.luma);
    for (const c of shadeClusters) {
      const isLightWash = c.luma >= 180;
      const isMid = c.luma >= 115 && c.luma < 180;
      const tiers = buildUnifiedInsetSweepsForColor(qShade.labels, shadeMask, c.idx, w, h, {
        maxBrush: isLightWash ? 13.5 : isMid ? 5.6 : 3.4,
        minBrush: isLightWash ? 5.2 : isMid ? 2.2 : 1.5,
        maxSweeps: isLightWash ? 260 : isMid ? 340 : 400,
        minRunLen: isLightWash ? 3 : isMid ? 2 : 1,
        bgInset: 0.25,
      });
      for (const tier of tiers) {
        if (!palette.includes(c.hex)) palette.push(c.hex);
        groups.push({
          groupId: `g${groups.length}`,
          phase: "shading",
          label: `Graphite shade ${c.hex}`,
          toolHint: "pencil",
          color: c.hex,
          brushSizePx: tier.brushSizePx,
          opacity: isLightWash ? 0.90 : 0.95,
          strokes: tier.strokes,
        });
      }
    }

    // 2) Light directional graphite texture hatching
    const midHatch = traceFullPencilHatch(maps, w, h, {
      minInk: 32,
      maxInk: 255,
      stepGrid: 6,
      maxSteps: 28,
      minLen: 4,
      minGrad: 8,
      style: "hatching",
      maxStrokes: 100,
    });
    if (midHatch.length) {
      if (!palette.includes("#6a6a6a")) palette.push("#6a6a6a");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "shading",
        label: "Directional hair & shadow pencil hatching",
        toolHint: "pencil",
        color: "#6a6a6a",
        brushSizePx: 1.0,
        opacity: 0.18,
        strokes: midHatch,
      });
    }

    const crossHatch = traceFullPencilHatch(maps, w, h, {
      minInk: 72,
      maxInk: 255,
      stepGrid: 6,
      maxSteps: 24,
      minLen: 4,
      minGrad: 8,
      style: "hatching",
      maxStrokes: 70,
      crossAngleOffsetRad: 0.68,
    });
    if (crossHatch.length) {
      if (!palette.includes("#3d3d3d")) palette.push("#3d3d3d");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "shading",
        label: "Deep shadow cross-hatching",
        toolHint: "pencil",
        color: "#3d3d3d",
        brushSizePx: 0.95,
        opacity: 0.24,
        strokes: crossHatch,
      });
    }

    // 3) Dual-tone XDoG + Sobel contour tracing: soft graphite vs deep graphite accents
    const softContourRaw = new Uint8Array(w * h);
    const deepContourRaw = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (!pencilContourRaw[i]) continue;
      if (maps.gray[i] < 102 || maps.localBg[i] - maps.gray[i] > 68) deepContourRaw[i] = 1;
      else softContourRaw[i] = 1;
    }
    const softContours = traceSkeletonToNormalizedPaths(zhangSuenThin(softContourRaw, w, h, 7), w, h, {
      minPx: 3,
      epsPx: 0.85,
      minContinueDot: 0.25,
    });
    if (softContours.length) {
      palette.push("#6b6966");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "lineart",
        label: "Soft graphite sketch strokes",
        toolHint: "pencil",
        color: "#6b6966",
        brushSizePx: 0.9,
        opacity: 0.54,
        strokes: softContours.map((p) => ({ points: p, style: "lineart" })),
      });
    }
    const deepContours = traceSkeletonToNormalizedPaths(zhangSuenThin(deepContourRaw, w, h, 7), w, h, {
      minPx: 3,
      epsPx: 0.8,
      minContinueDot: 0.25,
    });
    if (deepContours.length) {
      palette.push("#232220");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "lineart",
        label: "Deep graphite accents (glasses, eyes, long hair locks)",
        toolHint: "pencil",
        color: "#232220",
        brushSizePx: 0.95,
        opacity: 0.88,
        strokes: deepContours.map((p) => ({ points: p, style: "lineart" })),
      });
    }

    // 4) Compact closed-loop tonal + detail residual passes (stepY=1 prevents odd-row striping)
    const simRgba = splatGroupsToRgba(groups, w, h, [255, 255, 255]);
    for (const cfg of [
      { deltaThresh: 4.5, maxColors: 10, minDeltaE: 1.8, brushSizePx: 2.3, opacity: 0.90, maxStrokesPerColor: 60, stepY: 1, minSsdGain: 260 },
      { deltaThresh: 3.6, maxColors: 12, minDeltaE: 1.5, brushSizePx: 1.25, opacity: 0.92, maxStrokesPerColor: 65, stepY: 1, minSsdGain: 185 },
    ]) {
      const residual = buildClosedLoopResidualGlaze(rgba, maps.labArr, simRgba, paperMask, w, h, {
        ...cfg,
        toolHint: "pencil",
        existingCount: groups.length,
        allowOutsideFg: true,
      });
      for (const rg of residual) {
        if (!palette.includes(rg.color)) palette.push(rg.color);
        groups.push(rg);
      }
    }
  } else if (resolvedMode === "painterly_glaze") {
    const notNearBgWhite = (c) => !(bg.luma > 235 && c.luma > 250 && c.sat < 0.04);

    // Pass 0: Broad underpainting wash on 2px-eroded interior mask (`8` colors, `3.2..6.5px`) so interior never cracks while outer edges stay crisp!
    const baseMask = new Uint8Array(w * h);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        let allFg = true;
        for (let dy = -2; dy <= 2 && allFg; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (!maps.fgMask[(y + dy) * w + (x + dx)]) {
              allFg = false;
              break;
            }
          }
        }
        if (allFg) baseMask[y * w + x] = 1;
      }
    }
    const blurRgba = new Uint8Array(w * h * 4);
    const blurLab = new Float32Array(w * h * 3);
    for (let ch = 0; ch < 3; ch++) {
      const plane = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) plane[i] = rgba[i * 4 + ch];
      const sm = separableBoxBlur(plane, w, h, 1);
      for (let i = 0; i < w * h; i++) blurRgba[i * 4 + ch] = clamp(Math.round(sm[i]), 0, 255);
    }
    for (let i = 0; i < w * h; i++) {
      blurRgba[i * 4 + 3] = rgba[i * 4 + 3];
      const lab = rgbToLab(blurRgba[i * 4], blurRgba[i * 4 + 1], blurRgba[i * 4 + 2]);
      blurLab[i * 3] = lab[0];
      blurLab[i * 3 + 1] = lab[1];
      blurLab[i * 3 + 2] = lab[2];
    }
    const baseRaw = quantizeLabColors(blurRgba, blurLab, baseMask, w, h, 8, 6.5);
    for (const c of baseRaw.centroids.filter(notNearBgWhite)) {
      const tiers = buildUnifiedInsetSweepsForColor(baseRaw.labels, baseMask, c.idx, w, h, {
        maxBrush: 10.5,
        minBrush: 4.5,
        maxSweeps: 160,
        minRunLen: 3,
      });
      if (!tiers.length) continue;
      if (!palette.includes(c.hex)) palette.push(c.hex);
      for (const tier of tiers) {
        groups.push({
          groupId: `g${groups.length}`,
          phase: "base_fill",
          label: `Underpainting wash ${c.hex}`,
          toolHint: "brush",
          color: c.hex,
          brushSizePx: tier.brushSizePx,
          opacity: 1,
          fillPoint: tier.fillPoint,
          strokes: tier.strokes,
        });
      }
    }

    // Pass 1: Partitioned clean-edge fine color layer
    const neutralMask = new Uint8Array(w * h);
    const chromaMask = new Uint8Array(w * h);
    let neutralCount = 0;
    let chromaCount = 0;
    for (let i = 0; i < w * h; i++) {
      if (!maps.fgMask[i]) continue;
      const j4 = i * 4;
      if (rgbSaturation(rgba[j4], rgba[j4 + 1], rgba[j4 + 2]) < 0.14) {
        neutralMask[i] = 1;
        neutralCount++;
      } else {
        chromaMask[i] = 1;
        chromaCount++;
      }
    }
    let fineLabels;
    let fineCentroids;
    if (neutralCount >= 64 && chromaCount >= 64) {
      const neutralRaw = quantizeLabColors(rgba, maps.labArr, neutralMask, w, h, 12, 1.8);
      const chromaRaw = quantizeLabColors(rgba, maps.labArr, chromaMask, w, h, 36, 1.4);
      const chromaOffset =
        neutralRaw.centroids.length > 0 ? Math.max(...neutralRaw.centroids.map((c) => c.idx)) + 1 : 0;
      fineLabels = new Int16Array(w * h).fill(-1);
      for (let i = 0; i < w * h; i++) {
        if (neutralMask[i]) fineLabels[i] = neutralRaw.labels[i];
        else if (chromaMask[i] && chromaRaw.labels[i] >= 0) fineLabels[i] = chromaRaw.labels[i] + chromaOffset;
      }
      fineCentroids = [
        ...neutralRaw.centroids,
        ...chromaRaw.centroids.map((c) => ({ ...c, idx: c.idx + chromaOffset })),
      ]
        .filter(notNearBgWhite)
        .sort((a, b) => b.count - a.count);
    } else {
      const numColors = clamp(Math.max(36, maxColors), 32, 48);
      const fineRaw = quantizeLabColors(rgba, maps.labArr, maps.fgMask, w, h, numColors, 1.6);
      fineLabels = fineRaw.labels;
      fineCentroids = fineRaw.centroids.filter(notNearBgWhite);
    }
    const maxB = clamp(Math.round(Math.min(w, h) * 0.011), 2.4, 3.2);
    for (const c of fineCentroids) {
      const tiers = buildUnifiedInsetSweepsForColor(fineLabels, maps.fgMask, c.idx, w, h, {
        maxBrush: maxB,
        minBrush: 1.4,
        maxSweeps: 580,
        minRunLen: 1,
        bgInset: 0.25,
      });
      if (!tiers.length) continue;
      if (!palette.includes(c.hex)) palette.push(c.hex);
      for (let ti = 0; ti < tiers.length; ti++) {
        const tier = tiers[ti];
        groups.push({
          groupId: `g${groups.length}`,
          phase: "base_fill",
          label: `Base glaze ${c.hex}${ti ? " fine" : ""}`,
          toolHint: "brush",
          color: c.hex,
          brushSizePx: tier.brushSizePx,
          opacity: 1,
          fillPoint: ti === 0 ? tier.fillPoint : null,
          strokes: tier.strokes,
        });
      }
    }

    // Pass 2: Minimal soft blend glaze touchup
    const medDiam = clamp(Math.round(Math.min(w, h) * 0.011 * 10) / 10, 1.8, 2.4);
    for (const c of fineCentroids.filter((x) => x.luma > 55 && x.luma < 220).slice(0, 1)) {
      const strokes = buildFlowPainterlyStrokes(maps, fineLabels, c.idx, w, h, {
        gridStepPx: 11,
        maxSteps: 4,
        stepLenPx: 2.0,
        style: "glazing",
        opacity: 0.16,
        maxStrokes: 3,
      });
      if (!strokes.length) continue;
      groups.push({
        groupId: `g${groups.length}`,
        phase: "shading",
        label: `Flow blend glaze ${c.hex}`,
        toolHint: "blend",
        color: c.hex,
        brushSizePx: medDiam,
        opacity: 0.22,
        strokes,
      });
    }

    // Pass 3: Local-color crisp details at sharp feature ridges (eyes, lashes, iris, lips)
    const ridgeBin = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (maps.fgMask[i] && maps.gradMag[i] > 46 && (maps.localMed[i] - maps.gray[i] > 18 || maps.gray[i] < 46)) {
        ridgeBin[i] = 1;
      }
    }
    const ridgePaths = traceSkeletonToNormalizedPaths(zhangSuenThin(ridgeBin, w, h, 4), w, h, { minPx: 3, epsPx: 0.8 });
    if (ridgePaths.length) {
      const byColor = new Map();
      for (const pts of ridgePaths) {
        const mid = pts[Math.floor(pts.length / 2)];
        const mx = clamp(Math.round(mid[0] * w), 0, w - 1);
        const my = clamp(Math.round(mid[1] * h), 0, h - 1);
        const li = fineLabels[my * w + mx];
        const cent = fineCentroids.find((c) => c.idx === li) ?? fineCentroids[0];
        const hex = cent?.hex ?? "#221830";
        if (!byColor.has(hex)) byColor.set(hex, []);
        byColor.get(hex).push(pts);
      }
      for (const [hex, paths] of [...byColor.entries()].slice(0, 10)) {
        if (!palette.includes(hex)) palette.push(hex);
        groups.push({
          groupId: `g${groups.length}`,
          phase: "lineart",
          label: `Localized detail ridges ${hex}`,
          toolHint: "brush",
          color: hex,
          brushSizePx: 1.25,
          opacity: 0.92,
          strokes: paths.map((p) => ({ points: p, style: "lineart" })),
        });
      }
    }

    // Pass 4: Specular highlights
    const hlPaths = extractInteriorHighlights(maps, w, h);
    if (hlPaths.length) {
      palette.push("#fff9f5");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "highlights",
        label: "Specular catchlights & rim glow",
        toolHint: "brush",
        color: "#fff9f5",
        brushSizePx: 1.4,
        opacity: 0.94,
        strokes: hlPaths.map((p) => ({ points: p, style: "lineart" })),
      });
    }

    // Pass 5: Self-simulated multi-scale closed-loop residual splatting pyramid (error-weighted clusters)
    const simRgba = splatGroupsToRgba(groups, w, h, [255, 255, 255]);
    for (const cfg of [
      { deltaThresh: 4.8, maxColors: 28, minDeltaE: 1.3, brushSizePx: 2.1, opacity: 0.92, maxStrokesPerColor: 160, stepY: 1, allowWhiteCleanup: false, minSsdGain: 120 },
      { deltaThresh: 3.4, maxColors: 32, minDeltaE: 1.2, brushSizePx: 1.25, opacity: 0.92, maxStrokesPerColor: 180, stepY: 1, allowWhiteCleanup: true, minSsdGain: 95 },
    ]) {
      const residual = buildClosedLoopResidualGlaze(rgba, maps.labArr, simRgba, maps.fgMask, w, h, {
        ...cfg,
        toolHint: "brush",
        existingCount: groups.length,
        allowOutsideFg: true,
      });
      for (const rg of residual) {
        if (!palette.includes(rg.color)) palette.push(rg.color);
        groups.push(rg);
      }
    }
  } else {
    // Cel-Lineart v4: Full-res bridged 1px fineliner + watertight Bucket Fill + 76%-overlap sweeps + line-guarded residual
    const rawLineHi = new Uint8Array(wFull * hFull);
    for (let i = 0; i < wFull * hFull; i++) {
      if (!fullMaps.fgMask[i]) continue;
      const sat = rgbSaturation(rgbaFull[i * 4], rgbaFull[i * 4 + 1], rgbaFull[i * 4 + 2]);
      if (sat >= 0.34 && fullMaps.gray[i] >= 48) continue;
      const darkerThanLocal = fullMaps.localMed[i] - fullMaps.gray[i] > 18 && fullMaps.gray[i] < 142;
      const strongDarkEdge = fullMaps.gradMag[i] > 36 && fullMaps.gray[i] < 155 && sat < 0.34;
      const veryDark = fullMaps.gray[i] < 60 && sat < 0.36;
      if (darkerThanLocal || strongDarkEdge || veryDark) {
        rawLineHi[i] = 1;
      }
    }

    const darkFillHi = new Uint8Array(wFull * hFull);
    const lineBinHi = new Uint8Array(wFull * hFull);
    for (let y = 2; y < hFull - 2; y++) {
      for (let x = 2; x < wFull - 2; x++) {
        const i = y * wFull + x;
        if (!rawLineHi[i]) continue;
        let allDarkNeighbors = true;
        if (fullMaps.gray[i] >= 84 || fullMaps.gradMag[i] > 56) {
          allDarkNeighbors = false;
        } else {
          for (let dy = -2; dy <= 2 && allDarkNeighbors; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (fullMaps.gray[(y + dy) * wFull + (x + dx)] >= 108) {
                allDarkNeighbors = false;
                break;
              }
            }
          }
        }
        if (allDarkNeighbors) darkFillHi[i] = 1;
        else lineBinHi[i] = 1;
      }
    }

    // Build high-res color grid (`effectiveColorMaxDim`, default 720px for cel_lineart)
    const dsC = Math.max(wFull, hFull) > effectiveColorMaxDim
      ? downsampleRgbaFast(rgbaFull, wFull, hFull, effectiveColorMaxDim)
      : { width: wFull, height: hFull, rgba: rgbaFull };
    const wC = dsC.width;
    const hC = dsC.height;
    const rgbaC = dsC.rgba;
    const bgC = wC === wFull && hC === hFull ? bgFull : detectBackground(rgbaC, wC, hC);
    const mapsC = wC === wFull && hC === hFull ? fullMaps : extractAnalysisMaps(rgbaC, wC, hC, bgC);

    const lineMaskC = new Uint8Array(wC * hC);
    const darkFillC = new Uint8Array(wC * hC);
    const lineGuardC = new Uint8Array(wC * hC);
    for (let yc = 0; yc < hC; yc++) {
      const yf0 = Math.floor((yc * hFull) / hC);
      const yf1 = Math.max(yf0 + 1, Math.ceil(((yc + 1) * hFull) / hC));
      for (let xc = 0; xc < wC; xc++) {
        const xf0 = Math.floor((xc * wFull) / wC);
        const xf1 = Math.max(xf0 + 1, Math.ceil(((xc + 1) * wFull) / wC));
        let hasLine = false;
        let hasDark = false;
        for (let yf = yf0; yf < yf1 && !hasLine; yf++) {
          for (let xf = xf0; xf < xf1; xf++) {
            const fi = yf * wFull + xf;
            if (lineBinHi[fi]) hasLine = true;
            if (darkFillHi[fi]) hasDark = true;
          }
        }
        const ci = yc * wC + xc;
        if (hasLine) {
          lineMaskC[ci] = 1;
          // 1px core guard only (never 5x5 moat!) when not inside solid dark fill
          if (!hasDark) lineGuardC[ci] = 1;
        }
        if (hasDark) darkFillC[ci] = 1;
      }
    }

    const cleanFgMaskC = new Uint8Array(mapsC.fgMask);
    const fillMaskC = new Uint8Array(wC * hC);
    for (let y = 1; y < hC - 1; y++) {
      for (let x = 1; x < wC - 1; x++) {
        const i = y * wC + x;
        if (!mapsC.fgMask[i]) continue;
        let nearBg = false;
        let nearDark = false;
        for (let dy = -1; dy <= 1 && (!nearBg || !nearDark); dy++) {
          const ny = clamp(y + dy, 0, hC - 1);
          for (let dx = -1; dx <= 1; dx++) {
            const nx = clamp(x + dx, 0, wC - 1);
            const ni = ny * wC + nx;
            if (!mapsC.fgMask[ni]) nearBg = true;
            if (mapsC.gray[ni] < 110) nearDark = true;
          }
        }
        const sat = rgbSaturation(rgbaC[i * 4], rgbaC[i * 4 + 1], rgbaC[i * 4 + 2]);
        const isOuterHalo = nearBg && nearDark && !darkFillC[i] && mapsC.gray[i] > 218 && sat < 0.14;
        if (isOuterHalo) {
          cleanFgMaskC[i] = 0;
          continue;
        }
        if (!lineMaskC[i] || darkFillC[i]) fillMaskC[i] = 1;
      }
    }

    const q = quantizeLabColors(rgbaC, mapsC.labArr, fillMaskC, wC, hC, clamp(Math.max(28, maxColors), 24, 36), 3.4);
    // LineFiller-style color trapping: extend interior flat color labels 2px beneath lineart pixels to eliminate white moats
    const trappedLabels = bleedLabelsUnderInk(q.labels, lineMaskC, cleanFgMaskC, wC, hC, 2);
    const sortedCentroids = [...q.centroids].sort((a, b) => {
      const aAccent = a.sat >= 0.30 && a.count < mapsC.fgCount * 0.08 ? 1 : 0;
      const bAccent = b.sat >= 0.30 && b.count < mapsC.fgCount * 0.08 ? 1 : 0;
      if (aAccent !== bAccent) return aAccent - bAccent;
      return b.count - a.count;
    });

    const distHi = computeDistanceToBackground(lineBinHi, wFull, hFull);
    const skelHi = bridgeSkeletonGaps(zhangSuenThin(lineBinHi, wFull, hFull, 5), wFull, hFull, 3);
    const rawChains = traceAndStitchSkeleton(skelHi, wFull, hFull, {
      minPx: 2,
      minContinueDot: 0.20,
      stitchMaxDist: 4.5,
      stitchMinCos: 0.72,
      distField: distHi,
    });
    // Recover tiny isolated glyph/detail blobs (`gay sec 9 uy`, eye flecks) dropped if single-pixel after thinning
    const coveredSkel = new Uint8Array(wFull * hFull);
    for (const ch of rawChains) {
      for (const [px, py] of ch) {
        const rx = clamp(Math.round(px), 0, wFull - 1);
        const ry = clamp(Math.round(py), 0, hFull - 1);
        for (let dy = -2; dy <= 2; dy++) {
          const ny = clamp(ry + dy, 0, hFull - 1);
          for (let dx = -2; dx <= 2; dx++) {
            coveredSkel[ny * wFull + clamp(rx + dx, 0, wFull - 1)] = 1;
          }
        }
      }
    }
    const microSeen = new Uint8Array(wFull * hFull);
    for (let y = 1; y < hFull - 1; y++) {
      for (let x = 1; x < wFull - 1; x++) {
        const si = y * wFull + x;
        if (!lineBinHi[si] || coveredSkel[si] || microSeen[si]) continue;
        const comp = [[x, y]];
        microSeen[si] = 1;
        for (let head = 0; head < comp.length && comp.length < 40; head++) {
          const [cx, cy] = comp[head];
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= hFull) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= wFull) continue;
              const ni = ny * wFull + nx;
              if (lineBinHi[ni] && !coveredSkel[ni] && !microSeen[ni]) {
                microSeen[ni] = 1;
                comp.push([nx, ny]);
              }
            }
          }
        }
        if (comp.length >= 2) {
          comp.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          rawChains.push(comp);
        }
      }
    }

    const round5 = (v) => Math.round(v * 100000) / 100000;
    const orderedChains = orderPathsNearestNeighbor(rawChains);
    const lineStrokes = [];
    const linePaths = [];
    for (const ch of orderedChains) {
      if (ch.length < 2) continue;
      let totalLen = 0;
      for (let i = 1; i < ch.length; i++) {
        totalLen += Math.hypot(ch[i][0] - ch[i - 1][0], ch[i][1] - ch[i - 1][1]);
      }
      const isMicro = totalLen <= 22;
      const fitted = fitCubicBeziers(ch, { maxErrorPx: isMicro ? 0.35 : 0.55, cornerAngleDeg: 118 });
      const normPts = ch.map(([px, py]) => normPt(px, py, wFull, hFull));
      linePaths.push(normPts);
      if (fitted && fitted.bezier.length > 0) {
        lineStrokes.push({
          from: [round5((fitted.from[0] + 0.5) / wFull), round5((fitted.from[1] + 0.5) / hFull)],
          bezier: fitted.bezier.map((s) => ({
            cp1x: round5((s.cp1x + 0.5) / wFull),
            cp1y: round5((s.cp1y + 0.5) / hFull),
            cp2x: round5((s.cp2x + 0.5) / wFull),
            cp2y: round5((s.cp2y + 0.5) / hFull),
            x: round5((s.x + 0.5) / wFull),
            y: round5((s.y + 0.5) / hFull),
          })),
          style: "lineart",
          ...(isMicro ? { spacingPx: 1.0 } : {}),
        });
      } else {
        lineStrokes.push({ points: normPts, style: "lineart", ...(isMicro ? { spacingPx: 1.0 } : {}) });
      }
    }
    const lineBrushCanvas = clamp(Math.round(Math.min(wFull, hFull) * 0.0022 * 10) / 10, 1.0, 1.35);

    // Build conservative `inkBarrier` directly from the ACTUAL rasterized `linePaths` strokes (not thin noise)
    const inkBarrier = new Uint8Array(wC * hC);
    if (lineStrokes.length > 0) {
      const inkCanvas = new Uint8Array(wC * hC * 4).fill(255);
      for (const st of lineStrokes) {
        splatStrokeIntoRgba(inkCanvas, wC, hC, st, [20, 20, 20], 1, 0.7);
      }
      for (let i = 0; i < wC * hC; i++) {
        if (inkCanvas[i * 4] < 200) inkBarrier[i] = 1;
      }
    }

    const bucketCovered = new Uint8Array(wC * hC);
    const bucketGroups = [];
    if (bucketFill && lineStrokes.length > 0) {
      const compVisited = new Uint8Array(wC * hC);
      for (const c of sortedCentroids) {
        if (c.luma < 72) continue; // skip dark hair/black clusters that lack external ink loops
        for (let y = 2; y < hC - 2; y += 2) {
          for (let x = 2; x < wC - 2; x += 2) {
            const startIdx = y * wC + x;
            if (compVisited[startIdx] || trappedLabels[startIdx] !== c.idx || inkBarrier[startIdx] || !cleanFgMaskC[startIdx]) continue;
            // Collect connected component of this quantized color
            const comp = [startIdx];
            compVisited[startIdx] = 1;
            for (let head = 0; head < comp.length; head++) {
              const cur = comp[head];
              const cx = cur % wC;
              const cy = (cur - cx) / wC;
              const nbs = [];
              if (cx > 0) nbs.push(cur - 1);
              if (cx + 1 < wC) nbs.push(cur + 1);
              if (cy > 0) nbs.push(cur - wC);
              if (cy + 1 < hC) nbs.push(cur + wC);
              for (const ni of nbs) {
                if (!compVisited[ni] && trappedLabels[ni] === c.idx && !inkBarrier[ni] && cleanFgMaskC[ni]) {
                  compVisited[ni] = 1;
                  comp.push(ni);
                }
              }
            }
            if (comp.length < 180) continue;

            // Pick a safe interior pixel far from inkBarrier / boundaries
            let bestSeed = -1;
            let bestClearance = -1;
            const stride = Math.max(1, Math.floor(comp.length / 80));
            for (let k = 0; k < comp.length; k += stride) {
              const idx = comp[k];
              const px = idx % wC;
              const py = (idx - px) / wC;
              let minD = 999;
              for (let r = 1; r <= 7; r++) {
                const touchesEdge = px - r < 0 || px + r >= wC || py - r < 0 || py + r >= hC;
                if (
                  touchesEdge ||
                  inkBarrier[py * wC + (px - r)] || inkBarrier[py * wC + (px + r)] ||
                  inkBarrier[(py - r) * wC + px] || inkBarrier[(py + r) * wC + px] ||
                  trappedLabels[py * wC + (px - r)] !== c.idx || trappedLabels[py * wC + (px + r)] !== c.idx ||
                  trappedLabels[(py - r) * wC + px] !== c.idx || trappedLabels[(py + r) * wC + px] !== c.idx
                ) {
                  minD = r;
                  break;
                }
              }
              if (minD > bestClearance) {
                bestClearance = minD;
                bestSeed = idx;
              }
            }
            if (bestSeed < 0 || bestClearance < 4) continue;

            // Verify 8-connected watertight containment against ACTUAL `lineStrokes` barrier!
            const floodSeen = new Uint8Array(wC * hC);
            const fq = [bestSeed];
            floodSeen[bestSeed] = 1;
            let leakedToBg = false;
            let sameColorCount = 0;
            for (let head = 0; head < fq.length; head++) {
              const cur = fq[head];
              if (!cleanFgMaskC[cur]) {
                leakedToBg = true;
                break;
              }
              const lj = cur * 3;
              if (trappedLabels[cur] === c.idx || deltaE76(c.lab, [mapsC.labArr[lj], mapsC.labArr[lj + 1], mapsC.labArr[lj + 2]]) <= 14) {
                sameColorCount++;
              }
              const cx = cur % wC;
              const cy = (cur - cx) / wC;
              for (let dy = -1; dy <= 1 && !leakedToBg; dy++) {
                const ny = cy + dy;
                if (ny < 0 || ny >= hC) continue;
                for (let dx = -1; dx <= 1; dx++) {
                  if (!dx && !dy) continue;
                  const nx = cx + dx;
                  if (nx < 0 || nx >= wC) continue;
                  const ni = ny * wC + nx;
                  if (!floodSeen[ni] && !inkBarrier[ni]) {
                    floodSeen[ni] = 1;
                    fq.push(ni);
                  }
                }
              }
              if (fq.length > wC * hC * 0.45) { leakedToBg = true; break; }
            }
            if (leakedToBg || fq.length < 140 || sameColorCount / fq.length < 0.88) continue;

            // Precompute fallback dense sweeps in case live Paint Bucket encounters a 1px web anti-alias leak
            const fbLabels = new Int16Array(wC * hC).fill(-1);
            for (const fi of fq) fbLabels[fi] = c.idx;
            const fbTiers = buildUnifiedInsetSweepsForColor(fbLabels, cleanFgMaskC, c.idx, wC, hC, {
              maxBrush: 8.5,
              minBrush: 2.6,
              maxSweeps: 500,
              minRunLen: 2,
              bgInset: 0.25,
            });
            for (const fi of fq) bucketCovered[fi] = 1;
            const bx = bestSeed % wC;
            const by = (bestSeed - bx) / wC;
            const pt = normPt(bx, by, wC, hC);
            if (!palette.includes(c.hex)) palette.push(c.hex);
            bucketGroups.push({
              groupId: "",
              phase: "base_fill",
              label: `Bucket fill ${c.hex}`,
              toolHint: "bucket",
              color: c.hex,
              brushSizePx: 1,
              brushSpace: "canvas",
              opacity: 1,
              fillPoint: pt,
              strokes: [{ points: [pt], style: "fill_sweep", pressureMode: "flat", curves: false }],
              ...(fbTiers.length ? {
                fallbackBrushSizePx: fbTiers[0].brushSizePx,
                fallbackStrokes: fbTiers.flatMap((t) => t.strokes),
              } : {}),
            });
          }
        }
      }
    }

    // Step 1 (when buckets exist): lay down solid 2px watertight dark lineart barrier FIRST so Kleki Paint Bucket (Dung sai 20) never leaks
    if (bucketGroups.length > 0 && lineStrokes.length > 0) {
      palette.push("#1a100c");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "lineart",
        label: "Initial watertight lineart barrier (solid ink)",
        toolHint: "brush",
        color: "#1a100c",
        brushSizePx: Math.max(2.0, lineBrushCanvas * 1.65),
        brushSpace: "canvas",
        opacity: 1,
        strokes: lineStrokes,
      });
      for (const bg of bucketGroups) {
        bg.groupId = `g${groups.length}`;
        groups.push(bg);
      }
    }

    // Step 2: Color-trapped overlapped sweeps for open regions & un-bucketed colors (extends 2px under ink -> 0 white moat!)
    const unbucketedLabels = new Int16Array(trappedLabels);
    for (let i = 0; i < wC * hC; i++) {
      if (bucketCovered[i]) unbucketedLabels[i] = -1;
    }
    const maxB = clamp(Math.round(Math.min(wC, hC) * 0.032), 6.0, 11.0);
    for (const c of sortedCentroids) {
      const isLargeFlat = c.count >= wC * hC * 0.015;
      const tiers = buildUnifiedInsetSweepsForColor(unbucketedLabels, cleanFgMaskC, c.idx, wC, hC, {
        maxBrush: isLargeFlat ? maxB : Math.min(maxB, 6.4),
        minBrush: isLargeFlat ? 2.4 : 1.75,
        maxSweeps: isLargeFlat ? 850 : 540,
        minRunLen: isLargeFlat ? 2 : 1,
        bgInset: 0.20,
      });
      if (!tiers.length) continue;
      if (!palette.includes(c.hex)) palette.push(c.hex);
      for (let ti = 0; ti < tiers.length; ti++) {
        const tier = tiers[ti];
        groups.push({
          groupId: `g${groups.length}`,
          phase: "base_fill",
          label: `Base color ${c.hex}${ti ? " fine" : ""}`,
          toolHint: "brush",
          color: c.hex,
          brushSizePx: tier.brushSizePx,
          opacity: 1,
          fillPoint: ti === 0 ? tier.fillPoint : null,
          strokes: tier.strokes,
        });
      }
    }

    // Step 3: Tight-guarded residual closure (1px core lineGuard only on preInk, compact high-impact patches)
    const simRgbaC = splatGroupsToRgba(groups, wC, hC, [255, 255, 255], { width: wC, height: hC });
    const preInk = buildClosedLoopResidualGlaze(rgbaC, mapsC.labArr, simRgbaC, cleanFgMaskC, wC, hC, {
      deltaThresh: 7.4,
      maxColors: 12,
      minDeltaE: 2.2,
      brushSizePx: 1.75,
      opacity: 0.96,
      maxStrokesPerColor: 130,
      toolHint: "brush",
      existingCount: groups.length,
      allowOutsideFg: false,
      excludeMask: lineGuardC,
      minSsdGain: 120,
    });
    for (const rg of preInk) {
      if (!palette.includes(rg.color)) palette.push(rg.color);
      groups.push(rg);
    }

    const postInk = buildClosedLoopResidualGlaze(rgbaC, mapsC.labArr, simRgbaC, cleanFgMaskC, wC, hC, {
      deltaThresh: 6.8,
      maxColors: 12,
      minDeltaE: 2.0,
      brushSizePx: 1.25,
      opacity: 0.96,
      maxStrokesPerColor: 100,
      toolHint: "brush",
      existingCount: groups.length,
      allowOutsideFg: true,
      allowWhiteCleanup: true,
      excludeMask: lineGuardC,
      minSsdGain: 110,
    });
    for (const rg of postInk) {
      if (!palette.includes(rg.color)) palette.push(rg.color);
      groups.push(rg);
    }

    // Step 4 (FINAL TOP LAYER): Razor-sharp 1px Bezier fineliner outlines + catchlights drawn cleanly LAST over fills!
    if (lineStrokes.length) {
      if (!palette.includes("#1a100c")) palette.push("#1a100c");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "lineart",
        label: "Final crisp 1px fineliner lineart",
        toolHint: "brush",
        color: "#1a100c",
        brushSizePx: lineBrushCanvas,
        brushSpace: "canvas",
        opacity: 1,
        strokes: lineStrokes,
      });
    }

    const hlPaths = extractInteriorHighlights(fullMaps, wFull, hFull);
    if (hlPaths.length) {
      palette.push("#ffffff");
      groups.push({
        groupId: `g${groups.length}`,
        phase: "highlights",
        label: "Eye catchlights & shine accents",
        toolHint: "brush",
        color: "#ffffff",
        brushSizePx: 1.0,
        brushSpace: "canvas",
        opacity: 0.96,
        strokes: hlPaths.map((p) => ({ points: p, style: "lineart" })),
      });
    }
  }

  const outW = resolvedMode === "cel_lineart" ? wFull : w;
  const outH = resolvedMode === "cel_lineart" ? hFull : h;
  const outRgba = resolvedMode === "cel_lineart" ? rgbaFull : rgba;
  const outBg = resolvedMode === "cel_lineart" ? bgFull : bg;
  return {
    mode: resolvedMode,
    aspectRatio: Math.round((outW / Math.max(1, outH)) * 1000) / 1000,
    analyzedSize: { width: outW, height: outH },
    cropBox: cropped.cropBox,
    sourceData: { width: outW, height: outH, rgba: outRgba, bg: outBg },
    palette,
    groups,
  };
}
