// Human scroll engine (human-scroll lane).
//
// Pure planning helpers only: the CDP dispatch, DOM probes and tool wiring live
// in lib/tools/scroll.js. Keeping the math here makes the momentum/backtrack
// invariants unit-testable without a browser.
import { minJerk } from "./pointer.mjs";

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function integer(value, fallback = 0) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? n : fallback;
}

// Wheel plan for one burst.
// - wheel: one notched event (legacy, deterministic).
// - smooth: min-jerk velocity profile, several decelerating notches.
// - inertia: geometric momentum decay (human default). Deltas are non-increasing
//   in magnitude and the last step carries the rounding remainder so the sum is
//   exactly the requested delta.
export function buildWheelPlan({
  deltaX = 0,
  deltaY = 0,
  mode = "wheel",
  steps,
  notch = 100,
  momentum = 0.9,
  rng = Math.random,
} = {}) {
  const totalX = integer(deltaX);
  const totalY = integer(deltaY);
  const kind = String(mode ?? "wheel").toLowerCase();
  const distance = Math.max(Math.abs(totalX), Math.abs(totalY));
  if (!distance) return { mode: kind, steps: [], totalX: 0, totalY: 0, intendedMs: 0 };

  const requested = integer(steps, 0);
  const byNotch = Math.ceil(distance / Math.max(20, integer(notch, 100)));
  const count = kind === "wheel" ? 1 : clamp(requested || byNotch, 3, 12);
  const weights = [];

  if (kind === "smooth") {
    let previous = 0;
    for (let i = 1; i <= count; i++) {
      const current = minJerk(i / count);
      weights.push(Math.max(0.01, current - previous));
      previous = current;
    }
  } else {
    const decay = clamp(Number(momentum) || 0.9, 0.5, 0.98);
    let weight = 1;
    for (let i = 0; i < count; i++) {
      weights.push(weight);
      weight *= decay;
    }
  }

  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const out = [];
  let sentX = 0;
  let sentY = 0;
  for (let i = 0; i < count; i++) {
    const last = i === count - 1;
    const stepX = last ? totalX - sentX : Math.round((totalX * weights[i]) / weightSum);
    const stepY = last ? totalY - sentY : Math.round((totalY * weights[i]) / weightSum);
    sentX += stepX;
    sentY += stepY;
    const base = kind === "inertia" ? 16 + (i / Math.max(1, count - 1)) * 10 : 14;
    const dtMs = clamp(Math.round(base + (kind === "wheel" ? 0 : rng() * 4)), 8, 40);
    // Keep the first slot even for a zero step so a plan always has a shape.
    if (stepX || stepY || !out.length) out.push({ deltaX: stepX, deltaY: stepY, dtMs });
  }
  return {
    mode: kind,
    steps: out,
    totalX,
    totalY,
    intendedMs: out.reduce((sum, step) => sum + step.dtMs, 0),
  };
}

// Human backtrack: 5-15% of the travelled distance, opposite sign, never more
// than the distance itself and never below a small minimum when the trip is
// long enough to be worth correcting.
export function backtrackDelta(total, { ratio = 0.1, minPx = 8 } = {}) {
  const travelled = integer(total);
  if (!travelled) return 0;
  const share = clamp(Number(ratio) || 0.1, 0.03, 0.25);
  const magnitude = clamp(
    Math.round(Math.abs(travelled) * share),
    Math.min(minPx, Math.abs(travelled)),
    Math.abs(travelled),
  );
  return -Math.sign(travelled) * magnitude;
}

export function planPageScroll({ direction = "down", count = 1, viewportHeight = 800, overlap = 0.9 } = {}) {
  const sign = /^up$/i.test(String(direction)) ? -1 : 1;
  const pages = clamp(integer(count, 1) || 1, 1, 10);
  const height = Math.max(200, integer(viewportHeight, 800));
  return {
    direction: sign < 0 ? "up" : "down",
    count: pages,
    deltaX: 0,
    deltaY: Math.round(sign * pages * height * clamp(Number(overlap) || 0.9, 0.5, 1)),
  };
}

export function normalizeAlign(align) {
  const value = String(align ?? "center").toLowerCase();
  if (value === "start" || value === "top" || value === "begin") return "start";
  if (value === "end" || value === "bottom") return "end";
  if (value === "nearest") return "nearest";
  return "center";
}

// Viewport intersection test shared by `until` and `scroll_into_view`.
export function boxVisible(box, viewport = {}) {
  if (!box) return false;
  const width = Number(box.w ?? box.width) || 0;
  const height = Number(box.h ?? box.height) || 0;
  const x = Number(box.x) || 0;
  const y = Number(box.y) || 0;
  const vw = Number(viewport.w) || 1280;
  const vh = Number(viewport.h) || 800;
  return width > 0 && height > 0 && x < vw && y < vh && x + width > 0 && y + height > 0;
}

// Self-contained page probe for `until:{selector|text}`. The marker comment is
// deliberate: tests and traces can tell this expression apart from a resolver.
export function untilProbeExpression({ selector, text } = {}) {
  const wantedSelector = selector ? JSON.stringify(String(selector)) : "null";
  const wantedText = text ? JSON.stringify(String(text)) : "null";
  return `(()=>{/*oc-until*/const sel=${wantedSelector},txt=${wantedText};const vis=(b)=>!!b&&b.width>0&&b.height>0&&b.bottom>0&&b.right>0&&b.top<innerHeight&&b.left<innerWidth;if(sel){const el=document.querySelector(sel);if(!el)return{visible:false,reason:"no_match"};const b=el.getBoundingClientRect();return{visible:vis(b),reason:vis(b)?null:"offscreen",box:{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}};}if(txt){const walker=document.createTreeWalker(document.body||document.documentElement,NodeFilter.SHOW_TEXT);let node;while((node=walker.nextNode())){const at=(node.nodeValue||"").indexOf(txt);if(at<0)continue;const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+txt.length);const b=range.getBoundingClientRect();if(vis(b))return{visible:true,reason:null,kind:"text"};}return{visible:false,reason:"text_not_visible"};}return{visible:false,reason:"no_target"};})()`;
}
