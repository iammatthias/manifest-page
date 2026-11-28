// An encoder's output cut down to what the raster check allows (media/clean.ts): what Safari's
// ImageIO adds to a canvas JPEG (Exif, an MPF index, a comment) and to a canvas PNG (iDOT, pHYs,
// text) goes; the pixels and the stated size stay.
import { expect, test } from 'bun:test';
import { deflateSync } from 'node:zlib';
import { checkRaster, crc32 } from '@manifest/protocol';
import { cleanJpeg, cleanOutput, cleanPng } from '../src/media/clean';

const segment = (marker: number, body: Uint8Array | string) => {
  const data = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  return Uint8Array.of(0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data);
};
/** A baseline JPEG skeleton with real structure: SOI, the given segments, SOF0 600 × 800 (scan data is opaque bytes). */
function jpeg(extra: Uint8Array[]) {
  const jfif = segment(0xe0, Uint8Array.of(...new TextEncoder().encode('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0));
  const dqt = segment(0xdb, Uint8Array.of(0, ...new Array(64).fill(1)));
  const sof = segment(0xc0, Uint8Array.of(8, 0x03, 0x20, 0x02, 0x58, 1, 1, 0x11, 0));
  const dht = segment(0xc4, Uint8Array.of(0, ...new Array(16).fill(0)));
  const sos = segment(0xda, Uint8Array.of(1, 1, 0, 0, 63, 0));
  const parts = [Uint8Array.of(0xff, 0xd8), jfif, ...extra, dqt, sof, dht, sos, Uint8Array.of(1, 2, 3, 0xff, 0x00, 4), Uint8Array.of(0xff, 0xd9)];
  return new Uint8Array(parts.flatMap((p) => [...p]));
}

test('Exif, an MPF index and a comment from the encoder are dropped; JFIF and the ICC profile stay', () => {
  const icc = segment(0xe2, 'ICC_PROFILE\0\x01\x01abc');
  const dirty = jpeg([segment(0xe1, 'Exif\0\0MM\0*'), icc, segment(0xe2, 'MPF\0MM'), segment(0xfe, 'made with ImageIO')]);
  expect(checkRaster({ mediaType: 'image/jpeg', width: 600, height: 800, byteLength: dirty.length }, dirty).ok).toBe(false);
  const clean = cleanJpeg(dirty);
  expect(checkRaster({ mediaType: 'image/jpeg', width: 600, height: 800, byteLength: clean.length }, clean)).toEqual({ ok: true, width: 600, height: 800 });
  expect(clean.length).toBe(jpeg([icc]).length);
});

test('the size recorded is the one the output states, not the one asked for', () => {
  const out = cleanOutput(jpeg([segment(0xe1, 'Exif\0\0')]), 'image/jpeg');
  expect(out).toMatchObject({ ok: true, width: 600, height: 800 });
});

test("Apple's iDOT, pHYs and text chunks leave a canvas PNG", () => {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, 2);
  new DataView(header.buffer).setUint32(4, 2);
  header.set([8, 0, 0, 0, 0], 8);
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', header), chunk('pHYs', new Uint8Array(9)), chunk('iDOT', new Uint8Array(28)), chunk('tEXt', new TextEncoder().encode('Software\0ImageIO')), chunk('IDAT', new Uint8Array(deflateSync(new Uint8Array(6)))), chunk('IEND', new Uint8Array())];
  const dirty = new Uint8Array(parts.flatMap((p) => [...p]));
  expect(checkRaster({ mediaType: 'image/png', width: 2, height: 2, byteLength: dirty.length }, dirty).ok).toBe(false);
  const clean = cleanPng(dirty);
  expect(checkRaster({ mediaType: 'image/png', width: 2, height: 2, byteLength: clean.length }, clean)).toEqual({ ok: true, width: 2, height: 2 });
});

test('output that still fails says which rule and what the encoder wrote', () => {
  const out = cleanOutput(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9), 'image/jpeg');
  expect(out.ok).toBe(false);
  if (!out.ok) expect(out.facts).toContain('image/jpeg');
});
