import test from "node:test";
import assert from "node:assert/strict";
import { encodePng, decodePng, diffPng, diffRgba, fingerprint, base64FromBytes, bytesFromBase64, crc32, deflateZlib } from "../../lib/png.js";

function image(width, height, rgba) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3] ?? 255;
  }
  return { width, height, data };
}

test("PNG encode -> decode roundtrip preserves RGBA", async () => {
  const src = image(3, 2, [10, 20, 30, 255]);
  src.data[0] = 255;
  src.data[1] = 0;
  src.data[2] = 7;
  const png = await encodePng(src);
  const out = await decodePng(png);
  assert.equal(out.width, 3);
  assert.equal(out.height, 2);
  assert.deepEqual([...out.data.subarray(0, 4)], [255, 0, 7, 255]);
  assert.equal(fingerprint(png), fingerprint(png));
});

test("base64 helpers roundtrip and crc32 is stable", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255]);
  assert.equal(base64FromBytes(bytes), "AAEC+v8=");
  assert.deepEqual([...bytesFromBase64("AAEC+v8=")], [...bytes]);
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("diffRgba identical -> ratio 0, bbox null", () => {
  const a = image(4, 4, [10, 20, 30, 255]);
  const b = image(4, 4, [10, 20, 30, 255]);
  const d = diffRgba(a, b);
  assert.equal(d.changed, 0);
  assert.equal(d.ratio, 0);
  assert.equal(d.bbox, null);
  assert.equal(d.scattered, false);
});

test("diffRgba detects changed region and diff pixels", () => {
  const a = image(10, 10, [0, 0, 0, 255]);
  const b = image(10, 10, [0, 0, 0, 255]);
  // doi 2x2 o (3,4)
  for (let y = 4; y < 6; y++) {
    for (let x = 3; x < 5; x++) {
      const i = (y * 10 + x) * 4;
      b.data[i] = 200;
      b.data[i + 1] = 200;
      b.data[i + 2] = 200;
    }
  }
  const d = diffRgba(a, b, { threshold: 0.1 });
  assert.equal(d.changed, 4);
  assert.equal(d.total, 100);
  assert.equal(d.ratio, 0.04);
  assert.deepEqual(d.bbox, { x: 3, y: 4, w: 2, h: 2 });
  assert.equal(d.diff[0], 40 + 0); // pixel khong doi: grayscale 0 -> 40
  const changedIndex = (4 * 10 + 3) * 4;
  assert.deepEqual([...d.diff.subarray(changedIndex, changedIndex + 4)], [239, 68, 68, 255]);
});

test("diff threshold ignores small channel delta", () => {
  const a = image(2, 1, [100, 100, 100, 255]);
  const b = image(2, 1, [110, 110, 110, 255]);
  assert.equal(diffRgba(a, b, { threshold: 0.1 }).changed, 0);
  assert.equal(diffRgba(a, b, { threshold: 0.01 }).changed, 2);
});

test("diffRgba can skip the diff image buffer", () => {
  const a = image(2, 1, [0, 0, 0, 255]);
  const b = image(2, 1, [255, 255, 255, 255]);
  const d = diffRgba(a, b, { threshold: 0.1, buildImage: false });
  assert.equal(d.changed, 2);
  assert.equal(d.diff, null);
});

test("dimension mismatch is reported, not thrown", () => {
  const d = diffRgba(image(2, 2, [0, 0, 0, 255]), image(3, 2, [0, 0, 0, 255]));
  assert.equal(d.dimensionMismatch, true);
  assert.deepEqual(d.before, { width: 2, height: 2 });
  assert.deepEqual(d.after, { width: 3, height: 2 });
});

test("diffPng decodes two encoded images and encodes a diff image", async () => {
  const a = image(4, 4, [10, 20, 30, 255]);
  const b = image(4, 4, [10, 20, 30, 255]);
  b.data[0] = 240;
  const d = await diffPng(await encodePng(a), await encodePng(b), { threshold: 0.05 });
  assert.equal(d.dimensionMismatch, false);
  assert.equal(d.changed, 1);
  const decoded = await decodePng(await encodePng({ width: d.width, height: d.height, data: d.diff }));
  assert.equal(decoded.width, 4);
});

// ---------------------------------------------------- decoder fixture coverage
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  out[0] = (data.length >>> 24) & 0xff;
  out[1] = (data.length >>> 16) & 0xff;
  out[2] = (data.length >>> 8) & 0xff;
  out[3] = data.length & 0xff;
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  out[8 + data.length] = (crc >>> 24) & 0xff;
  out[9 + data.length] = (crc >>> 16) & 0xff;
  out[10 + data.length] = (crc >>> 8) & 0xff;
  out[11 + data.length] = crc & 0xff;
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function filterRow(row, prev, channels, filter) {
  const out = new Uint8Array(row.length);
  for (let i = 0; i < row.length; i++) {
    const left = i >= channels ? row[i - channels] : 0;
    const up = prev ? prev[i] : 0;
    const upLeft = prev && i >= channels ? prev[i - channels] : 0;
    let pred = 0;
    if (filter === 1) pred = left;
    else if (filter === 2) pred = up;
    else if (filter === 3) pred = (left + up) >> 1;
    else if (filter === 4) pred = paeth(left, up, upLeft);
    out[i] = (row[i] - pred) & 0xff;
  }
  return out;
}

async function fixturePng({ width, height, colorType, channels, rows, splitIdat = false }) {
  const raw = new Uint8Array((width * channels + 1) * height);
  let off = 0;
  for (let y = 0; y < height; y++) {
    const filter = y % 5;
    raw[off++] = filter;
    raw.set(filterRow(rows[y], y ? rows[y - 1] : null, channels, filter), off);
    off += width * channels;
  }
  const z = await deflateZlib(raw);
  const ihdr = new Uint8Array(13);
  ihdr[0] = (width >>> 24) & 0xff; ihdr[1] = (width >>> 16) & 0xff; ihdr[2] = (width >>> 8) & 0xff; ihdr[3] = width & 0xff;
  ihdr[4] = (height >>> 24) & 0xff; ihdr[5] = (height >>> 16) & 0xff; ihdr[6] = (height >>> 8) & 0xff; ihdr[7] = height & 0xff;
  ihdr[8] = 8; ihdr[9] = colorType; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr)];
  if (splitIdat && z.length > 2) {
    const mid = Math.floor(z.length / 2);
    parts.push(chunk("IDAT", z.subarray(0, mid)), chunk("IDAT", z.subarray(mid)));
  } else parts.push(chunk("IDAT", z));
  parts.push(chunk("IEND", new Uint8Array(0)));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

test("decoder handles RGB + filters 0..4 + split IDAT", async () => {
  const rows = [
    new Uint8Array([10, 20, 30, 40, 50, 60]),
    new Uint8Array([11, 21, 31, 41, 51, 61]),
    new Uint8Array([12, 22, 32, 42, 52, 62]),
    new Uint8Array([13, 23, 33, 43, 53, 63]),
    new Uint8Array([14, 24, 34, 44, 54, 64]),
  ];
  const png = await fixturePng({ width: 2, height: 5, colorType: 2, channels: 3, rows, splitIdat: true });
  const out = await decodePng(png);
  assert.equal(out.width, 2);
  assert.equal(out.height, 5);
  assert.deepEqual([...out.data.subarray(0, 4)], [10, 20, 30, 255]);
  assert.deepEqual([...out.data.subarray(32, 36)], [14, 24, 34, 255]);
});

test("decoder handles grayscale and gray+alpha", async () => {
  const gray = await fixturePng({
    width: 2, height: 1, colorType: 0, channels: 1,
    rows: [new Uint8Array([40, 200])],
  });
  const g = await decodePng(gray);
  assert.deepEqual([...g.data.subarray(0, 4)], [40, 40, 40, 255]);
  assert.deepEqual([...g.data.subarray(4, 8)], [200, 200, 200, 255]);

  const ga = await fixturePng({
    width: 2, height: 1, colorType: 4, channels: 2,
    rows: [new Uint8Array([40, 128, 200, 255])],
  });
  const a = await decodePng(ga);
  assert.deepEqual([...a.data.subarray(0, 4)], [40, 40, 40, 128]);
  assert.deepEqual([...a.data.subarray(4, 8)], [200, 200, 200, 255]);
});

