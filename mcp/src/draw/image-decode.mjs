// Pure Node.js image pixel decoder & fast RGBA downsampler (Wave C).
//
// Uses `pngjs` + `jpeg-js` on TypedArrays for zero-native-build compatibility
// across Windows and Linux CI, with optional automatic `sharp` acceleration
// when available for huge 4K source artwork.

import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set([".png", ".jpg", ".jpeg"]);

let _sharpLoader = null;
async function tryLoadSharp() {
  if (_sharpLoader !== null) return _sharpLoader;
  try {
    const mod = await import("sharp");
    _sharpLoader = mod?.default ?? mod;
  } catch {
    _sharpLoader = false;
  }
  return _sharpLoader;
}

function stripDataUrlPrefix(b64) {
  const s = String(b64 ?? "").trim();
  const comma = s.indexOf(",");
  if (/^data:image\//i.test(s) && comma >= 0) {
    return { mime: s.slice(5, comma).split(";")[0].toLowerCase(), raw: s.slice(comma + 1) };
  }
  return { mime: null, raw: s };
}

function isPngBuffer(buf) {
  return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
}

function isJpegBuffer(buf) {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

export function loadImageBuffer({ imagePath = null, imageBase64 = null } = {}) {
  if (imageBase64 !== undefined && imageBase64 !== null && String(imageBase64).trim() !== "") {
    const { raw } = stripDataUrlPrefix(imageBase64);
    const buf = Buffer.from(raw, "base64");
    if (!buf.length) throw new Error("imageBase64 khong hop le hoac rong.");
    if (buf.length > MAX_IMAGE_BYTES) throw new Error(`Anh vuot qua gioi han ${MAX_IMAGE_BYTES} bytes.`);
    return buf;
  }
  if (imagePath && typeof imagePath === "string") {
    const ext = extname(imagePath).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      throw new Error(`Chi ho tro file .png/.jpg/.jpeg (nhan "${ext || "(none)"}").`);
    }
    const st = statSync(imagePath);
    if (!st.isFile()) throw new Error("imagePath khong phai file hop le.");
    if (st.size > MAX_IMAGE_BYTES) throw new Error(`File anh vuot qua gioi han ${MAX_IMAGE_BYTES} bytes.`);
    return readFileSync(imagePath);
  }
  throw new Error("Can 'imagePath' hoac 'imageBase64'.");
}

/**
 * Box/area downsampler over RGBA Uint8Array for fast multi-scale vector analysis.
 */
export function downsampleRgba(rgba, srcW, srcH, maxDim = 420) {
  const rawMax = maxDim === null || maxDim === "original" || Number(maxDim) === 0
    ? Math.max(srcW, srcH)
    : Number(maxDim) || 420;
  const cap = Math.max(32, Math.min(4096, Math.round(rawMax)));
  if (srcW <= cap && srcH <= cap) {
    return { width: srcW, height: srcH, rgba: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba) };
  }
  const scale = Math.min(cap / srcW, cap / srcH);
  const dstW = Math.max(16, Math.round(srcW * scale));
  const dstH = Math.max(16, Math.round(srcH * scale));
  const out = new Uint8Array(dstW * dstH * 4);

  const rx = srcW / dstW;
  const ry = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * ry);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.ceil((y + 1) * ry)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * rx);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.ceil((x + 1) * rx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let row = (sy * srcW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          r += rgba[row];
          g += rgba[row + 1];
          b += rgba[row + 2];
          a += rgba[row + 3];
          row += 4;
          count++;
        }
      }
      const di = (y * dstW + x) * 4;
      const inv = count > 0 ? 1 / count : 1;
      out[di] = Math.round(r * inv);
      out[di + 1] = Math.round(g * inv);
      out[di + 2] = Math.round(b * inv);
      out[di + 3] = Math.round(a * inv);
    }
  }
  return { width: dstW, height: dstH, rgba: out };
}

/**
 * Decode PNG/JPEG bytes into normalized RGBA pixel buffer resized within `maxDim`.
 */
export async function decodeImagePixels(source = {}, opts = {}) {
  const maxDim = opts?.maxDim !== undefined ? opts.maxDim : (source?.maxDim !== undefined ? source.maxDim : 420);
  const buf = Buffer.isBuffer(source) ? source : loadImageBuffer(source);

  const sharpFn = await tryLoadSharp();
  if (sharpFn) {
    try {
      const img = sharpFn(buf).ensureAlpha();
      const meta = await img.metadata();
      const reqMax = maxDim === null || maxDim === "original" || Number(maxDim) === 0
        ? Math.max(meta.width || 1200, meta.height || 1200)
        : Number(maxDim) || 420;
      const target = Math.max(32, Math.min(4096, Math.round(reqMax)));
      const resized = (meta.width > target || meta.height > target)
        ? img.resize(target, target, { fit: "inside" })
        : img;
      const { data, info } = await resized.raw().toBuffer({ resolveWithObject: true });
      return {
        width: info.width,
        height: info.height,
        originalWidth: meta.width ?? info.width,
        originalHeight: meta.height ?? info.height,
        rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        decoder: "sharp",
      };
    } catch {
      // Fall through cleanly to pure-JS decoders.
    }
  }

  let rawWidth;
  let rawHeight;
  let rawData;
  let decoder;
  if (isPngBuffer(buf)) {
    const parsed = PNG.sync.read(buf);
    rawWidth = parsed.width;
    rawHeight = parsed.height;
    rawData = new Uint8Array(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
    decoder = "pngjs";
  } else if (isJpegBuffer(buf)) {
    const parsed = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 128 });
    rawWidth = parsed.width;
    rawHeight = parsed.height;
    rawData = new Uint8Array(parsed.data.buffer, parsed.data.byteOffset, parsed.data.byteLength);
    decoder = "jpeg-js";
  } else {
    throw new Error("Dinh dang anh khong ho tro (chi ho tro PNG va JPEG).");
  }

  const scaled = downsampleRgba(rawData, rawWidth, rawHeight, maxDim);
  return {
    width: scaled.width,
    height: scaled.height,
    originalWidth: rawWidth,
    originalHeight: rawHeight,
    rgba: scaled.rgba,
    decoder,
  };
}
