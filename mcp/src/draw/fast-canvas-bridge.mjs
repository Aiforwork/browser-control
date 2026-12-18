// Fast Hybrid Canvas Bridge (Mode 2: ~100-300ms Layer-Safe Paste / Drop / File-Input / App API + Opt-in Canvas Injection).
//
// Host-side Node.js module (0 bytes in extension bundle):
//   - Encodes scaled RGBA image/layer buffers into PNG using Node's built-in `zlib` + CRC32.
//   - Dispatches synthetic `ClipboardEvent("paste")` or `DragEvent("drop")` with a PNG File so apps
//     like Kleki, Excalidraw, Photopea, Canva, and Notion receive a real Layer + full Ctrl+Z Undo history.
//   - Supports official CDP `DOM.setFileInputFiles`, Excalidraw scene API injection, and strictly
//     opt-in direct `<canvas>` 2D pixel injection (`allowJsInjection: true`).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { decodeImagePixels } from "./image-decode.mjs";
import { cropRgbaToSubject, detectBackground, rgbToLab } from "./image-to-plan.mjs";
import { computeContainRect } from "./visual-diff.mjs";
import { confirmKlekiImportModal, detectCanvasApp } from "./ui-adapters.mjs";
import { inpaintMaskFromNeighbors } from "./vector-fit.mjs";

export const FAST_DRAW_STRATEGIES = Object.freeze([
  "paste",
  "drop",
  "file_input",
  "app_api",
  "canvas_inject",
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

/**
 * Encode raw RGBA pixel buffer cleanly into a standard PNG Buffer with zero native deps.
 */
export function encodeRgbaToPngBuffer(rgba, width, height) {
  const bytes = rgba instanceof Uint8Array ? rgba : Uint8Array.from(rgba?.rgba ?? rgba);
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowOut = y * (stride + 1);
    raw[rowOut] = 0; // filter None
    const srcStart = y * stride;
    raw.set(bytes.subarray(srcStart, srcStart + stride), rowOut + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // non-interlaced

  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function encodeRgbaToPngBase64(rgba, width, height) {
  return encodeRgbaToPngBuffer(rgba, width, height).toString("base64");
}

/**
 * Resize an RGBA image bilinearly into a target box.
 */
export function resizeRgbaBilinear(src, srcW, srcH, dstW, dstH) {
  const tw = Math.max(1, Math.round(dstW));
  const th = Math.max(1, Math.round(dstH));
  if (tw === srcW && th === srcH) return new Uint8Array(src);
  const dst = new Uint8Array(tw * th * 4);
  for (let y = 0; y < th; y++) {
    const gy = ((y + 0.5) * srcH) / th - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(gy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, gy - y0));
    for (let x = 0; x < tw; x++) {
      const gx = ((x + 0.5) * srcW) / tw - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(gx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, gx - x0));
      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const o = (y * tw + x) * 4;
      for (let c = 0; c < 4; c++) {
        dst[o + c] = Math.round(src[i00 + c] * w00 + src[i10 + c] * w10 + src[i01 + c] * w01 + src[i11 + c] * w11);
      }
    }
  }
  return dst;
}

/**
 * Split artwork into separable trapped base color (inpainted under dark outlines)
 * and transparent dark lineart RGBA layers.
 */
export function splitRgbaIntoLayers(rgba, w, h) {
  const n = w * h;
  const baseRaw = new Uint8Array(rgba);
  const lineartRgba = new Uint8Array(n * 4);
  const lineMask = new Uint8Array(n);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    lum[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = Math.abs(lum[i + 1] - lum[i - 1]);
      const gy = Math.abs(lum[i + w] - lum[i - w]);
      const grad = Math.hypot(gx, gy);
      const j = i * 4;
      const isLine = rgba[j + 3] >= 40 && (lum[i] < 85 || (grad > 34 && lum[i] < 150));
      if (isLine) {
        lineMask[i] = 1;
        lineartRgba[j] = rgba[j];
        lineartRgba[j + 1] = rgba[j + 1];
        lineartRgba[j + 2] = rgba[j + 2];
        lineartRgba[j + 3] = rgba[j + 3];
      }
    }
  }
  // Inpaint dark lineart pixels smoothly from neighboring region fill colors so base layer has zero holes or ink residue
  const baseColorRgba = inpaintMaskFromNeighbors(baseRaw, lineMask, w, h, 3);
  return { baseColorRgba, lineartRgba };
}

/**
 * Decode, optional-crop, and encode scaled PNG layers matching target canvas geometry.
 */
export async function prepareScaledPng({
  imagePath = null,
  imageBase64 = null,
  targetRect = null,
  maxDim = 1280,
  tightCrop = true,
  layerSplit = false,
  baseOnly = false,
} = {}) {
  const decoded = await decodeImagePixels({ imagePath, imageBase64 }, { maxDim });
  const bg = detectBackground(decoded.rgba, decoded.width, decoded.height);
  const cropped = cropRgbaToSubject(decoded.rgba, decoded.width, decoded.height, bg, { tightCrop });
  const aspectRatio = cropped.width / Math.max(1, cropped.height);
  const dstW = targetRect?.width ? Math.min(1600, Math.max(1, Math.round(targetRect.width))) : cropped.width;
  const dstH = targetRect?.height ? Math.min(1600, Math.max(1, Math.round(targetRect.height))) : cropped.height;
  const scaled = resizeRgbaBilinear(cropped.rgba, cropped.width, cropped.height, dstW, dstH);

  const layers = [];
  if (layerSplit || baseOnly) {
    const split = splitRgbaIntoLayers(scaled, dstW, dstH);
    const baseBuf = encodeRgbaToPngBuffer(split.baseColorRgba, dstW, dstH);
    layers.push({ name: "base_color.png", phase: "base_color", buffer: baseBuf, base64: baseBuf.toString("base64") });
    if (!baseOnly) {
      const lineBuf = encodeRgbaToPngBuffer(split.lineartRgba, dstW, dstH);
      layers.push({ name: "lineart.png", phase: "lineart", buffer: lineBuf, base64: lineBuf.toString("base64") });
    }
  } else {
    const fullBuf = encodeRgbaToPngBuffer(scaled, dstW, dstH);
    layers.push({ name: "artwork.png", phase: "composite", buffer: fullBuf, base64: fullBuf.toString("base64") });
  }

  return {
    width: dstW,
    height: dstH,
    aspectRatio,
    bgLab: rgbToLab(bg.r, bg.g, bg.b),
    cropped: cropped.cropped,
    layers,
  };
}

/**
 * Build browser script dispatching a synthetic `ClipboardEvent("paste")` carrying a PNG `File`.
 */
export function buildPasteImageExpr(base64Png, { fileName = "art-layer.png" } = {}) {
  return `(() => {
    try {
      const bin = atob(${JSON.stringify(base64Png)});
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const blob = new Blob([u8], { type: 'image/png' });
      const file = new File([blob], ${JSON.stringify(fileName)}, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const canvas = [...document.querySelectorAll('canvas')].sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return br.width * br.height - ar.width * ar.height;
      })[0];
      const targets = [document.activeElement, canvas?.parentElement, canvas, document.body, document, window].filter(Boolean);
      const seen = new Set();
      let dispatched = 0;
      let prevented = false;
      for (const t of targets) {
        if (seen.has(t)) continue;
        seen.add(t);
        const ev = typeof ClipboardEvent === 'function'
          ? new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
          : Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: dt });
        try {
          Object.defineProperty(ev, 'clipboardData', { value: dt, configurable: true });
        } catch {}
        const notCanceled = t.dispatchEvent?.(ev);
        dispatched++;
        if (notCanceled === false) {
          prevented = true;
          break;
        }
      }
      return { ok: true, method: 'paste_event', dispatched, prevented, bytes: u8.length };
    } catch (e) {
      return { ok: false, method: 'paste_event', error: String(e?.message || e) };
    }
  })()`;
}

/**
 * Build browser script dispatching `dragenter -> dragover -> drop` carrying a PNG `File`.
 */
export function buildDropImageExpr(base64Png, { fileName = "art-layer.png", x = 200, y = 200 } = {}) {
  return `(() => {
    try {
      const bin = atob(${JSON.stringify(base64Png)});
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const blob = new Blob([u8], { type: 'image/png' });
      const file = new File([blob], ${JSON.stringify(fileName)}, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      try { dt.dropEffect = 'copy'; } catch {}
      const el = document.elementFromPoint?.(${Math.round(x)}, ${Math.round(y)}) || document.querySelector('canvas') || document.body;
      const fire = (type) => {
        const ev = typeof DragEvent === 'function'
          ? new DragEvent(type, { dataTransfer: dt, clientX: ${Math.round(x)}, clientY: ${Math.round(y)}, bubbles: true, cancelable: true })
          : Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: dt, clientX: ${Math.round(x)}, clientY: ${Math.round(y)} });
        try {
          Object.defineProperty(ev, 'dataTransfer', { value: dt, configurable: true });
        } catch {}
        return el?.dispatchEvent?.(ev);
      };
      fire('dragenter');
      fire('dragover');
      const notCanceled = fire('drop');
      return { ok: true, method: 'drop_event', prevented: notCanceled === false, targetTag: el?.tagName || null, bytes: u8.length };
    } catch (e) {
      return { ok: false, method: 'drop_event', error: String(e?.message || e) };
    }
  })()`;
}

/**
 * Build browser script attempting clean Excalidraw internal scene/file injection.
 */
export function buildExcalidrawApiInjectExpr(base64Png, { targetRect = { x: 80, y: 80, width: 400, height: 300 }, fileId = null } = {}) {
  const id = fileId || `art-${Date.now().toString(36)}`;
  return `(() => {
    try {
      const findApi = () => {
        if (window.__EXCALIDRAW_API__ && typeof window.__EXCALIDRAW_API__.updateScene === 'function') {
          return window.__EXCALIDRAW_API__;
        }
        const roots = [document.querySelector('.excalidraw'), document.getElementById('root'), document.body].filter(Boolean);
        for (const root of roots) {
          const fk = Object.keys(root).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
          if (!fk) continue;
          let node = root[fk];
          for (let steps = 0; node && steps < 400; steps++) {
            const mp = node.memoizedProps;
            if (mp?.excalidrawAPI && typeof mp.excalidrawAPI.updateScene === 'function') return mp.excalidrawAPI;
            if (mp?.value?.updateScene && typeof mp.value.updateScene === 'function') return mp.value;
            node = node.child || node.sibling || node.return;
          }
        }
        return null;
      };
      const api = findApi();
      if (!api) return { ok: false, injected: false, reason: 'no_excalidraw_api' };
      const dataUrl = 'data:image/png;base64,' + ${JSON.stringify(base64Png)};
      const fid = ${JSON.stringify(id)};
      if (typeof api.addFiles === 'function') {
        api.addFiles([{ id: fid, dataURL: dataUrl, mimeType: 'image/png', created: Date.now() }]);
      }
      const existing = typeof api.getSceneElements === 'function' ? api.getSceneElements() : [];
      const el = {
        id: 'img-' + fid,
        type: 'image',
        x: ${Math.round(targetRect.x || 80)},
        y: ${Math.round(targetRect.y || 80)},
        width: ${Math.round(targetRect.width || 400)},
        height: ${Math.round(targetRect.height || 300)},
        angle: 0,
        strokeColor: 'transparent',
        backgroundColor: 'transparent',
        fillStyle: 'solid',
        strokeWidth: 1,
        strokeStyle: 'solid',
        roughness: 0,
        opacity: 100,
        seed: Math.floor(Math.random() * 1e6),
        version: 1,
        versionNonce: Math.floor(Math.random() * 1e6),
        isDeleted: false,
        boundElements: null,
        updated: Date.now(),
        link: null,
        locked: false,
        fileId: fid,
        status: 'saved',
        scale: [1, 1],
      };
      api.updateScene({ elements: [...existing, el] });
      return { ok: true, injected: true, method: 'excalidraw_api', fileId: fid };
    } catch (e) {
      return { ok: false, injected: false, error: String(e?.message || e) };
    }
  })()`;
}

/**
 * Build direct `<canvas>` 2D pixel injection expression (strictly opt-in).
 */
export function buildDirectCanvasInjectExpr(base64Png, { targetRect = null } = {}) {
  return `(async () => {
    try {
      const canvases = [...document.querySelectorAll('canvas')].filter((c) => {
        const r = c.getBoundingClientRect();
        return r.width >= 60 && r.height >= 60;
      }).sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return br.width * br.height - ar.width * ar.height;
      });
      const cv = canvases[0];
      if (!cv) return { ok: false, error: 'no_visible_canvas' };
      const ctx = cv.getContext('2d');
      if (!ctx) return { ok: false, error: 'no_2d_context' };
      const r = cv.getBoundingClientRect();
      const sx = cv.width / Math.max(1, r.width);
      const sy = cv.height / Math.max(1, r.height);
      const tr = ${JSON.stringify(targetRect)};
      const dx = tr ? Math.max(0, Math.round((tr.x - r.left) * sx)) : 0;
      const dy = tr ? Math.max(0, Math.round((tr.y - r.top) * sy)) : 0;
      const dw = tr ? Math.max(1, Math.round(tr.width * sx)) : cv.width;
      const dh = tr ? Math.max(1, Math.round(tr.height * sy)) : cv.height;
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = () => rej(new Error('png_decode_failed'));
        img.src = 'data:image/png;base64,' + ${JSON.stringify(base64Png)};
      });
      ctx.drawImage(img, dx, dy, dw, dh);
      return { ok: true, method: 'canvas_inject', rect: { dx, dy, dw, dh } };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  })()`;
}

const delayMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Execute Mode 2 Fast Hybrid drawing (`paste` | `drop` | `file_input` | `app_api` | `canvas_inject`).
 */
export async function executeFastDraw({
  bridge,
  target = {},
  imagePath = null,
  imageBase64 = null,
  strategy = "paste",
  targetRect = null,
  canvasRect = null,
  maxDim = 1280,
  tightCrop = true,
  layerSplit = false,
  baseOnly = false,
  allowJsInjection = false,
  pasteFallbackCtrlV = true,
  importAsLayer = true,
} = {}) {
  const startedAt = Date.now();
  const mode = String(strategy || "paste").toLowerCase();
  if (!FAST_DRAW_STRATEGIES.includes(mode)) {
    throw new Error(`strategy khong hop le: ${mode}. Ho tro: ${FAST_DRAW_STRATEGIES.join(", ")}`);
  }
  if (mode === "canvas_inject" && allowJsInjection !== true) {
    throw new Error("strategy='canvas_inject' bi chan mac dinh; truyen allowJsInjection:true neu muon bom pixel truc tiep vao <canvas>.");
  }
  if (!bridge || typeof bridge.callTool !== "function") {
    throw new Error("executeFastDraw thieu bridge.callTool.");
  }

  let effectiveCanvas = canvasRect;
  let effectiveApp = null;
  if (!effectiveCanvas) {
    const inspected = await bridge.callTool("canvas_inspect", { ...target, allFrames: !target.frame }).catch(() => null);
    effectiveCanvas = inspected?.data?.primary?.drawBounds ?? inspected?.data?.primary?.rect ?? null;
  }
  const urlRes = await bridge.callTool("evaluate", { ...target, expression: "location.href" }).catch(() => null);
  effectiveApp = detectCanvasApp(urlRes?.data?.value ?? urlRes?.result?.value ?? "");

  // Decode & crop BEFORE computing contain targetRect so `base_color.png` matches `imageToDrawPlan` tightCrop aspect 1:1.
  // For infinite zoomable canvases like Excalidraw, fit inside a 65% central safe box so floating toolbars and top-left edges never clip the pasted image.
  const preDecoded = await decodeImagePixels({ imagePath, imageBase64 }, { maxDim });
  const preBg = detectBackground(preDecoded.rgba, preDecoded.width, preDecoded.height);
  const preCropped = cropRgbaToSubject(preDecoded.rgba, preDecoded.width, preDecoded.height, preBg, { tightCrop });
  const aspect = preCropped.width / Math.max(1, preCropped.height);
  const effectiveBox = effectiveCanvas && effectiveApp === "excalidraw"
    ? {
        x: Math.round(effectiveCanvas.x + effectiveCanvas.width * 0.175),
        y: Math.round(effectiveCanvas.y + effectiveCanvas.height * 0.19),
        width: Math.max(120, Math.round(effectiveCanvas.width * 0.65)),
        height: Math.max(90, Math.round(effectiveCanvas.height * 0.62)),
      }
    : effectiveCanvas;
  const resolvedRect = targetRect ?? (effectiveBox ? computeContainRect(effectiveBox, aspect, "contain") : { x: 80, y: 80, width: preCropped.width, height: preCropped.height });

  const prepared = await prepareScaledPng({
    imagePath,
    imageBase64,
    targetRect: resolvedRect,
    maxDim,
    tightCrop,
    layerSplit,
    baseOnly,
  });

  const cx = Math.round((resolvedRect?.x ?? 100) + (resolvedRect?.width ?? 200) / 2);
  const cy = Math.round((resolvedRect?.y ?? 100) + (resolvedRect?.height ?? 200) / 2);
  const layerResults = [];

  for (const layer of prepared.layers) {
    if (mode === "paste") {
      let res = await bridge.callTool("evaluate", {
        ...target,
        expression: buildPasteImageExpr(layer.base64, { fileName: layer.name }),
      });
      let val = res?.data?.value ?? res?.result?.value ?? res?.data ?? {};
      if (effectiveApp === "kleki") {
        await delayMs(140);
        const modalRes = await confirmKlekiImportModal(bridge.callTool.bind(bridge), target, { importAsLayer, delay: delayMs });
        val = { ...val, klekiModal: modalRes };
      }
      if (pasteFallbackCtrlV && !val?.prevented && effectiveApp !== "kleki") {
        if (effectiveApp === "excalidraw") {
          await bridge.callTool("cdp_raw", {
            ...target,
            method: "Input.dispatchMouseEvent",
            params: { type: "mouseMoved", x: cx, y: cy, button: "none", buttons: 0 },
          }).catch(() => null);
        }
        await bridge.callTool("evaluate", {
          ...target,
          expression: `(async () => { try { const bin = atob(${JSON.stringify(layer.base64)}); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([u8], { type: 'image/png' }) })]); return true; } catch { return false; } })()`,
        }).catch(() => null);
        await bridge.callTool("hotkey", { ...target, keys: ["Control", "v"] }).catch(() => null);
      }
      layerResults.push({ layer: layer.phase, ...val });
    } else if (mode === "drop") {
      const res = await bridge.callTool("evaluate", {
        ...target,
        expression: buildDropImageExpr(layer.base64, { fileName: layer.name, x: cx, y: cy }),
      });
      let val = res?.data?.value ?? res?.result?.value ?? res?.data ?? {};
      if (effectiveApp === "kleki") {
        await delayMs(140);
        const modalRes = await confirmKlekiImportModal(bridge.callTool.bind(bridge), target, { importAsLayer, delay: delayMs });
        val = { ...val, klekiModal: modalRes };
      }
      layerResults.push({ layer: layer.phase, ...val });
    } else if (mode === "file_input") {
      const tmpDir = mkdtempSync(join(tmpdir(), "opencode-fastdraw-"));
      const filePath = join(tmpDir, layer.name);
      try {
        writeFileSync(filePath, layer.buffer);
        const doc = await bridge.callTool("cdp_raw", { ...target, method: "DOM.getDocument", params: { depth: -1 } });
        const rootNodeId = doc?.data?.root?.nodeId;
        let nodeId = null;
        if (rootNodeId) {
          const q = await bridge.callTool("cdp_raw", {
            ...target,
            method: "DOM.querySelector",
            params: { nodeId: rootNodeId, selector: 'input[type="file"][accept*="image"], input[type="file"]' },
          }).catch(() => null);
          nodeId = q?.data?.nodeId || null;
        }
        if (!nodeId) {
          throw new Error("Khong tim thay <input type='file'> tren trang de dung strategy='file_input'. Thu strategy='paste' hoac 'drop'.");
        }
        await bridge.callTool("cdp_raw", {
          ...target,
          method: "DOM.setFileInputFiles",
          params: { nodeId, files: [filePath] },
        });
        let modalRes = null;
        if (effectiveApp === "kleki") {
          await delayMs(140);
          modalRes = await confirmKlekiImportModal(bridge.callTool.bind(bridge), target, { importAsLayer, delay: delayMs });
        }
        layerResults.push({ layer: layer.phase, ok: true, method: "file_input", nodeId, klekiModal: modalRes });
      } finally {
        try {
          rmSync(tmpDir, { recursive: true, force: true });
        } catch {}
      }
    } else if (mode === "app_api") {
      if (effectiveApp === "excalidraw") {
        const res = await bridge.callTool("evaluate", {
          ...target,
          expression: buildExcalidrawApiInjectExpr(layer.base64, { targetRect: resolvedRect }),
        });
        const val = res?.data?.value ?? res?.result?.value ?? res?.data ?? {};
        if (!val?.injected) {
          const fb = await bridge.callTool("evaluate", {
            ...target,
            expression: buildPasteImageExpr(layer.base64, { fileName: layer.name }),
          });
          layerResults.push({ layer: layer.phase, fallback: "paste_event", ...(fb?.data?.value ?? {}) });
        } else {
          layerResults.push({ layer: layer.phase, ...val });
        }
      } else {
        const res = await bridge.callTool("evaluate", {
          ...target,
          expression: buildPasteImageExpr(layer.base64, { fileName: layer.name }),
        });
        let val = res?.data?.value ?? res?.result?.value ?? res?.data ?? {};
        if (effectiveApp === "kleki") {
          await delayMs(140);
          val = { ...val, klekiModal: await confirmKlekiImportModal(bridge.callTool.bind(bridge), target, { importAsLayer, delay: delayMs }) };
        }
        layerResults.push({ layer: layer.phase, fallback: "paste_event", ...val });
      }
    } else if (mode === "canvas_inject") {
      const res = await bridge.callTool("evaluate", {
        ...target,
        expression: buildDirectCanvasInjectExpr(layer.base64, { targetRect: resolvedRect }),
      });
      const val = res?.data?.value ?? res?.result?.value ?? res?.data ?? {};
      layerResults.push({
        layer: layer.phase,
        warning: "Direct canvas pixel injection does not update internal app Undo/Layer stores on apps like Kleki or Excalidraw.",
        ...val,
      });
    }
  }

  return {
    ok: true,
    strategy: mode,
    app: effectiveApp,
    targetRect: resolvedRect,
    size: { width: prepared.width, height: prepared.height },
    layerCount: prepared.layers.length,
    layers: layerResults,
    elapsedMs: Date.now() - startedAt,
  };
}
