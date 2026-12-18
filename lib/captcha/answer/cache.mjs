// Challenge shot/answer cache (T4).
const CHALLENGE_CACHE = new Map();
const CHALLENGE_TTL_MS = 120000;

export function makeChallengeId(tabId, grid, now = Date.now()) {
  const s = `${Number(tabId)}|${grid?.promptText ?? ""}|${(grid?.tiles ?? []).map((t) => `${t.index}:${t.x}:${t.y}`).join(",")}|${now}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `c${h.toString(36)}`;
}

export function rememberChallenge(tabId, grid) {
  const challengeId = makeChallengeId(tabId, grid);
  CHALLENGE_CACHE.set(challengeId, { tabId: Number(tabId), grid, at: Date.now() });
  return challengeId;
}

export function takeChallenge(tabId, challengeId) {
  const key = String(challengeId || "");
  const c = CHALLENGE_CACHE.get(key);
  if (!c) return null;
  if (Date.now() - c.at > CHALLENGE_TTL_MS) { CHALLENGE_CACHE.delete(key); return null; }
  if (c.tabId !== Number(tabId)) return null;
  return c;
}


