'use strict';

/**
 * The application icon is drawn in code (a glass tile with capture brackets
 * and two text lines) and encoded as PNG, so the project ships no binary assets.
 */

const zlib = require('node:zlib');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/** Signed distance to a rounded box centred on the origin. */
function sdRoundBox(px, py, hx, hy, r) {
  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

function coverage(distance, pixel) {
  return clamp01(0.5 - distance / pixel);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const pixel = 1 / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const cx = u - 0.5;
      const cy = v - 0.5;

      const tile = coverage(sdRoundBox(cx, cy, 0.48, 0.48, 0.22), pixel);
      const t = clamp01((u + v) / 2);
      let r = 0x4f + (0x7a - 0x4f) * t;
      let g = 0xac + (0x5c - 0xac) * t;
      let b = 0xfe + (0xff - 0xfe) * t;
      const sheen = clamp01(1 - v * 1.6) * 0.28;
      r += (255 - r) * sheen;
      g += (255 - g) * sheen;
      b += (255 - b) * sheen;

      // capture brackets: the outline of a rounded box, kept only near the corners
      const outline = Math.abs(sdRoundBox(cx, cy, 0.27, 0.27, 0.08)) - 0.036;
      const corner = Math.abs(cx) > 0.27 - 0.17 && Math.abs(cy) > 0.27 - 0.17 ? 1 : 0;
      const brackets = coverage(outline, pixel) * corner;

      // two text lines
      const line1 = coverage(sdRoundBox(u - 0.5, v - 0.435, 0.15, 0.03, 0.03), pixel);
      const line2 = coverage(sdRoundBox(u - 0.455, v - 0.565, 0.105, 0.03, 0.03), pixel);
      const glyph = Math.max(brackets, line1, line2);

      r += (255 - r) * glyph;
      g += (255 - g) * glyph;
      b += (255 - b) * glyph;

      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r);
      rgba[offset + 1] = Math.round(g);
      rgba[offset + 2] = Math.round(b);
      rgba[offset + 3] = Math.round(tile * 255);
    }
  }
  return encodePng(size, size, rgba);
}

let cached = null;

/** @returns {Buffer} PNG data of the icon at the requested size. */
function createIcon(size = 256) {
  if (size === 256 && cached) return cached;
  const png = renderIcon(size);
  if (size === 256) cached = png;
  return png;
}

/** @returns {import('electron').NativeImage} */
function createIconImage(size = 256) {
  const { nativeImage } = require('electron');
  return nativeImage.createFromBuffer(createIcon(size));
}

module.exports = { createIcon, createIconImage, encodePng, renderIcon };
