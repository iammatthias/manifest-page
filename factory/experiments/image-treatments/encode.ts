/**
 * Byte measurements for the image-treatments experiment. Throwaway prototype code.
 *
 * Three forms per image:
 *  - file: the smallest standalone file (PNG at bit depth 1 or 2 with the best filter, or lossless WebP);
 *  - pack: the image as raw bits inside the pack's DEFLATE (the pack's own encoder, no dictionary);
 *  - pack, predicted: the same after a reversible transform (row XOR, run lengths, a byte per pixel).
 * An encoded PNG or WebP inside the pack gains nothing from the outer DEFLATE, so its pack cost is its file size.
 */
import { deflateSync, deflateRawSync, crc32 } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRaw as packDeflate } from '../../../packages/protocol/src/v2/deflate.ts';
import type { Indexed } from './dither.ts';

const scratch = mkdtempSync(join(tmpdir(), 'imgtreat-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}

/** Packs indexes into rows of `bits` per pixel, MSB first, each row padded to a byte. */
export function packRows(img: Indexed): { rows: Uint8Array; stride: number } {
  const bits = img.levels === 2 ? 1 : 2;
  const stride = Math.ceil((img.w * bits) / 8);
  const rows = new Uint8Array(stride * img.h);
  const per = 8 / bits;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const b = y * stride + Math.floor(x / per);
      rows[b]! |= img.px[y * img.w + x]! << (8 - bits * ((x % per) + 1));
    }
  return { rows, stride };
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** PNG scanlines with one filter type for every row (0-4), or 5 for the usual per-row minimum-sum choice. */
function filtered(rows: Uint8Array, stride: number, h: number, bpp: number, filter: number): Uint8Array {
  const out = new Uint8Array((stride + 1) * h);
  const line = (f: number, y: number, dst: Uint8Array) => {
    for (let x = 0; x < stride; x++) {
      const cur = rows[y * stride + x]!;
      const a = x >= bpp ? rows[y * stride + x - bpp]! : 0;
      const b = y > 0 ? rows[(y - 1) * stride + x]! : 0;
      const c = y > 0 && x >= bpp ? rows[(y - 1) * stride + x - bpp]! : 0;
      const p = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
      dst[x] = (cur - p) & 255;
    }
  };
  const tmp = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    let f = filter;
    if (filter === 5) {
      let best = Infinity;
      for (let k = 0; k < 5; k++) {
        line(k, y, tmp);
        let s = 0;
        for (const v of tmp) s += v < 128 ? v : 256 - v;
        if (s < best) ((best = s), (f = k));
      }
    }
    out[y * (stride + 1)] = f;
    line(f, y, out.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
  }
  return out;
}

/** A PNG: grayscale at bit depth 1, 2 or 8 (indexes map to evenly spaced grays), smallest of the six filter choices. */
export function png(img: { w: number; h: number; rows: Uint8Array; stride: number; depth: 1 | 2 | 8 }): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, img.w);
  v.setUint32(4, img.h);
  ihdr[8] = img.depth;
  ihdr[9] = 0; // grayscale
  let best: Uint8Array | null = null;
  for (let f = 0; f <= 5; f++) {
    const z = deflateSync(filtered(img.rows, img.stride, img.h, 1, f), { level: 9, memLevel: 9 });
    if (!best || z.length < best.length) best = z;
  }
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', best!), chunk('IEND', new Uint8Array())]);
}

export function indexedPng(img: Indexed): Uint8Array {
  const { rows, stride } = packRows(img);
  return png({ w: img.w, h: img.h, rows, stride, depth: img.levels === 2 ? 1 : 2 });
}

export function grayPng(w: number, h: number, v: Uint8Array): Uint8Array {
  return png({ w, h, rows: v, stride: w, depth: 8 });
}

function cwebp(args: string[], input: Uint8Array, ext = 'png'): Uint8Array {
  const src = join(scratch, `in.${ext}`);
  const dst = join(scratch, 'out.webp');
  writeFileSync(src, input);
  const r = spawnSync('cwebp', [...args, '-quiet', src, '-o', dst]);
  if (r.status !== 0) throw new Error(`cwebp failed: ${r.stderr}`);
  return new Uint8Array(readFileSync(dst));
}

export const webpLossless = (pngBytes: Uint8Array) => cwebp(['-lossless', '-z', '9', '-exact'], pngBytes);
/** Lossy WebP with cwebp's defaults (method 4), close to what a browser canvas encoder does. */
export const webpLossy = (pngBytes: Uint8Array, q: number) => cwebp(['-q', String(q)], pngBytes);

const pack = (b: Uint8Array) => packDeflate(b).length;

/** XOR each packed row with the row `k` above; a screen with period k leaves zeros where the tone is flat. */
function xorRows(rows: Uint8Array, stride: number, k: number): Uint8Array {
  const out = rows.slice();
  for (let i = rows.length - 1; i >= stride * k; i--) out[i]! ^= rows[i - stride * k]!;
  return out;
}

/** Run lengths per row as LEB128 varints, starting with the run of index 0. Two-level images only. */
function runs(img: Indexed): Uint8Array {
  const out: number[] = [];
  const put = (n: number) => {
    while (n >= 128) (out.push((n & 127) | 128), (n >>>= 7));
    out.push(n);
  };
  for (let y = 0; y < img.h; y++) {
    let cur = 0;
    let run = 0;
    for (let x = 0; x < img.w; x++) {
      const p = img.px[y * img.w + x]!;
      if (p === cur) run++;
      else (put(run), (cur = p), (run = 1));
    }
    put(run);
  }
  return Uint8Array.from(out);
}

export type Sizes = {
  png: number;
  webpLossless: number;
  /** Packed bits, raw, then the pack's DEFLATE. */
  packRaw: number;
  /** Best reversible transform before the pack's DEFLATE, with its name. */
  packBest: number;
  packBestHow: string;
  /** Node zlib level 9 on the packed bits, as a cross-check of the pack encoder. */
  zlibRaw: number;
  file: number;
  fileHow: string;
};

export function measureIndexed(img: Indexed, pngBytes = indexedPng(img)): Sizes {
  const { rows, stride } = packRows(img);
  const packRaw = pack(rows);
  const candidates: [string, number][] = [['raw bits', packRaw]];
  for (const k of [1, 2, 4, 8, 12, 16, 64]) if (k < img.h) candidates.push([`row xor ${k}`, pack(xorRows(rows, stride, k))]);
  if (img.levels === 2) candidates.push(['run lengths', pack(runs(img))]);
  candidates.push(['byte per pixel (zlib)', deflateRawSync(img.px, { level: 9 }).length]);
  candidates.sort((a, b) => a[1] - b[1]);
  const wl = webpLossless(pngBytes).length;
  return {
    png: pngBytes.length,
    webpLossless: wl,
    packRaw,
    packBest: candidates[0]![1],
    packBestHow: candidates[0]![0],
    zlibRaw: deflateRawSync(rows, { level: 9 }).length,
    file: Math.min(pngBytes.length, wl),
    fileHow: wl < pngBytes.length ? 'lossless WebP' : 'PNG',
  };
}

export function packOf(bytes: Uint8Array): number {
  return pack(bytes);
}
