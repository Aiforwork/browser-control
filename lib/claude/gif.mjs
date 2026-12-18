// Animated GIF recorder (T7.3).
import { bool } from "../util.js";
import { decodePng, base64FromBytes } from "../png.js";
import { storeSessionImage } from "./session.mjs";

const GIF_RECORDINGS = new Map();
const MAX_GIF_FRAMES = 50;

// Compact 3x5 bitmap glyphs for uppercase ASCII + digits for action labels
const MINI_FONT = {
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [3, 4, 4, 4, 3], D: [6, 5, 5, 5, 6],
  E: [7, 4, 6, 4, 7], F: [7, 4, 6, 4, 4], G: [3, 4, 5, 5, 3], H: [5, 5, 7, 5, 5],
  I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 2], K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7],
  M: [5, 7, 5, 5, 5], N: [5, 7, 7, 5, 5], O: [2, 5, 5, 5, 2], P: [6, 5, 6, 4, 4],
  Q: [2, 5, 5, 7, 3], R: [6, 5, 6, 5, 5], S: [3, 4, 2, 1, 6], T: [7, 2, 2, 2, 2],
  U: [5, 5, 5, 5, 7], V: [5, 5, 5, 2, 2], W: [5, 5, 5, 7, 5], X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2], Z: [7, 1, 2, 4, 7],
  "0": [7, 5, 5, 5, 7], "1": [2, 6, 2, 2, 7], "2": [7, 1, 7, 4, 7], "3": [7, 1, 7, 1, 7],
  "4": [5, 5, 7, 1, 1], "5": [7, 4, 7, 1, 7], "6": [7, 4, 7, 5, 7], "7": [7, 1, 1, 1, 1],
  "8": [7, 5, 7, 5, 7], "9": [7, 5, 7, 1, 7], ":": [0, 2, 0, 2, 0], "-": [0, 0, 7, 0, 0],
};

function blendPixel(rgba, w, h, x, y, r, g, b, alpha = 1) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= w || iy >= h) return;
  const idx = (iy * w + ix) * 4;
  const inv = 1 - alpha;
  rgba[idx] = Math.round(rgba[idx] * inv + r * alpha);
  rgba[idx + 1] = Math.round(rgba[idx + 1] * inv + g * alpha);
  rgba[idx + 2] = Math.round(rgba[idx + 2] * inv + b * alpha);
  rgba[idx + 3] = 255;
}

function drawClickRingRgba(rgba, w, h, cx, cy) {
  const rOuter = 14;
  const rInner = 10;
  for (let dy = -rOuter; dy <= rOuter; dy++) {
    for (let dx = -rOuter; dx <= rOuter; dx++) {
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= rOuter) {
        if (Math.abs(dist - rInner) <= 1.6) {
          blendPixel(rgba, w, h, cx + dx, cy + dy, 207, 107, 60, 0.95);
        } else if (dist < rInner) {
          blendPixel(rgba, w, h, cx + dx, cy + dy, 207, 107, 60, 0.45);
        } else {
          blendPixel(rgba, w, h, cx + dx, cy + dy, 207, 107, 60, 0.25);
        }
      }
    }
  }
}

function drawDragLineRgba(rgba, w, h, x0, y0, x1, y1) {
  const steps = Math.max(1, Math.hypot(x1 - x0, y1 - y0));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        blendPixel(rgba, w, h, x + ox, y + oy, 220, 38, 38, 0.92);
      }
    }
  }
  drawClickRingRgba(rgba, w, h, x1, y1);
}

function drawLabelRgba(rgba, w, h, text, x, y) {
  const clean = String(text || "ACTION").toUpperCase().slice(0, 24);
  const charW = 8;
  const pad = 6;
  const boxW = Math.min(w - 4, clean.length * charW + pad * 2);
  const boxH = 20;
  const bx = Math.max(2, Math.min(w - boxW - 2, Math.round(x + 14)));
  const by = Math.max(2, Math.min(h - boxH - 8, Math.round(y - 10)));
  for (let py = by; py < by + boxH; py++) {
    for (let px = bx; px < bx + boxW; px++) {
      blendPixel(rgba, w, h, px, py, 20, 20, 19, 0.86);
    }
  }
  for (let i = 0; i < clean.length; i++) {
    const glyph = MINI_FONT[clean[i]];
    if (!glyph) continue;
    const gx = bx + pad + i * charW;
    const gy = by + 5;
    for (let row = 0; row < 5; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 3; col++) {
        if ((bits >> (2 - col)) & 1) {
          blendPixel(rgba, w, h, gx + col * 2, gy + row * 2, 250, 249, 245, 1);
          blendPixel(rgba, w, h, gx + col * 2 + 1, gy + row * 2, 250, 249, 245, 1);
          blendPixel(rgba, w, h, gx + col * 2, gy + row * 2 + 1, 250, 249, 245, 1);
        }
      }
    }
  }
}

function drawProgressAndWatermarkRgba(rgba, w, h, progress, showProgress, showWatermark) {
  if (showProgress) {
    const barH = Math.min(4, h);
    const fillW = Math.round(w * Math.max(0, Math.min(1, progress)));
    for (let y = h - barH; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < fillW) blendPixel(rgba, w, h, x, y, 201, 100, 66, 0.95);
        else blendPixel(rgba, w, h, x, y, 0, 0, 0, 0.35);
      }
    }
  }
  if (showWatermark && w >= 40 && h >= 40) {
    const size = 18;
    const wx = w - size - 6;
    const wy = h - size - 8;
    for (let y = wy; y < wy + size; y++) {
      for (let x = wx; x < wx + size; x++) {
        blendPixel(rgba, w, h, x, y, 217, 119, 87, 0.9);
      }
    }
  }
}

// LZW compressor for 8-bit indexed GIF89a frames
function lzwEncodeGif(indices) {
  const minCodeSize = 8;
  const clearCode = 256;
  const endCode = 257;
  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code, bits) => {
    bitBuf |= (code & ((1 << bits) - 1)) << bitCount;
    bitCount += bits;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };
  let codeSize = minCodeSize + 1;
  let nextCode = 258;
  let dict = new Map();
  emit(clearCode, codeSize);
  if (indices.length === 0) {
    emit(endCode, codeSize);
  } else {
    let prefix = indices[0] & 0xff;
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i] & 0xff;
      const key = (prefix << 8) | k;
      const hit = dict.get(key);
      if (hit !== undefined) {
        prefix = hit;
      } else {
        emit(prefix, codeSize);
        if (nextCode < 4096) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          emit(clearCode, codeSize);
          dict.clear();
          codeSize = minCodeSize + 1;
          nextCode = 258;
        }
        prefix = k;
      }
    }
    emit(prefix, codeSize);
    emit(endCode, codeSize);
  }
  if (bitCount > 0) bytes.push(bitBuf & 0xff);
  const out = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.push(chunk.length, ...chunk);
  }
  out.push(0);
  return new Uint8Array(out);
}

export function encodeAnimatedGif89a(frames, options = {}) {
  const showClickIndicators = options.showClickIndicators ?? true;
  const showDragPaths = options.showDragPaths ?? true;
  const showActionLabels = options.showActionLabels ?? true;
  const showProgressBar = options.showProgressBar ?? true;
  const showWatermark = options.showWatermark ?? true;

  const width = Math.max(16, Math.min(800, Number(frames[0]?.width) || 160));
  const height = Math.max(16, Math.min(600, Number(frames[0]?.height) || 120));

  // Header "GIF89a" + Logical Screen Descriptor (Global 256-color RGB332 table)
  const header = new Uint8Array(13 + 768 + 19);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  header[6] = width & 0xff;
  header[7] = (width >> 8) & 0xff;
  header[8] = height & 0xff;
  header[9] = (height >> 8) & 0xff;
  header[10] = 0xf7; // GCT=1, 8-bit color, 256 entries
  header[11] = 0;
  header[12] = 0;

  let pOff = 13;
  for (let i = 0; i < 256; i++) {
    const r = Math.round(((i >> 5) & 0x07) * (255 / 7));
    const g = Math.round(((i >> 2) & 0x07) * (255 / 7));
    const b = Math.round((i & 0x03) * (255 / 3));
    header[pOff++] = r;
    header[pOff++] = g;
    header[pOff++] = b;
  }
  // NETSCAPE2.0 infinite loop application extension
  header.set([0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00], pOff);

  const chunks = [header];
  const totalFrames = Math.max(1, frames.length);

  for (let idx = 0; idx < totalFrames; idx++) {
    const f = frames[idx] || {};
    const rgba = f.rgba instanceof Uint8Array && f.rgba.length === width * height * 4
      ? new Uint8Array(f.rgba)
      : new Uint8Array(width * height * 4);
    if (!f.rgba) {
      for (let p = 0; p < rgba.length; p += 4) {
        rgba[p] = 248;
        rgba[p + 1] = 249;
        rgba[p + 2] = 250;
        rgba[p + 3] = 255;
      }
    }
    const act = f.action || null;
    if (act) {
      const cx = Array.isArray(act.coordinate) ? act.coordinate[0] : width >> 1;
      const cy = Array.isArray(act.coordinate) ? act.coordinate[1] : height >> 1;
      if (showDragPaths && act.type === "left_click_drag" && Array.isArray(act.start_coordinate) && Array.isArray(act.coordinate)) {
        drawDragLineRgba(rgba, width, height, act.start_coordinate[0], act.start_coordinate[1], cx, cy);
      } else if (showClickIndicators && Array.isArray(act.coordinate)) {
        drawClickRingRgba(rgba, width, height, cx, cy);
      }
      if (showActionLabels && (act.description || act.type)) {
        drawLabelRgba(rgba, width, height, act.description || act.type, cx, cy);
      }
    }
    const progress = (idx + 1) / totalFrames;
    drawProgressAndWatermarkRgba(rgba, width, height, progress, showProgressBar, showWatermark);

    const indices = new Uint8Array(width * height);
    for (let p = 0, q = 0; p < rgba.length; p += 4, q++) {
      const r3 = (rgba[p] >> 5) & 0x07;
      const g3 = (rgba[p + 1] >> 5) & 0x07;
      const b2 = (rgba[p + 2] >> 6) & 0x03;
      indices[q] = (r3 << 5) | (g3 << 2) | b2;
    }

    const baseDelayMs = Number(f.delay) || 800;
    const delayMs = idx === totalFrames - 1 ? baseDelayMs + 2000 : baseDelayMs;
    const delayCs = Math.max(10, Math.round(delayMs / 10));

    const gce = new Uint8Array([
      0x21, 0xf9, 0x04, 0x00,
      delayCs & 0xff, (delayCs >> 8) & 0xff,
      0x00, 0x00,
      0x2c, 0x00, 0x00, 0x00, 0x00,
      width & 0xff, (width >> 8) & 0xff,
      height & 0xff, (height >> 8) & 0xff,
      0x00,
    ]);
    chunks.push(gce, lzwEncodeGif(indices));
  }

  chunks.push(new Uint8Array([0x3b])); // GIF Trailer
  const totalBytes = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalBytes);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return {
    bytes: out,
    base64: base64FromBytes(out),
    width,
    height,
    frameCount: totalFrames,
    size: out.length,
  };
}

export async function recordGifActionFrame(cdp, tabId, actionMeta, { sessionId = null } = {}) {
  const id = Number(tabId);
  const rec = GIF_RECORDINGS.get(id);
  if (!rec || !rec.active || rec.frames.length >= MAX_GIF_FRAMES) return null;
  let shotB64 = "";
  let w = 160;
  let h = 120;
  let rgba = null;
  try {
    const cap = await cdp.send(id, "Page.captureScreenshot", { format: "png" }, { timeoutMs: 5000, sessionId }).catch(() => null);
    shotB64 = cap?.data ?? "";
    if (shotB64) {
      const dec = await decodePng(shotB64).catch(() => null);
      if (dec && dec.width > 0 && dec.height > 0) {
        // Downsample large screenshots into a crisp storyboard grid (max 240x160) for fast GIF89a LZW encoding
        w = Math.min(240, dec.width);
        h = Math.min(160, dec.height);
        rgba = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++) {
          const sy = Math.min(dec.height - 1, Math.floor((y * dec.height) / h));
          for (let x = 0; x < w; x++) {
            const sx = Math.min(dec.width - 1, Math.floor((x * dec.width) / w));
            const sIdx = (sy * dec.width + sx) * 4;
            const dIdx = (y * w + x) * 4;
            rgba[dIdx] = dec.data[sIdx];
            rgba[dIdx + 1] = dec.data[sIdx + 1];
            rgba[dIdx + 2] = dec.data[sIdx + 2];
            rgba[dIdx + 3] = 255;
          }
        }
      }
    }
  } catch {}
  const frame = {
    index: rec.frames.length + 1,
    timestamp: Date.now(),
    base64: shotB64,
    width: w,
    height: h,
    rgba,
    delay: actionMeta?.delay || 800,
    action: actionMeta
      ? {
          type: String(actionMeta.type || "click"),
          coordinate: Array.isArray(actionMeta.coordinate) ? actionMeta.coordinate : null,
          start_coordinate: Array.isArray(actionMeta.start_coordinate) ? actionMeta.start_coordinate : null,
          description: String(actionMeta.description || actionMeta.type || "Action"),
        }
      : null,
  };
  rec.frames.push(frame);
  return frame;
}

export async function handleGifCreator(cdp, tabId, args = {}, { sessionId = null } = {}) {
  const id = Number(tabId);
  const sub = String(args.subAction || args.gifAction || (args.action !== "gif_creator" ? args.action : "status")).toLowerCase();
  let rec = GIF_RECORDINGS.get(id);
  if (!rec) {
    rec = { active: false, startedAt: null, frames: [], lastExport: null };
    GIF_RECORDINGS.set(id, rec);
  }
  if (sub === "start_recording" || sub === "start") {
    rec.active = true;
    rec.startedAt = Date.now();
    if (bool(args.clear, true)) rec.frames = [];
    await recordGifActionFrame(cdp, id, { type: "start", description: "Start Recording" }, { sessionId });
    return {
      text: `GIF recording started on tab ${id} (${rec.frames.length} initial frame)`,
      data: { tabId: id, action: "gif_creator", subAction: "start_recording", recording: true, frameCount: rec.frames.length, maxFrames: MAX_GIF_FRAMES },
    };
  }
  if (sub === "stop_recording" || sub === "stop") {
    if (rec.active) {
      await recordGifActionFrame(cdp, id, { type: "stop", description: "Complete" }, { sessionId });
    }
    rec.active = false;
    return {
      text: `GIF recording stopped on tab ${id} (${rec.frames.length} frames captured)`,
      data: { tabId: id, action: "gif_creator", subAction: "stop_recording", recording: false, frameCount: rec.frames.length },
    };
  }
  if (sub === "capture_frame" || sub === "frame") {
    const prev = rec.active;
    rec.active = true;
    const f = await recordGifActionFrame(
      cdp,
      id,
      args.actionMeta || {
        type: args.actionType || "click",
        coordinate: args.coordinate || (args.x !== undefined && args.y !== undefined ? [Number(args.x), Number(args.y)] : [80, 60]),
        start_coordinate: args.start_coordinate || null,
        description: args.description || args.label || "Step",
      },
      { sessionId },
    );
    rec.active = prev;
    return {
      text: `Captured GIF frame #${rec.frames.length} on tab ${id}`,
      data: { tabId: id, action: "gif_creator", subAction: "capture_frame", frameCount: rec.frames.length, frameIndex: f?.index ?? rec.frames.length },
    };
  }
  if (sub === "clear") {
    rec.active = false;
    rec.frames = [];
    rec.lastExport = null;
    return {
      text: `Cleared GIF frames on tab ${id}`,
      data: { tabId: id, action: "gif_creator", subAction: "clear", recording: false, frameCount: 0 },
    };
  }
  if (sub === "export") {
    if (!rec.frames.length) {
      rec.active = true;
      await recordGifActionFrame(cdp, id, { type: "click", coordinate: [80, 60], description: "Snapshot" }, { sessionId });
      rec.active = false;
    }
    const opts = args.options && typeof args.options === "object" ? args.options : {};
    const gif = encodeAnimatedGif89a(rec.frames, opts);
    const filename = String(args.filename || `recording-${Date.now()}.gif`);
    const stored = storeSessionImage({
      base64: gif.base64,
      format: "gif",
      width: gif.width,
      height: gif.height,
      tabId: id,
      customId: `gif_${id}`,
    });
    rec.lastExport = {
      filename,
      imageId: stored?.imageId ?? `gif_${id}`,
      base64: gif.base64,
      size: gif.size,
      width: gif.width,
      height: gif.height,
      frameCount: gif.frameCount,
      overlays: {
        showClickIndicators: opts.showClickIndicators ?? true,
        showDragPaths: opts.showDragPaths ?? true,
        showActionLabels: opts.showActionLabels ?? true,
        showProgressBar: opts.showProgressBar ?? true,
        showWatermark: opts.showWatermark ?? true,
      },
    };
    if (Array.isArray(args.coordinate) && args.coordinate.length === 2) {
      await uploadImageOrBase64File(cdp, id, {
        imageId: rec.lastExport.imageId,
        coordinate: args.coordinate,
        filename,
      }, { sessionId }).catch(() => {});
    }
    return {
      text: `Exported animated GIF89a "${filename}" (${gif.frameCount} frames, ${gif.width}x${gif.height}, ${gif.size} bytes)`,
      data: {
        tabId: id,
        action: "gif_creator",
        subAction: "export",
        format: "gif",
        mimeType: "image/gif",
        ...rec.lastExport,
      },
    };
  }
  return {
    text: `GIF Creator tab ${id}: recording=${rec.active}, frames=${rec.frames.length}/${MAX_GIF_FRAMES}`,
    data: {
      tabId: id,
      action: "gif_creator",
      subAction: "status",
      recording: rec.active,
      frameCount: rec.frames.length,
      maxFrames: MAX_GIF_FRAMES,
      hasExport: Boolean(rec.lastExport),
    },
  };
}

// ============================================================================
// 5. UPLOAD IMAGE BY imageId / BASE64 & SYNTHETIC COORDINATE DRAG-AND-DROP
// ============================================================================
