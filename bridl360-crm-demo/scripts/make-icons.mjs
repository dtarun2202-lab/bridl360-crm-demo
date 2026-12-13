/**
 * Draws the app icons (the website's Bridl360 mark in white on navy) as PNGs with no dependencies.
 *   node scripts/make-icons.mjs
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

const OUT = path.join(import.meta.dirname, '../icons');
const BRAND = [16, 52, 146];
const WHITE = [255, 255, 255];
const TINT = [184, 200, 242];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

/**
 * The website logo is drawn on a 24-unit grid: a rounded square (x 2-22, radius 5), a ring
 * (radius 4.5) and four ticks. It is scaled into the middle 60% so maskable icons keep it whole.
 */
const UNIT = 0.6 / 24;
const HALF = 1.1; // half the stroke width, a little bolder than the website's 1.75 for small sizes
function sdRoundRect(x, y) {
  const qx = Math.abs(x - 12) - 10 + 5, qy = Math.abs(y - 12) - 10 + 5;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 5;
}
const segDist = (x, y, ax, ay, bx, by) => {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};
const TICKS = [[12, 2, 12, 5.5], [12, 18.5, 12, 22], [2, 12, 5.5, 12], [18.5, 12, 22, 12]];
/** Colour at a point of the 0..1 box. */
function shade(u, v) {
  const x = (u - 0.2) / UNIT, y = (v - 0.2) / UNIT;
  if (Math.abs(Math.hypot(x - 12, y - 12) - 4.5) < HALF) return TINT;
  if (Math.abs(sdRoundRect(x, y)) < HALF) return WHITE;
  if (TICKS.some(([ax, ay, bx, by]) => segDist(x, y, ax, ay, bx, by) < HALF * 0.9)) return WHITE;
  return BRAND;
}

function icon(size, file) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // no filter
    for (let x = 0; x < size; x++) {
      // 4x4 samples per pixel for smooth edges.
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const c = shade((x + (sx + 0.5) / 4) / size, (y + (sy + 0.5) / 4) / size);
        r += c[0]; g += c[1]; b += c[2];
      }
      r = Math.round(r / 16); g = Math.round(g / 16); b = Math.round(b / 16);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  writeFileSync(path.join(OUT, file), png);
  console.log(`${file} ${size}x${size} ${png.length} bytes`);
}

icon(192, 'icon-192.png');
icon(512, 'icon-512.png');
icon(180, 'apple-touch-icon.png');
