// lib/perception.js - M02 v2 perception primitives used by the shipped
// runtime and by unit/self-tests.
//
//   computeSnapshotMerkleDiff()  - region-level Merkle fingerprints + 4-tier
//                                  ContextCraft rendering (TREE/SIGS/SKEL/FULL)
//   verifyAndAlignElementActionability() - 5-point elementsFromPoint occlusion
//                                  probe + scroll-into-view-center alignment
import { checkElementActionability } from "./actionability.js";

/** FNV-1a 32-bit hash -> unsigned int. Deterministic, no crypto dependency. */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const INTERACTIVE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch",
  "menuitem", "tab", "option", "slider", "spinbutton", "listbox", "textarea",
]);
const LANDMARK = new Set([
  "main", "navigation", "banner", "contentinfo", "complementary", "form", "region",
  "dialog", "search", "article", "list", "table", "toolbar", "menu",
]);

export const SNAPSHOT_TIERS = ["TREE", "SIGS", "SKEL", "FULL"];

function entryLine(e, tier) {
  const role = e.role || "node";
  const name = String(e.name || "").replace(/\s+/g, " ").trim();
  const ref = e.ref ? ` [${e.ref}]` : "";
  if (tier === "SIGS") return `${role}${ref} "${name.slice(0, 24)}"`;
  if (tier === "SKEL") return `${role}${ref} "${name.slice(0, 48)}"${e.value ? ` =${String(e.value).slice(0, 16)}` : ""}`;
  const flags = e.flags ? ` {${e.flags}}` : "";
  return `${role}${ref} "${name.slice(0, 120)}"${e.value ? ` =${String(e.value).slice(0, 60)}` : ""}${flags}`;
}

function keyOf(e) {
  return [e.frame || "", e.role || "", e.name || "", e.value || "", e.flags || ""].join("\u0001");
}

/**
 * Split a flat entry list into regions: each landmark entry opens a new region
 * that collects the following non-landmark entries (document order).
 */
export function splitRegions(entries = []) {
  const regions = [];
  let cur = { label: "(page)", entries: [] };
  for (const e of entries) {
    if (LANDMARK.has(e.role) && (e.name || e.role !== "region")) {
      if (cur.entries.length || regions.length === 0) regions.push(cur);
      cur = { label: `${e.role}${e.name ? ` "${String(e.name).slice(0, 28)}"` : ""}`, entries: [e] };
    } else cur.entries.push(e);
  }
  regions.push(cur);
  return regions.filter((r) => r.entries.length);
}

export function regionHash(region) {
  return fnv1a(region.entries.map(keyOf).join("\u0002"));
}

/**
 * Compute a Merkle-style delta between two snapshots.
 *  - unchanged regions collapse into a single `= region ... [merkle=0x.., N unchanged]` line
 *  - changed regions are rendered at the requested tier
 * tier: TREE (landmarks only) | SIGS (interactive signatures) | SKEL | FULL
 * Returns { mode: "diff"|"full", tier, text, stats }.
 */
export function computeSnapshotMerkleDiff(prevEntries, nextEntries, { tier = "FULL", fullThreshold = 0.6 } = {}) {
  const T = SNAPSHOT_TIERS.includes(String(tier).toUpperCase()) ? String(tier).toUpperCase() : "FULL";
  const next = Array.isArray(nextEntries) ? nextEntries : [];
  const nextRegions = splitRegions(next);

  const render = (entries) => {
    if (T === "TREE") return entries.filter((e) => LANDMARK.has(e.role)).map((e) => entryLine(e, "SIGS"));
    if (T === "SIGS") return entries.filter((e) => INTERACTIVE.has(e.role) || LANDMARK.has(e.role)).map((e) => entryLine(e, "SIGS"));
    return entries.map((e) => entryLine(e, T));
  };

  const hasPrev = Array.isArray(prevEntries) && prevEntries.length > 0;
  const prevHashes = new Map();
  if (hasPrev) for (const r of splitRegions(prevEntries)) prevHashes.set(r.label, regionHash(r));

  let unchanged = 0;
  let changed = 0;
  const lines = [];
  for (const r of nextRegions) {
    const h = regionHash(r);
    if (hasPrev && prevHashes.get(r.label) === h) {
      unchanged += r.entries.length;
      lines.push(`= ${r.label} [merkle=0x${h.toString(16)}, ${r.entries.length} nodes unchanged]`);
    } else {
      changed += r.entries.length;
      lines.push(`~ ${r.label} [merkle=0x${h.toString(16)}, ${r.entries.length} nodes]`);
      for (const l of render(r.entries)) lines.push(`  ${l}`);
    }
  }

  const total = Math.max(1, next.length);
  const ratio = changed / total;
  // First snapshot or a navigation-sized change -> full render.
  if (!hasPrev || ratio > fullThreshold) {
    const body = nextRegions.flatMap((r) => [`# ${r.label}`, ...render(r.entries).map((l) => `  ${l}`)]);
    return {
      mode: "full",
      tier: T,
      text: body.join("\n"),
      stats: { total: next.length, changed: next.length, unchanged: 0, changedRatio: 1 },
    };
  }
  return {
    mode: "diff",
    tier: T,
    text: lines.join("\n"),
    stats: { total: next.length, changed, unchanged, changedRatio: Number(ratio.toFixed(3)) },
  };
}

/** Rough token estimate (chars/4) used for tier comparisons. */
export function estimateTokens(text) {
  return Math.ceil(String(text ?? "").length / 4);
}

/**
 * In-page probe expression (string) used by verifyAndAlignElementActionability.
 * Returns geometry + computed style + 5-point hit-test for the first match.
 * No backslashes / unescaped backticks so it embeds safely.
 */
export function buildActionabilityProbeExpression(selector, { autoScroll = true } = {}) {
  const sel = JSON.stringify(String(selector));
  return `(() => {
    const el = document.querySelector(${sel});
    if (!el) return { found: false };
    let scrolled = false;
    let r = el.getBoundingClientRect();
    const vw = innerWidth, vh = innerHeight;
    if (${autoScroll ? "true" : "false"} && (r.top < 0 || r.left < 0 || r.bottom > vh || r.right > vw)) {
      try { el.scrollIntoView({ behavior: "instant", block: "center", inline: "center" }); scrolled = true; } catch (_) {}
      r = el.getBoundingClientRect();
    }
    const cs = getComputedStyle(el);
    const pts = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].map(([fx, fy]) => [r.left + r.width * fx, r.top + r.height * fy]);
    let blocker = null;
    const hit = pts.map(([x, y]) => {
      if (x < 0 || y < 0 || x > vw || y > vh) return { free: false, offscreen: true };
      const stack = document.elementsFromPoint(x, y);
      const top = stack[0];
      const free = !top || top === el || el.contains(top) || top.contains(el);
      if (!free && !blocker && top) {
        blocker = { tag: (top.tagName || "").toLowerCase(), id: top.id || "", className: String(top.className || "").slice(0, 60), zIndex: getComputedStyle(top).zIndex };
      }
      return { free };
    });
    return {
      found: true, scrolled,
      w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top),
      style: { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, pointerEvents: cs.pointerEvents },
      hitTest: hit, blocker
    };
  })()`;
}

/**
 * CDP-driven actionability verification: probes geometry/style/occlusion and (optionally)
 * scrolls the element to the viewport center before re-measuring.
 */
export async function verifyAndAlignElementActionability({ tabId = null, sendCdp = null, selector = "", autoScroll = true } = {}) {
  if (typeof sendCdp !== "function" || tabId == null || !selector) {
    return { ok: false, actionable: false, reason: "bad_args" };
  }
  try {
    const res = await sendCdp(tabId, "Runtime.evaluate", {
      expression: buildActionabilityProbeExpression(selector, { autoScroll }),
      returnByValue: true,
    });
    const v = res?.result?.value;
    if (!v || v.found === false) return { ok: true, actionable: false, reason: "not_found" };
    const verdict = checkElementActionability(v);
    return { ok: true, ...verdict, scrolled: Boolean(v.scrolled), box: { x: v.x, y: v.y, w: v.w, h: v.h } };
  } catch (e) {
    return { ok: false, actionable: false, reason: "probe_failed", error: String(e?.message || e) };
  }
}
