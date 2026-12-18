// scripts/make-icons.mjs — sinh icon PNG khong can dependency
//
// Chrome yeu cau PNG that (khong dung SVG) cho action/default_icon. Script nay
// ve 1 logo don gian (nen toi, vien xanh, glyph ">_") bang pixel + zlib cua Node,
// supersample 4x de co anti-aliasing.
//
// Chay: node scripts/make-icons.mjs

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "icons");
mkdirSync(OUT, { recursive: true });

const SIZES = [16, 32, 48, 128];
const SS = 4; // supersample

const BG = [15, 17, 21, 255];
const BORDER = [34, 197, 94, 255];
const GLYPH = [74, 222, 128, 255];

function crc32(buf) {
  let c;
  const table = crc32.table ?? (crc32.table = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    return t;
  })());
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Ve logo o do phan giai size*SS roi downsample. */
function render(size) {
  const W = size * SS;
  const H = size * SS;
  const px = Buffer.alloc(W * H * 4);
  const r = W * 0.22;

  const inRounded = (x, y) => {
    const cx = Math.min(Math.max(x, r), W - r);
    const cy = Math.min(Math.max(y, r), H - r);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  };
  const nearBorder = (x, y, t) => inRounded(x, y) && !insideInset(x, y, t);
  const insideInset = (x, y, t) => {
    const rr = r - t;
    const cx = Math.min(Math.max(x, rr + t), W - rr - t);
    const cy = Math.min(Math.max(y, rr + t), H - rr - t);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= rr * rr;
  };

  const border = Math.max(SS * 1.5, W * 0.03);

  // glyph ">" hai net cheo + "_"
  const gx = W * 0.28;
  const gy = H * 0.32;
  const gw = W * 0.2;
  const gh = H * 0.18;
  const thick = Math.max(SS * 1.4, W * 0.055);

  const distToSeg = (px_, py_, x1, y1, x2, y2) => {
    const vx = x2 - x1;
    const vy = y2 - y1;
    const wx = px_ - x1;
    const wy = py_ - y1;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
    const dx = px_ - (x1 + t * vx);
    const dy = py_ - (y1 + t * vy);
    return Math.hypot(dx, dy);
  };

  const segs = [
    [gx, gy, gx + gw, gy + gh],
    [gx + gw, gy + gh, gx, gy + gh * 2],
  ];
  const ux1 = W * 0.56;
  const ux2 = W * 0.74;
  const uy = H * 0.66;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let color = [0, 0, 0, 0];
      if (inRounded(x, y)) color = BG.slice();
      if (nearBorder(x, y, border)) color = BORDER.slice();
      for (const [x1, y1, x2, y2] of segs) {
        if (distToSeg(x, y, x1, y1, x2, y2) <= thick) color = GLYPH.slice();
      }
      if (y >= uy - thick && y <= uy + thick && x >= ux1 && x <= ux2) color = GLYPH.slice();

      const i = (y * W + x) * 4;
      px[i] = color[0];
      px[i + 1] = color[1];
      px[i + 2] = color[2];
      px[i + 3] = color[3];
    }
  }

  // downsample box filter
  const out = Buffer.alloc(size * size * 4);
  const area = SS * SS;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r_ = 0;
      let g_ = 0;
      let b_ = 0;
      let a_ = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * W + (x * SS + sx)) * 4;
          const alpha = px[i + 3] / 255;
          r_ += px[i] * alpha;
          g_ += px[i + 1] * alpha;
          b_ += px[i + 2] * alpha;
          a_ += px[i + 3];
        }
      }
      const alpha = a_ / area;
      const norm = alpha > 0 ? alpha / 255 : 1;
      const o = (y * size + x) * 4;
      out[o] = Math.round(r_ / area / norm);
      out[o + 1] = Math.round(g_ / area / norm);
      out[o + 2] = Math.round(b_ / area / norm);
      out[o + 3] = Math.round(alpha);
    }
  }
  return out;
}

for (const size of SIZES) {
  const buf = png(size, size, render(size));
  const file = join(OUT, `icon-${size}.png`);
  writeFileSync(file, buf);
  console.log(`${file}  ${size}x${size}  ${buf.length} bytes`);
}
