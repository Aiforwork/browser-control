// Measured pointer/keystroke kinematics (wave 3B, lane K).
//
// Every input is a list of samples with real timestamps; every output reports
// its sample count so a caller cannot present a planned curve as measured. No
// I/O and no randomness: pure math, unit-testable.

const finite = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const round = (v, p = 100) => (Number.isFinite(v) ? Math.round(v * p) / p : null);

export function stats(values = []) {
  const a = (Array.isArray(values) ? values : []).map((v) => finite(v)).filter((v) => v >= 0).sort((x, y) => x - y);
  if (!a.length) return { count: 0, min: null, max: null, mean: null, p50: null, p95: null, total: 0 };
  const total = a.reduce((n, v) => n + v, 0);
  const at = (q) => a[Math.min(a.length - 1, Math.floor((a.length - 1) * q))];
  return { count: a.length, min: round(a[0]), max: round(a[a.length - 1]), mean: round(total / a.length), p50: round(at(0.5)), p95: round(at(0.95)), total: round(total) };
}

// points: [{x,y,t}] with t in ms (page timeStamp or wall clock).
export function pathKinematics(points = [], { overshootPx = 1 } = {}) {
  const pts = (Array.isArray(points) ? points : [])
    .map((p) => ({ x: finite(p?.x), y: finite(p?.y), t: finite(p?.t) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const n = pts.length;
  if (n < 2) {
    return { samples: n, distance: 0, durationMs: 0, straightLine: 0, pathLength: 0, efficiency: null, curvature: null, peakVelocity: null, velocity: stats([]), acceleration: stats([]), jerk: stats([]), subMovements: 0, overshoot: { maxPx: 0, beyondPx: 0, corrected: false }, endpoints: n ? { first: { x: pts[0].x, y: pts[0].y }, last: { x: pts[0].x, y: pts[0].y } } : null };
  }
  const first = pts[0], last = pts[n - 1];
  const straightLine = Math.hypot(last.x - first.x, last.y - first.y);
  let pathLength = 0;
  const velocities = [], accelerations = [], jerks = [];
  for (let i = 1; i < n; i++) {
    const dt = pts[i].t - pts[i - 1].t;
    const dist = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    pathLength += dist;
    if (dt > 0) velocities.push({ v: dist / dt, mid: pts[i - 1].t + dt / 2, i });
  }
  for (let i = 1; i < velocities.length; i++) {
    const dt = velocities[i].mid - velocities[i - 1].mid;
    if (dt > 0) accelerations.push({ a: (velocities[i].v - velocities[i - 1].v) / dt, mid: velocities[i].mid });
  }
  for (let i = 1; i < accelerations.length; i++) {
    const dt = accelerations[i].mid - accelerations[i - 1].mid;
    if (dt > 0) jerks.push({ j: (accelerations[i].a - accelerations[i - 1].a) / dt, mid: accelerations[i].mid });
  }
  // Maximum perpendicular distance from the first->last chord.
  let curvature = 0;
  if (straightLine > 0) {
    const ux = (last.x - first.x) / straightLine, uy = (last.y - first.y) / straightLine;
    for (const p of pts) curvature = Math.max(curvature, Math.abs((p.x - first.x) * -uy + (p.y - first.y) * ux));
  }
  // Sub-movements: speed bursts separated by dips below 20% of peak.
  const peakVelocity = velocities.length ? Math.max(...velocities.map((s) => s.v)) : 0;
  let subMovements = 0, inBurst = false;
  for (const s of velocities) {
    const fast = peakVelocity > 0 && s.v >= peakVelocity * 0.25;
    const slow = peakVelocity > 0 && s.v < peakVelocity * 0.12;
    if (fast && !inBurst) { subMovements += 1; inBurst = true; } else if (slow) inBurst = false;
  }
  // Overshoot along the chord: positive projection beyond straightLine.
  let maxBeyond = 0, maxBeyondAt = -1;
  if (straightLine > 0) {
    const ux = (last.x - first.x) / straightLine, uy = (last.y - first.y) / straightLine;
    for (let i = 0; i < n; i++) {
      const beyond = (pts[i].x - first.x) * ux + (pts[i].y - first.y) * uy - straightLine;
      if (beyond > maxBeyond) { maxBeyond = beyond; maxBeyondAt = i; }
    }
  }
  // Corrected only when the overshoot happened before the final sample and the
  // path then came back onto the chord endpoint.
  const landed = maxBeyondAt >= 0 && maxBeyondAt < n - 1;
  return {
    samples: n,
    distance: round(straightLine, 10),
    durationMs: round(Math.max(0, last.t - first.t), 10),
    straightLine: round(straightLine, 10),
    pathLength: round(pathLength, 10),
    efficiency: pathLength > 0 ? round(Math.min(1, straightLine / pathLength), 1000) : null,
    curvature: round(curvature, 10),
    peakVelocity: round(peakVelocity, 1000),
    velocity: stats(velocities.map((s) => s.v)),
    acceleration: stats(accelerations.map((s) => Math.abs(s.a))),
    jerk: stats(jerks.map((s) => Math.abs(s.j))),
    subMovements,
    overshoot: { maxPx: round(Math.max(0, maxBeyond), 10), beyondPx: round(Math.max(0, maxBeyond), 10), corrected: Boolean(maxBeyond > overshootPx && landed) },
    endpoints: { first: { x: first.x, y: first.y }, last: { x: last.x, y: last.y } },
  };
}

// Fit duration = a + b * ID where ID = log2(1 + distance/width).
export function fittsFit(samples = []) {
  const rows = (Array.isArray(samples) ? samples : [])
    .map((s) => ({ id: Math.log2(1 + Math.max(1, finite(s?.distance, 1)) / Math.max(8, finite(s?.width, 24))), y: finite(s?.durationMs ?? s?.duration) }))
    .filter((r) => Number.isFinite(r.id) && Number.isFinite(r.y) && r.y >= 0);
  if (rows.length < 2) return { samples: rows.length, a: null, b: null, r2: null, reason: rows.length ? "need_at_least_2_samples" : "no_samples" };
  const mx = rows.reduce((n, r) => n + r.id, 0) / rows.length;
  const my = rows.reduce((n, r) => n + r.y, 0) / rows.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const r of rows) { sxx += (r.id - mx) ** 2; sxy += (r.id - mx) * (r.y - my); syy += (r.y - my) ** 2; }
  const b = sxx > 0 ? sxy / sxx : 0;
  const a = my - b * mx;
  const r2 = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : null;
  return { samples: rows.length, a: round(a), b: round(b), r2: round(r2, 10000), meanId: round(mx, 1000), meanDurationMs: round(my) };
}

// Hover jitter/idle drift: amplitude 0.5-3px, >=3 direction changes, net drift <1px.
export function hoverJitter(samples = []) {
  const pts = (Array.isArray(samples) ? samples : []).map((p) => ({ x: finite(p?.x), y: finite(p?.y), t: finite(p?.t) })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 2) return { samples: pts.length, amplitude: 0, directionChanges: 0, netDrift: 0, meanRadius: 0, isJitter: false };
  const cx = pts.reduce((n, p) => n + p.x, 0) / pts.length, cy = pts.reduce((n, p) => n + p.y, 0) / pts.length;
  const radius = pts.map((p) => Math.hypot(p.x - cx, p.y - cy));
  let directionChanges = 0, prevDx = 0, prevDy = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = Math.sign(pts[i].x - pts[i - 1].x), dy = Math.sign(pts[i].y - pts[i - 1].y);
    if ((dx && prevDx && dx !== prevDx) || (dy && prevDy && dy !== prevDy)) directionChanges += 1;
    if (dx) prevDx = dx;
    if (dy) prevDy = dy;
  }
  const netDrift = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
  const amplitude = Math.max(...radius);
  return { samples: pts.length, amplitude: round(amplitude, 100), directionChanges, netDrift: round(netDrift, 100), meanRadius: round(radius.reduce((n, r) => n + r, 0) / radius.length, 100), isJitter: amplitude >= 0.5 && amplitude <= 3 && directionChanges >= 3 && netDrift < 1 };
}

// Keystroke dwell/flight from page timestamps + cadence + correction rate.
export function keystrokeMetrics(events = []) {
  const list = (Array.isArray(events) ? events : []).filter((e) => e && (e.type === "keydown" || e.type === "keyup"));
  const dwell = [], flight = [], downs = [];
  const downAt = new Map();
  let lastUp = null, first = null, last = null;
  for (const e of list) {
    const ts = finite(e.timeStamp ?? e.t, NaN);
    if (!Number.isFinite(ts)) continue;
    if (first === null) first = ts;
    last = ts;
    const key = String(e.key ?? "");
    if (e.type === "keydown") {
      if (lastUp !== null) flight.push(Math.max(0, ts - lastUp));
      downAt.set(key, ts); downs.push({ key, t: ts });
    } else {
      const start = downAt.get(key);
      if (start !== undefined) { dwell.push(Math.max(0, ts - start)); downAt.delete(key); }
      lastUp = ts;
    }
  }
  const durationMs = first === null ? 0 : Math.max(0, last - first);
  const backspaces = downs.filter((d) => d.key === "Backspace").length;
  return {
    samples: list.length,
    keys: downs.length,
    durationMs: round(durationMs, 10),
    dwell: stats(dwell),
    flight: stats(flight),
    cadenceKeysPerSec: durationMs > 0 ? round((downs.length / durationMs) * 1000, 1000) : null,
    backspaces,
    correctionRate: downs.length ? round(backspaces / downs.length, 10000) : null,
  };
}

export function hoverIntentMs({ enterAt, commitAt } = {}) {
  const enter = finite(enterAt, NaN), commit = finite(commitAt, NaN);
  if (!Number.isFinite(enter) || !Number.isFinite(commit) || commit < enter) return null;
  return round(commit - enter, 10);
}

// Hick-Hyman law: decision latency T = baseMs + slopeMs * log2(choices + 1).
export function hicksDecisionMs(choiceCount = 2, { baseMs = 150, slopeMs = 115, minMs = 120, maxMs = 1800 } = {}) {
  const n = Math.max(1, Math.round(finite(choiceCount, 2)));
  return Math.round(Math.min(maxMs, Math.max(minMs, finite(baseMs, 150) + finite(slopeMs, 115) * Math.log2(n + 1))));
}

// Sigma-Lognormal neuromotor feature extraction (Plamondon / BeCAPTCHA-Mouse).
function withTimestamps(points = []) {
  const list = Array.isArray(points) ? points : [];
  let acc = 0;
  return list.map((p, i) => {
    if (Number.isFinite(Number(p?.t)) && (i === 0 || Number(p.t) > 0)) {
      acc = Number(p.t);
      return { x: finite(p?.x), y: finite(p?.y), t: acc };
    }
    acc += Math.max(1, finite(p?.dtMs, 10));
    return { x: finite(p?.x), y: finite(p?.y), t: i === 0 ? 0 : acc };
  });
}

export function sigmaLognormalFit(points = []) {
  const pts = withTimestamps(points);
  const pk = pathKinematics(pts);
  if (pk.samples < 4 || !(pk.durationMs > 0) || !(pk.pathLength > 0)) {
    return { samples: pk.samples, strokes: 0, logMu: null, logSigma: null, skewness: null, peakToMeanRatio: null, isBiometricHuman: false, reason: "insufficient_samples" };
  }
  const t0 = pts[0].t;
  const logTimes = [], weights = [];
  for (let i = 1; i < pts.length; i++) {
    const dt = Math.max(1, pts[i].t - pts[i - 1].t);
    const v = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) / dt;
    const relT = Math.max(1, (pts[i].t + pts[i - 1].t) / 2 - t0);
    if (v > 0) { logTimes.push(Math.log(relT)); weights.push(v); }
  }
  const wSum = weights.reduce((a, b) => a + b, 0) || 1;
  const mu = logTimes.reduce((s, lt, i) => s + lt * weights[i], 0) / wSum;
  const variance = logTimes.reduce((s, lt, i) => s + weights[i] * ((lt - mu) ** 2), 0) / wSum;
  const sigma = Math.max(0.05, Math.sqrt(Math.max(0, variance)));
  const skewness = round((Math.exp(sigma * sigma) + 2) * Math.sqrt(Math.max(0, Math.exp(sigma * sigma) - 1)), 1000);
  const meanV = pk.velocity?.mean || 0.001;
  const ratio = round((pk.peakVelocity || 0) / Math.max(0.001, meanV), 1000);
  const strokes = Math.max(1, pk.subMovements || 1);
  return {
    samples: pk.samples,
    strokes,
    amplitudeD: pk.pathLength,
    logMu: round(mu, 1000),
    logSigma: round(sigma, 1000),
    skewness,
    peakToMeanRatio: ratio,
    isBiometricHuman: Boolean(sigma >= 0.08 && sigma <= 1.4 && ratio >= 1.15 && pk.efficiency < 0.999),
    reason: null,
  };
}

// Accot-Zhai Steering Law: tunnel index of difficulty ID = A / W and corridor check.
export function steeringLawMetrics(points = [], { corridorWidth = 24, a = 80, b = 45 } = {}) {
  const pk = pathKinematics(withTimestamps(points));
  const w = Math.max(4, finite(corridorWidth, 24));
  const id = pk.pathLength > 0 ? round(pk.pathLength / w, 1000) : 0;
  const expectedMs = round(finite(a, 80) + finite(b, 45) * id, 10);
  const maxDev = pk.curvature ?? 0;
  return {
    samples: pk.samples,
    tunnelLength: pk.pathLength,
    corridorWidth: w,
    indexOfDifficulty: id,
    expectedDurationMs: expectedMs,
    measuredDurationMs: pk.durationMs,
    maxLateralDeviationPx: maxDev,
    inCorridor: pk.samples >= 2 && maxDev <= w / 2 + 1,
  };
}
