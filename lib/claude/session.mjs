// Session image store + cursor positions (T7.3).
const MAX_SESSION_IMAGES = 25;
const SESSION_IMAGES = new Map();
let imageCounter = 0;
const CURSOR_POS = new Map();

export function storeSessionImage({ base64, format = "png", width = 0, height = 0, tabId = null, region = null, scale = 1, customId = null }) {
  if (!base64) return null;
  const imageId = customId || `img_${++imageCounter}`;
  if (SESSION_IMAGES.size >= MAX_SESSION_IMAGES && !SESSION_IMAGES.has(imageId)) {
    const oldest = SESSION_IMAGES.keys().next().value;
    if (oldest) SESSION_IMAGES.delete(oldest);
  }
  const bytes = Math.round((String(base64).length * 3) / 4);
  const entry = {
    imageId,
    base64: String(base64),
    format: format === "jpeg" ? "jpeg" : format === "gif" ? "gif" : "png",
    mimeType: format === "jpeg" ? "image/jpeg" : format === "gif" ? "image/gif" : "image/png",
    width: Number(width) || 0,
    height: Number(height) || 0,
    bytes,
    tabId,
    region: region ?? null,
    scale: Number(scale) || 1,
    timestamp: Date.now(),
  };
  SESSION_IMAGES.set(imageId, entry);
  return entry;
}

export function getSessionImage(imageId) {
  return SESSION_IMAGES.get(String(imageId ?? "")) ?? null;
}

export function listSessionImages() {
  return [...SESSION_IMAGES.values()].map(({ base64, ...meta }) => ({
    ...meta,
    base64Length: base64.length,
  }));
}

export function clearSessionImages() {
  const count = SESSION_IMAGES.size;
  SESSION_IMAGES.clear();
  return count;
}

export function getCursorPosition(tabId) {
  return CURSOR_POS.get(Number(tabId)) ?? { x: 640, y: 400 };
}

export function setCursorPosition(tabId, x, y) {
  const pos = { x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0), updatedAt: Date.now() };
  CURSOR_POS.set(Number(tabId), pos);
  return pos;
}
