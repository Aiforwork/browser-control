// Cross-origin (OOPIF) frame resolution over CDP (T1).
//
// chrome.debugger page sessions cannot use Target.* to attach to an OOPIF
// (Target.getTargets is blocked), so `iframe.contentDocument` is null and the
// frame has no sessionId. The supported path is:
//   Page.getFrameTree            -> frame ids + urls (works cross-origin)
//   Page.createIsolatedWorld     -> executionContextId for that frame
//   Runtime.evaluate {contextId} -> DOM inside the frame
// See docs/captcha/AGENT-ERRORS.md E-002/E-004.
export const DEFAULT_FRAME_WORLD = "__oc_cap_probe";

const withTimeout = (p, ms, fallback = null) => Promise.race([
  Promise.resolve(p).catch(() => fallback),
  new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
]);

// Flatten a Page.getFrameTree payload into [{frameId,url,name,parentId}].
export function flattenFrames(tree, out = []) {
  if (!tree) return out;
  const f = tree.frame ?? {};
  if (f.id) out.push({ frameId: String(f.id), url: String(f.url || ""), name: String(f.name || ""), parentId: tree.parentId ?? null });
  for (const child of tree.childFrames ?? []) flattenFrames(child, out);
  return out;
}

// Pick the first frame matching a RegExp (url) or a predicate over the frame.
export function pickFrame(tree, match) {
  if (!match) return null;
  for (const f of flattenFrames(tree)) {
    if (typeof match === "function") { if (match(f)) return f; continue; }
    if (match instanceof RegExp) { match.lastIndex = 0; if (match.test(f.url)) return f; }
  }
  return null;
}

export async function getFrameTree(cdp, tabId, { sessionId = null, timeoutMs = 5000 } = {}) {
  try { return await withTimeout(cdp.send(Number(tabId), "Page.getFrameTree", {}, { sessionId }), timeoutMs); } catch { return null; }
}

// Resolve a frame to an evaluation context. Returns null (never throws) when the
// frame is absent, the tree call hangs, or the isolated world cannot be created.
export async function resolveFrameContext(cdp, tabId, match, { sessionId = null, worldName = DEFAULT_FRAME_WORLD, timeoutMs = 5000 } = {}) {
  const id = Number(tabId);
  const tree = await getFrameTree(cdp, id, { sessionId, timeoutMs });
  const hit = pickFrame(tree?.frameTree, match);
  if (!hit) return null;
  try {
    const world = await withTimeout(cdp.send(id, "Page.createIsolatedWorld", { frameId: hit.frameId, worldName }, { sessionId }), timeoutMs);
    const contextId = world?.executionContextId;
    if (contextId === undefined || contextId === null) return null;
    return { frameId: hit.frameId, contextId: Number(contextId), url: hit.url, name: hit.name };
  } catch { return null; }
}

// Evaluate inside a resolved frame context. Context ids die on navigation, so
// callers must re-resolve instead of caching one across actions.
export async function evalInFrameContext(cdp, tabId, ctx, expression, { sessionId = null, awaitPromise = false, timeoutMs = 6000 } = {}) {
  if (!ctx || ctx.contextId === undefined || ctx.contextId === null) return null;
  try {
    const r = await withTimeout(cdp.send(Number(tabId), "Runtime.evaluate", {
      expression,
      contextId: ctx.contextId,
      returnByValue: true,
      ...(awaitPromise ? { awaitPromise: true } : {}),
    }, { sessionId }), timeoutMs);
    return r?.result?.value ?? null;
  } catch { return null; }
}

// Ids/urls only (no DOM, no secrets) so a failure report can show topology.
export async function frameTreeSummary(cdp, tabId, { sessionId = null, limit = 8, timeoutMs = 5000 } = {}) {
  const tree = await getFrameTree(cdp, tabId, { sessionId, timeoutMs });
  return flattenFrames(tree?.frameTree).slice(0, Math.max(1, Number(limit) || 8)).map((f) => ({ frameId: f.frameId, name: f.name || null, url: String(f.url).slice(0, 160) }));
}
