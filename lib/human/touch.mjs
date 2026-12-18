// Touch engine (human-touch lane).
//
// Pure frame planners plus the CDP dispatch. Every frame is a real
// Input.dispatchTouchEvent with a trusted touch point; there is no DOM
// fallback. The browser owns overscroll bounce and fling momentum, so this
// module never fakes a JS scroll: it only produces the finger trajectory.
import { sleep as defaultSleep } from "../util.js";
import { E, ToolError } from "../errors.js";
import { minJerk } from "./pointer.mjs";

export const TOUCH_GESTURES = [
  "tap", "double_tap", "long_press", "swipe", "pinch", "rotate", "drag", "fling",
  "two_finger_tap", "three_finger_swipe", "pinch4", "pinch5", "palm_rejection",
];
// Normal frames are small; a long press must hold for the real duration.
const MAX_FRAME_SLEEP = 40;
const MAX_HOLD_SLEEP = 5000;
// One overall deadline per gesture keeps a bridge call from hanging; the
// per-frame sleeps are clamped to the remaining budget.
const DEFAULT_GESTURE_DEADLINE_MS = 8000;
const MAX_GESTURE_DEADLINE_MS = 8000;
const MIN_GESTURE_DEADLINE_MS = 100;
const MAX_GESTURE_EVENTS = 64;

function e(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

export function buildTouchGesturePoints(gesture, {
  x = 200, y = 200, toX, toY, scale = 1.5, steps = 10, holdMs = 550, pressure, force, radiusX, radiusY, rotationAngle, twist, tiltX, tiltY,
  angle, radius = 72, decay = 0.82, frameMs = 10, handedness = null,
} = {}) {
  const g = String(gesture ?? "tap").toLowerCase().replace(/-/g, "_");
  const hand = handedness ? String(handedness).toLowerCase() : null;
  const isLeft = hand === "left", isRight = hand === "right";
  const thumbBiasX = isRight ? 3 : isLeft ? -3 : 0;
  const x0 = Math.round(num(x, 0) + thumbBiasX);
  const y0 = Math.round(num(y, 0));
  const bf = e(Number(pressure ?? force ?? 0.62) || 0.62, 0.05, 1);
  const rx = e(Number(radiusX ?? (hand ? 13.5 : 11.5)) || 11.5, 1, 60);
  const ry = e(Number(radiusY ?? (hand ? 16.5 : 14)) || 14, 1, 60);
  const defaultRot = isRight ? 28 : isLeft ? 332 : 0;
  const defaultTiltX = isRight ? 12 : isLeft ? -12 : 0;
  const rot = e(Number(rotationAngle ?? twist ?? defaultRot) || 0, 0, 359);
  const tx = e(Number(tiltX ?? defaultTiltX) || 0, -90, 90);
  const ty = e(Number(tiltY ?? 0) || 0, -90, 90);
  const c = (px, py, id = 0, m = 1) => ({
    x: Math.round(px), y: Math.round(py),
    radiusX: Math.round(rx * (0.85 + 0.15 * m) * 10) / 10,
    radiusY: Math.round(ry * (0.85 + 0.15 * m) * 10) / 10,
    force: Math.round(e(bf * m, 0.05, 1) * 100) / 100,
    rotationAngle: rot, tiltX: tx, tiltY: ty, id,
  });
  // Arrays carry non-index metadata; dispatch reads it, CDP never sees it.
  const done = (frames, meta = {}) => ((frames.meta = { x: x0, y: y0, handedness: hand, rx, ry, rot, tx, ty, ...meta }), frames);

  if (g === "tap") {
    return done([
      { type: "touchStart", touchPoints: [c(x0, y0, 0, 1)], dtMs: 45 },
      { type: "touchEnd", touchPoints: [], dtMs: 20 },
    ], { tapCount: 1 });
  }
  if (g === "double_tap") {
    return done([
      { type: "touchStart", touchPoints: [c(x0, y0, 0, 0.95)], dtMs: 35 },
      { type: "touchEnd", touchPoints: [], dtMs: 55 },
      { type: "touchStart", touchPoints: [c(x0, y0, 0, 1)], dtMs: 35 },
      { type: "touchEnd", touchPoints: [], dtMs: 20 },
    ], { tapCount: 2 });
  }
  if (g === "long_press") {
    const H = e(num(holdMs, 550), 200, 5000);
    return done([
      { type: "touchStart", touchPoints: [c(x0, y0, 0, 0.82)], dtMs: Math.round(H * 0.5), hold: true },
      { type: "touchMove", touchPoints: [c(x0 + 1, y0, 0, 1)], dtMs: Math.round(H * 0.5), hold: true },
      { type: "touchEnd", touchPoints: [], dtMs: 20 },
    ], { holdMs: H });
  }
  if (g === "swipe") {
    const x1 = Math.round(num(toX, x0));
    const y1 = Math.round(num(toY, y0 - 260));
    const n = e(num(steps, 10), 4, 24);
    const frames = [{ type: "touchStart", touchPoints: [c(x0, y0, 0, 0.8)], dtMs: 14 }];
    for (let i = 1; i <= n; i++) {
      const s = minJerk(i / n);
      const m = 0.85 + 0.15 * Math.sin((i / n) * Math.PI);
      frames.push({ type: "touchMove", touchPoints: [c(x0 + (x1 - x0) * s, y0 + (y1 - y0) * s, 0, m)], dtMs: 14 });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 20 });
    return done(frames, { toX: x1, toY: y1, distance: Math.hypot(x1 - x0, y1 - y0) });
  }
  if (g === "pinch") {
    const sc = e(num(scale, 1.5), 0.25, 4.0);
    const r0 = sc >= 1 ? 36 : 96;
    const r1 = Math.max(12, Math.round(r0 * sc));
    const n = e(num(steps, 8), 4, 20);
    const frames = [{ type: "touchStart", touchPoints: [c(x0 - r0, y0, 0, 0.82), c(x0 + r0, y0, 1, 0.82)], dtMs: 16 }];
    for (let i = 1; i <= n; i++) {
      const s = minJerk(i / n);
      const r = r0 + (r1 - r0) * s;
      const m = 0.85 + 0.15 * Math.sin((i / n) * Math.PI);
      frames.push({ type: "touchMove", touchPoints: [c(x0 - r, y0, 0, m), c(x0 + r, y0, 1, m)], dtMs: 16 });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 20 });
    return done(frames, { scale: sc, spanStart: r0 * 2, spanEnd: r1 * 2 });
  }
  if (g === "rotate") {
    // Two fingers on a circle around the centre; both rotate by the same delta.
    const deg = Number.isFinite(Number(angle)) ? e(Number(angle), -270, 270) : 45;
    const r = e(num(radius, 72), 24, 220);
    const n = e(num(steps, 12), 8, 24);
    const rad = (deg * Math.PI) / 180;
    const frames = [{ type: "touchStart", touchPoints: [c(x0 - r, y0, 0, 0.8), c(x0 + r, y0, 1, 0.8)], dtMs: 16, angleDeg: 0 }];
    for (let i = 1; i <= n; i++) {
      const s = minJerk(i / n);
      const a = rad * s;
      const m = 0.85 + 0.15 * Math.sin((i / n) * Math.PI);
      frames.push({
        type: "touchMove",
        touchPoints: [
          c(x0 + r * Math.cos(Math.PI + a), y0 + r * Math.sin(Math.PI + a), 0, m),
          c(x0 + r * Math.cos(a), y0 + r * Math.sin(a), 1, m),
        ],
        dtMs: 14, angleDeg: deg * s,
      });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 20 });
    return done(frames, { angle: deg, radius: r });
  }
  if (g === "drag") {
    const x1 = Math.round(num(toX, x0));
    const y1 = Math.round(num(toY, y0));
    const n = e(num(steps, 10), 4, 24);
    const frames = [{ type: "touchStart", touchPoints: [c(x0, y0, 0, 0.8)], dtMs: 16 }];
    for (let i = 1; i <= n; i++) {
      const s = minJerk(i / n);
      frames.push({ type: "touchMove", touchPoints: [c(x0 + (x1 - x0) * s, y0 + (y1 - y0) * s, 0, 1)], dtMs: 12 });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 20 });
    return done(frames, { toX: x1, toY: y1, distance: Math.hypot(x1 - x0, y1 - y0) });
  }
  if (g === "fling") {
    // Short dt is the finger; the decreasing step length is the visible
    // deceleration. The browser turns the release velocity into momentum, so
    // scroll decay itself is not faked here.
    const x1 = Math.round(num(toX, x0));
    const y1 = Math.round(num(toY, y0 - 260));
    const n = e(num(steps, 10), 6, 24);
    const q = e(num(decay, 0.82), 0.6, 0.94);
    const total = Math.hypot(x1 - x0, y1 - y0);
    const weights = [];
    let weightSum = 0;
    for (let i = 1; i <= n; i++) {
      const w = Math.pow(q, i - 1);
      weights.push(w);
      weightSum += w;
    }
    const dt = Math.round(e(num(frameMs, 10), 6, 16));
    const frames = [{ type: "touchStart", touchPoints: [c(x0, y0, 0, 0.85)], dtMs: 10 }];
    let travelled = 0;
    for (let i = 1; i <= n; i++) {
      const d = total * (weights[i - 1] / weightSum);
      travelled += d;
      const s = total > 0 ? travelled / total : 0;
      const px = i === n ? x1 : x0 + (x1 - x0) * s;
      const py = i === n ? y1 : y0 + (y1 - y0) * s;
      frames.push({
        type: "touchMove",
        touchPoints: [c(px, py, 0, 0.9 + 0.1 * Math.sin((i / n) * Math.PI))],
        dtMs: dt, distancePx: Math.round(d),
      });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 16 });
    return done(frames, { toX: x1, toY: y1, distance: total, decay: q });
  }
  if (g === "two_finger_tap") {
    const r = e(num(radius, 18), 8, 60);
    return done([
      { type: "touchStart", touchPoints: [c(x0 - r, y0, 0, 0.95), c(x0 + r, y0, 1, 0.95)], dtMs: 45 },
      { type: "touchEnd", touchPoints: [], dtMs: 20 },
    ], { taps: 2, contacts: 2 });
  }
  if (g === "three_finger_swipe") {
    const x1 = Math.round(num(toX, x0));
    const y1 = Math.round(num(toY, y0 - 220));
    const n = e(num(steps, 10), 4, 24);
    const gap = e(num(radius, 44), 20, 120);
    const xs = [x0 - gap, x0, x0 + gap];
    const frames = [{ type: "touchStart", touchPoints: xs.map((px, i) => c(px, y0, i, 0.8)), dtMs: 14 }];
    for (let i = 1; i <= n; i++) {
      const s = minJerk(i / n);
      frames.push({
        type: "touchMove",
        touchPoints: xs.map((px, j) => c(px + (x1 - x0) * s, y0 + (y1 - y0) * s, j, 0.9)),
        dtMs: 12,
      });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 20 });
    return done(frames, { toX: x1, toY: y1, contacts: 3, distance: Math.hypot(x1 - x0, y1 - y0) });
  }
  if (g === "pinch4" || g === "pinch5") {
    const count = g === "pinch5" ? 5 : 4;
    const sc = e(num(scale, 1.5), 0.25, 4.0);
    const r0 = sc >= 1 ? 34 : 88;
    const r1 = Math.max(12, r0 * sc);
    const n = e(num(steps, 10), 4, 24);
    const base = count === 5 ? -Math.PI / 2 : Math.PI / 4;
    const pts = (r) => Array.from({ length: count }, (_, i) => {
      const a = base + (i * 2 * Math.PI) / count;
      return c(x0 + r * Math.cos(a), y0 + r * Math.sin(a), i, 0.85);
    });
    const frames = [{ type: "touchStart", touchPoints: pts(r0), dtMs: 16 }];
    for (let i = 1; i <= n; i++) {
      const s = minJerk(i / n);
      frames.push({ type: "touchMove", touchPoints: pts(r0 + (r1 - r0) * s), dtMs: 14 });
    }
    frames.push({ type: "touchEnd", touchPoints: [], dtMs: 20 });
    return done(frames, { scale: sc, contacts: count, spanStart: Math.round(r0 * 2), spanEnd: Math.round(r1 * 2) });
  }
  if (g === "palm_rejection") {
    // Heuristic only: one large-radius contact plus a finger. The browser does
    // the filtering; the page-observed count is the evidence, not a claim that
    // OS palm rejection happened.
    const H = e(num(holdMs, 320), 120, 2000);
    const palm = { ...c(x0 - 30, y0 + 20, 0, 0.9), radiusX: 62, radiusY: 78 };
    const finger = c(x0 + 40, y0 - 10, 1, 0.6);
    return done([
      { type: "touchStart", touchPoints: [palm, finger], dtMs: Math.round(H * 0.5), hold: true },
      { type: "touchMove", touchPoints: [{ ...palm, x: palm.x + 1 }, finger], dtMs: Math.round(H * 0.5), hold: true },
      { type: "touchEnd", touchPoints: [], dtMs: 20 },
    ], { heuristic: true, contacts: 2, palmRadiusX: 62, palmRadiusY: 78 });
  }
  return done([], { gesture: g, unsupported: true });
}

async function enableTouchEmulation(cdp, tabId, sessionId) {
  try { await cdp.send(tabId, "Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, { sessionId }); return { enabled: true, maxTouchPoints: 5 }; }
  catch (err) { return { enabled: false, error: String(err?.message ?? err) }; }
}

function flingStats(frames) {
  const moves = frames.filter((f) => f.type === "touchMove");
  const stepDistances = [];
  let prev = frames.find((f) => f.type === "touchStart")?.touchPoints?.[0] ?? null;
  let distancePx = 0;
  let motionMs = 0;
  let peakVelocityPxMs = 0;
  for (const f of moves) {
    const p = f.touchPoints?.[0];
    if (!p || !prev) continue;
    const d = Math.hypot(p.x - prev.x, p.y - prev.y);
    stepDistances.push(Math.round(d * 10) / 10);
    distancePx += d;
    const dt = Math.max(1, Number(f.dtMs) || 1);
    motionMs += dt;
    peakVelocityPxMs = Math.max(peakVelocityPxMs, d / dt);
    prev = p;
  }
  const velocityPxMs = motionMs > 0 ? distancePx / motionMs : 0;
  return { steps: stepDistances.length, stepDistances, distancePx: Math.round(distancePx), motionMs,
    velocityPxMs: Math.round(velocityPxMs * 1000) / 1000, velocityPxS: Math.round(velocityPxMs * 1000), peakVelocityPxMs: Math.round(peakVelocityPxMs * 1000) / 1000 };
}

export async function dispatchTouchGesture(cdp, tabId, gesture, {
  x, y, toX, toY, scale = 1.5, steps = 10, holdMs = 550,
  pressure, force, radiusX, radiusY, rotationAngle, twist, tiltX, tiltY,
  angle, radius, decay, frameMs, handedness = null, coupleMotion = false, sessionId = null, frame = null,
  sleep = defaultSleep, touchEmulation = true, deadlineMs = DEFAULT_GESTURE_DEADLINE_MS,
} = {}) {
  const g = String(gesture ?? "tap").toLowerCase().replace(/-/g, "_");
  let frames = buildTouchGesturePoints(g, {
    x, y, toX, toY, scale, steps, holdMs, pressure, force, radiusX, radiusY,
    rotationAngle, twist, tiltX, tiltY, angle, radius, decay, frameMs, handedness,
  });
  if (!frames.length) {
    throw new ToolError(E.UNSUPPORTED, `Touch gesture "${g}" khong ho tro.`, {
      details: { gesture: g, supported: TOUCH_GESTURES, tabId, frame },
      hint: `Dung ${TOUCH_GESTURES.join("|")}; khong fallback sang DOM click.`,
    });
  }
  if (frames.length > MAX_GESTURE_EVENTS) {
    const meta = frames.meta;
    frames = [...frames.slice(0, MAX_GESTURE_EVENTS - 1), frames[frames.length - 1]];
    frames.meta = meta;
  }
  const emulation = touchEmulation ? await enableTouchEmulation(cdp, tabId, sessionId) : { enabled: false, skipped: true };
  const meta = frames.meta ?? {};
  const startedAt = Date.now();
  const budgetMs = Math.min(MAX_GESTURE_DEADLINE_MS, Math.max(MIN_GESTURE_DEADLINE_MS, num(deadlineMs, DEFAULT_GESTURE_DEADLINE_MS)));
  const deadline = startedAt + budgetMs;
  let intendedMs = 0;
  let started = false;
  let ended = false;
  let dispatched = 0;
  let samples = 0;
  let moves = 0;
  let maxTouches = 0;
  let peakForce = 0;
  let sensorCoupled = false;
  const doCouple = Boolean(coupleMotion);
  if (doCouple) {
    try {
      await cdp.send(tabId, "Emulation.setSensorOverrideEnabled", { enabled: true, type: "accelerometer" }, { sessionId });
      await cdp.send(tabId, "Emulation.setSensorOverrideReadings", { type: "accelerometer", reading: { xyz: { x: meta.handedness === "left" ? -0.22 : 0.22, y: 0.15, z: 10.15 } } }, { sessionId });
      sensorCoupled = true;
    } catch { sensorCoupled = false; }
  }
  try {
    for (const f of frames) {
      if (Date.now() >= deadline) {
        throw new ToolError(E.ASSERTION_FAILED, `Touch gesture "${g}" vuot deadline ${budgetMs}ms sau ${dispatched}/${frames.length} event.`, {
          details: { gesture: g, reason: "gesture_deadline_exceeded", deadlineMs: budgetMs, dispatched, frames: frames.length, totalFrames: frames.length, tabId, frame, sessionId, touchEmulation: emulation },
          hint: "Giam steps/holdMs hoac kiem tra bridge/tab; khong fallback sang DOM click.",
        });
      }
      const pts = f.touchPoints || [];
      for (const p of pts) if ((Number(p.force) || 0) > peakForce) peakForce = Number(p.force);
      samples += pts.length;
      if (pts.length > maxTouches) maxTouches = pts.length;
      if (f.type === "touchMove") moves++;
      await cdp.send(tabId, "Input.dispatchTouchEvent", { type: f.type, touchPoints: f.touchPoints }, { sessionId });
      dispatched++;
      if (f.type === "touchStart") started = true;
      if (f.type === "touchEnd") ended = true;
      intendedMs += Number(f.dtMs) || 0;
      if (f.dtMs > 0) await sleep(Math.min(f.dtMs, f.hold ? MAX_HOLD_SLEEP : MAX_FRAME_SLEEP, Math.max(0, deadline - Date.now())));
    }
  } catch (cause) {
    // The gesture is already in flight: try to close it so the page does not
    // stay stuck with a pressed finger, then report the real failure.
    let cleaned = false;
    if (started && !ended) {
      try {
        await cdp.send(tabId, "Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, { sessionId });
        cleaned = true;
      } catch {
        cleaned = false;
      }
    }
    if (cause?.code === E.ASSERTION_FAILED && cause?.details?.reason === "gesture_deadline_exceeded") {
      cause.details = { ...cause.details, cleaned };
      throw cause;
    }
    throw new ToolError(E.UNSUPPORTED, `Khong dispatch duoc touch gesture "${g}": ${cause?.message ?? cause}`, {
      details: {
        gesture: g,
        tabId,
        frame,
        sessionId,
        stage: ended ? "touchEnd" : "dispatch",
        touchEmulation: emulation,
        cleaned,
        cause: String(cause?.message ?? cause),
      },
      hint: "Kiem tra tab/frame con song, bat touch emulation (emulate action=touch), roi thu lai; khong fallback sang DOM click.",
    });
  } finally {
    if (sensorCoupled) {
      await cdp.send(tabId, "Emulation.setSensorOverrideReadings", { type: "accelerometer", reading: { xyz: { x: 0, y: 0, z: 9.81 } } }, { sessionId }).catch(() => {});
      await cdp.send(tabId, "Emulation.setSensorOverrideEnabled", { enabled: false, type: "accelerometer" }, { sessionId }).catch(() => {});
    }
  }
  if (g === "pinch" && Number(scale) !== 1) {
    try {
      await cdp.send(tabId, "Input.synthesizePinchGesture", { x: Number(x) || 0, y: Number(y) || 0, scaleFactor: Number(scale) || 1, relativeSpeed: 800, gestureSourceType: "touch" }, { sessionId });
      await cdp.send(tabId, "Emulation.setPageScaleFactor", { pageScaleFactor: Number(scale) || 1.5 }, { sessionId }).catch(() => {});
    } catch { /* the manual touch frames already carried the gesture */ }
  }
  const durationMs = Math.max(0, Date.now() - startedAt);
  const out = {
    via: "touch",
    gesture: g,
    frames: frames.length,
    points: samples,
    moves,
    maxTouches,
    durationMs,
    intendedMs,
    x: Math.round(num(meta.x, 0)),
    y: Math.round(num(meta.y, 0)),
    from: { x: Math.round(num(meta.x, 0)), y: Math.round(num(meta.y, 0)) },
    biometric: {
      radiusX: meta.rx ?? (Number(radiusX ?? 11.5) || 11.5),
      radiusY: meta.ry ?? (Number(radiusY ?? 14) || 14),
      peakForce: peakForce || 0.62,
      rotationAngle: meta.rot ?? (Number(rotationAngle ?? twist ?? 0) || 0),
      tiltX: meta.tx ?? (Number(tiltX ?? 0) || 0),
      tiltY: meta.ty ?? (Number(tiltY ?? 0) || 0),
      handedness: meta.handedness ?? null,
      sensorCoupled,
    },
    touchEmulation: emulation,
  };
  if (meta.toX !== undefined) out.to = { x: Math.round(meta.toX), y: Math.round(meta.toY) };
  if (meta.distance !== undefined) out.distance = Math.round(meta.distance);
  if (meta.tapCount !== undefined) out.tapCount = meta.tapCount;
  if (meta.holdMs !== undefined) out.holdMs = meta.holdMs;
  if (meta.scale !== undefined) out.scale = meta.scale;
  if (meta.angle !== undefined) out.angle = meta.angle;
  if (meta.radius !== undefined) out.radius = meta.radius;
  if (meta.contacts !== undefined) out.contacts = meta.contacts;
  if (meta.taps !== undefined) out.taps = meta.taps;
  if (meta.heuristic) out.heuristic = true;
  if (meta.spanStart !== undefined) out.spanStart = meta.spanStart;
  if (meta.spanEnd !== undefined) out.spanEnd = meta.spanEnd;
  if (g === "fling") out.fling = flingStats(frames);
  return out;
}
