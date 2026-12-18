// Human drawing stroke engine (Wave A).
//
// Converts arbitrary polylines, Catmull-Rom curves (with sharp-corner split),
// and Cubic Bezier segments into physically plausible human hand trajectories:
// arc-length resampling, curvature deceleration, entry/exit pressure taper,
// coherent perpendicular micro-tremor, optional sketch tail flick, and aerial
// hover transit between strokes.
//
// Always dispatches real trusted CDP `Input.dispatchMouseEvent` frames
// (pointerType "pen" or "mouse") — zero canvas/DOM drawing injection — and
// guarantees `mouseReleased` cleanup in `finally` on error or user stop.

import { sleep as defaultSleep } from "../util.js";
import { buildHumanPath, getLastCursor, minJerk, setLastCursor } from "./pointer.mjs";
import { pageSleep } from "./timer.mjs";

export const STROKE_PACE_PROFILES = Object.freeze({
  ai_turbo: Object.freeze({
    dtMinMs: 0,
    dtMaxMs: 2,
    cornerDtBoost: 0,
    interStrokeMinMs: 0,
    interStrokeMaxMs: 2,
    transitSteps: 1,
    transitDtMs: 0,
    spacingPx: 5,
    batchYieldEvery: 48,
    pipelineWindow: 6,
    stoppedCheckEvery: 10,
  }),
  balanced: Object.freeze({
    dtMinMs: 5,
    dtMaxMs: 12,
    cornerDtBoost: 1.5,
    interStrokeMinMs: 25,
    interStrokeMaxMs: 65,
    transitSteps: 10,
    transitDtMs: 7,
    spacingPx: 4,
    batchYieldEvery: 0,
    pipelineWindow: 1,
    stoppedCheckEvery: 1,
  }),
  livestream: Object.freeze({
    dtMinMs: 12,
    dtMaxMs: 28,
    cornerDtBoost: 2.0,
    interStrokeMinMs: 90,
    interStrokeMaxMs: 220,
    transitSteps: 16,
    transitDtMs: 14,
    spacingPx: 3.5,
    batchYieldEvery: 0,
    pipelineWindow: 1,
    stoppedCheckEvery: 1,
  }),
});

const round1 = (v) => Math.round(v * 10) / 10;

export const STROKE_STYLE_PRESETS = Object.freeze({
  lineart: Object.freeze({
    taperIn: 0.12,
    taperOut: 0.15,
    jitterPx: 0.06,
    cornerBraking: 0.6,
    overshootTailPx: 0,
    minPressure: 0.22,
    maxPressure: 0.9,
    basePressure: 0.76,
    curves: true,
  }),
  sketch: Object.freeze({
    taperIn: 0.1,
    taperOut: 0.18,
    jitterPx: 1.05,
    cornerBraking: 0.35,
    overshootTailPx: 2.5,
    minPressure: 0.14,
    maxPressure: 0.58,
    basePressure: 0.46,
    curves: true,
  }),
  hatching: Object.freeze({
    taperIn: 0.22,
    taperOut: 0.26,
    jitterPx: 0.55,
    cornerBraking: 0.25,
    overshootTailPx: 1.2,
    minPressure: 0.12,
    maxPressure: 0.5,
    basePressure: 0.36,
    curves: true,
  }),
  calligraphy: Object.freeze({
    taperIn: 0.18,
    taperOut: 0.28,
    jitterPx: 0.28,
    cornerBraking: 0.75,
    overshootTailPx: 0,
    minPressure: 0.1,
    maxPressure: 0.96,
    basePressure: 0.78,
    curves: true,
  }),
  fill_sweep: Object.freeze({
    taperIn: 0,
    taperOut: 0,
    jitterPx: 0,
    cornerBraking: 0.2,
    overshootTailPx: 0,
    minPressure: 1,
    maxPressure: 1,
    basePressure: 1,
    curves: false,
  }),
  glazing: Object.freeze({
    taperIn: 0.25,
    taperOut: 0.25,
    jitterPx: 0.35,
    cornerBraking: 0.3,
    overshootTailPx: 0,
    minPressure: 0.08,
    maxPressure: 0.44,
    basePressure: 0.3,
    curves: true,
  }),
  raw: Object.freeze({
    taperIn: 0,
    taperOut: 0,
    jitterPx: 0,
    cornerBraking: 0,
    overshootTailPx: 0,
    minPressure: 0.5,
    maxPressure: 0.75,
    basePressure: 0.65,
    curves: false,
  }),
});

export const POINTER_MODES = Object.freeze(["pen", "mouse", "auto"]);
export const MAX_STROKES_PER_BATCH = 240;
export const MAX_POINTS_PER_STROKE = 1024;
export const STOPPED_EXPR = "window.__ocAgentStopped===true";

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function smoothstep(t) {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Deterministic PRNG when a numeric seed is provided; falls back to Math.random.
 */
export function createSeededRng(seed) {
  if (!Number.isFinite(Number(seed))) return Math.random;
  let state = (Math.trunc(Number(seed)) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizePoint(raw, fallbackPressure) {
  if (Array.isArray(raw)) {
    const x = Number(raw[0]);
    const y = Number(raw[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const p = raw[2] !== undefined ? clamp(num(raw[2], fallbackPressure), 0, 1) : fallbackPressure;
    return { x, y, pressure: p };
  }
  if (!raw || typeof raw !== "object") return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const pressure = raw.pressure !== undefined || raw.force !== undefined
    ? clamp(num(raw.pressure ?? raw.force, fallbackPressure), 0, 1)
    : fallbackPressure;
  return {
    x,
    y,
    pressure,
    ...(raw.tiltX !== undefined ? { tiltX: clamp(num(raw.tiltX, 0), -90, 90) } : {}),
    ...(raw.tiltY !== undefined ? { tiltY: clamp(num(raw.tiltY, 0), -90, 90) } : {}),
    ...(raw.twist !== undefined ? { twist: ((num(raw.twist, 0) % 360) + 360) % 360 } : {}),
    ...(raw.dtMs !== undefined ? { dtMs: Math.max(0, num(raw.dtMs, 0)) } : {}),
  };
}

/**
 * Sample one Cubic Bezier segment excluding p0 (unless includeStart) up to p3.
 */
export function sampleCubicBezier(p0, p1, p2, p3, samples = 12, { includeStart = false } = {}) {
  const n = clamp(Math.round(num(samples, 12)), 2, 128);
  const p0f = p0.pressure ?? 0.65;
  const p3f = p3.pressure ?? p0f;
  const out = [];
  for (let i = includeStart ? 0 : 1; i <= n; i++) {
    const t = i / n;
    const inv = 1 - t;
    const inv2 = inv * inv;
    const t2 = t * t;
    out.push({
      x: inv2 * inv * p0.x + 3 * inv2 * t * p1.x + 3 * inv * t2 * p2.x + t2 * t * p3.x,
      y: inv2 * inv * p0.y + 3 * inv2 * t * p1.y + 3 * inv * t2 * p2.y + t2 * t * p3.y,
      pressure: p0f + (p3f - p0f) * t,
    });
  }
  return out;
}

function interiorAngleDeg(a, b, c) {
  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const m1 = Math.hypot(ux, uy);
  const m2 = Math.hypot(vx, vy);
  if (m1 < 1e-4 || m2 < 1e-4) return 180;
  const cos = clamp((ux * vx + uy * vy) / (m1 * m2), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

function evalCatmullRom(p0, p1, p2, p3, t, tension = 0.5) {
  const t2 = t * t;
  const t3 = t2 * t;
  const m1x = tension * (p2.x - p0.x);
  const m1y = tension * (p2.y - p0.y);
  const m2x = tension * (p3.x - p1.x);
  const m2y = tension * (p3.y - p1.y);
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  const pf1 = p1.pressure ?? 0.65;
  const pf2 = p2.pressure ?? pf1;
  return {
    x: h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x,
    y: h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y,
    pressure: pf1 + (pf2 - pf1) * t,
  };
}

/**
 * Fit Catmull-Rom splines while splitting at sharp corners so anime hair spikes
 * and crisp vertices keep sharp geometry instead of rounding over.
 */
export function sampleCatmullRomChain(points, { cornerAngleDeg = 118, samplesPerSeg = 8, tension = 0.5 } = {}) {
  const list = Array.isArray(points) ? points : [];
  if (list.length <= 2) return list.slice();
  const minAngle = clamp(num(cornerAngleDeg, 118), 10, 175);
  const chains = [];
  let current = [list[0]];
  for (let i = 1; i < list.length - 1; i++) {
    current.push(list[i]);
    if (interiorAngleDeg(list[i - 1], list[i], list[i + 1]) < minAngle) {
      chains.push(current);
      current = [list[i]];
    }
  }
  current.push(list[list.length - 1]);
  chains.push(current);

  const out = [chains[0][0]];
  for (const chain of chains) {
    if (chain.length < 2) continue;
    if (chain.length === 2) {
      out.push(chain[1]);
      continue;
    }
    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[Math.max(0, i - 1)];
      const b = chain[i];
      const c = chain[i + 1];
      const d = chain[Math.min(chain.length - 1, i + 2)];
      const segDist = Math.hypot(c.x - b.x, c.y - b.y);
      const n = clamp(Math.round(Math.max(samplesPerSeg, segDist / 8)), 2, 24);
      for (let s = 1; s <= n; s++) {
        out.push(evalCatmullRom(a, b, c, d, s / n, tension));
      }
    }
  }
  return out;
}

function resolveCanvasRect(raw) {
  if (!raw || typeof raw !== "object") return null;
  const x = Number(raw.x ?? raw.left ?? raw.minX);
  const y = Number(raw.y ?? raw.top ?? raw.minY);
  const width = Number(raw.width ?? raw.w ?? (Number(raw.maxX) - x));
  const height = Number(raw.height ?? raw.h ?? (Number(raw.maxY) - y));
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function resolveClampBounds(raw, canvasRect) {
  if (!raw) return null;
  if (raw === true) {
    if (!canvasRect) return null;
    return {
      minX: Math.round(canvasRect.x),
      minY: Math.round(canvasRect.y),
      maxX: Math.round(canvasRect.x + canvasRect.width),
      maxY: Math.round(canvasRect.y + canvasRect.height),
    };
  }
  if (typeof raw !== "object") return null;
  const minX = Number(raw.minX ?? raw.x ?? raw.left);
  const minY = Number(raw.minY ?? raw.y ?? raw.top);
  const maxX = Number(raw.maxX ?? (Number.isFinite(Number(raw.width ?? raw.w)) ? minX + Number(raw.width ?? raw.w) : NaN));
  const maxY = Number(raw.maxY ?? (Number.isFinite(Number(raw.height ?? raw.h)) ? minY + Number(raw.height ?? raw.h) : NaN));
  if (![minX, minY, maxX, maxY].every(Number.isFinite) || maxX < minX || maxY < minY) return null;
  return { minX: Math.round(minX), minY: Math.round(minY), maxX: Math.round(maxX), maxY: Math.round(maxY) };
}

function mapCoord(v, origin, size, normalized) {
  return normalized ? origin + v * size : v;
}

function extractRawPolyline(spec, basePressure, styleOpts, { normalized = false, canvasRect = null } = {}) {
  const ox = canvasRect?.x ?? 0;
  const oy = canvasRect?.y ?? 0;
  const cw = canvasRect?.width ?? 1;
  const ch = canvasRect?.height ?? 1;
  const mapPt = (pt) => (pt ? { ...pt, x: mapCoord(pt.x, ox, cw, normalized), y: mapCoord(pt.y, oy, ch, normalized) } : null);

  if (Array.isArray(spec.bezier) && spec.bezier.length > 0) {
    const startPt = spec.from ? mapPt(normalizePoint(spec.from, basePressure)) : null;
    const pts = startPt ? [startPt] : [];
    for (const seg of spec.bezier) {
      const s = Array.isArray(seg)
        ? { cp1x: seg[0], cp1y: seg[1], cp2x: seg[2], cp2y: seg[3], x: seg[4], y: seg[5], pressure: seg[6] }
        : seg;
      if (!s || typeof s !== "object") continue;
      if (!pts.length && Number.isFinite(Number(s.x0)) && Number.isFinite(Number(s.y0))) {
        pts.push({
          x: mapCoord(Number(s.x0), ox, cw, normalized),
          y: mapCoord(Number(s.y0), oy, ch, normalized),
          pressure: clamp(num(s.pressure, basePressure), 0, 1),
        });
      }
      if (!pts.length) continue;
      const prev = pts[pts.length - 1];
      const p1 = { x: mapCoord(Number(s.cp1x), ox, cw, normalized), y: mapCoord(Number(s.cp1y), oy, ch, normalized) };
      const p2 = { x: mapCoord(Number(s.cp2x), ox, cw, normalized), y: mapCoord(Number(s.cp2y), oy, ch, normalized) };
      const p3 = {
        x: mapCoord(Number(s.x), ox, cw, normalized),
        y: mapCoord(Number(s.y), oy, ch, normalized),
        pressure: s.pressure !== undefined ? clamp(num(s.pressure, basePressure), 0, 1) : basePressure,
      };
      if (![p1.x, p1.y, p2.x, p2.y, p3.x, p3.y].every(Number.isFinite)) continue;
      const chord = Math.hypot(p3.x - prev.x, p3.y - prev.y);
      const segSamples = clamp(Math.ceil(chord / 6), 8, 48);
      pts.push(...sampleCubicBezier(prev, p1, p2, p3, segSamples));
    }
    return pts;
  }

  const rawPoints = Array.isArray(spec.points)
    ? spec.points.map((p) => mapPt(normalizePoint(p, basePressure))).filter(Boolean)
    : [];
  if (rawPoints.length < 2) return rawPoints;
  const useCurves = spec.curves !== undefined ? Boolean(spec.curves) : styleOpts.curves;
  if (!useCurves || rawPoints.length < 3) return rawPoints;
  return sampleCatmullRomChain(rawPoints, {
    cornerAngleDeg: num(spec.cornerAngleDeg, 118),
    samplesPerSeg: clamp(Math.round(num(spec.samplesPerSeg, 8)), 2, 24),
  });
}

function resamplePolyline(pts, { spacingPx = 5, maxPoints = 512, cornerBraking = 0.5, preserveCorners = false } = {}) {
  if (pts.length <= 1) return pts.slice();
  const cum = [0];
  const turnAt = new Array(pts.length).fill(0);
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const ang = interiorAngleDeg(pts[i - 1], pts[i], pts[i + 1]);
    turnAt[i] = clamp((180 - ang) / 120, 0, 1);
  }
  const totalLen = cum[cum.length - 1];
  if (totalLen < 1) return [pts[0], pts[pts.length - 1]];

  const cap = clamp(Math.round(num(maxPoints, 512)), 2, MAX_POINTS_PER_STROKE);
  const step = Math.max(clamp(num(spacingPx, 5), 1.0, 24), totalLen / Math.max(2, cap - 1));
  const out = [{ ...pts[0], sNorm: 0, cornerWeight: turnAt[0] }];

  let targetDist = step;
  let seg = 0;
  let emittedCornerSeg = 0;
  while (targetDist < totalLen - 0.5 && out.length < cap - 1) {
    while (seg < pts.length - 2 && cum[seg + 1] < targetDist) {
      seg++;
      if (preserveCorners && turnAt[seg] > 0.25 && seg > emittedCornerSeg && out.length < cap - 1) {
        emittedCornerSeg = seg;
        const v = pts[seg];
        const prev = out[out.length - 1];
        if (Math.hypot(v.x - prev.x, v.y - prev.y) > 0.5) {
          out.push({
            ...v,
            cornerWeight: clamp(turnAt[seg] * cornerBraking, 0, 1),
            sNorm: cum[seg] / totalLen,
          });
        }
      }
    }
    if (out.length >= cap - 1) break;
    const segStart = cum[seg];
    const segLen = Math.max(1e-6, cum[seg + 1] - segStart);
    const localT = clamp((targetDist - segStart) / segLen, 0, 1);
    const a = pts[seg];
    const b = pts[seg + 1];
    const cw = Math.max(turnAt[seg], turnAt[seg + 1]) * (1 - Math.abs(localT - 0.5));
    out.push({
      x: a.x + (b.x - a.x) * localT,
      y: a.y + (b.y - a.y) * localT,
      pressure: (a.pressure ?? 0.65) + ((b.pressure ?? a.pressure ?? 0.65) - (a.pressure ?? 0.65)) * localT,
      cornerWeight: clamp(cw * cornerBraking, 0, 1),
      sNorm: targetDist / totalLen,
      ...(a.tiltX !== undefined ? { tiltX: a.tiltX } : {}),
      ...(a.tiltY !== undefined ? { tiltY: a.tiltY } : {}),
      ...(a.twist !== undefined ? { twist: a.twist } : {}),
      ...(a.dtMs !== undefined ? { dtMs: a.dtMs } : {}),
    });
    const densityBoost = 1 - 0.25 * clamp(cw * cornerBraking, 0, 1);
    targetDist += Math.max(1.0, step * densityBoost);
  }

  const last = pts[pts.length - 1];
  out.push({ ...last, sNorm: 1, cornerWeight: turnAt[pts.length - 1] });
  return out;
}

function pressureMultiplier(u, taperIn, taperOut) {
  let factor = 1;
  if (taperIn > 0.001 && u < taperIn) {
    factor = Math.min(factor, smoothstep(u / taperIn));
  }
  if (taperOut > 0.001 && u > 1 - taperOut) {
    factor = Math.min(factor, smoothstep((1 - u) / taperOut));
  }
  return factor;
}

/**
 * Compile one stroke spec into concrete pointer samples with human hand jitter,
 * entry/exit pressure taper, corner deceleration, and pace timing.
 */
export function buildStrokePlan(spec = {}, opts = {}) {
  const styleName = String(spec.style ?? opts.style ?? "lineart").toLowerCase().replace(/-/g, "_");
  const style = STROKE_STYLE_PRESETS[styleName] ?? STROKE_STYLE_PRESETS.lineart;
  const paceName = String(spec.pace ?? opts.pace ?? "ai_turbo").toLowerCase().replace(/-/g, "_");
  const pace = STROKE_PACE_PROFILES[paceName] ?? STROKE_PACE_PROFILES.ai_turbo;
  const pointerModeRaw = String(spec.pointerMode ?? opts.pointerMode ?? "pen").toLowerCase();
  const pointerMode = POINTER_MODES.includes(pointerModeRaw) ? pointerModeRaw : "pen";
  const pointerType = pointerMode === "mouse" ? "mouse" : "pen";

  const rng = opts.rng ?? createSeededRng(spec.seed ?? opts.seed);
  const basePressure = clamp(num(spec.pressure ?? opts.pressure, style.basePressure), 0, 1);
  const minPressure = clamp(num(spec.minPressure ?? opts.minPressure, style.minPressure), 0, 1);
  const maxPressure = clamp(num(spec.maxPressure ?? opts.maxPressure, Math.max(style.maxPressure, basePressure)), minPressure, 1);
  const taperIn = clamp(num(spec.taperIn ?? opts.taperIn, style.taperIn), 0, 0.45);
  const taperOut = clamp(num(spec.taperOut ?? opts.taperOut, style.taperOut), 0, 0.45);
  const flatPressure = String(spec.pressureMode ?? opts.pressureMode ?? "").toLowerCase() === "flat";
  const jitterPx = clamp(num(spec.roughness ?? spec.jitter ?? opts.roughness ?? opts.jitter, style.jitterPx), 0, 6);
  const cornerBraking = clamp(num(spec.cornerBraking ?? opts.cornerBraking, style.cornerBraking), 0, 2);
  const overshootTailPx = clamp(num(spec.overshootTailPx ?? opts.overshootTailPx, style.overshootTailPx), 0, 12);
  const anchorEndpoints = spec.anchorEndpoints !== false && opts.anchorEndpoints !== false;

  const tiltX = clamp(num(spec.tiltX ?? opts.tiltX, 0), -90, 90);
  const tiltY = clamp(num(spec.tiltY ?? opts.tiltY, 0), -90, 90);
  const twist = ((num(spec.twist ?? opts.twist, 0) % 360) + 360) % 360;
  const button = spec.button === "right" ? "right" : spec.button === "middle" ? "middle" : "left";
  const buttons = button === "right" ? 2 : button === "middle" ? 4 : 1;

  const normalized = spec.normalized !== undefined ? Boolean(spec.normalized) : Boolean(opts.normalized);
  const canvasRect = resolveCanvasRect(spec.canvasRect ?? opts.canvasRect ?? null);
  if (normalized && !canvasRect) {
    throw new Error("normalized:true can 'canvasRect' ({x,y,width,height}) hoac canvas_inspect truoc.");
  }
  const clampBounds = resolveClampBounds(spec.clampToBounds ?? opts.clampToBounds ?? (normalized && Boolean(canvasRect)), canvasRect);

  const rawPolyline = extractRawPolyline(spec, basePressure, style, { normalized, canvasRect });
  if (rawPolyline.length === 0) {
    throw new Error("Stroke requires at least 1 valid point or bezier segment.");
  }

  if (rawPolyline.length === 1) {
    const pt = rawPolyline[0];
    const pSingle = clamp(pt.pressure ?? basePressure, minPressure, maxPressure);
    const rx = round1(pt.x);
    const ry = round1(pt.y);
    const point = {
      x: clampBounds ? clamp(rx, clampBounds.minX, clampBounds.maxX) : rx,
      y: clampBounds ? clamp(ry, clampBounds.minY, clampBounds.maxY) : ry,
      pressure: Math.round(pSingle * 100) / 100,
      tiltX: pt.tiltX ?? tiltX,
      tiltY: pt.tiltY ?? tiltY,
      twist: pt.twist ?? twist,
      dtMs: paceName === "ai_turbo" ? 0 : Math.max(8, pace.dtMinMs),
    };
    return {
      style: styleName,
      pace: paceName,
      pointerMode,
      pointerType,
      button,
      buttons,
      points: [point],
      intendedMs: point.dtMs,
      bounds: { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y },
    };
  }

  const defaultSpacing = styleName === "fill_sweep" && paceName === "ai_turbo"
    ? 7.5
    : styleName === "lineart" && paceName === "ai_turbo"
      ? 1.6
      : pace.spacingPx;
  const spacingPx = clamp(num(spec.spacingPx ?? opts.spacingPx, defaultSpacing), 1.0, 24);
  const maxPoints = clamp(Math.round(num(spec.maxPoints ?? opts.maxPoints, 512)), 2, MAX_POINTS_PER_STROKE);
  const sampled = resamplePolyline(rawPolyline, {
    spacingPx,
    maxPoints,
    cornerBraking,
    preserveCorners: styleName === "fill_sweep",
  });

  // Append subtle tapered tail overshoot for `sketch` / `hatching` when requested.
  if (overshootTailPx >= 1 && sampled.length >= 2) {
    const a = sampled[sampled.length - 2];
    const b = sampled[sampled.length - 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d > 1) {
      const ext = overshootTailPx * (0.55 + 0.45 * rng());
      sampled.push({
        x: b.x + (dx / d) * ext,
        y: b.y + (dy / d) * ext,
        pressure: minPressure,
        cornerWeight: 0,
        sNorm: 1,
      });
    }
  }

  // Multi-harmonic perpendicular hand tremor parameters.
  const ph1 = rng() * Math.PI * 2;
  const ph2 = rng() * Math.PI * 2;
  const f1 = 2 + rng() * 3.5;
  const f2 = 6 + rng() * 6;
  const out = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < sampled.length; i++) {
    const pt = sampled[i];
    const u = sampled.length > 1 ? i / (sampled.length - 1) : 1;
    const prev = sampled[Math.max(0, i - 1)];
    const next = sampled[Math.min(sampled.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty) || 1;
    const nx = -ty / tLen;
    const ny = tx / tLen;

    const endFade = anchorEndpoints && (i === 0 || i === sampled.length - 1) ? 0 : Math.sin(Math.PI * u);
    const tremor = jitterPx > 0
      ? jitterPx * endFade * (0.68 * Math.sin(f1 * Math.PI * u + ph1) + 0.32 * Math.sin(f2 * Math.PI * u + ph2))
      : 0;

    const rawPx = round1(pt.x + nx * tremor);
    const rawPy = round1(pt.y + ny * tremor);
    const px = clampBounds ? clamp(rawPx, clampBounds.minX, clampBounds.maxX) : rawPx;
    const py = clampBounds ? clamp(rawPy, clampBounds.minY, clampBounds.maxY) : rawPy;
    const env = flatPressure ? 1 : pressureMultiplier(u, taperIn, taperOut);
    const rawP = clamp(pt.pressure ?? basePressure, 0, 1);
    const effectiveP = flatPressure ? rawP : clamp(minPressure + (rawP - minPressure) * env, 0, maxPressure);

    let dtMs = 0;
    if (pt.dtMs !== undefined && pt.dtMs >= 0) {
      dtMs = paceName === "ai_turbo" ? Math.min(2, Math.round(pt.dtMs)) : Math.round(pt.dtMs);
    } else if (i > 0) {
      const bell = 1 - 0.35 * Math.sin(Math.PI * minJerk(u));
      const baseDt = pace.dtMinMs + (pace.dtMaxMs - pace.dtMinMs) * bell;
      const cornerFactor = 1 + (pt.cornerWeight ?? 0) * pace.cornerDtBoost;
      dtMs = paceName === "ai_turbo" ? Math.round(clamp(baseDt, 0, 2)) : Math.max(1, Math.round(baseDt * cornerFactor));
    }

    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
    out.push({
      x: px,
      y: py,
      pressure: Math.round(effectiveP * 100) / 100,
      tiltX: pt.tiltX ?? tiltX,
      tiltY: pt.tiltY ?? tiltY,
      twist: pt.twist ?? twist,
      dtMs,
    });
  }

  return {
    style: styleName,
    pace: paceName,
    pointerMode,
    pointerType,
    button,
    buttons,
    points: out,
    intendedMs: out.reduce((sum, p) => sum + p.dtMs, 0),
    bounds: { minX, minY, maxX, maxY },
  };
}

/**
 * Compile 1 or many strokes + aerial pen transits between consecutive strokes.
 */
export function buildBatchStrokePlan(args = {}, opts = {}) {
  const list = Array.isArray(args.strokes) && args.strokes.length > 0
    ? args.strokes
    : (args.points || args.bezier ? [args] : []);
  if (!list.length) {
    throw new Error("Can 'strokes' (mang net ve) hoac 'points'/'bezier'.");
  }
  if (list.length > MAX_STROKES_PER_BATCH) {
    throw new Error(`Toi da ${MAX_STROKES_PER_BATCH} net moi batch (nhan ${list.length}). Hay chia nho theo cum.`);
  }

  const paceName = String(args.pace ?? opts.pace ?? "ai_turbo").toLowerCase().replace(/-/g, "_");
  const pace = STROKE_PACE_PROFILES[paceName] ?? STROKE_PACE_PROFILES.ai_turbo;
  const hoverTransit = args.hoverTransit !== false && opts.hoverTransit !== false;
  const interMin = num(args.interStrokeMs ?? opts.interStrokeMs, pace.interStrokeMinMs);
  const interMax = num(args.interStrokeMs ?? opts.interStrokeMs, pace.interStrokeMaxMs);
  const rng = opts.rng ?? createSeededRng(args.seed ?? opts.seed);

  const canvasRect = resolveCanvasRect(args.canvasRect ?? opts.canvasRect ?? null);
  const batchClamp = resolveClampBounds(args.clampToBounds ?? opts.clampToBounds ?? (args.normalized && Boolean(canvasRect)), canvasRect);

  let cursor = opts.from ? { x: Math.round(num(opts.from.x, 0)), y: Math.round(num(opts.from.y, 0)) } : null;
  const compiled = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let totalPoints = 0;
  let transitPoints = 0;
  let intendedMs = 0;

  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw || typeof raw !== "object") continue;
    const strokePlan = buildStrokePlan(raw, { ...args, ...opts, rng });
    const startPt = strokePlan.points[0];
    const endPt = strokePlan.points[strokePlan.points.length - 1];

    let transit = null;
    if (hoverTransit && cursor) {
      const dist = Math.hypot(startPt.x - cursor.x, startPt.y - cursor.y);
      if (dist >= 3) {
        const rawPath = buildHumanPath(cursor, startPt, {
          windMouse: true,
          steps: pace.transitSteps,
          overshoot: paceName !== "ai_turbo",
          rng,
        });
        const clampThisTransit = i > 0 && batchClamp;
        transit = rawPath.map((q) => {
          const rx = Math.round(q.x);
          const ry = Math.round(q.y);
          return {
            x: clampThisTransit ? clamp(rx, batchClamp.minX, batchClamp.maxX) : rx,
            y: clampThisTransit ? clamp(ry, batchClamp.minY, batchClamp.maxY) : ry,
            dtMs: paceName === "ai_turbo" ? Math.min(1, pace.transitDtMs) : Math.max(1, Math.min(20, Math.round(q.dtMs))),
          };
        });
        transitPoints += transit.length;
        intendedMs += transit.reduce((s, q) => s + q.dtMs, 0);
      }
    }

    const pauseAfterMs = i < list.length - 1
      ? Math.max(0, Math.round(interMin + (interMax - interMin) * rng()))
      : 0;

    compiled.push({ ...strokePlan, transit, pauseAfterMs });
    cursor = { x: endPt.x, y: endPt.y };
    totalPoints += strokePlan.points.length;
    intendedMs += strokePlan.intendedMs + pauseAfterMs;
    minX = Math.min(minX, strokePlan.bounds.minX);
    minY = Math.min(minY, strokePlan.bounds.minY);
    maxX = Math.max(maxX, strokePlan.bounds.maxX);
    maxY = Math.max(maxY, strokePlan.bounds.maxY);
  }

  return {
    pace: paceName,
    strokes: compiled,
    strokesTotal: compiled.length,
    totalPoints,
    transitPoints,
    intendedMs,
    bounds: Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null,
  };
}

function mouseEventPayload({ type, pt, pointerType, button = "none", buttons = 0, clickCount, modifiers = 0, includePressure = true }) {
  const payload = {
    type,
    x: round1(pt.x),
    y: round1(pt.y),
    button,
    buttons,
    pointerType,
  };
  if (clickCount !== undefined) payload.clickCount = clickCount;
  if (modifiers) payload.modifiers = modifiers;
  if (pointerType === "pen" && includePressure) {
    payload.force = clamp(num(pt.pressure, buttons ? 0.65 : 0), 0, 1);
    payload.tiltX = clamp(num(pt.tiltX, 0), -90, 90);
    payload.tiltY = clamp(num(pt.tiltY, 0), -90, 90);
    payload.twist = ((num(pt.twist, 0) % 360) + 360) % 360;
  }
  return payload;
}

async function paceWait(cdp, tabId, ms, { sessionId, sleep, paceName }) {
  const total = Math.max(0, Math.round(ms));
  if (total <= 0) return;
  if (paceName === "ai_turbo" && total <= 2) return;
  if (sleep && sleep !== defaultSleep) {
    await sleep(total);
    return;
  }
  await pageSleep(cdp, tabId, total, { sessionId });
}

/**
 * Execute a compiled batch stroke plan through real CDP `Input.dispatchMouseEvent`.
 * Guarantees `mouseReleased` cleanup on error or user stop, checks
 * `window.__ocAgentStopped` on `stoppedCheckEvery` stroke boundaries, and
 * pipelines intra-stroke `mouseMoved` frames in `ai_turbo` mode.
 */
export async function playStrokeBatch(cdp, tabId, batchPlan, {
  sessionId = null,
  modifiers = 0,
  sleep = defaultSleep,
  checkStopped = true,
  onStrokeComplete = null,
} = {}) {
  const paceName = batchPlan?.pace ?? "ai_turbo";
  const paceCfg = STROKE_PACE_PROFILES[paceName] ?? STROKE_PACE_PROFILES.ai_turbo;
  const pipelineWindow = Math.max(1, num(paceCfg.pipelineWindow, 1));
  const stoppedCheckEvery = Math.max(1, num(paceCfg.stoppedCheckEvery, 1));
  const batchYieldEvery = Math.max(0, num(paceCfg.batchYieldEvery, 0));
  const canPipeline = pipelineWindow > 1 && paceName === "ai_turbo" && sleep === defaultSleep;
  const startedAt = Date.now();
  let pressed = null;
  let lastPoint = getLastCursor(tabId);
  let strokesCompleted = 0;
  let pointsDispatched = 0;
  let transitDispatched = 0;
  let cdpEventsDispatched = 0;
  let stopped = false;
  let cleanupRelease = false;
  let cleanupError = null;
  let caught = null;

  const isAgentStopped = async () => {
    if (!checkStopped) return false;
    try {
      const r = await cdp.send(tabId, "Runtime.evaluate", { expression: STOPPED_EXPR, returnByValue: true }, { sessionId });
      return r?.result?.value === true;
    } catch {
      return false;
    }
  };

  const sendEvent = async (payload) => {
    await cdp.send(tabId, "Input.dispatchMouseEvent", payload, { sessionId });
    cdpEventsDispatched += 1;
    if (batchYieldEvery > 0 && cdpEventsDispatched % batchYieldEvery === 0) {
      await sleep(0);
    }
  };

  const flushMovePipeline = async (batch, ptMode, buttons) => {
    if (batch.length === 0) return;
    const prevDispatched = cdpEventsDispatched;
    const sends = [];
    for (const pt of batch) {
      const payload = mouseEventPayload({ type: "mouseMoved", pt, pointerType: ptMode, button: "none", buttons, modifiers });
      try {
        sends.push(Promise.resolve(cdp.send(tabId, "Input.dispatchMouseEvent", payload, { sessionId })));
      } catch (syncErr) {
        sends.push(Promise.reject(syncErr));
      }
    }
    // Wait for all in-flight frames in the window so `finally` mouseReleased never races ahead.
    const settled = await Promise.allSettled(sends);
    let firstErr = null;
    for (let j = 0; j < settled.length; j++) {
      if (settled[j].status === "fulfilled") {
        const pt = batch[j];
        lastPoint = { x: pt.x, y: pt.y };
        pressed.x = pt.x;
        pressed.y = pt.y;
        pointsDispatched += 1;
        cdpEventsDispatched += 1;
      } else if (!firstErr) {
        firstErr = settled[j].reason;
      }
    }
    if (firstErr) throw firstErr;
    if (batchYieldEvery > 0 && Math.floor(cdpEventsDispatched / batchYieldEvery) > Math.floor(prevDispatched / batchYieldEvery)) {
      await sleep(0);
    }
  };

  try {
    for (let sIdx = 0; sIdx < batchPlan.strokes.length; sIdx++) {
      const shouldCheckStopped = batchPlan.strokes.length <= 3 || sIdx % stoppedCheckEvery === 0;
      if (shouldCheckStopped && (await isAgentStopped())) {
        stopped = true;
        break;
      }

      const stroke = batchPlan.strokes[sIdx];
      const ptMode = stroke.pointerType === "mouse" ? "mouse" : "pen";

      // Aerial pen/mouse hover transit before touching down on stroke start.
      if (Array.isArray(stroke.transit) && stroke.transit.length > 0) {
        for (const q of stroke.transit) {
          await sendEvent(mouseEventPayload({ type: "mouseMoved", pt: { ...q, pressure: 0 }, pointerType: ptMode, button: "none", buttons: 0, modifiers, includePressure: ptMode === "pen" }));
          lastPoint = { x: q.x, y: q.y };
          transitDispatched += 1;
          await paceWait(cdp, tabId, q.dtMs, { sessionId, sleep, paceName });
        }
      }

      const first = stroke.points[0];
      await sendEvent(mouseEventPayload({ type: "mouseMoved", pt: { ...first, pressure: 0 }, pointerType: ptMode, button: "none", buttons: 0, modifiers, includePressure: ptMode === "pen" }));
      lastPoint = { x: first.x, y: first.y };

      await sendEvent(mouseEventPayload({ type: "mousePressed", pt: first, pointerType: ptMode, button: stroke.button, buttons: stroke.buttons, clickCount: 1, modifiers }));
      pressed = { x: first.x, y: first.y, button: stroke.button, pointerType: ptMode };
      pointsDispatched += 1;

      if (canPipeline) {
        let pendingMoves = [];
        for (let i = 1; i < stroke.points.length; i++) {
          const pt = stroke.points[i];
          if (pt.dtMs <= 2) {
            pendingMoves.push(pt);
            if (pendingMoves.length >= pipelineWindow) {
              const batch = pendingMoves;
              pendingMoves = [];
              await flushMovePipeline(batch, ptMode, stroke.buttons);
            }
          } else {
            if (pendingMoves.length > 0) {
              const batch = pendingMoves;
              pendingMoves = [];
              await flushMovePipeline(batch, ptMode, stroke.buttons);
            }
            await sendEvent(mouseEventPayload({ type: "mouseMoved", pt, pointerType: ptMode, button: "none", buttons: stroke.buttons, modifiers }));
            lastPoint = { x: pt.x, y: pt.y };
            pressed.x = pt.x;
            pressed.y = pt.y;
            pointsDispatched += 1;
            await paceWait(cdp, tabId, pt.dtMs, { sessionId, sleep, paceName });
          }
        }
        if (pendingMoves.length > 0) {
          const batch = pendingMoves;
          pendingMoves = [];
          await flushMovePipeline(batch, ptMode, stroke.buttons);
        }
      } else {
        for (let i = 1; i < stroke.points.length; i++) {
          const pt = stroke.points[i];
          await sendEvent(mouseEventPayload({ type: "mouseMoved", pt, pointerType: ptMode, button: "none", buttons: stroke.buttons, modifiers }));
          lastPoint = { x: pt.x, y: pt.y };
          pressed.x = pt.x;
          pressed.y = pt.y;
          pointsDispatched += 1;
          if (pt.dtMs > 0) await paceWait(cdp, tabId, pt.dtMs, { sessionId, sleep, paceName });
        }
      }

      const last = stroke.points[stroke.points.length - 1];
      await sendEvent(mouseEventPayload({ type: "mouseReleased", pt: { ...last, pressure: 0 }, pointerType: ptMode, button: stroke.button, buttons: 0, clickCount: 1, modifiers }));
      pressed = null;
      lastPoint = { x: last.x, y: last.y };
      setLastCursor(tabId, lastPoint);
      strokesCompleted += 1;

      if (onStrokeComplete) await onStrokeComplete({ index: sIdx, strokesTotal: batchPlan.strokesTotal, point: lastPoint });
      if (stroke.pauseAfterMs > 0 && sIdx < batchPlan.strokes.length - 1) {
        await paceWait(cdp, tabId, stroke.pauseAfterMs, { sessionId, sleep, paceName });
      }
    }
  } catch (err) {
    caught = err;
  } finally {
    if (pressed) {
      try {
        await cdp.send(
          tabId,
          "Input.dispatchMouseEvent",
          mouseEventPayload({ type: "mouseReleased", pt: { x: pressed.x, y: pressed.y, pressure: 0 }, pointerType: pressed.pointerType, button: pressed.button, buttons: 0, clickCount: 1, modifiers }),
          { sessionId },
        );
        cleanupRelease = true;
        setLastCursor(tabId, { x: pressed.x, y: pressed.y });
      } catch (ce) {
        cleanupError = String(ce?.message ?? ce);
      }
      pressed = null;
    }
  }

  if (caught) {
    caught.details = {
      ...(caught.details && typeof caught.details === "object" ? caught.details : {}),
      strokesCompleted,
      strokesTotal: batchPlan.strokesTotal,
      pointsDispatched,
      cleanupRelease,
      ...(cleanupError ? { cleanupError } : {}),
    };
    throw caught;
  }

  const measuredMs = Math.max(0, Date.now() - startedAt);
  return {
    via: "cdp",
    pace: paceName,
    strokesTotal: batchPlan.strokesTotal,
    strokesCompleted,
    pointsDispatched,
    transitDispatched,
    intendedMs: batchPlan.intendedMs,
    measuredMs,
    stopped,
    cleanupRelease,
    lastPoint,
    bounds: batchPlan.bounds,
  };
}
