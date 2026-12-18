// Timestamped human session log (wave 3B, lane K).
//
// The log stores only events the caller actually observed. Derived metrics are
// computed from those timestamps; when a metric has too few samples it returns
// `claim: null` and a reason instead of an invented fatigue/circadian value.

const finite = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const round = (v, p = 100) => (Number.isFinite(v) ? Math.round(v * p) / p : null);
const clamp0 = (v) => Math.max(0, finite(v));

export function createSessionLog({ id = null, now = Date.now() } = {}) {
  return { id, startedAt: finite(now, Date.now()), events: [] };
}

export function recordSessionEvent(log, type, data = {}, now = Date.now()) {
  if (!log || !Array.isArray(log.events)) throw new Error("session log required");
  const at = finite(now, Date.now());
  log.events.push({ type: String(type), at, data: data && typeof data === "object" ? { ...data } : { value: data } });
  log.events.sort((a, b) => a.at - b.at);
  return log.events[log.events.length - 1];
}

function meanStats(values = []) {
  const a = values.filter((v) => Number.isFinite(v) && v >= 0).sort((x, y) => x - y);
  if (!a.length) return { count: 0, mean: null, p50: null, p95: null };
  const at = (q) => a[Math.min(a.length - 1, Math.floor((a.length - 1) * q))];
  return { count: a.length, mean: round(a.reduce((n, v) => n + v, 0) / a.length), p50: round(at(0.5)), p95: round(at(0.95)) };
}

function ofType(log, type) {
  return (log.events || []).filter((e) => e.type === type);
}

export function sessionSummary(log, { idleMs = 2000, breakMs = 30000, minFatigueSamples = 8 } = {}) {
  const events = Array.isArray(log?.events) ? log.events.slice().sort((a, b) => a.at - b.at) : [];
  if (!events.length) {
    return { samples: 0, durationMs: 0, activeMs: 0, idleMs: 0, idleSegments: 0, pages: { count: 0, urls: [], dwell: [] }, scrollDepth: { samples: 0, maxY: 0, maxRatio: null }, dwell: { totalMs: 0, mean: null }, warmUp: null, pacing: meanStats([]), breaks: [], breakCount: 0, fatigue: { samples: 0, claim: null, reason: "no_samples" }, coldStart: null, circadian: null, circadianReason: "no_circadian_samples" };
  }
  const start = finite(log.startedAt, events[0].at);
  const end = events[events.length - 1].at;
  const gaps = [];
  for (let i = 1; i < events.length; i++) gaps.push({ gapMs: clamp0(events[i].at - events[i - 1].at), from: events[i - 1], to: events[i] });
  const idleGaps = gaps.filter((g) => g.gapMs >= idleMs);
  const breakGaps = gaps.filter((g) => g.gapMs >= breakMs);
  const idleTotal = idleGaps.reduce((n, g) => n + g.gapMs, 0);
  // Pages and per-page dwell.
  const pageEvents = ofType(log, "page");
  const urls = [];
  const dwell = [];
  let pageStart = start, currentUrl = null;
  for (const e of pageEvents) {
    const url = String(e.data?.url ?? "");
    if (currentUrl !== null) dwell.push({ url: currentUrl, ms: clamp0(e.at - pageStart), at: pageStart });
    currentUrl = url; pageStart = e.at;
    if (url && !urls.includes(url)) urls.push(url);
  }
  if (currentUrl !== null) dwell.push({ url: currentUrl, ms: clamp0(end - pageStart), at: pageStart });
  const reads = ofType(log, "read").length;
  // Scroll depth from observed offsets only.
  const scrollEvents = ofType(log, "scroll").map((e) => ({ y: clamp0(e.data?.y ?? e.data?.scrollY), ratio: Number.isFinite(Number(e.data?.ratio)) ? Number(e.data.ratio) : null }));
  const maxY = scrollEvents.reduce((n, s) => Math.max(n, s.y), 0);
  const maxRatio = scrollEvents.reduce((n, s) => (s.ratio === null ? n : Math.max(n ?? 0, s.ratio)), null);
  // Warm-up / cold start: first activity after session start.
  const firstAction = events.find((e) => ["key", "keydown", "click", "move"].includes(e.type));
  const firstMove = events.find((e) => e.type === "move");
  // Typing cadence samples: gaps between key events (usable for fatigue only).
  const keys = events.filter((e) => e.type === "key" || e.type === "keydown");
  const keyGaps = [];
  for (let i = 1; i < keys.length; i++) keyGaps.push(clamp0(keys[i].at - keys[i - 1].at));
  let fatigue = { samples: keyGaps.length, claim: null, reason: "insufficient_samples", minSamples: minFatigueSamples };
  if (keyGaps.length >= minFatigueSamples) {
    const half = Math.floor(keyGaps.length / 2);
    const firstHalf = meanStats(keyGaps.slice(0, half)).mean;
    const secondHalf = meanStats(keyGaps.slice(half)).mean;
    const delta = firstHalf === null || secondHalf === null ? null : round(secondHalf - firstHalf);
    fatigue = { samples: keyGaps.length, firstHalfMeanMs: firstHalf, secondHalfMeanMs: secondHalf, deltaMs: delta, claim: delta !== null && delta > 0 ? "slowing" : "stable", reason: null };
  }
  return {
    samples: events.length,
    durationMs: round(clamp0(end - start), 10),
    activeMs: round(clamp0(end - start - idleTotal), 10),
    idleMs: round(idleTotal, 10),
    idleSegments: idleGaps.length,
    bounces: ofType(log, "bounce").length,
    pages: { count: urls.length, urls, dwell, reads },
    scrollDepth: { samples: scrollEvents.length, maxY: round(maxY), maxRatio: maxRatio === null ? null : round(maxRatio, 1000) },
    dwell: { totalMs: round(dwell.reduce((n, d) => n + d.ms, 0)), mean: meanStats(dwell.map((d) => d.ms)).mean, perPage: dwell },
    warmUp: firstAction ? { firstActionMs: round(clamp0(firstAction.at - start), 10), firstMoveMs: firstMove ? round(clamp0(firstMove.at - start), 10) : null } : null,
    pacing: meanStats(gaps.map((g) => g.gapMs)),
    breaks: breakGaps.map((g) => ({ startAt: g.from.at, durationMs: round(g.gapMs), type: g.to.type })),
    breakCount: breakGaps.length,
    fatigue,
    coldStart: firstAction ? { firstEventMs: round(clamp0(events[0].at - start), 10), firstActionMs: round(clamp0(firstAction.at - start), 10) } : null,
    circadian: null,
    circadianReason: "no_circadian_samples",
  };
}

// Session-level reading simulation (saccade + fixation dwell plan).
export function simulateReadingPlan({ wordCount = 120, wpm = 220, viewportHeight = 800, saccadePx = 180 } = {}) {
  const words = Math.max(1, Math.round(finite(wordCount, 120)));
  const speed = Math.max(80, Math.min(450, finite(wpm, 220)));
  const totalDwellMs = Math.round((words / speed) * 60000);
  const fixations = Math.max(1, Math.min(20, Math.ceil(words / 28)));
  const stepPx = Math.max(40, Math.min(Math.round(finite(viewportHeight, 800) * 0.45), Math.round(finite(saccadePx, 180))));
  const basePause = Math.max(120, Math.round(totalDwellMs / fixations));
  const steps = Array.from({ length: fixations }, (_, i) => ({
    index: i,
    deltaY: i === 0 ? 0 : stepPx,
    dwellMs: Math.round(basePause * (0.85 + 0.3 * ((i % 3) / 2))),
  }));
  return {
    wordCount: words,
    wpm: speed,
    fixations,
    totalDwellMs: steps.reduce((s, x) => s + x.dwellMs, 0),
    totalScrollPx: steps.reduce((s, x) => s + x.deltaY, 0),
    steps,
  };
}

// Session pacing & fatigue curve multiplier from observed session log.
export function sessionPacingMultiplier(log, { now = Date.now(), warmUpMs = 30000, fatigueStartMs = 300000 } = {}) {
  const start = finite(log?.startedAt, now);
  const elapsedMs = clamp0(finite(now, Date.now()) - start);
  const wMs = Math.max(1000, finite(warmUpMs, 30000));
  const fMs = Math.max(wMs + 1000, finite(fatigueStartMs, 300000));
  let phase = "steady", speedMultiplier = 1, dwellMultiplier = 1, recommendedTypoRate = 0.012;
  if (elapsedMs < wMs) {
    phase = "warm_up";
    const u = elapsedMs / wMs;
    speedMultiplier = round(0.82 + 0.18 * u, 1000);
    dwellMultiplier = round(1.22 - 0.22 * u, 1000);
    recommendedTypoRate = round(0.018 - 0.006 * u, 10000);
  } else if (elapsedMs > fMs) {
    phase = "fatigued";
    const over = Math.min(1, (elapsedMs - fMs) / Math.max(60000, fMs));
    speedMultiplier = round(1 - 0.2 * over, 1000);
    dwellMultiplier = round(1 + 0.28 * over, 1000);
    recommendedTypoRate = round(0.012 + 0.025 * over, 10000);
  }
  return { phase, elapsedMs: round(elapsedMs, 10), speedMultiplier, dwellMultiplier, recommendedTypoRate };
}
