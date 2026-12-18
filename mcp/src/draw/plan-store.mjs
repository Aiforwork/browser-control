// Bounded host-side DrawPlan Store (Wave C).
//
// Holds multi-layer vector drawing plans in MCP Node.js memory keyed by
// `drawPlanId`, split into execution chunks of <= 80 strokes so AI Agents
// keep context tiny and steer UI tools/colors between phases cleanly.

import { randomBytes } from "node:crypto";

const DEFAULT_MAX_PLANS = 16;
const DEFAULT_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_CHUNK_SIZE = 60;
const MAX_CHUNK_SIZE = 200;

export function chunkArray(arr, size = DEFAULT_CHUNK_SIZE) {
  const step = Math.max(1, Math.min(MAX_CHUNK_SIZE, Math.round(Number(size) || DEFAULT_CHUNK_SIZE)));
  const out = [];
  for (let i = 0; i < arr.length; i += step) {
    out.push(arr.slice(i, i + step));
  }
  return out;
}

export function createDrawPlanStore({ maxPlans = DEFAULT_MAX_PLANS, ttlMs = DEFAULT_TTL_MS, now = () => Date.now() } = {}) {
  const plans = new Map();

  function purgeExpired() {
    const t = now();
    for (const [id, rec] of plans) {
      if (rec.expiresAt <= t) plans.delete(id);
    }
  }

  function mintId() {
    return `d1.${randomBytes(12).toString("base64url")}`;
  }

  function buildStoredGroup(g, idx, chunkSize, fallbackPhase = "lineart") {
    const strokes = Array.isArray(g.strokes) ? g.strokes : [];
    const chunks = chunkArray(strokes, chunkSize);
    return {
      groupId: g.groupId || `g${idx}`,
      phase: String(g.phase || fallbackPhase),
      label: String(g.label || g.phase || `group ${idx}`),
      toolHint: String(g.toolHint || "brush"),
      color: g.color || null,
      brushSizePx: g.brushSizePx ?? null,
      brushSpace: g.brushSpace ?? null,
      opacity: g.opacity ?? 1,
      fillPoint: g.fillPoint ?? null,
      fallbackBrushSizePx: g.fallbackBrushSizePx ?? null,
      fallbackStrokes: Array.isArray(g.fallbackStrokes) ? g.fallbackStrokes : null,
      strokeCount: strokes.length,
      chunkCount: chunks.length,
      completedChunks: 0,
      chunks,
    };
  }

  function savePlan(rawPlan, { chunkSize = DEFAULT_CHUNK_SIZE } = {}) {
    purgeExpired();
    if (plans.size >= maxPlans) {
      const oldest = plans.keys().next().value;
      if (oldest !== undefined) plans.delete(oldest);
    }
    const id = mintId();
    const groups = (Array.isArray(rawPlan?.groups) ? rawPlan.groups : []).map((g, idx) =>
      buildStoredGroup(g, idx, chunkSize, "lineart"),
    );

    const record = {
      drawPlanId: id,
      createdAt: now(),
      expiresAt: now() + ttlMs,
      sourceMode: String(rawPlan?.mode || "scene"),
      aspectRatio: rawPlan?.aspectRatio ?? 1,
      analyzedSize: rawPlan?.analyzedSize ?? null,
      cropBox: rawPlan?.cropBox ?? null,
      sourceData: rawPlan?.sourceData ?? null,
      refineRounds: 0,
      chunkSize: Number(chunkSize) || DEFAULT_CHUNK_SIZE,
      palette: Array.isArray(rawPlan?.palette) ? rawPlan.palette : [],
      recommendedOrder: groups.map((g) => g.groupId),
      groups,
    };
    plans.set(id, record);
    return summarizePlan(record);
  }

  function getPlan(drawPlanId) {
    purgeExpired();
    const rec = plans.get(String(drawPlanId || ""));
    if (!rec) return null;
    // Refresh recency on access
    plans.delete(rec.drawPlanId);
    rec.expiresAt = now() + ttlMs;
    plans.set(rec.drawPlanId, rec);
    return rec;
  }

  function getChunk(drawPlanId, { groupId = null, chunkIndex = null } = {}) {
    const plan = getPlan(drawPlanId);
    if (!plan) return { error: `drawPlanId "${drawPlanId}" khong ton tai hoac da het han.` };
    const group = groupId
      ? plan.groups.find((g) => g.groupId === groupId)
      : plan.groups.find((g) => g.completedChunks < g.chunkCount) ?? null;
    if (!group) {
      return {
        done: true,
        drawPlanId: plan.drawPlanId,
        message: groupId ? `Khong tim thay groupId "${groupId}".` : "Tat ca group trong plan da ve xong.",
      };
    }
    const idx = chunkIndex !== undefined && chunkIndex !== null
      ? Math.round(Number(chunkIndex))
      : group.completedChunks;
    if (!Number.isInteger(idx) || idx < 0 || idx >= group.chunkCount) {
      return { error: `chunkIndex=${idx} khong hop le cho ${group.groupId} (0..${Math.max(0, group.chunkCount - 1)}).` };
    }
    const strokes = group.chunks[idx];
    return {
      done: false,
      drawPlanId: plan.drawPlanId,
      plan,
      group,
      chunkIndex: idx,
      strokes,
    };
  }

  function markChunkCompleted(drawPlanId, groupId, chunkIndex) {
    const plan = plans.get(drawPlanId);
    if (!plan) return;
    const group = plan.groups.find((g) => g.groupId === groupId);
    if (!group) return;
    if (chunkIndex + 1 > group.completedChunks) {
      group.completedChunks = Math.min(group.chunkCount, chunkIndex + 1);
    }
  }

  function dropPlan(drawPlanId = null) {
    if (!drawPlanId) {
      const n = plans.size;
      plans.clear();
      return { cleared: n };
    }
    return { cleared: plans.delete(String(drawPlanId)) ? 1 : 0 };
  }

  function summarizePlan(rec) {
    return {
      drawPlanId: rec.drawPlanId,
      mode: rec.sourceMode,
      aspectRatio: rec.aspectRatio,
      palette: rec.palette,
      totalGroups: rec.groups.length,
      totalStrokes: rec.groups.reduce((s, g) => s + g.strokeCount, 0),
      totalChunks: rec.groups.reduce((s, g) => s + g.chunkCount, 0),
      groups: rec.groups.map((g) => ({
        groupId: g.groupId,
        phase: g.phase,
        label: g.label,
        toolHint: g.toolHint,
        color: g.color,
        brushSizePx: g.brushSizePx,
        brushSpace: g.brushSpace ?? null,
        opacity: g.opacity,
        fillPoint: g.fillPoint,
        strokeCount: g.strokeCount,
        chunkCount: g.chunkCount,
        completedChunks: g.completedChunks,
      })),
    };
  }

  function appendGroups(drawPlanId, extraGroups = [], { chunkSize = null } = {}) {
    const plan = getPlan(drawPlanId);
    if (!plan) return null;
    const size = Number(chunkSize) || plan.chunkSize || DEFAULT_CHUNK_SIZE;
    const added = [];
    for (const g of Array.isArray(extraGroups) ? extraGroups : []) {
      const strokes = Array.isArray(g.strokes) ? g.strokes : [];
      if (!strokes.length) continue;
      const entry = buildStoredGroup(g, plan.groups.length, size, "refinement");
      plan.groups.push(entry);
      plan.recommendedOrder.push(entry.groupId);
      if (entry.color && !plan.palette.includes(entry.color)) plan.palette.push(entry.color);
      added.push(entry);
    }
    plan.refineRounds = (plan.refineRounds ?? 0) + 1;
    return { plan, added };
  }

  return { savePlan, getPlan, getChunk, markChunkCompleted, appendGroups, dropPlan, summarizePlan };
}
