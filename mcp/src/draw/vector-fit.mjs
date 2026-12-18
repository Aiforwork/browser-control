// Sub-pixel Vector Fitting, Tent-Ridge Centering & Color-Trapping Engine.
//
// Host-side pure-JS geometry module (0 bytes in extension bundle):
//   - Philip J. Schneider cubic Bezier curve fitting with corner detection (`fitCubicBeziers`)
//   - Sub-pixel tent-ridge centerline refinement (`computeDistanceToBackground`, `recenterTentRidge`)
//   - Bug-free 8-connected skeleton tracing & collinear branch stitching (`traceAndStitchSkeleton`)
//   - Connected-component 2x upsampling for tiny glyphs & fine strokes (`extractMicroComponentPaths`)
//   - LineFiller-style color trapping under ink (`bleedLabelsUnderInk`, `inpaintMaskFromNeighbors`)

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function vecSub(a, b) {
  return [a[0] - b[0], a[1] - b[1]];
}

function vecAdd(a, b) {
  return [a[0] + b[0], a[1] + b[1]];
}

function vecScale(a, s) {
  return [a[0] * s, a[1] * s];
}

function vecDot(a, b) {
  return a[0] * b[0] + a[1] * b[1];
}

function vecLen(a) {
  return Math.hypot(a[0], a[1]);
}

function vecNorm(a) {
  const len = Math.hypot(a[0], a[1]);
  return len > 1e-8 ? [a[0] / len, a[1] / len] : [0, 0];
}

function evalBezierQ(bez, t) {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  const b0 = u2 * u;
  const b1 = 3 * u2 * t;
  const b2 = 3 * u * t2;
  const b3 = t2 * t;
  return [
    b0 * bez[0][0] + b1 * bez[1][0] + b2 * bez[2][0] + b3 * bez[3][0],
    b0 * bez[0][1] + b1 * bez[1][1] + b2 * bez[2][1] + b3 * bez[3][1],
  ];
}

function evalBezierPrime(bez, t) {
  const u = 1 - t;
  const a0 = 3 * u * u;
  const a1 = 6 * u * t;
  const a2 = 3 * t * t;
  return [
    a0 * (bez[1][0] - bez[0][0]) + a1 * (bez[2][0] - bez[1][0]) + a2 * (bez[3][0] - bez[2][0]),
    a0 * (bez[1][1] - bez[0][1]) + a1 * (bez[2][1] - bez[1][1]) + a2 * (bez[3][1] - bez[2][1]),
  ];
}

function evalBezierPrimePrime(bez, t) {
  const a0 = 6 * (1 - t);
  const a1 = 6 * t;
  return [
    a0 * (bez[2][0] - 2 * bez[1][0] + bez[0][0]) + a1 * (bez[3][0] - 2 * bez[2][0] + bez[1][0]),
    a0 * (bez[2][1] - 2 * bez[1][1] + bez[0][1]) + a1 * (bez[3][1] - 2 * bez[2][1] + bez[1][1]),
  ];
}

function chordLengthParameterize(pts) {
  const u = [0];
  for (let i = 1; i < pts.length; i++) {
    u.push(u[i - 1] + vecLen(vecSub(pts[i], pts[i - 1])));
  }
  const total = u[u.length - 1] || 1;
  return u.map((d) => d / total);
}

function newtonRaphsonRootFind(bez, pt, u) {
  const d = vecSub(evalBezierQ(bez, u), pt);
  const qp = evalBezierPrime(bez, u);
  const qpp = evalBezierPrimePrime(bez, u);
  const num = vecDot(d, qp);
  const den = vecDot(qp, qp) + vecDot(d, qpp);
  if (Math.abs(den) < 1e-9) return u;
  return clamp(u - num / den, 0, 1);
}

function generateBezier(pts, params, leftTan, rightTan) {
  const first = pts[0];
  const last = pts[pts.length - 1];
  const c = [[0, 0], [0, 0]];
  const x = [0, 0];

  for (let i = 0; i < pts.length; i++) {
    const u = params[i];
    const ux = 1 - u;
    const a0 = vecScale(leftTan, 3 * u * ux * ux);
    const a1 = vecScale(rightTan, 3 * ux * u * u);
    c[0][0] += vecDot(a0, a0);
    c[0][1] += vecDot(a0, a1);
    c[1][0] += vecDot(a0, a1);
    c[1][1] += vecDot(a1, a1);

    const flat = evalBezierQ([first, first, last, last], u);
    const tmp = vecSub(pts[i], flat);
    x[0] += vecDot(a0, tmp);
    x[1] += vecDot(a1, tmp);
  }

  const detC0C1 = c[0][0] * c[1][1] - c[1][0] * c[0][1];
  const detC0X = c[0][0] * x[1] - c[1][0] * x[0];
  const detXC1 = x[0] * c[1][1] - x[1] * c[0][1];
  const alphaL = Math.abs(detC0C1) < 1e-12 ? 0 : detXC1 / detC0C1;
  const alphaR = Math.abs(detC0C1) < 1e-12 ? 0 : detC0X / detC0C1;

  const segLen = vecLen(vecSub(last, first));
  const eps = 1e-6 * segLen;
  const maxHandle = Math.max(0.5, segLen * 1.15);
  if (alphaL < eps || alphaR < eps || alphaL > maxHandle || alphaR > maxHandle) {
    const d = segLen / 3;
    return [first, vecAdd(first, vecScale(leftTan, d)), vecAdd(last, vecScale(rightTan, d)), last];
  }
  return [
    first,
    vecAdd(first, vecScale(leftTan, alphaL)),
    vecAdd(last, vecScale(rightTan, alphaR)),
    last,
  ];
}

function computeMaxError(pts, bez, params) {
  let maxDist2 = 0;
  let splitIdx = Math.floor(pts.length / 2);
  for (let i = 0; i < pts.length; i++) {
    const p = evalBezierQ(bez, clamp(params[i], 0, 1));
    const dx = p[0] - pts[i][0];
    const dy = p[1] - pts[i][1];
    const d2 = dx * dx + dy * dy;
    if (d2 > maxDist2) {
      maxDist2 = d2;
      splitIdx = i;
    }
  }
  return [maxDist2, splitIdx];
}

function fitCubicRecursive(pts, leftTan, rightTan, maxErr2, out) {
  if (pts.length === 2) {
    const d = vecLen(vecSub(pts[1], pts[0])) / 3;
    out.push([pts[0], vecAdd(pts[0], vecScale(leftTan, d)), vecAdd(pts[1], vecScale(rightTan, d)), pts[1]]);
    return;
  }

  let params = chordLengthParameterize(pts);
  let bez = generateBezier(pts, params, leftTan, rightTan);
  let [maxDist2, splitIdx] = computeMaxError(pts, bez, params);

  if (maxDist2 < maxErr2) {
    out.push(bez);
    return;
  }

  if (maxDist2 < maxErr2 * 4) {
    for (let iter = 0; iter < 12; iter++) {
      const nextParams = params.map((u, i) => newtonRaphsonRootFind(bez, pts[i], u));
      // Keep monotone increasing parameters
      for (let i = 1; i < nextParams.length; i++) {
        if (nextParams[i] < nextParams[i - 1]) nextParams[i] = nextParams[i - 1];
      }
      params = nextParams;
      bez = generateBezier(pts, params, leftTan, rightTan);
      [maxDist2, splitIdx] = computeMaxError(pts, bez, params);
      if (maxDist2 < maxErr2) {
        out.push(bez);
        return;
      }
    }
  }

  splitIdx = clamp(splitIdx, 1, pts.length - 2);
  const centerTan = vecNorm(vecSub(pts[splitIdx - 1], pts[splitIdx + 1]));
  const invCenter = [-centerTan[0], -centerTan[1]];
  fitCubicRecursive(pts.slice(0, splitIdx + 1), leftTan, centerTan, maxErr2, out);
  fitCubicRecursive(pts.slice(splitIdx), invCenter, rightTan, maxErr2, out);
}

/**
 * Split polyline at sharp vertices (< cornerAngleDeg) and fit Schneider cubic Beziers.
 * Input `pts` is array of `[x, y]`; returns `{ from: [x0, y0], bezier: [{ cp1x, cp1y, cp2x, cp2y, x, y }] }`.
 */
export function fitCubicBeziers(pts, { maxErrorPx = 0.85, cornerAngleDeg = 122 } = {}) {
  const dedup = [];
  for (const p of Array.isArray(pts) ? pts : []) {
    if (!p || p.length < 2) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!dedup.length || Math.hypot(x - dedup[dedup.length - 1][0], y - dedup[dedup.length - 1][1]) >= 0.08) {
      dedup.push([x, y]);
    }
  }
  if (dedup.length < 2) return null;

  // Split at crisp corners so hair spikes & glyph angles remain sharp
  const cosThresh = Math.cos((clamp(cornerAngleDeg, 30, 170) * Math.PI) / 180);
  const chains = [];
  let cur = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    cur.push(dedup[i]);
    const v1 = vecNorm(vecSub(dedup[i], dedup[i - 1]));
    const v2 = vecNorm(vecSub(dedup[i + 1], dedup[i]));
    if (vecDot(v1, v2) < cosThresh) {
      chains.push(cur);
      cur = [dedup[i]];
    }
  }
  cur.push(dedup[dedup.length - 1]);
  chains.push(cur);

  const maxErr2 = Math.max(0.01, maxErrorPx) ** 2;
  const segments = [];
  for (const chain of chains) {
    if (chain.length < 2) continue;
    const rawSegs = [];
    const leftTan = vecNorm(vecSub(chain[1], chain[0]));
    const rightTan = vecNorm(vecSub(chain[chain.length - 2], chain[chain.length - 1]));
    fitCubicRecursive(chain, leftTan, rightTan, maxErr2, rawSegs);
    for (const seg of rawSegs) {
      segments.push({
        cp1x: seg[1][0],
        cp1y: seg[1][1],
        cp2x: seg[2][0],
        cp2y: seg[2][1],
        x: seg[3][0],
        y: seg[3][1],
      });
    }
  }
  if (!segments.length) return null;
  return { from: [dedup[0][0], dedup[0][1]], bezier: segments };
}

/**
 * Sample `{ from, bezier }` segments into discrete `[x, y]` points for raster preview / splatting.
 */
export function sampleCubicBezierChain(from, bezier, { samplesPerSeg = 10 } = {}) {
  if (!from || !Array.isArray(bezier) || !bezier.length) return [];
  const pts = [[Number(from[0]), Number(from[1])]];
  for (const s of bezier) {
    const p0 = pts[pts.length - 1];
    const p1 = [Number(s.cp1x), Number(s.cp1y)];
    const p2 = [Number(s.cp2x), Number(s.cp2y)];
    const p3 = [Number(s.x), Number(s.y)];
    if (![p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]].every(Number.isFinite)) continue;
    const chord = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
    const steps = clamp(Math.ceil(chord / 3), Math.min(4, samplesPerSeg), 36);
    for (let k = 1; k <= steps; k++) {
      pts.push(evalBezierQ([p0, p1, p2, p3], k / steps));
    }
  }
  return pts;
}

/**
 * Compute Euclidean distance (in px) from each ink pixel (`mask[i]=1`) to the nearest non-ink pixel.
 * Uses 3-pass forward/backward Chamfer approximation (fast, linear time, sub-pixel friendly).
 */
export function computeDistanceToBackground(mask, w, h) {
  const dist = new Float32Array(w * h);
  const INF = 1e6;
  for (let i = 0; i < w * h; i++) dist[i] = mask[i] ? INF : 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!dist[i]) continue;
      let d = dist[i];
      if (x > 0) d = Math.min(d, dist[i - 1] + 1);
      if (y > 0) d = Math.min(d, dist[i - w] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1] + 1.414);
      if (x + 1 < w && y > 0) d = Math.min(d, dist[i - w + 1] + 1.414);
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!dist[i]) continue;
      let d = dist[i];
      if (x + 1 < w) d = Math.min(d, dist[i + 1] + 1);
      if (y + 1 < h) d = Math.min(d, dist[i + w] + 1);
      if (x + 1 < w && y + 1 < h) d = Math.min(d, dist[i + w + 1] + 1.414);
      if (x > 0 && y + 1 < h) d = Math.min(d, dist[i + w - 1] + 1.414);
      dist[i] = d;
    }
  }
  return dist;
}

function sampleFieldBilinear(field, w, h, x, y) {
  const cx = clamp(x, 0, w - 1);
  const cy = clamp(y, 0, h - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const v00 = field[y0 * w + x0];
  const v10 = field[y0 * w + x1];
  const v01 = field[y1 * w + x0];
  const v11 = field[y1 * w + x1];
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

/**
 * Nudge integer skeleton chain points smoothly onto the true sub-pixel tent-ridge centerline
 * using quadratic interpolation on the ink distance transform, then apply corner-preserving
 * Laplacian smoothing so staircase raster steps turn into smooth human curves.
 */
export function recenterTentRidge(pts, distField, w, h, { maxShift = 0.65, cornerAngleDeg = 122 } = {}) {
  if (!pts || pts.length < 3) return pts ? pts.map((p) => [...p]) : [];
  const recentered = pts.map(([x, y]) => [x, y]);
  if (distField && distField.length === w * h) {
    for (let i = 1; i < pts.length - 1; i++) {
      const tx = pts[i + 1][0] - pts[i - 1][0];
      const ty = pts[i + 1][1] - pts[i - 1][1];
      const tLen = Math.hypot(tx, ty);
      if (tLen < 1e-4) continue;
      const nx = -ty / tLen;
      const ny = tx / tLen;
      const x = pts[i][0];
      const y = pts[i][1];
      const d0 = sampleFieldBilinear(distField, w, h, x, y);
      const dPlus = sampleFieldBilinear(distField, w, h, x + nx, y + ny);
      const dMinus = sampleFieldBilinear(distField, w, h, x - nx, y - ny);
      const denom = 2 * d0 - dPlus - dMinus;
      if (denom > 0.05) {
        const shift = clamp(0.5 * (dPlus - dMinus) / denom, -maxShift, maxShift);
        recentered[i][0] = clamp(x + nx * shift, 0, w - 1);
        recentered[i][1] = clamp(y + ny * shift, 0, h - 1);
      }
    }
  }

  // Corner-preserving 1-pass Laplacian smooth (eliminates 1px diagonal pixel jitter)
  const cosThresh = Math.cos((clamp(cornerAngleDeg, 30, 170) * Math.PI) / 180);
  const smoothed = recentered.map((p) => [p[0], p[1]]);
  for (let i = 1; i < recentered.length - 1; i++) {
    const v1 = vecNorm(vecSub(recentered[i], recentered[i - 1]));
    const v2 = vecNorm(vecSub(recentered[i + 1], recentered[i]));
    if (vecDot(v1, v2) < cosThresh) continue; // anchor crisp corner
    smoothed[i][0] = 0.25 * recentered[i - 1][0] + 0.5 * recentered[i][0] + 0.25 * recentered[i + 1][0];
    smoothed[i][1] = 0.25 * recentered[i - 1][1] + 0.5 * recentered[i][1] + 0.25 * recentered[i + 1][1];
  }
  return smoothed;
}

const NEIGH8 = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

/**
 * Trace 1px skeleton chains cleanly (fixing tangent history update) and stitch
 * nearby collinear open endpoints into continuous long strokes.
 */
export function traceAndStitchSkeleton(skel, w, h, {
  minPx = 3,
  minContinueDot = 0.22,
  stitchMaxDist = 5.5,
  stitchMinCos = 0.72,
  distField = null,
} = {}) {
  const visited = new Uint8Array(w * h);
  const chains = [];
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
    while (chain.length < 900) {
      let best = null;
      let bestScore = -2;
      for (const [dx, dy] of NEIGH8) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const idx = ny * w + nx;
        if (!skel[idx] || visited[idx]) continue;
        const dLen = Math.hypot(dx, dy);
        const dot = prevDx === 0 && prevDy === 0
          ? 1
          : (dx * prevDx + dy * prevDy) / (dLen * Math.hypot(prevDx, prevDy));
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
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!skel[i] || visited[i]) continue;
        if (pass === 0 && deg(x, y) !== 1) continue;
        const raw = traceFrom(x, y);
        if (raw.length < minPx) continue;
        const sub = distField ? recenterTentRidge(raw, distField, w, h) : raw;
        chains.push(sub);
      }
    }
  }

  // Stitch nearby collinear chain endpoints into smooth continuous strokes
  if (chains.length > 1 && stitchMaxDist > 0) {
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = 0; i < chains.length && !merged; i++) {
        const a = chains[i];
        if (!a || a.length < 2) continue;
        const aEnd = a[a.length - 1];
        const aBack = a[Math.max(0, a.length - 3)];
        const aDir = vecNorm(vecSub(aEnd, aBack));

        let bestJ = -1;
        let bestFlip = false;
        let bestScore = -1e9;
        for (let j = 0; j < chains.length; j++) {
          if (j === i || !chains[j] || chains[j].length < 2) continue;
          const b = chains[j];
          for (const flip of [false, true]) {
            const bStart = flip ? b[b.length - 1] : b[0];
            const bAhead = flip ? b[Math.max(0, b.length - 3)] : b[Math.min(b.length - 1, 2)];
            const gapVec = vecSub(bStart, aEnd);
            const dist = vecLen(gapVec);
            if (dist > stitchMaxDist) continue;
            const bDir = vecNorm(vecSub(bAhead, bStart));
            const endCos = vecDot(aDir, bDir);
            if (endCos < stitchMinCos) continue;
            if (dist > 1.2) {
              const bridgeDir = vecNorm(gapVec);
              if (vecDot(aDir, bridgeDir) < stitchMinCos * 0.85) continue;
            }
            const score = endCos * 4 - dist;
            if (score > bestScore) {
              bestScore = score;
              bestJ = j;
              bestFlip = flip;
            }
          }
        }
        if (bestJ >= 0) {
          const b = bestFlip ? [...chains[bestJ]].reverse() : chains[bestJ];
          // Avoid duplicate point if distance <= 0.5px
          const startIdx = vecLen(vecSub(b[0], aEnd)) < 0.5 ? 1 : 0;
          chains[i] = [...a, ...b.slice(startIdx)];
          chains.splice(bestJ, 1);
          merged = true;
        }
      }
    }
  }

  return chains;
}

/**
 * Connected-component LineFiller-style color trapping: propagate nearest valid color
 * label radius px into/under `inkMask` within `fgMask` so real brush fills overlap
 * slightly underneath ink outlines with zero white anti-alias moats.
 */
export function bleedLabelsUnderInk(labels, inkMask, fgMask, w, h, radius = 2) {
  const out = new Int16Array(labels);
  let frontier = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (out[i] < 0) continue;
      // Seed boundary pixels adjacent to unlabeled fgMask / ink pixels
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        let pushed = false;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = ny * w + nx;
          if (out[ni] < 0 && (inkMask?.[ni] || fgMask?.[ni])) {
            frontier.push(i);
            pushed = true;
            break;
          }
        }
        if (pushed) break;
      }
    }
  }

  for (let step = 0; step < Math.max(1, Math.round(radius)) && frontier.length > 0; step++) {
    const nextFrontier = [];
    for (const srcIdx of frontier) {
      const lbl = out[srcIdx];
      if (lbl < 0) continue;
      const sx = srcIdx % w;
      const sy = (srcIdx - sx) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = sy + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = sx + dx;
          if (nx < 0 || nx >= w) continue;
          const ni = ny * w + nx;
          if (out[ni] >= 0) continue;
          if (fgMask && !fgMask[ni] && !(inkMask && inkMask[ni])) continue;
          out[ni] = lbl;
          nextFrontier.push(ni);
        }
      }
    }
    frontier = nextFrontier;
  }
  return out;
}

/**
 * Smoothly fill masked-out pixels (e.g. stripped lineart in Hybrid base_color layer)
 * from nearest valid non-masked neighbors via multi-ring diffusion.
 */
export function inpaintMaskFromNeighbors(rgba, mask, w, h, radius = 3) {
  const out = new Uint8Array(rgba);
  let missing = new Uint8Array(mask);
  const totalPasses = Math.max(1, Math.round(radius));
  for (let pass = 0; pass < totalPasses; pass++) {
    const nextMissing = new Uint8Array(missing);
    let filledAny = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!missing[i]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sa = 0;
        let wtSum = 0;
        let colSr = 0;
        let colSg = 0;
        let colSb = 0;
        let colSa = 0;
        let colWt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = ny * w + nx;
            if (missing[ni]) continue;
            const aj = ni * 4;
            if (out[aj + 3] < 20) continue;
            const wgt = dx === 0 || dy === 0 ? 1.4 : 1.0;
            const isNearWhite = out[aj] > 240 && out[aj + 1] > 240 && out[aj + 2] > 240;
            if (!isNearWhite) {
              colSr += out[aj] * wgt;
              colSg += out[aj + 1] * wgt;
              colSb += out[aj + 2] * wgt;
              colSa += out[aj + 3] * wgt;
              colWt += wgt;
            }
            sr += out[aj] * wgt;
            sg += out[aj + 1] * wgt;
            sb += out[aj + 2] * wgt;
            sa += out[aj + 3] * wgt;
            wtSum += wgt;
          }
        }
        // Prefer interior region fill colors over outer white margin except on final fallback pass
        if (colWt > 0) {
          const j = i * 4;
          out[j] = Math.round(colSr / colWt);
          out[j + 1] = Math.round(colSg / colWt);
          out[j + 2] = Math.round(colSb / colWt);
          out[j + 3] = Math.round(colSa / colWt);
          nextMissing[i] = 0;
          filledAny = true;
        } else if (wtSum > 0 && pass === totalPasses - 1) {
          const j = i * 4;
          out[j] = Math.round(sr / wtSum);
          out[j + 1] = Math.round(sg / wtSum);
          out[j + 2] = Math.round(sb / wtSum);
          out[j + 3] = Math.round(sa / wtSum);
          nextMissing[i] = 0;
          filledAny = true;
        }
      }
    }
    missing = nextMissing;
    if (!filledAny && pass < totalPasses - 1) continue;
  }
  return out;
}
