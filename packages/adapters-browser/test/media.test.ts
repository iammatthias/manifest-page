// The optimizer's search and source-header reader, without a browser. The search runs over a MODEL
// encoder whose output size is a fixed function of pixels, quality and codec, so each rule of the
// search can be forced; tests/e2e/images.ts runs it over Chromium's real encoders.
import { describe, expect, test } from 'bun:test';
import { DECODE_EDGE, decodeWidth } from '../src/media/canvas';
import { readSourceHeader } from '../src/media/source';
import { search, type Picture } from '../src/media/search';
import type { StillType } from '../src/media/types';

type Model = { width?: number; height?: number; alpha?: boolean; webp?: boolean; perPixel?: Partial<Record<StillType, number>>; curve?: number };

/** Bytes = pixels × per-pixel cost × quality (PNG ignores quality), raised to `curve` to model detail. */
function model({ width = 4000, height = 3000, alpha = false, webp = true, perPixel = {}, curve = 1 }: Model = {}): Picture & { calls: string[] } {
  const cost = { 'image/png': 1.2, 'image/webp': 0.05, 'image/jpeg': 0.1, ...perPixel };
  const calls: string[] = [];
  return {
    width,
    height,
    hasAlpha: alpha,
    calls,
    async encode(w, h, type, quality) {
      calls.push(`${type.slice(6)} ${w}x${h} ${Math.round(quality * 100)}`);
      if (type === 'image/webp' && !webp) return { type: 'image/png', bytes: new Uint8Array(1) };
      const q = type === 'image/png' ? 1 : quality;
      return { type, bytes: new Uint8Array(Math.ceil((w * h) ** curve * cost[type] * q)) };
    },
  };
}

const run = (picture: Picture, targetBytes = 16384, sourceType: StillType = 'image/jpeg', preferred: StillType = 'image/webp') =>
  search(picture, { targetBytes, preferred, sourceType });

describe('the size search', () => {
  test('a photo is resized and re-encoded as WebP under the target within 12 encodes', async () => {
    const out = await run(model());
    if (out.kind !== 'optimized') throw new Error(out.message);
    expect(out.mediaType).toBe('image/webp');
    expect(out.bytes.length).toBeLessThanOrEqual(16384);
    expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(1024);
    expect(out.width / out.height).toBeCloseTo(4 / 3, 1);
    expect(out.attempts.length).toBeLessThanOrEqual(12);
    expect(out.attempts.some((a) => a.mediaType === 'image/png')).toBe(false);
  });

  test('the same picture and settings take the same steps and keep the same size', async () => {
    const a = model();
    const b = model();
    await run(a);
    await run(b);
    expect(a.calls).toEqual(b.calls);
  });

  test('a drawing that fits losslessly stays PNG at full size after one encode', async () => {
    const out = await run(model({ width: 800, height: 600, perPixel: { 'image/png': 0.02 } }), 16384, 'image/png');
    expect(out).toMatchObject({ kind: 'optimized', mediaType: 'image/png', width: 800, height: 600, qualityPercent: 100 });
    expect(out.attempts).toHaveLength(1);
  });

  test('a browser that writes PNG when asked for WebP gets JPEG', async () => {
    const picture = model({ webp: false });
    const out = await run(picture);
    expect(out).toMatchObject({ kind: 'optimized', mediaType: 'image/jpeg' });
    expect(out.attempts.every((a) => a.mediaType === 'image/jpeg')).toBe(true);
  });

  test('a transparent picture keeps its transparency as WebP; without WebP (Safari) it goes JPEG on white instead of failing as PNG', async () => {
    const withWebp = await run(model({ alpha: true }), 16384, 'image/png');
    expect(withWebp).toMatchObject({ kind: 'optimized', mediaType: 'image/webp' });
    const picture = model({ alpha: true, webp: false, width: 1200, height: 900, perPixel: { 'image/png': 0.5 } });
    const without = await run(picture, 16384, 'image/png');
    expect(without).toMatchObject({ kind: 'optimized', mediaType: 'image/jpeg' });
  });

  test('a picture with too much detail for 320 pixels at quality 50 still fits: quality goes to 30, then the edge shrinks', async () => {
    for (const webp of [true, false]) {
      for (const target of [16_384, 4_096]) {
        const picture = model({ webp, perPixel: { 'image/webp': 2, 'image/jpeg': 3 } });
        const out = await run(picture, target);
        if (out.kind !== 'optimized') throw new Error(`${webp} ${target}: ${out.message}`);
        expect(out.bytes.length).toBeLessThanOrEqual(target);
        expect(out.attempts.length).toBeLessThanOrEqual(24);
        expect(out.attempts.every((a) => a.qualityPercent >= 30 || a.mediaType === 'image/png')).toBe(true);
      }
    }
  });

  test('a small source is never enlarged', async () => {
    const out = await run(model({ width: 200, height: 100, perPixel: { 'image/webp': 2, 'image/jpeg': 3 } }), 2048);
    expect(out.kind).toBe('optimized');
    expect(out.attempts.every((a) => a.width <= 200 && a.height <= 100)).toBe(true);
  });

  test('a shrink that leaves much of the target unused grows back toward the size that overflowed', async () => {
    // Detail falls off faster than pixels (curve 1.3), so the square-root step overshoots.
    const picture = model({ curve: 1.3, perPixel: { 'image/webp': 0.0016, 'image/jpeg': 0.004 } });
    const out = await run(picture);
    if (out.kind !== 'optimized') throw new Error(out.message);
    const shrunk = out.attempts.findIndex((a) => a.bytes <= 16384);
    expect(Math.max(out.width, out.height)).toBeGreaterThan(Math.max(out.attempts[shrunk]!.width, out.attempts[shrunk]!.height));
    expect(out.bytes.length).toBeLessThanOrEqual(16384);
  });

  test('the preferred codec wins when within 10% of the other', async () => {
    const out = await run(model({ perPixel: { 'image/webp': 0.1, 'image/jpeg': 0.095 } }), 16384, 'image/jpeg', 'image/webp');
    expect(out).toMatchObject({ kind: 'optimized', mediaType: 'image/webp' });
  });
});

// ---- Source headers ----

const ascii = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const pngHead = (w: number, h: number, extra: Uint8Array = new Uint8Array()) =>
  concat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), ascii('IHDR'), be32(w), be32(h), [8, 2, 0, 0, 0], be32(0), extra, be32(0), ascii('IDAT'), be32(0));
const riff = (...chunks: (Uint8Array | number[])[]) => concat(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBP'), ...chunks);
const header = (bytes: Uint8Array, size = bytes.length) => readSourceHeader(bytes, size);

describe('source headers are read before decoding', () => {
  test('PNG size, and an animated PNG', () => {
    expect(header(pngHead(640, 480))).toEqual({ type: 'image/png', width: 640, height: 480 });
    expect(header(pngHead(64, 48, concat(be32(8), ascii('acTL'), be32(2), be32(0), be32(0))))).toBe('animated');
  });

  test('a camera JPEG with EXIF and a thumbnail before its frame header', () => {
    const exif = concat([0xff, 0xe1], [0x10, 0x02], new Uint8Array(0x1000));
    const sof = concat([0xff, 0xc0, 0, 17, 8], [0x0b, 0xb8], [0x0f, 0xa0], new Uint8Array(12));
    expect(header(concat([0xff, 0xd8], exif, sof, [0xff, 0xda]))).toEqual({ type: 'image/jpeg', width: 4000, height: 3000 });
  });

  test('the three WebP forms, and animation', () => {
    expect(header(riff(ascii('VP8 '), [10, 0, 0, 0], [0, 0, 0, 0x9d, 0x01, 0x2a], le16(300), le16(200)))).toEqual({ type: 'image/webp', width: 300, height: 200 });
    const bits = (299 | (199 << 14)) >>> 0;
    expect(header(riff(ascii('VP8L'), [5, 0, 0, 0], [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]))).toEqual({ type: 'image/webp', width: 300, height: 200 });
    const vp8x = (flags: number) => riff(ascii('VP8X'), [10, 0, 0, 0], [flags, 0, 0, 0], le24(299), le24(199));
    expect(header(vp8x(0x10))).toEqual({ type: 'image/webp', width: 300, height: 200 });
    expect(header(vp8x(0x02))).toBe('animated');
  });

  test('HEIC is recognized by its brands; AVIF and HEIF sequences are not taken', () => {
    const ftyp = (major: string, ...compatible: string[]) => concat(be32(16 + 4 * compatible.length), ascii('ftyp'), ascii(major), [0, 0, 0, 0], ...compatible.map(ascii));
    expect(header(ftyp('heic', 'mif1', 'heic'))).toEqual({ type: 'image/heic', width: null, height: null });
    expect(header(ftyp('mif1', 'heic'))).toEqual({ type: 'image/heic', width: null, height: null });
    expect(header(ftyp('avif', 'mif1'))).toBe('unsupported');
    expect(header(ftyp('msf1', 'hevc'))).toBe('animated');
  });

  test('GIF, SVG and other files are refused by name', () => {
    expect(header(ascii('GIF89a\u0001\u0000'))).toBe('gif');
    expect(header(ascii('﻿  <?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('svg');
    expect(header(ascii('%PDF-1.7'))).toBe('unsupported');
    expect(header(new Uint8Array())).toBe('malformed');
  });

  test('a large source is decoded at a reduced size, its aspect kept', () => {
    expect(decodeWidth({ type: 'image/jpeg', width: 8064, height: 6048 })).toBe(DECODE_EDGE);
    expect(decodeWidth({ type: 'image/jpeg', width: 6048, height: 8064 })).toBe(Math.round(6048 * (DECODE_EDGE / 8064)));
    expect(decodeWidth({ type: 'image/png', width: 1600, height: 1200 })).toBeNull();
    expect(decodeWidth({ type: 'image/heic', width: null, height: null })).toBeNull();
  });

  test('no file is refused for its bytes or pixels (owner, 2026-11-23): it is decoded at a reduced size', () => {
    expect(header(pngHead(10, 10), 200 * 1024 * 1024)).toEqual({ type: 'image/png', width: 10, height: 10 });
    expect(header(pngHead(12000, 9000))).toEqual({ type: 'image/png', width: 12000, height: 9000 });
    expect(decodeWidth({ type: 'image/png', width: 12000, height: 9000 })).toBe(DECODE_EDGE);
  });

  test('a HEIC header gives its primary image size from the largest ispe, so it too decodes reduced', () => {
    const box = (type: string, body: number[]) => [0, 0, 0, 8 + body.length, ...[...type].map((c) => c.charCodeAt(0)), ...body];
    const ispe = (w: number, h: number) => box('ispe', [0, 0, 0, 0, w >>> 24, (w >>> 16) & 255, (w >>> 8) & 255, w & 255, h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255]);
    const ftyp = box('ftyp', [...'heic'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'mif1'].map((c) => c.charCodeAt(0))));
    const bytes = Uint8Array.from([...ftyp, ...ispe(320, 240), ...ispe(8064, 6048)]);
    expect(header(bytes)).toEqual({ type: 'image/heic', width: 8064, height: 6048 });
  });
});
